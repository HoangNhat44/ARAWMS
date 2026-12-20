/*
 * File: orderReservation.service.js
 * Author: Duy Anh
 * Date: 2026-10-25
 * Mô tả: Giữ hàng thành phẩm theo FIFO khi đơn bán được xác nhận (UC-091 - chuẩn bị danh sách soạn hàng).
 */
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import SalesOrder from '../../../models/SalesOrder.model.js';
import Sku from '../../../models/Sku.model.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';

// Tạo lỗi giữ hàng (409) theo mã lỗi
const createStockReservationError = (code) => Object.assign(new Error(code), { code, status: 409 });

/** Liệt kê các vị trí thành phẩm trên kệ có thể lấy hàng (không gồm khu chưa xếp kệ). */
export const usablePickLocationFilter = {
  warehouseType: 'FINISHED_GOODS', status: { $in: ['ACTIVE', 'FULL'] },
  isFrozenForStocktake: false, isSystemUnplaced: { $ne: true }, isDeleted: { $ne: true },
};

/** UC-091 - Gán lô/vị trí lấy hàng theo FIFO cho các dòng đã giữ hàng nhưng chưa có vị trí.
 * Đơn được duyệt qua luồng khác (ví dụ nhập từ sàn) chỉ giữ tổng số SKU,
 * nên lô và kệ được chọn tại đây, lúc đóng gói. reservedQty của SKU không
 * thay đổi vì luồng kia đã giữ rồi. Phân bổ tất cả các dòng hoặc không dòng nào.
 * Trả về true khi đơn có thay đổi.
 */
export const allocateMissingFifoPicks = async (orderId) => {
  const session = await mongoose.startSession();
  try {
    let changed = false;
    await session.withTransaction(async () => {
      changed = false;
      const order = await SalesOrder.findOne({ _id: orderId, status: { $in: ['CONFIRMED_RESERVED', 'PICKING'] },
        isDeleted: { $ne: true } }).session(session);
      if (!order) return;
      for (const item of order.items) {
        if (item.fifoPickList?.length) continue;
        const quantity = item.orderedQty ?? item.quantity;
        if (!Number.isSafeInteger(quantity) || quantity <= 0) throw createStockReservationError('INVALID_ORDER_QUANTITY');
        const batches = await FinishedGoodsBatch.find({
          skuId: item.skuId, isDefectQuarantine: false, isDeleted: { $ne: true }, currentOnHandQty: { $gt: 0 },
        }).sort({ fifoInboundTimestamp: 1, _id: 1 }).session(session);
        const usable = new Set((await WarehouseLocation.find({
          _id: { $in: batches.map((batch) => batch.locationId) }, ...usablePickLocationFilter,
        }).select('_id').session(session)).map((location) => String(location._id)));
        let remaining = quantity;
        const picks = [];
        for (const batch of batches) {
          if (!remaining) break;
          if (!usable.has(String(batch.locationId))) continue;
          const take = Math.min(remaining, Math.max(0, batch.currentOnHandQty - (batch.reservedPickQty || 0)));
          if (!take) continue;
          const reserved = await FinishedGoodsBatch.updateOne({
            _id: batch._id,
            $expr: { $gte: [{ $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }, take] },
          }, { $inc: { reservedPickQty: take } }, { session });
          if (reserved.modifiedCount !== 1) throw createStockReservationError('BATCH_STOCK_CHANGED');
          picks.push({ batchId: batch._id, locationId: batch.locationId, allocatedQty: take, pickedConfirmed: false });
          remaining -= take;
        }
        if (remaining) {
          throw Object.assign(createStockReservationError('INSUFFICIENT_SHELF_STOCK'), { skuCode: item.skuCode, missing: remaining });
        }
        item.fifoPickList = picks;
        changed = true;
      }
      if (changed) await order.save({ session });
    });
    return changed;
  } finally {
    await session.endSession();
  }
};

/** Giữ hàng cho mọi dòng của đơn, lấy từ các lô cũ nhất đủ điều kiện trước.
 * Từ chối đơn rỗng, số lượng dòng sai, không đủ tồn SKU hoặc tồn lô chưa giữ,
 * và các lô ở vị trí không dùng được hoặc đang bị khóa.
 * Cập nhật số lượng giữ của SKU, của lô và trạng thái đơn trong một transaction;
 * tồn thực tế không đổi cho tới khi đóng gói dùng tới các sản phẩm đã giữ.
 */
export const reserveOrderStock = async (orderId, userId) => {
  const session = await mongoose.startSession();
  try {
    let confirmed;
    // Giữ tổng SKU, các lô FIFO và trạng thái đơn trong một transaction.
    await session.withTransaction(async () => {
      const order = await SalesOrder.findOne({ _id: orderId, status: 'PENDING', isDeleted: { $ne: true } }).session(session);
      if (!order) throw createStockReservationError('ORDER_NOT_PENDING');
      if (!order.items?.length) throw createStockReservationError('ORDER_EMPTY');
      const items = [];
      for (const item of order.items) {
        const quantity = item.orderedQty;
        if (!Number.isSafeInteger(quantity) || quantity <= 0) throw createStockReservationError('INVALID_ORDER_QUANTITY');
        const sku = await Sku.findOneAndUpdate({
          _id: item.skuId, isActive: true, isDeleted: { $ne: true },
          $expr: { $gte: [{ $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] }, quantity] },
        }, { $inc: { reservedQty: quantity } }, { new: true, session });
        if (!sku) throw createStockReservationError('INSUFFICIENT_SKU_STOCK');
        const batches = await FinishedGoodsBatch.find({
          skuId: item.skuId, isDefectQuarantine: false, isDeleted: { $ne: true },
          currentOnHandQty: { $gt: 0 },
        }).sort({ fifoInboundTimestamp: 1, _id: 1 }).session(session);
        const locations = await WarehouseLocation.find({
          _id: { $in: batches.map((batch) => batch.locationId) },
          warehouseType: 'FINISHED_GOODS', status: { $in: ['ACTIVE', 'FULL'] },
          isFrozenForStocktake: false, isSystemUnplaced: { $ne: true },
          isDeleted: { $ne: true },
        }).select('_id').session(session);
        const usableLocations = new Set(locations.map((location) => String(location._id)));
        let remaining = quantity;
        let allocated = 0;
        const fifoPickList = [];
        // Bỏ qua vị trí không dùng được và chỉ nhận lô khi số lượng khả dụng của lô còn đủ.
        for (const batch of batches) {
          if (!remaining) break;
          if (!usableLocations.has(String(batch.locationId))) continue;
          const take = Math.min(remaining, Math.max(0, batch.currentOnHandQty - (batch.reservedPickQty || 0)));
          if (!take) continue;
          const reservedBatch = await FinishedGoodsBatch.findOneAndUpdate({
            _id: batch._id,
            $expr: { $gte: [{ $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }, take] },
          }, { $inc: { reservedPickQty: take } }, { new: true, session });
          if (!reservedBatch) throw createStockReservationError('BATCH_STOCK_CHANGED');
          fifoPickList.push({ batchId: batch._id, locationId: batch.locationId,
            allocatedQty: take, pickedConfirmed: false });
          await InventoryTransaction.create([{
            transactionCode: `FGR-${randomUUID()}`,
            warehouseType: 'FINISHED_GOODS', itemType: 'FINISHED_SKU',
            skuId: item.skuId, locationId: batch.locationId,
            transactionType: 'ORDER_RESERVE', referenceModel: 'SalesOrder', referenceId: order._id,
            quantityChange: 0, reservedChange: take,
            onHandBefore: sku.onHandQty, onHandAfter: sku.onHandQty,
            reservedBefore: sku.reservedQty - quantity + allocated,
            reservedAfter: sku.reservedQty - quantity + allocated + take,
            unitCostSnapshot: sku.unitCogs || 0, performedByUserId: userId,
          }], { session });
          remaining -= take;
          allocated += take;
        }
        if (remaining) throw createStockReservationError('INSUFFICIENT_BATCH_STOCK');
        items.push({ ...item.toObject(), fifoPickList });
      }
      const now = new Date();
      confirmed = await SalesOrder.findOneAndUpdate({ _id: order._id, status: 'PENDING', updatedAt: order.updatedAt },
        { $set: { items, status: 'CONFIRMED_RESERVED', confirmedAt: now,
          'warehouseFulfillment.stockReservedAt': now },
        $push: { statusHistory: { from: 'PENDING', to: 'CONFIRMED_RESERVED', by: userId, at: now } } },
        { new: true, session });
      if (!confirmed) throw createStockReservationError('ORDER_CHANGED');
    });
    return confirmed;
  } finally {
    await session.endSession();
  }
};
