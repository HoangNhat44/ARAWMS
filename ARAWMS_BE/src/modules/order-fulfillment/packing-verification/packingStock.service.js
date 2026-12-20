/*
 * File: packingStock.service.js
 * Author: Duy Anh
 * Date: 2026-10-25
 * Mô tả: UC-092 - Trừ hàng thành phẩm đã giữ khi đơn hàng thật được đóng gói xong.
 */
import { randomUUID } from 'node:crypto';
import ProductUnit from '../../../models/ProductUnit.js';
import Sku from '../../../models/Sku.model.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import { PackingError } from './packingVerification.service.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';

/** Trừ đúng các sản phẩm thật đã quét của đơn đã đóng gói xong.
 * Kiểm tra lại từng barcode với SKU của dòng đơn, lô đã giữ, vị trí
 * và số lượng được phân bổ trước khi ghi bất kỳ thay đổi số dư nào.
 * Cập nhật số dư SKU, lô FIFO và vị trí, ghi giao dịch tồn kho,
 * và đánh dấu barcode không còn khả dụng, bên trong transaction MongoDB của hàm gọi.
 */
export const consumePackedStock = async (packing, order, dbSession) => {
  await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xác nhận trừ tồn đóng gói đơn hàng', dbSession);
  if (!packing.items.length || packing.scannedUnits.length !== packing.items.reduce((n, item) => n + item.quantity, 0)) {
    throw new PackingError('SCAN_INCOMPLETE');
  }
  const barcodes = packing.scannedUnits.map((scan) => scan.barcode);
  const units = await ProductUnit.find({ barcode: { $in: barcodes }, inventoryStatus: 'AVAILABLE' })
    .session(dbSession).lean();
  if (units.length !== barcodes.length) throw new PackingError('UNIT_UNAVAILABLE');
  const byBarcode = new Map(units.map((unit) => [unit.barcode, unit]));
  const groups = new Map();
  const releases = new Map();
  // Mỗi sản phẩm quét chỉ cần đúng SKU của dòng; hàng được trừ khỏi đúng lô và kệ của chính sản phẩm đó.
  for (const item of packing.items) {
    const orderItem = order.items[Number(item.lineKey)];
    if (!orderItem || String(orderItem.skuId) !== String(item.skuId)) throw new PackingError('ORDER_CHANGED');
    const scans = packing.scannedUnits.filter((scan) => scan.lineKey === item.lineKey);
    if (scans.length !== item.quantity) throw new PackingError('SCAN_INCOMPLETE');
    for (const pick of orderItem.fifoPickList || []) {
      releases.set(String(pick.batchId), (releases.get(String(pick.batchId)) || 0) + (pick.allocatedQty || 0));
    }
    for (const scan of scans) {
      const unit = byBarcode.get(scan.barcode);
      if (!unit || !unit.batchId || String(unit.skuId) !== String(item.skuId)) throw new PackingError('UNIT_NOT_RESERVED');
      const key = `${unit.skuId}:${unit.batchId}`;
      const group = groups.get(key) || { skuId: unit.skuId, batchId: unit.batchId,
        locationId: unit.warehouseId, quantity: 0 };
      group.quantity += 1;
      groups.set(key, group);
    }
  }
  // Nhả phần giữ hàng FIFO mà đơn này đặt lúc xác nhận (giữ hàng theo lô).
  for (const [batchId, quantity] of releases) {
    const released = await FinishedGoodsBatch.updateOne({ _id: batchId, reservedPickQty: { $gte: quantity } },
      { $inc: { reservedPickQty: -quantity } }, { session: dbSession });
    if (released.matchedCount !== 1) throw new PackingError('BATCH_STOCK_CHANGED');
  }
  // Trừ từ các lô thực sự được quét, không bao giờ thấp hơn phần các đơn khác còn đang giữ ở đó.
  for (const group of groups.values()) {
    const batch = await FinishedGoodsBatch.findOneAndUpdate({
      _id: group.batchId, skuId: group.skuId, locationId: group.locationId,
      isDefectQuarantine: false,
      $expr: { $gte: [{ $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }, group.quantity] },
    }, { $inc: { currentOnHandQty: -group.quantity } },
    { new: true, session: dbSession });
    if (!batch) throw new PackingError('BATCH_STOCK_CHANGED');
    const sku = await Sku.findOneAndUpdate({
      _id: group.skuId, onHandQty: { $gte: group.quantity }, reservedQty: { $gte: group.quantity },
    }, { $inc: { onHandQty: -group.quantity, reservedQty: -group.quantity } },
    { new: true, session: dbSession });
    if (!sku) throw new PackingError('SKU_STOCK_CHANGED');
    const location = await WarehouseLocation.updateOne(
      { _id: group.locationId, isFrozenForStocktake: false, currentOccupancy: { $gte: group.quantity } },
      { $inc: { currentOccupancy: -group.quantity } },
      { session: dbSession }
    );
    if (location.matchedCount !== 1) throw new PackingError('LOCATION_STOCK_CHANGED');
    await InventoryTransaction.create([{
      transactionCode: `FGP-${randomUUID()}`,
      warehouseType: 'FINISHED_GOODS', itemType: 'FINISHED_SKU',
      skuId: group.skuId, locationId: group.locationId, transactionType: 'ORDER_PACK_DEDUCT',
      referenceModel: 'SalesOrder', referenceId: order._id,
      quantityChange: -group.quantity,
      reservedChange: -group.quantity,
      onHandBefore: sku.onHandQty + group.quantity, onHandAfter: sku.onHandQty,
      reservedBefore: sku.reservedQty + group.quantity, reservedAfter: sku.reservedQty,
      unitCostSnapshot: sku.unitCogs || 0, performedByUserId: packing.operatorId,
    }], { session: dbSession });
  }
  const updated = await ProductUnit.updateMany({
    barcode: { $in: barcodes }, inventoryStatus: 'AVAILABLE',
  }, { $set: { inventoryStatus: 'UNAVAILABLE', packedOrderId: order._id, packedAt: new Date() } },
  { session: dbSession });
  if (updated.modifiedCount !== barcodes.length) throw new PackingError('UNIT_UNAVAILABLE');
};
