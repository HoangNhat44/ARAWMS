/*
 * File: remnantRecovery.service.js
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06
 * Description: Business logic for Garment Technician:
 * 1. Request raw material outbound from Warehouse Manager for cutting.
 * 2. Garment directly performs fabric cutting and measures remnant.
 * 3. Fetches dynamic leftover threshold from DB (SystemSetting); if >= threshold, requests inbound return to warehouse for manager approval.
 */
import mongoose from 'mongoose';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RemnantRecoveryRequest from '../../../models/RemnantRecoveryRequest.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import SystemSetting from '../../../models/SystemSetting.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';

const fail = (ok, message, code = 'INVALID_INPUT', status = 400) => {
  if (!ok) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    throw error;
  }
};

/**
 * Fetch dynamic remnant threshold directly from DB (SystemSetting collection)
 */
export async function getSystemThreshold() {
  const setting =
    (await SystemSetting.findOne({ settingKey: 'GLOBAL_CONFIG' }).lean()) ||
    (await SystemSetting.findOne().lean());

  // Return value directly from DB; fall back to schema default (2.0) if DB collection has no record
  const threshold =
    setting?.defaultFabricLeftoverThresholdMeters != null
      ? Number(setting.defaultFabricLeftoverThresholdMeters)
      : 2.0;

  return {
    thresholdMeters: threshold,
    settingKey: setting?.settingKey || 'GLOBAL_CONFIG',
  };
}

// UC-047 - Trạng thái cây vải đã cất lên kệ, được phép chọn xuất cắt may.
const ISSUABLE_ROLL_STATUSES = ['IN_STOCK', 'REMNANT_RETURNED'];

// UC-047 - Trạng thái phiếu xuất còn mở: cây vải đã chỉ định trong các phiếu này coi như đang được giữ.
const OPEN_OUTBOUND_STATUSES = ['DRAFT', 'WAITING_SCAN', 'WAITING_PICKING', 'PICKING', 'WAITING_DISCREPANCY'];

// Làm tròn 3 chữ số thập phân cho chiều dài / số lượng
const round3 = (value) => Math.round(Number(value || 0) * 1000) / 1000;

/**
 * UC-047 - Lấy tập ID cây vải đang được chỉ định (designatedSources) trong các phiếu xuất còn mở,
 * để một cây vải không bị chọn ở hai yêu cầu xuất khác nhau.
 */
async function getReservedRollIds() {
  const tickets = await MaterialTicket.find({
    isDeleted: { $ne: true },
    status: { $in: OPEN_OUTBOUND_STATUSES },
    'lines.designatedSources.kind': 'ROLL',
  }).select('lines.designatedSources').lean();

  const reserved = new Set();
  tickets.forEach((t) => (t.lines || []).forEach((l) => (l.designatedSources || []).forEach((src) => {
    if (src.kind === 'ROLL' && src.objectId) reserved.add(String(src.objectId));
  })));
  return reserved;
}

/**
 * UC-047 - Danh sách từng cây vải có thể xuất cho các nguyên liệu loại vải:
 * chỉ lấy cây đã cất lên kệ (có vị trí), còn chiều dài khả dụng (đã trừ phần chờ trả NCC)
 * và chưa bị phiếu xuất khác giữ. Trả về Map rawMaterialId -> danh sách cây sắp xếp từ mới nhất đến cũ nhất (theo ngày nhập kho, cùng ngày thì cây tạo sau đứng trước).
 */
async function getIssuableRollsByMaterial(materialIds) {
  if (!materialIds.length) return new Map();
  const [rolls, reserved] = await Promise.all([
    FabricRoll.find({
      rawMaterialId: { $in: materialIds },
      status: { $in: ISSUABLE_ROLL_STATUSES },
      locationId: { $ne: null },
      currentLengthMeters: { $gt: 0 },
      isDeleted: { $ne: true },
    })
      .select('rollBarcode supplierRollCode supplierLotCode rawMaterialId locationId inboundTicketId currentLengthMeters pendingReturnQty measuredWidthCm isRemnantRoll fifoInboundTimestamp status')
      .sort({ fifoInboundTimestamp: -1, _id: -1 })
      .lean(),
    getReservedRollIds(),
  ]);

  // Nạp vị trí kệ để kỹ thuật viên biết cây vải nằm ở đâu
  const locationIds = [...new Set(rolls.map((r) => String(r.locationId)))];
  const locations = await WarehouseLocation.find({ _id: { $in: locationIds } })
    .select('locationCode rackCode rackName')
    .lean();
  const locById = new Map(locations.map((l) => [String(l._id), l]));

  // Gom cây vải còn chọn được theo từng nguyên liệu
  const byMaterial = new Map();
  rolls.forEach((r) => {
    const availableLength = round3((r.currentLengthMeters || 0) - (r.pendingReturnQty || 0));
    if (availableLength <= 0 || reserved.has(String(r._id))) return;
    const loc = locById.get(String(r.locationId));
    const list = byMaterial.get(String(r.rawMaterialId)) || [];
    list.push({
      _id: r._id,
      rollBarcode: r.rollBarcode,
      supplierRollCode: r.supplierRollCode || '',
      supplierLotCode: r.supplierLotCode || '',
      availableLength,
      measuredWidthCm: r.measuredWidthCm || null,
      isRemnantRoll: Boolean(r.isRemnantRoll),
      status: r.status,
      fifoInboundTimestamp: r.fifoInboundTimestamp,
      locationId: r.locationId,
      locationCode: loc?.locationCode || '',
      rackCode: loc?.rackCode || '',
      rackName: loc?.rackName || '',
      inboundTicketId: r.inboundTicketId || null,
    });
    byMaterial.set(String(r.rawMaterialId), list);
  });
  return byMaterial;
}

/**
 * UC-047 - Dữ liệu cho form tạo yêu cầu xuất NPL của kỹ thuật viên:
 * danh sách nguyên phụ liệu kèm tồn khả dụng; với vải kèm danh sách từng cây vải có thể chọn;
 * và ngưỡng vải thừa hiện hành lấy từ cấu hình hệ thống.
 */
export async function getOutboundOptions(user) {
  const [materials, thresholdInfo] = await Promise.all([
    RawMaterial.find({ isActive: true, isDeleted: { $ne: true } })
      .select('materialCode materialName materialType category unit color gsm widthCm onHandQty reservedQty pendingPutawayQty imageUrl images')
      .sort({ materialName: 1 })
      .lean(),
    getSystemThreshold(),
  ]);

  // Lấy danh sách cây vải của các nguyên liệu loại vải
  const fabricIds = materials.filter((m) => m.materialType === 'FABRIC').map((m) => m._id);
  const rollsByMaterial = await getIssuableRollsByMaterial(fabricIds);

  const materialsWithAvailable = materials.map((m) => {
    const available = Math.max(0, (m.onHandQty || 0) - (m.reservedQty || 0) - (m.pendingPutawayQty || 0));
    const result = { ...m, availableQty: round3(available) };
    // Vải: chọn theo từng cây; tồn có thể chọn là tổng chiều dài các cây còn khả dụng
    if (m.materialType === 'FABRIC') {
      result.rolls = rollsByMaterial.get(String(m._id)) || [];
      result.availableRollLength = round3(result.rolls.reduce((sum, r) => sum + r.availableLength, 0));
    }
    return result;
  });

  return {
    materials: materialsWithAvailable,
    threshold: thresholdInfo.thresholdMeters,
  };
}

/**
 * UC-047 - Kỹ thuật viên may tạo yêu cầu xuất nguyên phụ liệu gửi Quản lý kho.
 * Vải: bắt buộc chọn từng cây vải cụ thể (được chọn nhiều cây trong một phiếu); số lượng yêu cầu bằng tổng
 * chiều dài khả dụng của các cây đã chọn, các cây được lưu làm nguồn chỉ định (designatedSources)
 * để Quản lý kho duyệt (UC-058) và nhân viên kho lấy đúng cây (UC-059); kèm số lượng xuất dự kiến
 * của từng cây do kỹ thuật viên nhập và vải thừa dự kiến tự tính theo cây (chiều dài cây - xuất dự kiến).
 * Phụ liệu: nhập số lượng, kho phân bổ lô khi duyệt.
 */
export async function createOutboundRequest(payload, user) {
  // Nạp thông tin nguyên phụ liệu của từng dòng
  const materialIds = payload.lines.map((l) => l.rawMaterialId);
  const foundMaterials = await RawMaterial.find({ _id: { $in: materialIds }, isDeleted: { $ne: true } }).lean();
  const materialMap = new Map(foundMaterials.map((m) => [String(m._id), m]));

  // Mỗi nguyên phụ liệu chỉ nằm trên một dòng (bước duyệt của kho đối chiếu dòng theo nguyên liệu)
  const seenMaterials = new Set();
  payload.lines.forEach((line, idx) => {
    fail(!seenMaterials.has(line.rawMaterialId), `Dòng ${idx + 1}: Nguyên phụ liệu bị trùng với dòng khác, hãy chọn các cây vải trong cùng một dòng.`, 'DUPLICATE_MATERIAL');
    seenMaterials.add(line.rawMaterialId);
  });

  // Danh sách cây vải hiện còn chọn được, dùng để kiểm tra các cây kỹ thuật viên gửi lên
  const fabricIds = foundMaterials.filter((m) => m.materialType === 'FABRIC').map((m) => m._id);
  const rollsByMaterial = await getIssuableRollsByMaterial(fabricIds);

  const lines = payload.lines.map((line, idx) => {
    const mat = materialMap.get(String(line.rawMaterialId));
    fail(mat, `Không tìm thấy nguyên phụ liệu ID ${line.rawMaterialId}`);
    fail(mat.isActive !== false, `Nguyên phụ liệu "${mat.materialName}" (${mat.materialCode}) đã ngừng sử dụng, không thể yêu cầu xuất kho.`, 'MATERIAL_INACTIVE');

    const base = {
      rawMaterialId: mat._id,
      materialCode: mat.materialCode,
      materialName: mat.materialName,
      color: mat.color || '',
      unit: mat.unit,
      specification: mat.widthCm ? `Khổ ${mat.widthCm}cm${mat.gsm ? `, ${mat.gsm}gsm` : ''}` : '',
    };

    // Phụ liệu: giữ số lượng nhập tay, nguồn lấy do kho phân bổ khi duyệt
    if (mat.materialType !== 'FABRIC') {
      fail(Number(line.quantity) > 0, `Dòng ${idx + 1}: Số lượng yêu cầu xuất phải lớn hơn 0.`, 'INVALID_QUANTITY');
      return { ...base, quantity: Number(line.quantity), requestedQuantity: Number(line.quantity), sources: [] };
    }

    // Vải: chuyển các cây đã chọn thành nguồn chỉ định của dòng; mỗi cây xuất nguyên chiều dài khả dụng,
    // kèm số lượng xuất dự kiến của cây (không vượt chiều dài cây) và vải thừa dự kiến = chiều dài cây - dự kiến
    fail(line.rolls.length > 0, `Dòng ${idx + 1}: Vui lòng chọn ít nhất một cây vải "${mat.materialName}" cần xuất.`, 'ROLLS_REQUIRED');
    const issuable = new Map((rollsByMaterial.get(String(mat._id)) || []).map((r) => [String(r._id), r]));
    const designatedSources = line.rolls.map(({ rollId, expectedQuantity }) => {
      const roll = issuable.get(rollId);
      fail(roll, `Dòng ${idx + 1}: Có cây vải không còn khả dụng (đã xuất, chưa lên kệ hoặc đang được giữ cho phiếu khác). Vui lòng tải lại danh sách cây vải.`, 'ROLL_NOT_AVAILABLE', 409);
      const expectedUsage = round3(expectedQuantity);
      fail(expectedUsage > 0 && expectedUsage <= roll.availableLength + 0.0001,
        `Cây vải ${roll.rollBarcode}: số lượng xuất dự kiến (${expectedUsage}) phải lớn hơn 0 và không vượt chiều dài còn của cây (${roll.availableLength}).`,
        'INVALID_EXPECTED_QUANTITY');
      return {
        expectedUsageQty: expectedUsage,
        expectedRemnantQty: round3(Math.max(0, roll.availableLength - expectedUsage)),
        kind: 'ROLL',
        objectId: roll._id,
        barcode: roll.rollBarcode,
        locationId: roll.locationId,
        locationCode: roll.locationCode,
        rackName: roll.rackName,
        rackCode: roll.rackCode,
        materialName: mat.materialName,
        inboundTicketId: roll.inboundTicketId || undefined,
        quantity: roll.availableLength,
      };
    });
    const totalLength = round3(designatedSources.reduce((sum, src) => sum + src.quantity, 0));

    // Tổng dự kiến của dòng = cộng dự kiến từng cây; vải thừa dự kiến của dòng = cộng thừa dự kiến từng cây
    const expectedUsage = round3(designatedSources.reduce((sum, src) => sum + src.expectedUsageQty, 0));
    const expectedRemnant = round3(designatedSources.reduce((sum, src) => sum + src.expectedRemnantQty, 0));

    return {
      ...base,
      quantity: totalLength,
      requestedQuantity: totalLength,
      expectedUsageQty: expectedUsage,
      expectedRemnantQty: expectedRemnant,
      hasDesignatedSources: true,
      designatedSources,
      sources: [],
    };
  });

  const ticketCode = await CounterSequence.getNextSequence('MATERIAL_OUTBOUND_TICKET', 'PXNL', 6);

  const ticket = new MaterialTicket({
    ticketCode,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    warehouseCode: 'KHONPL',
    issueDate: new Date(),
    department: payload.department || 'XƯỞNG MAY',
    recipient: user?.fullName || user?.username || 'Kỹ thuật viên may',
    purpose: payload.purpose || 'Cắt may sản xuất',
    lines,
    status: 'WAITING_SCAN', // Chờ Quản lý kho duyệt và giao việc
    receiptNote: `Yêu cầu xuất nguyên phụ liệu cắt may tạo bởi ${user?.fullName || user?.username || 'KCS'}. ${payload.purpose || ''}`,
    createdByUserId: user?._id,
    createdByManagerId: user?._id,
  });

  await ticket.save();

  // Thông báo realtime và gửi thông báo cho Quản lý kho kèm số cây vải được chỉ định
  const rollCount = lines.reduce((sum, l) => sum + (l.designatedSources?.length || 0), 0);
  publishRealtime('material-outbound:changed', {
    ticketId: ticket._id,
    ticketCode: ticket.ticketCode,
    status: ticket.status,
    action: 'CREATED',
  });
  notifyWorkflow({
    roles: { WAREHOUSE_MANAGER: ROLE_PAGES.WAREHOUSE_MANAGER.outbound },
    title: `Yêu cầu xuất NPL mới: ${ticket.ticketCode}`,
    message: `${user?.fullName || 'Nhân viên kỹ thuật'} yêu cầu xuất ${lines.length} dòng nguyên phụ liệu${rollCount ? ` (${rollCount} cây vải chỉ định)` : ''} (${ticket.purpose}). Cần duyệt và giao nhân viên lấy hàng.`,
    type: 'OUTBOUND_REQUEST', priority: 'HIGH', actor: user,
    metadata: { ticketId: String(ticket._id), ticketCode: ticket.ticketCode },
  });

  return ticket;
}

/**
 * List all outbound requests created by/for Garment
 */
export async function listGarmentOutboundRequests(user, query = {}) {
  const filter = {
    isDeleted: { $ne: true },
    ticketType: { $in: ['OUTBOUND_FOR_CUTTING', 'OUTBOUND_WAREHOUSE'] },
  };

  if (query.status && query.status !== 'ALL') {
    filter.status = query.status;
  }

  if (query.search) {
    const s = String(query.search).trim();
    filter.$or = [
      { ticketCode: { $regex: s, $options: 'i' } },
      { purpose: { $regex: s, $options: 'i' } },
      { recipient: { $regex: s, $options: 'i' } },
    ];
  }

  const tickets = await MaterialTicket.find(filter)
    .populate('createdByUserId', 'fullName employeeCode roleCode')
    .populate('assignedStaffId', 'fullName employeeCode roleCode')
    .populate('confirmedByUserId', 'fullName employeeCode roleCode')
    .populate('lines.rawMaterialId', 'materialCode materialName unit color materialType imageUrl images')
    .sort({ createdAt: -1 })
    .lean();

  // UC-048 - (A) UC-050, UC-051 - Gắn kết quả vải thừa từng cây (phế liệu / yêu cầu nhập lại / phiếu nhập lại PNTH)
  // để kỹ thuật viên thấy phiếu xuất đang chờ chốt cây nào và kết thúc bằng phiếu nhập lại nào
  const remnantRequests = tickets.length
    ? await RemnantRecoveryRequest.find({ outboundTicketId: { $in: tickets.map((t) => t._id) }, isDeleted: { $ne: true } })
      .select('requestCode outboundTicketId sourceBarcode measuredRemnantLengthMeters appliedThresholdMeters status generatedInboundTicketId createdAt')
      .populate('generatedInboundTicketId', 'ticketCode status')
      .sort({ createdAt: 1 })
      .lean()
    : [];
  const byTicket = new Map();
  remnantRequests.forEach((r) => {
    const key = String(r.outboundTicketId);
    byTicket.set(key, [...(byTicket.get(key) || []), r]);
  });

  return tickets.map((t) => ({ ...t, remnantReturns: byTicket.get(String(t._id)) || [] }));
}

/**
 * Get detail of an outbound ticket
 */
export async function getOutboundRequestDetail(ticketId) {
  fail(mongoose.isValidObjectId(ticketId), 'ID phiếu xuất không hợp lệ');

  const ticket = await MaterialTicket.findOne({ _id: ticketId, isDeleted: { $ne: true } })
    .populate('createdByUserId', 'fullName employeeCode roleCode')
    .populate('assignedStaffId', 'fullName employeeCode roleCode')
    .populate('confirmedByUserId', 'fullName employeeCode roleCode')
    .populate('lines.rawMaterialId', 'materialCode materialName unit color materialType imageUrl images')
    .lean();

  fail(ticket, 'Không tìm thấy phiếu xuất', 'TICKET_NOT_FOUND', 404);
  return ticket;
}

/**
 * List all fabric rolls issued to Garment from completed outbound tickets
 * Available for Garment to cut and report remnants.
 */
export async function listIssuedRollsForCutting(user, query = {}) {
  // UC-049 - Phiếu xuất cắt may đã bàn giao: đang chờ chốt vải thừa hoặc đã hoàn tất
  const completedTickets = await MaterialTicket.find({
    ticketType: { $in: ['OUTBOUND_FOR_CUTTING', 'OUTBOUND_WAREHOUSE'] },
    status: { $in: ['WAITING_REMNANT_RETURN', 'COMPLETED'] },
    isDeleted: { $ne: true },
  })
    .sort({ confirmedAt: -1, updatedAt: -1, createdAt: -1 })
    .populate('lines.rawMaterialId', 'materialCode materialName unit color widthCm gsm materialType imageUrl images')
    .populate('items.rawMaterialId', 'materialCode materialName unit color widthCm gsm materialType imageUrl images')
    .lean();

  // Chỉ coi một cây trong phiếu xuất đã ghi nhận vải thừa khi có yêu cầu hợp lệ (không bị hủy/từ chối) gắn đúng phiếu xuất + dòng + cây đó (kể cả trong yêu cầu gom nhiều cây)
  const existingRecoveries = await RemnantRecoveryRequest.find({
    isDeleted: { $ne: true },
    status: { $nin: ['CANCELLED', 'REJECTED'] },
  })
    .select('outboundTicketId originalRollId outboundLineIndex outboundSourceIndex status isMergedReturn mergedSources')
    .lean();

  const isSourceRecovered = (ticketId, rollId, lineIndex, sourceIndex) =>
    existingRecoveries.some((r) => {
      if (r.isMergedReturn && Array.isArray(r.mergedSources) && r.mergedSources.length > 0) {
        return r.mergedSources.some(
          (src) =>
            String(src.outboundTicketId) === String(ticketId) &&
            String(src.rollId) === String(rollId) &&
            (src.outboundLineIndex == null || src.outboundSourceIndex == null ||
              (src.outboundLineIndex === lineIndex && src.outboundSourceIndex === sourceIndex))
        );
      }
      return (
        String(r.outboundTicketId) === String(ticketId) &&
        String(r.originalRollId) === String(rollId) &&
        (r.outboundLineIndex == null || r.outboundSourceIndex == null ||
          (r.outboundLineIndex === lineIndex && r.outboundSourceIndex === sourceIndex))
      );
    });

  const issuedRolls = [];

  for (const ticket of completedTickets) {
    (ticket.items || []).forEach((item, itemIndex) => {
      if (!item.fabricRollId || !item.isScannedCompleted || Number(item.scannedQty) <= 0) return;
      issuedRolls.push({ outboundTicketId: ticket._id, outboundTicketCode: ticket.ticketCode,
        outboundLineIndex: itemIndex, outboundSourceIndex: 0,
        issueDate: ticket.confirmedAt || item.scannedAt || ticket.updatedAt || ticket.createdAt,
        department: ticket.department, recipient: ticket.recipient, purpose: ticket.purpose,
        rollId: item.fabricRollId, rollBarcode: item.rollBarcode,
        rawMaterialId: item.rawMaterialId?._id || item.rawMaterialId,
        materialCode: item.rawMaterialId?.materialCode || '',
        materialName: item.rawMaterialId?.materialName || '',
        color: item.rawMaterialId?.color || '',
        widthCm: item.rawMaterialId?.widthCm ?? null,
        gsm: item.rawMaterialId?.gsm ?? null,
        issuedLengthMeters: item.scannedQty,
        isRecovered: isSourceRecovered(ticket._id, item.fabricRollId, itemIndex, 0),
      });
    });
    (ticket.lines || []).forEach((line, lineIndex) => {
      (line.sources || []).forEach((src, sourceIndex) => {
        if (src.kind === 'ROLL' && src.objectId) {
          const isRecovered = isSourceRecovered(ticket._id, src.objectId, lineIndex, sourceIndex);

          issuedRolls.push({
            outboundTicketId: ticket._id,
            outboundTicketCode: ticket.ticketCode,
            outboundLineIndex: lineIndex,
            outboundSourceIndex: sourceIndex,
            issueDate: ticket.confirmedAt || ticket.updatedAt || ticket.createdAt,
            department: ticket.department,
            recipient: ticket.recipient,
            purpose: ticket.purpose,
            rollId: src.objectId,
            rollBarcode: src.barcode,
            rawMaterialId: line.rawMaterialId?._id || line.rawMaterialId,
            materialCode: line.materialCode || line.rawMaterialId?.materialCode,
            materialName: line.materialName || line.rawMaterialId?.materialName,
            imageUrl: line.rawMaterialId?.imageUrl || '',
            images: Array.isArray(line.rawMaterialId?.images) ? line.rawMaterialId.images : [],
            color: line.color || line.rawMaterialId?.color,
            widthCm: line.rawMaterialId?.widthCm ?? null,
            gsm: line.rawMaterialId?.gsm ?? null,
            issuedLengthMeters: src.quantity,
            isRecovered,
          });
        }
      });
    });
  }

  // Đưa các cuộn vải mới xuất lên trên cùng
  issuedRolls.sort((a, b) => {
    const timeDiff = new Date(b.issueDate || 0).getTime() - new Date(a.issueDate || 0).getTime();
    if (timeDiff !== 0) return timeDiff;
    const ticketDiff = String(b.outboundTicketCode || '').localeCompare(String(a.outboundTicketCode || ''));
    if (ticketDiff !== 0) return ticketDiff;
    return String(b.rollBarcode || '').localeCompare(String(a.rollBarcode || ''));
  });

  // Filter if needed
  if (query.search) {
    const s = String(query.search).trim().toLowerCase();
    return issuedRolls.filter(
      (r) =>
        r.rollBarcode.toLowerCase().includes(s) ||
        r.outboundTicketCode.toLowerCase().includes(s) ||
        (r.materialName && r.materialName.toLowerCase().includes(s))
    );
  }

  return issuedRolls;
}

/**
 * Garment cuts the fabric roll and records measured remnant.
 * Reads threshold directly from DB.
 * If remnant >= threshold: creates new Remnant FabricRoll and creates Inbound Ticket for Warehouse Manager approval.
 * If remnant < threshold: scraps below threshold.
 */
export async function recordCuttingAndRemnant(payload, user) {
  const {
    outboundTicketId,
    rollId,
    consumedCuttingLengthMeters,
    measuredRemnantLengthMeters,
    measuredRemnantWeightKg,
  } = payload;

  fail(mongoose.isValidObjectId(outboundTicketId), 'ID phiếu xuất không hợp lệ');
  fail(mongoose.isValidObjectId(rollId), 'ID cuộn vải không hợp lệ');

  const ticket = await MaterialTicket.findById(outboundTicketId);
  fail(ticket, 'Không tìm thấy phiếu xuất gốc', 'TICKET_NOT_FOUND', 404);

  const roll = await FabricRoll.findById(rollId).populate('rawMaterialId');
  fail(roll, 'Không tìm thấy thông tin cuộn vải', 'ROLL_NOT_FOUND', 404);

  // Check if this roll was already recorded
  const alreadyRecorded = await RemnantRecoveryRequest.findOne({
    originalRollId: roll._id,
    outboundTicketId: ticket._id,
    isDeleted: { $ne: true },
  });
  fail(!alreadyRecorded, `Cuộn vải ${roll.rollBarcode} đã được ghi nhận thu hồi trước đó (Mã: ${alreadyRecorded?.requestCode})`, 'ALREADY_RECORDED');

  // Load dynamic threshold directly from DB
  const thresholdInfo = await getSystemThreshold();
  const threshold = thresholdInfo.thresholdMeters;

  // Determine if remnant is above or below threshold
  const isAboveThreshold = Number(measuredRemnantLengthMeters) >= threshold;

  // Generate request code
  const requestCode = await CounterSequence.getNextSequence('REMNANT_RECOVERY_REQUEST', 'THVL', 6);

  // Find issued length from ticket line sources
  let issuedLengthMeters = 0;
  for (const line of ticket.lines || []) {
    const foundSrc = (line.sources || []).find((s) => String(s.objectId) === String(roll._id));
    if (foundSrc) {
      issuedLengthMeters = foundSrc.quantity;
      break;
    }
  }
  if (!issuedLengthMeters) {
    issuedLengthMeters = Number(consumedCuttingLengthMeters) + Number(measuredRemnantLengthMeters);
  }

  // Create RemnantRecoveryRequest record
  const recovery = new RemnantRecoveryRequest({
    requestCode,
    outboundTicketId: ticket._id,
    originalRollId: roll._id,
    rawMaterialId: roll.rawMaterialId?._id || roll.rawMaterialId,
    technicianId: user?._id,
    issuedLengthMeters,
    consumedCuttingLengthMeters: Number(consumedCuttingLengthMeters),
    measuredRemnantLengthMeters: Number(measuredRemnantLengthMeters),
    measuredRemnantWeightKg: measuredRemnantWeightKg ? Number(measuredRemnantWeightKg) : undefined,
    appliedThresholdMeters: threshold, // from DB!
    status: isAboveThreshold ? 'PENDING_RECEIPT_TICKET' : 'SCRAPPED_BELOW_THRESHOLD',
  });

  let generatedRemnantRoll = null;
  let generatedInboundTicket = null;

  if (isAboveThreshold) {
    // 1. Generate new Remnant Roll in fabric_rolls
    const remnantBarcode = `REM-${roll.rollBarcode || Date.now().toString().slice(-6)}-${Date.now().toString().slice(-3)}`;

    generatedRemnantRoll = await FabricRoll.create({
      rollBarcode: remnantBarcode,
      rawMaterialId: roll.rawMaterialId?._id || roll.rawMaterialId,
      supplierId: roll.supplierId,
      contractId: roll.contractId,
      isRemnantRoll: true,
      parentRollId: roll._id,
      initialLengthMeters: Number(measuredRemnantLengthMeters),
      currentLengthMeters: Number(measuredRemnantLengthMeters),
      initialWeightKg: measuredRemnantWeightKg ? Number(measuredRemnantWeightKg) : undefined,
      currentWeightKg: measuredRemnantWeightKg ? Number(measuredRemnantWeightKg) : undefined,
      unitCostPerMeter: roll.unitCostPerMeter || 0,
      status: 'PENDING_QC', // Waiting for warehouse manager to approve & putaway
      fifoInboundTimestamp: new Date(),
    });

    // 2. Đồng bộ dùng chung đúng mã yêu cầu vải thừa gốc (THVL-...) giữa Kỹ thuật may và Quản lý kho
    let inboundTicketCode = String(recovery.requestCode || requestCode || '').trim();
    if (inboundTicketCode) {
      const taken = await MaterialTicket.exists({ ticketCode: inboundTicketCode });
      if (taken) {
        let attempt = 1;
        while (attempt <= 99) {
          const candidate = `${inboundTicketCode}-N${attempt}`;
          if (!(await MaterialTicket.exists({ ticketCode: candidate }))) {
            inboundTicketCode = candidate;
            break;
          }
          attempt += 1;
        }
      }
    }
    if (!inboundTicketCode) {
      inboundTicketCode = await CounterSequence.getNextSequence('REMNANT_RECOVERY_REQUEST', 'THVL', 6);
    }

    generatedInboundTicket = await MaterialTicket.create({
      ticketCode: inboundTicketCode,
      ticketType: 'INBOUND_FROM_REMNANT',
      receiptSource: 'DIRECT',
      status: 'READY_TO_CONFIRM', // Waiting for Warehouse Manager approval
      remnantRequestId: recovery._id,
      parentOutboundTicketId: ticket._id,
      receiptNote: `Nhập lại vải thừa sau cắt may từ phiếu xuất ${ticket.ticketCode} (Cuộn gốc: ${roll.rollBarcode}). Kỹ thuật viên may bàn giao: ${user?.fullName || user?.username || 'KCS'}. Vải thừa đo được: ${measuredRemnantLengthMeters}m (Ngưỡng hệ thống: ${threshold}m).`,
      createdByUserId: user?._id,
      createdByManagerId: user?._id,
      receiptLines: [
        {
          clientLineId: `LINE-REM-${Date.now()}`,
          rawMaterialId: roll.rawMaterialId?._id || roll.rawMaterialId,
          actualQty: Number(measuredRemnantLengthMeters),
          acceptedQty: Number(measuredRemnantLengthMeters),
          rejectedQty: 0,
          pendingQty: 0,
          inspectionConclusion: 'VẢI THỪA ĐẠT NGƯỠNG TÁI SỬ DỤNG',
          inspectionNote: `Thu hồi từ cuộn ${roll.rollBarcode}, độ dài ${measuredRemnantLengthMeters}m.`,
          rolls: [
            {
              clientLineId: `ROLL-REM-${Date.now()}`,
              supplierRollCode: remnantBarcode,
              lotCode: remnantBarcode,
              widthCm: roll.measuredWidthCm || 150,
              lengthMeters: Number(measuredRemnantLengthMeters),
              weightKg: measuredRemnantWeightKg ? Number(measuredRemnantWeightKg) : undefined,
              quality: 'ACCEPTED',
            },
          ],
        },
      ],
      receivedAt: new Date(),
    });

    // Link generated ids to recovery
    recovery.generatedRemnantRollId = generatedRemnantRoll._id;
    recovery.generatedInboundTicketId = generatedInboundTicket._id;
  }

  await recovery.save();

  return {
    recovery,
    remnantRoll: generatedRemnantRoll,
    inboundTicket: generatedInboundTicket,
    threshold,
    isAboveThreshold,
    message: isAboveThreshold
      ? `Vải thừa đo được ${measuredRemnantLengthMeters}m (≥ ngưỡng ${threshold}m). Đã sinh mã cuộn vải thừa "${generatedRemnantRoll?.rollBarcode}" và tạo phiếu yêu cầu nhập lại kho "${generatedInboundTicket?.ticketCode}" gửi Quản lý kho phê duyệt.`
      : `Vải thừa đo được ${measuredRemnantLengthMeters}m (< ngưỡng ${threshold}m). Đã ghi nhận là phế liệu/vụn cắt, không nhập kho.`,
  };
}

/**
 * List history of remnant recovery records
 */
export async function listRemnantRecoveryHistory(user, query = {}) {
  const filter = { isDeleted: { $ne: true } };

  if (query.status && query.status !== 'ALL') {
    filter.status = query.status;
  }

  const recoveries = await RemnantRecoveryRequest.find(filter)
    .populate('outboundTicketId', 'ticketCode department recipient purpose')
    .populate('originalRollId', 'rollBarcode initialLengthMeters')
    .populate('rawMaterialId', 'materialCode materialName unit color widthCm gsm imageUrl images')
    .populate('technicianId', 'fullName employeeCode')
    .populate('generatedRemnantRollId', 'rollBarcode currentLengthMeters status')
    .populate('generatedInboundTicketId', 'ticketCode status')
    .sort({ createdAt: -1 })
    .lean();

  return recoveries;
}

