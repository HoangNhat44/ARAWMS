/*
 * File: packingVerification.service.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: UC-092 - Quản lý quyền giữ phiên của trạm đóng gói và các quy tắc quét khi đóng gói.
 */
import mongoose from 'mongoose';
import SalesOrder from '../../../models/SalesOrder.model.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import PackingSession from '../../../models/PackingSession.js';
import ProductUnit from '../../../models/ProductUnit.js';
import PackingScanEvent from '../../../models/PackingScanEvent.js';
import { findProductUnit } from '../../../common/services/productUnitService.js';
import { ensurePackingIndexes } from './packingIndexes.js';
import { hasCarrierWaybill } from '../../../common/services/orderAccessService.js';

const LEASE_MS = 120_000;
const packableStatuses = new Set(['CONFIRMED_RESERVED', 'PICKING']);

/** Lỗi đóng gói kèm mã lỗi API và HTTP status. */
export class PackingError extends Error {
  /** Gắn mã lỗi đóng gói với HTTP status mà controller sẽ trả về. */
  constructor(code, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** Chụp lại các dòng đơn để việc kiểm tra quét ổn định trong suốt phiên. */
const snapshotItems = (order) => order.items.map((item, index) => ({
  lineKey: `${index}`,
  skuId: item.skuId,
  pickAllocations: item.fifoPickList.map((pick) => ({
    batchId: pick.batchId, locationId: pick.locationId, allocatedQty: pick.allocatedQty,
  })),
  skuCode: item.skuCode,
  name: [item.name || order.variantDetails?.[String(item.skuId)]?.productName,
    order.variantDetails?.[String(item.skuId)]?.color,
    order.variantDetails?.[String(item.skuId)]?.size].filter(Boolean).join(' · '),
  quantity: item.quantity ?? item.orderedQty,
}));

/** Trả về tiến độ phiên và trạng thái video cho client. */
export const toPackingSessionView = (session) => ({
  id: String(session._id),
  orderId: session.orderKey,
  state: session.state,
  leaseVersion: session.leaseVersion,
  leaseUntil: session.leaseUntil,
  items: session.items.map((item) => ({
    lineKey: item.lineKey, skuCode: item.skuCode, name: item.name, quantity: item.quantity,
    scanned: session.scannedUnits.filter((scan) => scan.lineKey === item.lineKey).length,
  })),
  scannedBarcodes: session.scannedUnits.map((scan) => scan.barcode),
  scannedUnits: session.scannedUnits.map((scan) => ({
    barcode: scan.barcode, lineKey: scan.lineKey, scannedAt: scan.scannedAt,
  })),
  video: session.video?.publicId ? {
    status: 'SAVED', durationMs: session.video.durationMs,
    uploadedAt: session.video.uploadedAt,
    url: session.video.url,
    playbackUrl: `/api/packing/sessions/${session._id}/video`,
  } : null,
});

/** Chỉ chấp nhận một sản phẩm thật còn khả dụng thuộc SKU của đơn này.
 * Lô và vị trí phải khớp lượt lấy FIFO đã giữ cho dòng đơn đó;
 * quét trùng hoặc quét vượt số lượng của dòng hay của lô đều bị từ chối.
 */
export const evaluatePackingBarcodeScan = (packing, unit, barcode) => {
  if (!unit) return { reason: 'BARCODE_NOT_FOUND' };
  if (unit.barcodeFormat !== 'CODE_128' || unit.inventoryStatus !== 'AVAILABLE') {
    return { reason: 'UNIT_UNAVAILABLE' };
  }
  if (packing.scannedUnits.some((scan) => scan.barcode === barcode)) return { reason: 'BARCODE_ALREADY_SCANNED' };
  // Khác màu hoặc khác size là khác SKU, kể cả khi cùng sản phẩm.
  const orderLines = packing.items.filter((item) => String(item.skuId) === String(unit.skuId));
  if (!orderLines.length) return { reason: 'ITEM_NOT_IN_ORDER' };
  // Mọi sản phẩm trên kệ thuộc SKU đã đặt đều được chấp nhận, bất kể từ lô/kệ nào; tồn sẽ
  // được trừ khỏi đúng lô và kệ của sản phẩm đã quét khi đóng gói xong (consumePackedStock).
  if (!unit.batchId) return { reason: 'UNIT_NOT_RESERVED' };
  const line = orderLines.find((item) =>
    packing.scannedUnits.filter((scan) => scan.lineKey === item.lineKey).length < item.quantity);
  if (!line) return { reason: 'QTY_EXCEEDED' };
  return { lineKey: line.lineKey, batchId: unit.batchId };
};

/** Sản phẩm ngoài các lượt lấy FIFO của đơn chỉ được dùng phần tồn chưa ai giữ. */
export const checkScannedUnitStock = async (packing, unit, lineKey, dbSession) => {
  const item = packing.items.find((entry) => entry.lineKey === lineKey);
  const ownPick = (item?.pickAllocations || []).filter((pick) => String(pick.batchId) === String(unit.batchId) &&
    String(pick.locationId) === String(unit.warehouseId)).reduce((sum, pick) => sum + pick.allocatedQty, 0);
  const alreadyFromBatch = packing.scannedUnits.filter((scan) => String(scan.batchId) === String(unit.batchId)).length;
  const extraNeeded = alreadyFromBatch + 1 - ownPick;
  // Sản phẩm từ lô đã giữ cho đơn này đã được kiểm tra lúc mở phiên.
  if (extraNeeded <= 0) return null;
  const location = await WarehouseLocation.findOne({ _id: unit.warehouseId, warehouseType: 'FINISHED_GOODS',
    status: { $in: ['ACTIVE', 'FULL'] }, isFrozenForStocktake: false, isSystemUnplaced: { $ne: true },
    isDeleted: { $ne: true } }).select('_id').session(dbSession).lean();
  if (!location) return 'UNIT_NOT_ON_SHELF';
  const batch = await FinishedGoodsBatch.findOne({ _id: unit.batchId, isDefectQuarantine: false,
    isDeleted: { $ne: true } }).select('currentOnHandQty reservedPickQty').session(dbSession).lean();
  if (!batch) return 'UNIT_NOT_RESERVED';
  return (batch.currentOnHandQty || 0) - (batch.reservedPickQty || 0) >= extraNeeded ? null : 'UNIT_RESERVED_OTHER_ORDER';
};

/** UC-092 - Mở hoặc tiếp tục phiên đóng gói cho một đơn thật đã giữ hàng.
 * Kiểm tra các lượt lấy FIFO vẫn trỏ tới lô và vị trí dùng được, rồi bảo đảm
 * mỗi đơn chỉ một trạm đang giữ và mỗi trạm chỉ một đơn.
 */
export const openPackingSession = async (order, operatorId, stationId) => {
  await ensurePackingIndexes();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(stationId || '')) throw new PackingError('INVALID_STATION', 400);
  if (!packableStatuses.has(order.status) || !order.items?.length) throw new PackingError('ORDER_NOT_PACKABLE');
  // UC-092, UC-093 - Đơn giao hàng chưa có mã vận đơn GHN thì không được đóng hàng
  if (!hasCarrierWaybill(order)) throw new PackingError('ORDER_MISSING_WAYBILL');
  if (!order.items.every((item) => item.fifoPickList?.length > 0 &&
      item.fifoPickList.every((pick) => pick.batchId && pick.locationId && pick.allocatedQty > 0) &&
      item.fifoPickList.reduce((sum, pick) => sum + pick.allocatedQty, 0) === (item.orderedQty ?? item.quantity))) {
    throw new PackingError('ORDER_NOT_PACKABLE');
  }
  const picks = order.items.flatMap((item) => item.fifoPickList.map((pick) => ({
    ...pick, skuId: item.skuId,
  })));
  const [batches, locations] = await Promise.all([
    FinishedGoodsBatch.find({ _id: { $in: picks.map((pick) => pick.batchId) },
      isDefectQuarantine: false, isDeleted: { $ne: true } })
      .select('_id skuId locationId currentOnHandQty reservedPickQty').lean(),
    WarehouseLocation.find({ _id: { $in: picks.map((pick) => pick.locationId) },
      warehouseType: 'FINISHED_GOODS', status: { $in: ['ACTIVE', 'FULL'] },
      isFrozenForStocktake: false, isDeleted: { $ne: true } }).select('_id').lean(),
  ]);
  const byBatch = new Map(batches.map((batch) => [String(batch._id), batch]));
  const validLocations = new Set(locations.map((location) => String(location._id)));
  const requiredByBatch = new Map();
  for (const pick of picks) {
    const batch = byBatch.get(String(pick.batchId));
    if (!batch || String(batch.skuId) !== String(pick.skuId) ||
        String(batch.locationId) !== String(pick.locationId) || !validLocations.has(String(pick.locationId))) {
      throw new PackingError('ORDER_NOT_PACKABLE');
    }
    requiredByBatch.set(String(pick.batchId), (requiredByBatch.get(String(pick.batchId)) || 0) + pick.allocatedQty);
  }
  if ([...requiredByBatch].some(([id, required]) => {
    const batch = byBatch.get(id);
    return batch.currentOnHandQty < required || batch.reservedPickQty < required;
  })) throw new PackingError('ORDER_NOT_PACKABLE');
  const orderKey = String(order._id);
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  const key = { orderKey };
  const otherActive = await PackingSession.findOne({
    stationId, leaseUntil: { $gt: now }, orderKey: { $ne: orderKey },
  }).select('_id');
  if (otherActive) throw new PackingError('STATION_BUSY');
  let packing = await PackingSession.findOne(key);
  if (!packing) {
    try {
      packing = await PackingSession.create({
        ...key, orderId: order._id, orderVersion: order.updatedAt,
        operatorId, stationId, leaseUntil, leaseVersion: 1, items: snapshotItems(order),
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      packing = await PackingSession.findOne(key);
    }
  }
  if (!packing.video?.publicId && (!packing.orderVersion || !order.updatedAt ||
      packing.orderVersion.getTime() !== order.updatedAt.getTime())) {
    // Chưa quét gì: chụp lại đơn hiện tại thay vì để phiên bị kẹt.
    // Khi đã quét sản phẩm mà đơn thay đổi thì vẫn cần đối chiếu lại, nên phiên vẫn bị chặn.
    if (packing.scannedUnits?.length || packing.state !== 'SCANNING') throw new PackingError('ORDER_CHANGED');
    const refreshed = await PackingSession.findOneAndUpdate(
      { _id: packing._id, version: packing.version, 'scannedUnits.0': { $exists: false } },
      { $set: { orderVersion: order.updatedAt, items: snapshotItems(order) }, $inc: { version: 1 } },
      { new: true }
    );
    if (!refreshed) throw new PackingError('ORDER_CHANGED');
    packing = refreshed;
  }
  if (packing.stationId !== stationId) {
    if (packing.leaseUntil > now) throw new PackingError('ORDER_LOCKED');
    packing = await PackingSession.findOneAndUpdate(
      { ...key, leaseVersion: packing.leaseVersion, leaseUntil: { $lte: now } },
      { $set: { stationId, operatorId, leaseUntil }, $inc: { leaseVersion: 1 } },
      { new: true }
    );
    if (!packing) throw new PackingError('ORDER_LOCKED');
  } else {
    packing = await PackingSession.findOneAndUpdate(
      { ...key, stationId, leaseVersion: packing.leaseVersion },
      { $set: { leaseUntil }, ...(packing.leaseUntil <= now ? { $inc: { leaseVersion: 1 } } : {}) },
      { new: true }
    );
    if (!packing) throw new PackingError('ORDER_LOCKED');
  }
  return toPackingSessionView(packing);
};

/** Gia hạn quyền giữ phiên của trạm khi version vẫn khớp. */
export const renewPackingSessionLease = async (sessionId, stationId, leaseVersion) => {
  const packing = await PackingSession.findOneAndUpdate(
    { _id: sessionId, stationId, leaseVersion, leaseUntil: { $gt: new Date() } },
    { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } },
    { new: true }
  );
  if (!packing) throw new PackingError('LEASE_EXPIRED');
  return toPackingSessionView(packing);
};

/** Nhả quyền giữ phiên của trạm nhưng giữ lại phiên để tiếp tục sau. */
export const releasePackingSession = async (sessionId, stationId, leaseVersion) => {
  const packing = await PackingSession.findOneAndUpdate(
    { _id: sessionId, stationId, leaseVersion, leaseUntil: { $gt: new Date() } },
    { $set: { leaseUntil: new Date(0) }, $inc: { leaseVersion: 1 } },
    { new: true }
  );
  if (!packing) throw new PackingError('LEASE_EXPIRED');
  return toPackingSessionView(packing);
};

/** Hủy lượt đóng gói chưa có video và xóa các barcode đã gán trong một lần (nguyên tử). */
export const discardPackingAttempt = async (sessionId, stationId, leaseVersion) => {
  if (!mongoose.isValidObjectId(sessionId)) throw new PackingError('INVALID_SESSION', 400);
  const dbSession = await mongoose.startSession();
  try {
    let result;
    await dbSession.withTransaction(async () => {
      const packing = await PackingSession.findById(sessionId).session(dbSession);
      if (!packing) throw new PackingError('SESSION_NOT_FOUND', 404);
      if (packing.stationId !== stationId || packing.leaseVersion !== leaseVersion || packing.leaseUntil <= new Date()) {
        throw new PackingError('LEASE_EXPIRED');
      }
      if (packing.video?.publicId) throw new PackingError('VIDEO_ALREADY_SAVED');
      await ProductUnit.updateMany({ 'packingClaim.sessionId': packing._id },
        { $unset: { packingClaim: '' } }, { session: dbSession });
      await PackingScanEvent.deleteMany({ sessionId: packing._id }, { session: dbSession });
      packing.scannedUnits = [];
      packing.state = 'SCANNING';
      packing.leaseUntil = new Date(0);
      packing.leaseVersion += 1;
      packing.version += 1;
      await packing.save({ session: dbSession });
      result = toPackingSessionView(packing);
    });
    return result;
  } finally {
    await dbSession.endSession();
  }
};

/** Gỡ một lượt quét đã được chấp nhận khi trạm vẫn đang giữ phiên.
 * Xóa việc gán sản phẩm, đánh dấu sự kiện quét là đã đảo ngược và
 * mở lại việc quét trong cùng một transaction MongoDB.
 */
export const removeScannedBarcodeFromPacking = async ({ sessionId, stationId, leaseVersion, barcode }) => {
  if (!mongoose.isValidObjectId(sessionId)) throw new PackingError('INVALID_SESSION', 400);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(stationId || '')) throw new PackingError('INVALID_STATION', 400);
  if (typeof barcode !== 'string' || !/^[A-Za-z0-9_-]{3,128}$/.test(barcode)) {
    throw new PackingError('INVALID_BARCODE', 400);
  }
  const dbSession = await mongoose.startSession();
  try {
    let result;
    await dbSession.withTransaction(async () => {
      const packing = await PackingSession.findById(sessionId).session(dbSession);
      if (!packing) throw new PackingError('SESSION_NOT_FOUND', 404);
      if (packing.stationId !== stationId || packing.leaseVersion !== leaseVersion || packing.leaseUntil <= new Date()) {
        throw new PackingError('LEASE_EXPIRED');
      }
      if (packing.video?.publicId) throw new PackingError('VIDEO_ALREADY_SAVED');
      const order = await SalesOrder.findById(packing.orderId).select('updatedAt status').session(dbSession).lean();
      if (!order || !packableStatuses.has(order.status) || !order.updatedAt || !packing.orderVersion ||
          order.updatedAt.getTime() !== packing.orderVersion.getTime()) {
        throw new PackingError('ORDER_CHANGED');
      }
      const scan = packing.scannedUnits.find((item) => item.barcode === barcode);
      if (!scan) throw new PackingError('BARCODE_NOT_SCANNED');
      const claim = await ProductUnit.updateOne({ barcode, 'packingClaim.sessionId': packing._id },
        { $unset: { packingClaim: '' } }, { session: dbSession });
      if (claim.modifiedCount !== 1) throw new PackingError('BARCODE_ALLOCATION_MISSING');
      await PackingScanEvent.updateMany(
        { sessionId: packing._id, barcode, result: 'ACCEPTED', reversedAt: null },
        { $set: { reversedAt: new Date() } }, { session: dbSession }
      );
      packing.scannedUnits = packing.scannedUnits.filter((item) => item.barcode !== barcode);
      packing.state = 'SCANNING';
      packing.version += 1;
      await packing.save({ session: dbSession });
      result = toPackingSessionView(packing);
    });
    return result;
  } finally {
    await dbSession.endSession();
  }
};

/** UC-092 - Kiểm tra barcode thật với SKU của đơn, lô FIFO đã giữ,
 * vị trí, và số lượng còn lại của dòng và của lô.
 * Mỗi mã sự kiện của client chỉ được ghi một lần; lượt quét hợp lệ sẽ nhận sản phẩm và chuyển
 * phiên sang bước quay video chỉ khi mọi dòng đơn đã đủ số lượng.
 */
export const scanProductBarcodeForPacking = async ({ sessionId, stationId, leaseVersion, clientEventId, barcode }) => {
  await ensurePackingIndexes();
  if (!mongoose.isValidObjectId(sessionId)) throw new PackingError('INVALID_SESSION', 400);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(stationId || '')) throw new PackingError('INVALID_STATION', 400);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(clientEventId || '')) throw new PackingError('INVALID_EVENT_ID', 400);
  if (typeof barcode !== 'string' || !/^[A-Za-z0-9_-]{3,128}$/.test(barcode)) throw new PackingError('INVALID_BARCODE', 400);
  const duplicate = await PackingScanEvent.findOne({ sessionId, clientEventId });
  if (duplicate) {
    const packing = await PackingSession.findById(sessionId);
    return { result: duplicate.reversedAt ? 'REJECTED' : duplicate.result,
      reason: duplicate.reversedAt ? 'BARCODE_REMOVED' : duplicate.reason,
      duplicate: true, session: toPackingSessionView(packing) };
  }
  const dbSession = await mongoose.startSession();
  try {
    let response;
    await dbSession.withTransaction(async () => {
      const packing = await PackingSession.findById(sessionId).session(dbSession);
      if (!packing) throw new PackingError('SESSION_NOT_FOUND', 404);
      if (packing.stationId !== stationId || packing.leaseVersion !== leaseVersion || packing.leaseUntil <= new Date()) {
        throw new PackingError('LEASE_EXPIRED');
      }
      if (packing.state !== 'SCANNING') throw new PackingError('SCAN_CLOSED');
      const order = await SalesOrder.findById(packing.orderId).select('updatedAt status').session(dbSession).lean();
      if (!order || !packableStatuses.has(order.status) || !order.updatedAt || !packing.orderVersion ||
          order.updatedAt.getTime() !== packing.orderVersion.getTime()) {
        throw new PackingError('ORDER_CHANGED');
      }
      const unit = await findProductUnit(barcode, dbSession);
      const decision = evaluatePackingBarcodeScan(packing, unit, barcode);
      let reason = decision.reason;
      if (!reason) reason = await checkScannedUnitStock(packing, unit, decision.lineKey, dbSession) || undefined;
      if (!reason) {
        const claim = unit?.packingClaim;
        if (claim) reason = claim.orderKey === packing.orderKey ? 'BARCODE_ALREADY_ASSIGNED' : 'BARCODE_ASSIGNED_OTHER_ORDER';
      }
      if (!reason) {
        const claimed = await ProductUnit.updateOne({ _id: unit._id,
          'packingClaim.sessionId': { $exists: false } },
        { $set: { packingClaim: { orderKey: packing.orderKey, sessionId: packing._id,
          lineKey: decision.lineKey, claimedAt: new Date() } } }, { session: dbSession });
        if (claimed.modifiedCount !== 1) throw new PackingError('BARCODE_ASSIGNED_OTHER_ORDER');
        packing.scannedUnits.push({ barcode, lineKey: decision.lineKey,
          batchId: decision.batchId, scannedAt: new Date() });
        const complete = packing.items.every((item) =>
          packing.scannedUnits.filter((scan) => scan.lineKey === item.lineKey).length === item.quantity
        );
        if (complete) packing.state = 'READY_TO_RECORD';
        packing.version += 1;
        await packing.save({ session: dbSession });
      }
      await PackingScanEvent.create([{
        sessionId: packing._id, clientEventId, barcode, result: reason ? 'REJECTED' : 'ACCEPTED',
        reason, lineKey: decision.lineKey, phase: 'PRE_RECORD', videoOffsetMs: null,
      }], { session: dbSession });
      response = { result: reason ? 'REJECTED' : 'ACCEPTED', reason, duplicate: false,
        session: toPackingSessionView(packing) };
    });
    return response;
  } catch (error) {
    if (error.code === 11000) {
      const duplicateEvent = await PackingScanEvent.findOne({ sessionId, clientEventId });
      if (duplicateEvent) {
        const packing = await PackingSession.findById(sessionId);
        return { result: duplicateEvent.reversedAt ? 'REJECTED' : duplicateEvent.result,
          reason: duplicateEvent.reversedAt ? 'BARCODE_REMOVED' : duplicateEvent.reason,
          duplicate: true, session: toPackingSessionView(packing) };
      }
      throw new PackingError('BARCODE_ASSIGNED_OTHER_ORDER');
    }
    throw error;
  } finally {
    await dbSession.endSession();
  }
};

/** Đăng ký barcode sản phẩm có kiểm tra dữ liệu và an toàn transaction.
 * Giữ một chỗ tem và tạo sản phẩm trong một lần để tránh trùng tem tồn kho.
 */
export const registerProductUnitBarcode = async ({ barcode, skuId, warehouseId, batchId }) => {
  await ensurePackingIndexes();
  
  // Kiểm tra định dạng dữ liệu vào
  if (typeof barcode !== 'string' || !/^[A-Za-z0-9_-]{3,128}$/.test(barcode)) {
    throw new PackingError('INVALID_BARCODE', 400);
  }
  if (!mongoose.isValidObjectId(skuId) || 
      !mongoose.isValidObjectId(warehouseId) || 
      !mongoose.isValidObjectId(batchId)) {
    throw new PackingError('INVALID_UNIT', 400);
  }

  // Nạp model động
  const Sku = (await import('../../../models/Sku.model.js')).default;
  const WarehouseLocation = (await import('../../../models/WarehouseLocation.model.js')).default;
  const ProductUnit = (await import('../../../models/ProductUnit.js')).default;

  // Kiểm tra các đối tượng tồn tại và hợp lệ.
  // SKU có thể đã ngừng bán: tem chỉ dành cho sản phẩm đã có sẵn trong lô
  // (ví dụ hàng hoàn nhập lại), còn nhập hàng mới vào SKU ngừng bán bị chặn ở chỗ khác.
  const [sku, warehouse, batch] = await Promise.all([
    Sku.findOne({
      _id: skuId,
      isDeleted: { $ne: true }
    }).select('_id'),
    WarehouseLocation.findOne({ 
      _id: warehouseId, 
      warehouseType: 'FINISHED_GOODS', 
      isDeleted: { $ne: true } 
    }).select('_id'),
    FinishedGoodsBatch.findOne({ 
      _id: batchId, 
      skuId, 
      locationId: warehouseId,
      isDefectQuarantine: false, 
      isDeleted: { $ne: true } 
    }).select('_id'),
  ]);

  if (!sku || !warehouse || !batch) {
    throw new PackingError('INVALID_UNIT', 400);
  }

  // Tạo sản phẩm trong transaction để bảo đảm tính nguyên tử
  const dbSession = await mongoose.startSession();
  let unit;
  
  try {
    await dbSession.withTransaction(async () => {
      // Giữ một chỗ tem
      const labeled = await FinishedGoodsBatch.findOneAndUpdate({
        _id: batchId,
        $expr: { $lt: [{ $ifNull: ['$labeledQty', 0] }, '$currentOnHandQty'] },
      }, { 
        $inc: { labeledQty: 1 } 
      }, { 
        session: dbSession 
      });

      if (!labeled) {
        throw new PackingError('BATCH_LABEL_LIMIT');
      }

      // Tạo sản phẩm (ProductUnit)
      [unit] = await ProductUnit.create([{
        barcode,
        barcodeFormat: 'CODE_128',
        skuId,
        warehouseId,
        batchId,
      }], { session: dbSession });
    });
  } finally {
    await dbSession.endSession();
  }

  return unit;
};
