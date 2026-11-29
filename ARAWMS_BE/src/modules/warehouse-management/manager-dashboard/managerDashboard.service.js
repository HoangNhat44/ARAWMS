/*
 * File: managerDashboard.service.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Dashboard của Quản lý kho: (A) việc chờ quản lý duyệt / quyết định, (B) luồng hàng trong kỳ, (C) tồn kho,
 * (D) sức chứa theo khu trên sơ đồ kho, (E) kết quả của đội nhân viên kho trong kỳ.
 * Không trả số liệu tài chính (doanh thu, COD, giá vốn, giá trị tồn).
 */
import FinishedGoodsBulkDocument from '../../../models/FinishedGoodsBulkDocument.model.js';
import FinishedGoodsTicket from '../../../models/FinishedGoodsTicket.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import MaterialInboundPlan from '../../../models/MaterialInboundPlan.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import PutawayAllocation from '../../../models/PutawayAllocation.model.js';
import PutawayIncident from '../../../models/PutawayIncident.model.js';
import PutawayScanEvent from '../../../models/PutawayScanEvent.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import Sku from '../../../models/Sku.model.js';
import StocktakeSession from '../../../models/StocktakeSession.model.js';
import User from '../../../models/User.model.js';
import WarehouseLayout from '../../../models/WarehouseLayout.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { listDiscontinuedStock } from '../products/productConfiguration.service.js';

// UC-009 - Giờ Việt Nam = UTC+7; kỳ thống kê tính từ 00:00 giờ Việt Nam
const VN_OFFSET_MS = 7 * 3600000;
// UC-009 - Kỳ thống kê của khối B (luồng hàng) và E (đội ngũ): số ngày tính cả hôm nay
const PERIOD_DAYS = { today: 1, '7d': 7, '30d': 30 };
// UC-009, UC-044 - Trạng thái kế hoạch nhập NPL coi là đã nhận (đã kiểm xong, khớp hoặc có sai lệch)
const PLAN_RECEIVED = ['VERIFIED_MATCHED', 'DEVIATION_REPORTED', 'RESOLVED_SUPERSEDED'];
// UC-009 - Số dòng tối đa của danh sách SKU / NPL dưới ngưỡng
const LOW_STOCK_LIMIT = 8;

/** UC-009 - Thời điểm 00:00 (giờ Việt Nam) của ngày đầu kỳ: kỳ "today" là hôm nay, "7d" là 7 ngày gần nhất tính cả hôm nay. */
const periodStart = (period, now) => {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  local.setUTCDate(local.getUTCDate() - ((PERIOD_DAYS[period] || 1) - 1));
  return new Date(local.getTime() - VN_OFFSET_MS);
};
/** UC-009 - 23:59:59 giờ Việt Nam của hôm nay (cuối kỳ). */
const endOfTodayVN = (now) => {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  local.setUTCHours(23, 59, 59, 999);
  return new Date(local.getTime() - VN_OFFSET_MS);
};
/** UC-009, UC-061, UC-064 - Số chiếc còn phải xếp của một dòng phân bổ = phân bổ − đã xếp − đã báo thiếu. */
const remainingOf = (line) =>
  Math.max(0, (line.allocatedQuantity || 0) - (line.placedQuantity || 0) - (line.shortageQuantity || 0));
/** UC-009 - Đếm số bản ghi và lấy thời điểm cũ nhất (thời gian chờ lâu nhất) của một loại việc chờ duyệt. */
const queueOf = async (Model, filter, dateField = 'createdAt') => {
  const [count, oldestDoc] = await Promise.all([
    Model.countDocuments(filter),
    Model.findOne(filter).sort({ [dateField]: 1 }).select(dateField).lean(),
  ]);
  return { count, oldestAt: oldestDoc?.[dateField] || null };
};

/**
 * UC-009 - (A) UC-047, UC-055, UC-058, UC-059, UC-061, UC-062, UC-064, UC-073, UC-074, UC-101 - Việc chờ quản lý kho duyệt / quyết định:
 * lệnh nhập thành phẩm và phiếu hàng lỗi chờ xác nhận nhập kho, yêu cầu xuất NPL của kỹ thuật chờ duyệt và giao việc,
 * hàng đã nhận chưa phân bổ ô kệ, báo cáo kiểm kê chờ duyệt / chờ điều chỉnh tồn, sự cố xếp kệ chờ xem.
 * Mỗi loại trả số lượng, thời điểm chờ lâu nhất và màn hình xử lý.
 */
async function approvalQueues() {
  const notDeleted = { isDeleted: { $ne: true } };
  const [finishedInbound, defectInbound, outboundRequests, stocktakeReview, stocktakeAdjust, incidents, unallocated] =
    await Promise.all([
      queueOf(FinishedGoodsTicket, { ...notDeleted, status: 'READY_TO_CONFIRM',
        ticketType: { $in: ['INBOUND_FROM_SEWING', 'INBOUND_FROM_RETURN'] } }),
      queueOf(FinishedGoodsTicket, { ...notDeleted, status: 'READY_TO_CONFIRM', ticketType: 'DEFECT_QUARANTINE_INBOUND' }),
      queueOf(MaterialTicket, { ...notDeleted, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'WAITING_SCAN' }),
      queueOf(StocktakeSession, { ...notDeleted, status: 'VARIANCE_REVIEW' }, 'updatedAt'),
      queueOf(StocktakeSession, { ...notDeleted, status: 'APPROVED_PENDING_ADJUSTMENT' }, 'updatedAt'),
      queueOf(PutawayIncident, { status: 'OPEN' }),
      unallocatedReceipts(),
    ]);
  // Mỗi ô: UC-055, UC-062 lệnh nhập thành phẩm; UC-101, UC-062 phiếu hàng lỗi từ kiểm hàng hoàn; UC-047, UC-059, UC-058
  // yêu cầu xuất NPL của kỹ thuật; UC-061 hàng chưa phân bổ ô; UC-073 báo cáo kiểm kê chờ duyệt; UC-074 chờ điều chỉnh tồn;
  // UC-064 sự cố nhân viên báo khi xếp kệ.
  return [
    { key: 'FINISHED_INBOUND', label: 'Lệnh nhập thành phẩm chờ xác nhận', unit: 'lệnh', ...finishedInbound, url: '/warehouse/technical-inbound' },
    { key: 'DEFECT_INBOUND', label: 'Phiếu hàng lỗi chờ nhập kho', unit: 'phiếu', ...defectInbound, url: '/warehouse/technical-inbound' },
    { key: 'OUTBOUND_REQUEST', label: 'Yêu cầu xuất NPL chờ duyệt', unit: 'yêu cầu', ...outboundRequests, url: '/warehouse/raw-materials/outbound' },
    { key: 'UNALLOCATED', label: 'Hàng đã nhận chưa phân bổ ô kệ', unit: 'chiếc', count: unallocated.units,
      note: `${unallocated.receipts} phiếu nhận`, oldestAt: null, url: '/warehouse/inbound-progress' },
    { key: 'STOCKTAKE_REVIEW', label: 'Báo cáo kiểm kê chờ duyệt', unit: 'báo cáo', ...stocktakeReview, url: '/warehouse/stocktake' },
    { key: 'STOCKTAKE_ADJUST', label: 'Báo cáo đã duyệt chờ điều chỉnh tồn', unit: 'báo cáo', ...stocktakeAdjust, url: '/warehouse/stocktake' },
    { key: 'INCIDENT', label: 'Sự cố xếp kệ chờ xem', unit: 'sự cố', ...incidents, url: '/warehouse/inbound-progress' },
  ];
}

/**
 * UC-009, UC-061 - Hàng thành phẩm đã nhận về khu chờ xếp nhưng chưa phân bổ ô kệ: với mỗi phiếu nhận, lấy số chiếc còn ở
 * khu chờ trừ số chiếc đã có kế hoạch xếp kệ còn dở. Cách tính giống API "phiếu chờ phân bổ" của trang Tiến độ nhập kho.
 */
async function unallocatedReceipts() {
  const receipts = await FinishedGoodsBulkDocument.find({ direction: 'IN', isDeleted: { $ne: true } }).select('_id').lean();
  if (!receipts.length) return { units: 0, receipts: 0 };
  const staging = await WarehouseLocation.find({ warehouseType: 'FINISHED_GOODS', layoutBin: { $ne: true },
    isDeleted: { $ne: true } }).select('_id').lean();
  const receiptIds = receipts.map((item) => item._id);
  const [allocations, sources] = await Promise.all([
    PutawayAllocation.find({ sourceReceiptId: { $in: receiptIds }, status: 'CONFIRMED' }).select('sourceReceiptId lines').lean(),
    ProductUnit.aggregate([{ $match: { receivingDocumentId: { $in: receiptIds },
      warehouseId: { $in: staging.map((item) => item._id) }, inventoryStatus: 'AVAILABLE' } },
    { $group: { _id: '$receivingDocumentId', quantity: { $sum: 1 } } }]),
  ]);
  const assigned = new Map();
  for (const allocation of allocations) for (const line of allocation.lines) {
    const key = String(allocation.sourceReceiptId);
    assigned.set(key, (assigned.get(key) || 0) + remainingOf(line));
  }
  let units = 0; let count = 0;
  for (const source of sources) {
    const left = Math.max(0, source.quantity - (assigned.get(String(source._id)) || 0));
    if (left > 0) { units += left; count += 1; }
  }
  return { units, receipts: count };
}

/**
 * UC-009 - (B) UC-044, UC-061, UC-062, UC-064, UC-091, UC-092, UC-095 - Luồng hàng trong kỳ:
 * kế hoạch nhập NPL đến hạn trong kỳ đã nhận / tổng; số chiếc thành phẩm và hàng lỗi đã nhận kho trong kỳ;
 * tiến độ xếp kệ của các kế hoạch đang mở và số chiếc đã xếp trong kỳ; đơn chờ đóng, chờ bàn giao, đã bàn giao trong kỳ.
 */
async function goodsFlow(start, now) {
  const end = endOfTodayVN(now);
  const [plans, receivedGroups, openAllocations, placedInPeriod, waitingPack, waitingHandover, handedOver] = await Promise.all([
    MaterialInboundPlan.find({ scheduledDeliveryDate: { $gte: start, $lte: end }, status: { $ne: 'CANCELLED' } })
      .select('status').lean(),
    InventoryTransaction.aggregate([
      { $match: { createdAt: { $gte: start }, quantityChange: { $gt: 0 }, itemType: 'FINISHED_SKU',
        transactionType: { $in: ['MANUAL_INBOUND', 'DEFECT_QUARANTINE'] } } },
      { $group: { _id: '$transactionType', quantity: { $sum: '$quantityChange' } } },
    ]),
    PutawayAllocation.find({ status: 'CONFIRMED' }).select('lines').lean(),
    PutawayScanEvent.countDocuments({ createdAt: { $gte: start } }),
    SalesOrder.countDocuments({ status: { $in: ['CONFIRMED_RESERVED', 'PICKING'] }, isDeleted: { $ne: true } }),
    SalesOrder.countDocuments({ status: 'PACKED', isDeleted: { $ne: true } }),
    SalesOrder.countDocuments({ 'warehouseFulfillment.handedOverAt': { $gte: start }, isDeleted: { $ne: true } }),
  ]);
  // UC-062 - Số chiếc thành phẩm (MANUAL_INBOUND) và hàng lỗi (DEFECT_QUARANTINE) đã nhận kho trong kỳ
  const received = Object.fromEntries(receivedGroups.map((group) => [group._id, group.quantity]));
  // UC-061, UC-064 - Tiến độ xếp kệ của các kế hoạch phân bổ đang mở: đã phân bổ và còn phải xếp
  let allocated = 0; let remaining = 0;
  for (const allocation of openAllocations) for (const line of allocation.lines) {
    allocated += line.allocatedQuantity || 0;
    remaining += remainingOf(line);
  }
  return {
    materialPlans: { total: plans.length, received: plans.filter((plan) => PLAN_RECEIVED.includes(plan.status)).length },
    finishedReceived: received.MANUAL_INBOUND || 0,
    defectReceived: received.DEFECT_QUARANTINE || 0,
    putaway: { allocated, remaining, placedPercent: allocated ? Math.round(((allocated - remaining) / allocated) * 100) : 100,
      placedInPeriod },
    orders: { waitingPack, waitingHandover, handedOver },
  };
}

/**
 * UC-009 - (C) UC-015, UC-033, UC-034, UC-043, UC-066 - Tồn kho (số liệu hiện tại):
 * SKU đang bán và nguyên phụ liệu có tồn khả dụng dưới ngưỡng an toàn (kèm danh sách thiếu nhiều nhất),
 * số chiếc thành phẩm đang trong kho hàng lỗi và số SKU đã ngừng bán nhưng còn tồn.
 */
async function stockHealth() {
  // UC-009, UC-033, UC-043 - Tồn khả dụng SKU = tồn − đang giữ cho đơn; NPL = tồn − đang giữ − đang chờ xếp kệ
  const skuAvailable = { $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] };
  const materialAvailable = { $subtract: [{ $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] },
    { $ifNull: ['$pendingPutawayQty', 0] }] };
  // UC-009, UC-015 - Điều kiện lọc mặt hàng có tồn khả dụng nhỏ hơn ngưỡng an toàn (safetyStockThreshold)
  const lowFilter = (available) => ({ $expr: { $lt: [available, { $ifNull: ['$safetyStockThreshold', 0] }] } });
  const [lowSkus, lowMaterials, defectiveUnits, discontinued] = await Promise.all([
    Sku.aggregate([
      { $match: { isActive: true, isDeleted: { $ne: true }, discontinuedAt: null, ...lowFilter(skuAvailable) } },
      { $project: { skuCode: 1, available: skuAvailable, threshold: '$safetyStockThreshold',
        shortage: { $subtract: ['$safetyStockThreshold', skuAvailable] } } },
      { $sort: { shortage: -1 } },
    ]),
    RawMaterial.aggregate([
      { $match: { isActive: true, isDeleted: { $ne: true }, ...lowFilter(materialAvailable) } },
      { $project: { materialCode: 1, materialName: 1, unit: 1, available: materialAvailable, threshold: '$safetyStockThreshold',
        shortage: { $subtract: ['$safetyStockThreshold', materialAvailable] } } },
      { $sort: { shortage: -1 } },
    ]),
    ProductUnit.countDocuments({ inventoryStatus: 'DEFECTIVE' }),
    listDiscontinuedStock().catch(() => []),
  ]);
  return {
    lowSkus: { count: lowSkus.length, items: lowSkus.slice(0, LOW_STOCK_LIMIT).map(({ _id, ...item }) => item) },
    lowMaterials: { count: lowMaterials.length, items: lowMaterials.slice(0, LOW_STOCK_LIMIT).map(({ _id, ...item }) => item) },
    defectiveUnits,
    discontinuedWithStock: (discontinued?.items || []).length,
  };
}

/**
 * UC-009 - (D) UC-022 - Sức chứa theo từng khu trên sơ đồ kho đang áp dụng.
 * Khu thành phẩm: % = (đang có + đã giữ chỗ) / tổng sức chứa (tính theo chiếc).
 * Khu nguyên phụ liệu / hàng lỗi: đơn vị sức chứa mỗi ô khác nhau nên % = số ô có hàng / tổng số ô.
 */
async function zoneCapacity() {
  const [layout, bins] = await Promise.all([
    WarehouseLayout.findOne({ warehouseType: 'FINISHED_GOODS' }).select('active.zones').lean(),
    WarehouseLocation.find({ layoutBin: true, isDeleted: { $ne: true } })
      .select('zoneCode warehouseType maxCapacity currentOccupancy plannedReservedQty').lean(),
  ]);
  return (layout?.active?.zones || []).map((zone) => {
    const zoneBins = bins.filter((bin) => bin.zoneCode === zone.code);
    const warehouseType = zone.warehouseType || zoneBins[0]?.warehouseType || (zone.code === 'A' ? 'RAW_MATERIAL' : 'FINISHED_GOODS');
    const byPiece = warehouseType === 'FINISHED_GOODS';
    const capacity = zoneBins.reduce((sum, bin) => sum + (bin.maxCapacity || 0), 0);
    const used = zoneBins.reduce((sum, bin) => sum + (bin.currentOccupancy || 0) + (bin.plannedReservedQty || 0), 0);
    const occupiedBins = zoneBins.filter((bin) => (bin.currentOccupancy || 0) > 0).length;
    const percent = byPiece
      ? (capacity ? Math.round((used / capacity) * 100) : 0)
      : (zoneBins.length ? Math.round((occupiedBins / zoneBins.length) * 100) : 0);
    return { code: zone.code, name: zone.name, warehouseType, status: zone.status, bins: zoneBins.length,
      occupiedBins, capacity: byPiece ? capacity : null, used: byPiece ? used : null, percent, basis: byPiece ? 'PIECE' : 'BIN' };
  });
}

/**
 * UC-009 - (E) UC-060, UC-064, UC-092, UC-095 - Kết quả của từng nhân viên kho đang hoạt động trong kỳ:
 * số chiếc thành phẩm đã xếp kệ, số lần xếp NPL, số đơn đã đóng, số đơn đã bàn giao và số lệnh xuất NPL đang giữ.
 * Danh sách sắp theo tên, không xếp hạng.
 */
async function teamToday(start) {
  const staff = await User.find({ roleCode: 'WAREHOUSE_STAFF', status: 'ACTIVE', isDeleted: { $ne: true } })
    .select('fullName employeeCode').sort({ fullName: 1 }).lean();
  const ids = staff.map((person) => person._id);
  const [putaway, materialPutaway, packed, handed, outbound] = await Promise.all([
    PutawayScanEvent.aggregate([{ $match: { actorId: { $in: ids }, createdAt: { $gte: start } } },
      { $group: { _id: '$actorId', n: { $sum: 1 } } }]),
    MaterialTicket.aggregate([{ $match: { 'putawayEvents.byUserId': { $in: ids }, 'putawayEvents.at': { $gte: start } } },
      { $unwind: '$putawayEvents' },
      { $match: { 'putawayEvents.byUserId': { $in: ids }, 'putawayEvents.at': { $gte: start } } },
      { $group: { _id: '$putawayEvents.byUserId', n: { $sum: 1 } } }]),
    SalesOrder.aggregate([{ $match: { 'warehouseFulfillment.packedByStaffId': { $in: ids }, 'warehouseFulfillment.packedAt': { $gte: start } } },
      { $group: { _id: '$warehouseFulfillment.packedByStaffId', n: { $sum: 1 } } }]),
    SalesOrder.aggregate([{ $match: { 'warehouseFulfillment.handedOverByStaffId': { $in: ids }, 'warehouseFulfillment.handedOverAt': { $gte: start } } },
      { $group: { _id: '$warehouseFulfillment.handedOverByStaffId', n: { $sum: 1 } } }]),
    MaterialTicket.aggregate([{ $match: { assignedStaffId: { $in: ids }, isDeleted: { $ne: true },
      ticketType: { $in: ['OUTBOUND_FOR_CUTTING', 'OUTBOUND_WAREHOUSE'] }, status: { $in: ['WAITING_PICKING', 'PICKING', 'WAITING_DISCREPANCY'] } } },
    { $group: { _id: '$assignedStaffId', n: { $sum: 1 } } }]),
  ]);
  // UC-009 - Đổi kết quả gom nhóm theo nhân viên thành bảng tra id nhân viên → số lượng
  const map = (rows) => new Map(rows.map((row) => [String(row._id), row.n]));
  const [p, m, k, h, o] = [map(putaway), map(materialPutaway), map(packed), map(handed), map(outbound)];
  return staff.map((person) => {
    const key = String(person._id);
    return { id: key, name: person.fullName, employeeCode: person.employeeCode,
      putawayUnits: p.get(key) || 0, materialPutaways: m.get(key) || 0, packedOrders: k.get(key) || 0,
      handedOverOrders: h.get(key) || 0, openOutbound: o.get(key) || 0 };
  });
}

/**
 * UC-009 - Dữ liệu dashboard của quản lý kho.
 * Các khối A (việc chờ duyệt), C (tồn kho), D (sức chứa) luôn là số liệu hiện tại;
 * khối B (luồng hàng) và E (đội ngũ) tính theo kỳ chọn: hôm nay, 7 ngày hoặc 30 ngày gần nhất.
 * @param {string} period 'today' | '7d' | '30d' (giá trị khác được hiểu là 'today').
 */
export async function getManagerDashboard(period = 'today', now = new Date()) {
  const selected = PERIOD_DAYS[period] ? period : 'today';
  const start = periodStart(selected, now);
  const [approvals, flow, health, zones, team] = await Promise.all([
    approvalQueues(), goodsFlow(start, now), stockHealth(), zoneCapacity(), teamToday(start),
  ]);
  return { period: selected, periodStart: start, approvals, flow, health, zones, team, generatedAt: now };
}
