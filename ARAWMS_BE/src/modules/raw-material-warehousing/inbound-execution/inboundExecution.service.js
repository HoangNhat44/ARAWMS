/*
 * File: inboundExecution.service.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Mô tả: UC-061, UC-062 - Xử lý phiếu nhập nguyên phụ liệu nháp và xác nhận nhập kho. Kiểm tra số còn lại của kế hoạch, tổng kiểm hàng, cuộn và lô thật, phân bổ vị trí và cập nhật tồn kho chống trùng.
 */
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import MaterialInboundPlan from '../../../models/MaterialInboundPlan.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RemnantRecoveryRequest from '../../../models/RemnantRecoveryRequest.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import Supplier from '../../../models/Supplier.model.js';
import SupplierContract from '../../../models/SupplierContract.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import User from '../../../models/User.model.js';
import { code128DataUrl } from '../../../common/services/codeImageRenderer.js';
import { claimRawMaterialBarcode, nextRawMaterialBarcode } from '../../../common/services/rawMaterialBarcode.js';
import { isFractionalMaterialUnit, isValidMaterialUnit, normalizeMaterialUnit } from '../../../common/constants/materialUnits.js';
import { canAccessLocation, locationScopeFilter } from '../../../common/services/warehouseAccess.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';
import { validateFabricWidthCm } from '../../../common/utils/fabricSpecValidation.js';

const allowedPlanStatuses = ['SCHEDULED', 'IN_INSPECTION', 'VERIFIED_MATCHED', 'DEVIATION_REPORTED'];
// Các hàm tiện ích: làm tròn, so sánh số lượng, chuyển id thành chuỗi
const round = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const same = (a, b) => Math.abs(round(a) - round(b)) < 0.001;
const id = (value) => String(value || '');
const editableReceiptStatuses = ['DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'];

/** Lỗi nghiệp vụ dự kiến, được chuyển lên tầng HTTP để trả về client. */
export class ReceiptError extends Error {
  // Tạo lỗi kèm mã lỗi và HTTP status
  constructor(message, code, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// Ném lỗi nghiệp vụ khi điều kiện không thỏa
const requireValue = (condition, message, code, status) => {
  if (!condition) throw new ReceiptError(message, code, status);
};

/** Bắt buộc độ chính xác số lượng theo đơn vị tồn của nguyên phụ liệu. */
const quantity = (value, unit, field) => {
  const number = Number(value);
  const precision = isFractionalMaterialUnit(unit) ? 3 : 0;
  requireValue(value !== '' && value != null && Number.isFinite(number) && number >= 0 &&
    Math.abs(number * (10 ** precision) - Math.round(number * (10 ** precision))) < 0.000001,
  `${field} không hợp lệ theo đơn vị ${unit}`, 'INVALID_QUANTITY');
  return round(number);
};

/** Giới hạn nhân viên kho được giao trong các vị trí đã cấu hình (nếu có phân công). */
const accessible = (location, user) => canAccessLocation(location, user);
/** Xếp kệ dùng toàn bộ kho nguyên phụ liệu: quản lý và nhân viên có thể xếp lên bất kỳ kệ nào của kho này. */
const warehouseRoles = ['WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'];
const putawayAccessible = (location, user) => warehouseRoles.includes(user.roleCode) ||
  user.roles?.some((role) => warehouseRoles.includes(role)) || accessible(location, user);

/** Trả về nhà cung cấp thật và các vị trí nhận hàng / cách ly dùng được cho form. */
export async function getReceiptOptions(user) {
  // Tên kệ và vị trí ô đã công bố chỉ được đọc từ warehouse_locations.
  // UC-051 - Trả kèm trạng thái và cờ khóa kiểm kê để form nhập lại vải thừa lọc được vị trí nhận hợp lệ
  const [suppliers, locations] = await Promise.all([
    Supplier.find({ isActive: true, isDeleted: { $ne: true } }).select('supplierCode supplierName').sort({ supplierName: 1 }).lean(),
    WarehouseLocation.find({ warehouseType: { $in: ['RAW_MATERIAL', 'DEFECT_QUARANTINE'] }, status: 'ACTIVE',
      isFrozenForStocktake: false, isDeleted: { $ne: true } }).select('locationCode barcode warehouseType status isFrozenForStocktake zoneCode rackCode rackName shelfCode floorNo binNo layoutBin displayName maxCapacity currentOccupancy plannedReservedQty capacityUnit').sort({ zoneCode: 1, rackCode: 1, floorNo: 1, binNo: 1, shelfCode: 1 }).lean(),
  ]);
  return { suppliers, locations: locations.filter((location) => accessible(location, user))
    .map((location) => ({ ...location, rackName: location.rackName || location.rackCode })) };
}

/** Tạo kệ trong khu nguyên phụ liệu hoặc khu hàng lỗi để phân bổ cho phiếu nhập. */
export async function createReceiptLocation(input, user) {
  const locationCode = String(input.locationCode || '').trim().toUpperCase();
  const zoneCode = String(input.zoneCode || '').trim().toUpperCase();
  const rackCode = String(input.rackCode || '').trim().toUpperCase();
  const shelfCode = String(input.shelfCode || '').trim().toUpperCase();
  requireValue([locationCode, zoneCode, rackCode, shelfCode].every((part) => /^[A-Z0-9_-]{1,40}$/.test(part)),
    'Mã vị trí, khu, giá hoặc kệ không hợp lệ', 'INVALID_LOCATION');
  requireValue(['RAW_MATERIAL', 'DEFECT_QUARANTINE'].includes(input.warehouseType), 'Loại khu không hợp lệ', 'INVALID_WAREHOUSE_TYPE');
  const capacityUnit = normalizeMaterialUnit(input.capacityUnit);
  requireValue(isValidMaterialUnit(capacityUnit),
    'Cần chọn đơn vị sức chứa cho kệ', 'CAPACITY_UNIT_REQUIRED');
  const maxCapacity = quantity(input.maxCapacity, capacityUnit, 'Sức chứa');
  requireValue(maxCapacity > 0 && maxCapacity <= 100000000, 'Sức chứa không hợp lệ', 'INVALID_CAPACITY');
  const location = await WarehouseLocation.create({ locationCode, barcode: `LOC-${locationCode}`, warehouseType: input.warehouseType,
    zoneCode, rackCode, rackName: String(input.rackName || rackCode).trim(), shelfCode, maxCapacity, capacityUnit,
    layoutBin: input.warehouseType === 'RAW_MATERIAL' });
  if (user.warehouseIds?.length) await User.updateOne({ _id: user._id }, { $addToSet: { warehouseIds: location._id } });
  return location;
}

/** Tính số lượng còn phải nhận từ các số lượng đã ghi và đã duyệt trong kế hoạch. */
const planLines = async (plan) => {
  const materialIds = [...new Set(plan.expectedItems.map((item) => id(item.rawMaterialId)))];
  const materials = await RawMaterial.find({ _id: { $in: materialIds } })
    .select('materialCode materialName materialType category unit color widthCm gsm isActive isDeleted').lean();
  const byId = new Map(materials.map((material) => [id(material._id), material]));
  return plan.expectedItems.map((item) => {
    const material = byId.get(id(item.rawMaterialId));
    requireValue(material, 'Không tìm thấy nguyên phụ liệu của kế hoạch', 'MATERIAL_UNAVAILABLE', 409);
    return {
      rawMaterialId: id(item.rawMaterialId), material,
      plannedQty: round(item.plannedQty), receivedPassedQty: round(item.actualVerifiedPassedQty || 0),
      remainingQty: Math.max(0, round(item.plannedQty - (item.actualVerifiedPassedQty || 0))),
    };
  });
};

/** UC-044 - Liệt kê các kế hoạch còn số lượng phải nhận của nhà cung cấp đã chọn. */
export async function getEligibleInboundPlans(supplierId) {
  requireValue(mongoose.isValidObjectId(supplierId), 'Nhà cung cấp không hợp lệ', 'INVALID_SUPPLIER');
  const plans = await MaterialInboundPlan.find({ supplierId, status: { $in: allowedPlanStatuses }, isDeleted: { $ne: true } })
    .sort({ scheduledDeliveryDate: 1 }).lean();
  const result = [];
  for (const plan of plans) {
    const remaining = plan.expectedItems.some((item) => round(item.plannedQty - (item.actualVerifiedPassedQty || 0)) > 0);
    if (remaining) result.push({ id: id(plan._id), planCode: plan.planCode, contractId: id(plan.contractId),
      scheduledDeliveryDate: plan.scheduledDeliveryDate, status: plan.status });
  }
  return result;
}

/** UC-044 - Trả về các dòng thực tế của kế hoạch và số lượng còn lại do backend tính. */
export async function getInboundPlanDetails(planId, includeDeleted = false) {
  requireValue(mongoose.isValidObjectId(planId), 'Kế hoạch không hợp lệ', 'INVALID_PLAN');
  const plan = await MaterialInboundPlan.findOne({ _id: planId,
    ...(includeDeleted ? {} : { isDeleted: { $ne: true } }) }).lean();
  requireValue(plan, 'Không tìm thấy kế hoạch nhập', 'PLAN_NOT_FOUND', 404);
  const contract = await SupplierContract.findById(plan.contractId).select('contractCode status supplierId').lean();
  return { id: id(plan._id), planCode: plan.planCode, supplierId: id(plan.supplierId),
    contractId: id(plan.contractId), contractCode: contract?.contractCode || '',
    scheduledDeliveryDate: plan.scheduledDeliveryDate, status: plan.status, lines: await planLines(plan) };
}

/** UC-063 - Liệt kê các phiếu nhập nháp và đã xác nhận gần đây, không tạo dữ liệu thử. */
export async function listMaterialReceipts(user) {
  return MaterialTicket.find({ ticketType: 'INBOUND_FROM_PLAN', isDeleted: { $ne: true },
    ...locationScopeFilter('receivingLocationId', user) })
    .select('ticketCode inboundPlanId supplierId supplierDeliveryCode supplierReturns.status status receiptVersion receivedAt createdAt confirmedAt')
    .sort({ createdAt: -1 }).limit(50).lean();
}

/** UC-063 - Tải một phiếu nhập kèm kế hoạch nguồn để hiển thị và sửa các dòng. */
export async function getMaterialReceipt(receiptId, user) {
  requireValue(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const receipt = await MaterialTicket.findOne({ _id: receiptId,
    ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_FROM_SUPPLIER', 'INBOUND_FROM_REMNANT'] },
    isDeleted: { $ne: true } }).lean();
  requireValue(receipt, 'Không tìm thấy phiếu nhập', 'RECEIPT_NOT_FOUND', 404);
  if (user) requireValue(putawayAccessible({ _id: receipt.receivingLocationId }, user), 'Bạn không có quyền xem phiếu này', 'RECEIPT_FORBIDDEN', 403);
  let plan = null;
  if (receipt.inboundPlanId && !receipt.deliveryBatchId) {
    try { plan = await getInboundPlanDetails(receipt.inboundPlanId, true); }
    catch (error) {
      // Phiếu đã hoàn tất từ trước có thể trỏ tới kế hoạch đã bị xóa sau đó.
      if (error.code !== 'PLAN_NOT_FOUND' || !['COMPLETED', 'CANCELLED'].includes(receipt.status)) throw error;
    }
  }
  return { receipt, plan,
  supplier: receipt.supplierId ? await Supplier.findById(receipt.supplierId)
    .select('supplierName supplierCode').lean() : null };
}

/** Tạo phiếu nháp gắn kế hoạch; mã chứng từ giao của nhà cung cấp là duy nhất theo nhà cung cấp. */
export async function createMaterialReceiptDraft(input, user) {
  requireValue(mongoose.isValidObjectId(input.inboundPlanId), 'Cần chọn kế hoạch nhập', 'PLAN_REQUIRED');
  const plan = await getInboundPlanDetails(input.inboundPlanId);
  requireValue(allowedPlanStatuses.includes(plan.status) && plan.lines.some((line) => line.remainingQty > 0),
    'Kế hoạch không còn được phép nhận', 'PLAN_NOT_ELIGIBLE', 409);
  requireValue(plan.lines.every((line) => line.material.isActive && !line.material.isDeleted),
    'Kế hoạch chứa nguyên phụ liệu không còn hoạt động', 'MATERIAL_UNAVAILABLE', 409);
  if (input.replacementForTicketId) {
    requireValue(mongoose.isValidObjectId(input.replacementForTicketId), 'Phiếu trả gốc không hợp lệ', 'INVALID_RETURN_SOURCE');
    const source = await MaterialTicket.findOne({ _id: input.replacementForTicketId,
      ticketType: 'INBOUND_FROM_PLAN', supplierId: plan.supplierId, status: 'COMPLETED',
      'supplierReturns.status': 'RETURNED' }).select('_id').lean();
    requireValue(source, 'Phiếu trả gốc không thuộc NCC hoặc chưa bàn giao hàng trả', 'INVALID_RETURN_SOURCE');
  }
  const receipt = new MaterialTicket({ ticketCode: `NPL-${randomUUID().toUpperCase()}`,
    ticketType: 'INBOUND_FROM_PLAN', inboundPlanId: plan.id, supplierId: plan.supplierId,
    contractId: plan.contractId, replacementForTicketId: input.replacementForTicketId || undefined,
    createdByManagerId: user._id, status: 'DRAFT', receiptVersion: 0 });
  applyDraft(receipt, input, plan, user);
  await receipt.save();
  return receipt;
}

/** Kiểm tra định danh chứng từ giao, vị trí nhận hàng và mỗi nguyên phụ liệu trong kế hoạch chỉ một dòng.
 * Số lượng đạt không vượt quá số còn lại của kế hoạch; mã cuộn/lô thật phải
 * duy nhất trước khi lưu nháp. Thông tin nguyên phụ liệu luôn lấy từ kế hoạch.
 */
function applyDraft(receipt, input, plan, user) {
  const deliveryCode = String(input.supplierDeliveryCode || '').trim().toUpperCase();
  const handoverName = String(input.handoverName || '').trim();
  requireValue(/^[A-Z0-9._/-]{2,80}$/.test(deliveryCode), 'Mã phiếu giao của NCC không hợp lệ', 'INVALID_DELIVERY_CODE');
  requireValue(handoverName.length >= 2 && handoverName.length <= 120, 'Cần nhập người giao', 'INVALID_HANDOVER');
  requireValue(mongoose.isValidObjectId(input.receivingLocationId), 'Cần chọn vị trí kho nhận', 'LOCATION_REQUIRED');
  requireValue(input.receivedAt && !Number.isNaN(new Date(input.receivedAt).getTime()), 'Ngày nhận không hợp lệ', 'INVALID_DATE');
  requireValue(String(input.receiptNote || '').length <= 500, 'Ghi chú quá dài', 'INVALID_NOTE');
  requireValue(Array.isArray(input.receiptLines), 'Thiếu chi tiết kiểm nhận', 'LINES_REQUIRED');
  const byMaterial = new Map(plan.lines.map((line) => [line.rawMaterialId, line]));
  requireValue(byMaterial.size === plan.lines.length, 'Kế hoạch có nguyên phụ liệu trùng mã; cần xử lý trước khi nhập', 'DUPLICATE_PLAN_MATERIAL', 409);
  requireValue(input.receiptLines.length === plan.lines.length, 'Chi tiết không khớp kế hoạch', 'LINES_MISMATCH');
  const seen = new Set();
  const seenObjects = new Set();
  receipt.receiptLines = input.receiptLines.map((line) => {
    const planned = byMaterial.get(id(line.rawMaterialId));
    requireValue(planned && !seen.has(planned.rawMaterialId), 'Chỉ được nhập nguyên phụ liệu trong kế hoạch', 'UNPLANNED_MATERIAL');
    seen.add(planned.rawMaterialId);
    const unit = planned.material.unit;
    const acceptedQty = quantity(line.acceptedQty ?? 0, unit, 'Số lượng đạt');
    const actualQty = quantity(line.actualQty ?? 0, unit, 'Thực nhận');
    const rejectedQty = quantity(line.rejectedQty ?? 0, unit, 'Không đạt');
    const pendingQty = quantity(line.pendingQty ?? 0, unit, 'Chờ kiểm tra');
    requireValue(acceptedQty <= planned.remainingQty + 0.0001, 'Số lượng đạt vượt kế hoạch còn lại', 'PLAN_EXCEEDED', 409);
    requireValue(actualQty <= planned.remainingQty + 0.0001, 'Thực nhận vượt kế hoạch còn lại', 'PLAN_EXCEEDED', 409);
    requireValue(same(actualQty, acceptedQty + rejectedQty + pendingQty),
      'Thực nhận phải bằng đạt + không đạt + chờ kiểm tra', 'INSPECTION_TOTAL_MISMATCH');
    const rolls = Array.isArray(line.rolls) ? line.rolls : [];
    const lots = Array.isArray(line.lots) ? line.lots : [];
    requireValue(rolls.length <= 500 && lots.length <= 500, 'Quá nhiều cây hoặc lô trên một dòng', 'TOO_MANY_OBJECTS');
    const clientIds = [...rolls, ...lots].map((item) => String(item.clientLineId || '').trim());
    requireValue(clientIds.every((key) => /^[A-Za-z0-9_-]{1,80}$/.test(key) && !seenObjects.has(key)) &&
      new Set(clientIds).size === clientIds.length,
      'Mỗi cây hoặc lô cần mã dòng riêng, không trùng', 'INVALID_CLIENT_LINE');
    clientIds.forEach((key) => seenObjects.add(key));
    return {
      rawMaterialId: planned.rawMaterialId,
      supplierDeclaredQty: quantity(line.supplierDeclaredQty ?? 0, unit, 'NCC báo giao'),
      actualQty,
      acceptedQty,
      rejectedQty,
      pendingQty,
      defectReason: String(line.defectReason || '').trim().slice(0, 500),
      qualityInspectionRef: String(line.qualityInspectionRef || '').trim().slice(0, 120),
      rolls: rolls.map((roll) => ({
        clientLineId: String(roll.clientLineId).trim(), supplierRollCode: String(roll.supplierRollCode || '').trim(),
        lotCode: String(roll.lotCode || '').trim(), widthCm: Number(roll.widthCm || 0),
        lengthMeters: quantity(roll.lengthMeters ?? 0, 'METER', 'Chiều dài cây'),
        weightKg: quantity(roll.weightKg ?? 0, 'KG', 'Cân nặng cây'), quality: roll.quality,
        defectReason: String(roll.defectReason || '').trim(), locationId: roll.locationId || undefined,
      })),
      lots: lots.map((lot) => ({
        clientLineId: String(lot.clientLineId).trim(), supplierLotCode: String(lot.supplierLotCode || '').trim(),
        packageUnit: String(lot.packageUnit || '').trim(), packageCount: quantity(lot.packageCount ?? 0, 'PIECE', 'Số bao gói'),
        unitsPerPackage: quantity(lot.unitsPerPackage ?? 0, unit, 'Quy cách đóng gói'),
        countedQty: quantity(lot.countedQty ?? 0, unit, 'Số lượng thực kiểm'), quality: lot.quality,
        defectReason: String(lot.defectReason || '').trim(),
        allocations: (Array.isArray(lot.allocations) ? lot.allocations : []).map((allocation) => ({
          locationId: allocation.locationId || undefined, quantity: quantity(allocation.quantity ?? 0, unit, 'Số lượng phân bổ'),
        })),
      })),
    };
  });
  receipt.supplierDeliveryCode = deliveryCode;
  receipt.handoverName = handoverName;
  receipt.receivedAt = new Date(input.receivedAt);
  receipt.receivingLocationId = input.receivingLocationId;
  receipt.receiptNote = String(input.receiptNote || '').trim();
  const hasReceived = receipt.receiptLines.some((line) => line.actualQty > 0);
  const hasAllObjects = receipt.receiptLines.every((line) => {
    const material = byMaterial.get(id(line.rawMaterialId)).material;
    const objects = material.materialType === 'FABRIC' ? line.rolls : line.lots;
    return objects.every((item) => {
      const value = material.materialType === 'FABRIC' ? item.lengthMeters : item.countedQty;
      const assignments = material.materialType === 'FABRIC'
        ? [{ locationId: item.locationId, quantity: value }] : item.allocations;
      return value > 0 && ['ACCEPTED', 'REJECTED'].includes(item.quality) &&
        (item.quality !== 'REJECTED' || item.defectReason) && assignments.length > 0 &&
        (material.materialType === 'FABRIC' ? item.widthCm > 0 : item.packageCount > 0 && item.unitsPerPackage > 0) &&
        assignments.every((assignment) => assignment.locationId && assignment.quantity > 0) &&
        same(assignments.reduce((sum, assignment) => sum + assignment.quantity, 0), value);
    }) && (line.rejectedQty === 0 || line.defectReason) && ['ACCEPTED', 'REJECTED'].every((quality) => same(objects.filter((item) => item.quality === quality)
      .reduce((sum, item) => sum + Number(material.materialType === 'FABRIC' ? item.lengthMeters : item.countedQty), 0),
    quality === 'ACCEPTED' ? line.acceptedQty : line.rejectedQty));
  });
  receipt.status = receipt.receiptLines.some((line) => line.pendingQty > 0) ? 'WAITING_QC'
    : hasReceived && hasAllObjects ? 'READY_TO_CONFIRM' : 'DRAFT';
  receipt.markModified('receiptLines');
  requireValue(accessible({ _id: input.receivingLocationId }, user), 'Bạn không được sử dụng vị trí kho này', 'LOCATION_FORBIDDEN', 403);
}

/** Chỉ thay thế dữ liệu nháp khi client vẫn giữ version mới nhất. */
export async function updateMaterialReceiptDraft(receiptId, input, user) {
  const { receipt: current, plan } = await getMaterialReceipt(receiptId, user);
  requireValue(editableReceiptStatuses.includes(current.status), 'Phiếu không còn ở trạng thái nháp', 'RECEIPT_LOCKED', 409);
  requireValue(Number(input.expectedVersion) === current.receiptVersion, 'Phiếu đã được thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  requireValue(!input.inboundPlanId || id(input.inboundPlanId) === id(current.inboundPlanId), 'Không thể đổi kế hoạch của phiếu đã tạo', 'PLAN_CHANGE_FORBIDDEN');
  requireValue(!input.replacementForTicketId || id(input.replacementForTicketId) === id(current.replacementForTicketId),
    'Không thể đổi phiếu trả gốc của phiếu đã tạo', 'RETURN_SOURCE_CHANGE_FORBIDDEN');
  const receipt = new MaterialTicket(current);
  applyDraft(receipt, input, plan, user);
  const update = await MaterialTicket.findOneAndUpdate({ _id: receiptId, receiptVersion: current.receiptVersion,
    status: { $in: editableReceiptStatuses } }, { $set: {
      supplierDeliveryCode: receipt.supplierDeliveryCode, handoverName: receipt.handoverName,
      receivedAt: receipt.receivedAt, receivingLocationId: receipt.receivingLocationId,
      receiptNote: receipt.receiptNote, receiptLines: receipt.receiptLines, status: receipt.status,
    }, $inc: { receiptVersion: 1 } }, { new: true, runValidators: true });
  requireValue(update, 'Phiếu đã được thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  return update;
}

/** Chỉ hủy phiếu nháp chưa xác nhận, vẫn giữ lại để kiểm toán và kiểm tra chứng từ giao trùng. */
export async function cancelMaterialReceipt(receiptId, input, user) {
  const { receipt, supplier } = await getMaterialReceipt(receiptId, user);
  requireValue(editableReceiptStatuses.includes(receipt.status), 'Chỉ được hủy phiếu chưa xác nhận', 'RECEIPT_LOCKED', 409);
  requireValue(Number(input.expectedVersion) === receipt.receiptVersion, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  const cancelled = await MaterialTicket.findOneAndUpdate({ _id: receiptId, receiptVersion: receipt.receiptVersion,
    status: { $in: editableReceiptStatuses } }, { $set: { status: 'CANCELLED' }, $inc: { receiptVersion: 1 } }, { new: true });
  requireValue(cancelled, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  return cancelled;
}

/** UC-057 - Trả về barcode cố định của các cuộn và lô phụ liệu đã xác nhận để in tem. */
export async function getMaterialReceiptLabels(receiptId, user) {
  const { receipt, supplier } = await getMaterialReceipt(receiptId, user);
  requireValue(receipt.status === 'COMPLETED', 'Chỉ in tem cho phiếu đã xác nhận', 'RECEIPT_NOT_CONFIRMED', 409);
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ $or: [{ inboundTicketId: receiptId }, { returnReceiptIds: receiptId }] })
      .select('rollBarcode rawMaterialId supplierId supplierNameSnapshot clientLineId supplierRollCode initialLengthMeters currentLengthMeters measuredWidthCm supplierLotCode unitCostPerMeter fifoInboundTimestamp status locationId inboundTicketId returnReceiptIds').lean(),
    MaterialStockLot.find({ inboundTicketId: receiptId }).select('lotBarcode rawMaterialId supplierId supplierNameSnapshot clientLineId initialQty currentQty unitCost quality status allocations supplierLotCode fifoInboundTimestamp').lean(),
  ]);
  const materialIds = [...new Set([...rolls, ...lots].map((item) => id(item.rawMaterialId)))];
  const locationIds = [...new Set([...rolls.map((item) => id(item.locationId)),
    ...lots.flatMap((lot) => lot.allocations.map((item) => id(item.locationId)))])];
  const supplierIds = [...new Set([...rolls, ...lots].map((item) => id(item.supplierId)).filter(Boolean))];
  const [materials, locations] = await Promise.all([
    RawMaterial.find({ _id: { $in: materialIds } }).select('materialName materialCode color widthCm gsm unit').lean(),
    WarehouseLocation.find({ _id: { $in: locationIds } }).select('locationCode').lean(),
  ]);
  const suppliers = supplierIds.length ? await Supplier.find({ _id: { $in: supplierIds } }).select('supplierName').lean() : [];
  const bySupplier = new Map(suppliers.map((item) => [id(item._id), item.supplierName]));
  const byMaterial = new Map(materials.map((item) => [id(item._id), item]));
  const byLocation = new Map(locations.map((item) => [id(item._id), item.locationCode]));
  const labels = [
    ...rolls.map((roll) => ({ barcode: roll.rollBarcode, stockObjectId: id(roll._id), sourceLineId: roll.clientLineId,
      receiptCode: receipt.ticketCode, supplierName: roll.supplierNameSnapshot || bySupplier.get(id(roll.supplierId)) || supplier?.supplierName || receipt.purchaseSourceName || 'Chưa xác định',
      supplierId: id(roll.supplierId), rawMaterialId: id(roll.rawMaterialId),
      quantity: id(roll.inboundTicketId) === id(receiptId) ? roll.initialLengthMeters :
        receipt.receiptLines[0]?.acceptedQty || 0,
      remainingQuantity: roll.currentLengthMeters, unitCost: roll.unitCostPerMeter,
      imageUrl: code128DataUrl(roll.rollBarcode),
      materialName: byMaterial.get(id(roll.rawMaterialId))?.materialName, materialCode: byMaterial.get(id(roll.rawMaterialId))?.materialCode,
      color: byMaterial.get(id(roll.rawMaterialId))?.color, unit: 'METER', widthCm: roll.measuredWidthCm,
      supplierLotCode: roll.supplierLotCode, lotOrRollCode: roll.supplierRollCode || roll.supplierLotCode || roll.rollBarcode,
      receivedAt: roll.fifoInboundTimestamp,
      locationCodes: [byLocation.get(id(roll.locationId))].filter(Boolean),
      plannedLocationCodes: roll.status === 'QC_PASSED' ? [byLocation.get(id(roll.locationId))].filter(Boolean) : [],
      actualLocationCodes: roll.status === 'IN_STOCK' ? [byLocation.get(id(roll.locationId))].filter(Boolean) : [],
      stockStatus: roll.status,
      quality: ['DEFECTIVE', 'RETURNED_TO_SUPPLIER'].includes(roll.status) ? 'REJECTED' : 'ACCEPTED',
      putawayComplete: id(roll.inboundTicketId) === id(receiptId)
        ? ['IN_STOCK', 'DEFECTIVE', 'RETURNED_TO_SUPPLIER'].includes(roll.status)
        : receipt.putawayEvents?.some((event) => event.barcode === roll.rollBarcode) || false })),
    ...lots.map((lot) => ({ barcode: lot.lotBarcode, stockObjectId: id(lot._id), sourceLineId: lot.clientLineId,
      receiptCode: receipt.ticketCode, supplierName: lot.supplierNameSnapshot || bySupplier.get(id(lot.supplierId)) || supplier?.supplierName || receipt.purchaseSourceName || 'Chưa xác định',
      supplierId: id(lot.supplierId), rawMaterialId: id(lot.rawMaterialId), quantity: lot.initialQty,
      remainingQuantity: lot.currentQty, unitCost: lot.unitCost,
      imageUrl: code128DataUrl(lot.lotBarcode),
      materialName: byMaterial.get(id(lot.rawMaterialId))?.materialName, materialCode: byMaterial.get(id(lot.rawMaterialId))?.materialCode,
      color: byMaterial.get(id(lot.rawMaterialId))?.color,
      widthCm: byMaterial.get(id(lot.rawMaterialId))?.widthCm, gsm: byMaterial.get(id(lot.rawMaterialId))?.gsm,
      unit: byMaterial.get(id(lot.rawMaterialId))?.unit,
      supplierLotCode: lot.supplierLotCode, lotOrRollCode: lot.supplierLotCode || lot.lotBarcode,
      receivedAt: lot.fifoInboundTimestamp,
      locationCodes: lot.allocations.map((item) => byLocation.get(id(item.locationId))).filter(Boolean),
      plannedLocationCodes: lot.allocations.filter((item) => item.quantity > (item.putawayQty || 0))
        .map((item) => byLocation.get(id(item.locationId))).filter(Boolean),
      actualLocationCodes: lot.allocations.filter((item) => item.putawayQty > 0)
        .map((item) => byLocation.get(id(item.locationId))).filter(Boolean),
      stockStatus: lot.status,
      quality: lot.quality, putawayComplete: ['IN_STOCK', 'QUARANTINED'].includes(lot.status),
      allocations: lot.allocations.map((allocation) => ({ locationId: id(allocation.locationId), quantity: allocation.quantity, putawayQty: allocation.putawayQty || 0 })) })),
  ];
  return { labels, total: labels.length, ready: labels.filter((item) => item.imageUrl).length };
}

/** UC-064 - Xác nhận một cuộn hoặc lô đạt đã quét được xếp đúng kệ dự kiến, đúng một lần.
 * Từ chối barcode của phiếu khác, sai vị trí hoặc số lượng vượt quá phần
 * phân bổ còn lại; cuộn vải phải xếp nguyên cuộn còn lô có thể chia nhỏ.
 */
export async function confirmMaterialPutaway(receiptId, input, user) {
  requireValue(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const key = String(input.idempotencyKey || '').trim();
  const barcode = String(input.objectBarcode || '').trim().toUpperCase();
  const locationBarcode = String(input.locationBarcode || '').trim().toUpperCase();
  requireValue(/^[A-Za-z0-9_-]{8,100}$/.test(key) && barcode && locationBarcode,
    'Cần barcode cây/lô, barcode vị trí và mã thao tác', 'INVALID_PUTAWAY');
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('RAW_MATERIAL', 'cất nguyên phụ liệu lên kệ', session);
      const receipt = await MaterialTicket.findOne({ _id: receiptId,
        ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_FROM_SUPPLIER', 'INBOUND_FROM_REMNANT'] },
        status: 'COMPLETED' }).session(session);
      requireValue(receipt, 'Phiếu chưa được xác nhận', 'RECEIPT_NOT_CONFIRMED', 409);
      requireValue(putawayAccessible({ _id: receipt.receivingLocationId }, user), 'Bạn không có quyền cất phiếu này', 'RECEIPT_FORBIDDEN', 403);
      const previous = receipt.putawayEvents.find((event) => event.key === key);
      if (previous) {
        requireValue(previous.barcode === barcode && (previous.locationBarcode === locationBarcode ||
          previous.locationBarcode?.toUpperCase() === locationBarcode.toUpperCase()) &&
          (input.quantity == null || same(previous.quantity, input.quantity)),
          'Mã thao tác đã dùng cho dữ liệu khác', 'IDEMPOTENCY_CONFLICT', 409);
        result = { alreadyProcessed: true, quantity: previous.quantity };
        return;
      }
      const location = await WarehouseLocation.findOne({
        $or: [
          { barcode: locationBarcode },
          { locationCode: locationBarcode },
          { barcode: locationBarcode.toUpperCase() },
          { locationCode: locationBarcode.toUpperCase() },
        ],
        status: 'ACTIVE',
        isFrozenForStocktake: false,
        isDeleted: { $ne: true },
      }).session(session);
      requireValue(location?.warehouseType === 'RAW_MATERIAL' && putawayAccessible(location, user), 'Barcode vị trí không hợp lệ', 'INVALID_LOCATION');
      let amount;
      let materialId;
      let plannedDestination = false;
      // Cả hai điều kiện đều phải áp dụng; hai khóa `$or` trong một object sẽ âm thầm bỏ mất điều kiện barcode.
      const matchingRoll = await FabricRoll.findOne({ $and: [
        { $or: [{ rollBarcode: barcode }, { supplierRollCode: barcode }, { supplierLotCode: barcode }] },
        { $or: [{ inboundTicketId: receiptId }, { pendingReturnReceiptId: receiptId }] },
      ] }).session(session);
      if (matchingRoll) {
        const roll = matchingRoll;
        const returningOriginal = id(roll.pendingReturnReceiptId) === id(receiptId);
        requireValue(roll && (roll.status === 'QC_PASSED' || roll.status === 'PENDING_QC' || roll.status === 'PENDING_PUTAWAY' ||
          returningOriginal && roll.status === 'IN_STOCK') &&
          (id(roll.locationId) === id(location._id) || !roll.locationId || receipt.usesPlannedLocationReservation),
          'Cây vải không chờ cất tại vị trí này', 'ROLL_NOT_PENDING', 409);
        plannedDestination = Boolean(roll.locationId) && !returningOriginal;
        amount = returningOriginal ? roll.pendingReturnQty : roll.initialLengthMeters;
        requireValue(input.quantity == null || same(input.quantity, amount), 'Phải cất toàn bộ cây vải', 'ROLL_QUANTITY_MISMATCH');
        materialId = roll.rawMaterialId;
        roll.locationId = location._id;
        roll.status = 'IN_STOCK';
        if (returningOriginal) { roll.pendingReturnQty = 0; roll.pendingReturnReceiptId = undefined; }
        roll.putawayConfirmedAt = new Date();
        await roll.save({ session });
      } else {
        const lot = await MaterialStockLot.findOne({
          $or: [{ lotBarcode: barcode }, { supplierLotCode: barcode }],
          inboundTicketId: receiptId,
          quality: 'ACCEPTED'
        }).session(session);
        requireValue(lot && (lot.status === 'PENDING_PUTAWAY' || lot.status === 'QC_PASSED'), 'Lô không chờ cất hàng', 'LOT_NOT_PENDING', 409);
        const allocation = lot.allocations.find((item) => id(item.locationId) === id(location._id));
        const unplacedQty = round(lot.initialQty - lot.allocations.reduce((sum, item) => sum + item.quantity, 0));
        requireValue(allocation || unplacedQty > 0 || receipt.usesPlannedLocationReservation,
          'Lô không phân bổ vào vị trí này', 'LOCATION_NOT_ALLOCATED');
        plannedDestination = Boolean(allocation);
        const remaining = allocation ? round(allocation.quantity - (allocation.putawayQty || 0)) : unplacedQty;
        amount = input.quantity == null && (lot.allocations.length === 1 || !allocation)
          ? remaining : Number(input.quantity);
        requireValue(Number.isFinite(amount) && amount > 0 && amount <= remaining + 0.0001,
          'Số lượng cất vượt phần lô còn lại', 'PUTAWAY_QUANTITY_INVALID');
        const material = await RawMaterial.findById(lot.rawMaterialId).select('unit').session(session);
        requireValue(material, 'Không tìm thấy nguyên phụ liệu', 'MATERIAL_UNAVAILABLE', 409);
        amount = quantity(amount, material.unit, 'Số lượng cất');
        materialId = lot.rawMaterialId;
        if (allocation) allocation.putawayQty = round((allocation.putawayQty || 0) + amount);
        else lot.allocations.push({ locationId: location._id, quantity: amount, putawayQty: amount });
        if (same(lot.initialQty, lot.allocations.reduce((sum, item) => sum + (item.putawayQty || 0), 0)))
          lot.status = 'IN_STOCK';
        await lot.save({ session });
      }
      const stockMaterial = await RawMaterial.findById(materialId).select('unit').session(session);
      requireValue(stockMaterial, 'Không tìm thấy nguyên phụ liệu', 'MATERIAL_UNAVAILABLE', 409);
      requireValue((!location.capacityUnit || location.capacityUnit === stockMaterial.unit || !location.currentOccupancy),
      'Đơn vị sức chứa của kệ không khớp nguyên phụ liệu', 'LOCATION_UNIT_MISMATCH', 409);
      // Author: Duy Anh. Ô dự kiến chỉ thực sự bị chiếm chỗ sau khi quét đúng barcode thành công.
      const canDeductReserved = plannedDestination && (location.plannedReservedQty || 0) >= amount;
      await WarehouseLocation.updateOne({ _id: location._id },
        { $inc: { plannedReservedQty: canDeductReserved ? -amount : 0, currentOccupancy: amount },
          $set: { capacityUnit: stockMaterial.unit } }, { session });

      const rawMaterialDoc = await RawMaterial.findById(materialId).select('pendingPutawayQty').session(session);
      const curPending = rawMaterialDoc?.pendingPutawayQty || 0;
      const decr = Math.min(curPending, amount);
      if (decr > 0) {
        await RawMaterial.updateOne({ _id: materialId },
          { $inc: { pendingPutawayQty: -decr } }, { session });
      }
      // UC-064 - Ghi lần xếp cuộn / lô lên kệ kèm nhân viên thực hiện (byUserId) để thống kê theo nhân viên ở dashboard
      receipt.putawayEvents.push({ key, barcode, locationBarcode, locationId: location._id, quantity: amount, at: new Date(),
        byUserId: user._id });
      await receipt.save({ session });
      if (receipt.ticketType === 'INBOUND_FROM_REMNANT' && receipt.remnantRequestId) {
        const request = await RemnantRecoveryRequest.findById(receipt.remnantRequestId).session(session);
        if (request?.status === 'WAITING_PUTAWAY_SCAN') {
          const placed = round(receipt.putawayEvents.reduce((sum, event) => sum + event.quantity, 0));
          if (placed >= round(request.measuredRemnantLengthMeters)) {
            request.status = 'RESTOCKED';
            await request.save({ session });
          }
        }
      }
      result = { alreadyProcessed: false, quantity: amount, locationCode: location.locationCode };
    });
    return result;
  } finally { await session.endSession(); }
}

/** Gắn cuộn/lô bị loại với phiếu nhập gốc trước khi bàn giao trả nhà cung cấp. */
export async function requestMaterialSupplierReturn(receiptId, input, user) {
  const { receipt } = await getMaterialReceipt(receiptId, user);
  requireValue(receipt.status === 'COMPLETED', 'Phiếu chưa xác nhận', 'RECEIPT_NOT_CONFIRMED', 409);
  const barcode = String(input.objectBarcode || '').trim().toUpperCase();
  const reason = String(input.reason || '').trim();
  requireValue(reason.length >= 2 && reason.length <= 500, 'Cần lý do trả NCC', 'RETURN_REASON_REQUIRED');
  const existing = (receipt.supplierReturns || []).find((item) => item.objectBarcode === barcode);
  if (existing) return { supplierReturn: existing, alreadyRequested: true };
  const object = await FabricRoll.findOne({ rollBarcode: barcode, inboundTicketId: receiptId, status: 'DEFECTIVE' }).lean()
    || await MaterialStockLot.findOne({ lotBarcode: barcode, inboundTicketId: receiptId,
      quality: 'REJECTED', status: 'QUARANTINED' }).lean();
  requireValue(object, 'Chỉ được yêu cầu trả cây/lô không đạt của phiếu này', 'RETURN_OBJECT_INVALID');
  const supplierReturn = { objectBarcode: barcode, rawMaterialId: object.rawMaterialId,
    quantity: object.initialLengthMeters ?? object.initialQty, defectReason: reason,
    status: 'WAITING_RETURN', requestedByUserId: user._id, requestedAt: new Date() };
  const updated = await MaterialTicket.findOneAndUpdate({ _id: receiptId, status: 'COMPLETED',
    'supplierReturns.objectBarcode': { $ne: barcode } },
  { $push: { supplierReturns: supplierReturn }, $inc: { receiptVersion: 1 } }, { new: true });
  requireValue(updated, 'Yêu cầu trả đã được tạo; hãy tải lại phiếu', 'RETURN_ALREADY_REQUESTED', 409);
  return { supplierReturn: updated.supplierReturns.find((item) => item.objectBarcode === barcode), alreadyRequested: false };
}

/** Chỉ đưa cuộn/lô bị loại ra khỏi khu cách ly sau khi đã ghi nhận bàn giao cho nhà cung cấp. */
export async function confirmMaterialSupplierReturn(receiptId, input, user) {
  requireValue(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const barcode = String(input.objectBarcode || '').trim().toUpperCase();
  const handoverName = String(input.handoverName || '').trim();
  requireValue(handoverName.length >= 2 && handoverName.length <= 120, 'Cần người nhận hàng trả', 'RETURN_HANDOVER_REQUIRED');
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('RAW_MATERIAL', 'xuất trả nguyên phụ liệu lỗi cho nhà cung cấp', session);
      const receipt = await MaterialTicket.findOne({ _id: receiptId,
        ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_FROM_SUPPLIER'] }, status: 'COMPLETED' }).session(session);
      requireValue(receipt && accessible({ _id: receipt.receivingLocationId }, user), 'Phiếu không hợp lệ hoặc không có quyền', 'RECEIPT_FORBIDDEN', 403);
      const request = receipt.supplierReturns.find((item) => item.objectBarcode === barcode);
      requireValue(request, 'Chưa có yêu cầu trả NCC cho cây/lô này', 'RETURN_REQUEST_REQUIRED', 409);
      if (request.status === 'RETURNED') {
        requireValue(request.handoverName === handoverName, 'Hàng đã bàn giao cho người khác', 'RETURN_ALREADY_CONFIRMED', 409);
        result = { supplierReturn: request, alreadyProcessed: true };
        return;
      }
      const roll = await FabricRoll.findOne({ rollBarcode: barcode, inboundTicketId: receiptId,
        status: 'DEFECTIVE' }).session(session);
      const lot = roll ? null : await MaterialStockLot.findOne({ lotBarcode: barcode, inboundTicketId: receiptId,
        quality: 'REJECTED', status: 'QUARANTINED' }).session(session);
      requireValue(roll || lot, 'Cây/lô không còn ở khu cách ly', 'RETURN_OBJECT_CHANGED', 409);
      const allocations = roll ? [{ locationId: roll.locationId, quantity: roll.currentLengthMeters }]
        : lot.allocations.map((item) => ({ locationId: item.locationId, quantity: item.quantity }));
      for (const [index, allocation] of allocations.entries()) {
        const location = await WarehouseLocation.findOneAndUpdate({ _id: allocation.locationId,
          warehouseType: 'DEFECT_QUARANTINE', isFrozenForStocktake: false, currentOccupancy: { $gte: allocation.quantity } },
        { $inc: { currentOccupancy: -allocation.quantity } }, { session, new: false });
        requireValue(location && accessible(location, user), 'Vị trí cách ly đã thay đổi', 'RETURN_LOCATION_CHANGED', 409);
        await InventoryTransaction.create([{ transactionCode: `MSR-${receiptId}-${barcode}-${index}`,
          warehouseType: 'DEFECT_QUARANTINE', itemType: 'RAW_MATERIAL', rawMaterialId: request.rawMaterialId,
          locationId: allocation.locationId, transactionType: 'SUPPLIER_RETURN_OUTBOUND',
          referenceModel: 'MaterialTicket', referenceId: receipt._id, quantityChange: -allocation.quantity,
          onHandBefore: location.currentOccupancy, onHandAfter: round(location.currentOccupancy - allocation.quantity),
          performedByUserId: user._id, note: request.defectReason }], { session });
      }
      if (roll) {
        roll.currentLengthMeters = 0;
        roll.status = 'RETURNED_TO_SUPPLIER';
        await roll.save({ session });
      } else {
        lot.currentQty = 0;
        lot.status = 'RETURNED_TO_SUPPLIER';
        await lot.save({ session });
      }
      request.status = 'RETURNED';
      request.handedOverByUserId = user._id;
      request.handoverName = handoverName;
      request.returnedAt = new Date();
      receipt.receiptVersion += 1;
      await receipt.save({ session });
      result = { supplierReturn: request, alreadyProcessed: false };
    });
    return result;
  } finally { await session.endSession(); }
}

/** Kiểm tra tổng kiểm hàng, quyết định chất lượng và từng cuộn hoặc lô đã khai báo.
 * Cuộn/lô đạt và bị loại phải cộng đúng bằng tổng của dòng, đúng khu kho
 * và đơn vị tồn, và vừa sức chứa của vị trí đích.
 */
function validateForConfirmation(receipt, plan, locations, user) {
  const byMaterial = new Map(plan.lines.map((line) => [line.rawMaterialId, line]));
  const byLocation = new Map(locations.map((location) => [id(location._id), location]));
  const occupancy = new Map();
  const locationUnits = new Map();
  let objects = 0;
  requireValue(receipt.receiptLines.some((line) => line.actualQty > 0), 'Phiếu chưa có hàng thực nhận', 'EMPTY_RECEIPT');
  for (const line of receipt.receiptLines) {
    const planned = byMaterial.get(id(line.rawMaterialId));
    requireValue(planned, 'Dòng không còn thuộc kế hoạch', 'PLAN_CHANGED', 409);
    requireValue(line.acceptedQty <= planned.remainingQty + 0.0001, 'Số lượng đạt vượt kế hoạch còn lại', 'PLAN_EXCEEDED', 409);
    requireValue(line.actualQty <= planned.remainingQty + 0.0001,
      'Thực nhận vượt kế hoạch; cần xử lý ngoại lệ trước khi xác nhận', 'PLAN_EXCEEDED', 409);
    requireValue(same(line.actualQty, line.acceptedQty + line.rejectedQty + line.pendingQty),
      'Thực nhận phải bằng đạt + không đạt + chờ kiểm tra', 'INSPECTION_TOTAL_MISMATCH');
    requireValue(line.pendingQty === 0, 'Còn hàng chờ kiểm tra chất lượng', 'QUALITY_PENDING');
    if (line.rejectedQty > 0) requireValue(line.defectReason, 'Cần ghi lý do hàng không đạt', 'DEFECT_REASON_REQUIRED');
    const material = planned.material;
    const objectsForLine = material.materialType === 'FABRIC' ? line.rolls : line.lots;
    requireValue(objectsForLine.length > 0 || line.actualQty === 0, 'Cần khai báo cây vải hoặc lô phụ liệu', 'OBJECTS_REQUIRED');
    requireValue(material.materialType === 'FABRIC' ? line.lots.length === 0 : line.rolls.length === 0,
      'Loại cây/lô không khớp nguyên phụ liệu', 'WRONG_OBJECT_TYPE');
    let accepted = 0;
    let rejected = 0;
    for (const object of objectsForLine) {
      const value = material.materialType === 'FABRIC' ? object.lengthMeters : object.countedQty;
      requireValue(value > 0 && ['ACCEPTED', 'REJECTED'].includes(object.quality), 'Cây/lô cần số lượng và kết quả chất lượng', 'INVALID_OBJECT');
      if (object.quality === 'ACCEPTED') accepted = round(accepted + value);
      else {
        rejected = round(rejected + value);
        requireValue(object.defectReason, 'Cây/lô không đạt cần lý do', 'DEFECT_REASON_REQUIRED');
      }
      const allocations = material.materialType === 'FABRIC'
        ? [{ locationId: object.locationId, quantity: value }] : object.allocations;
      requireValue(allocations.length > 0 && same(allocations.reduce((sum, item) => sum + item.quantity, 0), value),
        'Tổng phân bổ vị trí phải bằng số lượng cây/lô', 'LOCATION_TOTAL_MISMATCH');
      if (material.materialType !== 'FABRIC') {
        requireValue(object.packageCount > 0 && object.unitsPerPackage > 0,
          'Cần số bao gói và quy cách đóng gói', 'PACKAGING_REQUIRED');
      } else {
        const rollWidthErr = validateFabricWidthCm(object.widthCm, { allowEmpty: false, allowZero: false, label: 'Khổ vải thực tế (cm)' });
        requireValue(!rollWidthErr, rollWidthErr || 'Cây vải cần khổ thực tế từ 10 đến 400 cm', 'ROLL_WIDTH_REQUIRED');
      }
      const uniqueLocations = new Set();
      for (const allocation of allocations) {
        const location = byLocation.get(id(allocation.locationId));
        requireValue(location && !uniqueLocations.has(id(allocation.locationId)) && accessible(location, user),
          'Vị trí phân bổ không hợp lệ hoặc bị trùng', 'INVALID_LOCATION');
        uniqueLocations.add(id(allocation.locationId));
        requireValue(location.warehouseType === (object.quality === 'ACCEPTED' ? 'RAW_MATERIAL' : 'DEFECT_QUARANTINE'),
          'Hàng đạt và không đạt phải vào đúng khu vực', 'WRONG_LOCATION_TYPE');
        requireValue((!location.capacityUnit || location.capacityUnit === material.unit) &&
          (!locationUnits.has(id(location._id)) || locationUnits.get(id(location._id)) === material.unit) &&
          (location.capacityUnit || !location.currentOccupancy),
        'Đơn vị sức chứa của kệ không khớp nguyên phụ liệu', 'LOCATION_UNIT_MISMATCH');
        locationUnits.set(id(location._id), material.unit);
        occupancy.set(id(location._id), round((occupancy.get(id(location._id)) || 0) + allocation.quantity));
      }
      objects += 1;
    }
    requireValue(same(accepted, line.acceptedQty) && same(rejected, line.rejectedQty),
      'Tổng cây/lô không khớp kết quả kiểm nhận', 'OBJECT_TOTAL_MISMATCH');
  }
  for (const [locationId, amount] of occupancy) {
    const location = byLocation.get(locationId);
    requireValue(round(location.currentOccupancy + amount) <= location.maxCapacity + 0.0001,
      `Vị trí ${location.locationCode} không đủ sức chứa`, 'LOCATION_FULL', 409);
  }
  return { occupancy, locationUnits, objects };
}

/** UC-062 - Xác nhận nhập kho một lần trong transaction MongoDB, gồm tồn kho, lô, sổ kho và tiến độ kế hoạch. */
export async function confirmMaterialReceipt(receiptId, input, user) {
  requireValue(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const key = String(input.idempotencyKey || '').trim();
  requireValue(/^[A-Za-z0-9_-]{8,100}$/.test(key), 'Thiếu khóa xác nhận', 'IDEMPOTENCY_KEY_REQUIRED');
  const session = await mongoose.startSession();
  try {
    let confirmed;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('RAW_MATERIAL', 'xác nhận nhập kho nguyên phụ liệu', session);
      const receipt = await MaterialTicket.findOne({ _id: receiptId, ticketType: 'INBOUND_FROM_PLAN', isDeleted: { $ne: true } }).session(session);
      requireValue(receipt, 'Không tìm thấy phiếu nhập', 'RECEIPT_NOT_FOUND', 404);
      requireValue(accessible({ _id: receipt.receivingLocationId }, user), 'Bạn không có quyền xác nhận phiếu này', 'RECEIPT_FORBIDDEN', 403);
      if (receipt.status === 'COMPLETED') {
        requireValue(receipt.confirmationKey === key, 'Phiếu đã xác nhận bằng yêu cầu khác', 'ALREADY_CONFIRMED', 409);
        confirmed = receipt;
        return;
      }
      requireValue(editableReceiptStatuses.includes(receipt.status), 'Phiếu không thể xác nhận', 'RECEIPT_LOCKED', 409);
      requireValue(Number(input.expectedVersion) === receipt.receiptVersion, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
      const plan = await MaterialInboundPlan.findOne({ _id: receipt.inboundPlanId, status: { $in: allowedPlanStatuses }, isDeleted: { $ne: true } }).session(session);
      requireValue(plan, 'Kế hoạch không còn được phép nhận', 'PLAN_NOT_ELIGIBLE', 409);
      if (plan.contractId) {
        const contract = await SupplierContract.findOne({ _id: plan.contractId, isDeleted: { $ne: true } }).session(session).lean();
        requireValue(
          contract && ['ACTIVE', 'DEVIATION_FLAGGED'].includes(contract.status),
          `Hợp đồng [${contract?.contractCode || ''}] không còn hiệu lực (${contract?.status || 'NOT_FOUND'}), không thể xác nhận nhập kho.`,
          'CONTRACT_NOT_ACTIVE',
          409
        );
      }
      if (plan.supplierId) {
        const supplier = await Supplier.findOne({ _id: plan.supplierId, isDeleted: { $ne: true } }).session(session).lean();
        requireValue(
          supplier && supplier.isActive !== false,
          'Nhà cung cấp của kế hoạch đã ngừng hoạt động, không thể xác nhận nhập kho.',
          'SUPPLIER_INACTIVE',
          409
        );
      }
      const materialIds = plan.expectedItems.map((item) => item.rawMaterialId);
      const materials = await RawMaterial.find({ _id: { $in: materialIds }, isActive: true, isDeleted: { $ne: true } }).session(session);
      const byMaterial = new Map(materials.map((material) => [id(material._id), material]));
      const planView = { lines: plan.expectedItems.map((item) => ({ rawMaterialId: id(item.rawMaterialId),
        material: byMaterial.get(id(item.rawMaterialId)),
        remainingQty: round(item.plannedQty - (item.actualVerifiedPassedQty || 0)) })) };
      requireValue(planView.lines.every((line) => line.material), 'Nguyên phụ liệu của kế hoạch không còn hoạt động', 'MATERIAL_UNAVAILABLE', 409);
      const locationIds = new Set([id(receipt.receivingLocationId)]);
      for (const line of receipt.receiptLines) {
        for (const roll of line.rolls) locationIds.add(id(roll.locationId));
        for (const lot of line.lots) for (const allocation of lot.allocations) locationIds.add(id(allocation.locationId));
      }
      const locations = await WarehouseLocation.find({ _id: { $in: [...locationIds] }, status: 'ACTIVE',
        isFrozenForStocktake: false, isDeleted: { $ne: true } }).session(session);
      const receiving = locations.find((location) => id(location._id) === id(receipt.receivingLocationId));
      requireValue(receiving?.warehouseType === 'RAW_MATERIAL' && accessible(receiving, user), 'Vị trí kho nhận không hợp lệ', 'INVALID_RECEIVING_LOCATION');
      const { occupancy, locationUnits } = validateForConfirmation(receipt, planView, locations, user);
      const now = new Date();
      const receivedAt = receipt.receivedAt || now;
      for (const [locationId, amount] of occupancy) {
        const updated = await WarehouseLocation.updateOne({ _id: locationId, status: 'ACTIVE', isFrozenForStocktake: false,
          $or: [{ capacityUnit: locationUnits.get(locationId) }, { capacityUnit: null }],
          $expr: { $gte: [{ $subtract: ['$maxCapacity', { $ifNull: ['$currentOccupancy', 0] }] }, amount] } },
        { $inc: { currentOccupancy: amount }, $set: { capacityUnit: locationUnits.get(locationId) } }, { session });
        requireValue(updated.matchedCount === 1, 'Sức chứa vị trí đã thay đổi', 'LOCATION_FULL', 409);
      }
      for (const [lineIndex, line] of receipt.receiptLines.entries()) {
        const material = byMaterial.get(id(line.rawMaterialId));
        const planItem = plan.expectedItems.find((item) => id(item.rawMaterialId) === id(line.rawMaterialId));
        planItem.actualVerifiedPassedQty = round((planItem.actualVerifiedPassedQty || 0) + line.acceptedQty);
        planItem.actualDefectiveOrShortQty = round((planItem.actualDefectiveOrShortQty || 0) + line.rejectedQty);
        const acceptedObjects = material.materialType === 'FABRIC' ? line.rolls.filter((roll) => roll.quality === 'ACCEPTED')
          : line.lots.filter((lot) => lot.quality === 'ACCEPTED');
        for (const roll of line.rolls) {
          const barcode = await nextRawMaterialBarcode(session, { materialCode: material.materialCode, kind: 'ROLL' });
          const [createdRoll] = await FabricRoll.create([{ rollBarcode: barcode,
            rawMaterialId: material._id, supplierId: receipt.supplierId, contractId: receipt.contractId,
            inboundTicketId: receipt._id, clientLineId: roll.clientLineId, supplierRollCode: roll.supplierRollCode,
            supplierLotCode: roll.lotCode, measuredWidthCm: roll.widthCm, defectReason: roll.defectReason,
            initialLengthMeters: roll.lengthMeters, currentLengthMeters: roll.lengthMeters,
            initialWeightKg: roll.weightKg, currentWeightKg: roll.weightKg, unitCostPerMeter: material.unitCost,
            locationId: roll.locationId, fifoInboundTimestamp: receivedAt,
            status: roll.quality === 'ACCEPTED' ? 'QC_PASSED' : 'DEFECTIVE' }], { session });
          await claimRawMaterialBarcode({ barcode, stockType: 'ROLL', stockObjectId: createdRoll._id,
            inboundTicketId: receipt._id, rawMaterialId: material._id, supplierId: receipt.supplierId }, session);
        }
        for (const lot of line.lots) {
          const barcode = await nextRawMaterialBarcode(session, { materialCode: material.materialCode, kind: 'LOT' });
          const [createdLot] = await MaterialStockLot.create([{ lotBarcode: barcode,
            rawMaterialId: material._id, supplierId: receipt.supplierId, inboundTicketId: receipt._id,
            clientLineId: lot.clientLineId, supplierLotCode: lot.supplierLotCode,
            packageUnit: lot.packageUnit, packageCount: lot.packageCount, unitsPerPackage: lot.unitsPerPackage,
            initialQty: lot.countedQty,
            currentQty: lot.countedQty, quality: lot.quality,
            status: lot.quality === 'ACCEPTED' ? 'PENDING_PUTAWAY' : 'QUARANTINED', defectReason: lot.defectReason,
            fifoInboundTimestamp: receivedAt, allocations: lot.allocations }], { session });
          await claimRawMaterialBarcode({ barcode, stockType: 'LOT', stockObjectId: createdLot._id,
            inboundTicketId: receipt._id, rawMaterialId: material._id, supplierId: receipt.supplierId }, session);
        }
        if (!acceptedObjects.length) continue;
        const before = material.onHandQty || 0;
        material.onHandQty = round(before + line.acceptedQty);
        material.pendingPutawayQty = round((material.pendingPutawayQty || 0) + line.acceptedQty);
        await material.save({ session });
        const allocationTotals = new Map();
        if (material.materialType === 'FABRIC') {
          for (const roll of acceptedObjects) allocationTotals.set(id(roll.locationId), round((allocationTotals.get(id(roll.locationId)) || 0) + roll.lengthMeters));
        } else for (const lot of acceptedObjects) for (const allocation of lot.allocations) {
          allocationTotals.set(id(allocation.locationId), round((allocationTotals.get(id(allocation.locationId)) || 0) + allocation.quantity));
        }
        let running = before;
        for (const [locationId, amount] of allocationTotals) {
          await InventoryTransaction.create([{ transactionCode: `MRI-${receipt._id}-${lineIndex}-${locationId}`,
            warehouseType: 'RAW_MATERIAL', itemType: 'RAW_MATERIAL', rawMaterialId: material._id,
            locationId, transactionType: 'INBOUND_RECEIPT', referenceModel: 'MaterialTicket', referenceId: receipt._id,
            quantityChange: amount, onHandBefore: running, onHandAfter: round(running + amount),
            unitCostSnapshot: material.unitCost, performedByUserId: user._id,
          }], { session });
          running = round(running + amount);
        }
      }
      const quarantineBalances = new Map(locations.filter((location) => location.warehouseType === 'DEFECT_QUARANTINE')
        .map((location) => [id(location._id), location.currentOccupancy || 0]));
      for (const [lineIndex, line] of receipt.receiptLines.entries()) {
        const rejectedObjects = [...line.rolls, ...line.lots].filter((object) => object.quality === 'REJECTED');
        for (const [objectIndex, object] of rejectedObjects.entries()) {
          const allocations = 'lengthMeters' in object
            ? [{ locationId: object.locationId, quantity: object.lengthMeters }] : object.allocations;
          for (const [allocationIndex, allocation] of allocations.entries()) {
            const locationId = id(allocation.locationId);
            const before = quarantineBalances.get(locationId) || 0;
            await InventoryTransaction.create([{ transactionCode: `MQI-${receipt._id}-${lineIndex}-${objectIndex}-${allocationIndex}`,
              warehouseType: 'DEFECT_QUARANTINE', itemType: 'RAW_MATERIAL', rawMaterialId: line.rawMaterialId,
              locationId: allocation.locationId, transactionType: 'DEFECT_QUARANTINE',
              referenceModel: 'MaterialTicket', referenceId: receipt._id, quantityChange: allocation.quantity,
              onHandBefore: before, onHandAfter: round(before + allocation.quantity),
              performedByUserId: user._id, note: object.defectReason || line.defectReason }], { session });
            quarantineBalances.set(locationId, round(before + allocation.quantity));
          }
        }
      }
      const hasDeviation = receipt.receiptLines.some((line) => line.rejectedQty > 0 || !same(line.actualQty, line.supplierDeclaredQty));
      const hasRemaining = plan.expectedItems.some((item) => round(item.plannedQty - (item.actualVerifiedPassedQty || 0)) > 0);
      plan.status = hasDeviation || plan.status === 'DEVIATION_REPORTED' ? 'DEVIATION_REPORTED'
        : hasRemaining ? 'IN_INSPECTION' : 'VERIFIED_MATCHED';
      await plan.save({ session });
      receipt.status = 'COMPLETED';
      receipt.confirmationKey = key;
      receipt.confirmedAt = now;
      receipt.confirmedByUserId = user._id;
      receipt.receiptVersion += 1;
      await receipt.save({ session });
      confirmed = receipt;
    });
    return confirmed;
  } finally {
    await session.endSession();
  }
}
