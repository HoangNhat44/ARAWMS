/*
 * File: stockLookup.service.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Xem tồn kho nguyên phụ liệu. Đọc số tồn của từng mã nguyên phụ liệu (vải, phụ liệu),
 * các cuộn vải / lô phụ liệu đang nằm trong kho, phân bổ theo ô kệ và lịch sử nhập – xuất.
 * Chỉ đọc dữ liệu, không thay đổi tồn kho.
 */
import mongoose from 'mongoose';
import RawMaterial from '../../../models/RawMaterial.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import MaterialCategory from '../../../models/MaterialCategory.model.js';
import Supplier from '../../../models/Supplier.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import { requestError } from '../../warehouse-management/shared/warehouseHttp.js';
import {
  ROLL_IN_WAREHOUSE, LOT_IN_WAREHOUSE, STOCK_STATUSES, TRANSACTION_LABELS, NON_STOCK_TRANSACTIONS, parseListQuery, parseHistoryQuery,
} from './stockLookup.validation.js';

const DAY = 24 * 60 * 60 * 1000;
const live = { isDeleted: { $ne: true } };
// Các hàm tiện ích: lấy id dạng chuỗi, ép số, làm tròn 2 chữ số, tính số ngày tồn
const id = (value) => String(value?._id || value || '');
const num = (value) => Number(value) || 0;
const round = (value) => Math.round(num(value) * 100) / 100;
const ageDays = (date, now) => (date ? Math.max(0, Math.floor((now - new Date(date).getTime()) / DAY)) : null);

/** UC-043, UC-015 - Số ngày tối đa một cuộn / lô được nằm kho trước khi bị coi là tồn lâu (cùng quy tắc với báo cáo kho). */
export const agingLimitOf = (material) => num(material?.fifoAgingThresholdDays) || 180;

/**
 * UC-043, UC-015 - Tình trạng tồn của một mã: hết hàng khi không còn lượng có thể xuất,
 * dưới ngưỡng khi lượng có thể xuất thấp hơn ngưỡng an toàn, còn lại là đủ.
 */
export const stockStatusOf = (available, threshold) => {
  if (available <= 0) return 'OUT';
  if (available < num(threshold)) return 'LOW';
  return 'OK';
};

/** UC-043 - Lượng của một lô phụ liệu đã nằm trên từng ô kệ (không vượt quá lượng còn lại của lô). */
export const lotPlacements = (lot) => {
  let left = num(lot.currentQty);
  return (lot.allocations || []).filter((allocation) => num(allocation.putawayQty) > 0).map((allocation) => {
    const quantity = Math.min(left, num(allocation.putawayQty));
    left -= quantity;
    return { locationId: allocation.locationId, quantity: round(quantity) };
  }).filter((placement) => placement.quantity > 0);
};

/** UC-043 - Tải tên danh mục, nhà cung cấp và mã ô kệ để hiển thị thay cho id. */
async function lookupNames({ supplierIds = [], locationIds = [] }) {
  const [categories, suppliers, locations] = await Promise.all([
    MaterialCategory.find(live).select('categoryCode categoryName').lean(),
    supplierIds.length ? Supplier.find({ _id: { $in: supplierIds } }).select('supplierName').lean() : [],
    locationIds.length ? WarehouseLocation.find({ _id: { $in: locationIds } }).select('locationCode').lean() : [],
  ]);
  return {
    categories,
    categoryName: new Map(categories.map((category) => [category.categoryCode, category.categoryName])),
    supplierName: new Map(suppliers.map((supplier) => [id(supplier), supplier.supplierName])),
    locationCode: new Map(locations.map((location) => [id(location), location.locationCode])),
  };
}

/** UC-043 - Gộp một dòng tồn của mã nguyên phụ liệu (số tồn, giá trị, tình trạng, số cuộn / lô tồn lâu). */
function materialRow(material, names, ageing) {
  const onHand = round(material.onHandQty);
  const reserved = round(material.reservedQty);
  const available = round(Math.max(0, onHand - reserved));
  // Không trả đơn giá / giá trị tồn: định giá tồn kho thuộc phần việc của Chủ cửa hàng
  return {
    id: id(material), materialCode: material.materialCode, materialName: material.materialName,
    materialType: material.materialType, category: material.category,
    categoryName: names.categoryName.get(material.category) || material.category,
    supplierId: material.supplierId ? id(material.supplierId) : null,
    supplierName: names.supplierName.get(id(material.supplierId)) || '',
    unit: material.unit, color: material.color || '', gsm: material.gsm ?? null, widthCm: material.widthCm ?? null,
    imageUrl: material.images?.[0]?.url || material.imageUrl || '',
    images: Array.isArray(material.images) && material.images.length > 0
      ? material.images
      : (material.imageUrl ? [{ url: material.imageUrl, publicId: material.imagePublicId || '' }] : []),
    onHand, reserved, available, pendingPutaway: round(material.pendingPutawayQty),
    safetyStockThreshold: num(material.safetyStockThreshold), agingLimitDays: agingLimitOf(material),
    isActive: material.isActive !== false,
    stockStatus: stockStatusOf(available, material.safetyStockThreshold),
    pieceCount: ageing.pieces, agingCount: ageing.aging, oldestDays: ageing.oldest,
  };
}

/**
 * UC-043 - Đếm số cuộn vải / lô phụ liệu còn trong kho và số cuộn / lô tồn lâu của từng mã.
 * @returns {Map<string, {pieces: number, aging: number, oldest: number|null}>}
 */
async function ageingByMaterial(materialById, now) {
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ ...live, status: { $in: ROLL_IN_WAREHOUSE }, currentLengthMeters: { $gt: 0 } })
      .select('rawMaterialId fifoInboundTimestamp status').lean(),
    MaterialStockLot.find({ ...live, status: { $in: LOT_IN_WAREHOUSE }, currentQty: { $gt: 0 } })
      .select('rawMaterialId fifoInboundTimestamp status').lean(),
  ]);
  const result = new Map();
  for (const piece of [...rolls, ...lots]) {
    const key = id(piece.rawMaterialId);
    const entry = result.get(key) || { pieces: 0, aging: 0, oldest: null };
    const days = ageDays(piece.fifoInboundTimestamp, now);
    entry.pieces += 1;
    // Cuộn lỗi / lô cách ly không tính tồn lâu vì đã được xử lý riêng
    const usable = !['DEFECTIVE', 'QUARANTINED'].includes(piece.status);
    if (usable && days != null && days > agingLimitOf(materialById.get(key))) entry.aging += 1;
    if (days != null) entry.oldest = Math.max(entry.oldest ?? 0, days);
    result.set(key, entry);
  }
  return result;
}

/**
 * UC-043, UC-015 - Danh sách tồn kho nguyên phụ liệu kèm số liệu thẻ tổng quan và danh mục bộ lọc.
 * Thẻ tổng quan luôn tính trên toàn bộ mã (không phụ thuộc bộ lọc); bảng thì lọc và phân trang.
 * @param {object} query search, materialType, category, supplierId, stockStatus, active, flag, page, limit, all
 */
export async function listMaterialStock(query = {}) {
  const filters = parseListQuery(query);
  const now = Date.now();
  const materials = await RawMaterial.find(live)
    .select('materialCode materialName materialType category unit color gsm widthCm imageUrl images onHandQty reservedQty pendingPutawayQty safetyStockThreshold fifoAgingThresholdDays supplierId isActive')
    .sort({ materialCode: 1 }).lean();
  const materialById = new Map(materials.map((material) => [id(material), material]));
  const [ageing, names] = await Promise.all([
    ageingByMaterial(materialById, now),
    lookupNames({ supplierIds: [...new Set(materials.map((material) => id(material.supplierId)).filter(Boolean))] }),
  ]);
  const empty = { pieces: 0, aging: 0, oldest: null };
  const rows = materials.map((material) => materialRow(material, names, ageing.get(id(material)) || empty));

  // Thẻ tổng quan: chỉ tính mã đang dùng cho các cảnh báo, giá trị tồn tính trên mọi mã còn hàng
  const active = rows.filter((row) => row.isActive);
  const summary = {
    materialCount: { total: active.length, fabric: active.filter((row) => row.materialType === 'FABRIC').length,
      auxiliary: active.filter((row) => row.materialType === 'AUXILIARY').length, inactive: rows.length - active.length },
    belowSafety: active.filter((row) => row.stockStatus === 'LOW').length,
    outOfStock: active.filter((row) => row.stockStatus === 'OUT').length,
    aging: { materials: rows.filter((row) => row.agingCount > 0).length, pieces: rows.reduce((sum, row) => sum + row.agingCount, 0) },
    pendingPutaway: rows.filter((row) => row.pendingPutaway > 0).length,
  };

  // Lọc theo bộ lọc của người dùng và thẻ tổng quan đang chọn
  const text = filters.search.toLocaleLowerCase('vi-VN');
  const filtered = rows.filter((row) => (!text || `${row.materialCode} ${row.materialName}`.toLocaleLowerCase('vi-VN').includes(text))
    && (!filters.materialType || row.materialType === filters.materialType)
    && (!filters.category || row.category === filters.category)
    && (!filters.supplierId || row.supplierId === filters.supplierId)
    && (!filters.stockStatus || row.stockStatus === filters.stockStatus)
    && (filters.active === 'all' || row.isActive === (filters.active === 'active'))
    && (!filters.flag || (filters.flag === 'aging' ? row.agingCount > 0 : filters.flag === 'pendingPutaway' ? row.pendingPutaway > 0
      : filters.flag === 'belowSafety' ? row.isActive && row.stockStatus === 'LOW' : row.isActive && row.stockStatus === 'OUT')));

  const items = filters.all ? filtered : filtered.slice((filters.page - 1) * filters.limit, filters.page * filters.limit);
  const suppliers = [...new Map(rows.filter((row) => row.supplierId).map((row) => [row.supplierId, row.supplierName])).entries()]
    .map(([value, label]) => ({ value, label: label || value })).sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  return {
    summary, items, total: filtered.length, page: filters.all ? 1 : filters.page, limit: filters.all ? filtered.length : filters.limit,
    filterOptions: {
      categories: names.categories.map((category) => ({ value: category.categoryCode, label: category.categoryName || category.categoryCode })),
      suppliers, stockStatuses: STOCK_STATUSES,
    },
    generatedAt: new Date(now).toISOString(),
  };
}

/** UC-043 - Tìm một mã nguyên phụ liệu theo id; báo lỗi 404 nếu không có. */
async function findMaterial(materialId) {
  if (!mongoose.isValidObjectId(materialId)) throw requestError('Mã nguyên phụ liệu không hợp lệ.', 'INVALID_MATERIAL_ID', 400);
  const material = await RawMaterial.findOne({ _id: materialId, ...live }).lean();
  if (!material) throw requestError('Không tìm thấy nguyên phụ liệu.', 'MATERIAL_NOT_FOUND', 404);
  return material;
}

/**
 * UC-043 - Chi tiết tồn của một mã: thông tin chung, các cuộn vải (vải) hoặc lô (phụ liệu) còn trong kho
 * theo thứ tự FIFO, và tổng lượng đang nằm ở từng ô kệ.
 */
export async function getMaterialStockDetail(materialId) {
  const material = await findMaterial(materialId);
  const now = Date.now();
  const [rolls, lots] = await Promise.all([
    FabricRoll.find({ ...live, rawMaterialId: material._id, status: { $in: ROLL_IN_WAREHOUSE } })
      .select('rollBarcode supplierRollCode supplierLotCode supplierId supplierNameSnapshot measuredWidthCm initialLengthMeters currentLengthMeters initialWeightKg currentWeightKg locationId status isRemnantRoll fifoInboundTimestamp')
      .sort({ fifoInboundTimestamp: 1, rollBarcode: 1 }).lean(),
    MaterialStockLot.find({ ...live, rawMaterialId: material._id, status: { $in: LOT_IN_WAREHOUSE } })
      .select('lotBarcode supplierLotCode supplierNameSnapshot packageUnit packageCount initialQty currentQty quality status defectReason fifoInboundTimestamp allocations')
      .sort({ fifoInboundTimestamp: 1, lotBarcode: 1 }).lean(),
  ]);
  const placementsByLot = new Map(lots.map((lot) => [id(lot), lotPlacements(lot)]));
  const locationIds = [...new Set([...rolls.map((roll) => id(roll.locationId)),
    ...[...placementsByLot.values()].flat().map((placement) => id(placement.locationId))].filter(Boolean))];
  const names = await lookupNames({ supplierIds: material.supplierId ? [material.supplierId] : [], locationIds });
  const limit = agingLimitOf(material);
  const codeOf = (locationId) => names.locationCode.get(id(locationId)) || '';

  // Cuộn vải: còn lại / ban đầu, vị trí, số ngày tồn (đánh dấu tồn lâu theo ngưỡng của mã)
  const rollRows = rolls.filter((roll) => num(roll.currentLengthMeters) > 0).map((roll) => {
    const days = ageDays(roll.fifoInboundTimestamp, now);
    return { id: id(roll), rollBarcode: roll.rollBarcode, supplierRollCode: roll.supplierRollCode || '', supplierLotCode: roll.supplierLotCode || '',
      supplierName: roll.supplierNameSnapshot || '', widthCm: num(roll.measuredWidthCm) || num(material.widthCm) || null,
      initialMeters: round(roll.initialLengthMeters), remainingMeters: round(roll.currentLengthMeters),
      initialKg: roll.initialWeightKg ?? null, remainingKg: roll.currentWeightKg ?? null,
      locationCode: codeOf(roll.locationId), status: roll.status, isRemnant: Boolean(roll.isRemnantRoll),
      inboundAt: roll.fifoInboundTimestamp, ageDays: days, isAging: roll.status !== 'DEFECTIVE' && days != null && days > limit };
  });
  // Lô phụ liệu: còn lại / ban đầu, chất lượng, các ô kệ đang chứa và phần chưa lên kệ
  const lotRows = lots.filter((lot) => num(lot.currentQty) > 0).map((lot) => {
    const days = ageDays(lot.fifoInboundTimestamp, now);
    const placements = placementsByLot.get(id(lot)) || [];
    const placed = placements.reduce((sum, placement) => sum + placement.quantity, 0);
    return { id: id(lot), lotBarcode: lot.lotBarcode, supplierLotCode: lot.supplierLotCode || '', supplierName: lot.supplierNameSnapshot || '',
      packageUnit: lot.packageUnit || '', packageCount: lot.packageCount ?? null,
      initialQty: round(lot.initialQty), remainingQty: round(lot.currentQty), quality: lot.quality, status: lot.status,
      defectReason: lot.defectReason || '', inboundAt: lot.fifoInboundTimestamp, ageDays: days,
      isAging: lot.status === 'IN_STOCK' && days != null && days > limit,
      locations: placements.map((placement) => ({ locationCode: codeOf(placement.locationId), quantity: placement.quantity })),
      unplacedQty: round(Math.max(0, num(lot.currentQty) - placed)) };
  });

  // Theo vị trí: cộng dồn lượng của mã này trên từng ô kệ; phần chưa có ô được gom vào "Chưa lên kệ"
  const byLocation = new Map();
  const addTo = (locationCode, quantity, piece) => {
    const key = locationCode || '';
    const entry = byLocation.get(key) || { locationCode: key, quantity: 0, pieces: 0 };
    entry.quantity = round(entry.quantity + quantity); entry.pieces += piece;
    byLocation.set(key, entry);
  };
  for (const roll of rollRows) addTo(roll.locationCode, roll.remainingMeters, 1);
  for (const lot of lotRows) {
    for (const placement of lot.locations) addTo(placement.locationCode, placement.quantity, 1);
    if (lot.unplacedQty > 0) addTo('', lot.unplacedQty, 1);
  }

  const ageing = { pieces: rollRows.length + lotRows.length, aging: [...rollRows, ...lotRows].filter((row) => row.isAging).length,
    oldest: [...rollRows, ...lotRows].reduce((max, row) => (row.ageDays != null ? Math.max(max ?? 0, row.ageDays) : max), null) };
  return {
    material: materialRow(material, names, ageing),
    rolls: rollRows, lots: lotRows,
    byLocation: [...byLocation.values()].sort((a, b) => (a.locationCode ? 0 : 1) - (b.locationCode ? 0 : 1) || a.locationCode.localeCompare(b.locationCode)),
  };
}

/**
 * UC-043 - Lịch sử nhập – xuất của một mã nguyên phụ liệu (sổ giao dịch tồn kho), mới nhất trước,
 * có lọc theo khoảng ngày và phân trang. Kèm tổng nhập / tổng xuất trong khoảng đã lọc.
 */
export async function getMaterialStockHistory(materialId, query = {}) {
  const material = await findMaterial(materialId);
  const { from, to, page, limit } = parseHistoryQuery(query);
  // Lấy mọi giao dịch của mã (kể cả nhập / xuất khu hàng lỗi) để thấy đủ hành trình của nguyên phụ liệu
  const filter = { rawMaterialId: material._id };
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) };
  // Tổng nhập / xuất chỉ tính giao dịch làm thay đổi tồn kho NPL (bỏ khu hàng lỗi và bước xếp kệ không đổi tồn)
  const stockFilter = { ...filter, warehouseType: 'RAW_MATERIAL', transactionType: { $nin: NON_STOCK_TRANSACTIONS } };
  const [rows, total, totals] = await Promise.all([
    InventoryTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('performedByUserId', 'fullName').populate('fabricRollId', 'rollBarcode')
      .populate('materialStockLotId', 'lotBarcode').populate('locationId', 'locationCode').lean(),
    InventoryTransaction.countDocuments(filter),
    InventoryTransaction.aggregate([{ $match: stockFilter }, { $group: { _id: null,
      inbound: { $sum: { $cond: [{ $gt: ['$quantityChange', 0] }, '$quantityChange', 0] } },
      outbound: { $sum: { $cond: [{ $lt: ['$quantityChange', 0] }, { $abs: '$quantityChange' }, 0] } } } }]),
  ]);
  return {
    unit: material.unit,
    totals: { inbound: round(totals[0]?.inbound), outbound: round(totals[0]?.outbound) },
    items: rows.map((row) => ({ id: id(row), transactionCode: row.transactionCode, type: row.transactionType,
      label: TRANSACTION_LABELS[row.transactionType] || row.transactionType, warehouseType: row.warehouseType, createdAt: row.createdAt,
      quantityChange: round(row.quantityChange), onHandBefore: round(row.onHandBefore), onHandAfter: round(row.onHandAfter),
      pieceCode: row.fabricRollId?.rollBarcode || row.materialStockLotId?.lotBarcode || '',
      locationCode: row.locationId?.locationCode || '', performedBy: row.performedByUserId?.fullName || '',
      note: row.note || '' })),
    total, page, limit,
  };
}
