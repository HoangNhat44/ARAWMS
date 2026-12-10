import mongoose from 'mongoose';
import FabricRoll from '../../models/FabricRoll.model.js';
import MaterialStockLot from '../../models/MaterialStockLot.model.js';
import RawMaterial from '../../models/RawMaterial.model.js';
import Supplier from '../../models/Supplier.model.js';
import MaterialInboundPlan from '../../models/MaterialInboundPlan.model.js';
import SupplierContract from '../../models/SupplierContract.model.js';
import MaterialTicket from '../../models/MaterialTicket.model.js';

const ACTIVE_ROLL_STATUSES = ['PENDING_QC', 'QC_PASSED', 'IN_STOCK', 'REMNANT_RETURNED'];
const ACTIVE_LOT_STATUSES = ['PENDING_PUTAWAY', 'IN_STOCK'];

const roundQty = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const roundMoney = (v) => Math.round(Number(v) || 0);

/**
 * Tra cứu bảng đơn giá ký hợp đồng (rawMaterialId -> unitPrice) từ kế hoạch nhập / yêu cầu nhập / hợp đồng.
 */
export async function resolveContractUnitPricesForReceipt(receipt, session = null) {
  const priceMap = new Map();
  const rollPriceMap = new Map();
  if (!receipt) return { contractId: null, priceMap, rollPriceMap };

  let contractId = receipt.contractId || null;
  let inboundPlanId = receipt.inboundPlanId || null;

  if (!contractId && !inboundPlanId && receipt.inboundRequestId) {
    const reqTicket = await MaterialTicket.findById(receipt.inboundRequestId)
      .select('inboundPlanId contractId')
      .session(session)
      .lean();
    if (reqTicket) {
      contractId = reqTicket.contractId || contractId;
      inboundPlanId = reqTicket.inboundPlanId || inboundPlanId;
    }
  }

  if (!contractId && inboundPlanId) {
    const plan = await MaterialInboundPlan.findById(inboundPlanId)
      .select('contractId')
      .session(session)
      .lean();
    if (plan?.contractId) contractId = plan.contractId;
  }

  if (contractId) {
    const contract = await SupplierContract.findById(contractId)
      .select('contractedMaterials.rawMaterialId contractedMaterials.unitPrice contractedMaterials.rollDetails')
      .session(session)
      .lean();
    for (const line of contract?.contractedMaterials || []) {
      const matId = String(line.rawMaterialId || '');
      if (!matId) continue;

      let totalRollMeters = 0;
      let totalRollValue = 0;
      for (const roll of line.rollDetails || []) {
        const rLen = Number(roll.lengthMeters || 0);
        const rPrice = Number(roll.rollPrice || 0);
        const rQty = Math.max(1, Number(roll.rollQty ?? 1) || 1);
        if (rLen > 0 && rPrice > 0) {
          totalRollMeters += rQty * rLen;
          totalRollValue += rQty * rPrice;
          const rCode = String(roll.rollCode || '').trim().toUpperCase();
          if (rCode) {
            rollPriceMap.set(`${matId}:${rCode}`, Math.round((rPrice / rLen) * 100) / 100);
          }
        }
      }

      if (totalRollMeters > 0 && totalRollValue > 0) {
        priceMap.set(matId, Math.round((totalRollValue / totalRollMeters) * 100) / 100);
      } else {
        const price = Number(line.unitPrice);
        if (Number.isFinite(price) && price > 0) {
          priceMap.set(matId, price);
        }
      }
    }
  }

  return { contractId, priceMap, rollPriceMap };
}

/**
 * Tổng hợp chi tiết tồn kho theo từng Nhà cung cấp & Mức giá (FIFO đích danh) từ FabricRoll và MaterialStockLot.
 * Trả về Map<rawMaterialIdStr, summary>.
 */
export async function getMaterialCostBreakdowns(rawMaterialIds = [], session = null) {
  const objectIds = [...new Set(
    (rawMaterialIds || [])
      .map((v) => String(v?._id || v || ''))
      .filter((v) => mongoose.Types.ObjectId.isValid(v))
  )].map((v) => new mongoose.Types.ObjectId(v));

  const result = new Map();
  if (objectIds.length === 0) return result;

  const [rolls, lots] = await Promise.all([
    FabricRoll.find({
      rawMaterialId: { $in: objectIds },
      status: { $in: ACTIVE_ROLL_STATUSES },
      currentLengthMeters: { $gt: 0 },
    })
      .select('rawMaterialId supplierId supplierNameSnapshot contractId currentLengthMeters unitCostPerMeter status')
      .session(session)
      .lean(),
    MaterialStockLot.find({
      rawMaterialId: { $in: objectIds },
      status: { $in: ACTIVE_LOT_STATUSES },
      currentQty: { $gt: 0 },
    })
      .select('rawMaterialId supplierId supplierNameSnapshot currentQty unitCost status')
      .session(session)
      .lean(),
  ]);

  const supplierIdSet = new Set();
  for (const r of rolls) if (r.supplierId) supplierIdSet.add(String(r.supplierId));
  for (const l of lots) if (l.supplierId) supplierIdSet.add(String(l.supplierId));

  const suppliers = supplierIdSet.size > 0
    ? await Supplier.find({ _id: { $in: [...supplierIdSet] } })
      .select('supplierCode supplierName phone')
      .session(session)
      .lean()
    : [];
  const supplierById = new Map(suppliers.map((s) => [String(s._id), s]));

  // Nhóm theo rawMaterialId -> Map<(supplierKey|unitCost), row>
  const perMaterialGroups = new Map();

  const pushEntry = (matId, supplierId, supplierNameSnapshot, qty, unitCostRaw, kind) => {
    const qtyNum = Number(qty) || 0;
    if (qtyNum <= 0) return;

    const unitCost = Number.isFinite(Number(unitCostRaw)) && Number(unitCostRaw) >= 0 ? Number(unitCostRaw) : 0;
    const sIdStr = supplierId ? String(supplierId) : '';
    const supplierDoc = sIdStr ? supplierById.get(sIdStr) : null;
    const supplierName = supplierDoc?.supplierName || supplierNameSnapshot || 'Chưa xác định NCC';
    const supplierCode = supplierDoc?.supplierCode || '';
    const phone = supplierDoc?.phone || '';

    const groupKey = `${sIdStr || supplierName}__${unitCost}`;
    if (!perMaterialGroups.has(matId)) perMaterialGroups.set(matId, new Map());
    const matMap = perMaterialGroups.get(matId);

    if (!matMap.has(groupKey)) {
      matMap.set(groupKey, {
        supplierId: sIdStr || null,
        supplierCode,
        supplierName,
        phone,
        unitCost,
        qty: 0,
        count: 0,
        kind,
        totalValue: 0,
      });
    }
    const row = matMap.get(groupKey);
    row.qty = roundQty(row.qty + qtyNum);
    row.count += 1;
    row.totalValue = roundMoney(row.qty * row.unitCost);
  };

  for (const r of rolls) {
    pushEntry(
      String(r.rawMaterialId),
      r.supplierId,
      r.supplierNameSnapshot,
      r.currentLengthMeters,
      r.unitCostPerMeter,
      'ROLL'
    );
  }
  for (const l of lots) {
    pushEntry(
      String(l.rawMaterialId),
      l.supplierId,
      l.supplierNameSnapshot,
      l.currentQty,
      l.unitCost,
      'LOT'
    );
  }

  for (const [matId, groupMap] of perMaterialGroups.entries()) {
    const costBreakdown = Array.from(groupMap.values()).sort(
      (a, b) => a.unitCost - b.unitCost || a.supplierName.localeCompare(b.supplierName, 'vi')
    );

    const activeSupplierMap = new Map();
    let totalTrackedQty = 0;
    let totalTrackedValue = 0;
    let minUnitCost = null;
    let maxUnitCost = null;

    for (const row of costBreakdown) {
      totalTrackedQty = roundQty(totalTrackedQty + row.qty);
      totalTrackedValue = roundMoney(totalTrackedValue + row.totalValue);

      if (row.unitCost > 0) {
        minUnitCost = minUnitCost === null ? row.unitCost : Math.min(minUnitCost, row.unitCost);
        maxUnitCost = maxUnitCost === null ? row.unitCost : Math.max(maxUnitCost, row.unitCost);
      }

      const supKey = row.supplierId || row.supplierName;
      if (row.supplierName && row.supplierName !== 'Chưa xác định NCC' && !activeSupplierMap.has(supKey)) {
        activeSupplierMap.set(supKey, {
          _id: row.supplierId,
          supplierCode: row.supplierCode,
          supplierName: row.supplierName,
          phone: row.phone,
        });
      }
    }

    const weightedAvgUnitCost = totalTrackedQty > 0 && totalTrackedValue > 0
      ? Math.round(totalTrackedValue / totalTrackedQty)
      : null;

    result.set(matId, {
      costBreakdown,
      activeSuppliers: Array.from(activeSupplierMap.values()),
      totalTrackedQty,
      totalTrackedValue,
      minUnitCost: minUnitCost ?? 0,
      maxUnitCost: maxUnitCost ?? 0,
      weightedAvgUnitCost,
    });
  }

  return result;
}

/**
 * Đồng bộ lại RawMaterial.unitCost bằng giá bình quân gia quyền của các cuộn/lô hiện đang tồn trong kho.
 * Giúp mọi màn hình cũ đọc RawMaterial.unitCost luôn khớp với định giá đích danh theo cuộn/lô.
 */
export async function syncRawMaterialUnitCost(rawMaterialId, session = null) {
  const matIdStr = String(rawMaterialId?._id || rawMaterialId || '');
  if (!mongoose.Types.ObjectId.isValid(matIdStr)) return null;

  const map = await getMaterialCostBreakdowns([matIdStr], session);
  const summary = map.get(matIdStr);
  if (!summary || summary.weightedAvgUnitCost === null || summary.weightedAvgUnitCost <= 0) {
    return null;
  }

  await RawMaterial.updateOne(
    { _id: matIdStr },
    { $set: { unitCost: summary.weightedAvgUnitCost } },
    { session }
  );
  return summary.weightedAvgUnitCost;
}
