/*
 * File: aiAssistant.tools.js
 * Description: 5 read-only Gemini Function Calling tools for the ARAWMS Owner Executive AI Assistant.
 *              Reuses existing valuation and best-seller services to keep numbers 100% consistent with Owner dashboards.
 */
import RawMaterial from '../../models/RawMaterial.model.js';
import FabricRoll from '../../models/FabricRoll.model.js';
import Sku from '../../models/Sku.model.js';
import Product from '../../models/Product.model.js';
import InventoryTransaction from '../../models/InventoryTransaction.model.js';
import MaterialTicket from '../../models/MaterialTicket.model.js';
import FinishedGoodsBulkDocument from '../../models/FinishedGoodsBulkDocument.model.js';
import FinishedGoodsBatch from '../../models/FinishedGoodsBatch.model.js';
import SalesOrder from '../../models/SalesOrder.model.js';
import ReturnRequest from '../../models/ReturnRequest.model.js';
import ReturnInspection from '../../models/ReturnInspection.model.js';
import CashFlowVoucher from '../../models/CashFlowVoucher.model.js';
import Supplier from '../../models/Supplier.model.js';
import SupplierContract from '../../models/SupplierContract.model.js';
import { valuationReport } from '../raw-material-inventory/inventory-valuation/inventoryValuation.service.js';
import { bestSellersReport } from '../managerial-financial-analytics/operations-report/bestSellers.service.js';
import { getSupplierDebtOverview, getCarrierDebtOverview } from '../financial-intelligence/debt-management/debtManagement.service.js';

const NOT_DELETED = { isDeleted: { $ne: true } };

// Official confirmed movement types (explicitly excludes INBOUND_PUTAWAY internal moves, ORDER_RESERVE, ORDER_CANCEL_RELEASE)
const OFFICIAL_INBOUND_TYPES = [
  'INBOUND_RECEIPT',
  'MANUAL_INBOUND',
  'RETURN_RESTOCK',
  'REMNANT_RETURN_PUTAWAY',
];
const OFFICIAL_OUTBOUND_TYPES = [
  'OUTBOUND_ISSUE_CUTTING',
  'ORDER_PACK_DEDUCT',
  'POS_DIRECT_SALE',
  'MANUAL_OUTBOUND',
  'DEFECT_DISPOSAL',
  'SUPPLIER_RETURN_OUTBOUND',
];

const BOOM_OR_RETURN_STATUSES = ['RETURNED', 'RETURN_COMPLETED', 'PARTIALLY_RETURNED', 'RETURN_FAILED'];

const parseDateParam = (value, fallback, isEnd = false) => {
  if (!value) return fallback;
  const str = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(str)) {
    throw new Error(`Ngày không hợp lệ (${str}). Cần định dạng YYYY-MM-DD.`);
  }
  const parsed = new Date(str.length === 10 ? `${str}T${isEnd ? '23:59:59.999' : '00:00:00.000'}+07:00` : str);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Không thể đọc ngày (${str}).`);
  }
  return parsed;
};

const toVietnamIsoDate = (date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

export const validateDateRange = (fromDate, toDate, defaultDays = 30) => {
  const now = new Date();
  const defaultEnd = new Date(now);
  const defaultStart = new Date(now.getTime() - (defaultDays - 1) * 24 * 60 * 60 * 1000);
  defaultStart.setHours(0, 0, 0, 0);

  const start = parseDateParam(fromDate, defaultStart, false);
  const end = parseDateParam(toDate, defaultEnd, true);
  if (start > end) {
    throw new Error('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
  }
  const spanDays = Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
  if (spanDays > 366) {
    throw new Error('Khoảng ngày tra cứu tối đa 366 ngày.');
  }
  return {
    start,
    end,
    fromIso: toVietnamIsoDate(start),
    toIso: toVietnamIsoDate(end),
  };
};

export const validateLimit = (limit, fallback = 8, max = 15) => {
  if (limit === undefined || limit === null || limit === '') return fallback;
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new Error(`Giới hạn số dòng phải là số nguyên từ 1 đến ${max}.`);
  }
  return n;
};

const normalizeChannelLabel = (order) => {
  const sc = String(order.salesChannel || '').toUpperCase();
  const ch = String(order.channel || '').toUpperCase();
  const st = String(order.sourceDetails?.sourceType || '').toUpperCase();
  if (sc === 'SHOPEE' || ch === 'SHOPEE' || st === 'SHOPEE_STORE') return 'SHOPEE';
  if (sc === 'TIKTOK' || ch === 'TIKTOK' || st === 'TIKTOK_SHOP') return 'TIKTOK';
  if (sc === 'FACEBOOK' || ch === 'FACEBOOK' || ch === 'FACEBOOK_MESSENGER' || st === 'FANPAGE') return 'FACEBOOK_CHAT';
  if (sc === 'DIRECT' || sc === 'RETAIL' || ch === 'POS_OFFLINE' || st === 'POS') return 'DIRECT';
  if (sc === 'WHOLESALE') return 'WHOLESALE';
  return 'OTHER';
};

/**
 * Tool 1: read_inventory_summary(scope, includeLowStock)
 */
export async function read_inventory_summary(args = {}) {
  const scope = ['ALL', 'RAW_MATERIAL', 'FINISHED_GOODS'].includes(String(args.scope || 'ALL').toUpperCase())
    ? String(args.scope || 'ALL').toUpperCase()
    : 'ALL';
  const includeLowStock = args.includeLowStock !== false;
  const asOf = new Date().toISOString();
  const result = { scope, asOf };

  if (scope === 'ALL' || scope === 'RAW_MATERIAL') {
    const [matVal, rollAgg, auxAgg, lowMaterials] = await Promise.all([
      valuationReport({ type: 'materials', page: '1', limit: '1' }),
      FabricRoll.aggregate([
        { $match: { ...NOT_DELETED, status: { $in: ['IN_STOCK', 'REMNANT_RETURNED'] } } },
        {
          $group: {
            _id: null,
            rollCount: { $sum: 1 },
            totalMeters: { $sum: { $ifNull: ['$currentLengthMeters', 0] } },
          },
        },
      ]),
      RawMaterial.aggregate([
        { $match: { ...NOT_DELETED, materialType: 'AUXILIARY', onHandQty: { $gt: 0 } } },
        {
          $group: {
            _id: '$unit',
            skuCount: { $sum: 1 },
            totalQty: { $sum: { $ifNull: ['$onHandQty', 0] } },
          },
        },
      ]),
      includeLowStock
        ? RawMaterial.find({
            ...NOT_DELETED,
            isActive: true,
            $expr: {
              $lte: [
                { $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] },
                { $ifNull: ['$safetyStockThreshold', 0] },
              ],
            },
          })
            .select('materialCode materialName unit onHandQty reservedQty safetyStockThreshold')
            .sort({ onHandQty: 1 })
            .limit(8)
            .lean()
        : Promise.resolve([]),
    ]);

    const rolls = rollAgg[0] || { rollCount: 0, totalMeters: 0 };
    result.rawMaterials = {
      totalItems: matVal.total,
      estimatedValueVnd: Math.round(matVal.totals?.totalValue || 0),
      fabricRollsInStock: rolls.rollCount,
      fabricMetersInStock: Number((rolls.totalMeters || 0).toFixed(2)),
      auxiliaryByUnit: auxAgg.map((a) => ({ unit: a._id || 'Cái', itemCount: a.skuCount, totalQty: a.totalQty })),
      ...(includeLowStock
        ? {
            lowStockItems: lowMaterials.map((m) => ({
              code: m.materialCode,
              name: m.materialName,
              unit: m.unit,
              availableQty: Math.max(0, Number(m.onHandQty || 0) - Number(m.reservedQty || 0)),
              threshold: Number(m.safetyStockThreshold || 0),
            })),
          }
        : {}),
    };
  }

  if (scope === 'ALL' || scope === 'FINISHED_GOODS') {
    const [skuVal, skuTotalsAgg, lowSkus] = await Promise.all([
      valuationReport({ type: 'skus', page: '1', limit: '1' }),
      Sku.aggregate([
        { $match: NOT_DELETED },
        {
          $group: {
            _id: null,
            onHandQty: { $sum: { $ifNull: ['$onHandQty', 0] } },
            reservedQty: { $sum: { $ifNull: ['$reservedQty', 0] } },
            zeroStockCount: {
              $sum: {
                $cond: [
                  { $lte: [{ $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] }, 0] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      includeLowStock
        ? Sku.find({
            ...NOT_DELETED,
            isActive: true,
            $expr: {
              $lte: [
                { $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] },
                { $ifNull: ['$safetyStockThreshold', 5] },
              ],
            },
          })
            .select('skuCode styleName color size onHandQty reservedQty safetyStockThreshold')
            .sort({ onHandQty: 1 })
            .limit(8)
            .lean()
        : Promise.resolve([]),
    ]);

    const agg = skuTotalsAgg[0] || { onHandQty: 0, reservedQty: 0, zeroStockCount: 0 };
    result.finishedGoods = {
      totalSkus: skuVal.total,
      onHandQty: agg.onHandQty,
      reservedQty: agg.reservedQty,
      availableQty: Math.max(0, agg.onHandQty - agg.reservedQty),
      zeroStockSkuCount: agg.zeroStockCount,
      saleableValueVnd: Math.round(skuVal.totals?.onHandValue || 0),
      quarantineValueVnd: Math.round(skuVal.totals?.quarantineValue || 0),
      totalEstimatedValueVnd: Math.round(skuVal.totals?.totalValue || 0),
      ...(includeLowStock
        ? {
            lowStockSkus: lowSkus.map((s) => ({
              code: s.skuCode,
              name: `${s.styleName || s.skuCode} (${s.color || ''}/${s.size || ''})`,
              availableQty: Math.max(0, Number(s.onHandQty || 0) - Number(s.reservedQty || 0)),
              threshold: Number(s.safetyStockThreshold ?? 5),
            })),
          }
        : {}),
    };
  }

  return result;
}

/**
 * Tool 2: read_stock_movements(fromDate, toDate, warehouseType)
 */
export async function read_stock_movements(args = {}) {
  const { start, end, fromIso, toIso } = validateDateRange(args.fromDate, args.toDate, 30);
  const warehouseType = ['ALL', 'RAW_MATERIAL', 'FINISHED_GOODS', 'DEFECT_QUARANTINE'].includes(
    String(args.warehouseType || 'ALL').toUpperCase()
  )
    ? String(args.warehouseType || 'ALL').toUpperCase()
    : 'ALL';

  const txMatch = {
    ...NOT_DELETED,
    createdAt: { $gte: start, $lte: end },
    transactionType: { $in: [...OFFICIAL_INBOUND_TYPES, ...OFFICIAL_OUTBOUND_TYPES] },
    ...(warehouseType !== 'ALL' ? { warehouseType } : {}),
  };

  const [txAgg, rawByUnitAgg, fgInboundItemsAgg, rawInboundItemsAgg, completedMatTickets, confirmedBulkDocs, fgBatchCount] = await Promise.all([
    InventoryTransaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: {
            warehouseType: '$warehouseType',
            direction: {
              $cond: [{ $in: ['$transactionType', OFFICIAL_INBOUND_TYPES] }, 'INBOUND', 'OUTBOUND'],
            },
          },
          txCount: { $sum: 1 },
          totalQty: { $sum: { $abs: '$quantityChange' } },
          totalValueVnd: { $sum: { $ifNull: ['$totalValueSnapshot', 0] } },
        },
      },
    ]),
    warehouseType === 'ALL' || warehouseType === 'RAW_MATERIAL'
      ? InventoryTransaction.aggregate([
          { $match: { ...txMatch, warehouseType: 'RAW_MATERIAL' } },
          {
            $lookup: {
              from: 'raw_materials',
              localField: 'rawMaterialId',
              foreignField: '_id',
              as: 'mat',
            },
          },
          { $unwind: { path: '$mat', preserveNullAndEmptyArrays: true } },
          {
            $group: {
              _id: {
                unit: { $ifNull: ['$mat.unit', 'UNIT'] },
                direction: {
                  $cond: [{ $in: ['$transactionType', OFFICIAL_INBOUND_TYPES] }, 'INBOUND', 'OUTBOUND'],
                },
              },
              txCount: { $sum: 1 },
              totalQty: { $sum: { $abs: '$quantityChange' } },
            },
          },
        ])
      : Promise.resolve([]),
    warehouseType === 'ALL' || warehouseType === 'FINISHED_GOODS'
      ? InventoryTransaction.aggregate([
          {
            $match: {
              ...NOT_DELETED,
              createdAt: { $gte: start, $lte: end },
              warehouseType: 'FINISHED_GOODS',
              transactionType: { $in: OFFICIAL_INBOUND_TYPES },
            },
          },
          {
            $group: {
              _id: '$skuId',
              qty: { $sum: { $abs: '$quantityChange' } },
              txCount: { $sum: 1 },
            },
          },
          { $sort: { qty: -1 } },
          { $limit: 15 },
          {
            $lookup: {
              from: 'skus',
              localField: '_id',
              foreignField: '_id',
              as: 'sku',
            },
          },
          { $unwind: { path: '$sku', preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: 'products',
              localField: 'sku.productId',
              foreignField: '_id',
              as: 'product',
            },
          },
          { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 0,
              productName: { $ifNull: ['$product.productName', { $ifNull: ['$sku.styleName', 'Sản phẩm chưa phân loại'] }] },
              color: { $ifNull: ['$sku.color', ''] },
              size: { $ifNull: ['$sku.size', ''] },
              qty: 1,
              txCount: 1,
            },
          },
        ])
      : Promise.resolve([]),
    warehouseType === 'ALL' || warehouseType === 'RAW_MATERIAL'
      ? InventoryTransaction.aggregate([
          {
            $match: {
              ...NOT_DELETED,
              createdAt: { $gte: start, $lte: end },
              warehouseType: 'RAW_MATERIAL',
              transactionType: { $in: OFFICIAL_INBOUND_TYPES },
            },
          },
          {
            $group: {
              _id: '$rawMaterialId',
              qty: { $sum: { $abs: '$quantityChange' } },
              txCount: { $sum: 1 },
            },
          },
          { $sort: { qty: -1 } },
          { $limit: 15 },
          {
            $lookup: {
              from: 'raw_materials',
              localField: '_id',
              foreignField: '_id',
              as: 'mat',
            },
          },
          { $unwind: { path: '$mat', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 0,
              materialName: { $ifNull: ['$mat.materialName', 'Nguyên phụ liệu'] },
              color: { $ifNull: ['$mat.color', ''] },
              unit: { $ifNull: ['$mat.unit', 'UNIT'] },
              qty: 1,
              txCount: 1,
            },
          },
        ])
      : Promise.resolve([]),
    MaterialTicket.countDocuments({
      ...NOT_DELETED,
      status: 'COMPLETED',
      updatedAt: { $gte: start, $lte: end },
    }),
    FinishedGoodsBulkDocument.countDocuments({
      ...NOT_DELETED,
      status: 'CONFIRMED',
      updatedAt: { $gte: start, $lte: end },
    }),
    FinishedGoodsBatch.countDocuments({
      ...NOT_DELETED,
      createdAt: { $gte: start, $lte: end },
    }),
  ]);

  const byWarehouse = {};
  for (const row of txAgg) {
    const wh = row._id.warehouseType;
    const dir = row._id.direction;
    if (!byWarehouse[wh]) {
      byWarehouse[wh] = {
        ...(wh === 'FINISHED_GOODS' ? { unit: 'PIECE' } : {}),
        inboundQty: 0,
        inboundTxCount: 0,
        outboundQty: 0,
        outboundTxCount: 0,
      };
    }
    if (dir === 'INBOUND') {
      byWarehouse[wh].inboundQty = Number(row.totalQty.toFixed(2));
      byWarehouse[wh].inboundTxCount = row.txCount;
    } else {
      byWarehouse[wh].outboundQty = Number(row.totalQty.toFixed(2));
      byWarehouse[wh].outboundTxCount = row.txCount;
    }
  }

  const rawMaterialByUnit = {};
  for (const row of rawByUnitAgg) {
    const u = row._id.unit;
    const dir = row._id.direction;
    if (!rawMaterialByUnit[u]) {
      rawMaterialByUnit[u] = { inboundQty: 0, inboundTxCount: 0, outboundQty: 0, outboundTxCount: 0 };
    }
    if (dir === 'INBOUND') {
      rawMaterialByUnit[u].inboundQty = Number(row.totalQty.toFixed(2));
      rawMaterialByUnit[u].inboundTxCount = row.txCount;
    } else {
      rawMaterialByUnit[u].outboundQty = Number(row.totalQty.toFixed(2));
      rawMaterialByUnit[u].outboundTxCount = row.txCount;
    }
  }

  // Group finished-goods inbound items by product name for clean executive summary
  const fgByProductMap = new Map();
  for (const item of fgInboundItemsAgg) {
    const key = item.productName;
    const entry = fgByProductMap.get(key) || { productName: key, totalQty: 0, variants: [] };
    entry.totalQty += Number(item.qty || 0);
    entry.variants.push({
      variant: [item.color, item.size].filter(Boolean).join(' / '),
      qty: Number(item.qty || 0),
    });
    fgByProductMap.set(key, entry);
  }
  const finishedGoodsInboundByProduct = [...fgByProductMap.values()].sort((a, b) => b.totalQty - a.totalQty);

  return {
    period: { fromDate: fromIso, toDate: toIso },
    warehouseType,
    excludedNote: 'Chỉ tính giao dịch đã xác nhận; đã loại trừ phiếu nháp, chờ QC, đã hủy và chuyển kệ nội bộ. Số lượng nguyên phụ liệu được tách riêng theo từng đơn vị tính (mét, cái/cuộn, kg).',
    byWarehouse,
    rawMaterialByUnit,
    finishedGoodsInboundByProduct,
    rawMaterialInboundItems: rawInboundItemsAgg.map((m) => ({
      materialName: m.materialName,
      color: m.color,
      unit: m.unit,
      qty: Number(Number(m.qty || 0).toFixed(2)),
      txCount: m.txCount,
    })),
    confirmedDocuments: {
      completedMaterialTickets: completedMatTickets,
      confirmedFinishedGoodsBulkDocs: confirmedBulkDocs,
      finishedGoodsBatchesCreated: fgBatchCount,
    },
    asOf: new Date().toISOString(),
  };
}

/**
 * Tool 3: read_order_and_channel_stats(fromDate, toDate)
 */
export async function read_order_and_channel_stats(args = {}) {
  const { start, end, fromIso, toIso } = validateDateRange(args.fromDate, args.toDate, 30);

  const [orders, returnReqCount, returnInspAgg] = await Promise.all([
    SalesOrder.find({
      ...NOT_DELETED,
      createdAt: { $gte: start, $lte: end },
    })
      .select('salesChannel channel sourceDetails.sourceType status financialSummary.totalOrderAmount financialSummary.itemsSubtotal')
      .lean(),
    ReturnRequest.countDocuments({
      ...NOT_DELETED,
      createdAt: { $gte: start, $lte: end },
    }),
    ReturnInspection.aggregate([
      { $match: { ...NOT_DELETED, createdAt: { $gte: start, $lte: end } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const channelMap = new Map();
  let totalOrders = 0;
  let totalRevenueVnd = 0;
  let totalCancelled = 0;
  let totalBoomOrReturn = 0;
  let totalDelivered = 0;

  for (const o of orders) {
    totalOrders++;
    const ch = normalizeChannelLabel(o);
    const entry = channelMap.get(ch) || {
      channel: ch,
      orders: 0,
      delivered: 0,
      cancelled: 0,
      boomOrReturned: 0,
      revenueVnd: 0,
    };
    entry.orders++;
    const amount = Number(o.financialSummary?.totalOrderAmount ?? o.financialSummary?.itemsSubtotal ?? 0);
    if (o.status === 'CANCELLED') {
      entry.cancelled++;
      totalCancelled++;
    } else {
      entry.revenueVnd += amount;
      totalRevenueVnd += amount;
    }
    if (o.status === 'DELIVERED' || o.status === 'COMPLETED') {
      entry.delivered++;
      totalDelivered++;
    }
    if (BOOM_OR_RETURN_STATUSES.includes(o.status)) {
      entry.boomOrReturned++;
      totalBoomOrReturn++;
    }
    channelMap.set(ch, entry);
  }

  const channels = [...channelMap.values()]
    .map((c) => ({
      ...c,
      revenueVnd: Math.round(c.revenueVnd),
      boomRatePct: c.orders > 0 ? Number(((c.boomOrReturned / c.orders) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.orders - a.orders);

  return {
    period: { fromDate: fromIso, toDate: toIso },
    totals: {
      totalOrders,
      deliveredOrders: totalDelivered,
      cancelledOrders: totalCancelled,
      boomOrReturnedOrders: totalBoomOrReturn,
      boomRatePct: totalOrders > 0 ? Number(((totalBoomOrReturn / totalOrders) * 100).toFixed(1)) : 0,
      grossRevenueExclCancelledVnd: Math.round(totalRevenueVnd),
      returnRequestsCount: returnReqCount,
      returnInspectionsByStatus: returnInspAgg.map((r) => ({ status: r._id, count: r.count })),
    },
    byChannel: channels,
    asOf: new Date().toISOString(),
  };
}

/**
 * Tool 4: read_customer_retention_stats(fromDate, toDate)
 */
export async function read_customer_retention_stats(args = {}) {
  const { start, end, fromIso, toIso } = validateDateRange(args.fromDate, args.toDate, 30);

  const periodBuyers = await SalesOrder.aggregate([
    {
      $match: {
        ...NOT_DELETED,
        status: { $ne: 'CANCELLED' },
        createdAt: { $gte: start, $lte: end },
      },
    },
    {
      $group: {
        _id: '$customerId',
        ordersInPeriod: { $sum: 1 },
      },
    },
  ]);

  if (!periodBuyers.length) {
    return {
      period: { fromDate: fromIso, toDate: toIso },
      uniqueCustomersInPeriod: 0,
      newCustomers: 0,
      returningCustomers: 0,
      newCustomerRatePct: 0,
      returningCustomerRatePct: 0,
      asOf: new Date().toISOString(),
    };
  }

  const customerIds = periodBuyers.map((b) => b._id).filter(Boolean);
  const lifetimeAgg = await SalesOrder.aggregate([
    {
      $match: {
        ...NOT_DELETED,
        status: { $ne: 'CANCELLED' },
        customerId: { $in: customerIds },
        createdAt: { $lte: end },
      },
    },
    {
      $group: {
        _id: '$customerId',
        lifetimeOrders: { $sum: 1 },
      },
    },
  ]);

  let returningCustomers = 0;
  let newCustomers = 0;
  for (const row of lifetimeAgg) {
    if (row.lifetimeOrders >= 2) returningCustomers++;
    else newCustomers++;
  }
  const uniqueCustomers = newCustomers + returningCustomers;

  return {
    period: { fromDate: fromIso, toDate: toIso },
    uniqueCustomersInPeriod: uniqueCustomers,
    newCustomers,
    returningCustomers,
    newCustomerRatePct: uniqueCustomers > 0 ? Number(((newCustomers / uniqueCustomers) * 100).toFixed(1)) : 0,
    returningCustomerRatePct: uniqueCustomers > 0 ? Number(((returningCustomers / uniqueCustomers) * 100).toFixed(1)) : 0,
    asOf: new Date().toISOString(),
  };
}

/**
 * Tool 5: read_product_performance_and_seasonal_context(fromDate, toDate, limit)
 */
export async function read_product_performance_and_seasonal_context(args = {}) {
  const { fromIso, toIso } = validateDateRange(args.fromDate, args.toDate, 30);
  const limit = validateLimit(args.limit, 6, 15);

  const [bestSellers, slowSkus, categoriesAgg, availableFabrics] = await Promise.all([
    bestSellersReport({ from: fromIso, to: toIso }),
    Sku.find({ ...NOT_DELETED, isActive: true, onHandQty: { $gt: 0 } })
      .select('skuCode styleName color size onHandQty reservedQty updatedAt')
      .sort({ updatedAt: 1, onHandQty: -1 })
      .limit(limit)
      .lean(),
    Product.aggregate([
      { $match: { ...NOT_DELETED, isActive: true } },
      { $group: { _id: '$category', productCount: { $sum: 1 } } },
      { $sort: { productCount: -1 } },
      { $limit: 10 },
    ]),
    RawMaterial.find({ ...NOT_DELETED, isActive: true, materialType: 'FABRIC', onHandQty: { $gt: 0 } })
      .select('materialName color gsm onHandQty unit')
      .sort({ onHandQty: -1 })
      .limit(8)
      .lean(),
  ]);

  const topProducts = (bestSellers.products || [])
    .filter((p) => p.quantity > 0)
    .slice(0, limit)
    .map((p) => ({
      name: p.name,
      quantitySold: p.quantity,
      orderCount: p.orders,
      grossAmountVnd: p.grossAmount !== null ? Math.round(p.grossAmount) : null,
    }));

  const topSkus = (bestSellers.skus || [])
    .filter((s) => s.quantity > 0)
    .slice(0, limit)
    .map((s) => ({
      name: `${s.name} (${s.color || ''}/${s.size || ''})`,
      quantitySold: s.quantity,
      orderCount: s.orders,
    }));

  const soldSkuCodes = new Set((bestSellers.skus || []).filter((s) => s.quantity > 0).map((s) => s.code));
  const slowMovingSkus = slowSkus
    .filter((s) => !soldSkuCodes.has(s.skuCode))
    .slice(0, limit)
    .map((s) => ({
      name: `${s.styleName || s.skuCode} (${s.color || ''}/${s.size || ''})`,
      availableQty: Math.max(0, Number(s.onHandQty || 0) - Number(s.reservedQty || 0)),
    }));

  return {
    period: { fromDate: fromIso, toDate: toIso },
    packedOrdersInPeriod: bestSellers.packedOrders || 0,
    topSellingProducts: topProducts,
    topSellingSkus: topSkus,
    slowMovingOrAgingSkus: slowMovingSkus,
    activeProductCategories: categoriesAgg.map((c) => ({ category: c._id || 'Khác', productCount: c.productCount })),
    availableFabrics: availableFabrics.map((f) => ({
      name: f.materialName,
      color: f.color || '',
      gsm: f.gsm || null,
      onHandQty: f.onHandQty,
      unit: f.unit || 'Mét',
    })),
    asOf: new Date().toISOString(),
  };
}

/**
 * Tool 6: read_financial_and_procurement_summary(fromDate, toDate)
 * Cash flow (realized CASH_IN / CASH_OUT, pending payouts, breakdown by category),
 * raw material purchase spend, active supplier contracts, supplier payable debt, and COD red flags.
 */
export async function read_financial_and_procurement_summary(args = {}) {
  const { start, end, fromIso, toIso } = validateDateRange(args.fromDate, args.toDate, 30);

  const [
    paidCashFlowAgg,
    cashOutByCategoryAgg,
    pendingOutAgg,
    rawInboundValAgg,
    activeContractsAgg,
    supplierDebtOverview,
    carrierDebtOverview,
    redFlagCodAgg,
  ] = await Promise.all([
    CashFlowVoucher.aggregate([
      {
        $match: {
          ...NOT_DELETED,
          status: 'PAID',
          voucherDate: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: '$flowType',
          totalVnd: { $sum: { $ifNull: ['$amount', 0] } },
          voucherCount: { $sum: 1 },
        },
      },
    ]),
    CashFlowVoucher.aggregate([
      {
        $match: {
          ...NOT_DELETED,
          status: 'PAID',
          flowType: 'CASH_OUT',
          voucherDate: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: '$category',
          totalVnd: { $sum: { $ifNull: ['$amount', 0] } },
          voucherCount: { $sum: 1 },
        },
      },
      { $sort: { totalVnd: -1 } },
    ]),
    CashFlowVoucher.aggregate([
      {
        $match: {
          ...NOT_DELETED,
          status: 'CONFIRMED',
          flowType: 'CASH_OUT',
        },
      },
      {
        $group: {
          _id: null,
          totalVnd: { $sum: { $ifNull: ['$amount', 0] } },
          voucherCount: { $sum: 1 },
        },
      },
    ]),
    InventoryTransaction.aggregate([
      {
        $match: {
          ...NOT_DELETED,
          warehouseType: 'RAW_MATERIAL',
          transactionType: { $in: OFFICIAL_INBOUND_TYPES },
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: 'raw_materials',
          localField: 'rawMaterialId',
          foreignField: '_id',
          as: 'mat',
        },
      },
      { $unwind: { path: '$mat', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: null,
          totalValueVnd: {
            $sum: {
              $cond: [
                { $gt: [{ $ifNull: ['$totalValueSnapshot', 0] }, 0] },
                '$totalValueSnapshot',
                { $multiply: [{ $abs: '$quantityChange' }, { $ifNull: ['$mat.unitCost', 0] }] },
              ],
            },
          },
          txCount: { $sum: 1 },
        },
      },
    ]),
    SupplierContract.aggregate([
      { $match: { ...NOT_DELETED, status: 'ACTIVE' } },
      {
        $group: {
          _id: null,
          activeCount: { $sum: 1 },
          totalContractValueVnd: { $sum: { $ifNull: ['$commercialTerms.totalContractAmount', 0] } },
          totalPaidVnd: { $sum: { $ifNull: ['$commercialTerms.totalPaidAmount', { $ifNull: ['$totalPaidAmount', 0] }] } },
        },
      },
    ]),
    getSupplierDebtOverview(),
    getCarrierDebtOverview().catch(() => null),
    SalesOrder.aggregate([
      { $match: { ...NOT_DELETED, codReconciliationStatus: 'RED_FLAG_DISCREPANCY' } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          expectedCodVnd: { $sum: { $ifNull: ['$financialSummary.expectedCodAmount', 0] } },
        },
      },
    ]),
  ]);

  const cashIn = paidCashFlowAgg.find((c) => c._id === 'CASH_IN') || { totalVnd: 0, voucherCount: 0 };
  const cashOut = paidCashFlowAgg.find((c) => c._id === 'CASH_OUT') || { totalVnd: 0, voucherCount: 0 };
  const pendingOut = pendingOutAgg[0] || { totalVnd: 0, voucherCount: 0 };
  const rawInVal = rawInboundValAgg[0] || { totalValueVnd: 0, txCount: 0 };
  const contracts = activeContractsAgg[0] || { activeCount: 0, totalContractValueVnd: 0, totalPaidVnd: 0 };
  const debtKpis = supplierDebtOverview?.kpis || {};
  const topDebtSuppliers = (supplierDebtOverview?.suppliers || [])
    .filter((s) => Number(s.currentDebt || 0) > 0)
    .slice(0, 5);
  const redFlag = redFlagCodAgg[0] || { count: 0, expectedCodVnd: 0 };
  const carrierKpis = carrierDebtOverview?.kpis || null;

  const CATEGORY_VI = {
    SUPPLIER_PAYMENT: 'Chi trả nhà cung cấp / nhập nguyên phụ liệu',
    CUSTOMER_REFUND: 'Hoàn tiền cho khách hàng',
    CUSTOMER_RETURN_REFUND: 'Hoàn tiền khách trả hàng',
    SHIPPING_FEE: 'Thanh toán cước vận chuyển',
    COD_SETTLEMENT: 'Tất toán tiền thu hộ COD',
    OPERATING_EXPENSE: 'Chi phí vận hành',
    OTHER: 'Khoản chi khác',
  };

  return {
    period: { fromDate: fromIso, toDate: toIso },
    cashFlowInPeriod: {
      realizedCashInVnd: Math.round(cashIn.totalVnd),
      realizedCashInCount: cashIn.voucherCount,
      realizedCashOutVnd: Math.round(cashOut.totalVnd),
      realizedCashOutCount: cashOut.voucherCount,
      netCashFlowVnd: Math.round(cashIn.totalVnd - cashOut.totalVnd),
      cashOutByCategory: cashOutByCategoryAgg.map((c) => ({
        category: CATEGORY_VI[c._id] || c._id || 'Khoản chi khác',
        totalVnd: Math.round(c.totalVnd),
        voucherCount: c.voucherCount,
      })),
    },
    pendingPayoutsCurrent: {
      pendingCashOutVnd: Math.round(pendingOut.totalVnd),
      pendingCashOutCount: pendingOut.voucherCount,
    },
    rawMaterialInboundValueInPeriod: {
      totalValueVnd: Math.round(rawInVal.totalValueVnd),
      txCount: rawInVal.txCount,
    },
    supplierContractsAndDebtCurrent: {
      activeContractsCount: contracts.activeCount,
      activeContractsTotalValueVnd: Math.round(contracts.totalContractValueVnd),
      activeContractsPaidVnd: Math.round(contracts.totalPaidVnd),
      activeSuppliersCount: debtKpis.totalSuppliersCount || 0,
      suppliersWithDebtCount: debtKpis.suppliersWithDebtCount || 0,
      totalSupplierPayableDebtVnd: Math.round(debtKpis.totalSupplierDebt || 0),
      overdueSupplierDebtVnd: Math.round(debtKpis.totalOverdueDebt || 0),
      topSupplierDebts: topDebtSuppliers.map((s) => ({
        supplierName: s.supplierName,
        payableDebtVnd: Math.round(s.currentDebt || 0),
        isOverdue: Boolean(s.isOverdue),
      })),
    },
    ...(carrierKpis
      ? {
          carrierCodReceivableCurrent: {
            codHeldByCarrierVnd: Math.round(carrierKpis.totalCodReceivable || 0),
            shippingFeePayableVnd: Math.round(carrierKpis.totalShippingFeePayable || 0),
            netReceivableAfterFeeVnd: Math.round(carrierKpis.netCodReceivable || 0),
          },
        }
      : {}),
    codDiscrepancyRedFlagsCurrent: {
      redFlagOrderCount: redFlag.count,
      expectedCodVnd: Math.round(redFlag.expectedCodVnd),
    },
    asOf: new Date().toISOString(),
  };
}

export const TOOL_EXECUTORS = {
  read_inventory_summary,
  read_stock_movements,
  read_order_and_channel_stats,
  read_customer_retention_stats,
  read_product_performance_and_seasonal_context,
  read_financial_and_procurement_summary,
};

export const GEMINI_FUNCTION_DECLARATIONS = [
  {
    name: 'read_inventory_summary',
    description:
      'Tra cứu tổng hợp tồn kho hiện tại của kho nguyên phụ liệu (cuộn vải, mét vải, phụ liệu) và kho thành phẩm (tồn thực tế, đang giữ cho đơn, khả dụng để bán, hàng lỗi cách ly), giá trị ước tính VNĐ và danh sách mặt hàng dưới ngưỡng an toàn.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: {
          type: 'STRING',
          enum: ['ALL', 'RAW_MATERIAL', 'FINISHED_GOODS'],
          description: 'Phạm vi kho cần xem (mặc định ALL).',
        },
        includeLowStock: {
          type: 'BOOLEAN',
          description: 'Có lấy danh sách mặt hàng chạm/dưới ngưỡng an toàn không (mặc định true).',
        },
      },
    },
  },
  {
    name: 'read_stock_movements',
    description:
      'Tra cứu tổng nhập kho và xuất kho chính thức theo khoảng ngày, kèm chi tiết từng mặt hàng thành phẩm đã nhập (tên sản phẩm, màu/size, số chiếc), từng nguyên phụ liệu đã nhập (tên, đơn vị tính, số lượng) và số lô thành phẩm đã tạo (đã loại bỏ phiếu nháp, chờ kiểm định, đã hủy và chuyển kệ nội bộ).',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromDate: { type: 'STRING', description: 'Ngày bắt đầu định dạng YYYY-MM-DD.' },
        toDate: { type: 'STRING', description: 'Ngày kết thúc định dạng YYYY-MM-DD.' },
        warehouseType: {
          type: 'STRING',
          enum: ['ALL', 'RAW_MATERIAL', 'FINISHED_GOODS', 'DEFECT_QUARANTINE'],
          description: 'Loại kho cần thống kê (mặc định ALL).',
        },
      },
    },
  },
  {
    name: 'read_order_and_channel_stats',
    description:
      'Thống kê đơn hàng theo từng nền tảng (Shopee, TikTok, Facebook Chat, bán trực tiếp), doanh thu, số đơn giao thành công, đơn hủy, tỷ lệ boom hàng / giao thất bại và yêu cầu hoàn trả theo khoảng ngày.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromDate: { type: 'STRING', description: 'Ngày bắt đầu định dạng YYYY-MM-DD.' },
        toDate: { type: 'STRING', description: 'Ngày kết thúc định dạng YYYY-MM-DD.' },
      },
    },
  },
  {
    name: 'read_customer_retention_stats',
    description:
      'Thống kê số khách hàng duy nhất mua hàng trong kỳ, tỷ lệ khách mới so với khách quay đầu (đã mua từ 2 đơn trở lên).',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromDate: { type: 'STRING', description: 'Ngày bắt đầu định dạng YYYY-MM-DD.' },
        toDate: { type: 'STRING', description: 'Ngày kết thúc định dạng YYYY-MM-DD.' },
      },
    },
  },
  {
    name: 'read_product_performance_and_seasonal_context',
    description:
      'Tra cứu sản phẩm bán chạy nhất, mặt hàng tồn lâu bán chậm, danh mục sản phẩm đang kinh doanh và nguyên phụ liệu vải hiện có để tư vấn nhập hàng hoặc dự báo sản xuất theo mùa vụ.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromDate: { type: 'STRING', description: 'Ngày bắt đầu định dạng YYYY-MM-DD.' },
        toDate: { type: 'STRING', description: 'Ngày kết thúc định dạng YYYY-MM-DD.' },
        limit: { type: 'INTEGER', description: 'Số lượng top mặt hàng cần lấy (1 đến 15, mặc định 6).' },
      },
    },
  },
  {
    name: 'read_financial_and_procurement_summary',
    description:
      'Tra cứu số liệu tài chính & kế toán trong khoảng ngày: tổng thực thu, tổng thực chi, dòng tiền thuần, chi tiết khoản chi theo hạng mục (chi trả nhà cung cấp/nhập nguyên phụ liệu, hoàn tiền khách, cước vận chuyển), phiếu chi đang chờ giải ngân, tổng giá trị nhập nguyên phụ liệu trong kỳ, công nợ nhà cung cấp hiện tại, hợp đồng đang hiệu lực và số đơn COD cờ đỏ sai lệch.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromDate: { type: 'STRING', description: 'Ngày bắt đầu định dạng YYYY-MM-DD.' },
        toDate: { type: 'STRING', description: 'Ngày kết thúc định dạng YYYY-MM-DD.' },
      },
    },
  },
];
