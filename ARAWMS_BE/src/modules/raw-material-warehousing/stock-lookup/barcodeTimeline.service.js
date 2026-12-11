/*
 * File: barcodeTimeline.service.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Tra cứu một barcode cây vải / lô phụ liệu và dựng dòng thời gian di chuyển, thay đổi của nó trong kho.
 * Dữ liệu được ghép từ: cây vải / lô, sổ giao dịch kho, sự kiện xếp kệ trên các phiếu, phiếu xuất (chỉ định, lấy hàng,
 * bàn giao) và yêu cầu thu hồi vải thừa. Chỉ đọc, không thay đổi tồn kho.
 */
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import Supplier from '../../../models/Supplier.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import RemnantRecoveryRequest from '../../../models/RemnantRecoveryRequest.model.js';
import User from '../../../models/User.model.js';
import { requestError } from '../../warehouse-management/shared/warehouseHttp.js';
import { TRANSACTION_LABELS } from './stockLookup.validation.js';

const id = (value) => String(value?._id || value || '');
const round = (value) => Math.round((Number(value) || 0) * 1000) / 1000;
// Giao dịch đã tự mô tả việc nhập / xếp kệ / xuất nên không cần thêm sự kiện dựng từ phiếu cho cùng phiếu đó
const PUTAWAY_TX = ['INBOUND_PUTAWAY', 'REMNANT_RETURN_PUTAWAY'];

export const ROLL_STATUS_LABELS = {
  PENDING_QC: 'Chờ kiểm tra', QC_PASSED: 'Đạt kiểm tra · chờ lên kệ', IN_STOCK: 'Đang trên kệ',
  ISSUED_FOR_CUTTING: 'Đã xuất cho xưởng cắt', REMNANT_RETURNED: 'Vải thừa đã nhập lại', DEPLETED: 'Đã dùng hết',
  DEFECTIVE: 'Lỗi · cách ly', RETURNED_TO_SUPPLIER: 'Đã trả nhà cung cấp',
  PENDING_PUTAWAY: 'Chờ lên kệ', QUARANTINED: 'Cách ly',
};
const REMNANT_LABELS = {
  PENDING_RECEIPT_TICKET: 'chờ tạo phiếu nhập lại', WAITING_WAREHOUSE_CONFIRMATION: 'chờ kho xác nhận',
  DISCREPANCY_REPORTED: 'kho báo sai lệch', WAITING_PUTAWAY_SCAN: 'chờ xếp kệ', RESTOCKED: 'đã xếp kệ',
  SCRAPPED_BELOW_THRESHOLD: 'dưới ngưỡng · phế liệu', NO_RETURN_DAMAGED: 'không nhập lại · vải hỏng',
  FULLY_CONSUMED: 'đã sản xuất hết',
  CANCELLED: 'đã hủy', REJECTED: 'bị từ chối',
};

/** UC-043 - Tìm cây vải hoặc lô phụ liệu theo barcode (không phân biệt hoa thường). */
async function findStockObject(barcode) {
  const roll = await FabricRoll.findOne({ rollBarcode: barcode }).lean();
  if (roll) return { kind: 'ROLL', doc: roll };
  const lot = await MaterialStockLot.findOne({ lotBarcode: barcode }).lean();
  if (lot) return { kind: 'LOT', doc: lot };
  return null;
}

/**
 * UC-043 - Dòng thời gian của một barcode: hiện trạng cây / lô và các mốc nhập kho, xếp kệ, được chọn xuất,
 * lấy hàng, bàn giao xuất, báo vải thừa, nhập lại, xếp lại kệ, sắp xếp từ cũ đến mới.
 */
export async function getBarcodeTimeline(rawBarcode) {
  const barcode = String(rawBarcode || '').trim().toUpperCase().slice(0, 80);
  if (!barcode) throw requestError('Vui lòng nhập barcode.', 'BARCODE_REQUIRED', 400);
  const found = await findStockObject(barcode);
  if (!found) throw requestError(`Không tìm thấy cây vải / lô phụ liệu có barcode ${barcode}.`, 'BARCODE_NOT_FOUND', 404);
  const { kind, doc } = found;
  const isRoll = kind === 'ROLL';

  // Nguồn dữ liệu liên quan tới barcode
  const txFilter = isRoll ? { fabricRollId: doc._id } : { materialStockLotId: doc._id };
  const [transactions, tickets, remnants, children, parent, mergedIntoRoll] = await Promise.all([
    InventoryTransaction.find(txFilter).sort({ createdAt: 1, _id: 1 }).lean(),
    MaterialTicket.find({ $or: [
      { 'putawayEvents.barcode': barcode },
      { 'lines.designatedSources.barcode': barcode },
      { 'lines.pickedSources.barcode': barcode },
      { 'lines.sources.barcode': barcode },
      { 'outboundScanRecords.barcode': barcode },
      ...(doc.inboundTicketId ? [{ _id: doc.inboundTicketId }] : []),
    ] }).select('ticketCode ticketType status createdAt createdByUserId assignedAt assignedStaffId confirmedAt confirmedByUserId receivedAt putawayEvents lines outboundScanRecords cancelledAt').lean(),
    isRoll ? RemnantRecoveryRequest.find({
      isDeleted: { $ne: true },
      $or: [
        { originalRollId: doc._id },
        { sourceBarcode: barcode },
        { 'mergedSources.rollId': doc._id },
        { 'mergedSources.rollBarcode': barcode },
      ],
    })
      .populate('generatedInboundTicketId', 'ticketCode').sort({ createdAt: 1 }).lean() : [],
    isRoll ? FabricRoll.find({ parentRollId: doc._id }).select('rollBarcode currentLengthMeters status').lean() : [],
    isRoll && doc.parentRollId ? FabricRoll.findById(doc.parentRollId).select('rollBarcode').lean() : null,
    isRoll && doc.mergedIntoRollId ? FabricRoll.findById(doc.mergedIntoRollId).select('rollBarcode').lean() : null,
  ]);
  const ticketById = new Map(tickets.map((t) => [id(t._id), t]));
  const extraTicketIds = transactions.map((tx) => id(tx.referenceId)).filter((x) => x && !ticketById.has(x));
  if (extraTicketIds.length) {
    (await MaterialTicket.find({ _id: { $in: extraTicketIds } }).select('ticketCode ticketType').lean())
      .forEach((t) => ticketById.set(id(t._id), t));
  }

  const events = [];
  const push = (event) => { if (event.at) events.push({ ...event, at: new Date(event.at) }); };
  const txTypesByTicket = new Map();
  transactions.forEach((tx) => {
    const key = id(tx.referenceId);
    txTypesByTicket.set(key, new Set([...(txTypesByTicket.get(key) || []), tx.transactionType]));
  });

  // 1. Giao dịch kho ghi theo đúng cây / lô (thay đổi tồn có số trước / sau)
  transactions.forEach((tx) => push({
    type: tx.transactionType, source: 'TRANSACTION', at: tx.createdAt,
    title: tx.transactionType === 'INBOUND_RECEIPT' && ticketById.get(id(tx.referenceId))?.ticketType === 'INBOUND_FROM_REMNANT'
      ? 'Cộng lại tồn vải thừa' : TRANSACTION_LABELS[tx.transactionType] || tx.transactionType,
    quantityChange: round(tx.quantityChange), before: round(tx.onHandBefore), after: round(tx.onHandAfter),
    locationId: tx.locationId, userId: tx.performedByUserId, ticketCode: ticketById.get(id(tx.referenceId))?.ticketCode,
    note: tx.note,
  }));

  // 2. Nhập kho: dùng phiếu nhập nếu có, không thì dùng ngày nhập ghi trên cây / lô (dữ liệu khởi tạo)
  // Chỉ tính giao dịch nhập của lần nhập gốc; giao dịch nhập từ phiếu nhập lại vải thừa (PNTH) là mốc khác
  const hasReceiptTx = transactions.some((tx) => tx.transactionType === 'INBOUND_RECEIPT'
    && ticketById.get(id(tx.referenceId))?.ticketType !== 'INBOUND_FROM_REMNANT');
  if (!hasReceiptTx && !(isRoll && doc.isRemnantRoll)) {
    const inbound = doc.inboundTicketId ? ticketById.get(id(doc.inboundTicketId)) : null;
    push({
      type: 'RECEIVED', source: inbound ? 'TICKET' : 'STOCK_OBJECT',
      at: inbound?.confirmedAt || inbound?.receivedAt || doc.fifoInboundTimestamp || doc.createdAt,
      title: 'Nhập kho', quantityChange: round(isRoll ? doc.initialLengthMeters : doc.initialQty),
      userId: inbound?.confirmedByUserId, ticketCode: inbound?.ticketCode,
    });
  }
  if (isRoll && doc.isRemnantRoll) {
    push({ type: 'REMNANT_CREATED', source: 'STOCK_OBJECT', at: doc.createdAt || doc.fifoInboundTimestamp,
      title: 'Tạo cây vải thừa', quantityChange: round(doc.initialLengthMeters),
      note: parent ? `Tách từ cây ${parent.rollBarcode}` : undefined });
  }

  // 3. Phiếu: xếp kệ, được chỉ định xuất, lấy hàng, bàn giao xuất
  let hasPutaway = false;
  tickets.forEach((ticket) => {
    const txTypes = txTypesByTicket.get(id(ticket._id)) || new Set();
    (ticket.putawayEvents || []).filter((e) => String(e.barcode || '').toUpperCase() === barcode).forEach((e) => {
      hasPutaway = true;
      if (PUTAWAY_TX.some((t) => txTypes.has(t))) return;
      push({ type: ticket.ticketType === 'INBOUND_FROM_REMNANT' ? 'REMNANT_PUTAWAY' : 'PUTAWAY', source: 'TICKET', at: e.at,
        title: ticket.ticketType === 'INBOUND_FROM_REMNANT' ? 'Xếp lại vải thừa lên kệ' : 'Xếp lên kệ',
        quantityChange: null, quantity: round(e.quantity), locationId: e.locationId, userId: e.byUserId, ticketCode: ticket.ticketCode });
    });
    if (!String(ticket.ticketType || '').startsWith('OUTBOUND')) return;
    (ticket.lines || []).forEach((line) => {
      (line.designatedSources || []).filter((s) => String(s.barcode || '').toUpperCase() === barcode).forEach((s) => {
        push({ type: 'DESIGNATED', source: 'TICKET', at: ticket.createdAt, title: 'Được chọn cho phiếu xuất',
          quantity: round(s.quantity), locationId: s.locationId, userId: ticket.createdByUserId, ticketCode: ticket.ticketCode,
          note: s.expectedUsageQty != null ? `Dự kiến dùng ${round(s.expectedUsageQty)} · thừa dự kiến ${round(s.expectedRemnantQty)}` : undefined });
        if (ticket.assignedAt) push({ type: 'ASSIGNED', source: 'TICKET', at: ticket.assignedAt, title: 'Quản lý duyệt, giao nhân viên lấy',
          ticketCode: ticket.ticketCode, userId: ticket.assignedStaffId, userRole: 'Nhân viên được giao' });
      });
      (line.pickedSources || []).filter((s) => String(s.barcode || '').toUpperCase() === barcode).forEach((s) => {
        push({ type: 'PICKED', source: 'TICKET', at: s.checkedAt, title: 'Lấy khỏi kệ (quét xuất)',
          quantity: round(s.checkedQuantity ?? s.quantity), locationId: s.locationId, userId: s.checkedByUserId, ticketCode: ticket.ticketCode });
      });
    });
    const issued = (ticket.lines || []).some((line) => (line.sources || []).some((s) => String(s.barcode || '').toUpperCase() === barcode));
    if (issued && ticket.confirmedAt && !txTypes.has('OUTBOUND_ISSUE_CUTTING')) {
      push({ type: 'ISSUED', source: 'TICKET', at: ticket.confirmedAt, title: 'Bàn giao, xuất kho',
        userId: ticket.confirmedByUserId, ticketCode: ticket.ticketCode });
    }
  });
  if (!hasPutaway && doc.putawayConfirmedAt && !transactions.some((tx) => PUTAWAY_TX.includes(tx.transactionType))) {
    push({ type: 'PUTAWAY', source: 'STOCK_OBJECT', at: doc.putawayConfirmedAt, title: 'Xác nhận lên kệ' });
  }

  // 4. Vải thừa: kỹ thuật viên báo, gom vào cây đại diện, kho báo sai lệch, kho xác nhận nhập lại, hủy
  let mergedIntoFromRequest = null;
  const mergedSourceSet = new Set(isRoll && Array.isArray(doc.mergedSourceBarcodes) ? doc.mergedSourceBarcodes : []);
  remnants.forEach((r) => {
    const code = r.requestCode;
    const receipt = r.generatedInboundTicketId?.ticketCode;
    if (r.isMergedReturn && Array.isArray(r.mergedSources) && r.mergedSources.length > 0) {
      const ownSrc = r.mergedSources.find(
        (s) => String(s.rollBarcode || '').toUpperCase() === barcode || id(s.rollId) === id(doc._id)
      );
      const isSecondary = r.sourceBarcode && String(r.sourceBarcode).toUpperCase() !== barcode;
      if (isSecondary) {
        if (!['CANCELLED', 'REJECTED'].includes(r.status)) {
          mergedIntoFromRequest = { barcode: r.sourceBarcode, requestCode: code, status: r.status };
        }
        const ownQty = round(ownSrc?.measuredRemnantLengthMeters ?? 0);
        push({
          type: 'REMNANT_REPORTED', source: 'REMNANT', at: r.requestedAt || r.createdAt,
          title: `Gộp vải thừa vào cây ${r.sourceBarcode}`,
          quantity: ownQty, userId: r.technicianId, ticketCode: code,
          note: `Gộp ${ownQty} m vào cây đại diện ${r.sourceBarcode} (Tổng gộp: ${round(r.measuredRemnantLengthMeters)} m) · ${REMNANT_LABELS[r.status] || r.status}`,
        });
        if (r.confirmedAt) {
          push({
            type: 'REMNANT_CONFIRMED', source: 'REMNANT', at: r.confirmedAt,
            title: `Kho xác nhận đã gộp vào cây ${r.sourceBarcode}`,
            quantity: ownQty, userId: r.confirmedByUserId, ticketCode: receipt || code,
            note: `Cây này coi như đã sử dụng hết và gộp phần dư vào cây ${r.sourceBarcode}.`,
          });
        }
        if (r.cancelledAt) {
          push({ type: 'REMNANT_CANCELLED', source: 'REMNANT', at: r.cancelledAt, title: 'Hủy yêu cầu gom vải thừa',
            userId: r.cancelledByUserId, ticketCode: code });
        }
        return;
      }
      // Cây hiện tại là cây đại diện nhận gộp
      r.mergedSources.forEach((s) => {
        if (s.rollBarcode && String(s.rollBarcode).toUpperCase() !== barcode) {
          mergedSourceSet.add(String(s.rollBarcode).toUpperCase());
        }
      });
      const sourcesDesc = r.mergedSources
        .map((s) => `${s.rollBarcode} (${round(s.measuredRemnantLengthMeters)} m)`)
        .join(' + ');
      push({
        type: 'REMNANT_REPORTED', source: 'REMNANT', at: r.requestedAt || r.createdAt,
        title: `Gom ${r.mergedSources.length} cây vải thừa về mã đại diện này`,
        quantity: round(r.measuredRemnantLengthMeters), userId: r.technicianId, ticketCode: code,
        note: `Nguồn gộp: ${sourcesDesc} · ${REMNANT_LABELS[r.status] || r.status}`,
      });
      if (r.discrepancyAt) push({ type: 'REMNANT_DISCREPANCY', source: 'REMNANT', at: r.discrepancyAt, title: 'Kho báo sai lệch vải thừa',
        ticketCode: code, note: r.discrepancyReason });
      if (r.confirmedAt) push({ type: 'REMNANT_CONFIRMED', source: 'REMNANT', at: r.confirmedAt, title: 'Kho xác nhận nhập lại vải thừa (đã gộp)',
        quantity: round(r.measuredRemnantLengthMeters), userId: r.confirmedByUserId, ticketCode: receipt || code });
      if (r.cancelledAt) push({ type: 'REMNANT_CANCELLED', source: 'REMNANT', at: r.cancelledAt, title: 'Hủy yêu cầu gom vải thừa',
        userId: r.cancelledByUserId, ticketCode: code });
      return;
    }

    push({ type: 'REMNANT_REPORTED', source: 'REMNANT', at: r.requestedAt || r.createdAt, title: 'Kỹ thuật viên báo vải thừa',
      quantity: round(r.measuredRemnantLengthMeters), userId: r.technicianId, ticketCode: code,
      note: `Đã dùng ${round(r.consumedCuttingLengthMeters)} / ${round(r.issuedLengthMeters)} · ${REMNANT_LABELS[r.status] || r.status}` });
    if (r.discrepancyAt) push({ type: 'REMNANT_DISCREPANCY', source: 'REMNANT', at: r.discrepancyAt, title: 'Kho báo sai lệch vải thừa',
      ticketCode: code, note: r.discrepancyReason });
    if (r.confirmedAt) push({ type: 'REMNANT_CONFIRMED', source: 'REMNANT', at: r.confirmedAt, title: 'Kho xác nhận nhập lại vải thừa',
      quantity: round(r.measuredRemnantLengthMeters), userId: r.confirmedByUserId, ticketCode: receipt || code });
    if (r.cancelledAt) push({ type: 'REMNANT_CANCELLED', source: 'REMNANT', at: r.cancelledAt, title: 'Hủy yêu cầu nhập lại',
      userId: r.cancelledByUserId, ticketCode: code });
  });

  // Tên vật tư, nhà cung cấp, kệ và người thực hiện
  const locationIds = [...new Set([doc.locationId, ...events.map((e) => e.locationId),
    ...(isRoll ? [] : (doc.allocations || []).map((a) => a.locationId))].map(id).filter(Boolean))];
  const userIds = [...new Set(events.map((e) => id(e.userId)).filter(Boolean))];
  const [material, supplier, locations, users] = await Promise.all([
    RawMaterial.findById(doc.rawMaterialId).select('materialCode materialName color widthCm gsm unit imageUrl images').lean(),
    doc.supplierId ? Supplier.findById(doc.supplierId).select('supplierName').lean() : null,
    locationIds.length ? WarehouseLocation.find({ _id: { $in: locationIds } }).select('locationCode rackName').lean() : [],
    userIds.length ? User.find({ _id: { $in: userIds } }).select('fullName employeeCode roleCode').lean() : [],
  ]);
  const locationCode = new Map(locations.map((l) => [id(l._id), l.locationCode]));
  const userById = new Map(users.map((u) => [id(u._id), u]));

  events.sort((a, b) => a.at - b.at);
  let previousLocation = null;
  const timeline = events.map((e) => {
    const loc = locationCode.get(id(e.locationId)) || null;
    const moved = loc && previousLocation && loc !== previousLocation ? previousLocation : null;
    if (loc) previousLocation = loc;
    const user = userById.get(id(e.userId));
    return {
      type: e.type, source: e.source, at: e.at, title: e.title, ticketCode: e.ticketCode || null,
      quantityChange: e.quantityChange ?? null, quantity: e.quantity ?? null, before: e.before ?? null, after: e.after ?? null,
      locationCode: loc, fromLocationCode: moved,
      user: user ? { fullName: user.fullName, employeeCode: user.employeeCode, roleCode: user.roleCode } : null,
      note: e.note || null,
    };
  });

  const currentLocations = isRoll ? [locationCode.get(id(doc.locationId))].filter(Boolean)
    : (doc.allocations || []).filter((a) => a.putawayQty > 0).map((a) => locationCode.get(id(a.locationId))).filter(Boolean);
  return {
    item: {
      kind, barcode, status: doc.status, statusLabel: ROLL_STATUS_LABELS[doc.status] || doc.status,
      materialCode: material?.materialCode, materialName: material?.materialName, color: material?.color,
      widthCm: (isRoll ? doc.measuredWidthCm : null) || material?.widthCm, gsm: material?.gsm ?? null,
      imageUrl: material?.images?.[0]?.url || material?.imageUrl || '',
      images: Array.isArray(material?.images) && material.images.length > 0
        ? material.images
        : (material?.imageUrl ? [{ url: material.imageUrl }] : []),
      unit: isRoll ? 'METER' : material?.unit,
      supplierName: doc.supplierNameSnapshot || supplier?.supplierName || null,
      supplierRollCode: isRoll ? doc.supplierRollCode || null : null, supplierLotCode: doc.supplierLotCode || null,
      initialQuantity: round(isRoll ? doc.initialLengthMeters : doc.initialQty),
      currentQuantity: round(isRoll ? doc.currentLengthMeters : doc.currentQty),
      pendingReturnQty: round(doc.pendingReturnQty), locationCodes: currentLocations,
      receivedAt: doc.fifoInboundTimestamp || null, isRemnantRoll: Boolean(doc.isRemnantRoll),
      parentBarcode: parent?.rollBarcode || null,
      mergedIntoBarcode: mergedIntoRoll?.rollBarcode || mergedIntoFromRequest?.barcode || null,
      mergedIntoRequestCode: mergedIntoFromRequest?.requestCode || null,
      mergedSourceBarcodes: [...mergedSourceSet],
      children: children.map((c) => ({ barcode: c.rollBarcode, currentQuantity: round(c.currentLengthMeters), status: c.status })),
    },
    timeline,
    // Các mốc không có dữ liệu trong hệ thống hiện tại để màn hình nói rõ giới hạn
    limitations: ['Chuyển kệ và kiểm kê theo từng cây chưa được ghi nhận nên không hiện trong dòng thời gian.'],
  };
}
