/*
 * File: barcodeTracking.service.js
 * Author: Duy Anh
 * Date: 2026-11-18
 * Mô tả: UC-067 - Truy vết lịch sử barcode: lịch sử di chuyển phía kho của một barcode thành phẩm: nhập
 * kho, xếp lên kệ, rời kho và nhập lại sau khi hoàn hàng. Chỉ báo các sự kiện xảy ra trong kho; việc khách
 * trả hàng và kỹ thuật kiểm hàng không được tính.
 *
 * Hàng hoàn nhập lại kho dưới một barcode MỚI (cấp khi Quản lý kho xác nhận yêu cầu nhập hàng hoàn của
 * kỹ thuật). Liên kết barcode cũ -> barcode mới không được lưu, nên phải suy ra: đơn của sản phẩm cũ ->
 * phiên kiểm hàng hoàn của đơn đó -> phiếu yêu cầu nhập hàng hoàn -> phiếu nhập đã xác nhận -> sản phẩm cùng SKU.
 * Kết quả chỉ chính xác khi có đúng một sản phẩm khớp.
 *
 * Hàng hoàn nhập lại giữ nguyên barcode thì cùng một tem có nhiều vòng đời: vào kho -> xếp kệ -> đóng vào đơn ->
 * bàn giao -> kỹ thuật kiểm hàng hoàn -> vào lại kho -> xếp kệ lại. Vòng đời cũ lấy từ ProductUnit.previousCycles,
 * hoặc suy ra từ phiên kiểm hàng hoàn và lượt xếp kệ với dữ liệu nhập lại trước khi có trường này.
 */
import ProductUnit from '../../../models/ProductUnit.js';
import Sku from '../../../models/Sku.model.js';
import Product from '../../../models/Product.model.js';
import FinishedGoodsBulkDocument from '../../../models/FinishedGoodsBulkDocument.model.js';
import FinishedGoodsTicket from '../../../models/FinishedGoodsTicket.model.js';
import PutawayScanEvent from '../../../models/PutawayScanEvent.model.js';
import CarrierHandover from '../../../models/CarrierHandover.model.js';
import ReturnInspection from '../../../models/ReturnInspection.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import User from '../../../models/User.model.js';
import PutawayAllocation from '../../../models/PutawayAllocation.model.js';

// Các hàm tiện ích: chuyển id thành chuỗi, lấy tên người dùng, lấy mã vị trí
const id = (value) => String(value || '');
const MAX_CHAIN = 5;
const confirmedReceipt = { direction: 'IN', status: 'COMPLETED', isDeleted: { $ne: true } };

const userName = async (userId) => (userId ? (await User.findById(userId).select('fullName').lean())?.fullName || '' : '');
const locationCode = async (locationId) => (locationId
  ? (await WarehouseLocation.findById(locationId).select('locationCode').lean())?.locationCode || '' : '');

/** Phiếu nhập đã cấp sản phẩm này, kèm cờ cho biết có đến từ yêu cầu nhập hàng hoàn hay không. */
async function receiptOf(unit) {
  if (!unit.receivingDocumentId) return null;
  const document = await FinishedGoodsBulkDocument.findOne({ _id: unit.receivingDocumentId, ...confirmedReceipt })
    .select('documentCode sourceTicketId createdByUserId createdAt').lean();
  if (!document) return null;
  const ticket = document.sourceTicketId
    ? await FinishedGoodsTicket.findById(document.sourceTicketId).select('ticketCode ticketType').lean() : null;
  return { document, ticket, isReturn: ticket?.ticketType === 'INBOUND_FROM_RETURN',
    isDefect: ticket?.ticketType === 'DEFECT_QUARANTINE_INBOUND' };
}

/** Các sản phẩm bị kỹ thuật đánh giá lỗi và những gì đã xảy ra với chúng trong kho hàng lỗi. */
const DEFECT_STATUSES = ['DEFECT_PENDING', 'DEFECTIVE', 'DEFECT_OUT'];

/** Các sản phẩm cũ (đã giao theo đơn) mà một sản phẩm của phiếu nhập hàng hoàn có thể đã thay thế. */
async function previousCandidates(unit, receipt) {
  if (!receipt?.isReturn) return [];
  const inspections = await ReturnInspection.find({ inboundTicketId: receipt.ticket._id }).select('orderId').lean();
  if (!inspections.length) return [];
  return ProductUnit.find({ packedOrderId: { $in: inspections.map((item) => item.orderId) }, skuId: unit.skuId,
    _id: { $ne: unit._id } }).select('barcode').lean();
}

/** Các sản phẩm được cấp khi kho xác nhận nhập hàng hoàn của đơn chứa sản phẩm này (cùng SKU). */
async function nextCandidates(unit) {
  if (!unit.packedOrderId) return { receipt: null, units: [] };
  const inspections = await ReturnInspection.find({ orderId: unit.packedOrderId, inboundTicketId: { $ne: null } })
    .select('inboundTicketId').lean();
  if (!inspections.length) return { receipt: null, units: [] };
  const receipt = await FinishedGoodsBulkDocument.findOne({ ...confirmedReceipt,
    sourceTicketId: { $in: inspections.map((item) => item.inboundTicketId) } })
    .sort({ createdAt: 1 }).select('documentCode createdAt createdByUserId').lean();
  if (!receipt) return { receipt: null, units: [] };
  const units = await ProductUnit.find({ receivingDocumentId: receipt._id, skuId: unit.skuId }).select('barcode').lean();
  return { receipt, units };
}

/**
 * UC-067, UC-101 - Các vòng đời trước của tem (trước mỗi lần hàng hoàn được nhập lại giữ nguyên barcode).
 * Có previousCycles thì dùng luôn; nếu không, với phiếu nhập hàng hoàn / hàng lỗi thì suy ra đơn cũ từ phiên kiểm hàng
 * hoàn có quét tem này, và phiếu nhập cũ từ lượt xếp kệ thuộc phiếu nhập khác phiếu hiện tại.
 */
async function previousCyclesOf(unit, receipt, scanReceiptIds) {
  if (unit.previousCycles?.length) return unit.previousCycles;
  if (!receipt?.ticket || !(receipt.isReturn || receipt.isDefect)) return [];
  // UC-101 - Phiên kiểm hàng hoàn đã gửi yêu cầu nhập (lệnh nhập của phiếu hiện tại) và có quét đúng tem này
  const inspection = await ReturnInspection.findOne({ inboundTicketId: receipt.ticket._id, 'scannedUnits.unitBarcode': unit.barcode })
    .select('_id orderId').lean()
    || await ReturnInspection.findOne({ 'scannedUnits.unitBarcode': unit.barcode, orderId: unit.returnedFromOrderId || null })
      .select('_id orderId').lean();
  // UC-064 - Phiếu nhập cũ: phiếu của lượt xếp kệ khác phiếu nhập hiện tại
  const oldReceiptId = scanReceiptIds.find((receiptId) => receiptId && receiptId !== id(unit.receivingDocumentId)) || null;
  if (!inspection && !oldReceiptId) return [];
  return [{ receivingDocumentId: oldReceiptId, orderId: inspection?.orderId || null, returnInspectionId: inspection?._id || null,
    reentryDocumentId: unit.receivingDocumentId }];
}

/** UC-064 - Sự kiện xếp kệ của các lượt xếp cho sẵn. */
async function putawayEvents(scans) {
  const events = [];
  for (const scan of scans) {
    events.push({ type: 'PUTAWAY', at: scan.createdAt, title: 'Xếp lên kệ',
      details: [`Kệ ${await locationCode(scan.targetLocationId) || '—'}`, `Nhân viên kho: ${await userName(scan.actorId) || '—'}`] });
  }
  return events;
}

/** UC-062 - Sự kiện vào kho theo phiếu nhập (nhập mới, vào lại kho hàng hoàn hoặc vào kho hàng lỗi). */
async function receiptEvent(receipt, fallbackAt) {
  if (!receipt) return { type: 'IN', at: fallbackAt, title: 'Vào kho', details: ['Không xác định được phiếu nhập'] };
  return { type: receipt.isReturn ? 'REENTRY' : 'IN', at: receipt.document.createdAt,
    title: receipt.isReturn ? 'Vào lại kho (hàng hoàn)' : receipt.isDefect ? 'Vào kho hàng lỗi' : 'Vào kho',
    details: [`Phiếu nhập ${receipt.document.documentCode}`,
      receipt.ticket ? `Lệnh nhập ${receipt.ticket.ticketCode}` : null,
      `Quản lý kho duyệt: ${await userName(receipt.document.createdByUserId) || '—'}`].filter(Boolean) };
}

/**
 * UC-067 - Sự kiện của một vòng đời đã kết thúc: vào kho, xếp kệ, đóng vào đơn (UC-092), bàn giao vận chuyển (UC-095)
 * và kỹ thuật kiểm hàng hoàn (UC-100) trước khi tem được nhập lại kho.
 */
async function previousCycleEvents(unit, cycle, scansByReceipt) {
  const events = [];
  const receipt = cycle.receivingDocumentId ? await receiptOf({ receivingDocumentId: cycle.receivingDocumentId }) : null;
  if (receipt || cycle.receivingDocumentId) events.push(await receiptEvent(receipt, null));
  events.push(...await putawayEvents(scansByReceipt.get(id(cycle.receivingDocumentId)) || []));
  if (cycle.orderId) {
    // UC-092 - Đóng vào đơn: thời điểm đóng lấy theo vòng đời, nếu thiếu thì theo thời điểm đóng của đơn
    const order = await SalesOrder.findById(cycle.orderId)
      .select('orderCode warehouseFulfillment.packedAt warehouseFulfillment.packedByStaffId warehouseFulfillment.waybillCode warehouseFulfillment.handedOverAt warehouseFulfillment.handedOverByName warehouseFulfillment.returnInspectionId').lean();
    const fulfillment = order?.warehouseFulfillment || {};
    events.push({ type: 'OUT', at: cycle.packedAt || fulfillment.packedAt || null, title: 'Ra kho · Đóng vào đơn',
      details: [`Đơn ${order?.orderCode || '—'}`, fulfillment.packedByStaffId ? `Nhân viên đóng: ${await userName(fulfillment.packedByStaffId) || '—'}` : null].filter(Boolean),
      orderCode: order?.orderCode || '' });
    // UC-095 - Bàn giao vận chuyển: theo biên bản quét bàn giao, nếu không có thì theo thời điểm bàn giao của đơn
    const handover = await CarrierHandover.findOne({ orderId: cycle.orderId }).select('waybillCode scannedAt scannedByName').lean();
    if (handover || fulfillment.handedOverAt) events.push({ type: 'HANDOVER', at: handover?.scannedAt || fulfillment.handedOverAt,
      title: 'Bàn giao vận chuyển',
      details: [`Vận đơn ${handover?.waybillCode || fulfillment.waybillCode || '—'}`,
        (handover?.scannedByName || fulfillment.handedOverByName) ? `Người bàn giao: ${handover?.scannedByName || fulfillment.handedOverByName}` : null].filter(Boolean) });
    // UC-100 - Kỹ thuật kiểm hàng hoàn: kết quả và tình trạng của đúng tem này trong phiên kiểm
    const inspection = await ReturnInspection.findOne(cycle.returnInspectionId || fulfillment.returnInspectionId
      ? { _id: cycle.returnInspectionId || fulfillment.returnInspectionId }
      : { orderId: cycle.orderId, 'scannedUnits.unitBarcode': unit.barcode })
      .select('inspectionCode inspectedAt inspectionResult scannedUnits returnWaybillCode').lean();
    if (inspection) {
      const scanned = (inspection.scannedUnits || []).find((item) => item.unitBarcode === unit.barcode);
      events.push({ type: 'REENTRY', at: inspection.inspectedAt || scanned?.scannedAt, title: 'Hàng hoàn · Kỹ thuật kiểm',
        details: [`Phiên kiểm ${inspection.inspectionCode || '—'}`,
          inspection.returnWaybillCode ? `Vận đơn hoàn ${inspection.returnWaybillCode}` : null,
          scanned?.disposition === 'RESTOCK_SALEABLE' ? 'Kết quả: đạt, nhập lại kho bán'
            : scanned?.disposition ? `Kết quả: ${scanned.disposition === 'DEFECT' ? 'lỗi, chuyển kho hàng lỗi' : scanned.disposition}` : null,
          scanned?.note ? `Ghi chú: ${scanned.note}` : null].filter(Boolean) });
    }
  }
  return events;
}

/** Các sự kiện của một barcode bên trong kho, cũ nhất trước. */
async function unitEvents(unit, receipt) {
  const events = [];
  // UC-064, UC-067 - Gom các lượt xếp kệ theo phiếu nhập của phân bổ để tách lượt xếp của từng vòng đời
  const scans = await PutawayScanEvent.find({ productUnitId: unit._id }).sort({ createdAt: 1 }).lean();
  const allocations = scans.length ? await PutawayAllocation.find({ _id: { $in: scans.map((scan) => scan.allocationId) } })
    .select('sourceReceiptId').lean() : [];
  const receiptByAllocation = new Map(allocations.map((item) => [id(item._id), id(item.sourceReceiptId)]));
  const scansByReceipt = new Map();
  for (const scan of scans) {
    const key = receiptByAllocation.get(id(scan.allocationId)) || '';
    if (!scansByReceipt.has(key)) scansByReceipt.set(key, []);
    scansByReceipt.get(key).push(scan);
  }
  // UC-067, UC-101 - Vòng đời trước khi hàng hoàn được nhập lại (giữ nguyên barcode)
  const cycles = await previousCyclesOf(unit, receipt, [...scansByReceipt.keys()]);
  const previousOrderIds = new Set(cycles.map((cycle) => id(cycle.orderId)).filter(Boolean));
  for (const cycle of cycles) events.push(...await previousCycleEvents(unit, cycle, scansByReceipt));
  const previousReceiptIds = new Set(cycles.map((cycle) => id(cycle.receivingDocumentId)).filter(Boolean));
  // UC-064 - Lượt xếp của vòng đời hiện tại: mọi lượt không thuộc phiếu nhập của vòng đời trước
  const currentScans = scans.filter((scan) => !previousReceiptIds.has(receiptByAllocation.get(id(scan.allocationId)) || ''));
  if (receipt) {
    events.push({ type: receipt.isReturn ? 'REENTRY' : 'IN', at: receipt.document.createdAt,
      title: receipt.isReturn ? 'Vào lại kho (hàng hoàn)' : receipt.isDefect ? 'Vào kho hàng lỗi' : 'Vào kho',
      details: [`Phiếu nhập ${receipt.document.documentCode}`,
        receipt.ticket ? `Lệnh nhập ${receipt.ticket.ticketCode}` : null,
        `Quản lý kho duyệt: ${await userName(receipt.document.createdByUserId) || '—'}`].filter(Boolean) });
  } else {
    events.push({ type: 'IN', at: unit.createdAt, title: 'Vào kho', details: ['Dữ liệu cũ, không có phiếu nhập'] });
  }
  events.push(...await putawayEvents(currentScans));
  const isDefect = DEFECT_STATUSES.includes(unit.inventoryStatus);
  const writeOff = unit.inventoryStatus === 'STOCKTAKE_WRITE_OFF' ? unit.stocktakeWriteOff : null;
  if (writeOff) {
    // Điểm kết thúc: kiểm kê phát hiện hỏng / không thấy, quản lý kho điều chỉnh loại khỏi kho.
    if (writeOff.countedAt) events.push({ type: 'STOCKTAKE', at: writeOff.countedAt, title: 'Kiểm kê',
      details: [`Phiên ${writeOff.sessionCode || '—'}`, `Ô ${await locationCode(writeOff.locationId) || '—'}`,
        writeOff.reason === 'DAMAGED' ? 'Phát hiện hàng hỏng' : 'Không đếm thấy trên kệ'] });
    events.push({ type: 'WRITE_OFF', at: writeOff.at,
      title: writeOff.reason === 'DAMAGED' ? 'Loại khỏi kho · Hàng hỏng khi kiểm kê' : 'Loại khỏi kho · Thất lạc khi kiểm kê',
      details: [`Phiên kiểm kê ${writeOff.sessionCode || '—'}`, writeOff.note ? `Ghi chú: ${writeOff.note}` : null,
        `Người điều chỉnh: ${await userName(writeOff.byUserId) || '—'}`].filter(Boolean) });
  }
  if (unit.inventoryStatus !== 'AVAILABLE' && !writeOff) {
    // Nhận hàng lỗi vào kho hàng lỗi sẽ xóa packedOrderId; đơn gốc vẫn lưu ở returnedFromOrderId.
    const orderId = unit.packedOrderId || (isDefect ? unit.returnedFromOrderId : null);
    // UC-067 - Đơn đã hiện trong vòng đời trước thì không lặp lại sự kiện đóng đơn / bàn giao
    if (orderId && previousOrderIds.has(id(orderId))) { /* đã hiển thị ở vòng đời trước */ } else if (orderId) {
      const order = await SalesOrder.findById(orderId).select('orderCode').lean();
      events.push({ type: 'OUT', at: unit.packedAt, title: 'Ra kho · Đóng vào đơn',
        details: [`Đơn ${order?.orderCode || '—'}`], orderCode: order?.orderCode || '' });
      const handover = await CarrierHandover.findOne({ orderId, 'packedUnitsSnapshot.barcode': unit.barcode })
        .select('waybillCode scannedAt scannedByName').lean();
      if (handover) events.push({ type: 'HANDOVER', at: handover.scannedAt, title: 'Bàn giao vận chuyển',
        details: [`Vận đơn ${handover.waybillCode}`, handover.scannedByName ? `Người bàn giao: ${handover.scannedByName}` : null].filter(Boolean) });
    } else if (!isDefect) {
      const outbound = await FinishedGoodsBulkDocument.findOne({ direction: 'OUT', 'items.scannedBarcodes': unit.barcode })
        .select('documentCode recipient').lean();
      events.push({ type: 'OUT', at: unit.packedAt, title: 'Ra kho · Xuất kho theo phiếu',
        details: [outbound ? `Phiếu xuất ${outbound.documentCode}` : 'Phiếu xuất không xác định',
          outbound?.recipient ? `Người nhận: ${outbound.recipient}` : null].filter(Boolean) });
    }
  }
  if (isDefect) {
    // UC-067 - Bỏ qua nếu phiên kiểm của đơn này đã hiện trong vòng đời trước
    if (unit.inspectedAt && !previousOrderIds.has(id(unit.returnedFromOrderId))) events.push({ type: 'REENTRY', at: unit.inspectedAt, title: 'Hàng hoàn · Kỹ thuật đánh giá lỗi',
      details: [unit.defectReason ? `Lý do: ${unit.defectReason}` : 'Không ghi lý do'] });
    // Sản phẩm đã có từ trước giữ phiếu nhập hàng lỗi làm receivingDocumentId (đã hiển thị ở trên); phần này xử lý các trường hợp còn lại.
    if (unit.defectReceivedAt && !receipt?.isDefect) events.push({ type: 'IN', at: unit.defectReceivedAt, title: 'Vào kho hàng lỗi',
      details: [`Vị trí ${await locationCode(unit.warehouseId) || '—'}`] });
    if (unit.defectOutAt) events.push({ type: 'OUT', at: unit.defectOutAt, title: 'Xuất kho hàng lỗi',
      details: [`Lý do: ${unit.defectOutReason || '—'}`, `Người xuất: ${await userName(unit.defectOutBy) || '—'}`] });
  }
  return events.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
}

// Trạng thái hiện tại của sản phẩm: đang ở vị trí nào, thuộc đơn nào
async function currentState(unit) {
  if (unit.inventoryStatus === 'DEFECT_PENDING') return { code: 'DEFECT_PENDING', label: 'Hàng lỗi · chờ nhập kho hàng lỗi' };
  if (unit.inventoryStatus === 'DEFECTIVE') {
    return { code: 'DEFECTIVE', label: `Trong kho hàng lỗi${await locationCode(unit.warehouseId).then((code) => (code ? ` (${code})` : ''))}` };
  }
  if (unit.inventoryStatus === 'DEFECT_OUT') return { code: 'DEFECT_OUT', label: 'Đã xuất khỏi kho hàng lỗi' };
  if (unit.inventoryStatus === 'STOCKTAKE_WRITE_OFF') {
    const w = unit.stocktakeWriteOff || {};
    return { code: 'STOCKTAKE_WRITE_OFF', label: `Đã loại khỏi kho khi kiểm kê · ${w.reason === 'DAMAGED' ? 'hàng hỏng' : 'thất lạc'}${w.sessionCode ? ` (${w.sessionCode})` : ''}` };
  }
  if (unit.inventoryStatus !== 'AVAILABLE') return { code: 'OUT', label: 'Đã ra kho' };
  const location = await WarehouseLocation.findById(unit.warehouseId).select('locationCode layoutBin').lean();
  return location?.layoutBin ? { code: 'ON_SHELF', label: `Trên kệ ${location.locationCode}` }
    : { code: 'UNPLACED', label: 'Chờ xếp kệ' };
}

/** UC-067 - Toàn bộ lịch sử trong kho của một barcode, lần theo hàng hoàn sang barcode được cấp khi nhập lại. */
export async function getBarcodeTimeline(rawBarcode) {
  const barcode = String(rawBarcode || '').trim();
  if (!barcode) throw Object.assign(new Error('Nhập hoặc quét barcode sản phẩm'), { status: 400, code: 'NO_BARCODE' });
  const found = await ProductUnit.findOne({ barcode }).lean()
    || await ProductUnit.findOne({ barcode: barcode.toUpperCase() }).lean();
  if (!found) throw Object.assign(new Error(`Không tìm thấy barcode sản phẩm ${barcode}`), { status: 404, code: 'BARCODE_NOT_FOUND' });

  // Lần ngược về các barcode trước đó của cùng sản phẩm khi liên kết còn rõ ràng.
  const chain = [found];
  const notes = [];
  while (chain.length < MAX_CHAIN) {
    const head = chain[0];
    const candidates = await previousCandidates(head, await receiptOf(head));
    if (candidates.length > 1) notes.push(`Barcode ${head.barcode} được cấp khi vào lại kho; không xác định được barcode trước đó (một trong: ${candidates.map((item) => item.barcode).join(', ')}).`);
    if (candidates.length !== 1) break;
    chain.unshift(await ProductUnit.findById(candidates[0]._id).lean());
  }

  // Lần xuôi từ barcode đang tìm, theo mỗi lần nhập lại sang barcode được cấp cho lần đó.
  let reentryPending = null;
  while (chain.length < MAX_CHAIN) {
    const next = await nextCandidates(chain[chain.length - 1]);
    if (!next.units.length) break;
    if (next.units.length > 1) { reentryPending = next; break; }
    chain.push(await ProductUnit.findById(next.units[0]._id).lean());
  }

  const segments = [];
  for (const unit of chain) {
    segments.push({ barcode: unit.barcode, searched: unit.barcode === found.barcode,
      events: await unitEvents(unit, await receiptOf(unit)) });
  }
  if (reentryPending) {
    segments[segments.length - 1].events.push({ type: 'REENTRY', at: reentryPending.receipt.createdAt,
      title: 'Vào lại kho (hàng hoàn)',
      details: [`Phiếu nhập ${reentryPending.receipt.documentCode}`,
        `Quản lý kho duyệt: ${await userName(reentryPending.receipt.createdByUserId) || '—'}`,
        'Được cấp barcode mới, là một trong các barcode bên dưới'],
      candidateBarcodes: reentryPending.units.map((item) => item.barcode) });
  }

  const last = chain[chain.length - 1];
  const sku = await Sku.findById(found.skuId).select('skuCode color size productId').lean();
  const product = sku ? await Product.findById(sku.productId).select('productCode productName').lean() : null;
  return {
    barcode: found.barcode,
    product: { id: id(product?._id), productCode: product?.productCode || '', productName: product?.productName || '',
      skuCode: sku?.skuCode || '', color: sku?.color || '', size: sku?.size || '' },
    current: reentryPending
      ? { barcode: last.barcode, code: 'REENTERED_UNKNOWN', label: `Đã vào lại kho qua phiếu ${reentryPending.receipt.documentCode}, barcode mới chưa xác định` }
      : { barcode: last.barcode, ...(await currentState(last)) },
    segments, notes,
  };
}

