/*
 * File: supplierReceipt.service.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: UC-062, UC-063 - Nhận nguyên phụ liệu của nhà cung cấp theo chứng từ giao thực tế, không cần kế hoạch nhập. Kiểm tra kết quả kiểm hàng, cuộn/lô thật, sức chứa và tồn kho trong một transaction.
 */
import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import CounterSequence from '../../../models/CounterSequence.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import Supplier from '../../../models/Supplier.model.js';
import { findFrozenStocktake } from '../../../common/services/stocktakeLockGuard.js';
import SystemLog from '../../../models/SystemLog.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { ReceiptError, getReceiptOptions } from './inboundExecution.service.js';
import { configureProductCloudinary } from '../../../common/services/productMediaStorage.js';
import { claimRawMaterialBarcode, nextRawMaterialBarcode } from '../../../common/services/rawMaterialBarcode.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';
import { getDeliveryBatchContext, commitDeliveryReceipt } from './deliveryPlan.service.js';
import { validateFabricGsm, validateFabricWidthCm } from '../../../common/utils/fabricSpecValidation.js';
import { validateInboundRequestReceipt, applyInboundRequestReceipt } from './technicianInboundRequest.service.js';
import { isFractionalMaterialUnit, isValidMaterialUnitForType, normalizeMaterialUnit } from '../../../common/constants/materialUnits.js';
import { canAccessLocation, locationScopeFilter } from '../../../common/services/warehouseAccess.js';
import { resolveContractUnitPricesForReceipt, syncRawMaterialUnitCost } from '../../../common/services/materialCostBreakdown.service.js';

// Các hàm tiện ích: chuyển id, làm tròn, so sánh số lượng, ném lỗi, kiểm tra quyền vị trí, kiểm tra số lượng theo đơn vị
const id = (value) => String(value || '');
const round = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const same = (a, b) => Math.abs(round(a) - round(b)) < 0.001;
const editable = ['DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'];
const fail = (condition, message, code, status = 400) => {
  if (!condition) throw new ReceiptError(message, code, status);
};
const accessible = (location, user) => canAccessLocation(location, user);
const stockQuantity = (value, unit, field) => {
  const numeric = Number(value);
  const multiplier = isFractionalMaterialUnit(unit) ? 1000 : 1;
  fail(value !== '' && value != null && Number.isFinite(numeric) && numeric >= 0 &&
    Math.abs(numeric * multiplier - Math.round(numeric * multiplier)) < 0.000001,
  `${field} không hợp lệ theo đơn vị ${unit}`, 'INVALID_QUANTITY');
  return round(numeric);
};
// Chuẩn hóa mã chứng từ giao (bỏ khoảng trắng thừa, viết hoa)
const deliveryCode = (value) => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();

/** Giữ nguyên thông tin người kiểm hàng gốc khi phiếu nhập gắn với yêu cầu được sửa hoặc xác nhận. */
const restoreRequestInspection = (request, lines) => {
  const sources = request.requestLines?.length ? request.requestLines : request.receiptLines || [];
  for (const line of lines) {
    const key = String(line.requestLineId || line.clientLineId || '');
    const source = sources.find((item) => String(item.clientLineId || id(item.rawMaterialId)) === key &&
      id(item.rawMaterialId) === id(line.rawMaterialId));
    if (!source?.inspectedByUserId || !source.inspectedAt) continue;
    line.inspectedByUserId = source.inspectedByUserId;
    line.inspectedAt = source.inspectedAt;
    if (!line.inspectionConclusion && !line.qualityInspectionRef)
      line.inspectionConclusion = source.inspectionConclusion || source.qualityInspectionRef || '';
  }
};

/** Trả về danh mục và các vị trí kho mà người dùng được phép thao tác, để chọn trên form. */
export async function getSupplierReceiptOptions(user) {
  const [base, materials, usedNames] = await Promise.all([getReceiptOptions(user), RawMaterial.find({
    isActive: true, isDeleted: { $ne: true },
  }).select('materialCode materialName materialType category color widthCm gsm unit unitCost').sort({ materialCode: 1 }).lean(),
  getRecentExternalSupplierNames(user)]);
  // Các tên hiện đã khớp với nhà cung cấp trong danh mục thì đã được gợi ý qua `suppliers`.
  const catalog = new Set((base.suppliers || []).map((item) => supplierNameKey(item.supplierName)));
  const externalSuppliers = usedNames.filter((name) => !catalog.has(supplierNameKey(name)))
    .slice(0, EXTERNAL_SUPPLIER_SUGGESTION_LIMIT);
  return { ...base, materials, externalSuppliers };
}

const EXTERNAL_SUPPLIER_SUGGESTION_LIMIT = 200;
// Chuẩn hóa tên nhà cung cấp để so sánh không phân biệt hoa thường / khoảng trắng
const supplierNameKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');

/**
 * Đọc các tên nhà cung cấp được gõ tự do trên phiếu nhập ngoài kế hoạch (không có supplierId), mới nhất trước.
 * Loại trùng không phân biệt hoa thường bằng JS vì $toLower của Mongo không xử lý đúng chữ tiếng Việt.
 */
async function getRecentExternalSupplierNames(user) {
  // aggregate() không ép kiểu của Mongoose, nên phạm vi kho phải đổi sang ObjectId tại đây.
  const scope = locationScopeFilter('receivingLocationId', user);
  if (scope.receivingLocationId) scope.receivingLocationId = { $in: (scope.receivingLocationId.$in || [])
    .filter((value) => mongoose.isValidObjectId(value)).map((value) => new mongoose.Types.ObjectId(String(value))) };
  const rows = await MaterialTicket.aggregate([
    { $match: { ticketType: 'INBOUND_FROM_SUPPLIER', receiptSource: 'DIRECT', isDeleted: { $ne: true },
      status: { $ne: 'CANCELLED' }, supplierId: null, purchaseSourceName: { $nin: [null, ''] }, ...scope } },
    { $group: { _id: { $trim: { input: '$purchaseSourceName' } }, lastUsedAt: { $max: '$createdAt' } } },
    { $match: { _id: { $ne: '' } } },
    { $sort: { lastUsedAt: -1 } },
    // Lấy dư thêm để bù các biến thể hoa thường / khoảng trắng và các tên trùng danh mục bị loại sau khi gom nhóm.
    { $limit: EXTERNAL_SUPPLIER_SUGGESTION_LIMIT * 3 },
  ]);
  const seen = new Set();
  const names = [];
  for (const row of rows) {
    const name = row._id.replace(/\s+/g, ' ');
    const key = supplierNameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/** Tạo nguyên phụ liệu mới trong danh mục trước khi được chọn trên phiếu nhập. */
export async function createSupplierMaterial(input) {
  const materialCode = String(input.materialCode || '').trim().toUpperCase();
  const materialName = String(input.materialName || '').trim();
  fail(/^[\p{L}\p{N}._-]{2,40}$/u.test(materialCode) && materialName.length >= 2 && materialName.length <= 160,
    'Mã hoặc tên nguyên phụ liệu không hợp lệ', 'INVALID_MATERIAL');
  fail(['FABRIC', 'AUXILIARY'].includes(input.materialType), 'Loại nguyên phụ liệu không hợp lệ', 'INVALID_MATERIAL_TYPE');
  fail((input.materialType === 'FABRIC' ? ['FABRIC_ROLL'] :
    ['BUTTON', 'THREAD', 'ZIPPER', 'CARE_LABEL', 'PACKAGING_BAG', 'NEEDLE', 'CHALK', 'MARKER', 'ACCESSORY', 'OTHER'])
    .includes(input.category),
    'Danh mục không khớp loại nguyên phụ liệu', 'INVALID_MATERIAL_CATEGORY');
  const unit = normalizeMaterialUnit(input.unit);
  fail(isValidMaterialUnitForType(unit, input.materialType), 'Đơn vị tồn không hợp lệ', 'INVALID_MATERIAL_UNIT');
  const widthErr = validateFabricWidthCm(input.widthCm, { allowEmpty: true, allowZero: false, label: 'Khổ vải (cm)' });
  fail(!widthErr, widthErr || 'Khổ vải không hợp lệ', 'INVALID_WIDTH');
  const gsmErr = validateFabricGsm(input.gsm, { allowEmpty: true, allowZero: false, label: 'Định lượng vải (g/m²)' });
  fail(!gsmErr, gsmErr || 'Định lượng vải không hợp lệ', 'INVALID_GSM');
  const widthCm = input.widthCm === '' || input.widthCm == null ? undefined : Number(input.widthCm);
  const gsm = input.gsm === '' || input.gsm == null ? undefined : Number(input.gsm);
  const unitCost = Number(input.unitCost);
  fail(Number.isFinite(unitCost) && unitCost >= 0, 'Đơn giá không hợp lệ', 'INVALID_UNIT_COST');
  return RawMaterial.create({ materialCode, materialName, materialType: input.materialType,
    category: input.category, unit, color: String(input.color || '').trim().slice(0, 80),
    widthCm, gsm, unitCost });
}

/** UC-063 - Tìm kiếm phiếu nhập đã lưu, không cộng lẫn số lượng của các đơn vị khác nhau. */
export async function listSupplierReceipts(query, user) {
  const page = query.page == null ? 1 : Number(query.page);
  fail(Number.isSafeInteger(page) && page > 0 && Number.isSafeInteger((page - 1) * 100),
    'Trang danh sách phiếu nhập không hợp lệ', 'INVALID_PAGE');
  const filter = { ticketType: 'INBOUND_FROM_SUPPLIER', isDeleted: { $ne: true },
    ...locationScopeFilter('receivingLocationId', user) };
  if (query.source) {
    fail(['PLAN', 'DIRECT'].includes(query.source), 'Nguồn nhập không hợp lệ', 'INVALID_SOURCE');
    filter.inboundPlanId = query.source === 'PLAN' ? { $exists: true, $ne: null } : { $exists: false };
  }
  if (query.inboundRequestId) {
    fail(mongoose.isValidObjectId(query.inboundRequestId), 'Yêu cầu nhập kho không hợp lệ', 'INVALID_INBOUND_REQUEST');
    filter.inboundRequestId = query.inboundRequestId;
  }
  if (query.supplierId) {
    fail(mongoose.isValidObjectId(query.supplierId), 'Nhà cung cấp không hợp lệ', 'INVALID_SUPPLIER');
    filter.supplierId = query.supplierId;
  }
  if (query.locationId) {
    fail(mongoose.isValidObjectId(query.locationId) && accessible({ _id: query.locationId }, user),
      'Kho lọc không hợp lệ', 'INVALID_LOCATION');
    filter.receivingLocationId = query.locationId;
  }
  if (query.status) {
    fail([...editable, 'COMPLETED', 'CANCELLED'].includes(query.status), 'Trạng thái không hợp lệ', 'INVALID_STATUS');
    filter.status = query.status;
  }
  if (query.code) {
    const search = String(query.code).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matchingMaterials = await RawMaterial.find({ $or: [
      { materialName: { $regex: search, $options: 'i' } },
      { materialCode: { $regex: search, $options: 'i' } },
    ] }).select('_id').lean();
    filter.$or = [{ ticketCode: { $regex: search, $options: 'i' } },
      { 'receiptLines.rawMaterialId': { $in: matchingMaterials.map((item) => item._id) } }];
  }
  if (query.from || query.to) {
    filter.receivedAt = {};
    if (query.from) filter.receivedAt.$gte = new Date(`${query.from}T00:00:00.000+07:00`);
    if (query.to) filter.receivedAt.$lte = new Date(`${query.to}T23:59:59.999+07:00`);
    fail(Object.values(filter.receivedAt).every((date) => !Number.isNaN(date.getTime())), 'Ngày lọc không hợp lệ', 'INVALID_DATE');
  }
  const receipts = await MaterialTicket.find(filter)
    .select('ticketCode draftKey receiptSource inboundPlanId inboundRequestId deliveryBatchId supplierId purchaseSourceName purchasedByName supplierDeliveryCode receivingLocationId receivedAt createdByManagerId status createdAt confirmedAt receiptLines.rawMaterialId receiptLines.actualQty receiptLines.acceptedQty receiptLines.rejectedQty receiptLines.unitCost receiptLines.rolls')
    .populate('supplierId', 'supplierName supplierCode')
    .populate('receivingLocationId', 'locationCode')
    .populate('createdByManagerId', 'fullName')
    .populate('receiptLines.rawMaterialId', 'materialCode materialName color unit imageUrl images')
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 100).limit(100).lean();

  if (receipts.length > 0) {
    const receiptIds = receipts.map((r) => r._id);
    const createdRolls = await FabricRoll.find({ inboundTicketId: { $in: receiptIds }, isDeleted: { $ne: true } })
      .populate('locationId', 'locationCode')
      .select('inboundTicketId rawMaterialId rollBarcode initialLengthMeters currentLengthMeters locationId')
      .lean();
    const rollsByTicketAndMat = new Map();
    for (const roll of createdRolls) {
      const key = `${id(roll.inboundTicketId)}:${id(roll.rawMaterialId)}`;
      if (!rollsByTicketAndMat.has(key)) rollsByTicketAndMat.set(key, []);
      rollsByTicketAndMat.get(key).push({
        rollBarcode: roll.rollBarcode,
        lengthMeters: roll.initialLengthMeters ?? roll.currentLengthMeters ?? 0,
        currentLengthMeters: roll.currentLengthMeters ?? 0,
        locationCode: roll.locationId?.locationCode || '',
      });
    }
    for (const r of receipts) {
      for (const line of r.receiptLines || []) {
        const key = `${id(r._id)}:${id(line.rawMaterialId?._id || line.rawMaterialId)}`;
        line.fabricRolls = rollsByTicketAndMat.get(key) || [];
      }
    }
  }
  return receipts;
}

/** UC-063 - Đọc một phiếu nhập (đang sửa hoặc đã xác nhận) và tên nguyên phụ liệu hiện tại. */
export async function getSupplierReceipt(receiptId, user) {
  fail(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const receipt = await MaterialTicket.findOne({ _id: receiptId, ticketType: 'INBOUND_FROM_SUPPLIER', isDeleted: { $ne: true } })
    .populate('inboundPlanId', 'planCode')
    .populate({ path: 'inboundRequestId', select: 'ticketCode inboundPlanId', populate: { path: 'inboundPlanId', select: 'planCode' } })
    .populate('receivingLocationId', 'locationCode rackCode shelfCode rackName')
    .lean();
  fail(receipt, 'Không tìm thấy phiếu nhập', 'RECEIPT_NOT_FOUND', 404);
  fail(accessible({ _id: receipt.receivingLocationId?._id || receipt.receivingLocationId }, user), 'Bạn không có quyền xem phiếu này', 'RECEIPT_FORBIDDEN', 403);
  const materials = await RawMaterial.find({ _id: { $in: receipt.receiptLines.map((line) => line.rawMaterialId) } })
    .select('materialCode materialName materialType category color widthCm gsm unit imageUrl images').lean();
  return { receipt, materials };
}

/** Lấy lại phiếu nháp đã tạo khi response HTTP bị mất, không tạo thêm phiếu mới. */
export async function getSupplierReceiptByDraftKey(key, user) {
  fail(/^[A-Za-z0-9_-]{8,100}$/.test(String(key || '')), 'Mã tạo phiếu không hợp lệ', 'INVALID_DRAFT_KEY');
  const receipt = await MaterialTicket.findOne({ draftKey: key, ticketType: 'INBOUND_FROM_SUPPLIER',
    createdByManagerId: user._id, isDeleted: { $ne: true } }).select('_id').lean();
  fail(receipt, 'Không tìm thấy bản nháp đã tạo', 'RECEIPT_NOT_FOUND', 404);
  return getSupplierReceipt(receipt._id, user);
}

/** Tìm các mã chứng từ giao trùng để quản lý xem lại, không chặn các lần giao tách đợt hợp lệ. */
export async function findDeliveryMatches(supplierId, code, excludeId) {
  fail(mongoose.isValidObjectId(supplierId), 'Nhà cung cấp không hợp lệ', 'INVALID_SUPPLIER');
  const normalized = deliveryCode(code);
  if (!normalized) return [];
  return MaterialTicket.find({ supplierId, supplierDeliveryCode: normalized,
    ticketType: 'INBOUND_FROM_SUPPLIER', isDeleted: { $ne: true },
    ...(mongoose.isValidObjectId(excludeId) ? { _id: { $ne: excludeId } } : {}) })
    .select('ticketCode status receivedAt').limit(10).lean();
}

/** Dựng các dòng kiểm hàng do máy chủ quản lý từ các nguyên phụ liệu đang hoạt động trong danh mục. */
export async function validateSupplierReceiptDraft(input, user, previousReceipt) {
  const direct = input.receiptSource === 'DIRECT';
  fail(!input.inboundRequestId || direct, 'Phiếu theo yêu cầu phải là phiếu nhận trực tiếp', 'REQUEST_SOURCE_INVALID');
  fail(!previousReceipt || id(input.inboundRequestId) === id(previousReceipt.inboundRequestId),
    'Không được đổi yêu cầu của phiếu nhập', 'REQUEST_IMMUTABLE', 409);
  const context = direct ? null : await getDeliveryBatchContext(input.inboundPlanId, input.deliveryBatchId, user);
  fail(!direct || !input.inboundPlanId && !input.deliveryBatchId,
    'Phiếu ngoài kế hoạch không được liên kết kế hoạch', 'DIRECT_PLAN_LINK');
  fail(direct || mongoose.isValidObjectId(input.supplierId), 'Cần chọn nhà cung cấp', 'SUPPLIER_REQUIRED');
  fail(!input.supplierId || mongoose.isValidObjectId(input.supplierId), 'Nhà cung cấp không hợp lệ', 'INVALID_SUPPLIER');
  const supplier = input.supplierId ? await Supplier.findOne({ _id: input.supplierId, isActive: true,
    isDeleted: { $ne: true } }).select('_id supplierName').lean() : null;
  fail(!input.supplierId || supplier, 'Nhà cung cấp không còn hoạt động', 'SUPPLIER_UNAVAILABLE', 409);
  const purchaseSourceName = String(input.purchaseSourceName || supplier?.supplierName || '').trim();
  // Phiếu nhập trực tiếp (ngoài kế hoạch) có thể chọn nhà cung cấp trong danh mục, gõ tên nhà cung cấp ngoài, hoặc để trống.
  fail(!direct || purchaseSourceName.length <= 160, 'Tên nhà cung cấp quá dài', 'PURCHASE_SOURCE_INVALID');
  const purchasedByName = String(input.purchasedByName || user.fullName || '').trim();
  fail(!direct || purchasedByName.length >= 2 && purchasedByName.length <= 120,
    'Người mua không hợp lệ', 'PURCHASER_REQUIRED');
  const derivedLineLocationId = (() => {
    for (const l of (Array.isArray(input.receiptLines) ? input.receiptLines : [])) {
      const rollLoc = (Array.isArray(l?.rolls) ? l.rolls : []).find((r) => mongoose.isValidObjectId(r?.locationId))?.locationId;
      if (rollLoc) return rollLoc;
      for (const lot of (Array.isArray(l?.lots) ? l.lots : [])) {
        const allocLoc = (Array.isArray(lot?.allocations) ? lot.allocations : []).find((a) => mongoose.isValidObjectId(a?.locationId))?.locationId;
        if (allocLoc) return allocLoc;
      }
    }
    return null;
  })();
  const resolvedReceivingLocationId = derivedLineLocationId || input.receivingLocationId;
  fail(mongoose.isValidObjectId(resolvedReceivingLocationId), 'Cần chọn vị trí dự kiến cho nguyên phụ liệu', 'LOCATION_REQUIRED');
  const location = await WarehouseLocation.findOne({ _id: resolvedReceivingLocationId, warehouseType: 'RAW_MATERIAL',
    status: 'ACTIVE', isFrozenForStocktake: false, isDeleted: { $ne: true } }).select('_id zoneCode layoutBin').lean();
  fail(location && accessible(location, user), 'Kho nhận không hoạt động hoặc bạn không có quyền', 'LOCATION_FORBIDDEN', 403);
  // UC-062 - [QUẢN LÝ KHU KHO] Phiếu nhập ngoài kế hoạch nhận tại ô kệ của bất kỳ khu nguyên phụ liệu nào
  // trên sơ đồ (location đã lọc warehouseType RAW_MATERIAL ở trên) trên sơ đồ kho.
  fail(!direct || input.inboundRequestId || location.layoutBin,
    'Phiếu ngoài kế hoạch phải nhận tại ô kệ của khu nguyên phụ liệu', 'DIRECT_WAREHOUSE_REQUIRED');
  fail(direct || id(context.plan.supplierId) === id(supplier._id) && id(context.warehouse._id) === id(location._id),
    'Nhà cung cấp hoặc kho nhận không khớp kế hoạch', 'PLAN_RECEIPT_MISMATCH', 409);
  // Form gửi giá trị chỉ có ngày theo giờ Việt Nam; nếu hiểu là nửa đêm UTC thì
  // ngày hôm nay sẽ bị lệch 7 giờ về tương lai trong khoảng 00:00 - 07:00.
  const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(input.receivedAt || ''))
    ? new Date(`${input.receivedAt}T00:00:00+07:00`) : new Date(input.receivedAt);
  fail(input.receivedAt && !Number.isNaN(receivedAt.getTime()) && receivedAt <= new Date(),
    'Ngày nhận không hợp lệ hoặc ở tương lai', 'INVALID_DATE');
  const handoverName = String(input.handoverName || '').trim();
  fail(!handoverName || handoverName.length >= 2 && handoverName.length <= 120,
    'Tên người giao không hợp lệ', 'INVALID_HANDOVER');
  const code = deliveryCode(input.supplierDeliveryCode);
  fail(code.length <= 80, 'Mã chứng từ quá dài', 'INVALID_DELIVERY_CODE');
  fail(String(input.receiptNote || '').length <= 500, 'Ghi chú quá dài', 'INVALID_NOTE');
  let replacementForTicketId;
  if (input.replacementForTicketId) {
    fail(!direct, 'Phiếu ngoài kế hoạch không dùng liên kết giao bù', 'DIRECT_RETURN_LINK');
    fail(mongoose.isValidObjectId(input.replacementForTicketId), 'Phiếu trả gốc không hợp lệ', 'INVALID_RETURN_SOURCE');
    const source = await MaterialTicket.findOne({ _id: input.replacementForTicketId,
      supplierId: supplier._id, status: 'COMPLETED', 'supplierReturns.status': 'RETURNED',
      ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_FROM_SUPPLIER'] } }).select('_id inboundPlanId deliveryBatchId').lean();
    fail(source, 'Phiếu trả gốc chưa bàn giao hoặc không cùng NCC', 'INVALID_RETURN_SOURCE');
    fail(id(source.inboundPlanId) === id(context.plan._id) && id(source.deliveryBatchId) === id(context.batch._id),
      'Phiếu giao bù phải thuộc cùng kế hoạch và đợt giao', 'RETURN_BATCH_MISMATCH', 409);
    replacementForTicketId = source._id;
  }
  fail(Array.isArray(input.receiptLines) && input.receiptLines.length <= 100,
    'Danh sách nguyên phụ liệu không hợp lệ', 'INVALID_LINES');
  const materialIds = input.receiptLines.map((line) => id(line.rawMaterialId));
  fail((direct || new Set(materialIds).size === materialIds.length) && materialIds.every(mongoose.isValidObjectId),
    'Nguyên phụ liệu bị trùng hoặc không hợp lệ', 'DUPLICATE_MATERIAL');
  if (direct) {
    const lineKeys = input.receiptLines.map((line) => String(line.clientLineId || ''));
    fail(new Set(lineKeys).size === lineKeys.length, 'Dòng phiếu bị trùng', 'DUPLICATE_LINE');
  }
  const materials = await RawMaterial.find({ _id: { $in: materialIds }, isActive: true, isDeleted: { $ne: true } }).lean();
  const byMaterial = new Map(materials.map((item) => [id(item._id), item]));
  const lineSupplierIds = [...new Set(input.receiptLines.map((line) => id(line.supplierId)).filter(Boolean))];
  const lineSuppliers = lineSupplierIds.length ? await Supplier.find({ _id: { $in: lineSupplierIds }, isActive: true,
    isDeleted: { $ne: true } }).select('_id supplierName').lean() : [];
  fail(lineSuppliers.length === lineSupplierIds.length, 'Nhà cung cấp của một dòng không còn hoạt động', 'SUPPLIER_UNAVAILABLE', 409);
  const lineSupplierById = new Map(lineSuppliers.map((item) => [id(item._id), item]));
  const previousLines = new Map((previousReceipt?.receiptLines || []).map((line) => [id(line.rawMaterialId), line]));
  fail(materialIds.every((materialId) => byMaterial.has(materialId)), 'Có nguyên phụ liệu không còn hoạt động', 'MATERIAL_UNAVAILABLE', 409);
  const batchItems = new Map((context?.batch.items || []).map((item) => [id(item.rawMaterialId), item]));
  fail(direct || materialIds.every((materialId) => batchItems.has(materialId)),
    'Chỉ được nhận nguyên phụ liệu thuộc đợt giao', 'UNPLANNED_MATERIAL');
  const seenObjects = new Set();
  const lines = input.receiptLines.map((line) => {
    const material = byMaterial.get(id(line.rawMaterialId));
    const unit = material.unit;
    const requestLinked = Boolean(input.inboundRequestId);
    const usesCatalogCost = !requestLinked && (line.unitCost === '' || line.unitCost == null);
    const unitCost = requestLinked && (line.unitCost === '' || line.unitCost == null)
      ? undefined : Number(usesCatalogCost ? material.unitCost : line.unitCost);
    fail(unitCost == null && requestLinked || Number.isFinite(unitCost) && unitCost >= 0 && unitCost <= 1e12 &&
      Math.abs(unitCost * 100 - Math.round(unitCost * 100)) < 0.000001,
      'Đơn giá nhập không hợp lệ', 'INVALID_UNIT_COST');
    const zeroCostReason = String(line.zeroCostReason ||
      (usesCatalogCost && unitCost === 0 ? 'Đơn giá danh mục bằng 0' : '')).trim().slice(0, 300);
    const actualQty = stockQuantity(line.actualQty ?? 0, unit, 'Thực nhận');
    const acceptedQty = stockQuantity(line.acceptedQty ?? 0, unit, 'Đạt');
    const rejectedQty = stockQuantity(line.rejectedQty ?? 0, unit, 'Không đạt');
    const pendingQty = stockQuantity(line.pendingQty ?? 0, unit, 'Chờ kiểm tra');
    const lineKey = direct ? String(line.clientLineId || '') : id(line.rawMaterialId);
    fail(!direct || /^[A-Za-z0-9_-]{8,100}$/.test(lineKey), 'Mã dòng phiếu không hợp lệ', 'INVALID_LINE_KEY');
    const previous = direct ? (previousReceipt?.receiptLines || []).find((item) => item.clientLineId === lineKey)
      : previousLines.get(lineKey);
    const inspectionChanged = !previous || !['actualQty', 'acceptedQty', 'rejectedQty', 'pendingQty'].every((key) =>
      same(previous[key], { actualQty, acceptedQty, rejectedQty, pendingQty }[key])) ||
      String(previous.inspectionConclusion || '') !== String(line.inspectionConclusion || '').trim() ||
      String(previous.qualityInspectionRef || '') !== String(line.qualityInspectionRef || '').trim();
    fail(requestLinked || same(actualQty, acceptedQty + rejectedQty + pendingQty),
      'Thực nhận phải bằng đạt + không đạt + chờ kiểm tra', 'INSPECTION_TOTAL_MISMATCH');
    const batchItem = batchItems.get(id(material._id));
    fail(direct || acceptedQty <= round(batchItem.plannedQty - (batchItem.acceptedQty || 0)) + .0001,
      'Lượng đạt vượt phần còn thiếu của đợt giao', 'BATCH_EXCEEDED', 409);
    const rolls = Array.isArray(line.rolls) ? line.rolls : [];
    const lots = Array.isArray(line.lots) ? line.lots : [];
    fail(rolls.length + lots.length <= 500 && (material.materialType === 'FABRIC' ? !lots.length : !rolls.length),
      'Chi tiết cây/lô không khớp nguyên phụ liệu', 'INVALID_OBJECT_TYPE');
    const clientIds = [...rolls, ...lots].map((item) => String(item.clientLineId || ''));
    fail(clientIds.every((key) => /^[A-Za-z0-9_-]{1,80}$/.test(key) && !seenObjects.has(key)) &&
      new Set(clientIds).size === clientIds.length, 'Mã dòng cây/lô bị trùng', 'DUPLICATE_OBJECT');
    clientIds.forEach((key) => seenObjects.add(key));
    const lineSupplier = lineSupplierById.get(id(line.supplierId));
    return { rawMaterialId: material._id, clientLineId: direct ? lineKey : undefined,
      requestLineId: requestLinked ? String(line.requestLineId || line.clientLineId || '') : undefined,
      supplierId: lineSupplier?._id || (requestLinked ? undefined : supplier?._id),
      supplierNameSnapshot: String(line.supplierNameSnapshot || lineSupplier?.supplierName ||
        (requestLinked ? '' : purchaseSourceName)).trim() || undefined,
      deliveryBatchItemId: batchItem?._id, unitCost, zeroCostReason,
      supplierDeclaredQty: line.supplierDeclaredQty === '' || line.supplierDeclaredQty == null
        ? undefined : stockQuantity(line.supplierDeclaredQty, unit, 'NCC báo giao'),
      actualQty, acceptedQty, rejectedQty, pendingQty,
      defectReason: String(line.defectReason || '').trim().slice(0, 500),
      qualityInspectionRef: String(line.qualityInspectionRef || '').trim().slice(0, 120),
      inspectedByUserId: requestLinked ? line.inspectedByUserId :
        actualQty > pendingQty ? inspectionChanged ? user._id : previous.inspectedByUserId : undefined,
      inspectedAt: requestLinked ? line.inspectedAt :
        actualQty > pendingQty ? inspectionChanged ? new Date() : previous.inspectedAt : undefined,
      inspectionConclusion: String(line.inspectionConclusion || '').trim().slice(0, 120),
      inspectionNote: String(line.inspectionNote || '').trim().slice(0, 500),
      rolls: rolls.map((roll) => ({ clientLineId: roll.clientLineId,
        supplierRollCode: String(roll.supplierRollCode || '').trim().slice(0, 80),
        lotCode: String(roll.lotCode || '').trim().slice(0, 80),
        widthCm: (() => {
          const rawWidth = roll.widthCm === '' || roll.widthCm == null ? 0 : Number(roll.widthCm);
          if (rawWidth !== 0) {
            const rollWidthErr = validateFabricWidthCm(rawWidth, { allowEmpty: false, allowZero: false, label: 'Khổ vải thực tế (cm)' });
            fail(!rollWidthErr, rollWidthErr || 'Khổ vải không hợp lệ', 'INVALID_WIDTH');
          }
          return rawWidth;
        })(), lengthMeters: stockQuantity(roll.lengthMeters ?? 0, 'METER', 'Chiều dài cây'),
        weightKg: stockQuantity(roll.weightKg ?? 0, 'KG', 'Cân nặng cây'), quality: roll.quality || undefined,
        defectReason: String(roll.defectReason || '').trim().slice(0, 500), locationId: roll.locationId || undefined })),
      lots: lots.map((lot) => ({ clientLineId: lot.clientLineId,
        supplierLotCode: String(lot.supplierLotCode || '').trim().slice(0, 80),
        packageUnit: String(lot.packageUnit || '').trim().slice(0, 40),
        packageCount: stockQuantity(lot.packageCount ?? 0, 'PIECE', 'Số bao gói'),
        unitsPerPackage: stockQuantity(lot.unitsPerPackage ?? 0, unit, 'Quy cách bao gói'),
        countedQty: stockQuantity(lot.countedQty ?? 0, unit, 'Số thực kiểm'), quality: lot.quality || undefined,
        defectReason: String(lot.defectReason || '').trim().slice(0, 500),
        allocations: (Array.isArray(lot.allocations) ? lot.allocations : []).map((item) => ({
          locationId: item.locationId || undefined, quantity: stockQuantity(item.quantity ?? 0, unit, 'Số phân bổ') })) })),
    };
  });
  const hasPending = lines.some((line) => line.pendingQty > 0);
  const hasObjects = lines.length > 0 && lines.some((line) => line.actualQty > 0) && lines.every((line) => {
    const objects = byMaterial.get(id(line.rawMaterialId)).materialType === 'FABRIC' ? line.rolls : line.lots;
    return same(objects.reduce((sum, item) => sum + (item.lengthMeters ?? item.countedQty), 0), line.actualQty);
  });
  const inboundRequest = input.inboundRequestId
    ? await validateInboundRequestReceipt(input.inboundRequestId, lines) : null;
  if (inboundRequest) restoreRequestInspection(inboundRequest, lines);
  if (previousReceipt?.inboundRequestId) fail(Number(previousReceipt.inboundRequestVersion || 0) ===
    Number(inboundRequest?.requestVersion || 0),
  'Yêu cầu đã thay đổi; hãy tải lại trước khi lưu phân bổ', 'REQUEST_VERSION_CONFLICT', 409);
  return { receiptSource: direct ? 'DIRECT' : 'PLAN',
    inboundRequestId: input.inboundRequestId || undefined,
    inboundRequestVersion: inboundRequest ? inboundRequest.requestVersion || 0 : undefined,
    inboundPlanId: context?.plan._id, deliveryBatchId: context?.batch._id,
    supplierId: supplier?._id, purchaseSourceName: direct ? purchaseSourceName : undefined,
    purchasedByName: direct ? purchasedByName : undefined,
    supplierDeliveryCode: code || undefined, replacementForTicketId, receivedAt,
    handoverName, receivingLocationId: location._id, receiptNote: String(input.receiptNote || '').trim(),
    receiptLines: lines, status: hasPending && !input.inboundRequestId ? 'WAITING_QC' : hasObjects ? 'READY_TO_CONFIRM' : 'DRAFT' };
}

/** Tạo phiếu nhập trực tiếp với mã dễ đọc được cấp nguyên tử (không trùng). */
export async function createSupplierReceipt(input, user) {
  const draftKey = String(input.draftKey || '').trim();
  fail(/^[A-Za-z0-9_-]{8,100}$/.test(draftKey), 'Thiếu mã thao tác tạo phiếu', 'DRAFT_KEY_REQUIRED');
  const canonical = { ...input };
  delete canonical.draftKey;
  const draftFingerprint = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  const existing = await MaterialTicket.findOne({ draftKey, ticketType: 'INBOUND_FROM_SUPPLIER' });
  if (existing) {
    fail(id(existing.createdByManagerId) === id(user._id), 'Mã tạo phiếu thuộc phiên khác', 'DRAFT_KEY_REUSED', 409);
    fail(existing.draftFingerprint === draftFingerprint, 'Mã tạo phiếu đã dùng cho nội dung khác', 'DRAFT_KEY_REUSED', 409);
    return existing;
  }
  const draft = await validateSupplierReceiptDraft(input, user);
  // Kế thừa mã yêu cầu gốc (VD: PNNL-000018-N1) để Garment và Quản lý kho đối chiếu cùng 1 mã phiếu, không làm nhảy bộ đếm PNNL.
  let ticketCode = '';
  if (draft.inboundRequestId) {
    const parentReq = await MaterialTicket.findById(draft.inboundRequestId).select('ticketCode').lean();
    if (parentReq?.ticketCode) {
      let attempt = (await MaterialTicket.countDocuments({
        inboundRequestId: draft.inboundRequestId,
        ticketType: 'INBOUND_FROM_SUPPLIER',
      })) + 1;
      while (attempt <= 99) {
        const candidate = `${parentReq.ticketCode}-N${attempt}`;
        const taken = await MaterialTicket.exists({ ticketCode: candidate });
        if (!taken) {
          ticketCode = candidate;
          break;
        }
        attempt += 1;
      }
    }
  }
  if (!ticketCode) {
    ticketCode = await CounterSequence.getNextSequence('MATERIAL_INBOUND_TICKET', 'PNNL', 6);
  }
  try { return await MaterialTicket.create({ ...draft, ticketCode, ticketType: 'INBOUND_FROM_SUPPLIER',
    draftKey, draftFingerprint, createdByManagerId: user._id, receiptVersion: 0 }); }
  catch (error) {
    if (error.code !== 11000) throw error;
    const retry = await MaterialTicket.findOne({ draftKey, ticketType: 'INBOUND_FROM_SUPPLIER' });
    if (!retry) throw error;
    fail(id(retry.createdByManagerId) === id(user._id), 'Mã tạo phiếu thuộc phiên khác', 'DRAFT_KEY_REUSED', 409);
    fail(retry.draftFingerprint === draftFingerprint, 'Mã tạo phiếu đã dùng cho nội dung khác', 'DRAFT_KEY_REUSED', 409);
    return retry;
  }
}

/** Chỉ thay thế bản nháp khi đúng version hiện tại. */
export async function updateSupplierReceipt(receiptId, input, user) {
  const { receipt } = await getSupplierReceipt(receiptId, user);
  fail(editable.includes(receipt.status), 'Phiếu không còn chỉnh sửa được', 'RECEIPT_LOCKED', 409);
  fail(Number(input.expectedVersion) === receipt.receiptVersion, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  fail(id(input.inboundPlanId) === id(receipt.inboundPlanId) && id(input.deliveryBatchId) === id(receipt.deliveryBatchId),
    'Không được chuyển phiếu sang kế hoạch hoặc đợt khác', 'BATCH_IMMUTABLE', 409);
  fail((input.receiptSource === 'DIRECT') === (receipt.receiptSource === 'DIRECT'),
    'Không được đổi nguồn nhập của phiếu', 'SOURCE_IMMUTABLE', 409);
  const draft = await validateSupplierReceiptDraft(input, user, receipt);
  const updated = await MaterialTicket.findOneAndUpdate({ _id: receiptId, receiptVersion: receipt.receiptVersion,
    status: { $in: editable } }, { $set: draft, $inc: { receiptVersion: 1 } }, { new: true, runValidators: true });
  fail(updated, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
  return updated;
}

/** Hủy phiếu nhưng vẫn giữ để kiểm toán, không thay đổi tồn kho. */
export async function cancelSupplierReceipt(receiptId, input, user) {
  const { receipt } = await getSupplierReceipt(receiptId, user);
  fail(editable.includes(receipt.status) && Number(input.expectedVersion) === receipt.receiptVersion,
    'Phiếu đã thay đổi hoặc không thể hủy', 'VERSION_CONFLICT', 409);
  const result = await MaterialTicket.findOneAndUpdate({ _id: receiptId, receiptVersion: receipt.receiptVersion,
    status: { $in: editable } }, { $set: { status: 'CANCELLED' }, $inc: { receiptVersion: 1 } }, { new: true });
  fail(result, 'Phiếu đã thay đổi', 'VERSION_CONFLICT', 409);
  return result;
}

/** Tải lên chứng từ giao (giới hạn dung lượng) và ghi URL cố định vào phiếu nhập còn sửa được. */
export async function uploadSupplierReceiptAttachment(receiptId, bytes, mimeType, fileName, user) {
  const { receipt } = await getSupplierReceipt(receiptId, user);
  fail(editable.includes(receipt.status), 'Phiếu đã khóa chứng từ', 'RECEIPT_LOCKED', 409);
  const maxBytes = Number(process.env.MATERIAL_RECEIPT_ATTACHMENT_MAX_BYTES) || 5 * 1024 * 1024;
  fail(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxBytes,
    'Tệp rỗng hoặc vượt giới hạn dung lượng', 'INVALID_ATTACHMENT_SIZE');
  const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  fail(allowed.includes(mimeType), 'Định dạng chứng từ không được hỗ trợ', 'INVALID_ATTACHMENT_TYPE');
  const signature = mimeType === 'application/pdf' ? bytes.subarray(0, 4).toString() === '%PDF'
    : mimeType === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : mimeType === 'image/png' ? bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  fail(signature, 'Nội dung tệp không khớp định dạng', 'INVALID_ATTACHMENT_TYPE');
  fail((receipt.receiptAttachments || []).length < 10, 'Phiếu chỉ nhận tối đa 10 chứng từ', 'ATTACHMENT_LIMIT');
  let decodedName;
  try { decodedName = decodeURIComponent(String(fileName || 'chung-tu')); }
  catch { decodedName = 'chung-tu'; }
  const name = decodedName.replace(/[\\/\r\n]/g, '').slice(0, 120);
  configureProductCloudinary();
  const publicId = `arawms/material-receipts/${receipt.ticketCode}/${randomUUID()}`;
  const resourceType = mimeType === 'application/pdf' ? 'raw' : 'image';
  const uploaded = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ public_id: publicId, resource_type: resourceType,
      overwrite: false, unique_filename: false }, (error, result) => error ? reject(error) : resolve(result));
    stream.end(bytes);
  });
  fail(uploaded?.secure_url && uploaded?.public_id, 'Không lưu được chứng từ', 'ATTACHMENT_UPLOAD_FAILED', 502);
  try {
    const attachment = { fileName: name, mimeType, url: uploaded.secure_url,
      publicId: uploaded.public_id, uploadedByUserId: user._id, uploadedAt: new Date() };
    const updated = await MaterialTicket.findOneAndUpdate({ _id: receiptId, receiptVersion: receipt.receiptVersion,
      status: { $in: editable } }, { $push: { receiptAttachments: attachment }, $inc: { receiptVersion: 1 } },
    { new: true, runValidators: true });
    fail(updated, 'Phiếu đã thay đổi; hãy tải lại trước khi đính kèm', 'VERSION_CONFLICT', 409);
    return updated;
  } catch (error) {
    await cloudinary.uploader.destroy(uploaded.public_id, { resource_type: resourceType }).catch(() => {});
    throw error;
  }
}

/** Kiểm tra lại mọi số lượng thật, quyết định chất lượng, kệ và sức chứa tại thời điểm xác nhận. */
function validateConfirmation(receipt, materials, locations, user) {
  const byMaterial = new Map(materials.map((item) => [id(item._id), item]));
  const byLocation = new Map(locations.map((item) => [id(item._id), item]));
  const allocations = new Map();
  const plannedAllocations = new Map();
  const units = new Map();
  fail(receipt.receiptLines.some((line) => line.actualQty > 0), 'Phiếu chưa có hàng thực nhận', 'EMPTY_RECEIPT');
  for (const line of receipt.receiptLines) {
    const material = byMaterial.get(id(line.rawMaterialId));
    fail(material, 'Nguyên phụ liệu không còn hoạt động', 'MATERIAL_UNAVAILABLE', 409);
    const unitCost = receipt.inboundRequestId ? line.unitCost : line.unitCost ?? material.unitCost;
    fail(unitCost == null && receipt.inboundRequestId || Number.isFinite(unitCost) && unitCost >= 0,
      'Đơn giá nhập không hợp lệ', 'INVALID_UNIT_COST');
    fail(!line.actualQty || unitCost == null || unitCost !== 0 || line.zeroCostReason?.trim().length >= 2,
      'Cần lý do khi đơn giá nhập bằng 0', 'ZERO_COST_REASON_REQUIRED');
    fail(same(line.actualQty, line.acceptedQty + line.rejectedQty + line.pendingQty), 'Kết quả kiểm nhận không khớp', 'INSPECTION_TOTAL_MISMATCH');
    fail(line.pendingQty === 0, 'Còn hàng chờ kiểm tra', 'QUALITY_PENDING');
    fail(!line.rejectedQty || line.defectReason, 'Cần lý do hàng không đạt', 'DEFECT_REASON_REQUIRED');
    fail(!line.actualQty || line.inspectedByUserId && line.inspectedAt &&
      (line.inspectionConclusion || line.qualityInspectionRef),
    'Cần người kiểm tra, thời gian và kết luận hoặc tham chiếu KCS', 'INSPECTION_REQUIRED');
    const objects = material.materialType === 'FABRIC' ? line.rolls : line.lots;
    fail(material.materialType === 'FABRIC' ? !line.lots.length : !line.rolls.length,
      'Loại cây/lô hoặc đơn vị tồn không được hỗ trợ', 'OBJECT_TYPE_INVALID');
    for (const quality of ['ACCEPTED', 'REJECTED']) {
      const total = objects.filter((item) => item.quality === quality)
        .reduce((sum, item) => sum + (material.materialType === 'FABRIC' ? item.lengthMeters : item.countedQty), 0);
      fail(same(total, quality === 'ACCEPTED' ? line.acceptedQty : line.rejectedQty),
        'Tổng cây/lô không khớp kiểm nhận', 'OBJECT_TOTAL_MISMATCH');
    }
    for (const object of objects) {
      const value = material.materialType === 'FABRIC' ? object.lengthMeters : object.countedQty;
      fail(value > 0 && ['ACCEPTED', 'REJECTED'].includes(object.quality), 'Cây/lô cần số lượng và kết quả', 'INVALID_OBJECT');
      fail(object.quality !== 'REJECTED' || object.defectReason, 'Cây/lô không đạt cần lý do', 'DEFECT_REASON_REQUIRED');
      // Author: Duy Anh. Phiếu nhập phụ liệu có thể ghi trực tiếp số lượng đếm được; quy cách đóng gói là tùy chọn trừ khi có nhập một phía.
      // Khổ vải không còn nhập khi nhận hàng (lấy theo khổ của nguyên phụ liệu khi tạo cây vải).
      fail(material.materialType === 'FABRIC' ||
        (!object.packageCount && !object.unitsPerPackage) || (object.packageCount > 0 && object.unitsPerPackage > 0),
      'Quy cách bao gói chưa đủ', 'OBJECT_DETAILS_REQUIRED');
      const destinations = material.materialType === 'FABRIC'
        ? [{ locationId: object.locationId, quantity: value }] : object.allocations;
      fail((destinations.length > 0 || object.quality === 'ACCEPTED') &&
        same(destinations.length ? destinations.reduce((sum, item) => sum + item.quantity, 0) : value, value),
        'Tổng phân bổ vị trí phải bằng số lượng cây/lô', 'LOCATION_TOTAL_MISMATCH');
      const seen = new Set();
      for (const item of destinations) {
        if (!item.locationId && object.quality === 'ACCEPTED') continue;
        const key = id(item.locationId);
        const location = byLocation.get(key);
        fail(location && item.quantity > 0 && !seen.has(key) && accessible(location, user),
          'Vị trí không hợp lệ hoặc phân bổ trùng', 'INVALID_LOCATION');
        seen.add(key);
        fail(location.warehouseType === (object.quality === 'ACCEPTED' ? 'RAW_MATERIAL' : 'DEFECT_QUARANTINE'),
          'Hàng đạt và không đạt phải ở đúng khu', 'WRONG_LOCATION_TYPE');
        fail((!location.capacityUnit || location.capacityUnit === material.unit) &&
          (!units.has(key) || units.get(key) === material.unit) &&
          (location.capacityUnit || !location.currentOccupancy), 'Đơn vị sức chứa không khớp', 'LOCATION_UNIT_MISMATCH');
        units.set(key, material.unit);
        allocations.set(key, round((allocations.get(key) || 0) + item.quantity));
        if (object.quality === 'ACCEPTED') plannedAllocations.set(key,
          round((plannedAllocations.get(key) || 0) + item.quantity));
      }
    }
  }
  for (const [key, amount] of allocations) {
    const location = byLocation.get(key);
    fail(round((location.currentOccupancy || 0) + (location.plannedReservedQty || 0) + amount) <= location.maxCapacity + 0.0001,
      `Vị trí ${location.locationCode} không đủ sức chứa`, 'LOCATION_FULL', 409);
  }
  return { allocations, plannedAllocations, units, byMaterial, byLocation };
}

/** Báo phiếu nhập NPL đã hoàn tất: kỹ thuật viên (nếu nhập theo yêu cầu của họ) hoặc kế toán (nhập từ NCC). */
async function notifyReceiptConfirmed(receipt, user) {
  try {
    const lines = receipt.receiptLines || [];
    const accepted = round(lines.reduce((sum, line) => sum + Number(line.acceptedQty || 0), 0));
    const rejected = round(lines.reduce((sum, line) => sum + Number(line.rejectedQty || 0), 0));
    const metadata = { receiptId: id(receipt._id), ticketCode: receipt.ticketCode };
    if (receipt.inboundRequestId) {
      const request = await MaterialTicket.findById(receipt.inboundRequestId)
        .select('ticketCode requestedByTechnicianId createdByUserId status').lean();
      const technicianId = request?.requestedByTechnicianId || request?.createdByUserId;
      if (technicianId) notifyWorkflow({ actor: user, type: 'INBOUND_REQUEST', metadata,
        users: [{ userId: technicianId, role: 'GARMENT_TECHNICIAN', url: ROLE_PAGES.GARMENT_TECHNICIAN.inboundVerification }],
        title: `Kho đã nhận hàng: ${request.ticketCode}`,
        message: `Kho đã xác nhận phiếu ${receipt.ticketCode} cho yêu cầu ${request.ticketCode}: đạt ${accepted}${rejected ? `, không đạt ${rejected}` : ''}.` });
      return;
    }
    notifyWorkflow({ actor: user, type: 'INBOUND_REQUEST', metadata,
      roles: { WAREHOUSE_ACCOUNTANT: ROLE_PAGES.WAREHOUSE_ACCOUNTANT.materialValuation },
      title: `Đã nhập kho NPL: ${receipt.ticketCode}`,
      message: `${user?.fullName || 'Kho'} đã xác nhận nhập ${accepted} đơn vị NPL${receipt.supplierNameSnapshot ? ` từ ${receipt.supplierNameSnapshot}` : ''}${rejected ? ` (không đạt ${rejected})` : ''}. Giá trị tồn kho NPL đã thay đổi.` });
  } catch (error) {
    console.error('[supplierReceipt] Không gửi được thông báo nhập kho:', error.message);
  }
}

/** UC-062 - Xác nhận phiếu nhập trực tiếp đúng một lần và ghi cuộn/lô, tồn kho, sổ kho và nhật ký trong một transaction. */
export async function confirmSupplierReceipt(receiptId, input, user) {
  fail(mongoose.isValidObjectId(receiptId), 'Mã phiếu không hợp lệ', 'INVALID_RECEIPT');
  const key = String(input.idempotencyKey || '').trim();
  fail(/^[A-Za-z0-9_-]{8,100}$/.test(key), 'Thiếu khóa xác nhận', 'IDEMPOTENCY_KEY_REQUIRED');
  const fingerprint = createHash('sha256').update(JSON.stringify({ expectedVersion: input.expectedVersion })).digest('hex');
  const session = await mongoose.startSession();
  try {
    let confirmed;
    await session.withTransaction(async () => {
      const receipt = await MaterialTicket.findOne({ _id: receiptId, ticketType: 'INBOUND_FROM_SUPPLIER',
        isDeleted: { $ne: true } }).session(session);
      fail(receipt, 'Không tìm thấy phiếu nhập', 'RECEIPT_NOT_FOUND', 404);
      fail(accessible({ _id: receipt.receivingLocationId }, user), 'Bạn không có quyền xác nhận', 'RECEIPT_FORBIDDEN', 403);
      if (receipt.status === 'COMPLETED') {
        fail(receipt.confirmationKey === key && receipt.confirmationFingerprint === fingerprint,
          'Phiếu đã xác nhận bằng yêu cầu khác', 'IDEMPOTENCY_CONFLICT', 409);
        confirmed = receipt;
        return;
      }
      fail(editable.includes(receipt.status), 'Phiếu không thể xác nhận', 'RECEIPT_LOCKED', 409);
      fail(Number(input.expectedVersion) === receipt.receiptVersion, 'Phiếu đã thay đổi; hãy tải lại', 'VERSION_CONFLICT', 409);
      const activeStocktake = await findFrozenStocktake('RAW_MATERIAL', session);
      fail(
        !activeStocktake,
        `Kho nguyên phụ liệu đang khóa kiểm kê (${activeStocktake?.sessionCode || ''}); tạm dừng xác nhận nhập kho.`,
        'STOCKTAKE_LOCKED',
        409,
      );
      if (receipt.inboundRequestId) {
        const request = await validateInboundRequestReceipt(receipt.inboundRequestId,
          receipt.receiptLines, session, receipt.inboundRequestVersion);
        restoreRequestInspection(request, receipt.receiptLines);
      }
      const direct = receipt.receiptSource === 'DIRECT';
      const supplierIds = [...new Set([id(receipt.supplierId), ...receipt.receiptLines.map((line) => id(line.supplierId))].filter(Boolean))];
      const suppliers = supplierIds.length ? await Supplier.find({ _id: { $in: supplierIds }, isActive: true,
        isDeleted: { $ne: true } }).session(session) : [];
      const supplierById = new Map(suppliers.map((item) => [id(item._id), item]));
      fail(suppliers.length === supplierIds.length, 'Nhà cung cấp không còn hoạt động', 'SUPPLIER_UNAVAILABLE', 409);
      fail(!direct || receipt.purchasedByName?.trim(), 'Thiếu người mua', 'DIRECT_SOURCE_REQUIRED');
      const materials = await RawMaterial.find({ _id: { $in: receipt.receiptLines.map((line) => line.rawMaterialId) },
        isActive: true, isDeleted: { $ne: true } }).session(session);
      const locationIds = new Set([id(receipt.receivingLocationId)]);
      for (const line of receipt.receiptLines) {
        for (const roll of line.rolls) locationIds.add(id(roll.locationId));
        for (const lot of line.lots) for (const item of lot.allocations) locationIds.add(id(item.locationId));
      }
      const locations = await WarehouseLocation.find({ _id: { $in: [...locationIds].filter(mongoose.isValidObjectId) }, status: 'ACTIVE',
        isFrozenForStocktake: false, isDeleted: { $ne: true } }).session(session);
      const receiving = locations.find((item) => id(item._id) === id(receipt.receivingLocationId));
      fail(receiving?.warehouseType === 'RAW_MATERIAL' && accessible(receiving, user), 'Kho nhận không hợp lệ', 'INVALID_RECEIVING_LOCATION');
      const { allocations, plannedAllocations, units, byMaterial, byLocation } = validateConfirmation(receipt, materials, locations, user);
      for (const line of receipt.receiptLines) {
        const acceptedLocations = byMaterial.get(id(line.rawMaterialId))?.materialType === 'FABRIC'
          ? line.rolls.filter((roll) => roll.quality === 'ACCEPTED').map((roll) => roll.locationId)
          : line.lots.filter((lot) => lot.quality === 'ACCEPTED')
            .flatMap((lot) => lot.allocations.map((allocation) => allocation.locationId));
        fail(acceptedLocations.every((locationId) => !locationId ||
          byLocation.get(id(locationId))?.zoneCode === receiving.zoneCode),
        'Hàng đạt phải được phân bổ trong kho của kế hoạch', 'WRONG_PLAN_WAREHOUSE');
      }
      // Chỉ Quản lý kho chỉ định kệ: mọi cuộn/lô đạt đều phải có kệ ở mọi nguồn
      // phiếu nhập, để nhân viên kho không bao giờ nhận việc xếp kệ mà không có kệ đích.
      fail(receipt.receiptLines.every((line) => line.lots.filter((lot) => lot.quality === 'ACCEPTED')
        .every((lot) => lot.allocations.length > 0 && lot.allocations.every((allocation) => allocation.locationId)) &&
        line.rolls.filter((roll) => roll.quality === 'ACCEPTED').every((roll) => roll.locationId)),
      'Cần chọn vị trí dự kiến cho hàng đạt', 'LOCATION_REQUIRED');
      if (direct) {
        fail([...plannedAllocations.keys()].every((locationId) => byLocation.get(locationId)?.zoneCode === receiving.zoneCode),
          'Vị trí dự kiến phải thuộc khu nhận', 'WRONG_RECEIVING_ZONE');
      } else await commitDeliveryReceipt(receipt, user, session);
      for (const [locationId, amount] of allocations) {
        const plannedAmount = plannedAllocations.get(locationId) || 0;
        const updated = await WarehouseLocation.updateOne({ _id: locationId, status: 'ACTIVE', isFrozenForStocktake: false,
          $or: [{ capacityUnit: units.get(locationId) }, { capacityUnit: null }],
          $expr: { $gte: [{ $subtract: ['$maxCapacity', { $add: [
            { $ifNull: ['$currentOccupancy', 0] }, { $ifNull: ['$plannedReservedQty', 0] },
          ] }] }, amount] } },
        { $inc: { currentOccupancy: round(amount - plannedAmount), plannedReservedQty: plannedAmount },
          $set: { capacityUnit: units.get(locationId) } }, { session });
        fail(updated.matchedCount === 1, 'Sức chứa vị trí đã thay đổi', 'LOCATION_FULL', 409);
      }
      const now = new Date();
      const receivedAt = receipt.receivedAt || now;
      const quarantineBalances = new Map(locations.filter((item) => item.warehouseType === 'DEFECT_QUARANTINE')
        .map((item) => [id(item._id), item.currentOccupancy || 0]));
      const { contractId: resolvedContractId, priceMap: contractPriceMap, rollPriceMap: contractRollPriceMap } = await resolveContractUnitPricesForReceipt(receipt, session);
      for (const [lineIndex, line] of receipt.receiptLines.entries()) {
        const material = byMaterial.get(id(line.rawMaterialId));
        const supplierId = line.supplierId || receipt.supplierId;
        const supplierNameSnapshot = line.supplierNameSnapshot || supplierById.get(id(supplierId))?.supplierName || receipt.purchaseSourceName;
        const contractUnitPrice = contractPriceMap.get(id(material._id));
        const unitCost = (line.unitCost != null && Number(line.unitCost) > 0)
          ? Number(line.unitCost)
          : (contractUnitPrice ?? (receipt.inboundRequestId ? line.unitCost : line.unitCost ?? material.unitCost));
        for (const roll of line.rolls) {
          const rollCodeKey = String(roll.supplierRollCode || '').trim().toUpperCase();
          const rollUnitCost = (rollCodeKey && contractRollPriceMap?.get(`${id(material._id)}:${rollCodeKey}`)) || unitCost;
          const barcode = await nextRawMaterialBarcode(session, { materialCode: material.materialCode, kind: 'ROLL' });
          const [createdRoll] = await FabricRoll.create([{ rollBarcode: barcode,
            rawMaterialId: material._id, supplierId, supplierNameSnapshot,
            contractId: resolvedContractId || undefined,
            inboundTicketId: receipt._id,
            clientLineId: roll.clientLineId, supplierRollCode: roll.supplierRollCode, supplierLotCode: roll.lotCode,
            measuredWidthCm: roll.widthCm > 0 ? roll.widthCm : material.widthCm || undefined, defectReason: roll.defectReason,
            initialLengthMeters: roll.lengthMeters, currentLengthMeters: roll.lengthMeters,
            initialWeightKg: roll.weightKg, currentWeightKg: roll.weightKg,
            unitCostPerMeter: rollUnitCost, locationId: roll.locationId, fifoInboundTimestamp: receivedAt,
            status: roll.quality === 'ACCEPTED' ? 'QC_PASSED' : 'DEFECTIVE' }], { session });
          await claimRawMaterialBarcode({ barcode, stockType: 'ROLL', stockObjectId: createdRoll._id,
            inboundTicketId: receipt._id, rawMaterialId: material._id, supplierId }, session);
        }
        for (const lot of line.lots) {
          const barcode = await nextRawMaterialBarcode(session, { materialCode: material.materialCode, kind: 'LOT' });
          const [createdLot] = await MaterialStockLot.create([{ lotBarcode: barcode,
            rawMaterialId: material._id, supplierId, supplierNameSnapshot, inboundTicketId: receipt._id,
            clientLineId: lot.clientLineId, supplierLotCode: lot.supplierLotCode,
            packageUnit: lot.packageUnit, packageCount: lot.packageCount, unitsPerPackage: lot.unitsPerPackage,
            initialQty: lot.countedQty, currentQty: lot.countedQty, quality: lot.quality,
            unitCost,
            status: lot.quality === 'ACCEPTED' ? 'PENDING_PUTAWAY' : 'QUARANTINED',
            defectReason: lot.defectReason, fifoInboundTimestamp: receivedAt,
            allocations: lot.allocations.filter((item) => item.locationId) }], { session });
          await claimRawMaterialBarcode({ barcode, stockType: 'LOT', stockObjectId: createdLot._id,
            inboundTicketId: receipt._id, rawMaterialId: material._id, supplierId }, session);
        }
        if (line.acceptedQty > 0) {
          const before = material.onHandQty || 0;
          material.onHandQty = round(before + line.acceptedQty);
          material.pendingPutawayQty = round((material.pendingPutawayQty || 0) + line.acceptedQty);
          await material.save({ session });
          await syncRawMaterialUnitCost(material._id, session);
          const accepted = material.materialType === 'FABRIC' ? line.rolls.filter((item) => item.quality === 'ACCEPTED')
            .map((item) => [{ locationId: item.locationId, quantity: item.lengthMeters }])
            : line.lots.filter((item) => item.quality === 'ACCEPTED').map((item) => item.allocations);
          const totals = new Map();
          for (const allocation of accepted.flat()) {
            if (!allocation.locationId) continue;
            totals.set(id(allocation.locationId),
              round((totals.get(id(allocation.locationId)) || 0) + allocation.quantity));
          }
          let running = before;
          for (const [locationId, amount] of totals) {
            await InventoryTransaction.create([{ transactionCode: `MRI-${receipt._id}-${lineIndex}-${locationId}`,
              warehouseType: 'RAW_MATERIAL', itemType: 'RAW_MATERIAL', rawMaterialId: material._id,
              locationId, transactionType: 'INBOUND_RECEIPT', referenceModel: 'MaterialTicket', referenceId: receipt._id,
              quantityChange: amount, onHandBefore: running, onHandAfter: round(running + amount),
              unitCostSnapshot: line.unitCost ?? material.unitCost, performedByUserId: user._id }], { session });
            running = round(running + amount);
          }
          const unplacedQty = round(line.acceptedQty - [...totals.values()].reduce((sum, amount) => sum + amount, 0));
          if (unplacedQty > 0) await InventoryTransaction.create([{
            transactionCode: `MRI-${receipt._id}-${lineIndex}-UNPLACED`, warehouseType: 'RAW_MATERIAL',
            itemType: 'RAW_MATERIAL', rawMaterialId: material._id, transactionType: 'INBOUND_RECEIPT',
            referenceModel: 'MaterialTicket', referenceId: receipt._id, quantityChange: unplacedQty,
            onHandBefore: running, onHandAfter: round(running + unplacedQty),
            unitCostSnapshot: line.unitCost ?? material.unitCost, performedByUserId: user._id,
            note: 'Chưa chọn vị trí; chờ xác nhận cất hàng' }], { session });
        }
        const rejected = material.materialType === 'FABRIC' ? line.rolls.filter((item) => item.quality === 'REJECTED')
          .map((item) => [{ locationId: item.locationId, quantity: item.lengthMeters, reason: item.defectReason }])
          : line.lots.filter((item) => item.quality === 'REJECTED')
            .map((item) => item.allocations.map((allocation) => ({ ...allocation.toObject(), reason: item.defectReason })));
        for (const [index, allocation] of rejected.flat().entries()) {
          const locationId = id(allocation.locationId);
          const before = quarantineBalances.get(locationId) || 0;
          await InventoryTransaction.create([{ transactionCode: `MQI-${receipt._id}-${lineIndex}-${index}`,
            warehouseType: 'DEFECT_QUARANTINE', itemType: 'RAW_MATERIAL', rawMaterialId: material._id,
            locationId, transactionType: 'DEFECT_QUARANTINE', referenceModel: 'MaterialTicket', referenceId: receipt._id,
            quantityChange: allocation.quantity, onHandBefore: before, onHandAfter: round(before + allocation.quantity),
            unitCostSnapshot: line.unitCost ?? material.unitCost, performedByUserId: user._id,
            note: allocation.reason }], { session });
          quarantineBalances.set(locationId, round(before + allocation.quantity));
        }
      }
      receipt.status = 'COMPLETED';
      receipt.confirmationKey = key;
      receipt.confirmationFingerprint = fingerprint;
      receipt.usesPlannedLocationReservation = true;
      receipt.confirmedAt = now;
      receipt.confirmedByUserId = user._id;
      receipt.receiptVersion += 1;
      if (receipt.inboundRequestId) await applyInboundRequestReceipt(receipt.inboundRequestId, receipt.receiptLines, session);
      await receipt.save({ session });
      await SystemLog.create([{ actorId: user._id, actorRole: user.roles?.[0] || 'WAREHOUSE_MANAGER',
        majorFeature: 'RAW_MATERIAL', subFeature: 'SUPPLIER_INBOUND', action: 'CONFIRM_RECEIPT',
        targetCollection: 'material_tickets', targetId: receipt._id, targetCode: receipt.ticketCode,
        afterSnapshot: { status: receipt.status, receivedAt: receipt.receivedAt,
          lines: receipt.receiptLines.map((line) => ({ rawMaterialId: line.rawMaterialId,
            actualQty: line.actualQty, acceptedQty: line.acceptedQty, rejectedQty: line.rejectedQty })) } }], { session });
      confirmed = receipt;
    });
    if (confirmed.inboundRequestId) publishRealtime('material-inbound-request:changed', {
      requestId: id(confirmed.inboundRequestId), receiptId: id(confirmed._id) });
    publishRealtime('material-inbound:changed', { receiptId: id(confirmed._id), ticketCode: confirmed.ticketCode,
      status: confirmed.status });
    notifyReceiptConfirmed(confirmed, user);
    return confirmed;
  } finally { await session.endSession(); }
}
