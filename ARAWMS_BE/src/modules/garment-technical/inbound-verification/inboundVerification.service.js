/*
 * File: inboundVerification.service.js
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06 (Updated 2026-11-09)
 * Description: Business logic for Garment Technician (KCS) to verify MaterialInboundPlans from Accounting and request raw material inbound to Warehouse Manager.
 *              Maintains 1 plan per row in list view, with full batch breakdown for multi-delivery inspection.
 */
import mongoose from 'mongoose';
import MaterialInboundPlan from '../../../models/MaterialInboundPlan.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import Supplier from '../../../models/Supplier.model.js';
import SupplierContract from '../../../models/SupplierContract.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { createNotification } from '../../notifications/notification.service.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';
import GarmentLot from '../../../models/GarmentLot.model.js';
import { buildLotQrValue, generateNextLotCode } from '../lot-management/lotManagement.service.js';

// Tells the Warehouse Manager's request list to reload when a technician sends a new request.
const notifyInboundRequestChanged = (ticket, user) => {
  publishRealtime('material-inbound-request:changed',
    { requestId: String(ticket._id), status: ticket.status });
  notifyWorkflow({ actor: user, type: 'INBOUND_REQUEST', priority: 'HIGH',
    roles: { WAREHOUSE_MANAGER: ROLE_PAGES.WAREHOUSE_MANAGER.supplierInbound },
    title: `Yêu cầu nhập NPL mới: ${ticket.ticketCode}`,
    message: `${user?.fullName || 'Nhân viên kỹ thuật'} đã kiểm định KCS và gửi phiếu ${ticket.ticketCode} (${(ticket.receiptLines || []).length} dòng). Cần xác nhận nhập kho.`,
    metadata: { ticketId: String(ticket._id), ticketCode: ticket.ticketCode } });
};

/**
 * Generates sequential RAW_MATERIAL GarmentLots (LOT-NL-xxxxxx + LOT:RM:...) for accepted receipt lines
 * and links lotId/lotCode/qrValue back onto the MaterialTicket for Warehouse Manager QR generation.
 */
const attachLotsToMaterialTicket = async (ticket, user) => {
  const acceptedLines = (ticket.receiptLines || []).filter((line) => Number(line.acceptedQty) > 0);
  if (acceptedLines.length === 0) return [];

  const materialIds = [...new Set(acceptedLines.map((line) => String(line.rawMaterialId)))];
  const [materials, supplier] = await Promise.all([
    RawMaterial.find({ _id: { $in: materialIds } })
      .select('materialCode materialName materialType unit color')
      .lean(),
    ticket.supplierId
      ? Supplier.findById(ticket.supplierId).select('supplierName').lean()
      : null,
  ]);
  const materialMap = new Map(materials.map((m) => [String(m._id), m]));
  const now = new Date();
  const lotPayloads = [];

  for (const line of acceptedLines) {
    const lotCode = await generateNextLotCode('RAW_MATERIAL');
    const qrValue = buildLotQrValue('RAW_MATERIAL', lotCode);
    const mat = materialMap.get(String(line.rawMaterialId));
    line.lotCode = lotCode;
    line.qrValue = qrValue;
    lotPayloads.push({
      line,
      doc: {
        lotCode,
        lotType: 'RAW_MATERIAL',
        qrValue,
        status: 'REQUESTED',
        rawMaterialId: line.rawMaterialId,
        materialCode: mat?.materialCode || '',
        materialName: mat?.materialName || '',
        materialType: mat?.materialType || null,
        unit: mat?.unit || '',
        color: mat?.color || '',
        quantity: Number(line.acceptedQty),
        supplierId: ticket.supplierId || undefined,
        supplierNameSnapshot: supplier?.supplierName || ticket.purchaseSourceName || '',
        inboundPlanId: ticket.inboundPlanId || null,
        contractId: ticket.contractId || null,
        note: line.inspectionNote || ticket.receiptNote || '',
        linkedTicketModel: 'MaterialTicket',
        linkedTicketId: ticket._id,
        linkedTicketCode: ticket.ticketCode,
        requestedAt: now,
        createdByTechId: user?._id,
      },
    });
  }

  const createdLots = await GarmentLot.insertMany(lotPayloads.map((p) => p.doc));
  const lotByCode = new Map(createdLots.map((l) => [l.lotCode, l._id]));
  for (const { line } of lotPayloads) {
    if (line.lotCode && lotByCode.has(line.lotCode)) {
      line.lotId = lotByCode.get(line.lotCode);
    }
  }
  await ticket.save();
  return createdLots;
};

const HIDDEN_CONTRACT_STATUSES = [
  'DRAFT_FRAMEWORK',
  'PENDING_OWNER_APPROVAL',
  'TERMINATED',
  'CANCELLED',
  'SUPERSEDED',
];

/**
 * Returns options for dropdowns (suppliers, materials, contracts, locations)
 */
export const getInboundVerificationOptions = async () => {
  const [suppliers, materials, contracts, locations] = await Promise.all([
    Supplier.find({ isActive: true }).select('supplierCode supplierName phone contactName address').lean(),
    RawMaterial.find({ isActive: true }).select('materialCode materialName materialType category unit color unitCost gsm widthCm imageUrl images').lean(),
    SupplierContract.find({ status: 'ACTIVE' }).select('contractCode title supplierId status').lean(),
    WarehouseLocation.find({ warehouseType: 'RAW_MATERIAL', status: 'ACTIVE' }).select('locationCode barcode zoneCode rackCode shelfCode').lean(),
  ]);

  return { suppliers, materials, contracts, locations };
};

/**
 * List MaterialInboundPlans with filtering and statistics.
 * Each MaterialInboundPlan is returned as exactly 1 row, containing its full batches array.
 * Only displays plans belonging to active/verifiable contracts (hides DRAFT_FRAMEWORK, PENDING_OWNER_APPROVAL, TERMINATED, CANCELLED, SUPERSEDED).
 */
export const listInboundPlans = async (query = {}, user) => {
  const hiddenContractIds = await SupplierContract.find({
    status: { $in: HIDDEN_CONTRACT_STATUSES },
  }).distinct('_id');

  const activeContractBaseFilter = {
    ...(hiddenContractIds.length > 0 ? { contractId: { $nin: hiddenContractIds } } : {}),
    supersededByPlanId: null,
  };

  const dbFilter = { ...activeContractBaseFilter };

  if (query.status && query.status !== 'ALL') {
    dbFilter.status = query.status;
  } else {
    dbFilter.status = { $nin: ['RESOLVED_SUPERSEDED', 'CANCELLED'] };
  }

  if (query.supplierId) {
    dbFilter.supplierId = query.supplierId;
  }

  if (query.search) {
    const s = query.search.trim();
    dbFilter.$or = [
      { planCode: { $regex: s, $options: 'i' } },
      { deliveryNote: { $regex: s, $options: 'i' } },
    ];
  }

  // Count by status for quick stats dashboard (excluding unactivated-contract plans)
  const [totalScheduled, totalInspection, totalVerified, totalDeviation, totalPlans] = await Promise.all([
    MaterialInboundPlan.countDocuments({ ...activeContractBaseFilter, status: 'SCHEDULED' }),
    MaterialInboundPlan.countDocuments({ ...activeContractBaseFilter, status: 'IN_INSPECTION' }),
    MaterialInboundPlan.countDocuments({ ...activeContractBaseFilter, status: 'VERIFIED_MATCHED' }),
    MaterialInboundPlan.countDocuments({ ...activeContractBaseFilter, status: 'DEVIATION_REPORTED' }),
    MaterialInboundPlan.countDocuments({ ...activeContractBaseFilter, status: { $nin: ['RESOLVED_SUPERSEDED', 'CANCELLED'] } }),
  ]);

  const rawPlans = await MaterialInboundPlan.find(dbFilter)
    .populate('supplierId', 'supplierCode supplierName phone contactName')
    .populate('contractId', 'contractCode title status versionNumber isLatestVersion amendmentReason')
    .populate('expectedItems.rawMaterialId', 'materialCode materialName category unit color gsm widthCm unitCost imageUrl images')
    .populate('batches.expectedItems.rawMaterialId', 'materialCode materialName category unit color gsm widthCm unitCost imageUrl images')
    .populate('createdByAccountantId', 'fullName username email')
    .populate('technicianVerification.verifiedByTechId', 'fullName username')
    .populate('batches.technicianVerification.verifiedByTechId', 'fullName username')
    .sort({ scheduledDeliveryDate: -1, createdAt: -1 })
    .lean();

  const plans = rawPlans.map((plan) => {
    const batches = Array.isArray(plan.batches) ? plan.batches : [];
    const totalBatches = batches.length > 0 ? batches.length : (plan.totalBatches || 1);
    const completedBatchesCount = batches.filter(
      (b) => b.status === 'VERIFIED_MATCHED' || b.status === 'DEVIATION_REPORTED'
    ).length;

    return {
      ...plan,
      totalBatches,
      hasMultipleBatches: batches.length > 1,
      completedBatchesCount,
    };
  });

  return {
    plans,
    stats: {
      totalPlans,
      totalScheduled,
      totalInspection,
      totalVerified,
      totalDeviation,
    },
  };
};

/**
 * Get plan details including any created MaterialTickets.
 * Handles both regular planId and compound batch planId (e.g. {planId}_batch_{batchNum}).
 */
export const getInboundPlanDetails = async (planId) => {
  let actualPlanId = planId;
  let batchNum = null;

  if (typeof planId === 'string' && planId.includes('_batch_')) {
    const parts = planId.split('_batch_');
    actualPlanId = parts[0];
    batchNum = Number(parts[1]);
  }

  if (!mongoose.Types.ObjectId.isValid(actualPlanId)) {
    const err = new Error('Mã kế hoạch không hợp lệ');
    err.status = 400;
    throw err;
  }

  const plan = await MaterialInboundPlan.findById(actualPlanId)
    .populate('supplierId', 'supplierCode supplierName phone contactName address')
    .populate('contractId', 'contractCode title status signedAt versionNumber isLatestVersion amendmentReason')
    .populate('expectedItems.rawMaterialId', 'materialCode materialName materialType category unit color gsm widthCm unitCost imageUrl images')
    .populate('batches.expectedItems.rawMaterialId', 'materialCode materialName materialType category unit color gsm widthCm unitCost imageUrl images')
    .populate('deliveryBatches.items.rawMaterialId', 'materialCode materialName unit imageUrl images')
    .populate('createdByAccountantId', 'fullName username email')
    .populate('technicianVerification.verifiedByTechId', 'fullName username')
    .populate('batches.technicianVerification.verifiedByTechId', 'fullName username')
    .lean();

  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch nhập nguyên phụ liệu');
    err.status = 404;
    throw err;
  }

  if (plan.contractId && HIDDEN_CONTRACT_STATUSES.includes(plan.contractId.status)) {
    const err = new Error(
      `Hợp đồng [${plan.contractId.contractCode}] không ở trạng thái hoạt động nên kế hoạch này không hiển thị cho bộ phận kỹ thuật.`
    );
    err.status = 403;
    throw err;
  }

  const relatedTickets = await MaterialTicket.find({ inboundPlanId: actualPlanId })
    .select('ticketCode ticketType status supplierDeliveryCode receivedAt receiptLines createdAt deliveryBatchId receiptNote')
    .populate('receiptLines.rawMaterialId', 'materialCode materialName unit imageUrl images')
    .sort({ createdAt: -1 })
    .lean();

  return {
    ...plan,
    totalBatches: plan.batches?.length || plan.totalBatches || 1,
    hasMultipleBatches: Array.isArray(plan.batches) && plan.batches.length > 1,
    relatedTickets,
  };
};

/**
 * Technician performs physical KCS inspection and submits verification.
 * Supports verifying a specific delivery batch or an entire plan.
 * Transitions status to VERIFIED_MATCHED or DEVIATION_REPORTED,
 * and creates a MaterialTicket (INBOUND_FROM_PLAN) for Warehouse Manager.
 */
export const verifyInboundPlan = async (planId, payload = {}, user) => {
  let actualPlanId = planId;
  let batchNum = payload.batchNumber ? Number(payload.batchNumber) : null;

  if (typeof planId === 'string' && planId.includes('_batch_')) {
    const parts = planId.split('_batch_');
    actualPlanId = parts[0];
    if (!batchNum) {
      batchNum = Number(parts[1]);
    }
  }

  if (!mongoose.Types.ObjectId.isValid(actualPlanId)) {
    const err = new Error('Mã kế hoạch không hợp lệ');
    err.status = 400;
    throw err;
  }

  const plan = await MaterialInboundPlan.findById(actualPlanId);
  if (!plan) {
    const err = new Error('Không tìm thấy kế hoạch nhập nguyên phụ liệu');
    err.status = 404;
    throw err;
  }

  // 1. Kiểm tra trạng thái Kế hoạch: chỉ xem nếu đã thay thế hoặc hủy
  if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status) || plan.supersededByPlanId) {
    const statusText = plan.status === 'RESOLVED_SUPERSEDED' ? 'đã có phiên bản mới thay thế' : 'đã bị hủy';
    const err = new Error(`Kế hoạch [${plan.planCode}] ${statusText}. Kỹ thuật viên chỉ có quyền xem dữ liệu, không thể thực hiện nghiệm thu KCS.`);
    err.status = 400;
    throw err;
  }

  // 2. Kiểm tra trạng thái Hợp đồng: chỉ cho phép nghiệm thu khi hợp đồng đang hoạt động (ACTIVE hoặc DEVIATION_FLAGGED)
  if (plan.contractId) {
    const contract = await SupplierContract.findById(plan.contractId).select('status contractCode versionNumber isLatestVersion');
    if (contract && !['ACTIVE', 'DEVIATION_FLAGGED'].includes(contract.status)) {
      let cMsg = 'chưa được kích hoạt hoạt động';
      if (contract.status === 'DRAFT_FRAMEWORK') cMsg = 'đang ở bản thảo khung (chưa hoạt động)';
      else if (contract.status === 'PENDING_OWNER_APPROVAL') cMsg = 'đang chờ phê duyệt (chưa hoạt động)';
      else if (contract.status === 'SUPERSEDED') cMsg = 'đã có phiên bản mới thay thế';
      else if (contract.status === 'CANCELLED') cMsg = 'đã bị hủy';
      else if (contract.status === 'TERMINATED') cMsg = 'đã chấm dứt hiệu lực';
      else if (contract.status === 'COMPLETED') cMsg = 'đã hoàn tất';
      const err = new Error(`Hợp đồng kinh tế [${contract.contractCode}] ${cMsg}. Kỹ thuật viên không thể thực hiện nghiệm thu KCS.`);
      err.status = 400;
      throw err;
    }
  }

  const {
    verifiedItems = [],
    isMatchedWithPlan = true,
    deviationSummary = '',
    evidenceImages = [],
    supplierDeliveryCode = '',
  } = payload;
  // Khi có sai lệch, chỉ tạo phiếu nếu KTV chủ động yêu cầu (tránh tự sinh phiếu ngoài ý muốn)
  const createInboundRequest = payload.createInboundRequest ?? Boolean(isMatchedWithPlan);

  // Validate required deviationSummary when there is a mismatch
  if (!isMatchedWithPlan && !deviationSummary?.trim()) {
    const err = new Error('Vui lòng nhập lý do và chi tiết sai lệch KCS khi phát hiện sai lệch');
    err.status = 400;
    throw err;
  }

  // Build a map of verified results
  const verifiedMap = new Map();
  verifiedItems.forEach((v) => {
    if (v.rawMaterialId) {
      verifiedMap.set(String(v.rawMaterialId), {
        actualVerifiedPassedQty: Number(v.actualVerifiedPassedQty) || 0,
        actualDefectiveOrShortQty: Number(v.actualDefectiveOrShortQty) || 0,
        defectReason: v.defectReason || '',
      });
    }
  });

  const targetBatch = (batchNum && Array.isArray(plan.batches) && plan.batches.length > 0)
    ? plan.batches.find((b) => Number(b.batchNumber) === batchNum || (payload.batchId && String(b._id) === String(payload.batchId)))
    : null;

  // Chặn xác nhận lặp trên kế hoạch / đợt giao đã nghiệm thu KCS trước đó
  const alreadyVerifiedStatuses = ['VERIFIED_MATCHED', 'DEVIATION_REPORTED', 'COMPLETED'];
  if (targetBatch) {
    if (alreadyVerifiedStatuses.includes(targetBatch.status)) {
      const err = new Error(`Đợt giao #${targetBatch.batchNumber} của kế hoạch [${plan.planCode}] đã được kiểm định KCS (${targetBatch.status}), không thể xác nhận lặp.`);
      err.status = 409;
      throw err;
    }
  } else if (alreadyVerifiedStatuses.includes(plan.status)) {
    const err = new Error(`Kế hoạch [${plan.planCode}] đã được kiểm định KCS (${plan.status}), không thể xác nhận lặp.`);
    err.status = 409;
    throw err;
  }

  // Validation ràng buộc toàn vẹn: số đạt/lỗi không âm và tổng phải bằng đúng kế hoạch
  const itemsToVerify = targetBatch ? targetBatch.expectedItems : plan.expectedItems;
  for (const item of itemsToVerify) {
    const key = String(item.rawMaterialId?._id || item.rawMaterialId);
    if (verifiedMap.has(key)) {
      const v = verifiedMap.get(key);
      const planned = Number(item.plannedQty || 0);
      const passed = Number(v.actualVerifiedPassedQty);
      const defective = Number(v.actualDefectiveOrShortQty);
      const matName = item.materialCodeSnapshot || item.rawMaterialId?.materialName || 'nguyên phụ liệu';
      if (!Number.isFinite(passed) || !Number.isFinite(defective) || passed < 0 || defective < 0) {
        const err = new Error(
          `Mặt hàng [${matName}]: Số lượng đạt chuẩn (${passed}) và số lượng lỗi/thiếu (${defective}) phải là số không âm (>= 0).`
        );
        err.status = 400;
        throw err;
      }
      const total = passed + defective;
      if (total !== planned) {
        const err = new Error(
          `Mặt hàng [${matName}]: Tổng số lượng thực nhận đạt chuẩn (${passed}) cộng với số lượng lỗi/thiếu (${defective}) bằng ${total}, không khớp với số lượng kế hoạch (${planned}). Vui lòng điều chỉnh để tổng đúng bằng số lượng kế hoạch.`
        );
        err.status = 400;
        throw err;
      }
    }
  }

  const now = new Date();
  const complianceStatus = isMatchedWithPlan ? 'MATCHED' : 'MISMATCHED';
  const newStatus = isMatchedWithPlan ? 'VERIFIED_MATCHED' : 'DEVIATION_REPORTED';

  let itemsForTicket = [];

  if (targetBatch) {
    // 1. Cập nhật số lượng kiểm định cho Đợt này
    targetBatch.expectedItems.forEach((item) => {
      const key = String(item.rawMaterialId);
      if (verifiedMap.has(key)) {
        const v = verifiedMap.get(key);
        item.actualVerifiedPassedQty = v.actualVerifiedPassedQty;
        item.actualDefectiveOrShortQty = v.actualDefectiveOrShortQty;
      }
    });

    targetBatch.technicianVerification = {
      verifiedByTechId: user?._id,
      verifiedAt: now,
      isMatchedWithPlan: Boolean(isMatchedWithPlan),
      complianceStatus,
      deviationSummary: deviationSummary?.trim() || '',
      evidenceImages: Array.isArray(evidenceImages) ? evidenceImages : [],
    };
    targetBatch.deliveryComplianceStatus = complianceStatus;
    targetBatch.status = newStatus;

    if (!isMatchedWithPlan) {
      targetBatch.deviationResolution = {
        status: 'UNRESOLVED',
        resolutionNotes: '',
      };
    }

    // 2. Cập nhật tổng dồn lên cấp root document
    plan.expectedItems.forEach((rootItem) => {
      let totalPassed = 0;
      let totalDefect = 0;
      plan.batches.forEach((b) => {
        const bItem = b.expectedItems.find((it) => String(it.rawMaterialId) === String(rootItem.rawMaterialId));
        if (bItem) {
          totalPassed += Number(bItem.actualVerifiedPassedQty || 0);
          totalDefect += Number(bItem.actualDefectiveOrShortQty || 0);
        }
      });
      rootItem.actualVerifiedPassedQty = totalPassed;
      rootItem.actualDefectiveOrShortQty = totalDefect;
    });

    // 3. Cập nhật trạng thái tổng thể của kế hoạch
    if (!isMatchedWithPlan) {
      plan.status = 'DEVIATION_REPORTED';
      plan.deliveryComplianceStatus = 'MISMATCHED';
      plan.technicianVerification = targetBatch.technicianVerification;
    } else {
      const allBatchesCompleted = plan.batches.every(
        (b) => b.status === 'VERIFIED_MATCHED' || (b.batchNumber === batchNum)
      );
      if (allBatchesCompleted) {
        plan.status = 'VERIFIED_MATCHED';
        plan.deliveryComplianceStatus = 'MATCHED';
      } else {
        plan.status = 'IN_INSPECTION';
      }
      plan.technicianVerification = targetBatch.technicianVerification;
    }

    itemsForTicket = targetBatch.expectedItems;
  } else {
    // Không có đợt hoặc kế hoạch 1 đợt đơn lẻ
    plan.expectedItems.forEach((item) => {
      const key = String(item.rawMaterialId);
      if (verifiedMap.has(key)) {
        const v = verifiedMap.get(key);
        item.actualVerifiedPassedQty = v.actualVerifiedPassedQty;
        item.actualDefectiveOrShortQty = v.actualDefectiveOrShortQty;
      }
    });

    plan.technicianVerification = {
      verifiedByTechId: user?._id,
      verifiedAt: now,
      isMatchedWithPlan: Boolean(isMatchedWithPlan),
      complianceStatus,
      deviationSummary: deviationSummary?.trim() || '',
      evidenceImages: Array.isArray(evidenceImages) ? evidenceImages : [],
    };
    plan.deliveryComplianceStatus = complianceStatus;
    plan.status = newStatus;

    itemsForTicket = plan.expectedItems;
  }

  // Cập nhật trạng thái hợp đồng nếu có sai lệch
  if (!isMatchedWithPlan && plan.contractId) {
    await SupplierContract.findByIdAndUpdate(plan.contractId, {
      status: 'DEVIATION_FLAGGED',
    });
  }

  // Gửi thông báo Realtime lên Kế toán nếu có sai lệch
  if (!isMatchedWithPlan) {
    try {
      const [contract, supplier] = await Promise.all([
        plan.contractId ? SupplierContract.findById(plan.contractId).select('contractCode contractTitle').lean() : null,
        plan.supplierId ? Supplier.findById(plan.supplierId).select('supplierName supplierCode').lean() : null,
      ]);

      const contractCodeStr = contract?.contractCode || '—';
      const supplierNameStr = supplier?.supplierName || 'Nhà cung ứng';
      const techNameStr = user?.fullName || user?.name || user?.username || 'Kỹ thuật may KCS';
      const batchNoteStr = targetBatch ? ` (Đợt ${targetBatch.batchNumber}/${plan.batches.length})` : '';

      await createNotification({
        title: `⚠️ Sai lệch giao nhận: ${plan.planCode}${batchNoteStr}`,
        message: `KCS ${techNameStr} đã báo cáo sai lệch khi nghiệm thu kế hoạch ${plan.planCode}${batchNoteStr} (HĐ: ${contractCodeStr} - ${supplierNameStr}). Lý do: ${deviationSummary.trim()}`,
        type: 'CONTRACT_DEVIATION',
        recipientRole: 'WAREHOUSE_ACCOUNTANT',
        targetUrl: `/accountant/contract-deviations?planCode=${encodeURIComponent(plan.planCode)}&planId=${plan._id}`,
        metadata: {
          planId: plan._id,
          planCode: plan.planCode,
          batchNumber: targetBatch ? targetBatch.batchNumber : null,
          contractId: plan.contractId,
          contractCode: contractCodeStr,
          supplierId: plan.supplierId,
          supplierName: supplierNameStr,
          deviationSummary: deviationSummary.trim(),
          verifiedByTechId: user?._id,
          verifiedByTechName: techNameStr,
        },
      });
    } catch (notifErr) {
      console.error('⚠️ [Notification] Lỗi khi tạo thông báo Kế toán:', notifErr.message);
    }
  }

  await plan.save();
  publishRealtime('inbound-plan:changed', { planId: String(plan._id), planCode: plan.planCode, status: plan.status });
  if (isMatchedWithPlan) {
    notifyWorkflow({ actor: user, type: 'QC_INSPECTION',
      roles: { WAREHOUSE_ACCOUNTANT: `${ROLE_PAGES.WAREHOUSE_ACCOUNTANT.inboundPlans}?planCode=${encodeURIComponent(plan.planCode)}` },
      title: `KCS nghiệm thu đạt: ${plan.planCode}${targetBatch ? ` (Đợt ${targetBatch.batchNumber})` : ''}`,
      message: `${user?.fullName || 'Nhân viên kỹ thuật'} đã nghiệm thu kế hoạch ${plan.planCode} khớp với kế hoạch, hàng được chuyển kho nhập.`,
      metadata: { planId: String(plan._id), planCode: plan.planCode } });
  }

  let createdTicket = null;

  // Tạo MaterialTicket cho Quản lý kho nếu KCS yêu cầu
  const hasAcceptedQty = itemsForTicket.some((item) => Number(item.actualVerifiedPassedQty) > 0);

  // Không sinh phiếu rỗng: chỉ tạo khi có ít nhất một dòng đạt KCS
  if (createInboundRequest && hasAcceptedQty) {
    const [planSupplier, planContract] = await Promise.all([
      plan.supplierId ? Supplier.findById(plan.supplierId).select('supplierName').lean() : null,
      plan.contractId ? SupplierContract.findById(plan.contractId).select('contractedMaterials').lean() : null,
    ]);
    const planSupplierName = planSupplier?.supplierName || '';
    const contractMats = Array.isArray(planContract?.contractedMaterials) ? planContract.contractedMaterials : [];

    const ticketCode = await CounterSequence.getNextSequence('MATERIAL_INBOUND_TICKET', 'PNNL', 6);

    const receiptLines = itemsForTicket
      .filter((item) => (item.actualVerifiedPassedQty > 0 || item.actualDefectiveOrShortQty > 0))
      .map((item, idx) => {
        const v = verifiedMap.get(String(item.rawMaterialId)) || {};
        const contractLine = contractMats.find((cm) => String(cm.rawMaterialId) === String(item.rawMaterialId));
        const contractRollPrice = Array.isArray(contractLine?.rollDetails)
          ? Number(contractLine.rollDetails.find((r) => Number(r.rollPrice) > 0)?.rollPrice || 0)
          : 0;
        const sourceRolls = (Array.isArray(item.selectedRolls) && item.selectedRolls.length > 0)
          ? item.selectedRolls
          : (Array.isArray(item.rollDetails) ? item.rollDetails : []);
        const targetAccepted = Math.max(0, Number(item.actualVerifiedPassedQty || 0));
        let remainingAccepted = targetAccepted;
        const mappedRolls = [];
        for (let rIdx = 0; rIdx < sourceRolls.length; rIdx += 1) {
          if (remainingAccepted <= 0) break;
          const r = sourceRolls[rIdx];
          const plannedLen = Math.max(0, Number(r.lengthMeters || 0));
          if (plannedLen <= 0) continue;
          const acceptedLen = rIdx === sourceRolls.length - 1
            ? Math.round(remainingAccepted * 1000) / 1000
            : Math.round(Math.min(plannedLen, remainingAccepted) * 1000) / 1000;
          if (acceptedLen <= 0) continue;
          remainingAccepted = Math.max(0, Math.round((remainingAccepted - acceptedLen) * 1000) / 1000);
          const resolvedRollPrice = Number(r.rollPrice || 0) > 0 ? Number(r.rollPrice) : (contractRollPrice > 0 ? contractRollPrice : undefined);
          mappedRolls.push({
            clientLineId: `ROLL-${idx + 1}-${rIdx + 1}-${Date.now()}`,
            supplierRollCode: r.rollCode || `C-${String(rIdx + 1).padStart(2, '0')}`,
            lengthMeters: acceptedLen,
            rollPrice: resolvedRollPrice,
            quality: 'ACCEPTED',
          });
        }
        return {
          clientLineId: `LINE-${idx + 1}-${Date.now()}`,
          rawMaterialId: item.rawMaterialId,
          supplierId: plan.supplierId || undefined,
          supplierNameSnapshot: planSupplierName,
          unitCost: contractLine?.unitPrice != null ? Number(contractLine.unitPrice) : undefined,
          actualQty: (item.actualVerifiedPassedQty || 0) + (item.actualDefectiveOrShortQty || 0),
          acceptedQty: item.actualVerifiedPassedQty || 0,
          rejectedQty: item.actualDefectiveOrShortQty || 0,
          pendingQty: 0,
          rolls: mappedRolls,
          defectReason: v.defectReason || '',
          inspectedByUserId: user?._id,
          inspectedAt: now,
          inspectionConclusion: isMatchedWithPlan ? 'ĐẠT CHUẨN KCS' : 'KCS XÁC NHẬN CÓ SAI LỆCH',
          inspectionNote: deviationSummary || '',
        };
      });

    const uniqueDeliveryCode = supplierDeliveryCode?.trim()
      ? `${supplierDeliveryCode.trim()}-${Date.now().toString().slice(-4)}`
      : `DELIV-${plan.planCode}${targetBatch ? `-D${targetBatch.batchNumber}` : ''}-${Date.now().toString().slice(-4)}`;

    const batchDesc = targetBatch ? ` (Đợt ${targetBatch.batchNumber}/${plan.batches.length})` : '';

    createdTicket = new MaterialTicket({
      ticketCode,
      ticketType: 'INBOUND_FROM_PLAN',
      inboundPlanId: plan._id,
      deliveryBatchId: targetBatch ? targetBatch._id : undefined,
      supplierId: plan.supplierId,
      contractId: plan.contractId,
      supplierDeliveryCode: uniqueDeliveryCode,
      receiptSource: 'PLAN',
      status: 'READY_TO_CONFIRM',
      receiptNote: `Yêu cầu nhập kho từ KCS theo kế hoạch ${plan.planCode}${batchDesc}. Kỹ thuật viên: ${user?.fullName || user?.username || 'KCS'}. ${deviationSummary ? `Lưu ý: ${deviationSummary}` : ''}`,
      createdByUserId: user?._id,
      createdByManagerId: user?._id,
      receiptLines,
      receivedAt: now,
    });

    await createdTicket.save();
    await attachLotsToMaterialTicket(createdTicket, user);
    notifyInboundRequestChanged(createdTicket, user);
  }

  return {
    plan,
    ticket: createdTicket,
  };
};

/**
 * List all Inbound Requests (MaterialTickets) created by or routed to Warehouse Manager
 */
export const listInboundRequests = async (query = {}, user) => {
  const andConditions = [
    { ticketType: { $in: ['INBOUND_FROM_PLAN', 'INBOUND_REQUEST'] } },
    { isDeleted: { $ne: true } },
  ];

  if (query.status && query.status !== 'ALL') {
    const targetStatus = String(query.status).trim();
    if (targetStatus === 'READY_TO_CONFIRM') {
      andConditions.push({
        $or: [
          { requestStatus: 'PARTIALLY_RECEIVED' },
          {
            $and: [
              { $or: [{ requestStatus: { $exists: false } }, { requestStatus: null }, { requestStatus: '' }] },
              { status: { $in: ['READY_TO_CONFIRM', 'WAITING_RECEIPT', 'PARTIALLY_RECEIVED'] } },
            ],
          },
        ],
      });
    } else {
      andConditions.push({
        $or: [
          { requestStatus: targetStatus },
          {
            $and: [
              { $or: [{ requestStatus: { $exists: false } }, { requestStatus: null }, { requestStatus: '' }] },
              { status: targetStatus },
            ],
          },
        ],
      });
    }
  }

  if (query.search && query.search.trim()) {
    const s = query.search.trim();
    andConditions.push({
      $or: [
        { ticketCode: { $regex: s, $options: 'i' } },
        { supplierDeliveryCode: { $regex: s, $options: 'i' } },
        { purchaseSourceName: { $regex: s, $options: 'i' } },
        { receiptNote: { $regex: s, $options: 'i' } },
        { requestNote: { $regex: s, $options: 'i' } },
      ],
    });
  }

  const filter = { $and: andConditions };

  const tickets = await MaterialTicket.find(filter)
    .populate('supplierId', 'supplierCode supplierName phone')
    .populate('contractId', 'contractCode title')
    .populate('inboundPlanId', 'planCode scheduledDeliveryDate status expectedItems batches')
    .populate('receiptLines.rawMaterialId', 'materialCode materialName materialType unit category color widthCm imageUrl images')
    .populate('requestLines.rawMaterialId', 'materialCode materialName materialType unit category color widthCm imageUrl images')
    .populate('createdByUserId', 'fullName username')
    .populate('paidByUserId', 'fullName username')
    .sort({ createdAt: -1 })
    .lean();

  if (tickets.length > 0) {
    const ticketIds = tickets.map((t) => t._id);
    const rolls = await FabricRoll.find({ inboundTicketId: { $in: ticketIds }, isDeleted: { $ne: true } })
      .populate('locationId', 'locationCode')
      .select('inboundTicketId rawMaterialId rollBarcode initialLengthMeters currentLengthMeters locationId')
      .lean();
    const rollsByKey = new Map();
    for (const roll of rolls) {
      const key = `${String(roll.inboundTicketId)}:${String(roll.rawMaterialId)}`;
      if (!rollsByKey.has(key)) rollsByKey.set(key, []);
      rollsByKey.get(key).push({
        rollBarcode: roll.rollBarcode,
        lengthMeters: roll.initialLengthMeters ?? roll.currentLengthMeters ?? 0,
        locationCode: roll.locationId?.locationCode || '',
      });
    }
    for (const t of tickets) {
      const targetLines = t.receiptLines?.length ? t.receiptLines : (t.requestLines || []);
      for (const line of targetLines) {
        const matId = String(line.rawMaterialId?._id || line.rawMaterialId || '');
        const key = `${String(t._id)}:${matId}`;
        line.fabricRolls = rollsByKey.get(key) || [];
      }
    }
  }

  return tickets;
};

/**
 * Technician creates a non-contract Direct Material Inbound Request to Warehouse Manager
 * and notifies Accountant to create a payment voucher.
 */
export const createDirectInboundRequest = async (payload = {}, user) => {
  const {
    supplierId,
    supplierName,
    supplierDeliveryCode,
    note,
    invoiceImages = [],
    items = [],
  } = payload;

  // Nhà cung cấp: chọn từ danh mục (supplierId) hoặc nhập tên mới (chỉ lưu tên trên phiếu, không tạo hồ sơ NCC).
  let catalogSupplier = null;
  if (supplierId) {
    if (!mongoose.Types.ObjectId.isValid(supplierId)) {
      const err = new Error('Nhà cung cấp không hợp lệ');
      err.status = 400;
      throw err;
    }
    catalogSupplier = await Supplier.findOne({ _id: supplierId, isDeleted: { $ne: true } })
      .select('_id supplierName').lean();
    if (!catalogSupplier) {
      const err = new Error('Nhà cung cấp không tồn tại hoặc đã bị xóa');
      err.status = 400;
      throw err;
    }
  }
  const typedSupplierName = String(supplierName || '').trim().replace(/\s+/g, ' ');
  if (!catalogSupplier && !typedSupplierName) {
    const err = new Error('Vui lòng chọn hoặc nhập Nhà cung cấp');
    err.status = 400;
    throw err;
  }
  if (!catalogSupplier && typedSupplierName.length > 160) {
    const err = new Error('Tên nhà cung cấp tối đa 160 ký tự');
    err.status = 400;
    throw err;
  }
  const supplierNameSnapshot = catalogSupplier?.supplierName || typedSupplierName;

  if (!Array.isArray(items) || !items.length) {
    const err = new Error('Danh sách nguyên phụ liệu không được để trống');
    err.status = 400;
    throw err;
  }

  // Validate ảnh hóa đơn (nếu có)
  const normalizedInvoiceImages = Array.isArray(invoiceImages)
    ? invoiceImages
        .filter((img) => img && typeof img.url === 'string' && img.url.trim())
        .slice(0, 5)
        .map((img) => ({
          url: img.url.trim(),
          publicId: String(img.publicId || '').trim(),
          fileName: String(img.fileName || 'hoa-don.jpg').trim().slice(0, 200),
          uploadedAt: img.uploadedAt ? new Date(img.uploadedAt) : new Date(),
        }))
    : [];

  // Tải danh mục NPL để phân biệt Vải vs Phụ liệu & kiểm tra hợp lệ
  const materialIds = items.map((it) => it?.rawMaterialId).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (materialIds.length !== items.length) {
    const err = new Error('Có dòng nguyên phụ liệu chưa chọn mã hợp lệ.');
    err.status = 400;
    throw err;
  }
  const uniqueIds = [...new Set(materialIds.map(String))];
  if (uniqueIds.length !== items.length) {
    const err = new Error('Không được chọn trùng cùng một nguyên phụ liệu trong phiếu.');
    err.status = 400;
    throw err;
  }

  const dbMaterials = await RawMaterial.find({ _id: { $in: uniqueIds }, isDeleted: { $ne: true } })
    .select('_id materialCode materialName materialType category unit widthCm')
    .lean();
  const matMap = new Map(dbMaterials.map((m) => [String(m._id), m]));

  let totalDirectAmount = 0;
  const receiptLines = [];

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const lineNo = idx + 1;
    const dbMat = matMap.get(String(item.rawMaterialId));
    if (!dbMat) {
      const err = new Error(`Dòng ${lineNo}: Nguyên phụ liệu không tồn tại hoặc đã bị xóa.`);
      err.status = 400;
      throw err;
    }

    const isFabric = dbMat.materialType === 'FABRIC';
    let actualQty = 0;
    let lineSubtotal = 0;
    let unitCost = 0;
    const expandedRolls = [];

    if (isFabric) {
      const rawRollDetails = Array.isArray(item.rollDetails) ? item.rollDetails : [];
      if (!rawRollDetails.length) {
        const err = new Error(`Dòng ${lineNo} (${dbMat.materialName}): Vui lòng khai báo ít nhất 1 dòng cuộn vải.`);
        err.status = 400;
        throw err;
      }
      let rollSeq = 0;
      for (let rIdx = 0; rIdx < rawRollDetails.length; rIdx += 1) {
        const r = rawRollDetails[rIdx];
        const rQty = Math.floor(Number(r.rollQty ?? 1));
        const rLen = Number(r.lengthMeters);
        const rPrice = Math.round(Number(r.rollPrice));
        if (!Number.isInteger(rQty) || rQty < 1 || rQty > 500) {
          const err = new Error(`Dòng ${lineNo} - Cuộn #${rIdx + 1}: Số lượng cuộn phải là số nguyên từ 1 đến 500.`);
          err.status = 400;
          throw err;
        }
        if (!Number.isFinite(rLen) || rLen <= 0) {
          const err = new Error(`Dòng ${lineNo} - Cuộn #${rIdx + 1}: Chiều dài mỗi cuộn phải lớn hơn 0.`);
          err.status = 400;
          throw err;
        }
        if (!Number.isFinite(rPrice) || rPrice <= 0) {
          const err = new Error(`Dòng ${lineNo}: Giá nhập mỗi cuộn vải phải lớn hơn 0 đ.`);
          err.status = 400;
          throw err;
        }

        actualQty += rQty * rLen;
        lineSubtotal += rQty * rPrice;
        for (let copy = 0; copy < rQty; copy += 1) {
          rollSeq += 1;
          expandedRolls.push({
            clientLineId: `ROLL-${lineNo}-${rollSeq}-${Date.now()}`,
            supplierRollCode: `C-${String(rollSeq).padStart(2, '0')}`,
            widthCm: Number(dbMat.widthCm) || 160,
            lengthMeters: rLen,
            rollPrice: rPrice,
            note: String(r.note || '').trim().slice(0, 300),
            quality: 'ACCEPTED',
          });
        }
      }
      unitCost = actualQty > 0 ? Math.round((lineSubtotal / actualQty) * 100) / 100 : 0;
    } else {
      const qty = Number(item.quantity ?? item.acceptedQty ?? item.actualQty);
      const price = Math.round(Number(item.unitPrice ?? item.unitCost));
      if (!Number.isFinite(qty) || qty <= 0) {
        const err = new Error(`Dòng ${lineNo} (${dbMat.materialName}): Số lượng phụ liệu phải lớn hơn 0.`);
        err.status = 400;
        throw err;
      }
      if (!Number.isFinite(price) || price <= 0) {
        const err = new Error(`Dòng ${lineNo} (${dbMat.materialName}): Đơn giá phụ liệu phải lớn hơn 0 đ.`);
        err.status = 400;
        throw err;
      }
      actualQty = qty;
      unitCost = price;
      lineSubtotal = Math.round(qty * price);
    }

    totalDirectAmount += lineSubtotal;

    receiptLines.push({
      clientLineId: `LINE-${lineNo}-${Date.now()}`,
      rawMaterialId: dbMat._id,
      supplierId: catalogSupplier?._id,
      supplierNameSnapshot,
      unitCost,
      actualQty,
      acceptedQty: actualQty,
      rejectedQty: 0,
      pendingQty: 0,
      rolls: expandedRolls,
      inspectedByUserId: user?._id,
      inspectedAt: new Date(),
      inspectionConclusion: 'NHẬP TRỰC TIẾP NGOÀI HỢP ĐỒNG',
    });
  }

  const ticketCode = await CounterSequence.getNextSequence('MATERIAL_INBOUND_TICKET', 'PNNL', 6);
  const uniqueDeliveryCode = supplierDeliveryCode?.trim()
    ? `${supplierDeliveryCode.trim()}-${Date.now().toString().slice(-4)}`
    : `DIRECT-${Date.now()}`;

  const ticket = new MaterialTicket({
    ticketCode,
    ticketType: 'INBOUND_FROM_PLAN',
    supplierId: catalogSupplier?._id,
    purchaseSourceName: catalogSupplier ? undefined : typedSupplierName,
    contractId: undefined,
    inboundPlanId: undefined,
    supplierDeliveryCode: uniqueDeliveryCode,
    receiptSource: 'DIRECT',
    status: 'READY_TO_CONFIRM',
    receiptNote: note?.trim() || `Yêu cầu nhập kho NPL trực tiếp ngoài hợp đồng gửi bởi ${user?.fullName || user?.username || 'Kỹ thuật viên'}`,
    invoiceImages: normalizedInvoiceImages,
    totalDirectAmount,
    directPaymentStatus: 'PENDING_ACCOUNTANT',
    createdByUserId: user?._id,
    createdByManagerId: user?._id,
    receiptLines,
    receivedAt: new Date(),
  });

  await ticket.save();
  await attachLotsToMaterialTicket(ticket, user);
  notifyInboundRequestChanged(ticket, user);

  // Gửi thông báo ưu tiên cao tới Kế toán để lập phiếu chi và đính kèm chứng từ
  notifyWorkflow({
    actor: user,
    type: 'PAYMENT_DUE',
    priority: 'HIGH',
    roles: {
      WAREHOUSE_ACCOUNTANT: `${ROLE_PAGES.WAREHOUSE_ACCOUNTANT.cashFlowVouchers}?tab=direct_inbound_payments&ticketId=${ticket._id}`,
    },
    title: `Yêu cầu lập phiếu chi nhập NPL ngoài HĐ: ${ticket.ticketCode}`,
    message: `${user?.fullName || 'Kỹ thuật viên'} vừa tạo yêu cầu nhập NPL ngoài hợp đồng từ ${supplierNameSnapshot} (${receiptLines.length} loại NPL · Tổng ${totalDirectAmount.toLocaleString('vi-VN')} ₫). Vui lòng kiểm tra hóa đơn và lập phiếu chi.`,
    metadata: {
      ticketId: String(ticket._id),
      ticketCode: ticket.ticketCode,
      totalDirectAmount,
      supplierName: supplierNameSnapshot,
    },
  });

  return ticket;
};
