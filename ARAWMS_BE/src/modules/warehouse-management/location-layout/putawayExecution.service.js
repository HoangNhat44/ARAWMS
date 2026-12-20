/*
 * File: putawayExecution.service.js
 * Author: Duy Anh
 * Date: 2026-10-28
 * Mô tả: UC-063, UC-064 - Thực hiện xếp thành phẩm lên kệ theo từng barcode thật đã được xác nhận phân bổ. Transaction giữ cho vị trí sản phẩm, bộ đếm ô, tiến độ phân bổ và lịch sử quét luôn nhất quán.
 */
import mongoose from 'mongoose';
import PutawayAllocation from '../../../models/PutawayAllocation.model.js';
import PutawayScanEvent from '../../../models/PutawayScanEvent.model.js';
import PutawayIncident from '../../../models/PutawayIncident.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import WarehouseLayout from '../../../models/WarehouseLayout.model.js';
import FinishedGoodsBulkDocument from '../../../models/FinishedGoodsBulkDocument.model.js';
import Sku from '../../../models/Sku.model.js';
import Product from '../../../models/Product.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import '../../../models/User.model.js';
import SystemLog from '../../../models/SystemLog.model.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';
import { code128DataUrl } from '../../../common/services/codeImageRenderer.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';
import { remainingQuantity } from './allocation.service.js';

/**
 * UC-064, UC-101 - Đồng bộ chỉ mục của lượt xếp kệ một lần mỗi tiến trình: bỏ chỉ mục duy nhất theo từng chiếc,
 * dùng chỉ mục duy nhất theo (phân bổ, chiếc) để hàng hoàn nhập lại vẫn xếp kệ được.
 */
let scanEventIndexesReady = null;
const ensureScanEventIndexes = () => {
  scanEventIndexesReady ||= PutawayScanEvent.syncIndexes().catch((error) => { scanEventIndexesReady = null; throw error; });
  return scanEventIndexesReady;
};

/** UC-064, UC-101 - Id các phân bổ xếp kệ của một phiếu nhập, dùng để chỉ xét lượt xếp thuộc phiếu nhập hiện tại. */
const receiptAllocationIds = async (receiptId, session = null) =>
  (await PutawayAllocation.find({ sourceReceiptId: receiptId }).select('_id').session(session).lean()).map((item) => item._id);

// Các hàm tiện ích: chuyển id thành chuỗi, ném lỗi nghiệp vụ, kiểm tra dòng đang báo thiếu, làm tròn số lượng
const id = (value) => String(value || '');
const fail = (code, message, status = 409) => { throw Object.assign(new Error(message), { code, status }); };
const pendingIssue = (line) => Number(line.reportedShortageQuantity || 0) > 0;
const roundQty = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;

// Cuộn vải đang nằm trên kệ, và cuộn đã được gán kệ nhưng chưa nhập lên kệ.
const SHELVED_ROLL_STATUSES = ['IN_STOCK', 'REMNANT_RETURNED'];
const PENDING_ROLL_STATUSES = ['PENDING_QC', 'QC_PASSED'];
const OPEN_LOT_STATUSES = ['PENDING_PUTAWAY', 'IN_STOCK'];

/** Phân bổ theo lô ghi số lượng đã xếp theo từng ô; không bao giờ hiển thị nhiều hơn số lượng lô còn lại. */
const lotPlacements = (lot) => {
  let left = Number(lot.currentQty || 0);
  return (lot.allocations || []).map((allocation) => {
    const placed = Math.max(0, Math.min(Number(allocation.putawayQty || 0), left));
    left -= placed;
    return { locationId: allocation.locationId, actual: roundQty(placed),
      pending: roundQty(Math.max(0, Number(allocation.quantity || 0) - Number(allocation.putawayQty || 0))) };
  });
};

/** UC-022 - Gom cuộn vải và lô phụ liệu trong các ô kho nguyên phụ liệu theo nguyên phụ liệu, tính theo đơn vị riêng của nó. */
async function materialContentsByBin(binIds) {
  const result = new Map();
  if (!binIds.length) return result;
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ locationId: { $in: binIds }, isDeleted: { $ne: true },
      status: { $in: [...SHELVED_ROLL_STATUSES, ...PENDING_ROLL_STATUSES] } })
      .select('rawMaterialId locationId status currentLengthMeters').lean(),
    MaterialStockLot.find({ 'allocations.locationId': { $in: binIds }, isDeleted: { $ne: true },
      status: { $in: OPEN_LOT_STATUSES } }).select('rawMaterialId status currentQty allocations').lean(),
  ]);
  const binSet = new Set(binIds.map(id));
  // Cộng dồn số lượng của một nguyên phụ liệu vào ô tương ứng
  const add = (binId, materialId, field, quantity, counter) => {
    if (!binSet.has(id(binId)) || !(quantity > 0)) return;
    if (!result.has(id(binId))) result.set(id(binId), new Map());
    const rows = result.get(id(binId));
    const row = rows.get(id(materialId)) || { rawMaterialId: materialId, actual: 0, pending: 0, rollCount: 0, lotCount: 0 };
    row[field] = roundQty(row[field] + quantity);
    if (field === 'actual') row[counter] += 1;
    rows.set(id(materialId), row);
  };
  for (const roll of rolls) {
    const field = SHELVED_ROLL_STATUSES.includes(roll.status) ? 'actual' : 'pending';
    add(roll.locationId, roll.rawMaterialId, field, Number(roll.currentLengthMeters || 0), 'rollCount');
  }
  for (const lot of lots) for (const placement of lotPlacements(lot)) {
    add(placement.locationId, lot.rawMaterialId, 'actual', placement.actual, 'lotCount');
    add(placement.locationId, lot.rawMaterialId, 'pending', placement.pending, 'lotCount');
  }
  const materialIds = [...new Set([...result.values()].flatMap((rows) => [...rows.keys()]))];
  const materials = await RawMaterial.find({ _id: { $in: materialIds } })
    .select('materialCode materialName unit color imageUrl images').lean();
  const materialById = new Map(materials.map((item) => [id(item._id), item]));
  for (const rows of result.values()) for (const row of rows.values()) {
    const material = materialById.get(id(row.rawMaterialId));
    Object.assign(row, { materialCode: material?.materialCode, materialName: material?.materialName,
      unit: material?.unit || '', color: material?.color,
      imageUrl: material?.imageUrl || '', images: Array.isArray(material?.images) ? material.images : [] });
  }
  return result;
}

/** UC-056, UC-063 - Tải danh sách công việc xếp kệ gọn nhẹ cho nhân viên, chỉ lấy từ các phân bổ đã được quản lý xác nhận. */
export async function listPutawayTasks() {
  const allocations = await PutawayAllocation.find({ status: 'CONFIRMED' })
    .select('allocationCode sourceReceiptId lines').sort({ confirmedAt: -1 }).limit(200)
    .populate('sourceReceiptId', 'documentCode')
    .populate({ path: 'lines.skuId', select: 'skuCode styleName color size productId',
      populate: { path: 'productId', select: 'productName thumbnailUrl' } })
    .populate('lines.targetLocationId', 'locationCode barcode status').lean();
  return allocations.flatMap((allocation) => allocation.lines.filter((line) => remainingQuantity(line) > 0)
    .map((line) => ({ allocationId: allocation._id, lineId: line.lineId,
      allocationCode: allocation.allocationCode, receiptId: allocation.sourceReceiptId?._id,
      receiptCode: allocation.sourceReceiptId?.documentCode,
      skuId: line.skuId?._id, skuCode: line.skuId?.skuCode,
      productName: line.skuId?.productId?.productName,
      thumbnailUrl: line.skuId?.productId?.thumbnailUrl, color: line.skuId?.color,
      size: line.skuId?.size, locationCode: line.targetLocationId?.locationCode,
      allocatedQuantity: line.allocatedQuantity, placedQuantity: line.placedQuantity || 0,
      remainingQuantity: remainingQuantity(line), issuePending: pendingIssue(line) })));
}

/** UC-064 - Trả về tiến độ hiện tại của công việc từ MongoDB sau khi tạm dừng hoặc tải lại trang. */
export async function getPutawayTask(allocationId, lineId) {
  if (!mongoose.isValidObjectId(allocationId) || !mongoose.isValidObjectId(lineId))
    fail('INVALID_ID', 'Nhiệm vụ không hợp lệ', 400);
  const allocation = await PutawayAllocation.findOne({ _id: allocationId, status: 'CONFIRMED' })
    .select('allocationCode sourceReceiptId lines version')
    .populate('sourceReceiptId', 'documentCode')
    .populate({ path: 'lines.skuId', select: 'skuCode styleName color size productId',
      populate: { path: 'productId', select: 'productName thumbnailUrl' } })
    .populate('lines.targetLocationId', 'locationCode barcode status').lean();
  const line = allocation?.lines.find((item) => id(item.lineId) === id(lineId));
  if (!line) fail('TASK_NOT_FOUND', 'Không tìm thấy hàng cần xếp', 404);
  return { allocationId: allocation._id, lineId: line.lineId,
    allocationCode: allocation.allocationCode, receiptCode: allocation.sourceReceiptId?.documentCode,
    skuId: line.skuId?._id, skuCode: line.skuId?.skuCode,
    productName: line.skuId?.productId?.productName,
    thumbnailUrl: line.skuId?.productId?.thumbnailUrl, color: line.skuId?.color,
    size: line.skuId?.size, locationCode: line.targetLocationId?.locationCode,
    allocatedQuantity: line.allocatedQuantity, placedQuantity: line.placedQuantity || 0,
    shortageQuantity: line.shortageQuantity || 0, remainingQuantity: remainingQuantity(line),
    issuePending: pendingIssue(line) };
}

/** UC-064 - Kiểm tra mã vị trí vừa quét với barcode đang hiệu lực của ô (kể cả khi đã đổi mã). */
export async function verifyPutawayLocation(allocationId, lineId, barcode) {
  const task = await getPutawayTask(allocationId, lineId);
  if (!task.remainingQuantity) fail('TASK_COMPLETE', 'Dòng này đã xếp đủ');
  if (task.issuePending) fail('ISSUE_PENDING', 'Dòng này đang chờ quản lý xử lý thiếu hàng');
  const allocation = await PutawayAllocation.findById(allocationId).select('lines').lean();
  const line = allocation.lines.find((item) => id(item.lineId) === id(lineId));
  const target = await WarehouseLocation.findOne({ _id: line.targetLocationId,
    layoutBin: true, warehouseType: 'FINISHED_GOODS', isDeleted: { $ne: true } }).lean();
  if (!target || target.status !== 'ACTIVE' || target.isFrozenForStocktake)
    fail('BIN_UNAVAILABLE', 'Ô cần xếp hiện không hoạt động');
  const scanned = String(barcode || '').trim().toUpperCase();
  if (!scanned || (String(target.barcode || '').trim().toUpperCase() !== scanned &&
      String(target.locationCode || '').trim().toUpperCase() !== scanned))
    fail('WRONG_LOCATION', `Sai ô. Hãy quét ${target.locationCode}.`);
  return { locationCode: target.locationCode, barcode: target.barcode };
}

/**
 * Chuyển một sản phẩm thật từ khu chưa xếp lên ô đích của dòng công việc, bên trong transaction của hàm gọi.
 * Dùng chung cho quét từng chiếc và xếp hàng loạt để cả hai áp dụng cùng kiểm tra và bộ đếm.
 * Hàm gọi đã tải phân bổ (document) và ô đích đang ACTIVE đã được xác minh.
 */
async function placeUnitInTransaction({ session, allocation, lineIndex, target, barcode, requestId, user, bulkRequestId = null }) {
  const line = allocation.lines[lineIndex];
  const unit = await ProductUnit.findOne({ barcode }).session(session);
  if (!unit) fail('UNIT_NOT_FOUND', 'Không tìm thấy barcode sản phẩm', 404);
  if (id(unit.skuId) !== id(line.skuId)) fail('WRONG_SKU', 'Sai sản phẩm hoặc biến thể của dòng cần xếp');
  if (id(unit.receivingDocumentId) !== id(allocation.sourceReceiptId))
    fail('WRONG_RECEIPT', 'Sản phẩm không thuộc phiếu nhập của dòng này');
  if (unit.inventoryStatus !== 'AVAILABLE' || unit.packedOrderId)
    fail('UNIT_UNAVAILABLE', 'Sản phẩm này hiện không thể xếp');
  // UC-064, UC-101 - Chỉ coi là đã xếp khi có lượt xếp thuộc phiếu nhập hiện tại; lượt xếp của lần nhập trước
  // (trước khi bán rồi bị hoàn về) không chặn việc xếp lại hàng hoàn
  if (id(unit.warehouseId) === id(target._id) ||
    await PutawayScanEvent.exists({ productUnitId: unit._id,
      allocationId: { $in: await receiptAllocationIds(allocation.sourceReceiptId, session) } }).session(session))
    fail('UNIT_ALREADY_PLACED', 'Chiếc này đã được xác nhận. Không cộng thêm.');
  const source = await WarehouseLocation.findOne({ _id: unit.warehouseId,
    warehouseType: 'FINISHED_GOODS', layoutBin: { $ne: true },
    isDeleted: { $ne: true } }).session(session);
  if (!source) fail('UNIT_NOT_IN_STAGING', 'Sản phẩm không còn ở khu chờ xếp');
  let destinationBatchId = unit.batchId;
  if (unit.batchId) {
    const sourceBatch = await FinishedGoodsBatch.findOne({ _id: unit.batchId,
      skuId: unit.skuId, locationId: source._id }).session(session);
    if (!sourceBatch) fail('BATCH_SOURCE_MISMATCH', 'Lô hàng không khớp nguồn của barcode');
    const batchMoved = await FinishedGoodsBatch.updateOne({ _id: sourceBatch._id,
      $expr: { $gt: [{ $subtract: ['$currentOnHandQty',
        { $ifNull: ['$reservedPickQty', 0] }] }, 0] } },
    { $inc: { currentOnHandQty: -1 } }, { session });
    if (!batchMoved.modifiedCount) fail('BATCH_CHANGED', 'Số hàng trong lô vừa thay đổi');
    // Một lô đại diện cho tồn tại một vị trí thật. Tách lô đã nhận khi quét xếp từng sản phẩm.
    const destinationBatch = await FinishedGoodsBatch.findOneAndUpdate({
      batchCode: `FGP-${sourceBatch._id}-${target._id}`,
    }, { $setOnInsert: { skuId: sourceBatch.skuId, skuBarcode: sourceBatch.skuBarcode,
      locationId: target._id, fifoInboundTimestamp: sourceBatch.fifoInboundTimestamp },
      $inc: { initialQty: 1, labeledQty: 1, currentOnHandQty: 1 } },
    { upsert: true, new: true, session });
    destinationBatchId = destinationBatch._id;
  }
  const moved = await ProductUnit.updateOne({ _id: unit._id, warehouseId: source._id,
    inventoryStatus: 'AVAILABLE', packedOrderId: null },
  { $set: { warehouseId: target._id,
    ...(destinationBatchId ? { batchId: destinationBatchId } : {}) } }, { session });
  if (!moved.modifiedCount) fail('UNIT_CHANGED', 'Sản phẩm vừa được xử lý ở thiết bị khác');
  const from = await WarehouseLocation.updateOne({ _id: source._id,
    currentOccupancy: { $gte: 1 } }, { $inc: { currentOccupancy: -1 } }, { session });
  if (!from.modifiedCount) fail('SOURCE_MISMATCH', 'Số hàng ở khu chờ cần đối soát');
  const to = await WarehouseLocation.updateOne({ _id: target._id, status: 'ACTIVE',
    plannedReservedQty: { $gte: 1 },
    $expr: { $lte: [{ $add: ['$currentOccupancy', '$plannedReservedQty'] }, '$maxCapacity'] } },
  { $inc: { currentOccupancy: 1, plannedReservedQty: -1 } }, { session });
  if (!to.modifiedCount) fail('BIN_CHANGED', 'Ô hoặc chỗ giữ đã thay đổi');
  const progress = await PutawayAllocation.updateOne({ _id: allocation._id,
    status: 'CONFIRMED', version: allocation.version,
    [`lines.${lineIndex}.lineId`]: line.lineId },
  { $inc: { [`lines.${lineIndex}.placedQuantity`]: 1, version: 1 } }, { session });
  if (!progress.modifiedCount) fail('TASK_CHANGED', 'Tiến độ vừa thay đổi ở thiết bị khác');
  // Cùng một giao dịch có thể xếp nhiều chiếc của phiếu: giữ bản sao cục bộ khớp với DB.
  allocation.version += 1;
  line.placedQuantity = Number(line.placedQuantity || 0) + 1;
  await PutawayScanEvent.create([{ requestId, allocationId: allocation._id,
    lineId: line.lineId, productUnitId: unit._id, barcode,
    sourceLocationId: source._id, targetLocationId: target._id, actorId: user._id }], { session });
  await SystemLog.create([{ actorId: user._id, actorRole: user.roleCode,
    majorFeature: 'WAREHOUSE_PUTAWAY', subFeature: 'FINISHED_GOODS', action: bulkRequestId ? 'PLACE_UNIT_BULK' : 'PLACE_UNIT',
    targetCollection: 'product_units', targetId: unit._id, targetCode: barcode,
    beforeSnapshot: { warehouseId: source._id }, afterSnapshot: { warehouseId: target._id,
      allocationId: allocation._id, lineId: line.lineId, ...(bulkRequestId ? { mode: 'BULK', bulkRequestId } : {}) } }], { session });
}

/**
 * UC-064 - Xác nhận xếp một sản phẩm thật trong một transaction MongoDB.
 * Mã request giữ nguyên khi thử lại; mã sản phẩm là duy nhất trong mọi lượt quét đã chấp nhận.
 * Không tạo tồn kho ở đây: bước nhận hàng đã tạo sản phẩm và số dư tồn của SKU.
 */
export async function scanPutawayUnit(user, allocationId, lineId, input) {
  await ensureScanEventIndexes();
  const requestId = String(input.requestId || '').trim();
  const barcode = String(input.productBarcode || '').trim();
  if (!mongoose.isValidObjectId(allocationId) || !mongoose.isValidObjectId(lineId) ||
    requestId.length < 8 || requestId.length > 100 || !barcode)
    fail('INVALID_SCAN', 'Thông tin quét không hợp lệ', 400);
  const prior = await PutawayScanEvent.findOne({ requestId }).lean();
  if (prior) {
    if (id(prior.allocationId) !== id(allocationId) || id(prior.lineId) !== id(lineId) ||
      prior.barcode !== barcode) fail('REQUEST_REUSED', 'Yêu cầu quét đã được dùng cho sản phẩm khác');
    const task = await getPutawayTask(allocationId, lineId);
    return { task, barcode, alreadyAccepted: true };
  }
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xếp thành phẩm lên kệ', session);
      const allocation = await PutawayAllocation.findOne({ _id: allocationId,
        status: 'CONFIRMED' }).session(session);
      const lineIndex = allocation?.lines.findIndex((item) => id(item.lineId) === id(lineId));
      if (lineIndex == null || lineIndex < 0) fail('TASK_NOT_FOUND', 'Không tìm thấy hàng cần xếp', 404);
      const line = allocation.lines[lineIndex];
      if (pendingIssue(line)) fail('ISSUE_PENDING', 'Dòng này đang chờ quản lý xử lý thiếu hàng');
      if (!remainingQuantity(line)) fail('TASK_COMPLETE', 'Đã xếp đủ số lượng của dòng này');
      const target = await WarehouseLocation.findOne({ _id: line.targetLocationId,
        layoutBin: true, warehouseType: 'FINISHED_GOODS', isDeleted: { $ne: true } }).session(session);
      if (!target || target.status !== 'ACTIVE' || target.isFrozenForStocktake)
        fail('BIN_UNAVAILABLE', 'Ô cần xếp hiện không hoạt động');
      const locScanned = String(input.locationBarcode || '').trim().toUpperCase();
      if (String(target.barcode || '').trim().toUpperCase() !== locScanned &&
          String(target.locationCode || '').trim().toUpperCase() !== locScanned)
        fail('WRONG_LOCATION', `Sai ô. Hãy quét ${target.locationCode}.`);
      await placeUnitInTransaction({ session, allocation, lineIndex, target, barcode, requestId, user });
      result = { barcode, targetLocationId: id(target._id), alreadyAccepted: false };
    });
  const task = await getPutawayTask(allocationId, lineId);
  if (!result.alreadyAccepted) {
    const event = { warehouseType: 'FINISHED_GOODS', allocationId: id(allocationId), lineId: id(lineId),
      targetLocationId: result.targetLocationId, locationCode: task.locationCode,
      skuId: id(task.skuId), reason: 'PUTAWAY_SCAN' };
    publishRealtime('warehouse-putaway:changed', event);
    publishRealtime('finished-goods:changed', { ...event, direction: 'PUTAWAY' });
  }
  return { ...result, task };
  } catch (error) {
    if (error.code === 11000) {
      const accepted = await PutawayScanEvent.findOne({ requestId }).lean();
      if (accepted && id(accepted.allocationId) === id(allocationId) &&
        id(accepted.lineId) === id(lineId) && accepted.barcode === barcode)
        return { barcode, alreadyAccepted: true, task: await getPutawayTask(allocationId, lineId) };
      fail('UNIT_ALREADY_PLACED', 'Chiếc này đã được xác nhận. Không cộng thêm.');
    }
    throw error;
  } finally { await session.endSession(); }
}

// ---------------------------------------------------------------------------------------------
// Xếp hàng loạt: chọn các tem đã in của một phiếu, quét mã ô một lần, hệ thống xếp cả nhóm.
// ---------------------------------------------------------------------------------------------
// Xem trước nhận tới 2000 tem; mỗi lần xếp (một giao dịch) tối đa 200 chiếc, giao diện tự chia phần.
const BULK_PLAN_LIMIT = 2000;
const BULK_PLACE_LIMIT = 200;
// Chuẩn hóa chuỗi: bỏ khoảng trắng và viết hoa
const upper = (value) => String(value || '').trim().toUpperCase();

/** Kiểm tra id phiếu nhập và các barcode đã chọn (không trùng, từ 1 tới giới hạn). */
const bulkInput = (receiptId, barcodes, limit) => {
  if (!mongoose.isValidObjectId(receiptId)) fail('INVALID_RECEIPT', 'Phiếu nhập không hợp lệ', 400);
  if (!Array.isArray(barcodes) || !barcodes.length) fail('INVALID_BARCODES', 'Chọn ít nhất một tem để xếp', 400);
  const list = [...new Set(barcodes.map((value) => String(value || '').trim()).filter(Boolean))];
  if (!list.length || list.length !== barcodes.length) fail('INVALID_BARCODES', 'Danh sách tem có mã trống hoặc trùng', 400);
  if (list.length > limit) fail('TOO_MANY_BARCODES', `Mỗi lần tối đa ${limit} chiếc`, 400);
  return list;
};

/** Các dòng phân bổ đã xác nhận của phiếu nhập còn nhận thêm được sản phẩm (phân bổ cũ nhất trước). */
const openReceiptLines = (allocations) => allocations.flatMap((allocation) => allocation.lines
  .map((line, lineIndex) => ({ allocation, line, lineIndex }))
  .filter(({ line }) => !pendingIssue(line) && remainingQuantity(line) > 0));

/**
 * UC-064 - Kế hoạch chỉ đọc: gom các sản phẩm đã chọn của phiếu theo ô mà chúng sẽ được xếp vào.
 * Sản phẩm được rải vào các dòng đang mở của SKU (ô ưu tiên trước, sau đó theo thứ tự); sản phẩm không xếp được sẽ được liệt kê kèm lý do.
 */
export async function bulkPutawayPlan(receiptId, barcodes, preferredLocationCode = '') {
  const list = bulkInput(receiptId, barcodes, BULK_PLAN_LIMIT);
  const [allocations, units] = await Promise.all([
    PutawayAllocation.find({ sourceReceiptId: receiptId, status: 'CONFIRMED' }).sort({ confirmedAt: 1, _id: 1 }).lean(),
    ProductUnit.find({ barcode: { $in: list } }).select('barcode skuId receivingDocumentId warehouseId inventoryStatus packedOrderId').lean(),
  ]);
  if (!allocations.length) fail('RECEIPT_NOT_ASSIGNED', 'Phiếu chưa có hàng được giao xếp', 404);
  const unitByBarcode = new Map(units.map((unit) => [unit.barcode, unit]));
  const [placedEvents, stagingLocations] = await Promise.all([
    // UC-064, UC-101 - Chỉ lấy lượt xếp thuộc các phân bổ của phiếu nhập này (bỏ qua lượt xếp của lần nhập trước)
    PutawayScanEvent.find({ productUnitId: { $in: units.map((unit) => unit._id) },
      allocationId: { $in: allocations.map((allocation) => allocation._id) } }).select('productUnitId').lean(),
    WarehouseLocation.find({ _id: { $in: units.map((unit) => unit.warehouseId).filter(Boolean) },
      warehouseType: 'FINISHED_GOODS', layoutBin: { $ne: true }, isDeleted: { $ne: true } }).select('_id').lean(),
  ]);
  const placed = new Set(placedEvents.map((event) => id(event.productUnitId)));
  const staging = new Set(stagingLocations.map((location) => id(location._id)));
  // Ô người xếp đã chọn (vd B-01-T2-O1) được nhận tem trước; phần dư mới rải sang các ô khác của SKU.
  const preferred = preferredLocationCode ? await WarehouseLocation.findOne({ locationCode: upper(preferredLocationCode),
    warehouseType: 'FINISHED_GOODS', isDeleted: { $ne: true } }).select('_id').lean() : null;
  const lines = openReceiptLines(allocations).map((entry) => ({ ...entry, left: remainingQuantity(entry.line) }))
    .sort((a, b) => Number(id(b.line.targetLocationId) === id(preferred?._id)) - Number(id(a.line.targetLocationId) === id(preferred?._id)));
  const invalid = [];
  const assigned = new Map(); // targetLocationId -> [{ barcode, skuId }]
  for (const barcode of list) {
    const unit = unitByBarcode.get(barcode);
    // Ghi nhận một barcode không xếp được kèm lý do
    const reject = (reason) => invalid.push({ barcode, reason });
    if (!unit) { reject('Không tìm thấy barcode'); continue; }
    if (id(unit.receivingDocumentId) !== id(receiptId)) { reject('Không thuộc phiếu nhập này'); continue; }
    if (placed.has(id(unit._id))) { reject('Đã được xếp lên kệ'); continue; }
    if (unit.inventoryStatus !== 'AVAILABLE' || unit.packedOrderId) { reject('Chiếc này hiện không thể xếp'); continue; }
    if (!staging.has(id(unit.warehouseId))) { reject('Không còn ở khu chờ xếp'); continue; }
    const slot = lines.find((entry) => entry.left > 0 && id(entry.line.skuId) === id(unit.skuId));
    if (!slot) { reject('SKU này không còn số lượng cần xếp (hoặc đang chờ quản lý xử lý)'); continue; }
    slot.left -= 1;
    const key = id(slot.line.targetLocationId);
    if (!assigned.has(key)) assigned.set(key, []);
    assigned.get(key).push({ barcode, skuId: id(unit.skuId) });
  }
  const [locations, skus] = await Promise.all([
    WarehouseLocation.find({ _id: { $in: [...assigned.keys()] } }).select('locationCode status isFrozenForStocktake').lean(),
    Sku.find({ _id: { $in: [...new Set(units.map((unit) => id(unit.skuId)))] } })
      .select('skuCode color size productId').populate('productId', 'productName').lean(),
  ]);
  const locationById = new Map(locations.map((location) => [id(location._id), location]));
  const skuById = new Map(skus.map((sku) => [id(sku._id), sku]));
  const groups = [...assigned.entries()].map(([locationId, items]) => {
    const location = locationById.get(locationId);
    const bySku = new Map();
    for (const item of items) bySku.set(item.skuId, (bySku.get(item.skuId) || 0) + 1);
    return {
      locationId, locationCode: location?.locationCode || '',
      blockedReason: !location || location.status !== 'ACTIVE' ? 'Ô hiện không hoạt động'
        : location.isFrozenForStocktake ? 'Ô đang khóa để kiểm kê' : null,
      barcodes: items.map((item) => item.barcode),
      skus: [...bySku.entries()].map(([skuId, quantity]) => {
        const sku = skuById.get(skuId);
        return { skuId, quantity, skuCode: sku?.skuCode || '', productName: sku?.productId?.productName || '',
          color: sku?.color || '', size: sku?.size || '' };
      }),
    };
  }).sort((a, b) => a.locationCode.localeCompare(b.locationCode));
  return { groups, invalid, total: list.length };
}

/**
 * UC-064 - Xếp mọi sản phẩm đã chọn vào ô vừa quét trong MỘT transaction: chỉ quét mã ô một lần cho cả nhóm.
 * Sản phẩm chỉ được điền vào các dòng có ô đích là ô vừa quét. Một sản phẩm lỗi sẽ rollback cả nhóm.
 * Gửi lại với cùng requestId không bao giờ xếp một sản phẩm hai lần.
 */
export async function bulkPlaceUnits(user, receiptId, input = {}) {
  const list = bulkInput(receiptId, input.barcodes, BULK_PLACE_LIMIT);
  const requestId = String(input.requestId || '').trim();
  const scanned = upper(input.locationBarcode);
  if (requestId.length < 8 || requestId.length > 100 || !scanned) fail('INVALID_SCAN', 'Thông tin quét không hợp lệ', 400);
  // Mã request riêng cho từng barcode trong nhóm
  const unitRequestId = (barcode) => `${requestId}:${barcode}`;

  // Gửi lại cùng requestId (mất mạng rồi thử lại): trả kết quả cũ, không xếp lần hai.
  const prior = await PutawayScanEvent.find({ requestId: { $in: list.map(unitRequestId) } }).select('targetLocationId').lean();
  if (prior.length) {
    if (prior.length !== list.length) fail('REQUEST_REUSED', 'Yêu cầu xếp đã được dùng cho danh sách tem khác');
    const location = await WarehouseLocation.findById(prior[0].targetLocationId).select('locationCode').lean();
    return { placed: list.length, locationCode: location?.locationCode || '', alreadyAccepted: true };
  }

  const session = await mongoose.startSession();
  let outcome;
  try {
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xếp hàng loạt thành phẩm lên kệ', session);
      const allReceiptAllocations = await PutawayAllocation.find({ sourceReceiptId: receiptId })
        .sort({ confirmedAt: 1, _id: 1 }).session(session);
      const allocations = allReceiptAllocations.filter((item) => item.status === 'CONFIRMED');
      if (!allocations.length) fail('RECEIPT_NOT_ASSIGNED', 'Phiếu chưa có hàng được giao xếp', 404);
      const allAllocIds = allReceiptAllocations.map((item) => item._id);
      const lines = openReceiptLines(allocations);
      const targets = await WarehouseLocation.find({ _id: { $in: [...new Set(lines.map(({ line }) => id(line.targetLocationId)))] },
        layoutBin: true, warehouseType: 'FINISHED_GOODS', isDeleted: { $ne: true } }).session(session);
      const target = targets.find((location) => upper(location.barcode) === scanned || upper(location.locationCode) === scanned);
      if (!target) fail('WRONG_LOCATION', 'Mã ô này không thuộc các ô được phân bổ cho tem đã chọn.');
      if (target.status !== 'ACTIVE' || target.isFrozenForStocktake) fail('BIN_UNAVAILABLE', `Ô ${target.locationCode} hiện không hoạt động`);

      // Tải theo lô toàn bộ ProductUnit, lượt quét cũ, vị trí nguồn và lô gốc trong vài query thay vì lặp N*13 query tuần tự.
      const units = await ProductUnit.find({ barcode: { $in: list } }).session(session).lean();
      const unitByBarcode = new Map(units.map((unit) => [unit.barcode, unit]));
      const unitIds = units.map((unit) => unit._id);
      const sourceIds = [...new Set(units.map((unit) => id(unit.warehouseId)).filter(Boolean))];
      const batchIds = [...new Set(units.map((unit) => id(unit.batchId)).filter(Boolean))];

      const [existingEvents, stagingSources, sourceBatches] = await Promise.all([
        unitIds.length ? PutawayScanEvent.find({
          productUnitId: { $in: unitIds },
          allocationId: { $in: allAllocIds },
        }).select('productUnitId').session(session).lean() : [],
        sourceIds.length ? WarehouseLocation.find({
          _id: { $in: sourceIds },
          warehouseType: 'FINISHED_GOODS',
          layoutBin: { $ne: true },
          isDeleted: { $ne: true },
        }).select('_id currentOccupancy').session(session).lean() : [],
        batchIds.length ? FinishedGoodsBatch.find({ _id: { $in: batchIds } }).session(session).lean() : [],
      ]);

      const alreadyPlacedUnitIds = new Set(existingEvents.map((ev) => id(ev.productUnitId)));
      const sourceById = new Map(stagingSources.map((loc) => [id(loc._id), loc]));
      const batchById = new Map(sourceBatches.map((b) => [id(b._id), b]));

      const targetLines = lines.filter(({ line }) => id(line.targetLocationId) === id(target._id));
      const assignments = [];
      const sourceDec = new Map(); // sourceId -> count
      const batchDec = new Map(); // sourceBatchId -> count
      const batchDestInfo = new Map(); // batchCode -> { sourceBatch, count }
      const allocLineInc = new Map(); // allocationId -> Map(lineIndex -> inc)
      const allocById = new Map(allocations.map((a) => [id(a._id), a]));
      const touched = new Map();

      for (const barcode of list) {
        const unit = unitByBarcode.get(barcode);
        if (!unit) fail('UNIT_NOT_FOUND', `${barcode}: không tìm thấy barcode sản phẩm`, 404);
        const skuId = id(unit.skuId);
        const slot = targetLines.find(({ line }) => id(line.skuId) === skuId && remainingQuantity(line) > 0);
        if (!slot) fail('NO_SLOT_IN_BIN', `${barcode}: ô ${target.locationCode} không còn chỗ được phân bổ cho sản phẩm này. Hãy kiểm tra lại các tem đã chọn.`);
        if (id(unit.receivingDocumentId) !== id(slot.allocation.sourceReceiptId))
          fail('WRONG_RECEIPT', `${barcode}: Sản phẩm không thuộc phiếu nhập của dòng này`);
        if (unit.inventoryStatus !== 'AVAILABLE' || unit.packedOrderId)
          fail('UNIT_UNAVAILABLE', `${barcode}: Sản phẩm này hiện không thể xếp`);
        if (id(unit.warehouseId) === id(target._id) || alreadyPlacedUnitIds.has(id(unit._id)))
          fail('UNIT_ALREADY_PLACED', `${barcode}: Chiếc này đã được xác nhận. Không cộng thêm.`);
        const sourceId = id(unit.warehouseId);
        const source = sourceById.get(sourceId);
        if (!source) fail('UNIT_NOT_IN_STAGING', `${barcode}: Sản phẩm không còn ở khu chờ xếp`);

        let destBatchCode = null;
        if (unit.batchId) {
          const sourceBatch = batchById.get(id(unit.batchId));
          if (!sourceBatch || id(sourceBatch.skuId) !== skuId || id(sourceBatch.locationId) !== sourceId)
            fail('BATCH_SOURCE_MISMATCH', `${barcode}: Lô hàng không khớp nguồn của barcode`);
          const nextDec = (batchDec.get(id(sourceBatch._id)) || 0) + 1;
          const freeInBatch = Number(sourceBatch.currentOnHandQty || 0) - Number(sourceBatch.reservedPickQty || 0);
          if (freeInBatch < nextDec) fail('BATCH_CHANGED', `${barcode}: Số hàng trong lô vừa thay đổi`);
          batchDec.set(id(sourceBatch._id), nextDec);
          destBatchCode = `FGP-${sourceBatch._id}-${target._id}`;
          const destEntry = batchDestInfo.get(destBatchCode) || { sourceBatch, count: 0 };
          destEntry.count += 1;
          batchDestInfo.set(destBatchCode, destEntry);
        }

        sourceDec.set(sourceId, (sourceDec.get(sourceId) || 0) + 1);
        alreadyPlacedUnitIds.add(id(unit._id));
        slot.line.placedQuantity = Number(slot.line.placedQuantity || 0) + 1;

        const aId = id(slot.allocation._id);
        let incMap = allocLineInc.get(aId);
        if (!incMap) { incMap = new Map(); allocLineInc.set(aId, incMap); }
        incMap.set(slot.lineIndex, (incMap.get(slot.lineIndex) || 0) + 1);

        assignments.push({ unit, sourceId, sourceObjectId: source._id, slot, barcode, destBatchCode });
        touched.set(`${aId}:${id(slot.line.lineId)}`, { allocationId: aId, lineId: id(slot.line.lineId), skuId });
      }

      // 1. Giảm tồn các lô nguồn (batch)
      if (batchDec.size) {
        const decOps = [...batchDec.entries()].map(([batchId, count]) => ({
          updateOne: {
            filter: {
              _id: batchId,
              $expr: { $gte: [{ $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }, count] },
            },
            update: { $inc: { currentOnHandQty: -count } },
          },
        }));
        const decRes = await FinishedGoodsBatch.bulkWrite(decOps, { session, ordered: true });
        if (decRes.modifiedCount !== batchDec.size) fail('BATCH_CHANGED', 'Số hàng trong lô vừa thay đổi');
      }

      // 2. Tạo / cộng dồn các lô đích tại ô target (batch)
      const destBatchIdByCode = new Map();
      if (batchDestInfo.size) {
        const upOps = [...batchDestInfo.entries()].map(([batchCode, { sourceBatch, count }]) => ({
          updateOne: {
            filter: { batchCode },
            update: {
              $setOnInsert: {
                skuId: sourceBatch.skuId,
                skuBarcode: sourceBatch.skuBarcode,
                locationId: target._id,
                fifoInboundTimestamp: sourceBatch.fifoInboundTimestamp,
              },
              $inc: { initialQty: count, labeledQty: count, currentOnHandQty: count },
            },
            upsert: true,
          },
        }));
        await FinishedGoodsBatch.bulkWrite(upOps, { session, ordered: true });
        const destBatches = await FinishedGoodsBatch.find({ batchCode: { $in: [...batchDestInfo.keys()] } })
          .select('_id batchCode').session(session).lean();
        for (const b of destBatches) destBatchIdByCode.set(b.batchCode, b._id);
      }

      // 3. Cập nhật vị trí và batch đích cho toàn bộ ProductUnit (batch)
      const unitOps = assignments.map(({ unit, sourceObjectId, destBatchCode }) => ({
        updateOne: {
          filter: { _id: unit._id, warehouseId: sourceObjectId, inventoryStatus: 'AVAILABLE', packedOrderId: null },
          update: {
            $set: {
              warehouseId: target._id,
              ...(destBatchCode && destBatchIdByCode.has(destBatchCode)
                ? { batchId: destBatchIdByCode.get(destBatchCode) }
                : {}),
            },
          },
        },
      }));
      const unitRes = await ProductUnit.bulkWrite(unitOps, { session, ordered: true });
      if (unitRes.modifiedCount !== assignments.length)
        fail('UNIT_CHANGED', 'Sản phẩm vừa được xử lý ở thiết bị khác');

      // 4. Giảm sức chứa khu chờ (batch)
      const fromOps = [...sourceDec.entries()].map(([sourceId, count]) => ({
        updateOne: {
          filter: { _id: sourceId, currentOccupancy: { $gte: count } },
          update: { $inc: { currentOccupancy: -count } },
        },
      }));
      const fromRes = await WarehouseLocation.bulkWrite(fromOps, { session, ordered: true });
      if (fromRes.modifiedCount !== sourceDec.size)
        fail('SOURCE_MISMATCH', 'Số hàng ở khu chờ cần đối soát');

      // 5. Cộng dồn 1 lần duy nhất cho ô đích target
      const totalPlaced = assignments.length;
      const to = await WarehouseLocation.updateOne(
        {
          _id: target._id,
          status: 'ACTIVE',
          plannedReservedQty: { $gte: totalPlaced },
          $expr: { $lte: [{ $add: ['$currentOccupancy', '$plannedReservedQty'] }, '$maxCapacity'] },
        },
        { $inc: { currentOccupancy: totalPlaced, plannedReservedQty: -totalPlaced } },
        { session }
      );
      if (!to.modifiedCount) fail('BIN_CHANGED', 'Ô hoặc chỗ giữ đã thay đổi');

      // 6. Cập nhật tiến độ cho từng PutawayAllocation chạm tới (batch)
      const allocOps = [...allocLineInc.entries()].map(([aId, incMap]) => {
        const allocation = allocById.get(aId);
        const incObj = { version: 1 };
        const filterObj = { _id: allocation._id, status: 'CONFIRMED', version: allocation.version };
        for (const [lineIdx, delta] of incMap.entries()) {
          incObj[`lines.${lineIdx}.placedQuantity`] = delta;
          filterObj[`lines.${lineIdx}.lineId`] = allocation.lines[lineIdx].lineId;
        }
        return { updateOne: { filter: filterObj, update: { $inc: incObj } } };
      });
      const allocRes = await PutawayAllocation.bulkWrite(allocOps, { session, ordered: true });
      if (allocRes.modifiedCount !== allocLineInc.size)
        fail('TASK_CHANGED', 'Tiến độ vừa thay đổi ở thiết bị khác');

      // 7. Ghi lịch sử quét & system log theo lô (batch insertMany)
      await PutawayScanEvent.insertMany(assignments.map(({ unit, sourceObjectId, slot, barcode }) => ({
        requestId: unitRequestId(barcode),
        allocationId: slot.allocation._id,
        lineId: slot.line.lineId,
        productUnitId: unit._id,
        barcode,
        sourceLocationId: sourceObjectId,
        targetLocationId: target._id,
        actorId: user._id,
      })), { session, ordered: true });

      await SystemLog.insertMany(assignments.map(({ unit, sourceObjectId, slot, barcode }) => ({
        actorId: user._id,
        actorRole: user.roleCode,
        majorFeature: 'WAREHOUSE_PUTAWAY',
        subFeature: 'FINISHED_GOODS',
        action: 'PLACE_UNIT_BULK',
        targetCollection: 'product_units',
        targetId: unit._id,
        targetCode: barcode,
        beforeSnapshot: { warehouseId: sourceObjectId },
        afterSnapshot: {
          warehouseId: target._id,
          allocationId: slot.allocation._id,
          lineId: slot.line.lineId,
          mode: 'BULK',
          bulkRequestId: requestId,
        },
      })), { session, ordered: true });

      outcome = { placed: totalPlaced, locationCode: target.locationCode, targetLocationId: id(target._id),
        alreadyAccepted: false, lines: [...touched.values()] };
    });
  } catch (error) {
    if (error.code === 11000) fail('UNIT_ALREADY_PLACED', 'Có chiếc trong danh sách vừa được xếp ở thiết bị khác. Hãy tải lại và chọn lại tem.');
    throw error;
  } finally { await session.endSession(); }

  for (const line of outcome.lines) {
    const event = { warehouseType: 'FINISHED_GOODS', ...line, targetLocationId: outcome.targetLocationId,
      locationCode: outcome.locationCode, reason: 'PUTAWAY_BULK' };
    publishRealtime('warehouse-putaway:changed', event);
    publishRealtime('finished-goods:changed', { ...event, direction: 'PUTAWAY' });
  }
  const { lines, targetLocationId, ...result } = outcome;
  return result;
}

/** UC-064 - Ghi nhận báo thiếu hàng để quản lý xem xét, chưa trả lại sức chứa đã giữ. */
export async function reportPutawayShortage(user, allocationId, lineId, reason) {
  const text = String(reason || '').trim();
  if (!text || text.length > 500) fail('REASON_REQUIRED', 'Cần ghi lý do thiếu hàng', 400);
  const allocation = await PutawayAllocation.findOne({ _id: allocationId, status: 'CONFIRMED' });
  const index = allocation?.lines.findIndex((line) => id(line.lineId) === id(lineId));
  if (index == null || index < 0) fail('TASK_NOT_FOUND', 'Không tìm thấy hàng cần xếp', 404);
  const line = allocation.lines[index];
  if (!remainingQuantity(line)) fail('TASK_COMPLETE', 'Dòng này đã hoàn tất');
  if (pendingIssue(line)) fail('ISSUE_PENDING', 'Đã báo thiếu, đang chờ quản lý xử lý');
  const updated = await PutawayAllocation.updateOne({ _id: allocation._id,
    version: allocation.version, status: 'CONFIRMED' }, { $set: {
      [`lines.${index}.reportedShortageQuantity`]: remainingQuantity(line),
      [`lines.${index}.shortageReason`]: text,
      [`lines.${index}.shortageReportedAt`]: new Date(),
      [`lines.${index}.shortageReportedByUserId`]: user._id }, $inc: { version: 1 } });
  if (!updated.modifiedCount) fail('TASK_CHANGED', 'Tiến độ vừa thay đổi, hãy tải lại');
  await SystemLog.create({ actorId: user._id, actorRole: user.roleCode,
    majorFeature: 'WAREHOUSE_PUTAWAY', subFeature: 'SHORTAGE', action: 'REPORT_SHORTAGE',
    targetCollection: 'putaway_allocations', targetId: allocation._id,
    afterSnapshot: { lineId, quantity: remainingQuantity(line), reason: text } });
  publishRealtime('warehouse-putaway:changed', { allocationId: id(allocationId), lineId: id(lineId), reason: 'SHORTAGE_REPORTED' });
  notifyWorkflow({ actor: user, type: 'STOCK_ALERT', priority: 'HIGH',
    roles: { WAREHOUSE_MANAGER: '/warehouse/layout' },
    title: `Báo thiếu khi xếp kệ: ${allocation.allocationCode || 'phiếu phân bổ'}`,
    message: `${user?.fullName || 'Nhân viên kho'} báo thiếu ${remainingQuantity(line)} sản phẩm. Lý do: ${text}`,
    metadata: { allocationId: id(allocationId), lineId: id(lineId) } });
  return getPutawayTask(allocationId, lineId);
}

/** UC-061 - Quản lý chấp nhận bỏ qua phần thiếu hoặc trả công việc về để nhân viên quét tiếp. */
export async function resolvePutawayShortage(user, allocationId, lineId, accept) {
  const session = await mongoose.startSession();
  let reporterId = null;
  try {
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xếp thành phẩm lên kệ', session);
      const allocation = await PutawayAllocation.findOne({ _id: allocationId,
        status: 'CONFIRMED' }).session(session);
      const index = allocation?.lines.findIndex((line) => id(line.lineId) === id(lineId));
      if (index == null || index < 0) fail('TASK_NOT_FOUND', 'Không tìm thấy báo thiếu', 404);
      const line = allocation.lines[index];
      reporterId = line.shortageReportedByUserId || null;
      if (!pendingIssue(line)) fail('ISSUE_NOT_FOUND', 'Dòng này không có báo thiếu đang chờ');
      const remaining = remainingQuantity(line);
      if (remaining !== line.reportedShortageQuantity) fail('TASK_CHANGED', 'Tiến độ đã đổi, cần đối soát');
      if (accept) {
        const bin = await WarehouseLocation.updateOne({ _id: line.targetLocationId,
          plannedReservedQty: { $gte: remaining } },
        { $inc: { plannedReservedQty: -remaining } }, { session });
        if (!bin.modifiedCount) fail('RESERVATION_MISMATCH', 'Chỗ giữ trong ô cần đối soát');
        const receipt = await FinishedGoodsBulkDocument.updateOne({ _id: allocation.sourceReceiptId },
          { $inc: { putawayReservationEpoch: 1 } }, { session });
        if (!receipt.modifiedCount) fail('SOURCE_CHANGED', 'Phiếu nhập đã thay đổi');
      }
      const updated = await PutawayAllocation.updateOne({ _id: allocation._id,
        version: allocation.version }, { $set: {
          [`lines.${index}.shortageQuantity`]: (line.shortageQuantity || 0) + (accept ? remaining : 0),
          [`lines.${index}.reportedShortageQuantity`]: 0,
          [`lines.${index}.shortageResolvedAt`]: new Date(),
          [`lines.${index}.shortageResolvedByUserId`]: user._id }, $inc: { version: 1 } }, { session });
      if (!updated.modifiedCount) fail('TASK_CHANGED', 'Báo thiếu vừa được xử lý');
      await SystemLog.create([{ actorId: user._id, actorRole: user.roleCode,
        majorFeature: 'WAREHOUSE_PUTAWAY', subFeature: 'SHORTAGE',
        action: accept ? 'ACCEPT_SHORTAGE' : 'REJECT_SHORTAGE',
        targetCollection: 'putaway_allocations', targetId: allocation._id,
        afterSnapshot: { lineId, quantity: remaining, reason: line.shortageReason } }], { session });
    });
    const task = await getPutawayTask(allocationId, lineId);
    publishRealtime('warehouse-putaway:changed', { warehouseType: 'FINISHED_GOODS',
      allocationId: id(allocationId), lineId: id(lineId), reason: 'SHORTAGE_RESOLVED' });
    publishRealtime('finished-goods:changed', { warehouseType: 'FINISHED_GOODS', direction: 'PUTAWAY',
      allocationId: id(allocationId), lineId: id(lineId), reason: 'SHORTAGE_RESOLVED' });
    notifyWorkflow({ actor: user, type: 'STOCK_ALERT',
      users: reporterId ? [{ userId: reporterId, role: 'WAREHOUSE_STAFF', url: ROLE_PAGES.WAREHOUSE_STAFF.putaway }] : [],
      roles: reporterId ? {} : { WAREHOUSE_STAFF: ROLE_PAGES.WAREHOUSE_STAFF.putaway },
      title: `Quản lý đã xử lý báo thiếu: ${task.allocationCode || ''}`.trim(),
      message: accept
        ? `Quản lý kho chấp nhận thiếu ${task.skuCode || ''} ô ${task.locationCode || ''}; dòng này không cần xếp thêm.`
        : `Quản lý kho không chấp nhận báo thiếu ${task.skuCode || ''} ô ${task.locationCode || ''}. Vui lòng tìm và xếp tiếp phần còn lại.`,
      metadata: { allocationId: id(allocationId), lineId: id(lineId), accept: Boolean(accept) } });
    return task;
  } finally { await session.endSession(); }
}

/** UC-022 - Tổng hợp hàng trong một kệ theo vị trí hiện tại của sản phẩm, không theo số lượt quét trong quá khứ. */
export async function rackContents(rackId) {
  if (!mongoose.isValidObjectId(rackId)) fail('INVALID_ID', 'Kệ không hợp lệ', 400);
  const layout = await WarehouseLayout.findOne({ warehouseType: 'FINISHED_GOODS' }).lean();
  const rack = layout?.active?.racks.find((item) => id(item.id) === id(rackId));
  if (!rack) fail('RACK_NOT_FOUND', 'Không tìm thấy kệ đang áp dụng', 404);
  const bins = await WarehouseLocation.find({ _id: { $in: layout.active.bins
    .filter((item) => id(item.rackId) === id(rackId)).map((item) => item.id) },
  layoutBin: true, isDeleted: { $ne: true } }).sort({ floorNo: 1, binNo: 1 }).lean();
  const binIds = bins.map((item) => item._id);
  const rawBinIds = bins.filter((bin) => bin.warehouseType === 'RAW_MATERIAL').map((bin) => bin._id);
  const [actual, allocations, materialRows] = await Promise.all([
    ProductUnit.aggregate([{ $match: { warehouseId: { $in: binIds },
      inventoryStatus: 'AVAILABLE' } },
    { $group: { _id: { binId: '$warehouseId', skuId: '$skuId' }, quantity: { $sum: 1 } } }]),
    PutawayAllocation.find({ status: 'CONFIRMED',
      'lines.targetLocationId': { $in: binIds } }).select('lines').lean(),
    materialContentsByBin(rawBinIds),
  ]);
  const skuIds = [...new Set([...actual.map((item) => id(item._id.skuId)),
    ...allocations.flatMap((plan) => plan.lines.map((line) => id(line.skuId)))])];
  const skus = await Sku.find({ _id: { $in: skuIds } }).select('skuCode productId color size').lean();
  const products = await Product.find({ _id: { $in: skus.map((item) => item.productId) } })
    .select('productName thumbnailUrl').lean();
  const skuById = new Map(skus.map((item) => [id(item._id), item]));
  const productById = new Map(products.map((item) => [id(item._id), item]));
  const rows = new Map();
  for (const bin of bins) rows.set(id(bin._id), new Map());
  for (const item of actual) {
    const key = id(item._id.binId);
    rows.get(key)?.set(id(item._id.skuId), { skuId: item._id.skuId,
      actual: item.quantity, pending: 0 });
  }
  for (const plan of allocations) for (const line of plan.lines) {
    const bin = rows.get(id(line.targetLocationId));
    if (!bin) continue;
    const key = id(line.skuId);
    const row = bin.get(key) || { skuId: line.skuId, actual: 0, pending: 0 };
    row.pending += remainingQuantity(line);
    bin.set(key, row);
  }
  const items = bins.map((bin) => {
    const isRaw = bin.warehouseType === 'RAW_MATERIAL';
    const materials = [...(materialRows.get(id(bin._id))?.values() || [])];
    const actualUnits = [...rows.get(id(bin._id)).values()].reduce((sum, row) => sum + row.actual, 0);
    const pendingUnits = [...rows.get(id(bin._id)).values()].reduce((sum, row) => sum + row.pending, 0);
    return { binId: bin._id, locationCode: bin.locationCode, warehouseType: bin.warehouseType,
      floorNo: bin.floorNo, binNo: bin.binNo, capacity: bin.maxCapacity,
      actual: actualUnits, pending: pendingUnits,
      // Ô kho nguyên phụ liệu theo dõi sức chứa với nhiều đơn vị khác nhau, nên chỗ trống lấy từ bộ đếm đã lưu.
      available: isRaw ? Math.max(0, Number(bin.maxCapacity || 0) - Number(bin.currentOccupancy || 0))
        : Math.max(0, bin.maxCapacity - actualUnits - pendingUnits),
      materials,
      products: [...rows.get(id(bin._id)).values()].map((row) => {
        const sku = skuById.get(id(row.skuId));
        const product = productById.get(id(sku?.productId));
        return { ...row, skuCode: sku?.skuCode, productName: product?.productName,
          color: sku?.color, size: sku?.size };
      }) };
  });
  const allMaterials = items.flatMap((item) => item.materials);
  return { rack: { id: rack.id, code: rack.code, name: rack.name, zoneCode: rack.zoneCode },
    warehouseType: items.length && items.every((item) => item.warehouseType === 'RAW_MATERIAL')
      ? 'RAW_MATERIAL' : 'FINISHED_GOODS',
    actual: items.reduce((sum, item) => sum + item.actual, 0),
    pending: items.reduce((sum, item) => sum + item.pending, 0),
    skuCount: new Set(items.flatMap((item) => item.products.filter((row) => row.actual)
      .map((row) => id(row.skuId)))).size,
    materialCount: new Set(allMaterials.filter((row) => row.actual > 0).map((row) => id(row.rawMaterialId))).size,
    rollCount: allMaterials.reduce((sum, row) => sum + row.rollCount, 0),
    lotCount: allMaterials.reduce((sum, row) => sum + row.lotCount, 0),
    available: items.reduce((sum, item) => sum + item.available, 0),
    bins: items };
}

/** UC-022 - Liệt kê barcode cuộn và lô trong một ô kho nguyên phụ liệu cùng số lượng còn lại. */
async function binMaterialBarcodes(bin, page, limit) {
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ locationId: bin._id, isDeleted: { $ne: true },
      status: { $in: [...SHELVED_ROLL_STATUSES, ...PENDING_ROLL_STATUSES] } })
      .select('rollBarcode rawMaterialId status currentLengthMeters fifoInboundTimestamp')
      .populate('rawMaterialId', 'materialCode materialName unit imageUrl images').sort({ fifoInboundTimestamp: 1 }).lean(),
    MaterialStockLot.find({ 'allocations.locationId': bin._id, isDeleted: { $ne: true },
      status: { $in: OPEN_LOT_STATUSES } })
      .select('lotBarcode rawMaterialId status currentQty allocations fifoInboundTimestamp')
      .populate('rawMaterialId', 'materialCode materialName unit imageUrl images').sort({ fifoInboundTimestamp: 1 }).lean(),
  ]);
  const rows = [
    ...rolls.filter((roll) => Number(roll.currentLengthMeters || 0) > 0).map((roll) => ({
      barcode: roll.rollBarcode, kind: 'ROLL', materialName: roll.rawMaterialId?.materialName,
      materialCode: roll.rawMaterialId?.materialCode,
      imageUrl: roll.rawMaterialId?.imageUrl || '', images: Array.isArray(roll.rawMaterialId?.images) ? roll.rawMaterialId.images : [],
      quantity: roundQty(roll.currentLengthMeters),
      unit: roll.rawMaterialId?.unit || 'METER', pending: PENDING_ROLL_STATUSES.includes(roll.status),
      placedAt: roll.fifoInboundTimestamp || null })),
    ...lots.flatMap((lot) => lotPlacements(lot).filter((placement) => id(placement.locationId) === id(bin._id))
      .flatMap((placement) => [
        placement.actual > 0 && { quantity: placement.actual, pending: false },
        placement.pending > 0 && { quantity: placement.pending, pending: true },
      ].filter(Boolean).map((part) => ({ barcode: lot.lotBarcode, kind: 'LOT',
        materialName: lot.rawMaterialId?.materialName, materialCode: lot.rawMaterialId?.materialCode,
        imageUrl: lot.rawMaterialId?.imageUrl || '', images: Array.isArray(lot.rawMaterialId?.images) ? lot.rawMaterialId.images : [],
        quantity: part.quantity, unit: lot.rawMaterialId?.unit || '', pending: part.pending,
        placedAt: lot.fifoInboundTimestamp || null })))),
  ];
  return { bin: bin.locationCode, warehouseType: 'RAW_MATERIAL', page, limit, total: rows.length,
    units: rows.slice((page - 1) * limit, page * limit) };
}

/** UC-022 - Phân trang barcode sản phẩm đang ở ô, kèm nhân viên và thời điểm quét xếp được chấp nhận. */
export async function binUnits(binId, pageInput) {
  if (!mongoose.isValidObjectId(binId)) fail('INVALID_ID', 'Ô không hợp lệ', 400);
  const page = Math.max(1, Math.min(100000, Number(pageInput) || 1));
  const limit = 30;
  const bin = await WarehouseLocation.findOne({ _id: binId, layoutBin: true,
    isDeleted: { $ne: true } }).select('locationCode warehouseType').lean();
  if (!bin) fail('BIN_NOT_FOUND', 'Không tìm thấy ô', 404);
  if (bin.warehouseType === 'RAW_MATERIAL') return binMaterialBarcodes(bin, page, limit);
  const [total, units] = await Promise.all([
    ProductUnit.countDocuments({ warehouseId: bin._id, inventoryStatus: 'AVAILABLE' }),
    ProductUnit.find({ warehouseId: bin._id, inventoryStatus: 'AVAILABLE' })
      .select('barcode skuId').sort({ _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
  ]);
  // UC-064 - Một chiếc có thể có nhiều lượt xếp (nhập lại hàng hoàn): sắp tăng dần để Map giữ lượt xếp mới nhất
  const events = await PutawayScanEvent.find({ productUnitId: { $in: units.map((unit) => unit._id) } })
    .sort({ createdAt: 1 }).select('productUnitId actorId createdAt').populate('actorId', 'fullName employeeCode').lean();
  const eventByUnit = new Map(events.map((event) => [id(event.productUnitId), event]));
  // Đặt tên cho từng sản phẩm để quản lý phân biệt được trong danh sách barcode.
  const skus = await Sku.find({ _id: { $in: [...new Set(units.map((unit) => id(unit.skuId)))] } })
    .select('skuCode productId color size').lean();
  const products = await Product.find({ _id: { $in: skus.map((sku) => sku.productId) } })
    .select('productName').lean();
  const skuById = new Map(skus.map((sku) => [id(sku._id), sku]));
  const productById = new Map(products.map((product) => [id(product._id), product]));
  return { bin: bin.locationCode, page, limit, total, units: units.map((unit) => {
    const sku = skuById.get(id(unit.skuId));
    return {
    barcode: unit.barcode, skuId: unit.skuId, skuCode: sku?.skuCode || '',
    productName: productById.get(id(sku?.productId))?.productName || '',
    color: sku?.color || '', size: sku?.size || '',
    placedBy: eventByUnit.get(id(unit._id))?.actorId?.fullName || null,
    placedAt: eventByUnit.get(id(unit._id))?.createdAt || null };
  }) };
}

/** UC-061 - Liệt kê các báo thiếu chưa xử lý cho quản lý mà không tải chi tiết công việc trên màn hình nhân viên. */
export async function listPutawayIssues() {
  const allocations = await PutawayAllocation.find({ status: 'CONFIRMED',
    'lines.reportedShortageQuantity': { $gt: 0 } }).select('allocationCode lines')
    .populate('lines.targetLocationId', 'locationCode')
    .populate('lines.skuId', 'skuCode').lean();
  return allocations.flatMap((allocation) => allocation.lines.filter(pendingIssue).map((line) => ({
    allocationId: allocation._id, lineId: line.lineId, allocationCode: allocation.allocationCode,
    skuCode: line.skuId?.skuCode, locationCode: line.targetLocationId?.locationCode,
    quantity: line.reportedShortageQuantity, reason: line.shortageReason,
    reportedAt: line.shortageReportedAt })));
}

/** UC-064 - Báo sự cố cho một lượt quét nhầm đã được chấp nhận mà không tự động hoàn tác tồn kho thật. */
export async function reportPutawayIncident(user, allocationId, lineId, input) {
  const reason = String(input.reason || '').trim();
  const barcode = String(input.barcode || '').trim();
  if (!reason || reason.length > 500) fail('REASON_REQUIRED', 'Cần ghi rõ sự cố', 400);
  const allocation = await PutawayAllocation.findById(allocationId).select('lines').lean();
  if (!allocation?.lines.some((line) => id(line.lineId) === id(lineId)))
    fail('TASK_NOT_FOUND', 'Không tìm thấy dòng phân bổ', 404);
  if (barcode && !await PutawayScanEvent.exists({ allocationId, lineId, barcode }))
    fail('BARCODE_NOT_IN_TASK', 'Barcode này chưa được xác nhận trong dòng', 400);
  const incident = await PutawayIncident.create({ allocationId, lineId, barcode,
    reason, reportedByUserId: user._id });
  await SystemLog.create({ actorId: user._id, actorRole: user.roleCode,
    majorFeature: 'WAREHOUSE_PUTAWAY', subFeature: 'INCIDENT', action: 'REPORT_INCIDENT',
    targetCollection: 'putaway_incidents', targetId: incident._id,
    afterSnapshot: { allocationId, lineId, barcode, reason } });
  publishRealtime('warehouse-putaway:changed', { allocationId: id(allocationId), lineId: id(lineId), reason: 'INCIDENT_REPORTED' });
  notifyWorkflow({ actor: user, type: 'STOCK_ALERT', priority: 'HIGH',
    roles: { WAREHOUSE_MANAGER: '/warehouse/layout' },
    title: 'Sự cố khi xếp kệ',
    message: `${user?.fullName || 'Nhân viên kho'} báo sự cố${barcode ? ` (tem ${barcode})` : ''}: ${reason}`,
    metadata: { incidentId: id(incident._id), allocationId: id(allocationId), lineId: id(lineId) } });
  return incident;
}

/** UC-061 - Hiển thị các mục cần quản lý xem xét, tách riêng quyết định báo thiếu với sự cố. */
export async function listPutawayIncidents() {
  const incidents = await PutawayIncident.find({ status: 'OPEN' })
    .select('allocationId lineId barcode reason createdAt reportedByUserId')
    .populate('reportedByUserId', 'fullName employeeCode')
    .sort({ createdAt: -1 }).limit(100).lean();
  return incidents.map((item) => ({ ...item,
    reportedBy: item.reportedByUserId?.fullName || item.reportedByUserId?.employeeCode }));
}

/** UC-061 - Ghi nhận quản lý đã xem xét; việc điều chỉnh tồn (nếu có) là một thao tác riêng có kiểm toán. */
export async function reviewPutawayIncident(user, incidentId, note) {
  if (!mongoose.isValidObjectId(incidentId)) fail('INVALID_ID', 'Sự cố không hợp lệ', 400);
  const reviewNote = String(note || '').trim();
  if (!reviewNote || reviewNote.length > 500) fail('REVIEW_NOTE_REQUIRED', 'Cần ghi kết quả xử lý', 400);
  const incident = await PutawayIncident.findOneAndUpdate({ _id: incidentId, status: 'OPEN' },
    { $set: { status: 'REVIEWED', reviewedByUserId: user._id,
      reviewedAt: new Date(), reviewNote } }, { new: true });
  if (!incident) fail('INCIDENT_NOT_FOUND', 'Sự cố đã được xử lý hoặc không tồn tại', 404);
  await SystemLog.create({ actorId: user._id, actorRole: user.roleCode,
    majorFeature: 'WAREHOUSE_PUTAWAY', subFeature: 'INCIDENT', action: 'REVIEW_INCIDENT',
    targetCollection: 'putaway_incidents', targetId: incident._id,
    afterSnapshot: { reviewNote } });
  publishRealtime('warehouse-putaway:changed', { allocationId: id(incident.allocationId), lineId: id(incident.lineId), reason: 'INCIDENT_REVIEWED' });
  notifyWorkflow({ actor: user, type: 'STOCK_ALERT',
    users: [{ userId: incident.reportedByUserId, role: 'WAREHOUSE_STAFF', url: ROLE_PAGES.WAREHOUSE_STAFF.putaway }],
    title: 'Quản lý đã xử lý sự cố xếp kệ',
    message: `Sự cố "${incident.reason}" đã được xử lý: ${reviewNote}`,
    metadata: { incidentId: id(incident._id) } });
  return incident;
}

/** UC-057 - Các tem sẵn có của sản phẩm còn chờ ở khu chưa xếp, thuộc phiếu nhập đã có công việc xếp kệ.
 * In tem không bao giờ cấp barcode mới hay thay đổi tồn kho. */
export async function listUnplacedReceiptLabels(receiptId) {
  const confirmed = await PutawayAllocation.exists({ sourceReceiptId: receiptId, status: 'CONFIRMED' });
  if (!confirmed) throw Object.assign(new Error('Phiếu chưa có hàng được giao xếp'), { code: 'RECEIPT_NOT_ASSIGNED', status: 404 });
  const source = await WarehouseLocation.findOne({ warehouseType: 'FINISHED_GOODS',
    isSystemUnplaced: true, isDeleted: { $ne: true } }).select('_id').lean();
  const units = source ? await ProductUnit.find({ receivingDocumentId: receiptId,
    warehouseId: source._id, inventoryStatus: 'AVAILABLE' })
    .select('barcode skuId').sort({ barcode: 1 })
    .populate({ path: 'skuId', select: 'skuCode color size productId',
      populate: { path: 'productId', select: 'productName' } }).lean() : [];
  return { labels: units.map((unit) => ({
    barcode: unit.barcode, imageUrl: code128DataUrl(unit.barcode),
    skuId: String(unit.skuId?._id || ''), skuCode: unit.skuId?.skuCode || '',
    productName: unit.skuId?.productId?.productName || '',
    color: unit.skuId?.color || '', size: unit.skuId?.size || '',
  })), total: units.length };
}
