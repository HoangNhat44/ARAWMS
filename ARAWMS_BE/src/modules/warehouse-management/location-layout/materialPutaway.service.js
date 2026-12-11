/*
 * File: materialPutaway.service.js
 * Mô tả: UC-063, UC-064 - Xếp nguyên phụ liệu (cuộn vải / lô phụ liệu) lên kệ bằng barcode cho Nhân viên kho.
 */
import mongoose from 'mongoose';
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { code128DataUrl } from '../../../common/services/codeImageRenderer.js';
import { ReceiptError, confirmMaterialPutaway } from '../../raw-material-warehousing/inbound-execution/inboundExecution.service.js';

// Các hàm tiện ích: chuyển id thành chuỗi, ném lỗi phiếu nhập
const id = (value) => String(value || '');
const fail = (message, code, status = 400) => { throw new ReceiptError(message, code, status); };
// Xếp nguyên phụ liệu dùng chung một kho: quản lý và nhân viên kho thấy mọi
// kệ nguyên phụ liệu, để danh sách warehouseIds cũ của tài khoản không làm ẩn công việc.
const warehouseRoles = ['WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'];
// Kiểm tra người dùng có được thao tác tại vị trí này không
const accessible = (locationId, user) => warehouseRoles.includes(user.roleCode) ||
  user.roles?.some((role) => warehouseRoles.includes(role)) || !user.warehouseIds?.length ||
  user.warehouseIds.some((assigned) => id(assigned) === id(locationId));

/** UC-063 - Liệt kê các cuộn vải và lô phụ liệu đã phân bổ nhưng chưa quét lên kệ. */
export async function listMaterialPutawayTasks(user) {
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ $or: [{ status: 'QC_PASSED', inboundTicketId: { $ne: null } },
      { pendingReturnQty: { $gt: 0 }, pendingReturnReceiptId: { $ne: null } }] })
      .select('rollBarcode rawMaterialId inboundTicketId pendingReturnReceiptId pendingReturnQty locationId initialLengthMeters supplierRollCode supplierLotCode')
      .lean(),
    MaterialStockLot.find({ status: 'PENDING_PUTAWAY', quality: 'ACCEPTED' })
      .select('lotBarcode rawMaterialId inboundTicketId allocations supplierLotCode')
      .lean(),
  ]);
  const receiptIds = [...new Set([...rolls, ...lots].map((item) =>
    id(item.pendingReturnReceiptId || item.inboundTicketId)))];
  const locationIds = [...new Set([...rolls.map((item) => id(item.locationId)),
    ...lots.flatMap((lot) => (lot.allocations || []).map((item) => id(item.locationId)))])].filter(Boolean);
  const materialIds = [...new Set([...rolls, ...lots].map((item) => id(item.rawMaterialId)))];
  const [receipts, locations, materials] = await Promise.all([
    MaterialTicket.find({ _id: { $in: receiptIds }, status: 'COMPLETED',
      ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_FROM_SUPPLIER', 'INBOUND_FROM_REMNANT'] },
      isDeleted: { $ne: true } })
      .select('ticketCode receivingLocationId usesPlannedLocationReservation').lean(),
    WarehouseLocation.find({ _id: { $in: locationIds }, warehouseType: 'RAW_MATERIAL',
      isDeleted: { $ne: true } }).select('locationCode barcode rackName rackCode displayName').lean(),
    RawMaterial.find({ _id: { $in: materialIds } }).select('materialCode materialName color unit imageUrl images').lean(),
  ]);
  const receiptById = new Map(receipts.map((item) => [id(item._id), item]));
  const receivingLocations = await WarehouseLocation.find({ _id: {
    $in: receipts.map((item) => item.receivingLocationId) } }).select('zoneCode').lean();
  const receivingZoneById = new Map(receivingLocations.map((item) => [id(item._id), item.zoneCode]));
  const locationById = new Map(locations.map((item) => [id(item._id), item]));
  const materialById = new Map(materials.map((item) => [id(item._id), item]));
  const tasks = [];
  // Gom một cuộn / lô vào nhóm theo vị trí đích
  const add = (object, locationId, kind, barcode, quantity, placedQuantity = 0) => {
    const receipt = receiptById.get(id(object.pendingReturnReceiptId || object.inboundTicketId));
    const location = locationById.get(id(locationId));
    if (!receipt || !locationId && !receipt.usesPlannedLocationReservation ||
        locationId && !location || !accessible(receipt.receivingLocationId, user) ||
        locationId && !accessible(locationId, user) || quantity - placedQuantity <= 0.0001) return;
    const material = materialById.get(id(object.rawMaterialId));
    tasks.push({ kind, receiptId: id(receipt._id), receiptCode: receipt.ticketCode,
      receivingZone: receivingZoneById.get(id(receipt.receivingLocationId)) || '',
      objectBarcode: barcode, imageUrl: code128DataUrl(barcode),
      lotOrRollCode: object.supplierRollCode || object.supplierLotCode || barcode,
      materialCode: material?.materialCode || '', materialName: material?.materialName || '',
      materialImageUrl: material?.imageUrl || '', materialImages: Array.isArray(material?.images) ? material.images : [],
      color: material?.color || '', // Cuộn vải được tính theo đơn vị của nguyên phụ liệu (ví dụ KG), khớp với kiểm tra sức chứa kệ.
      unit: material?.unit || (kind === 'ROLL' ? 'METER' : ''),
      locationId: id(location?._id), locationCode: location?.locationCode || '',
      locationBarcode: location?.barcode || '', rackName: location?.rackName || location?.rackCode || '',
      allocatedQuantity: quantity, placedQuantity,
      remainingQuantity: Math.round((quantity - placedQuantity) * 1000) / 1000 });
  };
  rolls.forEach((roll) => add(roll, roll.locationId, 'ROLL', roll.rollBarcode,
    roll.pendingReturnReceiptId ? roll.pendingReturnQty : roll.initialLengthMeters));
  lots.forEach((lot) => {
    (lot.allocations || []).forEach((allocation) =>
      add(lot, allocation.locationId, 'LOT', lot.lotBarcode, allocation.quantity, allocation.putawayQty || 0));
    const unallocated = Math.round((lot.initialQty - (lot.allocations || [])
      .reduce((sum, allocation) => sum + allocation.quantity, 0)) * 1000) / 1000;
    if (unallocated > 0) add(lot, null, 'LOT', lot.lotBarcode, unallocated);
  });
  return tasks.sort((a, b) => a.receiptCode.localeCompare(b.receiptCode) ||
    a.materialCode.localeCompare(b.materialCode) || a.locationCode.localeCompare(b.locationCode));
}

// Danh sách kệ nguyên phụ liệu đang hoạt động mà người dùng được thao tác
export async function listMaterialPutawayLocations(user) {
  const locations = await WarehouseLocation.find({ warehouseType: 'RAW_MATERIAL', status: 'ACTIVE',
    isFrozenForStocktake: false, isDeleted: { $ne: true } })
    .select('locationCode barcode rackName rackCode zoneCode capacityUnit maxCapacity currentOccupancy plannedReservedQty')
    .sort({ locationCode: 1 }).lean();
  return locations.filter((item) => accessible(item._id, user)).map((item) => ({
    id: id(item._id), code: item.locationCode, barcode: item.barcode,
    rackName: item.rackName || item.rackCode || '', zoneCode: item.zoneCode,
    capacityUnit: item.capacityUnit || '', currentOccupancy: item.currentOccupancy || 0,
    freeQuantity: Math.round(((item.maxCapacity || 0) - (item.currentOccupancy || 0) -
      (item.plannedReservedQty || 0)) * 1000) / 1000,
  }));
}

const NOT_ASSIGNED_MESSAGE = 'Phần hàng này chưa được Quản lý kho chọn kệ. Hãy báo Quản lý kho.';

/** UC-064 - Kiểm tra kệ vừa quét có đúng là kệ đích Quản lý kho đã phân công cho công việc không.
 * Nhân viên kho không được tự chọn kệ khác.
 */
export async function verifyMaterialPutawayLocation(user, input) {
  const task = (await listMaterialPutawayTasks(user)).find((item) =>
    item.receiptId === id(input.receiptId) && item.objectBarcode === String(input.objectBarcode || '').trim().toUpperCase() &&
    item.locationId === id(input.plannedLocationId));
  if (!task) fail('Công việc xếp kệ đã thay đổi, hãy tải lại', 'TASK_CHANGED', 409);
  if (!task.locationId) fail(NOT_ASSIGNED_MESSAGE, 'LOCATION_NOT_ASSIGNED', 409);

  const scanned = String(input.barcode || '').trim().toUpperCase();
  const location = (await listMaterialPutawayLocations(user)).find((item) => item.id === task.locationId);
  if (!location)
    fail(`Kệ ${task.locationCode} hiện không hoạt động hoặc đang kiểm kê. Hãy báo Quản lý kho.`, 'LOCATION_UNAVAILABLE', 409);

  // Cho phép kệ trống (currentOccupancy === 0) để thích ứng với đơn vị của nguyên phụ liệu
  if (location.capacityUnit && (location.currentOccupancy || 0) > 0 && location.capacityUnit !== task.unit)
    fail('Đơn vị sức chứa của kệ không khớp nguyên phụ liệu', 'LOCATION_UNIT_MISMATCH', 409);

  const locBarcode = String(location.barcode || '').trim().toUpperCase();
  const locCode = String(location.code || '').trim().toUpperCase();
  if (scanned !== locBarcode && scanned !== locCode)
    fail(`Sai kệ. Hãy quét ${location.code}`, 'WRONG_LOCATION', 409);

  return { id: location.id, barcode: location.barcode, locationCode: location.code };
}

/** UC-064 - Gắn cuộn/lô và kệ vừa quét vào dòng đã chọn trước khi chạy transaction tồn kho. */
export async function scanMaterialPutawayTask(user, input) {
  const receiptId = id(input.receiptId);
  const objectBarcode = String(input.objectBarcode || '').trim().toUpperCase();
  const scannedBarcode = String(input.scannedBarcode || '').trim().toUpperCase();
  const locationBarcode = String(input.locationBarcode || '').trim().toUpperCase();
  if (!mongoose.isValidObjectId(receiptId) || !mongoose.isValidObjectId(input.locationId))
    fail('Công việc xếp kệ không hợp lệ', 'INVALID_TASK');

  let targetObjectBarcode = objectBarcode;
  if (!scannedBarcode || scannedBarcode !== objectBarcode) {
    const [matchingRoll, matchingLot] = await Promise.all([
      // `$and` giữ cả hai điều kiện; nếu trùng khóa `$or` thì điều kiện theo phiếu nhập sẽ bị mất.
      FabricRoll.findOne({ $and: [
        { $or: [{ inboundTicketId: receiptId }, { pendingReturnReceiptId: receiptId }] },
        { $or: [
          { rollBarcode: scannedBarcode },
          { supplierRollCode: scannedBarcode },
          { supplierLotCode: scannedBarcode },
        ] },
      ] }).select('rollBarcode').lean(),
      MaterialStockLot.findOne({
        inboundTicketId: receiptId,
        $or: [
          { lotBarcode: scannedBarcode },
          { supplierLotCode: scannedBarcode },
        ],
      }).select('lotBarcode').lean(),
    ]);

    // Mã cuộn/lô của nhà cung cấp chỉ được chấp nhận khi đúng là đối tượng của công việc này;
    // barcode khác (kể cả cùng phiếu hay cùng kệ) đều bị từ chối, không bao giờ bị thay thế.
    const resolved = matchingRoll?.rollBarcode || matchingLot?.lotBarcode || '';
    if (resolved !== objectBarcode)
      fail(`Barcode ${scannedBarcode || '(trống)'} không phải nguyên phụ liệu của công việc này, không thuộc kệ đang xếp. Hãy quét đúng ${objectBarcode}.`,
        'WRONG_MATERIAL', 409);
    targetObjectBarcode = resolved;
  }

  // Kệ phải đúng là kệ Quản lý kho đã phân công cho cuộn/lô này. Lần quét lại của một
  // lượt quét đã lưu thì bỏ qua kiểm tra để vẫn trả về "đã xử lý".
  const replay = await MaterialTicket.exists({ _id: receiptId,
    'putawayEvents.key': String(input.idempotencyKey || '').trim() });
  if (!replay) {
    const assigned = (await listMaterialPutawayTasks(user)).some((item) => item.receiptId === receiptId &&
      item.objectBarcode === targetObjectBarcode && item.locationId && item.locationId === id(input.locationId));
    if (!assigned) fail('Kệ này không phải kệ Quản lý kho đã phân bổ cho cây/lô này', 'LOCATION_NOT_ASSIGNED', 409);
  }

  const location = await WarehouseLocation.findById(input.locationId).select('barcode locationCode zoneCode').lean();
  if (!location)
    fail('Không tìm thấy kệ của công việc', 'WRONG_LOCATION', 409);
  const locBarcode = String(location.barcode || '').trim().toUpperCase();
  const locCode = String(location.locationCode || '').trim().toUpperCase();
  if (locBarcode !== locationBarcode && locCode !== locationBarcode)
    fail('Sai barcode kệ của công việc đã chọn', 'WRONG_LOCATION', 409);

  return confirmMaterialPutaway(receiptId, {
    objectBarcode: targetObjectBarcode, locationBarcode: location.barcode, quantity: input.quantity,
    idempotencyKey: input.idempotencyKey,
  }, user);
}
