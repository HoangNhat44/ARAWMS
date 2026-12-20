import { MaterialInboundPlan, SupplierContract, User } from '../../../models/index.js';
import { checkAndAutoTerminateExpiredContracts } from '../contract-workspace/contractWorkspace.service.js';
import { createNotification } from '../../notifications/notification.service.js';

async function resolveAccountantUserId(explicitUserId) {
  if (explicitUserId) return explicitUserId;
  const accountant =
    (await User.findOne({ employeeCode: 'KETOAN' }).select('_id').lean()) ||
    (await User.findOne().select('_id').lean());
  return accountant?._id;
}

/**
 * UC: Lập kế hoạch lịch trình tiếp nhận nguyên phụ liệu - Danh sách
 * Tải kế hoạch kèm hợp đồng, nhà cung cấp và trạng thái KCS. Owner dùng danh sách này để tìm hồ sơ sai lệch theo UC-042.
 */
export const listInboundPlans = async (filters = {}) => {
  const query = {};
  if (filters.contractId) query.contractId = filters.contractId;
  if (filters.supplierId) query.supplierId = filters.supplierId;
  if (filters.status && filters.status !== 'ALL') query.status = filters.status;
  if (filters.search && String(filters.search).trim()) {
    const regex = new RegExp(String(filters.search).trim(), 'i');
    query.planCode = regex;
  }

  return MaterialInboundPlan.find(query)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('technicianVerification.verifiedByTechId', 'fullName email employeeCode')
    .populate('deviationResolution.resolvedByAccountantId', 'fullName email employeeCode')
    .populate('batches.technicianVerification.verifiedByTechId', 'fullName email employeeCode')
    .populate('batches.deviationResolution.resolvedByAccountantId', 'fullName email employeeCode')
    .populate('parentSupersededPlanId', 'planCode versionNumber status scheduledDeliveryDate amendmentReason')
    .populate('rootPlanId', 'planCode versionNumber')
    .sort({ scheduledDeliveryDate: -1, createdAt: -1 });
};

/**
 * UC: Lập kế hoạch lịch trình tiếp nhận nguyên phụ liệu - Chi tiết theo ID
 * UC-042 và UC-044. Tải kế hoạch cụ thể kèm kết quả KCS, người trình báo, đợt giao và thông tin phiên bản.
 */
export const getInboundPlanById = async (planId) => {
  const plan = await MaterialInboundPlan.findById(planId)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('technicianVerification.verifiedByTechId', 'fullName email employeeCode')
    .populate('reportedToOwner.reportedByUserId', 'fullName email employeeCode')
    .populate('parentSupersededPlanId', 'planCode versionNumber status scheduledDeliveryDate amendmentReason')
    .populate('rootPlanId', 'planCode versionNumber');

  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận nguyên liệu');
    err.statusCode = 404;
    throw err;
  }
  return plan;
};

/**
 * Lấy tóm tắt tiến độ các đợt tiếp nhận của một Hợp đồng (Hỗ trợ chia nhiều đợt nhập)
 */
export const getContractInboundSummary = async (contractId) => {
  const contract = await SupplierContract.findById(contractId)
    .populate('supplierId')
    .populate('contractedMaterials.rawMaterialId');
  if (!contract) {
    const err = new Error('Không tìm thấy hợp đồng mua nguyên phụ liệu');
    err.statusCode = 404;
    throw err;
  }

  const existingPlans = await MaterialInboundPlan.find({ contractId })
    .sort({ batchNumber: 1, scheduledDeliveryDate: 1 })
    .populate('expectedItems.rawMaterialId')
    .populate('createdByAccountantId', 'fullName email employeeCode');

  const materialSummaries = (contract.contractedMaterials || []).map((mat) => {
    const rawIdStr = String(mat.rawMaterialId?._id || mat.rawMaterialId);
    let totalScheduledQty = 0;
    existingPlans.forEach((plan) => {
      if (plan.status !== 'CANCELLED') {
        const item = (plan.expectedItems || []).find(
          (i) => String(i.rawMaterialId?._id || i.rawMaterialId) === rawIdStr
        );
        if (item) {
          totalScheduledQty += Number(item.plannedQty || 0);
        }
      }
    });

    const contractedQty = Number(mat.contractedQty || 0);
    const remainingQty = Math.max(0, contractedQty - totalScheduledQty);
    const scheduledPercentage =
      contractedQty > 0
        ? Number(((totalScheduledQty / contractedQty) * 100).toFixed(2))
        : 0;

    return {
      rawMaterialId: rawIdStr,
      materialCode: mat.materialCodeSnapshot || mat.rawMaterialId?.materialCode || 'NVL',
      materialName: mat.materialNameSnapshot || mat.rawMaterialId?.materialName || '',
      unit: mat.unitSnapshot || mat.rawMaterialId?.unit || 'METER',
      contractedQty,
      rollCount: mat.rollCount || (mat.rollDetails?.length || 0),
      rollDetails: mat.rollDetails || [],
      totalScheduledQty,
      remainingQty,
      scheduledPercentage,
    };
  });

  const nextBatchNumber = existingPlans.length + 1;

  return {
    contract: {
      _id: contract._id,
      contractCode: contract.contractCode,
      contractTitle: contract.contractTitle,
      status: contract.status,
      effectiveFrom: contract.effectiveFrom,
      effectiveTo: contract.effectiveTo,
      supplier: contract.supplierId,
      contractedMaterials: contract.contractedMaterials,
      partialDeliveryAllowed: contract.commercialTerms?.partialDeliveryAllowed !== false,
    },
    existingPlans,
    materialSummaries,
    nextBatchNumber,
    totalExistingPlans: existingPlans.length,
  };
};

/**
 * UC: Lập kế hoạch lịch trình tiếp nhận nguyên phụ liệu - Tạo mới (Hỗ trợ 1 đợt hoặc nhiều đợt)
 */
export const scheduleInboundPlan = async (payload, currentUserId) => {
  await checkAndAutoTerminateExpiredContracts();
  const contract = await SupplierContract.findById(payload.contractId);
  if (!contract) {
    const err = new Error('Không tìm thấy hợp đồng mua nguyên phụ liệu');
    err.statusCode = 404;
    throw err;
  }

  if (contract.status !== 'ACTIVE') {
    const err = new Error(
      `Chỉ được phép lập kế hoạch tiếp nhận cho hợp đồng đang có hiệu lực (ACTIVE). Hợp đồng ${contract.contractCode} hiện đang ở trạng thái "${contract.status}".`
    );
    err.statusCode = 400;
    throw err;
  }

  // Quy tắc cốt lõi: 1 Hợp đồng chỉ được có 1 kế hoạch nhập hàng và các version của nó
  const existingPlanForContract = await MaterialInboundPlan.findOne({
    contractId: contract._id,
    status: { $ne: 'CANCELLED' },
  });
  if (existingPlanForContract) {
    const err = new Error(
      `Hợp đồng [${contract.contractCode}] này đã có kế hoạch nhập hàng (${existingPlanForContract.planCode}). Mỗi hợp đồng chỉ được có 1 kế hoạch nhập và các phiên bản của nó. Vui lòng tạo phiên bản mới (v...) cho kế hoạch hiện tại.`
    );
    err.statusCode = 400;
    throw err;
  }

  const accountantId = await resolveAccountantUserId(currentUserId);
  const totalExistingPlans = await MaterialInboundPlan.countDocuments();
  const planCode = payload.planCode
    ? String(payload.planCode).trim().toUpperCase()
    : `KH-NHAP-${String(totalExistingPlans + 1).padStart(3, '0')}`;

  const existing = await MaterialInboundPlan.findOne({ planCode });
  if (existing) {
    const err = new Error(`Mã kế hoạch tiếp nhận ${planCode} đã tồn tại trong hệ thống.`);
    err.statusCode = 409;
    throw err;
  }

  // Chuẩn hóa danh sách các đợt giao hàng (batches) — bỏ qua các đợt có tổng số lượng = 0
  let normalizedBatches = [];
  if (Array.isArray(payload.batches) && payload.batches.length > 0) {
    const sumQty = (b) =>
      (Array.isArray(b?.expectedItems) ? b.expectedItems : []).reduce(
        (sum, it) => sum + (Number(it?.plannedQty) || 0),
        0
      );
    const effectiveBatches = payload.batches.filter((b) => sumQty(b) > 0);
    const pruned = effectiveBatches.length !== payload.batches.length;
    const totalEffectiveQty = effectiveBatches.reduce((sum, b) => sum + sumQty(b), 0);

    normalizedBatches = effectiveBatches.map((b, bIdx) => {
      const batchNo = bIdx + 1;
      const totalCount = effectiveBatches.length;
      const thisQty = sumQty(b);
      const computedPct =
        totalEffectiveQty > 0
          ? Number(((thisQty / totalEffectiveQty) * 100).toFixed(1))
          : Number((100 / totalCount).toFixed(1));
      const rawTitle = String(b.batchTitle || '').trim();
      const batchTitle =
        !rawTitle || (pruned && /^Đợt\s+\d+\/\d+/i.test(rawTitle))
          ? `Đợt ${batchNo}/${totalCount}: Tiếp nhận nguyên liệu`
          : rawTitle;
      return {
        batchNumber: batchNo,
        batchTitle,
        batchPercentage: pruned ? computedPct : Number(b.batchPercentage || computedPct),
        scheduledDeliveryDate: new Date(b.scheduledDeliveryDate),
        status: 'SCHEDULED',
        notes: b.notes || '',
        expectedItems: (b.expectedItems || []).map((item) => {
          const contractMat = (contract.contractedMaterials || []).find(
            (cm) => String(cm.rawMaterialId?._id || cm.rawMaterialId) === String(item.rawMaterialId)
          );
          const rolls = (Array.isArray(item.rollDetails) && item.rollDetails.length > 0)
            ? item.rollDetails
            : (Array.isArray(item.selectedRolls) ? item.selectedRolls : []);
          return {
            rawMaterialId: item.rawMaterialId,
            plannedQty: Number(item.plannedQty || 0),
            unitSnapshot: item.unit || item.unitSnapshot || contractMat?.unitSnapshot || 'METER',
            rollCount: rolls.length || Number(item.rollCount || 0),
            rollDetails: rolls,
            selectedRolls: rolls,
            actualVerifiedPassedQty: 0,
            actualDefectiveOrShortQty: 0,
          };
        }),
      };
    });
  }

  // Tổng hợp expectedItems cho toàn bộ kế hoạch (tổng các đợt)
  const aggregatedItemsMap = new Map();
  if (normalizedBatches.length > 0) {
    normalizedBatches.forEach((batch) => {
      batch.expectedItems.forEach((it) => {
        const idStr = String(it.rawMaterialId);
        if (!aggregatedItemsMap.has(idStr)) {
          aggregatedItemsMap.set(idStr, {
            rawMaterialId: it.rawMaterialId,
            plannedQty: it.plannedQty,
            unitSnapshot: it.unitSnapshot,
            rollCount: it.rollCount || 0,
            rollDetails: it.rollDetails || it.selectedRolls || [],
            selectedRolls: it.selectedRolls || it.rollDetails || [],
            actualVerifiedPassedQty: 0,
            actualDefectiveOrShortQty: 0,
          });
        } else {
          const cur = aggregatedItemsMap.get(idStr);
          cur.plannedQty += it.plannedQty;
          cur.rollCount = (cur.rollCount || 0) + (it.rollCount || 0);
          const newRolls = it.rollDetails || it.selectedRolls || [];
          if (Array.isArray(newRolls) && newRolls.length > 0) {
            cur.rollDetails = [...(cur.rollDetails || []), ...newRolls];
            cur.selectedRolls = [...(cur.selectedRolls || []), ...newRolls];
          }
        }
      });
    });
  } else if (Array.isArray(payload.expectedItems)) {
    payload.expectedItems.forEach((it) => {
      const contractMat = (contract.contractedMaterials || []).find(
        (cm) => String(cm.rawMaterialId?._id || cm.rawMaterialId) === String(it.rawMaterialId)
      );
      aggregatedItemsMap.set(String(it.rawMaterialId), {
        rawMaterialId: it.rawMaterialId,
        plannedQty: Number(it.plannedQty || 0),
        unitSnapshot: it.unit || it.unitSnapshot || contractMat?.unitSnapshot || 'METER',
        actualVerifiedPassedQty: 0,
        actualDefectiveOrShortQty: 0,
      });
    });
  }

  // Đối soát tổng số lượng kế hoạch từng nguyên phụ liệu không được vượt quá số lượng cam kết trên hợp đồng
  const contractedQtyByMat = new Map();
  (contract.contractedMaterials || []).forEach((cm) => {
    const matKey = String(cm.rawMaterialId?._id || cm.rawMaterialId || '');
    if (!matKey) return;
    contractedQtyByMat.set(matKey, (contractedQtyByMat.get(matKey) || 0) + Number(cm.contractedQty || 0));
  });
  for (const [matKey, item] of aggregatedItemsMap.entries()) {
    const allowedQty = contractedQtyByMat.get(matKey);
    if (allowedQty === undefined) {
      const err = new Error('Nguyên phụ liệu trong kế hoạch tiếp nhận không thuộc danh mục cam kết của hợp đồng.');
      err.statusCode = 400;
      throw err;
    }
    if (Number(item.plannedQty || 0) > allowedQty + 0.001) {
      const err = new Error(
        `Tổng số lượng phân bổ (${item.plannedQty}) vượt quá số lượng cam kết trên hợp đồng (${allowedQty}).`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  const rootExpectedItems = Array.from(aggregatedItemsMap.values());
  const firstDeliveryDate = normalizedBatches.length > 0
    ? normalizedBatches[0].scheduledDeliveryDate
    : (payload.scheduledDeliveryDate ? new Date(payload.scheduledDeliveryDate) : new Date());

  const plan = await MaterialInboundPlan.create({
    planCode,
    contractId: contract._id,
    supplierId: contract.supplierId,
    totalBatches: normalizedBatches.length || 1,
    batches: normalizedBatches,
    scheduledDeliveryDate: firstDeliveryDate,
    status: 'SCHEDULED',
    createdByAccountantId: accountantId,
    physicalContractPhotos: Array.isArray(payload.physicalContractPhotos)
      ? payload.physicalContractPhotos
      : [],
    notes: payload.notes || '',
    expectedItems: rootExpectedItems,
    batchNumber: 1,
    batchTitle: normalizedBatches.length > 1 ? `Kế hoạch ${normalizedBatches.length} đợt giao` : 'Tiếp nhận nguyên vật liệu',
    batchPercentage: 100,
  });

  return MaterialInboundPlan.findById(plan._id)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId');
};

export const updateInboundPlanStatus = async (planId, payload) => {
  const plan = await MaterialInboundPlan.findById(planId);
  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận nguyên liệu');
    err.statusCode = 404;
    throw err;
  }

  if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status)) {
    const err = new Error(`Không thể đối chiếu giao nhận trên kế hoạch đã bị thay thế hoặc hủy (${plan.status}).`);
    err.statusCode = 409;
    throw err;
  }

  if (payload.status) {
    plan.status = payload.status;
  }
  if (payload.scheduledDeliveryDate) {
    plan.scheduledDeliveryDate = new Date(payload.scheduledDeliveryDate);
  }
  if (Array.isArray(payload.physicalContractPhotos)) {
    plan.physicalContractPhotos = payload.physicalContractPhotos;
  }
  if (payload.notes !== undefined) {
    plan.notes = payload.notes;
  }
  await plan.save();

  return MaterialInboundPlan.findById(plan._id)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('parentSupersededPlanId')
    .populate('rootPlanId');
};

/**
 * UC: Cập nhật & Tạo Phiên bản mới cho Kế hoạch Tiếp nhận Nguyên phụ liệu (Amend Version)
 * Tương tự cơ chế Versioning của Khung Hợp đồng SupplierContract
 */
export const amendInboundPlanVersion = async (planId, payload, currentUserId) => {
  const origPlan = await MaterialInboundPlan.findById(planId);
  if (!origPlan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận gốc cần điều chỉnh');
    err.statusCode = 404;
    throw err;
  }

  const contractId = payload.contractId || origPlan.contractId;
  const contract = await SupplierContract.findById(contractId);
  if (!contract) {
    const err = new Error('Không tìm thấy hợp đồng mua nguyên phụ liệu liên kết');
    err.statusCode = 404;
    throw err;
  }

  if (contract.status !== 'ACTIVE') {
    const err = new Error(
      `Chỉ được phép lập/cập nhật kế hoạch tiếp nhận cho hợp đồng đang có hiệu lực (ACTIVE). Hợp đồng ${contract.contractCode} hiện đang ở trạng thái "${contract.status}".`
    );
    err.statusCode = 400;
    throw err;
  }

  const accountantId = await resolveAccountantUserId(currentUserId);

  // Xác định root plan và số version tiếp theo
  const rootId = origPlan.rootPlanId || origPlan._id;
  const familyPlans = await MaterialInboundPlan.find({
    $or: [{ _id: rootId }, { rootPlanId: rootId }],
  });
  const maxVer = familyPlans.reduce(
    (max, p) => Math.max(max, Number(p.versionNumber) || 1),
    1
  );
  const nextVer = maxVer + 1;

  const rootPlan =
    familyPlans.find((p) => String(p._id) === String(rootId)) || origPlan;
  const baseCode = (rootPlan.planCode || origPlan.planCode || 'KH-NHAP-001').replace(
    /-V\d+$/i,
    ''
  );
  const nextCode = `${baseCode}-V${nextVer}`;

  // Chuẩn hóa danh sách các đợt giao hàng (batches) — bỏ qua các đợt có tổng số lượng = 0
  let normalizedBatches = [];
  if (Array.isArray(payload.batches) && payload.batches.length > 0) {
    const sumQty = (b) =>
      (Array.isArray(b?.expectedItems) ? b.expectedItems : []).reduce(
        (sum, it) => sum + (Number(it?.plannedQty) || 0),
        0
      );
    const effectiveBatches = payload.batches.filter((b) => sumQty(b) > 0);
    const pruned = effectiveBatches.length !== payload.batches.length;
    const totalEffectiveQty = effectiveBatches.reduce((sum, b) => sum + sumQty(b), 0);

    normalizedBatches = effectiveBatches.map((b, bIdx) => {
      const batchNo = bIdx + 1;
      const totalCount = effectiveBatches.length;
      const thisQty = sumQty(b);
      const computedPct =
        totalEffectiveQty > 0
          ? Number(((thisQty / totalEffectiveQty) * 100).toFixed(1))
          : Number((100 / totalCount).toFixed(1));
      const rawTitle = String(b.batchTitle || '').trim();
      const batchTitle =
        !rawTitle || (pruned && /^Đợt\s+\d+\/\d+/i.test(rawTitle))
          ? `Đợt ${batchNo}/${totalCount}: Tiếp nhận nguyên liệu (v${nextVer})`
          : rawTitle;
      return {
        batchNumber: batchNo,
        batchTitle,
        batchPercentage: pruned ? computedPct : Number(b.batchPercentage || computedPct),
        scheduledDeliveryDate: new Date(b.scheduledDeliveryDate),
        status: 'SCHEDULED',
        notes: b.notes || '',
        expectedItems: (b.expectedItems || []).map((item) => {
          const contractMat = (contract.contractedMaterials || []).find(
            (cm) =>
              String(cm.rawMaterialId?._id || cm.rawMaterialId) ===
              String(item.rawMaterialId)
          );
          const rolls = (Array.isArray(item.rollDetails) && item.rollDetails.length > 0)
            ? item.rollDetails
            : (Array.isArray(item.selectedRolls) ? item.selectedRolls : []);
          return {
            rawMaterialId: item.rawMaterialId,
            plannedQty: Number(item.plannedQty || 0),
            unitSnapshot:
              item.unit ||
              item.unitSnapshot ||
              contractMat?.unitSnapshot ||
              'METER',
            rollCount: rolls.length || Number(item.rollCount || 0),
            rollDetails: rolls,
            selectedRolls: rolls,
            actualVerifiedPassedQty: 0,
            actualDefectiveOrShortQty: 0,
          };
        }),
      };
    });
  }

  // Tổng hợp expectedItems cho toàn bộ kế hoạch (tổng các đợt)
  const aggregatedItemsMap = new Map();
  if (normalizedBatches.length > 0) {
    normalizedBatches.forEach((batch) => {
      batch.expectedItems.forEach((it) => {
        const idStr = String(it.rawMaterialId);
        if (!aggregatedItemsMap.has(idStr)) {
          aggregatedItemsMap.set(idStr, {
            rawMaterialId: it.rawMaterialId,
            plannedQty: it.plannedQty,
            unitSnapshot: it.unitSnapshot,
            rollCount: it.rollCount || 0,
            rollDetails: it.rollDetails || it.selectedRolls || [],
            selectedRolls: it.selectedRolls || it.rollDetails || [],
            actualVerifiedPassedQty: 0,
            actualDefectiveOrShortQty: 0,
          });
        } else {
          const cur = aggregatedItemsMap.get(idStr);
          cur.plannedQty += it.plannedQty;
          cur.rollCount = (cur.rollCount || 0) + (it.rollCount || 0);
          const newRolls = it.rollDetails || it.selectedRolls || [];
          if (Array.isArray(newRolls) && newRolls.length > 0) {
            cur.rollDetails = [...(cur.rollDetails || []), ...newRolls];
            cur.selectedRolls = [...(cur.selectedRolls || []), ...newRolls];
          }
        }
      });
    });
  } else if (Array.isArray(payload.expectedItems)) {
    payload.expectedItems.forEach((it) => {
      const contractMat = (contract.contractedMaterials || []).find(
        (cm) =>
          String(cm.rawMaterialId?._id || cm.rawMaterialId) ===
          String(it.rawMaterialId)
      );
      aggregatedItemsMap.set(String(it.rawMaterialId), {
        rawMaterialId: it.rawMaterialId,
        plannedQty: Number(it.plannedQty || 0),
        unitSnapshot:
          it.unit || it.unitSnapshot || contractMat?.unitSnapshot || 'METER',
        actualVerifiedPassedQty: 0,
        actualDefectiveOrShortQty: 0,
      });
    });
  }

  // Đối soát tổng số lượng kế hoạch từng nguyên phụ liệu không được vượt quá số lượng cam kết trên hợp đồng
  const contractedQtyByMat = new Map();
  (contract.contractedMaterials || []).forEach((cm) => {
    const matKey = String(cm.rawMaterialId?._id || cm.rawMaterialId || '');
    if (!matKey) return;
    contractedQtyByMat.set(matKey, (contractedQtyByMat.get(matKey) || 0) + Number(cm.contractedQty || 0));
  });
  for (const [matKey, item] of aggregatedItemsMap.entries()) {
    const allowedQty = contractedQtyByMat.get(matKey);
    if (allowedQty === undefined) {
      const err = new Error('Nguyên phụ liệu trong kế hoạch tiếp nhận không thuộc danh mục cam kết của hợp đồng.');
      err.statusCode = 400;
      throw err;
    }
    if (Number(item.plannedQty || 0) > allowedQty + 0.001) {
      const err = new Error(
        `Tổng số lượng phân bổ (${item.plannedQty}) vượt quá số lượng cam kết trên hợp đồng (${allowedQty}).`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  const rootExpectedItems = Array.from(aggregatedItemsMap.values());
  const firstDeliveryDate =
    normalizedBatches.length > 0
      ? normalizedBatches[0].scheduledDeliveryDate
      : payload.scheduledDeliveryDate
      ? new Date(payload.scheduledDeliveryDate)
      : new Date();

  // Tạo bản ghi Kế hoạch phiên bản mới (v2, v3...)
  const newPlan = await MaterialInboundPlan.create({
    planCode: nextCode,
    contractId: contract._id,
    supplierId: contract.supplierId,
    totalBatches: normalizedBatches.length || 1,
    batches: normalizedBatches,
    scheduledDeliveryDate: firstDeliveryDate,
    status: 'SCHEDULED',
    createdByAccountantId: accountantId,
    physicalContractPhotos: Array.isArray(payload.physicalContractPhotos)
      ? payload.physicalContractPhotos
      : origPlan.physicalContractPhotos || [],
    notes: payload.notes !== undefined ? payload.notes : origPlan.notes,
    expectedItems: rootExpectedItems,
    batchNumber: 1,
    batchTitle:
      normalizedBatches.length > 1
        ? `Kế hoạch ${normalizedBatches.length} đợt giao (v${nextVer})`
        : `Tiếp nhận nguyên vật liệu (v${nextVer})`,
    batchPercentage: 100,
    versionNumber: nextVer,
    rootPlanId: rootId,
    parentSupersededPlanId: origPlan._id,
    amendmentReason:
      payload.amendmentReason ||
      'Cập nhật điều chỉnh lịch trình tiếp nhận & phân bổ số lượng các đợt giao',
  });

  // Chuyển toàn bộ các phiên bản cũ trong cùng chuỗi sang trạng thái RESOLVED_SUPERSEDED (Đã được thay thế)
  await MaterialInboundPlan.updateMany(
    {
      _id: { $ne: newPlan._id },
      $or: [{ _id: rootId }, { rootPlanId: rootId }],
      status: { $in: ['SCHEDULED'] },
    },
    {
      $set: { status: 'RESOLVED_SUPERSEDED' },
    }
  );

  return MaterialInboundPlan.findById(newPlan._id)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('parentSupersededPlanId')
    .populate('rootPlanId');
};

/**
 * Lấy lịch sử các phiên bản của một Kế hoạch Tiếp nhận
 */
export const getInboundPlanVersions = async (planId) => {
  const plan = await MaterialInboundPlan.findById(planId);
  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận nguyên liệu');
    err.statusCode = 404;
    throw err;
  }

  if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status)) {
    const err = new Error(`Không thể đối chiếu giao nhận trên kế hoạch đã bị thay thế hoặc hủy (${plan.status}).`);
    err.statusCode = 409;
    throw err;
  }
  const rootId = plan.rootPlanId || plan._id;
  const baseCode = (plan.planCode || '').replace(/-V\d+$/i, '').trim();

  const queryOr = [
    { _id: rootId },
    { rootPlanId: rootId },
  ];
  if (baseCode) {
    queryOr.push({ planCode: new RegExp(`^${baseCode}(-V\\d+)?$`, 'i') });
  }

  if (plan.contractId) {
    const contract = await SupplierContract.findById(plan.contractId).select('rootContractId');
    const contractRootId = contract?.rootContractId || plan.contractId;
    const siblingContracts = await SupplierContract.find({
      $or: [{ _id: contractRootId }, { rootContractId: contractRootId }]
    }).select('_id');
    if (siblingContracts.length > 0) {
      queryOr.push({ contractId: { $in: siblingContracts.map(c => c._id) } });
    }
  }

  return MaterialInboundPlan.find({
    $or: queryOr,
  })
    .sort({ versionNumber: -1, createdAt: -1 })
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('parentSupersededPlanId')
    .populate('rootPlanId');
};

/**
 * Kỹ thuật viên may (Garment Technician) đối soát và ghi nhận kết quả giao nhận
 * - isMatchedWithPlan: true (Đúng kế hoạch) -> status: 'VERIFIED_MATCHED', deliveryComplianceStatus: 'MATCHED'
 * - isMatchedWithPlan: false (Sai kế hoạch) -> status: 'DEVIATION_REPORTED', deliveryComplianceStatus: 'MISMATCHED', deviationResolution.status: 'UNRESOLVED'
 */
export const recordTechnicianVerification = async (planId, payload, currentUserId) => {
  const plan = await MaterialInboundPlan.findById(planId);
  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận nguyên liệu');
    err.statusCode = 404;
    throw err;
  }

  if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status)) {
    const err = new Error(`Không thể đối chiếu giao nhận trên kế hoạch đã bị thay thế hoặc hủy (${plan.status}).`);
    err.statusCode = 409;
    throw err;
  }

  const isMatched =
    payload.isMatchedWithPlan === true ||
    payload.complianceStatus === 'MATCHED' ||
    String(payload.isMatchedWithPlan) === 'true';

  const complianceStatus = isMatched ? 'MATCHED' : 'MISMATCHED';
  const newStatus = isMatched ? 'VERIFIED_MATCHED' : 'DEVIATION_REPORTED';
  const now = new Date();

  // Tìm role Garment Technician nếu có
  let techUserId = currentUserId;
  if (!techUserId) {
    const techUser = await User.findOne({ role: 'GARMENT_TECHNICIAN' }).select('_id').lean();
    techUserId = techUser?._id || (await resolveAccountantUserId(null));
  }

  // Cập nhật đợt giao cụ thể nếu có batchNumber
  const batchNum = Number(payload.batchNumber);
  if (batchNum && Array.isArray(plan.batches) && plan.batches.length > 0) {
    const batch = plan.batches.find((b) => b.batchNumber === batchNum);
    if (batch) {
      batch.deliveryComplianceStatus = complianceStatus;
      batch.status = newStatus;
      batch.technicianVerification = {
        verifiedByTechId: techUserId,
        verifiedAt: now,
        isMatchedWithPlan: isMatched,
        complianceStatus,
        deviationSummary: payload.deviationSummary || '',
        evidenceImages: Array.isArray(payload.evidenceImages) ? payload.evidenceImages : [],
      };
      if (!isMatched) {
        batch.deviationResolution = {
          status: 'UNRESOLVED',
          resolutionNotes: '',
        };
      }
    }
  }

  // Cập nhật mức toàn bộ Kế hoạch
  plan.deliveryComplianceStatus = complianceStatus;
  plan.status = newStatus;
  plan.technicianVerification = {
    verifiedByTechId: techUserId,
    verifiedAt: now,
    isMatchedWithPlan: isMatched,
    complianceStatus,
    deviationSummary: payload.deviationSummary || '',
    evidenceImages: Array.isArray(payload.evidenceImages) ? payload.evidenceImages : [],
  };

  if (!isMatched) {
    plan.deviationResolution = {
      ...(plan.deviationResolution || {}),
      status: 'UNRESOLVED',
    };
  } else {
    plan.deviationResolution = {
      ...(plan.deviationResolution || {}),
      status: 'NONE',
    };
  }

  await plan.save();

  return MaterialInboundPlan.findById(plan._id)
    .populate('contractId')
    .populate('supplierId')
    .populate('createdByAccountantId', 'fullName email employeeCode')
    .populate('expectedItems.rawMaterialId')
    .populate('batches.expectedItems.rawMaterialId')
    .populate('technicianVerification.verifiedByTechId', 'fullName email employeeCode')
    .populate('deviationResolution.resolvedByAccountantId', 'fullName email employeeCode');
};

/**
 * UC-041: Kế toán trình báo sai lệch KCS lên Chủ cửa hàng
 * Ghi người trình báo, thời điểm và ghi chú lên kế hoạch, sau đó thử gửi thông báo điều hướng Owner trực tiếp đến hồ sơ theo UC-041 và UC-042.
 */
export const reportDeviationToOwner = async (planId, currentUserId, notes = '') => {
  const plan = await MaterialInboundPlan.findById(planId)
    .populate('contractId')
    .populate('supplierId');
  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch tiếp nhận nguyên liệu');
    err.statusCode = 404;
    throw err;
  }

  if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status)) {
    const err = new Error(`Không thể gửi báo cáo sai lệch trên kế hoạch đã bị thay thế hoặc hủy (${plan.status}).`);
    err.statusCode = 409;
    throw err;
  }

  const contractCode = plan.contractId?.contractCode || '—';
  const supplierName = plan.supplierId?.supplierName || '—';
  const deviationSummary =
    plan.technicianVerification?.deviationSummary ||
    (plan.batches || []).find((b) => b.technicianVerification?.deviationSummary)?.technicianVerification?.deviationSummary ||
    'Phát hiện sai lệch kiểm định chất lượng/số lượng nguyên vật liệu giao nhận.';

  plan.reportedToOwner = {
    isReported: true,
    reportedAt: new Date(),
    reportedByUserId: currentUserId || null,
    reportNotes: String(notes || '').trim(),
  };
  await plan.save();

  // Thông báo được gửi sau khi lưu hồ sơ để danh sách vẫn có thể đọc báo cáo khi dịch vụ thông báo gặp lỗi.
  try {
    const targetContractId = plan.contractId?._id || plan.contractId;
    await createNotification({
      title: `🚨 Trình báo sai lệch KCS: ${plan.planCode}`,
      message: `Kế hoạch [${plan.planCode}] thuộc hợp đồng [${contractCode}] - NCC "${supplierName}" có sai lệch kiểm định KCS cần Owner phê duyệt hướng xử lý.`,
      type: 'CONTRACT_DEVIATION',
      priority: 'URGENT',
      recipientRole: 'OWNER',
      senderUserId: currentUserId || null,
      senderRole: 'WAREHOUSE_ACCOUNTANT',
      targetUrl: `/owner/deviations/${plan._id}`,
      metadata: {
        planId: plan._id,
        planCode: plan.planCode,
        contractId: targetContractId,
        contractCode,
        supplierName,
        deviationSummary,
        evidenceImages: plan.technicianVerification?.evidenceImages || [],
      },
    });
  } catch (notifErr) {
    console.error('Lỗi gửi thông báo cho Owner:', notifErr.message);
  }

  return plan;
};

export default {
  listInboundPlans,
  getInboundPlanById,
  getContractInboundSummary,
  scheduleInboundPlan,
  updateInboundPlanStatus,
  amendInboundPlanVersion,
  getInboundPlanVersions,
  recordTechnicianVerification,
  reportDeviationToOwner,
};
