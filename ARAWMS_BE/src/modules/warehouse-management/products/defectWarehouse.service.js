/*
 * File: defectWarehouse.service.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: UC-066 - Kho hàng lỗi thành phẩm. Liệt kê hàng lỗi chờ kho nhận (DEFECT_PENDING, gán khi kỹ thuật
 * chốt kiểm hàng hoàn) và hàng đang nằm trong kho hàng lỗi (DEFECTIVE, gán khi kho xác nhận nhập hàng lỗi),
 * và xuất hàng lỗi ra khỏi kho kèm loại lý do (DEFECTIVE -> DEFECT_OUT). Hàng lỗi không bao giờ được tính
 * vào tồn bán Sku.onHandQty.
 */
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import ProductUnit from '../../../models/ProductUnit.js';
import Sku from '../../../models/Sku.model.js';
import FinishedGoodsTicket from '../../../models/FinishedGoodsTicket.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { requestError } from '../shared/warehouseHttp.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';

const DAY = 24 * 60 * 60 * 1000;
const LISTED_STATUSES = ['DEFECT_PENDING', 'DEFECTIVE'];

/**
 * UC-066 - Liệt kê hàng lỗi kho đang giữ, kèm SKU, sản phẩm, đơn hoàn nguồn và số ngày lưu kho.
 * @returns {{summary: {pending: number, inStock: number}, units: Array}}
 */
export const listDefectUnits = async () => {
  const units = await ProductUnit.find({ inventoryStatus: { $in: LISTED_STATUSES } })
    .select('barcode skuId warehouseId inventoryStatus defectReason inspectedAt defectReceivedAt returnInspectionId returnedFromOrderId createdAt')
    .populate({ path: 'skuId', select: 'skuCode color size productId', populate: { path: 'productId', select: 'productCode productName' } })
    .populate('warehouseId', 'locationCode displayName warehouseType')
    .populate('returnInspectionId', 'inspectionCode')
    .populate('returnedFromOrderId', 'orderCode')
    .sort({ inventoryStatus: 1, defectReceivedAt: 1, inspectedAt: 1 })
    .lean();
  const now = Date.now();
  const rows = units.map((unit) => {
    // Số ngày trong kho hàng lỗi tính từ lúc nhận; hàng chờ nhận tính từ lúc kỹ thuật kiểm hàng.
    const since = unit.inventoryStatus === 'DEFECTIVE' ? (unit.defectReceivedAt || unit.inspectedAt) : unit.inspectedAt;
    return {
      barcode: unit.barcode,
      status: unit.inventoryStatus,
      skuId: String(unit.skuId?._id || unit.skuId || ''),
      skuCode: unit.skuId?.skuCode || '',
      color: unit.skuId?.color || '',
      size: unit.skuId?.size || '',
      productCode: unit.skuId?.productId?.productCode || '',
      productName: unit.skuId?.productId?.productName || '',
      defectReason: unit.defectReason || '',
      inspectionCode: unit.returnInspectionId?.inspectionCode || '',
      orderCode: unit.returnedFromOrderId?.orderCode || '',
      locationCode: unit.inventoryStatus === 'DEFECTIVE' ? (unit.warehouseId?.locationCode || '') : '',
      inspectedAt: unit.inspectedAt || null,
      receivedAt: unit.defectReceivedAt || null,
      daysHeld: since ? Math.max(0, Math.floor((now - new Date(since).getTime()) / DAY)) : null,
    };
  });
  return {
    summary: {
      pending: rows.filter((row) => row.status === 'DEFECT_PENDING').length,
      inStock: rows.filter((row) => row.status === 'DEFECTIVE').length,
    },
    units: rows,
  };
};

/**
 * UC-066 - Danh sách phiếu xuất hàng lỗi đã tạo (DEFECT_DISPOSAL_OUTBOUND), mới nhất trước.
 * Mỗi phiếu gồm mã phiếu, thời điểm xuất, người xuất, lý do, tổng số chiếc và từng dòng SKU kèm danh sách tem đã xuất.
 * @param {{limit?: number}} options số phiếu tối đa trả về (mặc định 200)
 */
export const listDefectOutboundTickets = async ({ limit = 200 } = {}) => {
  // UC-066 - Lấy phiếu xuất hàng lỗi kèm người tạo, vị trí và thông tin SKU / sản phẩm của từng dòng
  const tickets = await FinishedGoodsTicket.find({ ticketType: 'DEFECT_DISPOSAL_OUTBOUND' })
    .select('ticketCode status createdAt createdByManagerId items.skuId items.totalQty items.unitBarcodes items.defectNote items.scannedAt items.designatedFifoLocationId')
    .populate('createdByManagerId', 'fullName username')
    .populate({ path: 'items.skuId', select: 'skuCode color size productId', populate: { path: 'productId', select: 'productCode productName' } })
    .populate('items.designatedFifoLocationId', 'locationCode')
    .sort({ createdAt: -1 }).limit(limit).lean();
  // UC-066 - Chuyển mỗi phiếu thành dữ liệu hiển thị; lý do lấy theo dòng đầu vì cả phiếu dùng chung một lý do
  return tickets.map((ticket) => ({
    id: String(ticket._id),
    ticketCode: ticket.ticketCode,
    status: ticket.status,
    createdAt: ticket.createdAt || ticket.items?.[0]?.scannedAt || null,
    createdBy: ticket.createdByManagerId?.fullName || ticket.createdByManagerId?.username || '',
    reason: ticket.items?.[0]?.defectNote || '',
    quantity: (ticket.items || []).reduce((sum, item) => sum + (item.totalQty || item.unitBarcodes?.length || 0), 0),
    items: (ticket.items || []).map((item) => ({
      skuCode: item.skuId?.skuCode || '',
      productName: item.skuId?.productId?.productName || '',
      color: item.skuId?.color || '', size: item.skuId?.size || '',
      locationCode: item.designatedFifoLocationId?.locationCode || '',
      quantity: item.totalQty || item.unitBarcodes?.length || 0,
      barcodes: item.unitBarcodes || [],
    })),
  }));
};

/**
 * UC-066 - Tạo phiếu xuất hàng lỗi trong một transaction: ghi phiếu DEFECT_DISPOSAL_OUTBOUND và một
 * giao dịch tồn DEFECT_DISPOSAL cho mỗi SKU, giải phóng sức chứa của vị trí hàng lỗi và đánh dấu từng
 * sản phẩm là DEFECT_OUT kèm lý do.
 * Chỉ hàng đang nằm trong kho hàng lỗi (DEFECTIVE) mới được xuất.
 * @param {{barcodes: string[], reason: string}} input Đã được controller kiểm tra.
 * @param {object} user Quản lý kho / Chủ cửa hàng đang đăng nhập.
 */
export const takeOutDefectUnits = async ({ barcodes, reason }, user) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xuất hàng lỗi', session);
      const units = await ProductUnit.find({ barcode: { $in: barcodes } }).session(session);
      const byBarcode = new Map(units.map((unit) => [unit.barcode, unit]));
      const unknown = barcodes.filter((barcode) => !byBarcode.has(barcode));
      if (unknown.length) throw requestError(`Không tìm thấy tem: ${unknown.slice(0, 5).join(', ')}`, 'UNIT_NOT_FOUND', 404);
      const notInStock = units.filter((unit) => unit.inventoryStatus !== 'DEFECTIVE');
      if (notInStock.length) {
        const pending = notInStock.filter((unit) => unit.inventoryStatus === 'DEFECT_PENDING').map((unit) => unit.barcode);
        throw requestError(pending.length
          ? `Tem ${pending.slice(0, 5).join(', ')} chưa được nhập vào kho hàng lỗi`
          : `Tem ${notInStock.slice(0, 5).map((unit) => unit.barcode).join(', ')} không nằm trong kho hàng lỗi`,
        'UNIT_NOT_IN_DEFECT_WAREHOUSE', 409);
      }

      const skus = await Sku.find({ _id: { $in: [...new Set(units.map((unit) => String(unit.skuId)))] } }).session(session);
      const skuById = new Map(skus.map((sku) => [String(sku._id), sku]));
      const groups = new Map();
      for (const unit of units) {
        const key = String(unit.skuId);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(unit);
      }

      const now = new Date();
      const [ticket] = await FinishedGoodsTicket.create([{
        ticketCode: `XHL-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`,
        ticketType: 'DEFECT_DISPOSAL_OUTBOUND',
        status: 'COMPLETED',
        createdByManagerId: user._id,
        items: [...groups.entries()].map(([skuId, group]) => ({
          skuId, skuBarcode: skuById.get(skuId)?.skuBarcode || group[0].barcode,
          designatedFifoLocationId: group[0].warehouseId,
          expectedQty: group.length, totalQty: group.length, scannedQty: group.length,
          unitBarcodes: group.map((unit) => unit.barcode), defectNote: reason, scannedAt: now,
        })),
      }], { session });

      for (const [skuId, group] of groups) {
        const sku = skuById.get(skuId);
        // Tồn hàng lỗi không nằm trong Sku.onHandQty nên số lượng có thể bán không thay đổi.
        await InventoryTransaction.create([{
          transactionCode: `FGX-${randomUUID()}`, warehouseType: 'DEFECT_QUARANTINE', itemType: 'FINISHED_SKU',
          skuId, transactionType: 'DEFECT_DISPOSAL', referenceModel: 'FinishedGoodsTicket', referenceId: ticket._id,
          locationId: group[0].warehouseId, quantityChange: -group.length,
          onHandBefore: sku?.onHandQty || 0, onHandAfter: sku?.onHandQty || 0,
          unitCostSnapshot: 0, totalValueSnapshot: 0, performedByUserId: user._id, note: reason,
        }], { session });
      }

      const perLocation = new Map();
      for (const unit of units) perLocation.set(String(unit.warehouseId), (perLocation.get(String(unit.warehouseId)) || 0) + 1);
      for (const [locationId, count] of perLocation) {
        // Không để sức chứa bị âm nếu dữ liệu cũ được nhận mà không ghi sức chứa.
        await WarehouseLocation.updateOne({ _id: locationId },
          [{ $set: { currentOccupancy: { $max: [0, { $subtract: [{ $ifNull: ['$currentOccupancy', 0] }, count] }] } } }],
          { session });
      }

      await ProductUnit.updateMany({ _id: { $in: units.map((unit) => unit._id) }, inventoryStatus: 'DEFECTIVE' }, {
        $set: { inventoryStatus: 'DEFECT_OUT', defectOutAt: now, defectOutReason: reason, defectOutBy: user._id,
          defectOutTicketId: ticket._id },
      }, { session });

      result = { ticketCode: ticket.ticketCode, quantity: units.length,
        skus: [...groups.entries()].map(([skuId, group]) => ({ skuCode: skuById.get(skuId)?.skuCode || '', quantity: group.length })) };
    });
    return result;
  } finally {
    await session.endSession();
  }
};
