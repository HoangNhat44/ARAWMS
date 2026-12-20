import mongoose from 'mongoose';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RemnantRecoveryRequest from '../../../models/RemnantRecoveryRequest.model.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import Supplier from '../../../models/Supplier.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import SystemSetting from '../../../models/SystemSetting.model.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';
import { syncRawMaterialUnitCost } from '../../../common/services/materialCostBreakdown.service.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';

const id = (value) => String(value?._id || value || '');

/** Cập nhật realtime + thông báo cho luồng trả vải thừa giữa Kỹ thuật và Quản lý kho. */
const announceRemnant = (request, step, user, reason = '') => {
  if (!request) return;
  const code = request.requestCode || 'yêu cầu trả vải';
  publishRealtime('remnant-return:changed', { requestId: id(request._id), requestCode: code, status: request.status, step });
  const technician = [{ userId: request.technicianId, role: 'GARMENT_TECHNICIAN', url: ROLE_PAGES.GARMENT_TECHNICIAN.remnant }];
  const manager = { WAREHOUSE_MANAGER: ROLE_PAGES.WAREHOUSE_MANAGER.supplierInbound };
  const metadata = { requestId: id(request._id), requestCode: code, status: request.status };
  const item = {
    SUBMITTED: { roles: manager, title: `Yêu cầu nhập lại vải thừa: ${code}`,
      message: `${user?.fullName || 'Nhân viên kỹ thuật'} gửi trả ${request.measuredRemnantLengthMeters} m vải (${request.sourceBarcode}), chờ kho xác nhận.` },
    NO_RETURN: { roles: manager, title: `Không nhập lại vải thừa: ${code}`, priority: 'HIGH',
      message: `${user?.fullName || 'Nhân viên kỹ thuật'} báo KHÔNG nhập lại ${request.measuredRemnantLengthMeters} m vải thừa (${request.sourceBarcode}). Lý do: ${reason || request.conditionNote || 'Không rõ'}` },
    DISCREPANCY: { users: technician, title: `Kho báo sai lệch vải trả: ${code}`, priority: 'HIGH',
      message: `Quản lý kho báo sai lệch khi nhận vải trả ${code}. Lý do: ${reason}` },
    REJECTED: { users: technician, title: `Kho từ chối vải trả: ${code}`, priority: 'HIGH',
      message: `Quản lý kho đã từ chối yêu cầu nhập lại ${code}.` },
    CANCELLED: { roles: manager, title: `Kỹ thuật hủy yêu cầu trả vải: ${code}`,
      message: `${user?.fullName || 'Nhân viên kỹ thuật'} đã hủy yêu cầu nhập lại ${code}.` },
    CONFIRMED: { users: technician, title: `Kho đã nhận vải trả: ${code}`,
      message: `Quản lý kho đã xác nhận nhập lại ${request.measuredRemnantLengthMeters} m vải của ${code}.` },
  }[step];
  if (item) notifyWorkflow({ type: 'FABRIC_LEFTOVER_EXCEEDED', metadata, actor: user, ...item });
};
const round = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const fail = (ok, message, code = 'INVALID_RETURN', status = 400) => {
  if (!ok) throw Object.assign(new Error(message), { code, status });
};
const pending = ['PENDING_RECEIPT_TICKET', 'WAITING_WAREHOUSE_CONFIRMATION', 'DISCREPANCY_REPORTED'];
const returned = ['WAITING_PUTAWAY_SCAN', 'RESTOCKED'];
const settledWithoutReturn = ['SCRAPPED_BELOW_THRESHOLD', 'NO_RETURN_DAMAGED', 'FULLY_CONSUMED'];
const active = [...pending, ...returned];
// UC-050, UC-051 - Phiếu xuất đã bàn giao (đang chờ chốt vải thừa hoặc đã hoàn tất) mới được ghi nhận vải thừa
const ISSUED_STATUSES = ['WAITING_REMNANT_RETURN', 'COMPLETED'];
const canManage = (user) => user?.roles?.some((role) =>
  ['OWNER', 'ADMIN', 'WAREHOUSE_MANAGER'].includes(role));
const canRequest = (user) => user?.roles?.some((role) =>
  ['OWNER', 'GARMENT_TECHNICIAN'].includes(role)) || user?.roleCode === 'GARMENT_TECHNICIAN';

async function thresholdMeters() {
  const setting = await SystemSetting.findOne({ settingKey: 'GLOBAL_CONFIG' }).lean() ||
    await SystemSetting.findOne().lean();
  return Number(setting?.defaultFabricLeftoverThresholdMeters ?? 2);
}

async function sourceTicket(ticketId, session) {
  fail(mongoose.isValidObjectId(ticketId), 'Phiếu xuất không hợp lệ', 'INVALID_ISSUE');
  const query = MaterialTicket.findById(ticketId);
  if (session) query.session(session);
  const ticket = await query;
  fail(ISSUED_STATUSES.includes(ticket?.status) && (!ticket.ticketType ||
    ['OUTBOUND_FOR_CUTTING', 'OUTBOUND_WAREHOUSE'].includes(ticket.ticketType)),
  'Cây vải chưa có phiếu xuất đã xác nhận', 'ISSUE_NOT_CONFIRMED', 409);
  return ticket;
}

function sourceAt(ticket, rollId, lineIndex, sourceIndex) {
  const matches = [];
  (ticket.lines || []).forEach((line, li) => (line.sources || []).forEach((source, si) => {
    if (source.kind === 'ROLL' && id(source.objectId) === id(rollId))
      matches.push({ line, source, lineIndex: li, sourceIndex: si });
  }));
  // Historical cutting tickets keep confirmed physical scans in items, not lines.sources.
  (ticket.items || []).forEach((item, index) => {
    if (id(item.fabricRollId) === id(rollId) && item.isScannedCompleted &&
        Number(item.scannedQty) > 0) matches.push({
      line: { rawMaterialId: item.rawMaterialId },
      source: { kind: 'ROLL', objectId: item.fabricRollId, barcode: item.rollBarcode,
        quantity: item.scannedQty }, lineIndex: index, sourceIndex: 0,
    });
  });
  const match = lineIndex == null || sourceIndex == null ? matches[0] :
    matches.find((item) => item.lineIndex === Number(lineIndex) &&
      item.sourceIndex === Number(sourceIndex));
  fail(match, 'Cây vải không thuộc dòng xuất đã chọn', 'SOURCE_NOT_IN_ISSUE', 409);
  return match;
}

async function sourceBalance(ticket, roll, lineIndex, sourceIndex, session) {
  const match = sourceAt(ticket, roll._id, lineIndex, sourceIndex);
  fail(match.source.barcode === roll.rollBarcode, 'Barcode cây vải không khớp dòng xuất', 'BARCODE_MISMATCH', 409);
  const query = RemnantRecoveryRequest.find({
    isDeleted: { $ne: true },
    $or: [
      { outboundTicketId: ticket._id, originalRollId: roll._id },
      { mergedSources: { $elemMatch: { outboundTicketId: ticket._id, rollId: roll._id } } },
    ],
  });
  if (session) query.session(session);
  const requests = await query.lean();
  let recorded = 0;
  let waiting = 0;
  let scrapped = false;
  for (const item of requests) {
    if (item.isMergedReturn && Array.isArray(item.mergedSources) && item.mergedSources.length > 0) {
      const matchedSources = item.mergedSources.filter(
        (s) =>
          id(s.outboundTicketId) === id(ticket._id) &&
          id(s.rollId) === id(roll._id) &&
          (s.outboundLineIndex == null || s.outboundSourceIndex == null ||
            (s.outboundLineIndex === match.lineIndex && s.outboundSourceIndex === match.sourceIndex))
      );
      if (matchedSources.length === 0) continue;
      const srcMeters = round(matchedSources.reduce((acc, s) => acc + Number(s.measuredRemnantLengthMeters || 0), 0));
      if (returned.includes(item.status)) recorded = round(recorded + srcMeters);
      else if (pending.includes(item.status)) waiting = round(waiting + srcMeters);
      else if (settledWithoutReturn.includes(item.status)) scrapped = true;
    } else if (
      id(item.outboundTicketId) === id(ticket._id) &&
      id(item.originalRollId) === id(roll._id) &&
      (item.outboundLineIndex == null || item.outboundSourceIndex == null ||
        (item.outboundLineIndex === match.lineIndex && item.outboundSourceIndex === match.sourceIndex))
    ) {
      if (returned.includes(item.status)) recorded = round(recorded + Number(item.measuredRemnantLengthMeters || 0));
      else if (pending.includes(item.status)) waiting = round(waiting + Number(item.measuredRemnantLengthMeters || 0));
      else if (settledWithoutReturn.includes(item.status)) scrapped = true;
    }
  }
  const issued = round(match.source.quantity);
  return { ...match, issued, recorded, waiting,
    available: scrapped ? 0 : round(Math.max(0, issued - recorded - waiting)), scrapped };
}

/**
 * UC-050, UC-051 - Đồng bộ trạng thái phiếu xuất cắt may theo kết quả vải thừa của từng cây đã xuất.
 * Một cây được coi là đã chốt khi: đã chốt phế liệu dưới ngưỡng (kể cả dùng hết 0 m), hoặc đã có phiếu nhập lại
 * vải thừa (kho xác nhận) và không còn yêu cầu trả nào đang chờ. Tất cả cây đã chốt thì phiếu chuyển COMPLETED,
 * còn cây chưa chốt thì giữ WAITING_REMNANT_RETURN. Chỉ áp dụng cho phiếu đang ở WAITING_REMNANT_RETURN
 * (phiếu đã COMPLETED từ trước giữ nguyên).
 */
export async function syncOutboundRemnantStatus(ticketId) {
  if (!ticketId) return null;
  const ticket = await MaterialTicket.findById(ticketId).select('ticketCode ticketType status lines.sources').lean();
  if (!ticket || ticket.status !== 'WAITING_REMNANT_RETURN') return ticket?.status || null;

  const requests = await RemnantRecoveryRequest.find({
    isDeleted: { $ne: true },
    $or: [
      { outboundTicketId: ticket._id },
      { 'mergedSources.outboundTicketId': ticket._id },
    ],
  })
    .select('outboundTicketId originalRollId outboundLineIndex outboundSourceIndex status isMergedReturn mergedSources').lean();

  // Kiểm tra từng cây đã xuất của phiếu
  let allSettled = true;
  (ticket.lines || []).forEach((line, li) => (line.sources || []).forEach((source, si) => {
    if (source.kind !== 'ROLL') return;
    const own = requests.filter((r) => {
      if (r.isMergedReturn && Array.isArray(r.mergedSources) && r.mergedSources.length > 0) {
        return r.mergedSources.some(
          (s) =>
            id(s.outboundTicketId) === id(ticket._id) &&
            id(s.rollId) === id(source.objectId) &&
            (s.outboundLineIndex == null || s.outboundSourceIndex == null ||
              (s.outboundLineIndex === li && s.outboundSourceIndex === si))
        );
      }
      return (
        id(r.outboundTicketId) === id(ticket._id) &&
        id(r.originalRollId) === id(source.objectId) &&
        (r.outboundLineIndex == null || r.outboundSourceIndex == null ||
          (r.outboundLineIndex === li && r.outboundSourceIndex === si))
      );
    });
    const scrapped = own.some((r) => settledWithoutReturn.includes(r.status));
    const hasReceipt = own.some((r) => returned.includes(r.status));
    const waiting = own.some((r) => pending.includes(r.status));
    if (!(scrapped || (hasReceipt && !waiting))) allSettled = false;
  }));

  if (!allSettled) return ticket.status;
  const updated = await MaterialTicket.updateOne({ _id: ticket._id, status: 'WAITING_REMNANT_RETURN' },
    { $set: { status: 'COMPLETED' }, $inc: { version: 1 } });
  if (updated.modifiedCount === 1) {
    publishRealtime('material-outbound:changed', { ticketId: id(ticket._id), ticketCode: ticket.ticketCode,
      status: 'COMPLETED', action: 'REMNANT_SETTLED' });
  }
  return 'COMPLETED';
}

/** Tra cứu nguồn cây vải và các phiếu xuất cắt hợp lệ để thu hồi vải thừa (UC-049). */
export async function lookupRemnantSources(barcode, outboundTicketId) {
  const normalized = String(barcode || '').trim().toUpperCase();
  fail(normalized, 'Quét barcode cây vải hoặc tra cứu từ phiếu xuất', 'BARCODE_REQUIRED');
  const roll = await FabricRoll.findOne({ rollBarcode: normalized, isDeleted: { $ne: true } }).lean();
  fail(roll, 'Không tìm thấy cây vải theo barcode', 'ROLL_NOT_FOUND', 404);
  const ticketFilter = { status: { $in: ISSUED_STATUSES }, $or: [{ 'lines.sources.objectId': roll._id },
    { 'items.fabricRollId': roll._id }],
    ...(outboundTicketId ? { _id: outboundTicketId } : {}) };
  const [current, material, supplier, inbound] = await Promise.all([
    MaterialTicket.find({ ...ticketFilter, ticketType: { $in: ['OUTBOUND_FOR_CUTTING',
      'OUTBOUND_WAREHOUSE'] } }).lean(),
    RawMaterial.findById(roll.rawMaterialId).select('materialCode materialName color widthCm gsm unit').lean(),
    roll.supplierId ? Supplier.findById(roll.supplierId).select('supplierCode supplierName').lean() : null,
    roll.inboundTicketId ? MaterialTicket.findById(roll.inboundTicketId).select('ticketCode').lean() : null,
  ]);
  const candidates = [];
  for (const ticket of current) {
    (ticket.lines || []).forEach((line, lineIndex) => (line.sources || []).forEach((source, sourceIndex) => {
      if (source.kind === 'ROLL' && id(source.objectId) === id(roll._id) &&
          source.barcode === roll.rollBarcode) candidates.push({ ticket, lineIndex, sourceIndex });
    }));
    (ticket.items || []).forEach((item, lineIndex) => {
      if (id(item.fabricRollId) === id(roll._id) && item.rollBarcode === roll.rollBarcode &&
          item.isScannedCompleted && Number(item.scannedQty) > 0)
        candidates.push({ ticket, lineIndex, sourceIndex: 0 });
    });
  }
  fail(candidates.length, outboundTicketId
    ? 'Cây vải không thuộc phiếu xuất đã chọn hoặc phiếu chưa xác nhận'
    : 'Không có lần xuất đã xác nhận của cây vải', 'ISSUE_NOT_FOUND', 404);
  const issues = await Promise.all(candidates.map(async ({ ticket, lineIndex, sourceIndex }) => {
    const balance = await sourceBalance(ticket, roll, lineIndex, sourceIndex);
    return { outboundTicketId: id(ticket._id), outboundTicketCode: ticket.ticketCode,
      outboundLineIndex: lineIndex, outboundSourceIndex: sourceIndex,
      issueDate: ticket.confirmedAt || ticket.issueDate || ticket.createdAt,
      productionOrder: ticket.purpose || ticket.department || '',
      materialCode: balance.line.materialCode || material?.materialCode || '',
      issuedLengthMeters: balance.issued, returnedLengthMeters: balance.recorded,
      pendingLengthMeters: balance.waiting, availableLengthMeters: balance.available,
      scrapped: balance.scrapped };
  }));
  return { roll: { id: id(roll._id), barcode: roll.rollBarcode,
    materialCode: material?.materialCode || '', materialName: material?.materialName || '',
    color: material?.color || '', widthCm: roll.measuredWidthCm || material?.widthCm || null,
    gsm: material?.gsm || null, supplierName: supplier?.supplierName || roll.supplierNameSnapshot || '',
    supplierCode: supplier?.supplierCode || '', originalInboundCode: inbound?.ticketCode || '',
    supplierRollCode: roll.supplierRollCode || '', supplierLotCode: roll.supplierLotCode || '' },
  issues: issues.sort((a, b) => new Date(b.issueDate || 0) - new Date(a.issueDate || 0)) };
}

const lengths = (input) => {
  const pieces = Array.isArray(input.pieces) ? input.pieces : [];
  return pieces.map((item) => Number(item.lengthMeters));
};
const sameOperation = (saved, input) => {
  const noReturn = settledWithoutReturn.includes(saved.status);
  return id(saved.outboundTicketId) === id(input.outboundTicketId) &&
    saved.sourceBarcode === String(input.barcode || '').trim().toUpperCase() &&
    saved.outboundLineIndex === Number(input.outboundLineIndex) &&
    saved.outboundSourceIndex === Number(input.outboundSourceIndex) &&
    saved.measuredRemnantLengthMeters === (Boolean(input.fullyConsumed) ? 0 : Number(input.measuredRemnantLengthMeters)) &&
    Boolean(saved.doNotReturnToWarehouse) === Boolean(input.doNotReturnToWarehouse) &&
    Boolean(saved.fullyConsumed) === Boolean(input.fullyConsumed) &&
    saved.returnKind === (noReturn ? 'ORIGINAL_ROLL' : input.returnKind || 'ORIGINAL_ROLL') &&
    JSON.stringify((saved.pieces || []).map((item) => item.lengthMeters)) ===
      JSON.stringify(noReturn ? [] : lengths(input));
};

/** Ghi nhận kết quả cắt vải và gửi yêu cầu thu hồi vải thừa theo ngưỡng (UC-050). */
export async function submitRemnantReturn(input, user) {
  fail(canRequest(user), 'Chỉ kỹ thuật viên được gửi yêu cầu nhập lại', 'FORBIDDEN', 403);
  const key = String(input.operationKey || '').trim();
  fail(/^[\w-]{8,100}$/.test(key), 'Thiếu mã thao tác gửi yêu cầu', 'OPERATION_KEY_REQUIRED');
  const existing = await RemnantRecoveryRequest.findOne({ operationKey: key });
  if (existing) {
    fail(sameOperation(existing, input), 'Mã thao tác đã dùng cho yêu cầu khác', 'OPERATION_CONFLICT', 409);
    return { recovery: existing, isAboveThreshold: existing.status !== 'SCRAPPED_BELOW_THRESHOLD',
      alreadyProcessed: true };
  }
  const barcode = String(input.barcode || '').trim().toUpperCase();
  fail(Number.isInteger(Number(input.outboundLineIndex)) &&
    Number.isInteger(Number(input.outboundSourceIndex)) &&
    input.outboundLineIndex != null && input.outboundSourceIndex != null,
  'Chọn đúng dòng xuất và cây vải đã bàn giao', 'SOURCE_SELECTION_REQUIRED');
  const roll = await FabricRoll.findOne({ rollBarcode: barcode, isDeleted: { $ne: true } });
  fail(roll, 'Barcode cây vải không tồn tại', 'ROLL_NOT_FOUND', 404);
  const returnKind = input.returnKind || 'ORIGINAL_ROLL';
  fail(['ORIGINAL_ROLL', 'SEPARATE_PIECES'].includes(returnKind), 'Loại vải trả không hợp lệ');
  const isFullyConsumed = Boolean(input.fullyConsumed);
  if (!isFullyConsumed) {
    fail(input.measuredRemnantLengthMeters !== '' && input.measuredRemnantLengthMeters != null,
      'Nhập chiều dài vải thừa thực tế');
  }
  const amount = isFullyConsumed ? 0 : Number(input.measuredRemnantLengthMeters);
  // GBR-09: Kiểm tra chiều dài vải thừa đo được (>= 0, tối đa 3 chữ số thập phân; 0 = đã dùng hết cây)
  // và đối chiếu ngưỡng thu hồi cấu hình tại Cài đặt hệ thống > Vải (defaultFabricLeftoverThresholdMeters)
  fail(Number.isFinite(amount) && amount >= 0 && round(amount) === amount,
    'Chiều dài phải là số mét không âm với tối đa ba chữ số thập phân');
  const threshold = await thresholdMeters();
  const qualifies = !isFullyConsumed && amount >= threshold;
  const doNotReturn = !isFullyConsumed && Boolean(input.doNotReturnToWarehouse);
  const cleanedNote = String(input.conditionNote || '').trim().slice(0, 500);
  if (doNotReturn) {
    fail(cleanedNote.length >= 5,
      'Vui lòng nhập lý do không nhập lại vải thừa (tối thiểu 5 ký tự) để Quản lý kho kiểm tra.',
      'NO_RETURN_REASON_REQUIRED');
  }
  const willReturnToWarehouse = qualifies && !doNotReturn;
  const pieceLengths = lengths(input);
  // GBR-09: Nếu đạt ngưỡng và trả dạng khúc rời thì tổng chiều dài các khúc phải khớp chiều dài đo được và đủ điều kiện tái sử dụng
  fail(!willReturnToWarehouse || returnKind !== 'SEPARATE_PIECES' || pieceLengths.length > 0 &&
    pieceLengths.every((value) => Number.isFinite(value) && value > 0 && round(value) === value) &&
    round(pieceLengths.reduce((sum, value) => sum + value, 0)) === amount,
  'Nhập đúng số mét cho từng khúc vải');
  fail(!willReturnToWarehouse || input.reusable !== false, 'Vải không đủ điều kiện dùng lại', 'NOT_REUSABLE', 409);
  const ticket = await sourceTicket(input.outboundTicketId);
  const balance = await sourceBalance(ticket, roll, input.outboundLineIndex, input.outboundSourceIndex);
  fail(!balance.scrapped, 'Phế liệu của dòng xuất này đã chốt', 'SCRAP_FINALIZED', 409);
  fail(amount <= balance.available, `Chỉ còn ${balance.available} m có thể yêu cầu trả`, 'RETURN_EXCEEDS_ISSUE', 409);
  const session = await mongoose.startSession();
  try {
    let recovery;
    await session.withTransaction(async () => {
      const committed = await RemnantRecoveryRequest.findOne({ operationKey: key }).session(session);
      if (committed) {
        fail(sameOperation(committed, input), 'Mã thao tác đã dùng cho yêu cầu khác', 'OPERATION_CONFLICT', 409);
        recovery = committed;
        return;
      }
      const lockedTicket = await sourceTicket(ticket._id, session);
      const lockedRoll = await FabricRoll.findById(roll._id).session(session);
      fail(lockedRoll?.rollBarcode === barcode, 'Nguồn cây vải đã thay đổi', 'ROLL_CHANGED', 409);
      // Every request for this issue writes the issue document; concurrent reservations then conflict.
      const locked = await lockedTicket.constructor.updateOne({ _id: lockedTicket._id, status: { $in: ISSUED_STATUSES } },
        { $inc: { version: 1 } }, { session });
      fail(locked.matchedCount === 1, 'Phiếu xuất đã thay đổi', 'ISSUE_CHANGED', 409);
      const fresh = await sourceBalance(lockedTicket, lockedRoll,
        input.outboundLineIndex, input.outboundSourceIndex, session);
      fail(!fresh.scrapped && amount <= fresh.available,
        `Chỉ còn ${fresh.available} m có thể yêu cầu trả`, 'RETURN_EXCEEDS_ISSUE', 409);
      const requestCode = await CounterSequence.getNextSequence('REMNANT_RECOVERY_REQUEST', 'THVL', 6);
      [recovery] = await RemnantRecoveryRequest.create([{
        requestCode, operationKey: key, outboundTicketId: ticket._id,
        outboundTicketCodeSnapshot: ticket.ticketCode,
        outboundLineIndex: fresh.lineIndex, outboundSourceIndex: fresh.sourceIndex,
        sourceBarcode: barcode, originalRollId: roll._id, rawMaterialId: roll.rawMaterialId,
        technicianId: user._id, issuedLengthMeters: fresh.issued,
        consumedCuttingLengthMeters: isFullyConsumed ? fresh.available : Number(input.consumedCuttingLengthMeters || 0),
        measuredRemnantLengthMeters: amount,
        measuredRemnantWeightKg: input.measuredRemnantWeightKg == null ? undefined : Number(input.measuredRemnantWeightKg),
        appliedThresholdMeters: threshold, returnKind: willReturnToWarehouse ? returnKind : 'ORIGINAL_ROLL',
        doNotReturnToWarehouse: doNotReturn,
        fullyConsumed: isFullyConsumed,
        pieces: willReturnToWarehouse ? pieceLengths.map((lengthMeters) => ({ lengthMeters })) : [],
        conditionNote: cleanedNote,
        requestedAt: new Date(),
        // Đạt ngưỡng & nhập lại kho -> chờ kho xác nhận; đã sản xuất hết -> FULLY_CONSUMED; không nhập lại (vải hỏng) -> NO_RETURN_DAMAGED; dưới ngưỡng -> chốt phế liệu
        status: willReturnToWarehouse
          ? 'WAITING_WAREHOUSE_CONFIRMATION'
          : isFullyConsumed
            ? 'FULLY_CONSUMED'
            : (doNotReturn ? 'NO_RETURN_DAMAGED' : 'SCRAPPED_BELOW_THRESHOLD'),
      }], { session });
    });
    if (willReturnToWarehouse) {
      announceRemnant(recovery, 'SUBMITTED', user);
    } else if (doNotReturn) {
      announceRemnant(recovery, 'NO_RETURN', user, cleanedNote);
    }
    // Cây dưới ngưỡng / đã sản xuất hết / không nhập lại đã chốt ngay: kiểm tra phiếu xuất có hoàn tất được chưa
    const outboundStatus = await syncOutboundRemnantStatus(ticket._id);
    return { recovery, threshold, isAboveThreshold: qualifies, doNotReturnToWarehouse: doNotReturn,
      fullyConsumed: isFullyConsumed, outboundStatus,
      message: willReturnToWarehouse
        ? `Từ ngưỡng ${threshold} m: đã gửi yêu cầu nhập lại kho, chờ kho xác nhận và lập phiếu nhập; tồn kho chưa tăng.`
        : isFullyConsumed
          ? 'Đã xác nhận cây vải đã sản xuất hết, không cần nhập lại vải thừa.'
          : doNotReturn
            ? 'Đã ghi nhận KHÔNG nhập lại vải thừa về kho kèm lý do để Quản lý kho kiểm tra; tồn kho không thay đổi.'
            : `Dưới ngưỡng ${threshold} m: đã chốt phế liệu, không tạo phiếu nhập.` };
  } catch (error) {
    if (error.code === 11000) {
      const same = await RemnantRecoveryRequest.findOne({ operationKey: key });
      if (same) {
        fail(sameOperation(same, input), 'Mã thao tác đã dùng cho yêu cầu khác', 'OPERATION_CONFLICT', 409);
        return { recovery: same, threshold, isAboveThreshold: same.status !== 'SCRAPPED_BELOW_THRESHOLD',
          alreadyProcessed: true };
      }
    }
    throw error;
  } finally { await session.endSession(); }
}

/**
 * Gom nhiều cây vải thừa có cùng mã NPL (cùng loại, màu, khổ, định lượng) thành 1 yêu cầu thu hồi duy nhất,
 * chọn 1 barcode đại diện; các cây còn lại được chốt như đã sử dụng hết / đã gộp vào cây đại diện.
 */
export async function submitMergedRemnantReturn(input, user) {
  fail(canRequest(user), 'Chỉ kỹ thuật viên được gửi yêu cầu gom vải thừa', 'FORBIDDEN', 403);
  const key = String(input.operationKey || '').trim();
  fail(/^[\w-]{8,100}$/.test(key), 'Thiếu mã thao tác gửi yêu cầu', 'OPERATION_KEY_REQUIRED');
  const existing = await RemnantRecoveryRequest.findOne({ operationKey: key });
  if (existing) {
    return {
      recovery: existing,
      isAboveThreshold: existing.status !== 'SCRAPPED_BELOW_THRESHOLD',
      alreadyProcessed: true,
    };
  }

  const rawSources = Array.isArray(input.sources) ? input.sources : [];
  fail(rawSources.length >= 2, 'Vui lòng chọn ít nhất 2 cây vải để gom vải thừa', 'MERGE_MIN_SOURCES');

  const targetBarcode = String(input.targetRollBarcode || '').trim().toUpperCase();
  fail(targetBarcode, 'Vui lòng chọn 1 mã barcode đại diện sau khi gom', 'TARGET_BARCODE_REQUIRED');

  const cleanedNote = String(input.conditionNote || '').trim().slice(0, 500);
  const threshold = await thresholdMeters();

  // Kiểm tra không trùng nguồn trong danh sách gửi lên
  const seenKeys = new Set();
  const parsedSources = rawSources.map((src, idx) => {
    const barcode = String(src.barcode || '').trim().toUpperCase();
    fail(barcode, `Thiếu mã barcode ở dòng nguồn #${idx + 1}`);
    fail(
      src.outboundLineIndex != null && src.outboundSourceIndex != null &&
      Number.isInteger(Number(src.outboundLineIndex)) && Number.isInteger(Number(src.outboundSourceIndex)),
      `Thiếu thông tin dòng xuất của cây ${barcode}`,
      'SOURCE_SELECTION_REQUIRED'
    );
    const meters = Number(src.measuredRemnantLengthMeters);
    fail(
      src.measuredRemnantLengthMeters !== '' && src.measuredRemnantLengthMeters != null &&
      Number.isFinite(meters) && meters > 0 && round(meters) === meters,
      `Số mét vải thừa của cây ${barcode} phải lớn hơn 0 (tối đa 3 chữ số thập phân)`
    );
    const dedupKey = `${id(src.outboundTicketId)}:${barcode}:${Number(src.outboundLineIndex)}:${Number(src.outboundSourceIndex)}`;
    fail(!seenKeys.has(dedupKey), `Cây ${barcode} bị trùng trong danh sách gom`);
    seenKeys.add(dedupKey);
    return {
      outboundTicketId: src.outboundTicketId,
      outboundLineIndex: Number(src.outboundLineIndex),
      outboundSourceIndex: Number(src.outboundSourceIndex),
      barcode,
      measuredRemnantLengthMeters: meters,
    };
  });

  fail(
    parsedSources.some((s) => s.barcode === targetBarcode),
    'Mã barcode đại diện phải nằm trong các cây vải đã chọn gom',
    'INVALID_TARGET_BARCODE'
  );

  const session = await mongoose.startSession();
  try {
    let recovery;
    let touchedTicketIds = [];
    let qualifies = false;

    await session.withTransaction(async () => {
      const committed = await RemnantRecoveryRequest.findOne({ operationKey: key }).session(session);
      if (committed) {
        recovery = committed;
        return;
      }

      const resolved = [];
      const lockedTicketMap = new Map();

      for (const item of parsedSources) {
        const roll = await FabricRoll.findOne({ rollBarcode: item.barcode, isDeleted: { $ne: true } }).session(session);
        fail(roll, `Không tìm thấy cây vải ${item.barcode}`, 'ROLL_NOT_FOUND', 404);

        const tId = id(item.outboundTicketId);
        let lockedTicket = lockedTicketMap.get(tId);
        if (!lockedTicket) {
          lockedTicket = await sourceTicket(item.outboundTicketId, session);
          const locked = await lockedTicket.constructor.updateOne(
            { _id: lockedTicket._id, status: { $in: ISSUED_STATUSES } },
            { $inc: { version: 1 } },
            { session }
          );
          fail(locked.matchedCount === 1, `Phiếu xuất ${lockedTicket.ticketCode} đã thay đổi`, 'ISSUE_CHANGED', 409);
          lockedTicketMap.set(tId, lockedTicket);
        }

        const fresh = await sourceBalance(
          lockedTicket,
          roll,
          item.outboundLineIndex,
          item.outboundSourceIndex,
          session
        );
        fail(!fresh.scrapped && fresh.waiting === 0 && fresh.recorded === 0,
          `Cây ${item.barcode} (phiếu ${lockedTicket.ticketCode}) đã có yêu cầu thu hồi hoặc đã chốt trước đó`,
          'ALREADY_RECOVERED',
          409
        );
        fail(
          item.measuredRemnantLengthMeters <= fresh.available,
          `Cây ${item.barcode} chỉ còn tối đa ${fresh.available} m có thể trả`,
          'RETURN_EXCEEDS_ISSUE',
          409
        );

        resolved.push({
          ticket: lockedTicket,
          roll,
          fresh,
          measuredRemnantLengthMeters: item.measuredRemnantLengthMeters,
        });
      }

      const primaryEntry = resolved.find((entry) => entry.roll.rollBarcode === targetBarcode);
      fail(primaryEntry, 'Không xác định được cây đại diện', 'INVALID_TARGET_BARCODE', 400);

      const totalMeasured = round(resolved.reduce((sum, e) => sum + e.measuredRemnantLengthMeters, 0));
      const totalIssued = round(resolved.reduce((sum, e) => sum + e.fresh.issued, 0));
      const totalConsumed = round(Math.max(0, totalIssued - totalMeasured));
      qualifies = totalMeasured >= threshold;

      const mergedSources = resolved.map((entry) => ({
        outboundTicketId: entry.ticket._id,
        outboundTicketCodeSnapshot: entry.ticket.ticketCode,
        outboundLineIndex: entry.fresh.lineIndex,
        outboundSourceIndex: entry.fresh.sourceIndex,
        rollId: entry.roll._id,
        rollBarcode: entry.roll.rollBarcode,
        issuedLengthMeters: entry.fresh.issued,
        measuredRemnantLengthMeters: entry.measuredRemnantLengthMeters,
        unitCostPerMeter: Number(entry.roll.unitCostPerMeter || 0),
        fifoInboundTimestamp: entry.roll.fifoInboundTimestamp || new Date(),
        isPrimaryTarget: entry.roll.rollBarcode === targetBarcode,
      }));

      const requestCode = await CounterSequence.getNextSequence('REMNANT_RECOVERY_REQUEST', 'THVL', 6);
      [recovery] = await RemnantRecoveryRequest.create([{
        requestCode,
        operationKey: key,
        outboundTicketId: primaryEntry.ticket._id,
        outboundTicketCodeSnapshot: primaryEntry.ticket.ticketCode,
        outboundLineIndex: primaryEntry.fresh.lineIndex,
        outboundSourceIndex: primaryEntry.fresh.sourceIndex,
        sourceBarcode: targetBarcode,
        originalRollId: primaryEntry.roll._id,
        rawMaterialId: primaryEntry.roll.rawMaterialId,
        technicianId: user._id,
        issuedLengthMeters: totalIssued,
        consumedCuttingLengthMeters: totalConsumed,
        measuredRemnantLengthMeters: totalMeasured,
        appliedThresholdMeters: threshold,
        returnKind: 'ORIGINAL_ROLL',
        isMergedReturn: true,
        mergedSources,
        conditionNote: cleanedNote || `Gom ${resolved.length} cây vải thừa về mã đại diện ${targetBarcode}`,
        requestedAt: new Date(),
        status: qualifies ? 'WAITING_WAREHOUSE_CONFIRMATION' : 'SCRAPPED_BELOW_THRESHOLD',
      }], { session });

      touchedTicketIds = [...lockedTicketMap.keys()];
    });

    if (qualifies && recovery) {
      announceRemnant(recovery, 'SUBMITTED', user);
    }
    for (const tId of touchedTicketIds) {
      await syncOutboundRemnantStatus(tId);
    }

    return {
      recovery,
      threshold,
      isAboveThreshold: qualifies,
      message: qualifies
        ? `Đã gom ${parsedSources.length} cây vải thừa (${recovery.measuredRemnantLengthMeters} m) về mã đại diện ${targetBarcode} và gửi 1 yêu cầu ${recovery.requestCode} tới Quản lý kho.`
        : `Tổng chiều dài gom (${recovery.measuredRemnantLengthMeters} m) dưới ngưỡng ${threshold} m: đã chốt phế liệu cho cả ${parsedSources.length} cây.`,
    };
  } finally {
    await session.endSession();
  }
}

/**
 * UC-051 - Danh sách yêu cầu thu hồi vải thừa kèm cuộn vải và phiếu (chỉ Quản lý kho / Chủ).
 */
export async function listRemnantReturns(user) {
  fail(canManage(user), 'Chỉ quản lý kho được xem danh sách yêu cầu nhập lại', 'FORBIDDEN', 403);
  return RemnantRecoveryRequest.find({ isDeleted: { $ne: true } })
    .populate({ path: 'originalRollId',
      select: 'rollBarcode supplierId supplierNameSnapshot supplierRollCode supplierLotCode measuredWidthCm inboundTicketId',
      populate: [{ path: 'supplierId', select: 'supplierCode supplierName' },
        { path: 'inboundTicketId', select: 'ticketCode' }] })
    .populate('rawMaterialId', 'materialCode materialName unit color widthCm gsm imageUrl images')
    .populate('outboundTicketId', 'ticketCode issueDate purpose department')
    .populate('technicianId', 'fullName')
    .populate('generatedInboundTicketId', 'ticketCode status')
    .sort({ createdAt: -1 }).lean();
}

/** Báo cáo sai lệch vải thừa khi kho kiểm tra thực tế và gửi thông báo cho kỹ thuật viên. */
export async function reportRemnantDiscrepancy(requestId, reason, user) {
  fail(canManage(user), 'Chỉ quản lý kho được báo sai lệch', 'FORBIDDEN', 403);
  const message = String(reason || '').trim();
  fail(message, 'Nhập lý do sai lệch');
  const request = await RemnantRecoveryRequest.findOneAndUpdate({ _id: requestId,
    status: 'WAITING_WAREHOUSE_CONFIRMATION' }, { $set: { status: 'DISCREPANCY_REPORTED',
    discrepancyReason: message, discrepancyAt: new Date() } }, { new: true });
  fail(request, 'Yêu cầu không còn chờ kho xác nhận', 'REQUEST_CHANGED', 409);
  announceRemnant(request, 'DISCREPANCY', user, message);
  return request;
}

/** Từ chối hoặc đóng yêu cầu trả vải thừa đang chờ xử lý (Quản lý kho / Chủ). */
export async function closeRemnantReturn(requestId, status, user) {
  fail(canManage(user), 'Chỉ quản lý kho được đóng yêu cầu này', 'FORBIDDEN', 403);
  fail(['CANCELLED', 'REJECTED'].includes(status), 'Trạng thái không hợp lệ');
  const request = await RemnantRecoveryRequest.findOneAndUpdate({ _id: requestId,
    status: { $in: pending } }, { $set: { status, cancelledAt: new Date(),
    cancelledByUserId: user._id } }, { new: true });
  fail(request, 'Yêu cầu không còn chờ xử lý', 'REQUEST_CHANGED', 409);
  announceRemnant(request, status, user);
  return request;
}

/** Xác nhận nhập lại cuộn/mảnh vải thừa vào kho và tự động sinh phiếu nhập kho tương ứng. */
export async function confirmRemnantReturn(requestId, input, user) {
  fail(canManage(user), 'Chỉ quản lý kho được xác nhận nhập lại', 'FORBIDDEN', 403);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('RAW_MATERIAL', 'xác nhận nhập lại vải thừa', session);
      const request = await RemnantRecoveryRequest.findById(requestId).session(session);
      fail(request, 'Không tìm thấy yêu cầu', 'REQUEST_NOT_FOUND', 404);
      if (returned.includes(request.status)) {
        const receipt = request.generatedInboundTicketId ?
          await MaterialTicket.findById(request.generatedInboundTicketId).session(session) : null;
        result = { request, receiptId: request.generatedInboundTicketId,
          receiptCode: receipt?.ticketCode || '', alreadyProcessed: true };
        return;
      }
      fail(request.status === 'WAITING_WAREHOUSE_CONFIRMATION',
        'Yêu cầu chưa sẵn sàng xác nhận', 'REQUEST_NOT_READY', 409);
      fail(String(input.barcode || '').trim().toUpperCase() === request.sourceBarcode,
        'Barcode bàn giao không khớp cây vải gốc', 'BARCODE_MISMATCH', 409);
      fail(input.lengthMeters !== '' && input.lengthMeters != null &&
        Number.isFinite(Number(input.lengthMeters)) &&
        round(input.lengthMeters) === request.measuredRemnantLengthMeters,
        'Số mét thực nhận không khớp yêu cầu; hãy báo sai lệch', 'QUANTITY_MISMATCH', 409);
      const roll = await FabricRoll.findById(request.originalRollId).session(session);
      fail(roll?.rollBarcode === request.sourceBarcode, 'Cây vải gốc đã thay đổi', 'ROLL_CHANGED', 409);
      const ticket = await sourceTicket(request.outboundTicketId, session);
      sourceAt(ticket, roll._id, request.outboundLineIndex, request.outboundSourceIndex);
      const locationId = input.locationId || roll.locationId;
      const location = locationId ? await WarehouseLocation.findById(locationId).session(session) :
        // UC-051 - [QUẢN LÝ KHU KHO] Phiếu trả vải thừa chưa chọn vị trí thì lấy ô kệ đang hoạt động của khu nguyên phụ liệu bất kỳ
        await WarehouseLocation.findOne({ warehouseType: 'RAW_MATERIAL', layoutBin: true,
          status: 'ACTIVE', isDeleted: { $ne: true } }).sort({ zoneCode: 1, rackCode: 1, floorNo: 1, binNo: 1 })
          .session(session);
      fail(location?.warehouseType === 'RAW_MATERIAL' && location.status === 'ACTIVE' &&
        !location.isFrozenForStocktake, 'Chọn vị trí nhận nguyên liệu hợp lệ', 'LOCATION_REQUIRED', 409);
      const amount = request.measuredRemnantLengthMeters;
      fail(amount > 0 && amount >= request.appliedThresholdMeters,
        'Yêu cầu không đạt ngưỡng đã áp dụng', 'BELOW_THRESHOLD', 409);
      if (request.returnKind !== 'SEPARATE_PIECES')
        fail(!roll.pendingReturnReceiptId || roll.pendingReturnQty === 0,
          'Cây vải đang chờ xếp lần trả trước', 'ROLL_RETURN_PENDING', 409);
      if (request.returnKind !== 'SEPARATE_PIECES' && roll.status === 'IN_STOCK' &&
          roll.currentLengthMeters > 0)
        fail(!input.locationId || id(input.locationId) === id(roll.locationId),
          'Cây còn tồn phải xếp lại đúng vị trí hiện có', 'ORIGINAL_ROLL_LOCATION', 409);
      // Đồng bộ dùng chung đúng mã yêu cầu vải thừa gốc (THVL-...) giữa Kỹ thuật may và Quản lý kho, không nhảy bộ đếm PNNL/PNTH mới
      let receiptCode = String(request.requestCode || '').trim();
      if (receiptCode) {
        const taken = await MaterialTicket.exists({ ticketCode: receiptCode }).session(session);
        if (taken) {
          let attempt = 1;
          while (attempt <= 99) {
            const candidate = `${receiptCode}-N${attempt}`;
            if (!(await MaterialTicket.exists({ ticketCode: candidate }).session(session))) {
              receiptCode = candidate;
              break;
            }
            attempt += 1;
          }
        }
      }
      if (!receiptCode) {
        receiptCode = await CounterSequence.getNextSequence('REMNANT_RECOVERY_REQUEST', 'THVL', 6);
      }
      const [receipt] = await MaterialTicket.create([{ ticketCode: receiptCode,
        ticketType: 'INBOUND_FROM_REMNANT', receiptSource: 'DIRECT', status: 'COMPLETED',
        remnantRequestId: request._id, parentOutboundTicketId: ticket._id,
        receivingLocationId: location._id, usesPlannedLocationReservation: true,
        receiptLines: [{ clientLineId: `return-${request._id}`, rawMaterialId: roll.rawMaterialId,
          actualQty: amount, acceptedQty: amount, rejectedQty: 0, pendingQty: 0,
          inspectionConclusion: 'VẢI THỪA ĐỦ ĐIỀU KIỆN NHẬP LẠI',
          rolls: request.returnKind === 'SEPARATE_PIECES'
            ? request.pieces.map((piece, index) => ({ clientLineId: `piece-${index}`,
              lengthMeters: piece.lengthMeters, quality: 'ACCEPTED' }))
            : [{ clientLineId: 'original-roll', supplierRollCode: roll.rollBarcode,
              lengthMeters: amount, quality: 'ACCEPTED' }] }],
        confirmedAt: new Date(), confirmedByUserId: user._id,
        createdByManagerId: user._id, createdByUserId: user._id,
      }], { session });
      let affectedRolls = [];
      if (request.returnKind === 'SEPARATE_PIECES') {
        affectedRolls = [];
        for (let index = 0; index < request.pieces.length; index++) {
          const piece = request.pieces[index];
          const [created] = await FabricRoll.create([{ rollBarcode: `REM-${request.requestCode}-${index + 1}`,
            rawMaterialId: roll.rawMaterialId, supplierId: roll.supplierId,
            supplierNameSnapshot: roll.supplierNameSnapshot, contractId: roll.contractId,
            supplierRollCode: roll.supplierRollCode, supplierLotCode: roll.supplierLotCode,
            inboundTicketId: receipt._id, returnRequestId: request._id,
            sourceOutboundTicketId: ticket._id,
            sourceOutboundLineIndex: request.outboundLineIndex,
            sourceOutboundSourceIndex: request.outboundSourceIndex,
            isRemnantRoll: true, parentRollId: roll._id,
            initialLengthMeters: piece.lengthMeters, currentLengthMeters: piece.lengthMeters,
            measuredWidthCm: roll.measuredWidthCm, unitCostPerMeter: roll.unitCostPerMeter,
            status: 'QC_PASSED', fifoInboundTimestamp: new Date() }], { session });
          piece.rollId = created._id; piece.barcode = created.rollBarcode;
          affectedRolls.push(created);
        }
      } else {
        const existingLen = Number(roll.currentLengthMeters || 0);
        const existingCost = Number(roll.unitCostPerMeter || 0);
        if (request.isMergedReturn && Array.isArray(request.mergedSources) && request.mergedSources.length > 0) {
          // Tính giá vốn bình quân gia quyền và giữ mốc FIFO sớm nhất trong các cây được gom
          let totalWeightMeters = existingLen > 0 ? existingLen : 0;
          let totalValue = existingLen > 0 ? existingLen * existingCost : 0;
          let earliestFifo = roll.fifoInboundTimestamp ? new Date(roll.fifoInboundTimestamp) : null;
          const secondaryBarcodes = [];
          const secondaryRollIds = [];

          for (const src of request.mergedSources) {
            const m = Number(src.measuredRemnantLengthMeters || 0);
            const c = Number(src.unitCostPerMeter || 0);
            totalWeightMeters += m;
            totalValue += m * c;
            if (src.fifoInboundTimestamp) {
              const d = new Date(src.fifoInboundTimestamp);
              if (!Number.isNaN(d.getTime()) && (!earliestFifo || d < earliestFifo)) {
                earliestFifo = d;
              }
            }
            if (id(src.rollId) !== id(roll._id)) {
              if (src.rollBarcode) secondaryBarcodes.push(src.rollBarcode);
              if (src.rollId) secondaryRollIds.push(src.rollId);
            }
          }

          if (totalWeightMeters > 0 && totalValue > 0) {
            roll.unitCostPerMeter = Math.round(totalValue / totalWeightMeters);
          }
          if (earliestFifo) {
            roll.fifoInboundTimestamp = earliestFifo;
          }
          roll.isRemnantRoll = true;
          roll.mergedSourceBarcodes = [
            ...new Set([...(roll.mergedSourceBarcodes || []), ...secondaryBarcodes]),
          ];

          // Đánh dấu các cây phụ còn lại đã được gộp vào cây đại diện
          if (secondaryRollIds.length > 0) {
            await FabricRoll.updateMany(
              { _id: { $in: secondaryRollIds } },
              { $set: { mergedIntoRollId: roll._id } },
              { session }
            );
          }
        }
        roll.currentLengthMeters = round(existingLen + amount);
        if (roll.status === 'DEPLETED') roll.locationId = location._id;
        roll.pendingReturnQty = round((roll.pendingReturnQty || 0) + amount);
        roll.pendingReturnReceiptId = receipt._id;
        roll.returnReceiptIds.push(receipt._id);
        if (roll.status === 'DEPLETED') roll.status = 'QC_PASSED';
        await roll.save({ session });
        affectedRolls = [roll];
      }
      const material = await RawMaterial.findById(roll.rawMaterialId).session(session);
      fail(material, 'Không tìm thấy vật tư gốc', 'MATERIAL_NOT_FOUND', 409);
      const before = Number(material.onHandQty || 0);
      material.onHandQty = round(before + amount);
      material.pendingPutawayQty = round((material.pendingPutawayQty || 0) + amount);
      await material.save({ session });
      await syncRawMaterialUnitCost(roll.rawMaterialId, session);
      await InventoryTransaction.create([{ transactionCode: `${receiptCode}-RETURN`,
        warehouseType: 'RAW_MATERIAL', itemType: 'FABRIC_ROLL',
        rawMaterialId: roll.rawMaterialId, fabricRollId: affectedRolls[0]._id,
        referenceModel: 'MaterialTicket', referenceId: receipt._id,
        transactionType: 'INBOUND_RECEIPT', quantityChange: amount,
        onHandBefore: before, onHandAfter: material.onHandQty,
        performedByUserId: user._id, note: `Trả từ ${ticket.ticketCode}, ${request.sourceBarcode}` }], { session });
      request.generatedInboundTicketId = receipt._id;
      request.generatedRemnantRollId = request.returnKind === 'SEPARATE_PIECES'
        ? affectedRolls[0]._id : undefined;
      request.status = 'WAITING_PUTAWAY_SCAN';
      request.confirmedAt = new Date(); request.confirmedByUserId = user._id;
      await request.save({ session });
      result = { request, receiptId: receipt._id, receiptCode, rolls: affectedRolls.map((item) =>
        ({ barcode: item.rollBarcode, id: id(item._id) })) };
    });
    if (!result?.alreadyProcessed) announceRemnant(result?.request, 'CONFIRMED', user);
    // UC-051 - Phiếu nhập lại đã lập: phiếu xuất gốc (và tất cả phiếu xuất trong yêu cầu gom) hoàn tất nếu mọi cây đã chốt vải thừa
    if (result?.request) {
      const ticketIds = new Set([id(result.request.outboundTicketId)]);
      if (result.request.isMergedReturn && Array.isArray(result.request.mergedSources)) {
        result.request.mergedSources.forEach((s) => {
          if (s.outboundTicketId) ticketIds.add(id(s.outboundTicketId));
        });
      }
      for (const tid of ticketIds) {
        const st = await syncOutboundRemnantStatus(tid);
        if (tid === id(result.request.outboundTicketId)) result.outboundStatus = st;
      }
    }
    return result;
  } finally { await session.endSession(); }
}
