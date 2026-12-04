/*
 * File: warehouseReportSnapshot.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: UC-105 - Tổng hợp số liệu báo cáo thống kê kho gửi Chủ cửa hàng từ những gì hệ thống đã ghi nhận.
 * Số liệu tồn lấy tại thời điểm tạo snapshot; số liệu "trong kỳ" (hàng hoàn, sự cố cắt vải, kiểm kê,
 * nhập xuất) dùng khoảng ngày đã chọn. Giá trị tồn tính theo giá niêm yết: giá bán lẻ SKU với thành phẩm,
 * đơn giá nguyên phụ liệu với nguyên phụ liệu. Không có số liệu nào nhập tay.
 *
 * Các phần: A = kho thành phẩm, B = kho nguyên phụ liệu (UC-043: tồn theo mã, sổ cuộn vải, sổ lô phụ liệu,
 * phân bổ theo ô kệ, nhập – xuất trong kỳ, hàng cần xử lý), C = dùng chung (vị trí, kiểm kê,
 * nhập xuất). Kết quả được lưu vào ManagerReport.content và bị khóa khi báo cáo được gửi.
 */
import Product from '../../../models/Product.model.js';
import Sku from '../../../models/Sku.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import ReturnInspection from '../../../models/ReturnInspection.model.js';
import StocktakeSession from '../../../models/StocktakeSession.model.js';
import StocktakeRecord from '../../../models/StocktakeRecord.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import User from '../../../models/User.model.js';
import MaterialCategory from '../../../models/MaterialCategory.model.js';
import Supplier from '../../../models/Supplier.model.js';
// UC-043 - Dùng chung quy tắc tình trạng tồn và cách tính lượng lô trên kệ với màn hình Kho nguyên phụ liệu
import { stockStatusOf, lotPlacements } from '../../raw-material-warehousing/stock-lookup/stockLookup.service.js';
import { NON_STOCK_TRANSACTIONS } from '../../raw-material-warehousing/stock-lookup/stockLookup.validation.js';

export const REPORT_SCHEMA = 'warehouse-report-v1';
const DAY = 24 * 60 * 60 * 1000;
const live = { isDeleted: { $ne: true } };
// Các hàm tiện ích: lấy id, ép số, tính phần trăm, tính số ngày tồn
const id = (value) => String(value?._id || value || '');
const num = (value) => Number(value) || 0;
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const ageDays = (date, now) => (date ? Math.max(0, Math.floor((now - new Date(date).getTime()) / DAY)) : null);
const RETURN_CONDITIONS = ['GOOD_INTACT', 'MISSING_TAG', 'DIRTY_OR_DAMAGED', 'DEFECTIVE_SEWING', 'WRONG_ITEM', 'USED'];
// Các loại giao dịch tồn kho được gom nhóm theo cách gọi quen thuộc của kho.
const MOVEMENT_GROUPS = {
  INBOUND_RECEIPT: 'Nhập nguyên phụ liệu', INBOUND_PUTAWAY: 'Xếp hàng lên kệ', MANUAL_INBOUND: 'Nhập thành phẩm theo phiếu',
  REMNANT_RETURN_PUTAWAY: 'Vải thừa trả về kho', RETURN_RESTOCK: 'Hàng hoàn nhập lại', OUTBOUND_ISSUE_CUTTING: 'Xuất cấp xưởng cắt',
  ORDER_PACK_DEDUCT: 'Xuất đóng gói đơn', POS_DIRECT_SALE: 'Bán trực tiếp tại quầy', MANUAL_OUTBOUND: 'Xuất thành phẩm theo phiếu',
  ORDER_RESERVE: 'Giữ hàng cho đơn', ORDER_CANCEL_RELEASE: 'Nhả giữ hàng khi hủy đơn', DEFECT_QUARANTINE: 'Nhập kho hàng lỗi',
  DEFECT_DISPOSAL: 'Xuất kho hàng lỗi', SUPPLIER_RETURN_OUTBOUND: 'Trả nhà cung cấp', STOCKTAKE_ADJUSTMENT: 'Điều chỉnh sau kiểm kê',
};

/* ------------------------------------------------------------------ A. Kho thành phẩm */

async function finishedGoodsSection(range, now) {
  const [products, skus, defectUnits, batches] = await Promise.all([
    Product.find(live).select('productCode productName category isActive codeLockedAt').lean(),
    Sku.find(live).select('productId skuCode color size retailPrice onHandQty reservedQty safetyStockThreshold fifoAgingThresholdDays isActive discontinuedAt').lean(),
    ProductUnit.aggregate([{ $match: { inventoryStatus: { $in: ['DEFECT_PENDING', 'DEFECTIVE'] } } },
      { $group: { _id: { skuId: '$skuId', status: '$inventoryStatus' }, n: { $sum: 1 } } }]),
    FinishedGoodsBatch.find({ ...live, currentOnHandQty: { $gt: 0 }, isDefectQuarantine: { $ne: true } })
      .select('batchCode skuId locationId initialQty currentOnHandQty labeledQty fifoInboundTimestamp').lean(),
  ]);
  const productById = new Map(products.map((product) => [id(product), product]));
  const defectBySku = new Map();
  for (const row of defectUnits) {
    const entry = defectBySku.get(id(row._id.skuId)) || { pending: 0, inStock: 0 };
    if (row._id.status === 'DEFECT_PENDING') entry.pending += row.n; else entry.inStock += row.n;
    defectBySku.set(id(row._id.skuId), entry);
  }
  const locations = new Map((await WarehouseLocation.find({ _id: { $in: batches.map((batch) => batch.locationId) } })
    .select('locationCode').lean()).map((location) => [id(location), location.locationCode]));
  const batchesBySku = new Map();
  for (const batch of batches) {
    const list = batchesBySku.get(id(batch.skuId)) || [];
    list.push({ batchCode: batch.batchCode, locationCode: locations.get(id(batch.locationId)) || '',
      initialQty: num(batch.initialQty), remainingQty: num(batch.currentOnHandQty), labeledQty: num(batch.labeledQty),
      inboundAt: batch.fifoInboundTimestamp || null, ageDays: ageDays(batch.fifoInboundTimestamp, now) });
    batchesBySku.set(id(batch.skuId), list);
  }

  const totals = { onHand: 0, reserved: 0, available: 0, defect: 0, defectPending: 0, value: 0 };
  const split = { selling: 0, reserved: 0, defect: 0, stopped: 0 };
  const attention = { overReserved: [], belowSafety: [], aging: [], stoppedWithStock: [], draftWithStock: [], defective: [], unlabeled: [] };
  const tree = new Map();
  let checkedSkus = 0;
  let flaggedSkus = 0;
  for (const sku of skus) {
    const product = productById.get(id(sku.productId));
    if (!product) continue;
    const onHand = num(sku.onHandQty);
    const reserved = num(sku.reservedQty);
    const available = Math.max(0, onHand - reserved);
    const defects = defectBySku.get(id(sku)) || { pending: 0, inStock: 0 };
    const stopped = Boolean(sku.discontinuedAt);
    const legacyDraft = !product.isActive && !product.codeLockedAt;
    const value = onHand * num(sku.retailPrice);
    const lots = (batchesBySku.get(id(sku)) || []).sort((a, b) => new Date(a.inboundAt || 0) - new Date(b.inboundAt || 0));
    totals.onHand += onHand; totals.reserved += reserved; totals.available += available; totals.value += value;
    totals.defect += defects.inStock; totals.defectPending += defects.pending;
    if (stopped) split.stopped += onHand;
    else { split.selling += Math.max(0, onHand - reserved); split.reserved += Math.min(onHand, reserved); }
    split.defect += defects.inStock + defects.pending;

    const label = { skuCode: sku.skuCode, productName: product.productName, color: sku.color, size: sku.size };
    const flags = [];
    if (reserved > onHand) { attention.overReserved.push({ ...label, onHand, reserved, missing: reserved - onHand }); flags.push(1); }
    if (sku.isActive && available < num(sku.safetyStockThreshold)) {
      attention.belowSafety.push({ ...label, available, threshold: num(sku.safetyStockThreshold) }); flags.push(1);
    }
    const agingLimit = num(sku.fifoAgingThresholdDays) || 60;
    const oldLots = lots.filter((lot) => lot.ageDays != null && lot.ageDays > agingLimit);
    if (oldLots.length) {
      attention.aging.push({ ...label, quantity: oldLots.reduce((sum, lot) => sum + lot.remainingQty, 0),
        oldestDays: Math.max(...oldLots.map((lot) => lot.ageDays)), limitDays: agingLimit });
      flags.push(1);
    }
    if (stopped && (onHand > 0 || reserved > 0)) { attention.stoppedWithStock.push({ ...label, onHand, reserved, value }); flags.push(1); }
    if (legacyDraft && onHand > 0) { attention.draftWithStock.push({ ...label, onHand }); flags.push(1); }
    if (defects.inStock + defects.pending > 0) {
      attention.defective.push({ ...label, inStock: defects.inStock, pending: defects.pending }); flags.push(1);
    }
    const unlabeled = lots.reduce((sum, lot) => sum + Math.max(0, lot.remainingQty - lot.labeledQty), 0);
    if (unlabeled > 0) { attention.unlabeled.push({ ...label, quantity: unlabeled }); flags.push(1); }
    if (onHand > 0 || reserved > 0 || defects.inStock + defects.pending > 0 || sku.isActive) {
      checkedSkus += 1;
      if (flags.length) flaggedSkus += 1;
    }

    // Cây Sản phẩm -> màu -> size (chỉ các biến thể đang bán hoặc còn hàng).
    if (!sku.isActive && onHand === 0 && reserved === 0 && defects.inStock + defects.pending === 0) continue;
    const node = tree.get(id(product)) || { productCode: product.productCode, productName: product.productName,
      category: product.category, status: product.isActive ? 'SELLING' : legacyDraft ? 'DRAFT' : 'STOPPED',
      onHand: 0, reserved: 0, available: 0, defect: 0, value: 0, colors: new Map() };
    const color = node.colors.get(sku.color) || { color: sku.color, onHand: 0, reserved: 0, available: 0, defect: 0, value: 0, variants: [] };
    color.variants.push({ skuCode: sku.skuCode, size: sku.size, status: stopped ? 'STOPPED' : sku.isActive ? 'SELLING' : 'DRAFT',
      retailPrice: num(sku.retailPrice), onHand, reserved, available, defect: defects.inStock + defects.pending, value, lots });
    for (const target of [node, color]) {
      target.onHand += onHand; target.reserved += reserved; target.available += available;
      target.defect += defects.inStock + defects.pending; target.value += value;
    }
    node.colors.set(sku.color, color);
    tree.set(id(product), node);
  }
  const products$ = [...tree.values()].map((node) => ({ ...node, colors: [...node.colors.values()]
    .map((color) => ({ ...color, variants: color.variants.sort((a, b) => a.size.localeCompare(b.size)) })) }))
    .sort((a, b) => b.value - a.value || a.productCode.localeCompare(b.productCode));
  const splitTotal = split.selling + split.reserved + split.defect + split.stopped;

  return {
    overview: {
      ...totals,
      skuCount: { selling: skus.filter((sku) => sku.isActive).length, stopped: skus.filter((sku) => sku.discontinuedAt).length,
        draft: skus.filter((sku) => !sku.isActive && !sku.discontinuedAt).length },
      split: [
        { key: 'selling', label: 'Đang bán (có thể xuất)', quantity: split.selling, percent: percent(split.selling, splitTotal) },
        { key: 'reserved', label: 'Đang giữ cho đơn', quantity: split.reserved, percent: percent(split.reserved, splitTotal) },
        { key: 'defect', label: 'Hàng lỗi / cách ly', quantity: split.defect, percent: percent(split.defect, splitTotal) },
        { key: 'stopped', label: 'Ngừng bán còn tồn', quantity: split.stopped, percent: percent(split.stopped, splitTotal) },
      ],
    },
    products: products$,
    attention: { safeRate: percent(checkedSkus - flaggedSkus, checkedSkus), checkedSkus, flaggedSkus, groups: attention },
    returns: await returnsInPeriod(range),
  };
}

/** A4: các phiên kiểm hàng hoàn đã chốt trong kỳ, tính theo từng sản phẩm. */
async function returnsInPeriod({ from, to }) {
  const inspections = await ReturnInspection.find({ inspectedAt: { $gte: from, $lt: to }, sessionStatus: { $ne: 'CANCELLED' } })
    .select('inspectionCode orderCode inspectionResult scannedUnits items').lean();
  const byCondition = Object.fromEntries(RETURN_CONDITIONS.map((key) => [key, 0]));
  let restocked = 0;
  let defective = 0;
  const results = { PASSED: 0, PARTIAL: 0, FAILED: 0 };
  for (const inspection of inspections) {
    if (inspection.inspectionResult in results) results[inspection.inspectionResult] += 1;
    // Phiên kiểm mới ghi từng sản phẩm được quét; phiên cũ chỉ ghi một dòng cho mỗi SKU.
    const units = inspection.scannedUnits?.length ? inspection.scannedUnits.map((unit) => ({ quantity: 1, condition: unit.condition,
      defect: unit.disposition === 'QUARANTINE_DEFECT' }))
      : (inspection.items || []).map((item) => ({ quantity: num(item.quantity) || 1, condition: item.condition, defect: item.passed === false }));
    for (const unit of units) {
      if (unit.condition in byCondition) byCondition[unit.condition] += unit.quantity;
      if (unit.defect) defective += unit.quantity; else restocked += unit.quantity;
    }
  }
  const total = restocked + defective;
  return { inspections: inspections.length, results, total, restocked, defective,
    restockedPercent: percent(restocked, total), defectivePercent: percent(defective, total),
    byCondition: RETURN_CONDITIONS.map((key) => ({ key, quantity: byCondition[key] })) };
}

/* ------------------------------------------------------------------ B. Kho nguyên phụ liệu */

async function materialsSection(range, now) {
  const [materials, rolls, lots, cutting, periodMoves, categories] = await Promise.all([
    RawMaterial.find(live).select('materialCode materialName materialType category supplierId unit color widthCm unitCost onHandQty reservedQty pendingPutawayQty safetyStockThreshold fifoAgingThresholdDays isActive').lean(),
    FabricRoll.find({ ...live, status: { $nin: ['DEPLETED', 'RETURNED_TO_SUPPLIER', 'ISSUED_FOR_CUTTING'] } })
      .select('rollBarcode rawMaterialId measuredWidthCm initialLengthMeters currentLengthMeters locationId status isRemnantRoll fifoInboundTimestamp putawayConfirmedAt').lean(),
    MaterialStockLot.find({ status: { $in: ['PENDING_PUTAWAY', 'IN_STOCK', 'QUARANTINED'] } })
      .select('lotBarcode supplierLotCode rawMaterialId initialQty currentQty quality status fifoInboundTimestamp allocations').lean(),
    InventoryTransaction.find({ transactionType: 'OUTBOUND_ISSUE_CUTTING', createdAt: { $gte: range.from, $lt: range.to } })
      .select('rawMaterialId referenceId quantityChange').lean(),
    // UC-043 - B5: tổng nhập / xuất trong kỳ của từng mã (chỉ giao dịch làm thay đổi tồn NPL)
    InventoryTransaction.aggregate([
      { $match: { warehouseType: 'RAW_MATERIAL', rawMaterialId: { $ne: null }, transactionType: { $nin: NON_STOCK_TRANSACTIONS },
        createdAt: { $gte: range.from, $lt: range.to } } },
      { $group: { _id: '$rawMaterialId',
        inbound: { $sum: { $cond: [{ $gt: ['$quantityChange', 0] }, '$quantityChange', 0] } },
        outbound: { $sum: { $cond: [{ $lt: ['$quantityChange', 0] }, { $abs: '$quantityChange' }, 0] } } } },
    ]),
    MaterialCategory.find(live).select('categoryCode categoryName').lean(),
  ]);
  const materialById = new Map(materials.map((material) => [id(material), material]));
  // UC-043 - Ô kệ của cuộn vải và của các phần lô phụ liệu đã lên kệ
  const placementsByLot = new Map(lots.map((lot) => [id(lot), lotPlacements(lot)]));
  const locationIds = [...rolls.map((roll) => roll.locationId), ...[...placementsByLot.values()].flat().map((placement) => placement.locationId)].filter(Boolean);
  const [locationRows, suppliers] = await Promise.all([
    WarehouseLocation.find({ _id: { $in: locationIds } }).select('locationCode').lean(),
    Supplier.find({ _id: { $in: materials.map((material) => material.supplierId).filter(Boolean) } }).select('supplierName').lean(),
  ]);
  const locationCodes = new Map(locationRows.map((location) => [id(location), location.locationCode]));
  const categoryName = new Map(categories.map((category) => [category.categoryCode, category.categoryName]));
  const supplierName = new Map(suppliers.map((supplier) => [id(supplier), supplier.supplierName]));
  const movesByMaterial = new Map(periodMoves.map((row) => [id(row._id), row]));
  // Lấy đơn vị tính của nguyên phụ liệu
  const unitOf = (materialId) => materialById.get(id(materialId))?.unit || '';

  // Tổng theo loại nguyên phụ liệu và đơn vị, không bao giờ cộng mét với cái.
  const totalsByUnit = new Map();
  // Lấy (hoặc tạo) dòng tổng cho một loại và một đơn vị
  const totalFor = (type, unit) => {
    const key = `${type}:${unit}`;
    if (!totalsByUnit.has(key)) totalsByUnit.set(key, { materialType: type, unit, onHand: 0, reserved: 0, available: 0, pendingPutaway: 0, quarantine: 0, value: 0 });
    return totalsByUnit.get(key);
  };
  let value = 0;
  const stockStatus = { OK: 0, LOW: 0, OUT: 0 };
  const items = materials.map((material) => {
    const onHand = num(material.onHandQty);
    const reserved = num(material.reservedQty);
    const available = Math.max(0, onHand - reserved);
    const moves = movesByMaterial.get(id(material));
    // UC-043, UC-015 - Danh mục, nhà cung cấp, ngưỡng an toàn, tình trạng tồn và nhập / xuất trong kỳ của mã
    const row = { materialCode: material.materialCode, materialName: material.materialName, materialType: material.materialType,
      category: material.category || '', categoryName: categoryName.get(material.category) || material.category || '',
      supplierName: supplierName.get(id(material.supplierId)) || '',
      unit: material.unit, color: material.color || '', onHand, reserved, available,
      pendingPutaway: num(material.pendingPutawayQty), threshold: num(material.safetyStockThreshold),
      stockStatus: stockStatusOf(available, material.safetyStockThreshold), isActive: material.isActive !== false,
      periodIn: Math.round(num(moves?.inbound) * 100) / 100, periodOut: Math.round(num(moves?.outbound) * 100) / 100,
      unitCost: num(material.unitCost), value: onHand * num(material.unitCost) };
    if (row.isActive) stockStatus[row.stockStatus] += 1;
    const total = totalFor(material.materialType, material.unit);
    total.onHand += row.onHand; total.reserved += row.reserved; total.available += row.available;
    total.pendingPutaway += row.pendingPutaway; total.value += row.value;
    value += row.value;
    return row;
  }).sort((a, b) => b.value - a.value);

  // UC-043, UC-015 - Hết hàng (không còn lượng có thể xuất) tách riêng khỏi nhóm dưới ngưỡng an toàn
  const attention = { outOfStock: [], belowSafety: [], aging: [], pendingPutaway: [], pendingCheckOrDefect: [] };
  for (const material of materials) {
    const available = Math.max(0, num(material.onHandQty) - num(material.reservedQty));
    const status = stockStatusOf(available, material.safetyStockThreshold);
    if (material.isActive !== false && status !== 'OK') {
      attention[status === 'OUT' ? 'outOfStock' : 'belowSafety'].push({ materialCode: material.materialCode, materialName: material.materialName,
        unit: material.unit, available, onHand: num(material.onHandQty), reserved: num(material.reservedQty), threshold: num(material.safetyStockThreshold) });
    }
    if (num(material.pendingPutawayQty) > 0) {
      attention.pendingPutaway.push({ code: material.materialCode, name: material.materialName, unit: material.unit,
        quantity: num(material.pendingPutawayQty), source: 'Chờ lên kệ' });
    }
  }
  // Số ngày tối đa một lô được lưu kho trước khi bị coi là tồn lâu (mặc định 180)
  const agingLimitOf = (materialId) => num(materialById.get(id(materialId))?.fifoAgingThresholdDays) || 180;
  const rollRows = rolls.map((roll) => {
    const material = materialById.get(id(roll.rawMaterialId));
    const days = ageDays(roll.fifoInboundTimestamp, now);
    if (roll.status === 'DEFECTIVE') {
      totalFor('FABRIC', material?.unit || 'METER').quarantine += num(roll.currentLengthMeters);
      attention.pendingCheckOrDefect.push({ code: roll.rollBarcode, name: material?.materialName || '', unit: 'm',
        quantity: num(roll.currentLengthMeters), source: 'Cuộn lỗi' });
    } else if (roll.status === 'PENDING_QC') {
      attention.pendingCheckOrDefect.push({ code: roll.rollBarcode, name: material?.materialName || '', unit: 'm',
        quantity: num(roll.currentLengthMeters), source: 'Cuộn chờ kiểm' });
    }
    if (['QC_PASSED', 'IN_STOCK', 'REMNANT_RETURNED'].includes(roll.status) && !roll.putawayConfirmedAt && !roll.locationId) {
      attention.pendingPutaway.push({ code: roll.rollBarcode, name: material?.materialName || '', unit: 'm',
        quantity: num(roll.currentLengthMeters), source: 'Cuộn chưa lên kệ' });
    }
    if (days != null && days > agingLimitOf(roll.rawMaterialId) && num(roll.currentLengthMeters) > 0 && roll.status !== 'DEFECTIVE') {
      attention.aging.push({ code: roll.rollBarcode, name: material?.materialName || '', unit: 'm',
        quantity: num(roll.currentLengthMeters), ageDays: days, limitDays: agingLimitOf(roll.rawMaterialId) });
    }
    return { rollBarcode: roll.rollBarcode, materialCode: material?.materialCode || '', materialName: material?.materialName || '',
      widthCm: num(roll.measuredWidthCm) || num(material?.widthCm), initialMeters: num(roll.initialLengthMeters),
      remainingMeters: num(roll.currentLengthMeters), usedMeters: Math.max(0, num(roll.initialLengthMeters) - num(roll.currentLengthMeters)),
      isRemnant: Boolean(roll.isRemnantRoll), locationCode: locationCodes.get(id(roll.locationId)) || '', status: roll.status, ageDays: days };
  }).sort((a, b) => a.materialCode.localeCompare(b.materialCode) || a.rollBarcode.localeCompare(b.rollBarcode));
  for (const lot of lots) {
    const material = materialById.get(id(lot.rawMaterialId));
    const days = ageDays(lot.fifoInboundTimestamp, now);
    if (lot.status === 'QUARANTINED') {
      totalFor(material?.materialType || 'AUXILIARY', material?.unit || '').quarantine += num(lot.currentQty);
      attention.pendingCheckOrDefect.push({ code: lot.lotBarcode, name: material?.materialName || '', unit: unitOf(lot.rawMaterialId),
        quantity: num(lot.currentQty), source: 'Lô cách ly' });
    }
    if (lot.status === 'PENDING_PUTAWAY') {
      attention.pendingPutaway.push({ code: lot.lotBarcode, name: material?.materialName || '', unit: unitOf(lot.rawMaterialId),
        quantity: num(lot.currentQty), source: 'Lô chưa lên kệ' });
    }
    if (lot.status === 'IN_STOCK' && days != null && days > agingLimitOf(lot.rawMaterialId) && num(lot.currentQty) > 0) {
      attention.aging.push({ code: lot.lotBarcode, name: material?.materialName || '', unit: unitOf(lot.rawMaterialId),
        quantity: num(lot.currentQty), ageDays: days, limitDays: agingLimitOf(lot.rawMaterialId) });
    }
  }

  // UC-043 - B3: sổ lô phụ liệu còn trong kho (FIFO), kèm các ô kệ đang chứa lô
  const lotRows = lots.filter((lot) => num(lot.currentQty) > 0).map((lot) => {
    const material = materialById.get(id(lot.rawMaterialId));
    const placements = placementsByLot.get(id(lot)) || [];
    return { lotBarcode: lot.lotBarcode, supplierLotCode: lot.supplierLotCode || '', materialCode: material?.materialCode || '',
      materialName: material?.materialName || '', unit: material?.unit || '', initialQty: num(lot.initialQty), remainingQty: num(lot.currentQty),
      quality: lot.quality || '', status: lot.status, inboundAt: lot.fifoInboundTimestamp || null, ageDays: ageDays(lot.fifoInboundTimestamp, now),
      locationCodes: placements.map((placement) => locationCodes.get(id(placement.locationId))).filter(Boolean) };
  }).sort((a, b) => a.materialCode.localeCompare(b.materialCode) || new Date(a.inboundAt || 0) - new Date(b.inboundAt || 0));

  // UC-043 - B4: lượng nguyên phụ liệu trên từng ô kệ (tổng theo đơn vị, không cộng mét với cái)
  const byLocation = new Map();
  const place = (locationId, material, quantity) => {
    const code = locationCodes.get(id(locationId));
    if (!code || !material || quantity <= 0) return;
    const entry = byLocation.get(code) || { locationCode: code, pieces: 0, materials: new Set(), quantities: new Map() };
    entry.pieces += 1; entry.materials.add(material.materialCode);
    entry.quantities.set(material.unit, (entry.quantities.get(material.unit) || 0) + quantity);
    byLocation.set(code, entry);
  };
  for (const roll of rolls) place(roll.locationId, materialById.get(id(roll.rawMaterialId)), num(roll.currentLengthMeters));
  for (const lot of lots) {
    for (const placement of placementsByLot.get(id(lot)) || []) place(placement.locationId, materialById.get(id(lot.rawMaterialId)), placement.quantity);
  }
  const locationRowsOut = [...byLocation.values()].map((entry) => ({ locationCode: entry.locationCode, pieces: entry.pieces,
    materialCount: entry.materials.size, materialCodes: [...entry.materials].sort(),
    quantities: [...entry.quantities.entries()].map(([unit, quantity]) => ({ unit, quantity: Math.round(quantity * 100) / 100 })) }))
    .sort((a, b) => a.locationCode.localeCompare(b.locationCode));

  const cuttingByUnit = new Map();
  for (const movement of cutting) {
    const material = materialById.get(id(movement.rawMaterialId));
    const key = `${material?.materialType || 'AUXILIARY'}:${material?.unit || ''}`;
    const entry = cuttingByUnit.get(key) || { materialType: material?.materialType || 'AUXILIARY', unit: material?.unit || '', quantity: 0 };
    entry.quantity += Math.abs(num(movement.quantityChange));
    cuttingByUnit.set(key, entry);
  }

  return {
    overview: { totals: [...totalsByUnit.values()].sort((a, b) => a.materialType.localeCompare(b.materialType)), value,
      materialCount: materials.length, rollCount: rolls.length, remnantRollCount: rolls.filter((roll) => roll.isRemnantRoll).length,
      // UC-043, UC-015 - Số mã đang dùng theo tình trạng tồn và số lô phụ liệu còn trong kho
      stockStatus, lotCount: lotRows.length },
    items, rolls: rollRows, lots: lotRows, byLocation: locationRowsOut, attention,
    // UC-043 - Tổng nhập / xuất trong kỳ theo loại và đơn vị
    period: [...items.reduce((map, row) => {
      if (!row.periodIn && !row.periodOut) return map;
      const key = `${row.materialType}:${row.unit}`;
      const entry = map.get(key) || { materialType: row.materialType, unit: row.unit, inbound: 0, outbound: 0 };
      entry.inbound += row.periodIn; entry.outbound += row.periodOut;
      return map.set(key, entry);
    }, new Map()).values()],
    cutting: { documents: new Set(cutting.map((movement) => id(movement.referenceId))).size, lines: cutting.length,
      byUnit: [...cuttingByUnit.values()] },
  };
}

/* ------------------------------------------------------------------ C. Dùng chung */

async function commonSection(range) {
  const [locations, unplacedUnits, sessions] = await Promise.all([
    WarehouseLocation.find(live).select('locationCode warehouseType status maxCapacity currentOccupancy isFrozenForStocktake isSystemUnplaced layoutBin').lean(),
    ProductUnit.countDocuments({ inventoryStatus: 'AVAILABLE',
      warehouseId: { $in: (await WarehouseLocation.find({ isSystemUnplaced: true }).select('_id').lean()).map((location) => location._id) } }),
    StocktakeSession.find({ ...live, $or: [{ createdAt: { $gte: range.from, $lt: range.to } }, { scheduledAt: { $gte: range.from, $lt: range.to } }] })
      .select('sessionCode name warehouseType status scheduledAt dueAt inspectorId totalDiscrepancyCount createdAt').lean(),
  ]);

  // C1: chỉ tính ô thật (khu đệm "chưa xếp kệ" của hệ thống được báo cáo riêng).
  const bins = locations.filter((location) => !location.isSystemUnplaced);
  const byType = new Map();
  for (const location of bins) {
    const entry = byType.get(location.warehouseType) || { warehouseType: location.warehouseType, total: 0, used: 0, empty: 0,
      full: 0, maintenance: 0, locked: 0, frozen: 0, inactive: 0, capacity: 0, occupancy: 0 };
    const occupancy = num(location.currentOccupancy);
    entry.total += 1;
    if (occupancy > 0) entry.used += 1; else entry.empty += 1;
    if (location.status === 'FULL') entry.full += 1;
    if (location.status === 'MAINTENANCE') entry.maintenance += 1;
    if (location.status === 'LOCKED') entry.locked += 1;
    if (location.status === 'INACTIVE') entry.inactive += 1;
    if (location.isFrozenForStocktake) entry.frozen += 1;
    // Sức chứa chỉ tính cho các ô có giới hạn; khu hàng lỗi được tạo với sức chứa rất lớn.
    if (num(location.maxCapacity) > 0 && num(location.maxCapacity) < 1_000_000) {
      entry.capacity += num(location.maxCapacity); entry.occupancy += occupancy;
    }
    byType.set(location.warehouseType, entry);
  }
  const typeRows = [...byType.values()].map((entry) => ({ ...entry, fillPercent: percent(entry.occupancy, entry.capacity) }));
  const capacity = typeRows.reduce((sum, entry) => sum + entry.capacity, 0);
  const occupancy = typeRows.reduce((sum, entry) => sum + entry.occupancy, 0);

  // C2: các lần kiểm kê trong kỳ, kể cả các lần đếm bị nhân viên kỹ thuật trả về.
  const records = sessions.length ? await StocktakeRecord.find({ sessionId: { $in: sessions.map((session) => session._id) } })
    .select('sessionId itemType skuId rawMaterialId fabricRollId systemSnapshotQty actualScannedQty varianceQty unitCostSnapshot scannedAt').lean() : [];
  const skuPrice = new Map((await Sku.find({ _id: { $in: records.map((record) => record.skuId).filter(Boolean) } })
    .select('retailPrice').lean()).map((sku) => [id(sku), num(sku.retailPrice)]));
  const inspectorName = new Map((await User.find({ _id: { $in: sessions.map((session) => session.inspectorId).filter(Boolean) } })
    .select('fullName').lean()).map((user) => [id(user), user.fullName]));
  // Đơn giá của một dòng kiểm kê và hàm cộng dồn chênh lệch số lượng / giá trị
  const priceOf = (record) => (record.itemType === 'SKU_BATCH' ? skuPrice.get(id(record.skuId)) || 0 : num(record.unitCostSnapshot));
  const tally = (list) => list.reduce((acc, record) => {
    const variance = num(record.varianceQty);
    if (!record.scannedAt && !num(record.actualScannedQty) && variance === 0) acc.notCounted += 1;
    else if (variance === 0) acc.matched += 1;
    else if (variance > 0) { acc.over += 1; acc.overValue += variance * priceOf(record); }
    else { acc.short += 1; acc.shortValue += variance * priceOf(record); }
    return acc;
  }, { lines: list.length, matched: 0, over: 0, short: 0, notCounted: 0, overValue: 0, shortValue: 0 });
  const total = tally(records);

  // C3: các giao dịch nhập xuất đã hoàn tất trong kỳ, gom theo loại.
  const movements = await InventoryTransaction.aggregate([
    { $match: { createdAt: { $gte: range.from, $lt: range.to } } },
    { $group: { _id: { type: '$transactionType', warehouse: '$warehouseType' }, count: { $sum: 1 },
      quantity: { $sum: { $abs: '$quantityChange' } } } },
  ]);

  return {
    locations: { byType: typeRows, total: bins.length, fillPercent: percent(occupancy, capacity), capacity, occupancy,
      unplacedFinishedUnits: unplacedUnits },
    stocktake: {
      sessions: sessions.map((session) => {
        const own = records.filter((record) => id(record.sessionId) === id(session));
        return { sessionCode: session.sessionCode, name: session.name || '', warehouseType: session.warehouseType, status: session.status,
          scheduledAt: session.scheduledAt || session.createdAt, inspector: inspectorName.get(id(session.inspectorId)) || '', ...tally(own) };
      }),
      ...total, matchedPercent: percent(total.matched, total.lines - total.notCounted),
    },
    movements: movements.map((row) => ({ type: row._id.type, label: MOVEMENT_GROUPS[row._id.type] || row._id.type,
      warehouseType: row._id.warehouse, count: row.count, quantity: row.quantity }))
      .sort((a, b) => a.warehouseType.localeCompare(b.warehouseType) || b.count - a.count),
  };
}

/**
 * UC-105 - Tạo toàn bộ số liệu báo cáo cho một khoảng thời gian.
 * @param {{from: Date, to: Date}} range Khoảng nửa mở [from, to) của các số liệu "trong kỳ".
 */
export async function buildWarehouseSnapshot(range) {
  const now = Date.now();
  const [finishedGoods, materials, common] = await Promise.all([
    finishedGoodsSection(range, now), materialsSection(range, now), commonSection(range),
  ]);
  return { schema: REPORT_SCHEMA, generatedAt: new Date(now).toISOString(),
    period: { from: range.from.toISOString(), to: range.to.toISOString() }, finishedGoods, materials, common };
}
