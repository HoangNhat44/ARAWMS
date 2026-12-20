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

  const [rolls, lots, activeContracts] = await Promise.all([
    FabricRoll.find({
      rawMaterialId: { $in: objectIds },
      isDeleted: { $ne: true },
    })
      .select('rawMaterialId supplierId supplierNameSnapshot contractId currentLengthMeters unitCostPerMeter status fifoInboundTimestamp createdAt')
      .session(session)
      .lean(),
    MaterialStockLot.find({
      rawMaterialId: { $in: objectIds },
      isDeleted: { $ne: true },
    })
      .select('rawMaterialId supplierId supplierNameSnapshot currentQty unitCost status fifoInboundTimestamp createdAt')
      .session(session)
      .lean(),
    SupplierContract.find({
      status: 'ACTIVE',
      'contractedMaterials.rawMaterialId': { $in: objectIds },
    })
      .select('contractCode supplierId signedAt updatedAt createdAt contractedMaterials.rawMaterialId contractedMaterials.unitPrice contractedMaterials.rollDetails')
      .session(session)
      .lean(),
  ]);

  const supplierIdSet = new Set();
  for (const r of rolls) if (r.supplierId) supplierIdSet.add(String(r.supplierId));
  for (const l of lots) if (l.supplierId) supplierIdSet.add(String(l.supplierId));
  for (const c of activeContracts) if (c.supplierId) supplierIdSet.add(String(c.supplierId));

  const suppliers = supplierIdSet.size > 0
    ? await Supplier.find({ _id: { $in: [...supplierIdSet] } })
      .select('supplierCode supplierName phone')
      .session(session)
      .lean()
    : [];
  const supplierById = new Map(suppliers.map((s) => [String(s._id), s]));

  // Nhóm tồn kho thực tế theo rawMaterialId -> Map<(supplierKey|unitCost), row>
  const perMaterialGroups = new Map();
  // Tổng hợp bảng giá & lịch sử theo từng NCC cho từng rawMaterialId
  const perMaterialSuppliers = new Map();

  const ensureSupplierRecord = (matId, supplierId, supplierNameSnapshot) => {
    const sIdStr = supplierId ? String(supplierId) : '';
    const supplierDoc = sIdStr ? supplierById.get(sIdStr) : null;
    const supplierName = supplierDoc?.supplierName || String(supplierNameSnapshot || '').trim();
    if (!sIdStr && !supplierName) return null;
    const resolvedName = supplierName || 'Chưa xác định NCC';
    const supKey = sIdStr || resolvedName;

    if (!perMaterialSuppliers.has(matId)) perMaterialSuppliers.set(matId, new Map());
    const supMap = perMaterialSuppliers.get(matId);
    if (!supMap.has(supKey)) {
      supMap.set(supKey, {
        supplierId: sIdStr || null,
        supplierCode: supplierDoc?.supplierCode || '',
        supplierName: resolvedName,
        phone: supplierDoc?.phone || '',
        inStockQty: 0,
        inStockValue: 0,
        inStockCount: 0,
        inStockUnitCostSet: new Set(),
        contractUnitCost: null,
        contractCode: '',
        contractAt: null,
        lastInboundUnitCost: null,
        lastInboundAt: null,
        lastActivityAt: null,
      });
    }
    return supMap.get(supKey);
  };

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
    const matId = String(r.rawMaterialId);
    const isActiveRoll = ACTIVE_ROLL_STATUSES.includes(r.status) && Number(r.currentLengthMeters || 0) > 0;
    const unitCost = Number.isFinite(Number(r.unitCostPerMeter)) && Number(r.unitCostPerMeter) >= 0 ? Number(r.unitCostPerMeter) : 0;
    const ts = r.fifoInboundTimestamp || r.createdAt || null;

    if (isActiveRoll) {
      pushEntry(matId, r.supplierId, r.supplierNameSnapshot, r.currentLengthMeters, unitCost, 'ROLL');
    }

    const supRec = ensureSupplierRecord(matId, r.supplierId, r.supplierNameSnapshot);
    if (supRec) {
      if (isActiveRoll) {
        supRec.inStockQty = roundQty(supRec.inStockQty + Number(r.currentLengthMeters || 0));
        supRec.inStockValue = roundMoney(supRec.inStockValue + Number(r.currentLengthMeters || 0) * unitCost);
        supRec.inStockCount += 1;
        if (unitCost > 0) supRec.inStockUnitCostSet.add(unitCost);
      }
      if (ts && (!supRec.lastInboundAt || new Date(ts) > new Date(supRec.lastInboundAt))) {
        supRec.lastInboundAt = ts;
        if (unitCost > 0) supRec.lastInboundUnitCost = unitCost;
      } else if (supRec.lastInboundUnitCost === null && unitCost > 0) {
        supRec.lastInboundUnitCost = unitCost;
      }
      if (ts && (!supRec.lastActivityAt || new Date(ts) > new Date(supRec.lastActivityAt))) {
        supRec.lastActivityAt = ts;
      }
    }
  }

  for (const l of lots) {
    const matId = String(l.rawMaterialId);
    const isActiveLot = ACTIVE_LOT_STATUSES.includes(l.status) && Number(l.currentQty || 0) > 0;
    const unitCost = Number.isFinite(Number(l.unitCost)) && Number(l.unitCost) >= 0 ? Number(l.unitCost) : 0;
    const ts = l.fifoInboundTimestamp || l.createdAt || null;

    if (isActiveLot) {
      pushEntry(matId, l.supplierId, l.supplierNameSnapshot, l.currentQty, unitCost, 'LOT');
    }

    const supRec = ensureSupplierRecord(matId, l.supplierId, l.supplierNameSnapshot);
    if (supRec) {
      if (isActiveLot) {
        supRec.inStockQty = roundQty(supRec.inStockQty + Number(l.currentQty || 0));
        supRec.inStockValue = roundMoney(supRec.inStockValue + Number(l.currentQty || 0) * unitCost);
        supRec.inStockCount += 1;
        if (unitCost > 0) supRec.inStockUnitCostSet.add(unitCost);
      }
      if (ts && (!supRec.lastInboundAt || new Date(ts) > new Date(supRec.lastInboundAt))) {
        supRec.lastInboundAt = ts;
        if (unitCost > 0) supRec.lastInboundUnitCost = unitCost;
      } else if (supRec.lastInboundUnitCost === null && unitCost > 0) {
        supRec.lastInboundUnitCost = unitCost;
      }
      if (ts && (!supRec.lastActivityAt || new Date(ts) > new Date(supRec.lastActivityAt))) {
        supRec.lastActivityAt = ts;
      }
    }
  }

  const targetIdSet = new Set(objectIds.map((v) => String(v)));
  for (const contract of activeContracts) {
    const contractTs = contract.signedAt || contract.updatedAt || contract.createdAt || null;
    for (const line of contract.contractedMaterials || []) {
      const matId = String(line.rawMaterialId || '');
      if (!targetIdSet.has(matId)) continue;

      let resolvedPrice = Number(line.unitPrice);
      if (!Number.isFinite(resolvedPrice) || resolvedPrice <= 0) {
        let totalMeters = 0;
        let totalVal = 0;
        for (const rd of line.rollDetails || []) {
          const rLen = Number(rd.lengthMeters || 0);
          const rPrice = Number(rd.rollPrice || 0);
          const rQty = Math.max(1, Number(rd.rollQty ?? 1) || 1);
          if (rLen > 0 && rPrice > 0) {
            totalMeters += rQty * rLen;
            totalVal += rQty * rPrice;
          }
        }
        resolvedPrice = totalMeters > 0 ? Math.round((totalVal / totalMeters) * 100) / 100 : 0;
      }

      const supRec = ensureSupplierRecord(matId, contract.supplierId, '');
      if (supRec) {
        if (!supRec.contractAt || (contractTs && new Date(contractTs) >= new Date(supRec.contractAt))) {
          supRec.contractAt = contractTs;
          supRec.contractCode = contract.contractCode || '';
          if (resolvedPrice > 0) supRec.contractUnitCost = resolvedPrice;
        }
        if (contractTs && (!supRec.lastActivityAt || new Date(contractTs) > new Date(supRec.lastActivityAt))) {
          supRec.lastActivityAt = contractTs;
        }
      }
    }
  }

  const allMatIds = new Set([...perMaterialGroups.keys(), ...perMaterialSuppliers.keys()]);

  for (const matId of allMatIds) {
    const groupMap = perMaterialGroups.get(matId) || new Map();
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

    const supMap = perMaterialSuppliers.get(matId) || new Map();
    const supplierPricing = Array.from(supMap.values())
      .map((s) => {
        const inStockWeightedAvgCost = s.inStockQty > 0 && s.inStockValue > 0
          ? Math.round(s.inStockValue / s.inStockQty)
          : null;
        const inStockUnitCosts = Array.from(s.inStockUnitCostSet).sort((a, b) => a - b);
        const sourceType = s.inStockQty > 0
          ? 'IN_STOCK'
          : (s.contractUnitCost !== null ? 'CONTRACT' : 'HISTORICAL');
        const displayUnitCost = inStockWeightedAvgCost ?? s.contractUnitCost ?? s.lastInboundUnitCost ?? 0;
        return {
          supplierId: s.supplierId,
          supplierCode: s.supplierCode,
          supplierName: s.supplierName,
          phone: s.phone,
          inStockQty: s.inStockQty,
          inStockCount: s.inStockCount,
          inStockWeightedAvgCost,
          inStockUnitCosts,
          contractUnitCost: s.contractUnitCost,
          contractCode: s.contractCode,
          lastInboundUnitCost: s.lastInboundUnitCost,
          lastInboundAt: s.lastInboundAt,
          lastActivityAt: s.lastActivityAt,
          sourceType,
          displayUnitCost,
        };
      })
      .sort((a, b) => {
        const rank = { IN_STOCK: 0, CONTRACT: 1, HISTORICAL: 2 };
        const rDiff = (rank[a.sourceType] ?? 9) - (rank[b.sourceType] ?? 9);
        if (rDiff !== 0) return rDiff;
        const tA = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
        const tB = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
        return tB - tA || a.supplierName.localeCompare(b.supplierName, 'vi');
      });

    // NCC gần nhất (dựa theo thời điểm nhập kho / ký HĐ gần nhất)
    const latestSupplier = [...supplierPricing].sort((a, b) => {
      const tA = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const tB = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      return tB - tA;
    })[0] || null;

    // Fallback khoảng giá tham chiếu khi tồn kho = 0 nhưng có hợp đồng / lịch sử nhập
    if (minUnitCost === null && supplierPricing.length > 0) {
      const refPrices = supplierPricing.map((s) => s.displayUnitCost).filter((p) => p > 0);
      if (refPrices.length > 0) {
        minUnitCost = Math.min(...refPrices);
        maxUnitCost = Math.max(...refPrices);
      }
    }

    result.set(matId, {
      costBreakdown,
      activeSuppliers: Array.from(activeSupplierMap.values()),
      supplierPricing,
      latestSupplier,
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
