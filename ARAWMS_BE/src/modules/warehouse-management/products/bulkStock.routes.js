/*
 * File: bulkStock.routes.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Quản lý nhập / xuất kho thành phẩm hàng loạt theo phiếu (UC-061, UC-062, UC-063, UC-065)
 * 
 * Chức năng:
 * - Nhập kho hàng loạt (tạo barcode tự động, batch, product units)
 * - Xuất kho hàng loạt
 * - Quản lý ảnh barcode (upload Cloudinary)
 * - Phân bổ vị trí kệ
 */
import express from 'express';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import mongoose from 'mongoose';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import Product from '../../../models/Product.model.js';
import Sku from '../../../models/Sku.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import FinishedGoodsBulkDocument from '../../../models/FinishedGoodsBulkDocument.model.js';
import FinishedGoodsTicket from '../../../models/FinishedGoodsTicket.model.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import { assertWarehouseUnlockedForStocktake, findFrozenStocktake } from '../../../common/services/stocktakeLockGuard.js';
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { code128DataUrl, qrDataUrl } from '../../../common/services/codeImageRenderer.js';
import PutawayAllocation from '../../../models/PutawayAllocation.model.js';
import { confirmReceiptAllocation, fingerprint, parseLines, remainingQuantity } from '../location-layout/allocation.service.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';

/** Nhập thành phẩm xong: nhân viên kho có việc xếp kệ, kỹ thuật biết phiếu đã nhận, kế toán biết tồn thành phẩm đổi. */
const announceFinishedGoodsReceipt = (document, sourceTicket, hasAllocation, actor) => {
  const code = document.documentCode;
  const metadata = { documentId: String(document._id), documentCode: code, totalQuantity: document.totalQuantity };
  if (hasAllocation) notifyWorkflow({ actor, type: 'INBOUND_REQUEST', priority: 'HIGH', metadata,
    roles: { WAREHOUSE_STAFF: ROLE_PAGES.WAREHOUSE_STAFF.putaway },
    title: `Nhiệm vụ xếp kệ mới: ${code}`,
    message: `Quản lý kho đã nhập ${document.totalQuantity} sản phẩm và phân bổ ô. Vui lòng quét và xếp lên kệ.` });
  const technicianId = sourceTicket?.garmentInspection?.inspectedByTechId;
  if (technicianId) notifyWorkflow({ actor, type: 'INBOUND_REQUEST', metadata,
    users: [{ userId: technicianId, role: 'GARMENT_TECHNICIAN', url: ROLE_PAGES.GARMENT_TECHNICIAN.finishedInspection }],
    title: `Kho đã nhận phiếu ${sourceTicket.ticketCode || code}`,
    message: `Quản lý kho đã nhập kho ${document.totalQuantity} sản phẩm theo phiếu ${sourceTicket.ticketCode || ''} (chứng từ ${code}).` });
  notifyWorkflow({ actor, type: 'INBOUND_REQUEST', metadata,
    roles: { WAREHOUSE_ACCOUNTANT: ROLE_PAGES.WAREHOUSE_ACCOUNTANT.productValuation },
    title: `Nhập kho thành phẩm: ${code}`,
    message: `Kho thành phẩm vừa nhập ${document.totalQuantity} sản phẩm. Giá trị tồn kho thành phẩm đã thay đổi.` });
};
import { listWarehouseInboundProgress } from './warehouseInboundProgress.service.js';

const router = express.Router();

/** Tạo error object với status code */
const createBulkStockRequestError = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

// UC-065 - Nội dung QR của lệnh xuất thành phẩm: "FGOUT:v1:<mã bí mật>" (giống QR đơn hàng "PACK:v1:")
const OUTBOUND_QR_PREFIX = 'FGOUT:v1:';
/** UC-065 - Sinh mã bí mật mới cho QR lệnh xuất. */
const newOutboundQrToken = () => randomBytes(24).toString('hex');
/** UC-065 - Tách mã bí mật từ nội dung QR quét được; không đúng định dạng thì trả null. */
const parseOutboundQr = (value) => {
  const text = String(value || '').trim();
  if (!text.toUpperCase().startsWith(OUTBOUND_QR_PREFIX.toUpperCase())) return null;
  const token = text.slice(OUTBOUND_QR_PREFIX.length).toLowerCase();
  return /^[0-9a-f]{48}$/.test(token) ? token : null;
};
/** UC-065 - Mã bí mật QR của một lệnh xuất; lệnh tạo trước khi có QR thì cấp mã lần đầu khi quản lý in QR. */
const ensureOutboundQrToken = async (documentId) => {
  const current = await FinishedGoodsBulkDocument.findById(documentId).select('+qrToken').lean();
  if (current?.qrToken) return current.qrToken;
  const token = newOutboundQrToken();
  await FinishedGoodsBulkDocument.updateOne({ _id: documentId, qrToken: { $exists: false } }, { $set: { qrToken: token } });
  const saved = await FinishedGoodsBulkDocument.findById(documentId).select('+qrToken').lean();
  return saved?.qrToken || null;
};
/** UC-065 - Thao tác soạn / xuất phải gửi kèm đúng QR của lệnh đã quét lúc mở lệnh. */
const outboundQrMatches = async (documentId, qrValue) => {
  const token = parseOutboundQr(qrValue);
  if (!token) return false;
  const document = await FinishedGoodsBulkDocument.findById(documentId).select('+qrToken').lean();
  return Boolean(document?.qrToken) && document.qrToken === token;
};
const QR_REQUIRED_MESSAGE = 'Hãy quét QR của lệnh xuất kho trước khi quét sản phẩm.';

/** Validate số lượng nhập kho: expectedQty >= receivedQty >= quantity, repairQty = receivedQty - quantity */
export const receivingQuantityError = (item) => {
  const expected = Number(item?.expectedQty);
  const received = Number(item?.receivedQty);
  const accepted = Number(item?.quantity);
  if (item?.expectedQty === '' || item?.expectedQty == null ||
    !Number.isSafeInteger(expected) || expected < 1 || expected > 500)
    return 'Số xưởng bàn giao phải là số nguyên dương, tối đa 500.';
  if (item?.receivedQty === '' || item?.receivedQty == null ||
    !Number.isSafeInteger(received) || received < 1 || received > expected)
    return 'Số thực nhận phải là số nguyên dương và không vượt số xưởng bàn giao.';
  if (item?.quantity === '' || item?.quantity == null ||
    !Number.isSafeInteger(accepted) || accepted < 0 || accepted > received)
    return 'Số đạt nhập kho phải là số nguyên từ 0 đến số thực nhận.';
  if (item?.repairQty != null && item.repairQty !== '' &&
    Number(item.repairQty) !== received - accepted)
    return 'Số trả xưởng phải bằng thực nhận trừ đạt nhập kho.';
  return null;
};

/** Mỗi sản phẩm đạt phải được chỉ định đủ số lượng vào ô kệ trước khi xác nhận nhập. */
export const receiptAllocationError = (lines, allocations) => {
  const acceptedBySku = new Map(lines.map((line) => [String(line.skuId), Number(line.quantity)]));
  const allocatedBySku = new Map();
  for (const line of allocations) {
    const skuId = String(line.skuId || '');
    const quantity = Number(line.allocatedQuantity);
    if (!acceptedBySku.has(skuId) || !Number.isSafeInteger(quantity) || quantity < 1)
      return { code: 'INVALID_ALLOCATION', message: 'Ô kệ hoặc số lượng phân bổ không hợp lệ' };
    allocatedBySku.set(skuId, (allocatedBySku.get(skuId) || 0) + quantity);
  }
  for (const [skuId, accepted] of acceptedBySku) {
    const allocated = allocatedBySku.get(skuId) || 0;
    if (allocated > accepted)
      return { code: 'ALLOCATION_EXCEEDS_ACCEPTED', message: 'Phân bổ vượt số lượng đạt của SKU' };
    if (allocated < accepted)
      return { code: 'ALLOCATION_INCOMPLETE', message: 'Cần chọn đủ ô kệ cho toàn bộ số lượng đạt nhập kho' };
  }
  return null;
};

/** Trả về thông tin phiếu đã ghi và các barcode đã cấp, dùng khi client gửi lại cùng một yêu cầu (chống tạo trùng). */
const receiptResponse = (document) => ({ id: String(document._id), documentCode: document.documentCode,
  sourceTicketId: document.sourceTicketId ? String(document.sourceTicketId) : null,
  direction: document.direction, lineCount: document.items.length, totalQuantity: document.totalQuantity,
  items: document.direction === 'IN' ? document.items.map((item) => ({ skuId: String(item.skuId),
    barcodes: item.barcodes, expectedQty: item.expectedQty, receivedQty: item.receivedQty,
    acceptedQty: item.quantity, repairQty: item.repairQty, repairStatus: item.repairStatus })) : undefined });

/** Tạo "dấu vân tay" (hash) cho yêu cầu nhập / xuất đã chuẩn hóa, gắn với một khóa xác nhận.
 * Nếu dùng lại khóa đó nhưng thay đổi dòng hàng, ô kệ hoặc ghi chú thì phải từ chối. */
const confirmationPayloadHash = (body) => createHash('sha256').update(JSON.stringify({
  direction: body.direction, documentCode: String(body.documentCode || '').trim().toUpperCase(),
  sourceTicketId: String(body.sourceTicketId || ''),
  note: String(body.note || '').trim(),
  items: body.items, allocations: body.allocations || [],
})).digest('hex');

/** Tạo/lấy vị trí ảo FG-UNPLACED để chứa hàng chưa xếp kệ */
async function ensureUnplacedLocation() {
  const code = 'FG-UNPLACED';
  try {
    return await WarehouseLocation.findOneAndUpdate({ locationCode: code }, { $setOnInsert: {
      barcode: `LOC-${code}`, warehouseType: 'FINISHED_GOODS', zoneCode: 'SYSTEM',
      rackCode: 'UNPLACED', shelfCode: 'UNPLACED', maxCapacity: 1_000_000_000,
      layoutBin: false, isSystemUnplaced: true, status: 'ACTIVE',
    } }, { upsert: true, new: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return WarehouseLocation.findOne({ locationCode: code, isSystemUnplaced: true });
  }
}

/** Tạo/lấy khu cách ly hàng lỗi mặc định cho lệnh DEFECT_QUARANTINE_INBOUND */
async function ensureDefectQuarantineLocation() {
  const existing = await WarehouseLocation.findOne({
    warehouseType: 'DEFECT_QUARANTINE',
    status: 'ACTIVE',
    isDeleted: { $ne: true },
  });
  if (existing) return existing;
  const code = 'KHU-HANG-LOI-01';
  try {
    return await WarehouseLocation.findOneAndUpdate({ locationCode: code }, { $setOnInsert: {
      barcode: 'LOC-DEFECT-QUARANTINE-01', warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'DEFECT',
      rackCode: 'Q', shelfCode: '01', maxCapacity: 1_000_000_000,
      layoutBin: false, isQuarantine: true, status: 'ACTIVE',
    } }, { upsert: true, new: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return WarehouseLocation.findOne({ locationCode: code });
  }
}

/**
 * GET /bin-options - Lấy danh sách ô kệ còn chỗ trống (phục vụ UC-061 - Phân bổ vị trí nhập kho).
 * UC-061 - Tham số warehouseType chọn kho của ô: DEFECT_QUARANTINE (phiếu nhập hàng lỗi PNHL → ô của khu hàng lỗi
 * trên sơ đồ kho), mặc định FINISHED_GOODS (kho thành phẩm).
 */
router.get('/bin-options', async (req, res, next) => {
  try {
    const skuIds = String(req.query.skuIds || '').split(',').filter(Boolean);
    if (!skuIds.length || skuIds.length > 100 || skuIds.some((id) => !mongoose.isValidObjectId(id)))
      return sendError(res, 'SKU không hợp lệ', { code: 'INVALID_SKUS' }, 400);
    const warehouseType = req.query.warehouseType === 'DEFECT_QUARANTINE' ? 'DEFECT_QUARANTINE' : 'FINISHED_GOODS';
    const scope = { warehouseType, layoutBin: true, isDeleted: { $ne: true } };
    const locations = await WarehouseLocation.find(scope)
      .select('locationCode rackCode floorNo binNo maxCapacity currentOccupancy plannedReservedQty status isFrozenForStocktake')
      .sort({ rackCode: 1, floorNo: 1, binNo: 1 }).lean();
    const racks = new Map();
    for (const bin of locations) {
      const rackLabel = bin.locationCode.split('-T')[0];
      const rack = racks.get(rackLabel) || { rackLabel, capacity: 0, actual: 0, reserved: 0, available: 0 };
      rack.capacity += bin.maxCapacity;
      rack.actual += bin.currentOccupancy || 0;
      rack.reserved += bin.plannedReservedQty || 0;
      if (bin.status === 'ACTIVE' && !bin.isFrozenForStocktake)
        rack.available += Math.max(0, bin.maxCapacity - (bin.currentOccupancy || 0) - (bin.plannedReservedQty || 0));
      racks.set(rackLabel, rack);
    }
    const bins = locations.filter((bin) => bin.status === 'ACTIVE' && !bin.isFrozenForStocktake &&
      bin.maxCapacity > (bin.currentOccupancy || 0) + (bin.plannedReservedQty || 0));
    return sendSuccess(res, 'Ô kệ còn chỗ', { diagnostics: {
      totalBins: locations.length, withCapacity: locations.filter((bin) => bin.maxCapacity > 0).length },
      racks: [...racks.values()], bins: bins.map((bin) => ({ id: String(bin._id),
      locationCode: bin.locationCode, rackCode: bin.rackCode,
      rackLabel: bin.locationCode.split('-T')[0], floorNo: bin.floorNo, binNo: bin.binNo,
      maxCapacity: bin.maxCapacity, currentOccupancy: bin.currentOccupancy || 0,
      plannedReservedQty: bin.plannedReservedQty || 0,
      available: Math.max(0, bin.maxCapacity - (bin.currentOccupancy || 0) - (bin.plannedReservedQty || 0)) })) });
  } catch (error) { next(error); }
});

/**
 * GET /documents
 * 
 * Lấy danh sách 20 phiếu nhập/xuất gần nhất
 * 
 * THÔNG TIN TRẢ VỀ:
 * - documentCode, direction (IN/OUT)
 * - totalQuantity: tổng số sản phẩm
 * - unallocated: số sản phẩm chưa phân bổ vị trí
 * - pending: số sản phẩm đang chờ xếp
 * - placed: số sản phẩm đã xếp xong
 * 
 * TIẾN ĐỘ XẾP HÀNG:
 * Total = unallocated + pending + placed
 * 
 * TỰ ĐỘNG:
 * - Nếu phiếu nhập chưa có đủ ảnh barcode → schedule background job tạo ảnh
 */
/** UC-055 - Xem yêu cầu nhập thành phẩm: hàng đợi của kho chỉ lấy từ phiếu kiểm hàng (KCS) của Kỹ thuật may. */
router.get('/technical-requests', async (req, res, next) => {
  try {
    const tickets = await FinishedGoodsTicket.find({
      ticketType: { $in: ['INBOUND_FROM_SEWING', 'INBOUND_FROM_RETURN', 'DEFECT_QUARANTINE_INBOUND'] },
      isDeleted: { $ne: true },
    }).sort({ createdAt: -1 })
      .populate({ path: 'items.skuId', select: 'skuCode productId color size',
        populate: { path: 'productId', select: 'productCode productName' } })
      .populate('garmentInspection.inspectedByTechId', 'fullName username').lean();
    const documents = await FinishedGoodsBulkDocument.find({ sourceTicketId: { $in: tickets.map((item) => item._id) },
      direction: 'IN', isDeleted: { $ne: true } }).select('_id sourceTicketId documentCode').lean();
    const byTicket = new Map(documents.map((item) => [String(item.sourceTicketId), item]));
    return sendSuccess(res, 'Lệnh nhập thành phẩm từ nhân viên kỹ thuật', { requests: tickets.map((ticket) => {
      const document = byTicket.get(String(ticket._id));
      const lines = new Map();
      for (const item of ticket.items || []) {
        if (!(Number(item.expectedQty) > 0)) continue;
        const sku = item.skuId;
        const skuId = String(sku?._id || sku || '');
        const current = lines.get(skuId) || { skuId, skuCode: sku?.skuCode || '',
          productId: String(sku?.productId?._id || ''), productCode: sku?.productId?.productCode || '',
          productName: sku?.productId?.productName || '', color: sku?.color || '', size: sku?.size || '',
          totalQty: 0, expectedQty: 0, failedQty: 0, defectCategory: item.defectCategory || 'NONE',
          defectNote: item.defectNote || '', batchCode: item.batchCode || '', qrValue: item.qrValue || '',
          lots: [], unitBarcodes: [] };
        current.totalQty += Number(item.totalQty || ((Number(item.expectedQty) || 0) + (Number(item.failedQty) || 0)));
        current.expectedQty += Number(item.expectedQty) || 0;
        current.failedQty += Number(item.failedQty) || 0;
        if (item.batchCode) {
          current.lots.push({
            lotId: item.lotId ? String(item.lotId) : null,
            batchCode: item.batchCode,
            qrValue: item.qrValue || `LOT:FG:${item.batchCode}`,
            expectedQty: Number(item.expectedQty) || 0,
            failedQty: Number(item.failedQty) || 0,
            productionDate: item.productionDate || null,
            workshopName: item.workshopName || '',
            productionOrderCode: item.productionOrderCode || '',
            batchNote: item.batchNote || '',
          });
          if (!current.batchCode) current.batchCode = item.batchCode;
          if (!current.qrValue) current.qrValue = item.qrValue || `LOT:FG:${item.batchCode}`;
        }
        if (item.defectNote && !current.defectNote.includes(item.defectNote)) {
          current.defectNote = current.defectNote ? `${current.defectNote}; ${item.defectNote}` : item.defectNote;
        }
        if (Array.isArray(item.unitBarcodes) && item.unitBarcodes.length) {
          current.unitBarcodes.push(...item.unitBarcodes);
        }
        lines.set(skuId, current);
      }
      return { id: String(ticket._id), code: ticket.ticketCode, ticketType: ticket.ticketType, status: ticket.status,
        createdAt: ticket.createdAt, inspectedAt: ticket.garmentInspection?.inspectedAt,
        technician: ticket.garmentInspection?.inspectedByTechId?.fullName ||
          ticket.garmentInspection?.inspectedByTechId?.username || '',
        totalBatchQty: ticket.garmentInspection?.totalBatchQty || 0,
        passedQty: ticket.garmentInspection?.passedQty || 0,
        failedDefectQty: ticket.garmentInspection?.failedDefectQty || 0,
        qcNote: ticket.garmentInspection?.qcNote || '', defectAction: ticket.defectAction,
        lines: [...lines.values()], receiptId: document ? String(document._id) : null,
        receiptCode: document?.documentCode || '' };
    }) });
  } catch (error) { next(error); }
});

/** UC-062 - Kiểm tra một lần xác nhận nhập trước đó mà không tạo thêm tồn kho trong lúc client đang chờ thử lại. */
router.post('/confirmations/status', async (req, res, next) => {
  try {
    const key = String(req.body?.confirmationKey || '').trim();
    if (!key) return sendError(res, 'Thiếu mã xác nhận', { code: 'INVALID_CONFIRMATION' }, 400);
    const prior = await FinishedGoodsBulkDocument.findOne({ confirmationKey: key }).lean();
    if (prior && (prior.confirmationHash !== confirmationPayloadHash(req.body) ||
      (req.user?._id && prior.createdByUserId && String(prior.createdByUserId) !== String(req.user._id))))
      return sendError(res, 'Mã xác nhận thuộc nội dung khác', { code: 'CONFIRMATION_REUSED' }, 409);
    if (prior) return sendSuccess(res, 'Phiếu đã được xác nhận',
      { document: receiptResponse(prior), matchType: 'CONFIRMATION_KEY', confirmed: true });
    // Phiếu nhập có thể đã tới máy chủ qua một lần gửi khác. Phiếu nguồn là duy nhất,
    // nên khi phiếu nguồn đã được nhận thì thao tác cục bộ này không được gửi lại nữa.
    const sourceTicketId = String(req.body?.sourceTicketId || '');
    const documentCode = String(req.body?.documentCode || '').trim().toUpperCase();
    if (req.body?.direction === 'IN' && mongoose.isValidObjectId(sourceTicketId) && documentCode) {
      const received = await FinishedGoodsBulkDocument.findOne({ sourceTicketId,
        documentCode, direction: 'IN', isDeleted: { $ne: true } }).lean();
      if (received)
        return sendSuccess(res, 'Lệnh đã có phiếu nhập kho',
          { document: receiptResponse(received), matchType: 'SOURCE_TICKET', confirmed: true });
    }
    return sendSuccess(res, 'Chưa có phiếu được xác nhận với mã này',
      { confirmed: false, document: null, code: 'CONFIRMATION_NOT_FOUND' }, 200);
  } catch (error) { next(error); }
});

/** UC-063 - Xem tiến độ xếp kệ của các phiếu nhập đã xác nhận (cả kho nguyên phụ liệu và kho thành phẩm). */
router.get('/inbound-progress', async (req, res, next) => {
  try { return sendSuccess(res, 'Tiến độ nhập và xếp kệ',
    { receipts: await listWarehouseInboundProgress() }); }
  catch (error) { next(error); }
});

/** Bổ sung thông tin sản phẩm, SKU và vị trí cho một phiếu xuất thành phẩm */
async function populateOutboundDocument(doc) {
  const docObj = doc.toObject ? doc.toObject() : doc;
  const skuIds = (docObj.items || []).map((it) => it.skuId);
  const skus = await Sku.find({ _id: { $in: skuIds } }).select('skuCode skuBarcode color size productId').lean();
  const products = await Product.find({ _id: { $in: skus.map((s) => s.productId) } }).select('productName productCode thumbnailUrl').lean();

  const units = await ProductUnit.find({
    skuId: { $in: skuIds },
    inventoryStatus: 'AVAILABLE'
  }).populate('warehouseId', 'locationCode rackCode floorNo binNo').limit(50).lean();

  const bySku = new Map(skus.map((s) => [String(s._id), s]));
  const byProduct = new Map(products.map((p) => [String(p._id), p]));
  const locBySku = new Map();
  for (const u of units) {
    const k = String(u.skuId);
    if (!locBySku.has(k) && u.warehouseId) {
      locBySku.set(k, u.warehouseId);
    }
  }

  const items = (docObj.items || []).map((line) => {
    const sku = bySku.get(String(line.skuId));
    const product = byProduct.get(String(sku?.productId || line.productId));
    const loc = locBySku.get(String(line.skuId));
    return {
      productId: String(line.productId || sku?.productId || ''),
      productName: product?.productName || '',
      productCode: product?.productCode || '',
      thumbnailUrl: product?.thumbnailUrl || null,
      skuId: String(line.skuId),
      skuCode: sku?.skuCode || '',
      skuBarcode: sku?.skuBarcode || '',
      color: sku?.color || '',
      size: sku?.size || '',
      quantity: line.quantity,
      scannedQty: line.scannedQty || 0,
      scannedBarcodes: line.scannedBarcodes || [],
      location: loc ? {
        locationCode: loc.locationCode,
        rackCode: loc.rackCode,
        floorNo: loc.floorNo,
        binNo: loc.binNo,
      } : null,
      isCompleted: (line.scannedQty || 0) >= line.quantity,
    };
  });

  const totalScannedQty = items.reduce((sum, it) => sum + (it.scannedQty || 0), 0);
  const isAllScanned = items.length > 0 && items.every((it) => it.isCompleted);

  return {
    id: String(docObj._id),
    _id: String(docObj._id),
    documentCode: docObj.documentCode,
    code: docObj.documentCode,
    direction: docObj.direction,
    status: docObj.status || 'WAITING_PICKING',
    recipient: docObj.recipient || '',
    note: docObj.note || '',
    createdAt: docObj.createdAt,
    totalQuantity: docObj.totalQuantity,
    totalScannedQty,
    isAllScanned,
    // UC-065 - Lệnh đã có QR chưa (chỉ báo có / không, không trả mã bí mật); chỉ chính xác khi tài liệu được đọc kèm +qrToken
    hasQr: Boolean(docObj.qrToken),
    items,
    lines: items.map((it) => ({
      code: it.skuCode,
      name: it.productName,
      quantity: it.quantity,
      scannedQty: it.scannedQty,
    })),
  };
}

/** UC-065 - Xem danh sách yêu cầu / phiếu xuất thành phẩm. */
router.get('/outbound-documents', async (req, res, next) => {
  try {
    const documents = await FinishedGoodsBulkDocument.find({
      direction: 'OUT',
      isDeleted: { $ne: true },
    }).sort({ createdAt: -1 }).select('+qrToken').lean();

    const populated = await Promise.all(documents.map(populateOutboundDocument));
    return sendSuccess(res, 'Phiếu xuất kho thành phẩm', { documents: populated });
  } catch (error) { next(error); }
});

/** UC-065 - Xem chi tiết một phiếu xuất thành phẩm. */
router.get('/outbound-documents/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendError(res, 'Mã yêu cầu không hợp lệ', { code: 'INVALID_ID' }, 400);
    }
    const document = await FinishedGoodsBulkDocument.findOne({
      _id: req.params.id,
      direction: 'OUT',
      isDeleted: { $ne: true },
    }).select('+qrToken').lean();
    if (!document) {
      return sendError(res, 'Không tìm thấy yêu cầu xuất kho', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    const populated = await populateOutboundDocument(document);
    return sendSuccess(res, 'Chi tiết yêu cầu xuất kho thành phẩm', { document: populated });
  } catch (error) { next(error); }
});

/** UC-065 - Quản lý kho lấy QR của lệnh xuất thành phẩm để in và giao cho nhân viên kho. */
router.get('/outbound-documents/:id/qr', authorizeRole('OWNER', 'WAREHOUSE_MANAGER'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendError(res, 'Mã yêu cầu không hợp lệ', { code: 'INVALID_ID' }, 400);
    }
    const document = await FinishedGoodsBulkDocument.findOne({ _id: req.params.id, direction: 'OUT', isDeleted: { $ne: true } }).lean();
    if (!document) {
      return sendError(res, 'Không tìm thấy yêu cầu xuất kho', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    const token = await ensureOutboundQrToken(document._id);
    const qrValue = `${OUTBOUND_QR_PREFIX}${token}`;
    // UC-065 - Phiếu in là một "đơn xuất": QR, mã lệnh, người nhận, ghi chú của quản lý kho và danh sách SKU cần lấy
    return sendSuccess(res, 'QR lệnh xuất kho thành phẩm', {
      document: await populateOutboundDocument(document), qrValue, qrImageUrl: qrDataUrl(qrValue),
    });
  } catch (error) { next(error); }
});

/** UC-065 - Nhân viên kho quét QR lệnh xuất để mở lệnh (giống quét QR đơn khi đóng hàng). */
router.post('/outbound-documents/open-by-qr', async (req, res, next) => {
  try {
    const token = parseOutboundQr(req.body?.qrValue);
    if (!token) {
      return sendError(res, 'Mã vừa quét không phải QR lệnh xuất kho thành phẩm', { code: 'INVALID_OUTBOUND_QR' }, 400);
    }
    const document = await FinishedGoodsBulkDocument.findOne({ qrToken: token, direction: 'OUT', isDeleted: { $ne: true } }).select('+qrToken').lean();
    if (!document) {
      return sendError(res, 'Không tìm thấy lệnh xuất kho của QR này (QR cũ hoặc đã in lại)', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    if (document.status === 'COMPLETED') {
      return sendError(res, `Lệnh xuất ${document.documentCode} đã hoàn tất`, { code: 'ALREADY_COMPLETED' }, 400);
    }
    if (document.status === 'CANCELLED') {
      return sendError(res, `Lệnh xuất ${document.documentCode} đã bị hủy`, { code: 'CANCELLED' }, 400);
    }
    const populated = await populateOutboundDocument(document);
    return sendSuccess(res, `Đã mở lệnh xuất ${document.documentCode}`, { document: populated });
  } catch (error) { next(error); }
});

/** UC-065 - Nhân viên kho quét barcode sản phẩm cho phiếu xuất. */
router.post('/outbound-documents/:id/scan', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendError(res, 'Mã yêu cầu không hợp lệ', { code: 'INVALID_ID' }, 400);
    }
    if (!(await outboundQrMatches(req.params.id, req.body?.qrValue))) {
      return sendError(res, QR_REQUIRED_MESSAGE, { code: 'OUTBOUND_QR_REQUIRED' }, 403);
    }
    const rawBarcode = String(req.body?.barcode || '').trim();
    if (!rawBarcode) {
      return sendError(res, 'Vui lòng cung cấp mã barcode để quét', { code: 'BARCODE_REQUIRED' }, 400);
    }

    const document = await FinishedGoodsBulkDocument.findOne({
      _id: req.params.id,
      direction: 'OUT',
      isDeleted: { $ne: true },
    });
    if (!document) {
      return sendError(res, 'Không tìm thấy yêu cầu xuất kho', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    if (document.status === 'COMPLETED') {
      return sendError(res, 'Yêu cầu xuất kho này đã hoàn tất', { code: 'ALREADY_COMPLETED' }, 400);
    }
    if (document.status === 'CANCELLED') {
      return sendError(res, 'Yêu cầu xuất kho này đã bị hủy', { code: 'CANCELLED' }, 400);
    }

    // Kiểm tra barcode đã được quét trong phiếu này chưa
    const alreadyScanned = document.items.some((line) => line.scannedBarcodes?.includes(rawBarcode));
    if (alreadyScanned) {
      return sendError(res, `Mã tem ${rawBarcode} đã được quét trong yêu cầu này rồi`, { code: 'ALREADY_SCANNED' }, 400);
    }

    // UC-065 - Kho thành phẩm đang khóa kiểm kê thì không soạn hàng xuất
    const frozen = await findFrozenStocktake('FINISHED_GOODS');
    if (frozen) {
      return sendError(res, `Kho thành phẩm đang khóa kiểm kê (${frozen.sessionCode}); tạm dừng soạn hàng xuất.`, { code: 'STOCKTAKE_LOCKED' }, 409);
    }

    // UC-065 - Chỉ nhận tem barcode của từng chiếc (cấp khi nhập kho); mã SKU / barcode SKU không xác định được chiếc nào rời kho
    const matchedUnit = await ProductUnit.findOne({ barcode: rawBarcode }).lean();
    if (!matchedUnit) {
      const isSkuCode = await Sku.exists({ $or: [{ skuBarcode: rawBarcode }, { skuCode: rawBarcode.toUpperCase() }], isDeleted: { $ne: true } });
      return sendError(res, isSkuCode
        ? `Mã ${rawBarcode} là mã SKU. Hãy quét tem barcode dán trên từng chiếc sản phẩm.`
        : `Không tìm thấy tem sản phẩm với mã: ${rawBarcode}`,
      { code: isSkuCode ? 'UNIT_BARCODE_REQUIRED' : 'BARCODE_NOT_FOUND' }, isSkuCode ? 400 : 404);
    }
    // UC-065 - Tem phải còn trong kho bán được và không đang được quét cho một đơn đóng gói
    if (matchedUnit.inventoryStatus !== 'AVAILABLE') {
      return sendError(res, `Tem ${rawBarcode} không còn khả dụng trong kho thành phẩm (đã xuất, đã đóng đơn hoặc là hàng lỗi)`, { code: 'UNIT_UNAVAILABLE' }, 409);
    }
    if (matchedUnit.packingClaim) {
      return sendError(res, `Tem ${rawBarcode} đang được quét cho một đơn đang đóng gói`, { code: 'UNIT_CLAIMED_BY_PACKING' }, 409);
    }
    const matchedLine = document.items.find((line) => String(line.skuId) === String(matchedUnit.skuId));
    if (!matchedLine) {
      return sendError(res, `Sản phẩm quét (${rawBarcode}) không thuộc danh sách yêu cầu xuất kho này`, { code: 'SKU_NOT_IN_REQUEST' }, 400);
    }
    // UC-065 - Một chiếc chỉ được nằm trong một yêu cầu xuất đang soạn
    const otherDocument = await FinishedGoodsBulkDocument.findOne({
      _id: { $ne: document._id }, direction: 'OUT', isDeleted: { $ne: true },
      status: { $nin: ['COMPLETED', 'CANCELLED'] }, 'items.scannedBarcodes': rawBarcode,
    }).select('documentCode').lean();
    if (otherDocument) {
      return sendError(res, `Tem ${rawBarcode} đã được quét cho yêu cầu xuất ${otherDocument.documentCode}`, { code: 'UNIT_IN_OTHER_REQUEST' }, 409);
    }
    const matchedSku = await Sku.findById(matchedUnit.skuId).select('skuCode color size').lean();
    const registeredBarcode = matchedUnit.barcode;

    if ((matchedLine.scannedQty || 0) >= matchedLine.quantity) {
      return sendError(res, `Mặt hàng ${matchedSku?.skuCode || 'này'} đã quét đủ số lượng (${matchedLine.quantity} chiếc)`, { code: 'QUANTITY_REACHED' }, 400);
    }

    // Cập nhật số lượng đã quét và danh sách barcode
    matchedLine.scannedQty = (matchedLine.scannedQty || 0) + 1;
    if (!matchedLine.scannedBarcodes) matchedLine.scannedBarcodes = [];
    matchedLine.scannedBarcodes.push(registeredBarcode);
    document.status = 'PICKING';
    await document.save();

    const populated = await populateOutboundDocument(document);
    return sendSuccess(res, `Đã quét thành công ${matchedSku?.skuCode || registeredBarcode}`, {
      document: populated,
      scannedBarcode: registeredBarcode,
      matchedSku: matchedSku?.skuCode,
      lineScanned: matchedLine.scannedQty,
      lineTotal: matchedLine.quantity,
    });
  } catch (error) { next(error); }
});

/** UC-065 - Nhân viên kho gỡ một mã đã quét nhầm. */
router.post('/outbound-documents/:id/remove-scan', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendError(res, 'Mã yêu cầu không hợp lệ', { code: 'INVALID_ID' }, 400);
    }
    if (!(await outboundQrMatches(req.params.id, req.body?.qrValue))) {
      return sendError(res, QR_REQUIRED_MESSAGE, { code: 'OUTBOUND_QR_REQUIRED' }, 403);
    }
    const rawBarcode = String(req.body?.barcode || '').trim();
    const skuId = String(req.body?.skuId || '').trim();

    const document = await FinishedGoodsBulkDocument.findOne({
      _id: req.params.id,
      direction: 'OUT',
      isDeleted: { $ne: true },
    });
    if (!document) {
      return sendError(res, 'Không tìm thấy yêu cầu xuất kho', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    if (document.status === 'COMPLETED') {
      return sendError(res, 'Yêu cầu xuất kho này đã hoàn tất', { code: 'ALREADY_COMPLETED' }, 400);
    }

    let modified = false;
    for (const line of document.items) {
      if (skuId && String(line.skuId) !== skuId) continue;
      if (rawBarcode) {
        const idx = (line.scannedBarcodes || []).indexOf(rawBarcode);
        if (idx !== -1) {
          line.scannedBarcodes.splice(idx, 1);
          line.scannedQty = Math.max(0, (line.scannedQty || 1) - 1);
          modified = true;
          break;
        }
      } else if (skuId && (line.scannedQty || 0) > 0) {
        line.scannedQty = Math.max(0, line.scannedQty - 1);
        if (line.scannedBarcodes?.length) line.scannedBarcodes.pop();
        modified = true;
        break;
      }
    }

    if (!modified) {
      return sendError(res, 'Không tìm thấy mã vạch để hủy trong danh sách đã quét', { code: 'SCAN_NOT_FOUND' }, 404);
    }

    const totalScanned = document.items.reduce((s, l) => s + (l.scannedQty || 0), 0);
    if (totalScanned === 0) {
      document.status = 'WAITING_PICKING';
    }
    await document.save();

    const populated = await populateOutboundDocument(document);
    return sendSuccess(res, 'Đã gỡ mã quét thành công', { document: populated });
  } catch (error) { next(error); }
});

/** UC-065 - Nhân viên xác nhận soạn xong: thực hiện xuất kho và trừ tồn kho. */
router.post('/outbound-documents/:id/confirm', async (req, res, next) => {
  let session;
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendError(res, 'Mã yêu cầu không hợp lệ', { code: 'INVALID_ID' }, 400);
    }
    if (!(await outboundQrMatches(req.params.id, req.body?.qrValue))) {
      return sendError(res, QR_REQUIRED_MESSAGE, { code: 'OUTBOUND_QR_REQUIRED' }, 403);
    }
    const document = await FinishedGoodsBulkDocument.findOne({
      _id: req.params.id,
      direction: 'OUT',
      isDeleted: { $ne: true },
    });
    if (!document) {
      return sendError(res, 'Không tìm thấy yêu cầu xuất kho', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    }
    if (document.status === 'COMPLETED') {
      return sendError(res, 'Yêu cầu xuất kho này đã được hoàn tất trước đó', { code: 'ALREADY_COMPLETED' }, 400);
    }
    if (document.status === 'CANCELLED') {
      return sendError(res, 'Yêu cầu xuất kho này đã bị hủy', { code: 'CANCELLED' }, 400);
    }

    const totalScanned = document.items.reduce((sum, item) => sum + (item.scannedQty || 0), 0);
    if (totalScanned === 0) {
      return sendError(res, 'Chưa quét sản phẩm nào. Vui lòng quét mã sản phẩm trước khi xuất kho', { code: 'NOTHING_SCANNED' }, 400);
    }

    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'xác nhận xuất kho', session);

      // UC-065 - Bước 1: kiểm tra lại từng tem đã quét: đúng SKU của dòng, vẫn khả dụng, không bị đơn đóng gói giữ
      const allBarcodes = document.items.flatMap((line) => line.scannedBarcodes || []);
      if (allBarcodes.length !== totalScanned || new Set(allBarcodes).size !== allBarcodes.length)
        throw createBulkStockRequestError('Danh sách tem đã quét không khớp số lượng. Hãy gỡ và quét lại.', 'SCAN_MISMATCH', 409);
      const units = await ProductUnit.find({ barcode: { $in: allBarcodes } }).session(session).lean();
      const unitByBarcode = new Map(units.map((unit) => [unit.barcode, unit]));
      const groups = new Map();
      for (const line of document.items) {
        for (const barcode of line.scannedBarcodes || []) {
          const unit = unitByBarcode.get(barcode);
          if (!unit || unit.inventoryStatus !== 'AVAILABLE' || unit.packingClaim || String(unit.skuId) !== String(line.skuId) || !unit.batchId)
            throw createBulkStockRequestError(`Tem ${barcode} không còn khả dụng để xuất. Hãy gỡ tem này và quét chiếc khác.`, 'UNIT_UNAVAILABLE', 409);
          // UC-065 - Gom theo SKU + lô + ô kệ của chính chiếc đã quét để trừ đúng chỗ
          const key = `${unit.skuId}:${unit.batchId}:${unit.warehouseId}`;
          const group = groups.get(key) || { skuId: unit.skuId, batchId: unit.batchId, locationId: unit.warehouseId, quantity: 0 };
          group.quantity += 1;
          groups.set(key, group);
        }
      }

      // UC-065 - Bước 2: trừ lô (không lấn phần lô đang giữ cho đơn), trừ tồn SKU (không lấn phần đã giữ), giải phóng ô kệ
      const performedByUserId = req.user?._id || document.createdByUserId;
      const transactionNote = document.note || `Xuất kho thành phẩm theo yêu cầu ${document.documentCode}`;
      for (const group of groups.values()) {
        const batch = await FinishedGoodsBatch.updateOne({
          _id: group.batchId, skuId: group.skuId, locationId: group.locationId, isDefectQuarantine: { $ne: true },
          $expr: { $gte: [{ $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }, group.quantity] },
        }, { $inc: { currentOnHandQty: -group.quantity } }, { session });
        if (batch.matchedCount !== 1) throw createBulkStockRequestError(
          'Một số chiếc đã quét thuộc lô đang được giữ cho đơn hàng hoặc tồn lô đã thay đổi. Hãy gỡ và quét chiếc khác.', 'BATCH_STOCK_CHANGED', 409);
        const sku = await Sku.findOneAndUpdate({
          _id: group.skuId,
          $expr: { $gte: [{ $subtract: [{ $ifNull: ['$onHandQty', 0] }, { $ifNull: ['$reservedQty', 0] }] }, group.quantity] },
        }, { $inc: { onHandQty: -group.quantity } }, { new: true, session });
        if (!sku) throw createBulkStockRequestError('Tồn khả dụng của SKU không đủ hoặc đã thay đổi, vui lòng thử lại', 'STOCK_CHANGED', 409);
        const location = await WarehouseLocation.updateOne({ _id: group.locationId, currentOccupancy: { $gte: group.quantity } },
          { $inc: { currentOccupancy: -group.quantity } }, { session });
        if (location.matchedCount !== 1) throw createBulkStockRequestError('Số hàng trên ô kệ đã thay đổi, vui lòng thử lại', 'LOCATION_STOCK_CHANGED', 409);
        await InventoryTransaction.create([{
          transactionCode: `FGM-${randomUUID()}`,
          warehouseType: 'FINISHED_GOODS',
          itemType: 'FINISHED_SKU',
          skuId: group.skuId,
          locationId: group.locationId,
          transactionType: 'MANUAL_OUTBOUND',
          referenceModel: 'FinishedGoodsBulkDocument',
          referenceId: document._id,
          quantityChange: -group.quantity,
          onHandBefore: sku.onHandQty + group.quantity,
          onHandAfter: sku.onHandQty,
          unitCostSnapshot: sku.unitCogs || 0,
          totalValueSnapshot: group.quantity * (sku.unitCogs || 0),
          performedByUserId,
          note: transactionNote,
        }], { session });
      }

      // UC-065 - Bước 3: đánh dấu các chiếc đã rời kho (UNAVAILABLE); số dòng đổi phải đúng số tem đã quét
      const marked = await ProductUnit.updateMany(
        { barcode: { $in: allBarcodes }, inventoryStatus: 'AVAILABLE' },
        { $set: { inventoryStatus: 'UNAVAILABLE' } },
        { session }
      );
      if (marked.modifiedCount !== allBarcodes.length)
        throw createBulkStockRequestError('Một số tem vừa thay đổi trạng thái, vui lòng thử lại', 'UNIT_UNAVAILABLE', 409);

      document.status = 'COMPLETED';
      await document.save({ session });
    });

    publishRealtime('finished-goods:changed', {
      warehouseType: 'FINISHED_GOODS',
      direction: 'OUT',
      status: 'COMPLETED',
      documentId: String(document._id),
      documentCode: document.documentCode,
      totalQuantity: totalScanned,
      skuIds: document.items.map((i) => String(i.skuId)),
    });

    const populated = await populateOutboundDocument(document);
    return sendSuccess(res, `Đã xuất kho thành công ${totalScanned} sản phẩm thành phẩm`, {
      document: populated,
    });
  } catch (error) {
    if (error.status) return sendError(res, error.message, { code: error.code }, error.status);
    next(error);
  } finally {
    if (session) await session.endSession();
  }
});

/** UC-063 - Lấy danh sách 20 phiếu nhập / xuất gần nhất kèm tiến độ xếp hàng (xem mô tả chi tiết ở trên). */
router.get('/documents', async (req, res, next) => {
  try {
    const documents = await FinishedGoodsBulkDocument.find({ isDeleted: { $ne: true } })
      .sort({ createdAt: -1 }).limit(20).lean();
    const allocations = await PutawayAllocation.find({ sourceReceiptId: { $in: documents.map((item) => item._id) },
      status: 'CONFIRMED' }).select('sourceReceiptId lines').lean();
    const progress = new Map();
    for (const allocation of allocations) for (const line of allocation.lines) {
      const key = String(allocation.sourceReceiptId);
      const row = progress.get(key) || { pending: 0, placed: 0 };
      row.pending += remainingQuantity(line);
      row.placed += line.placedQuantity || 0;
      progress.set(key, row);
    }
    return sendSuccess(res, 'Phiếu kho gần đây', { documents: documents.map((document) => ({
      id: String(document._id), documentCode: document.documentCode, direction: document.direction,
      totalQuantity: document.totalQuantity, createdAt: document.createdAt,
      lineCount: document.items.length,
      unallocated: Math.max(0, document.totalQuantity - (progress.get(String(document._id))?.pending || 0) -
        (progress.get(String(document._id))?.placed || 0)),
      pending: progress.get(String(document._id))?.pending || 0,
      placed: progress.get(String(document._id))?.placed || 0,
      items: document.direction === 'IN' ? document.items.map((item) => ({
        barcodes: item.barcodes || [], expectedQty: item.expectedQty, receivedQty: item.receivedQty, acceptedQty: item.quantity,
        repairQty: item.repairQty,
        repairStatus: item.repairStatus,
      })) : [],
    })) });
  } catch (error) { next(error); }
});

/**
 * GET /documents/:id/barcodes - UC-057: Lấy danh sách tem barcode của 1 phiếu nhập
 * 
 * Lấy danh sách tem barcode của 1 phiếu nhập
 * 
 * DỮ LIỆU TRẢ VỀ:
 * - total: tổng số tem
 * - labels: mảng các tem {barcode, imageUrl, skuId, batchId}
 *   imageUrl là ảnh SVG (data URL) vẽ tại thời điểm gọi từ barcode lưu trong MongoDB
 * 
 * SỬ DỤNG:
 * - Hiển thị danh sách tem để in
 */
router.get('/documents/:id/barcodes', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 'Mã phiếu không hợp lệ', { code: 'INVALID_DOCUMENT' }, 400);
    const document = await FinishedGoodsBulkDocument.findOne({ _id: req.params.id, direction: 'IN', isDeleted: { $ne: true } })
      .select('documentCode totalQuantity items').lean();
    if (!document) return sendError(res, 'Không tìm thấy phiếu nhập', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    const units = await ProductUnit.find({ receivingDocumentId: document._id })
      .select('barcode skuId batchId').sort({ createdAt: 1 }).lean();
    return sendSuccess(res, 'Tem sản phẩm của phiếu nhập', { documentCode: document.documentCode,
      total: units.length,
      labels: units.map((unit) => ({ barcode: unit.barcode, imageUrl: code128DataUrl(unit.barcode),
        skuId: String(unit.skuId), batchId: String(unit.batchId) })) });
  } catch (error) { next(error); }
});

/**
 * GET /documents/pending-allocation
 * 
 * Lấy danh sách hàng chưa phân bổ vị trí kệ
 * 
 * CÔNG THỨC:
 * unallocated = (số sản phẩm ở staging) - (đã phân bổ nhưng chưa xếp)
 * 
 * staging: vị trí tạm (chưa có trên sơ đồ kho)
 * allocated: đã chỉ định ô kệ đích
 * placed: đã xếp xong vào ô
 * 
 * SỬ DỤNG:
 * - Hiển thị badge "X đơn chờ phân bổ"
 * - Dropdown chọn phiếu khi tạo putaway plan
 * - Dashboard quản lý kho
 */
router.get('/documents/pending-allocation', async (req, res, next) => {
  try {
    const receipts = await FinishedGoodsBulkDocument.find({ direction: 'IN', isDeleted: { $ne: true } })
      .select('documentCode totalQuantity').sort({ createdAt: -1 }).lean();
    const staging = await WarehouseLocation.find({ warehouseType: 'FINISHED_GOODS',
      layoutBin: { $ne: true }, isDeleted: { $ne: true } }).select('_id').lean();
    const [allocations, sources] = await Promise.all([
      PutawayAllocation.find({ sourceReceiptId: { $in: receipts.map((item) => item._id) },
        status: 'CONFIRMED' }).select('sourceReceiptId lines').lean(),
      ProductUnit.aggregate([{ $match: { receivingDocumentId: { $in: receipts.map((item) => item._id) },
        warehouseId: { $in: staging.map((item) => item._id) }, inventoryStatus: 'AVAILABLE' } },
      { $group: { _id: '$receivingDocumentId', quantity: { $sum: 1 } } }]),
    ]);
    const sourceCounts = new Map(sources.map((item) => [String(item._id), item.quantity]));
    const assigned = new Map();
    for (const allocation of allocations) for (const line of allocation.lines) {
      const key = String(allocation.sourceReceiptId);
      assigned.set(key, (assigned.get(key) || 0) + remainingQuantity(line));
    }
    return sendSuccess(res, 'Hàng chờ phân bổ', { receipts: receipts.map((receipt) => ({
      id: String(receipt._id), documentCode: receipt.documentCode,
      unallocated: Math.max(0, (sourceCounts.get(String(receipt._id)) || 0) - (assigned.get(String(receipt._id)) || 0)),
    })).filter((receipt) => receipt.unallocated > 0) });
  } catch (error) { next(error); }
});

/**
 * GET /documents/:id - UC-063: Xem chi tiết phiếu nhập
 * 
 * Lấy chi tiết phiếu + tiến độ xếp hàng
 * 
 * DỮ LIỆU TRẢ VỀ:
 * - document: thông tin phiếu (code, items, quantities)
 * - progress: tiến độ từng SKU
 *   + accepted: số đạt nhập kho
 *   + unallocated: chưa phân bổ
 *   + pending: đã phân bổ, chưa xếp
 *   + placed: đã xếp xong
 *   + rows: chi tiết từng allocation (allocationCode, location, quantities)
 * 
 * SỬ DỤNG:
 * - Màn hình chi tiết phiếu nhập
 * - Theo dõi tiến độ xếp hàng real-time
 * - Kiểm tra hàng đã vào kệ chưa
 */
router.get('/documents/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 'Mã phiếu không hợp lệ', { code: 'INVALID_DOCUMENT' }, 400);
    const document = await FinishedGoodsBulkDocument.findOne({ _id: req.params.id, isDeleted: { $ne: true } }).lean();
    if (!document) return sendError(res, 'Không tìm thấy phiếu', { code: 'DOCUMENT_NOT_FOUND' }, 404);
    const allocations = await PutawayAllocation.find({ sourceReceiptId: document._id, status: 'CONFIRMED' })
      .select('allocationCode lines')
      .populate('lines.targetLocationId', 'locationCode zoneCode rackCode rackName floorNo binNo').lean();
    return sendSuccess(res, 'Chi tiết phiếu kho', { document: receiptResponse(document),
      progress: document.items.map((item) => {
        const rows = allocations.flatMap((allocation) => allocation.lines.filter((line) =>
          String(line.skuId) === String(item.skuId)).map((line) => ({ allocationCode: allocation.allocationCode,
          location: line.targetLocationId, allocated: line.allocatedQuantity,
          pending: remainingQuantity(line), placed: line.placedQuantity || 0 })));
        return { skuId: String(item.skuId), accepted: item.quantity,
          unallocated: Math.max(0, item.quantity - rows.reduce((sum, row) => sum + row.pending + row.placed, 0)),
          pending: rows.reduce((sum, row) => sum + row.pending, 0),
          placed: rows.reduce((sum, row) => sum + row.placed, 0), rows };
      }) });
  } catch (error) { next(error); }
});

/**
 * POST /documents/:id/allocations - UC-061: Phân bổ vị trí nhập kho
 * 
 * Xác nhận phân bổ vị trí kệ cho hàng mới nhập
 * 
 * DỮ LIỆU GỬI LÊN:
 * {
 *   "idempotencyKey": "unique-key-123",
 *   "lines": [
 *     {
 *       "skuId": "674abc...",
 *       "targetLocationId": "674def...",
 *       "allocatedQuantity": 50
 *     }
 *   ]
 * }
 * 
 * KIỂM TRA DỮ LIỆU:
 * - Tổng allocatedQuantity <= số sản phẩm đạt nhập kho
 * - Location phải còn chỗ trống
 * - idempotencyKey để ngăn duplicate allocation
 * 
 * CƠ CHẾ:
 * - Tạo PutawayAllocation record
 * - Giữ chỗ trên ô kệ (plannedReservedQty)
 * - Nhân viên kho sau đó scan barcode để xếp hàng
 * 
 * AN TOÀN GIAO DỊCH:
 * - Dùng MongoDB session để đảm bảo tính toàn vẹn
 * - Nếu duplicate key → check hash để trả về allocation cũ
 */
router.post('/documents/:id/allocations', authorizeRole('OWNER', 'WAREHOUSE_MANAGER'), async (req, res, next) => {
  const key = String(req.body?.idempotencyKey || '').trim();
  if (!mongoose.isValidObjectId(req.params.id) || key.length < 8 || key.length > 100)
    return sendError(res, 'Yêu cầu phân bổ không hợp lệ', { code: 'INVALID_ALLOCATION' }, 400);
  let session;
  try {
    const lines = parseLines(req.body?.lines);
    const hash = fingerprint(lines);
    const prior = await PutawayAllocation.findOne({ idempotencyKey: key }).lean();
    if (prior) return String(prior.sourceReceiptId) === req.params.id && prior.confirmationHash === hash
      ? sendSuccess(res, 'Phân bổ đã được xác nhận', { allocation: prior })
      : sendError(res, 'Khóa phân bổ đã dùng cho nội dung khác', { code: 'ALLOCATION_REUSED' }, 409);
    session = await mongoose.startSession();
    let allocation;
    await session.withTransaction(async () => {
      allocation = await confirmReceiptAllocation(req.user, req.params.id, lines, session, key);
    });
    publishRealtime('warehouse-putaway:changed', { warehouseType: 'FINISHED_GOODS',
      receiptId: req.params.id, allocationId: String(allocation._id), reason: 'ALLOCATION_CONFIRMED' });
    notifyWorkflow({ actor: req.user, type: 'INBOUND_REQUEST', priority: 'HIGH',
      roles: { WAREHOUSE_STAFF: ROLE_PAGES.WAREHOUSE_STAFF.putaway },
      title: `Nhiệm vụ xếp kệ mới: ${allocation.allocationCode || ''}`.trim(),
      message: 'Quản lý kho vừa phân bổ ô cho hàng chờ xếp. Vui lòng quét và xếp lên kệ.',
      metadata: { allocationId: String(allocation._id), receiptId: req.params.id } });
    return sendSuccess(res, 'Đã giữ chỗ chờ xếp', { allocation }, 201);
  } catch (error) {
    if (error.code === 11000) {
      const prior = await PutawayAllocation.findOne({ idempotencyKey: key }).lean();
      if (prior && String(prior.sourceReceiptId) === req.params.id &&
        prior.confirmationHash === fingerprint(parseLines(req.body?.lines)))
        return sendSuccess(res, 'Phân bổ đã được xác nhận', { allocation: prior });
    }
    if (error.status) return sendError(res, error.message, { code: error.code }, error.status);
    if (error.code === 112 || error.hasErrorLabel?.('TransientTransactionError'))
      return sendError(res, 'Sức chứa vừa thay đổi; hãy kiểm tra lại', { code: 'STOCK_CHANGED' }, 409);
    if (error.code === 11000) return sendError(res, 'Phân bổ vừa được xác nhận; hãy tải lại',
      { code: 'ALLOCATION_CHANGED' }, 409);
    next(error);
  } finally { if (session) await session.endSession(); }
});

/**
 * POST /documents - UC-062 (nhập) / UC-065 (xuất): Xác nhận phiếu nhập kho hoặc tạo phiếu xuất thành phẩm
 * 
 * TẠO PHIẾU NHẬP/XUẤT KHO HÀNG LOẠT
 * ==================================
 * 
 * Đây là endpoint QUAN TRỌNG NHẤT của module!
 * 
 * DIRECTION: 'IN' (Nhập kho) hoặc 'OUT' (Xuất kho)
 * 
 * --- NHẬP KHO (IN) ---
 * DỮ LIỆU GỬI LÊN:
 * {
 *   "direction": "IN",
 *   "documentCode": "NH-2026-001",
 *   "confirmationKey": "unique-key-abc",  // Ngăn tạo trùng
 *   "locationId": "674...",               // Vị trí chứa hàng (optional)
 *   "note": "Nhập từ xưởng may",
 *   "items": [
 *     {
 *       "productId": "674...",
 *       "skuId": "674...",
 *       "expectedQty": 100,    // Xưởng bàn giao
 *       "receivedQty": 95,     // Thực nhận
 *       "quantity": 90,        // Đạt nhập kho
 *       "repairQty": 5         // Trả xưởng sửa (auto = receivedQty - quantity)
 *     }
 *   ],
 *   "allocations": [           // Optional: phân bổ luôn khi nhập
 *     {
 *       "skuId": "674...",
 *       "targetLocationId": "674...",
 *       "allocatedQuantity": 90
 *     }
 *   ]
 * }
 * 
 * LUỒNG XỬ LÝ NHẬP KHO:
 * 1. Validate số lượng (expectedQty >= receivedQty >= quantity)
 * 2. Kiểm tra SKU tồn tại và active
 * 3. Kiểm tra vị trí kho còn chỗ
 * 4. Tạo barcode cho từng sản phẩm (ARAxxxxxxxxxxxxxxxxxxxx)
 * 5. Tạo FinishedGoodsBatch
 * 6. Tạo ProductUnit cho từng barcode
 * 7. Cập nhật SKU.onHandQty (+quantity)
 * 8. Cập nhật Location.currentOccupancy
 * 9. Ghi InventoryTransaction
 * 10. Schedule background job tạo ảnh barcode
 * 11. Xử lý allocations nếu có (phân bổ vị trí ngay)
 * 
 * --- XUẤT KHO (OUT) ---
 * DỮ LIỆU GỬI LÊN:
 * {
 *   "direction": "OUT",
 *   "documentCode": "XK-2026-001",
 *   "note": "Xuất hủy lỗi",
 *   "items": [
 *     {
 *       "productId": "674...",
 *       "skuId": "674...",
 *       "quantity": 10
 *     }
 *   ]
 * }
 * 
 * LUỒNG XỬ LÝ XUẤT KHO:
 * 1. Kiểm tra tồn kho khả dụng (onHandQty - reservedQty >= quantity)
 * 2. Giảm SKU.onHandQty (-quantity)
 * 3. Ghi InventoryTransaction
 * 
 * KIỂM TRA DỮ LIỆU:
 * - documentCode: 2-80 ký tự, chỉ A-Z 0-9 . _ / -
 * - items: 1-100 dòng
 * - quantity mỗi dòng: IN (0-500), OUT (1-100,000)
 * - Tổng quantity: IN max 500, OUT không giới hạn
 * - Mỗi SKU chỉ xuất hiện 1 lần
 * - Không cho xuất hàng theo lô (phải dùng barcode)
 * 
 * CHỐNG TẠO TRÙNG:
 * - confirmationKey + confirmationHash ngăn tạo trùng phiếu
 * - Nếu retry với cùng key + hash → trả về phiếu cũ
 * - Nếu retry với cùng key + khác hash → lỗi CONFIRMATION_REUSED
 * 
 * AN TOÀN GIAO DỊCH:
 * - Tất cả thao tác trong 1 MongoDB session
 * - Nếu 1 bước fail → rollback toàn bộ
 * - Nếu conflict (version mismatch) → lỗi 409 STOCK_CHANGED
 * 
 * DỮ LIỆU TRẢ VỀ:
 * - document: {id, documentCode, direction, lineCount, totalQuantity}
 * - items: [{skuId, barcodes[], expectedQty, receivedQty, acceptedQty, repairQty}]
 *
 * Khóa xác nhận là bắt buộc cho cả nhập và xuất. Cùng người dùng gửi lại với nội dung giống hệt sẽ nhận
 * lại phiếu đã ghi thay vì ghi thêm một giao dịch tồn kho mới.
 */
router.post('/documents', authorizeRole('OWNER', 'WAREHOUSE_MANAGER'), async (req, res, next) => {
  const direction = req.body?.direction;
  const documentCode = String(req.body?.documentCode || '').trim().toUpperCase();
  const note = String(req.body?.note || '').trim();
  const items = req.body?.items;
  const locationId = req.body?.locationId;
  const confirmationKey = String(req.body?.confirmationKey || '').trim();
  const allocations = direction === 'IN' ? req.body?.allocations || [] : [];
  if (direction === 'IN' && Array.isArray(items)) {
    const invalidLine = items.findIndex((item) => receivingQuantityError(item));
    if (invalidLine !== -1) return sendError(res,
      `Dòng ${invalidLine + 1}: ${receivingQuantityError(items[invalidLine])}`,
      { code: 'INVALID_RECEIVING_QUANTITY' }, 400);
  }
  if (!confirmationKey || confirmationKey.length > 100 || (direction === 'IN' && !Array.isArray(allocations)))
    return sendError(res, 'Yêu cầu xác nhận kho không hợp lệ', { code: 'INVALID_CONFIRMATION' }, 400);
  const confirmationHash = confirmationPayloadHash(req.body);
  // Xử lý lần gửi đã ghi thành công trước đó trước khi kiểm tra tồn kho hoặc sức chứa ô kệ (vì các giá trị này có thể đã đổi).
  if (['IN', 'OUT'].includes(direction)) {
    const prior = await FinishedGoodsBulkDocument.findOne({ confirmationKey }).lean();
    if (prior) return prior.confirmationHash === confirmationHash && String(prior.createdByUserId) === String(req.user._id)
      ? sendSuccess(res, 'Phiếu kho đã được xác nhận', { document: receiptResponse(prior) })
      : sendError(res, 'Khóa xác nhận đã dùng cho nội dung khác', { code: 'CONFIRMATION_REUSED' }, 409);

    const activeStocktake = await findFrozenStocktake('FINISHED_GOODS');
    if (activeStocktake) {
      return sendError(
        res,
        `Kho thành phẩm đang khóa kiểm kê (${activeStocktake.sessionCode}); tạm dừng nhập/xuất kho.`,
        { code: 'STOCKTAKE_LOCKED' },
        409,
      );
    }
  }
  let sourceTicket = null;
  const ticketUnitBarcodesBySku = new Map();
  if (direction === 'IN') {
    if (!mongoose.isValidObjectId(req.body?.sourceTicketId))
      return sendError(res, 'Chỉ nhập kho từ lệnh của nhân viên kỹ thuật', { code: 'TECHNICAL_REQUEST_REQUIRED' }, 400);
    sourceTicket = await FinishedGoodsTicket.findOne({
      _id: req.body.sourceTicketId,
      ticketType: { $in: ['INBOUND_FROM_SEWING', 'INBOUND_FROM_RETURN', 'DEFECT_QUARANTINE_INBOUND'] },
      status: 'READY_TO_CONFIRM',
      isDeleted: { $ne: true },
    }).lean();
    if (!sourceTicket) return sendError(res, 'Lệnh kỹ thuật không còn chờ nhập kho',
      { code: 'TECHNICAL_REQUEST_UNAVAILABLE' }, 409);
    if (documentCode !== `NK-${sourceTicket.ticketCode}`)
      return sendError(res, 'Mã phiếu nhập phải theo lệnh kỹ thuật', { code: 'RECEIPT_CODE_MISMATCH' }, 400);
    const expected = new Map();
    for (const line of sourceTicket.items || []) {
      if (!(Number(line.expectedQty) > 0)) continue;
      const skuId = String(line.skuId);
      expected.set(skuId, (expected.get(skuId) || 0) + Number(line.expectedQty));
      if (Array.isArray(line.unitBarcodes) && line.unitBarcodes.length) {
        const list = ticketUnitBarcodesBySku.get(skuId) || [];
        list.push(...line.unitBarcodes);
        ticketUnitBarcodesBySku.set(skuId, list);
      }
    }
    const submitted = Array.isArray(items) ? items : [];
    if (new Set(submitted.map((item) => String(item.skuId))).size !== submitted.length)
      return sendError(res, 'SKU bị lặp trong phiếu nhập', { code: 'DUPLICATE_LINE' }, 400);
    if (submitted.length !== expected.size || new Set(submitted.map((item) => String(item.skuId))).size !== expected.size ||
      submitted.some((item) => !expected.has(String(item.skuId)) ||
        Number(item.expectedQty) !== expected.get(String(item.skuId)) ||
        Number(item.receivedQty) > expected.get(String(item.skuId))))
      return sendError(res, 'SKU hoặc số lượng không khớp lệnh kỹ thuật',
        { code: 'TECHNICAL_REQUEST_MISMATCH' }, 409);
    if (await FinishedGoodsBulkDocument.exists({ sourceTicketId: sourceTicket._id }))
      return sendError(res, 'Lệnh kỹ thuật đã có phiếu nhập kho', { code: 'REQUEST_ALREADY_RECEIVED' }, 409);
  }
  if (!['IN', 'OUT'].includes(direction) || !/^[A-Z0-9._/-]{2,80}$/.test(documentCode) ||
      note.length > 500 || !Array.isArray(items) || items.length < 1 || items.length > 100 ||
      (direction === 'IN' && locationId && !mongoose.isValidObjectId(locationId)) ||
      items.some((item) => !mongoose.isValidObjectId(item?.productId) ||
        (item?.skuId && !mongoose.isValidObjectId(item.skuId)) ||
        !Number.isSafeInteger(Number(item?.quantity)) || Number(item.quantity) < (direction === 'IN' ? 0 : 1) || Number(item.quantity) > (direction === 'IN' ? 500 : 100000) ||
        (direction === 'IN' && receivingQuantityError(item)))) {
    return sendError(res, 'Phiếu nhập/xuất không hợp lệ', { code: 'INVALID_BULK_DOCUMENT' }, 400);
  }
  if (direction === 'IN' && items.reduce((sum, item) => sum + Number(item.quantity), 0) > 500) {
    return sendError(res, 'Mỗi phiếu nhận tối đa 500 sản phẩm đạt', { code: 'TOO_MANY_UNITS' }, 400);
  }
  if (direction === 'IN' && items.reduce((sum, item) => sum + Number(item.receivedQty), 0) > 1000) {
    return sendError(res, 'Mỗi phiếu nhận tối đa 1000 sản phẩm', { code: 'TOO_MANY_RECEIVED_UNITS' }, 400);
  }
  const seen = new Set();
  for (const item of items) {
    const key = `${item.productId}:${item.skuId || ''}`;
    if (seen.has(key)) return sendError(res, 'Một SKU chỉ được xuất hiện một lần trong phiếu', { code: 'DUPLICATE_LINE' }, 400);
    seen.add(key);
  }

  let session;
  const isDefectInbound = direction === 'IN' && sourceTicket?.ticketType === 'DEFECT_QUARANTINE_INBOUND';
  try {
    const unplaced = direction === 'IN' && !locationId
      ? (isDefectInbound ? await ensureDefectQuarantineLocation() : await ensureUnplacedLocation())
      : null;
    if (direction === 'IN' && !locationId && !isDefectInbound && (!unplaced || unplaced.warehouseType !== 'FINISHED_GOODS' ||
      unplaced.status !== 'ACTIVE' || !unplaced.isSystemUnplaced))
      throw createBulkStockRequestError('Nguồn hàng chưa xếp không khả dụng', 'UNPLACED_SOURCE_UNAVAILABLE', 409);
    if (direction === 'IN' && !locationId && isDefectInbound && (!unplaced || unplaced.warehouseType !== 'DEFECT_QUARANTINE' ||
      unplaced.status !== 'ACTIVE'))
      throw createBulkStockRequestError('Khu cách ly hàng lỗi không khả dụng', 'DEFECT_LOCATION_UNAVAILABLE', 409);
    session = await mongoose.startSession();
    let saved;
    await session.withTransaction(async () => {
      const documentId = new mongoose.Types.ObjectId();
      const lines = [];
      const resolvedSkus = new Set();
      const expectedWarehouseType = isDefectInbound ? 'DEFECT_QUARANTINE' : 'FINISHED_GOODS';
      const location = direction === 'IN' ? await WarehouseLocation.findOne({
        _id: locationId || unplaced._id,
        warehouseType: expectedWarehouseType,
        ...(isDefectInbound ? {} : { layoutBin: { $ne: true } }),
        status: 'ACTIVE',
        isDeleted: { $ne: true },
      }).session(session) : null;
      if (direction === 'IN' && !location) throw createBulkStockRequestError(
        isDefectInbound ? 'Vị trí kho cách ly hàng lỗi không hợp lệ' : 'Vị trí kho thành phẩm không hợp lệ',
        'LOCATION_NOT_FOUND',
        404
      );
      for (const item of items) {
        const product = await Product.findOne({ _id: item.productId, isDeleted: { $ne: true } }).session(session);
        if (!product) throw createBulkStockRequestError('Không tìm thấy sản phẩm trong phiếu', 'PRODUCT_NOT_FOUND', 404);
        // Hàng hoàn (tốt hoặc lỗi) của sản phẩm / màu đã ngừng bán vẫn phải được nhận vào kho;
        // chỉ hàng mới (từ xưởng may / nhập thủ công) và hàng xuất mới yêu cầu SKU đang hoạt động.
        const isReturnInbound = direction === 'IN' &&
          ['INBOUND_FROM_RETURN', 'DEFECT_QUARANTINE_INBOUND'].includes(sourceTicket?.ticketType);
        if (!product.isActive && !isReturnInbound) throw createBulkStockRequestError(`Sản phẩm ${product.productCode} đã ngừng bán`, 'PRODUCT_INACTIVE', 409);
        let sku;
        if (item.skuId) {
          sku = await Sku.findOne({ _id: item.skuId, productId: product._id, isDeleted: { $ne: true } }).session(session);
        } else {
          const existing = await Sku.find({ productId: product._id, isDeleted: { $ne: true } }).limit(2).session(session);
          if (existing.length > 1) throw createBulkStockRequestError(`Hãy chọn SKU cho ${product.productCode}`, 'SKU_REQUIRED');
          if (existing.length === 1) sku = existing[0];
        }
        if (!sku) throw createBulkStockRequestError(`Không tìm thấy SKU cho ${product.productCode}`, 'SKU_NOT_FOUND', 404);
        if (!sku.isActive && !isReturnInbound) throw createBulkStockRequestError(`SKU ${sku.skuCode} đã ngừng sử dụng`, 'SKU_INACTIVE', 409);
        const resolvedKey = String(sku._id);
        if (resolvedSkus.has(resolvedKey)) throw createBulkStockRequestError(`SKU ${sku.skuCode} bị lặp trong phiếu`, 'DUPLICATE_LINE');
        resolvedSkus.add(resolvedKey);
        const quantity = Number(item.quantity);
        const before = sku.onHandQty || 0;
        // UC-065 - Chỉ được yêu cầu xuất phần tồn chưa giữ cho đơn hàng (tồn − đã giữ)
        const available = before - (sku.reservedQty || 0);
        if (direction === 'OUT' && available < quantity) {
          throw createBulkStockRequestError(`Tồn khả dụng của ${sku.skuCode} không đủ (khả dụng ${Math.max(0, available)}, yêu cầu ${quantity})`, 'INSUFFICIENT_STOCK', 409);
        }
        if (direction === 'IN') {
          const ticketBarcodes = [...new Set(ticketUnitBarcodesBySku.get(resolvedKey) || [])];
          let barcodes = [];

          if (isDefectInbound) {
            // Hàng lỗi nhập vào khu DEFECT_QUARANTINE: KHÔNG cộng tồn bán Sku.onHandQty.
            // Kho xác nhận nhận hàng: DEFECT_PENDING (kỹ thuật vừa chốt lỗi) -> DEFECTIVE (đang trong kho hàng lỗi).
            const receivedAt = new Date();
            if (quantity > 0) {
              // UC-062 - Nhận vào ô kệ của khu hàng lỗi trên sơ đồ kho: ô phải còn đủ chỗ
              // (đang có + đã giữ chỗ + số nhận ≤ sức chứa) rồi cộng số hàng vào ô để sơ đồ hiển thị đúng mức chứa.
              if (location.layoutBin) {
                const placed = await WarehouseLocation.updateOne({ _id: location._id, $expr: { $lte: [{ $add: [
                  { $ifNull: ['$currentOccupancy', 0] }, { $ifNull: ['$plannedReservedQty', 0] }, quantity] }, '$maxCapacity'] } },
                { $inc: { currentOccupancy: quantity } }, { session });
                if (!placed.modifiedCount) throw createBulkStockRequestError(
                  `Ô ${location.locationCode} không đủ chỗ cho ${quantity} chiếc hàng lỗi`, 'DEFECT_BIN_CAPACITY', 409);
              }
              await InventoryTransaction.create([{
                transactionCode: `FGD-${randomUUID()}`, warehouseType: 'DEFECT_QUARANTINE', itemType: 'FINISHED_SKU',
                skuId: sku._id, transactionType: 'DEFECT_QUARANTINE',
                referenceModel: 'FinishedGoodsBulkDocument', referenceId: documentId,
                locationId: location._id,
                quantityChange: quantity, onHandBefore: before, onHandAfter: before,
                unitCostSnapshot: sku.unitCogs || 0, totalValueSnapshot: quantity * (sku.unitCogs || 0), performedByUserId: req.user?._id, note,
              }], { session });

              const candidateBarcodes = ticketBarcodes.slice(0, quantity);
              const existingUnits = candidateBarcodes.length
                ? await ProductUnit.find({ barcode: { $in: candidateBarcodes }, skuId: sku._id }).session(session)
                : [];
              const existingSet = new Set(existingUnits.map((u) => u.barcode));
              if (existingUnits.length) {
                await ProductUnit.updateMany(
                  { _id: { $in: existingUnits.map((u) => u._id) } },
                  [
                    // UC-067, UC-101 - Lưu vòng đời cũ (phiếu nhập, lô, đơn đã đóng, thời điểm đóng) trước khi ghi đè bằng phiếu nhập lại
                    { $set: { previousCycles: { $concatArrays: [{ $ifNull: ['$previousCycles', []] }, [{
                      receivingDocumentId: '$receivingDocumentId', batchId: '$batchId',
                      orderId: { $ifNull: ['$packedOrderId', '$returnedFromOrderId'] }, packedAt: '$packedAt',
                      returnInspectionId: '$returnInspectionId', reentryDocumentId: documentId, endedAt: '$NOW',
                    }]] } } },
                    // UC-066, UC-101 - Đưa tem vào ô hàng lỗi theo phiếu nhập hàng lỗi
                    { $set: {
                      warehouseId: location._id,
                      receivingDocumentId: documentId,
                      inventoryStatus: 'DEFECTIVE',
                      defectReceivedAt: receivedAt,
                      packedOrderId: null,
                    } },
                  ],
                  { session }
                );
              }
              const missingCount = Math.max(0, quantity - existingUnits.length);
              const newBarcodes = Array.from({ length: missingCount }, () => `DEF${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`);
              if (newBarcodes.length) {
                await ProductUnit.insertMany(newBarcodes.map((barcode) => ({
                  barcode, barcodeFormat: 'CODE_128', skuId: sku._id,
                  warehouseId: location._id, receivingDocumentId: documentId,
                  inventoryStatus: 'DEFECTIVE', defectReceivedAt: receivedAt,
                })), { session });
              }
              barcodes = [...existingSet, ...newBarcodes];
            }
          } else {
            const delta = quantity;
            const updated = delta === 0 ? sku : await Sku.findOneAndUpdate(
              { _id: sku._id },
              { $inc: { onHandQty: delta } }, { new: true, session }
            );
            if (!updated) throw createBulkStockRequestError('Tồn kho đã thay đổi, hãy thử lại', 'STOCK_CHANGED', 409);
            if (delta !== 0) await InventoryTransaction.create([{
              transactionCode: `FGM-${randomUUID()}`, warehouseType: 'FINISHED_GOODS', itemType: 'FINISHED_SKU',
              skuId: sku._id, transactionType: 'MANUAL_INBOUND',
              referenceModel: 'FinishedGoodsBulkDocument', referenceId: documentId,
              locationId: location._id,
              quantityChange: delta, onHandBefore: before, onHandAfter: updated.onHandQty,
              unitCostSnapshot: sku.unitCogs || 0, totalValueSnapshot: quantity * (sku.unitCogs || 0), performedByUserId: req.user?._id, note,
            }], { session });

            if (quantity > 0) {
              const [batch] = await FinishedGoodsBatch.create([{
                batchCode: `FGB-${randomUUID()}`, skuId: sku._id, skuBarcode: sku.skuBarcode,
                locationId: location._id, initialQty: quantity, labeledQty: quantity, currentOnHandQty: quantity,
                fifoInboundTimestamp: new Date(),
              }], { session });

              // Với INBOUND_FROM_RETURN: ưu tiên khôi phục đúng ProductUnit gốc đã quét (giữ nguyên barcode cũ)
              const candidateBarcodes = sourceTicket?.ticketType === 'INBOUND_FROM_RETURN'
                ? ticketBarcodes.slice(0, quantity)
                : [];
              const restorableUnits = candidateBarcodes.length
                ? await ProductUnit.find({
                  barcode: { $in: candidateBarcodes },
                  skuId: sku._id,
                  inventoryStatus: { $in: ['UNAVAILABLE', 'DEFECTIVE'] },
                }).session(session)
                : [];
              // UC-101 - Hàng hoàn đã được kỹ thuật quét theo tem thì phải nhập lại đúng các tem đó; tem nào không còn
              // khôi phục được (đã đổi trạng thái / sai SKU) thì dừng, không cấp barcode mới thay thế
              if (restorableUnits.length !== candidateBarcodes.length) {
                const restored = new Set(restorableUnits.map((u) => u.barcode));
                const missing = candidateBarcodes.filter((code) => !restored.has(code));
                throw createBulkStockRequestError(`Tem hàng hoàn không khôi phục được: ${missing.join(', ')}`, 'RETURN_UNIT_MISMATCH', 409);
              }

              if (restorableUnits.length) {
                await ProductUnit.updateMany(
                  { _id: { $in: restorableUnits.map((u) => u._id) } },
                  [
                    // UC-067, UC-101 - Lưu vòng đời cũ (phiếu nhập, lô, đơn đã đóng, thời điểm đóng) trước khi ghi đè bằng phiếu nhập lại
                    { $set: { previousCycles: { $concatArrays: [{ $ifNull: ['$previousCycles', []] }, [{
                      receivingDocumentId: '$receivingDocumentId', batchId: '$batchId',
                      orderId: { $ifNull: ['$packedOrderId', '$returnedFromOrderId'] }, packedAt: '$packedAt',
                      returnInspectionId: '$returnInspectionId', reentryDocumentId: documentId, endedAt: '$NOW',
                    }]] } } },
                    // UC-101 - Khôi phục tem về khu chờ xếp kệ với lô và phiếu nhập lại, sẵn sàng bán
                    { $set: {
                      warehouseId: location._id,
                      batchId: batch._id,
                      receivingDocumentId: documentId,
                      inventoryStatus: 'AVAILABLE',
                      packedOrderId: null,
                    } },
                    { $unset: ['defectReason', 'packedAt'] },
                  ],
                  { session }
                );
              }

              const newCount = Math.max(0, quantity - restorableUnits.length);
              const newBarcodes = Array.from({ length: newCount }, () => `ARA${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`);
              if (newBarcodes.length) {
                await ProductUnit.insertMany(newBarcodes.map((barcode) => ({
                  barcode, barcodeFormat: 'CODE_128', skuId: sku._id,
                  warehouseId: location._id, batchId: batch._id,
                  receivingDocumentId: documentId, inventoryStatus: 'AVAILABLE',
                })), { session });
              }
              barcodes = [...restorableUnits.map((u) => u.barcode), ...newBarcodes];
            }
          }
          lines.push({ productId: product._id, skuId: sku._id, quantity,
            expectedQty: Number(item.expectedQty),
            receivedQty: Number(item.receivedQty), repairQty: Number(item.receivedQty) - quantity,
            repairStatus: Number(item.receivedQty) > quantity ? 'WAITING_RETURN' : undefined, barcodes });
        } else {
          // OUT: tạo yêu cầu xuất hàng loạt để Nhân viên kho soạn và quét barcode
          lines.push({ productId: product._id, skuId: sku._id, quantity, scannedQty: 0, scannedBarcodes: [] });
        }
      }
      if (direction === 'IN') {
        const totalAccepted = lines.reduce((sum, line) => sum + line.quantity, 0);
        const updatedLocation = await WarehouseLocation.findOneAndUpdate({
          _id: location._id, $expr: { $gte: [{ $subtract: ['$maxCapacity', { $ifNull: ['$currentOccupancy', 0] }] }, totalAccepted] },
        }, { $inc: { currentOccupancy: totalAccepted } }, { session, new: true });
        if (!updatedLocation) throw createBulkStockRequestError('Vị trí kho không đủ sức chứa', 'LOCATION_FULL', 409);
      }
      [saved] = await FinishedGoodsBulkDocument.create([{
        _id: documentId, documentCode, direction, items: lines,
        status: direction === 'OUT' ? 'WAITING_PICKING' : 'COMPLETED',
        recipient: req.body?.recipient || '',
        ...(direction === 'IN' ? { sourceTicketId: sourceTicket._id } : {}),
        ...(direction === 'IN' ? { locationId: location._id } : {}),
        // UC-065 - Lệnh xuất có QR riêng để nhân viên kho quét mở lệnh
        ...(direction === 'OUT' ? { qrToken: newOutboundQrToken() } : {}),
        // Phiếu và các thao tác ghi tồn kho dùng chung một transaction và một định danh thử lại cố định.
        confirmationKey, confirmationHash,
        totalQuantity: lines.reduce((total, line) => total + line.quantity, 0),
        note, createdByUserId: req.user?._id || new mongoose.Types.ObjectId(),
      }], { session });
      if (direction === 'IN') {
        if (!isDefectInbound) {
          const allocationError = receiptAllocationError(lines, allocations);
          if (allocationError) throw createBulkStockRequestError(allocationError.message, allocationError.code);
          if (allocations.length) await confirmReceiptAllocation(req.user, documentId, allocations, session);
        }
        const claimed = await FinishedGoodsTicket.updateOne(
          {
            _id: sourceTicket._id,
            ticketType: { $in: ['INBOUND_FROM_SEWING', 'INBOUND_FROM_RETURN', 'DEFECT_QUARANTINE_INBOUND'] },
            status: 'READY_TO_CONFIRM',
          },
          { $set: { status: 'COMPLETED' } },
          { session }
        );
        if (claimed.matchedCount !== 1) throw createBulkStockRequestError(
          'Lệnh kỹ thuật đã được xử lý', 'TECHNICAL_REQUEST_CHANGED', 409);
      }
    });
    if (direction === 'IN' && saved.totalQuantity > 0) {
      publishRealtime('finished-goods:changed', { warehouseType: 'FINISHED_GOODS', direction,
        documentId: String(saved._id), documentCode: saved.documentCode, totalQuantity: saved.totalQuantity,
        skuIds: saved.items.map((item) => String(item.skuId)) });
      if (allocations.length) publishRealtime('warehouse-putaway:changed', { warehouseType: 'FINISHED_GOODS',
        receiptId: String(saved._id), documentCode: saved.documentCode, reason: 'RECEIPT_AND_ALLOCATION_CONFIRMED' });
      publishRealtime('technical-inbound:changed', { ticketId: String(sourceTicket?._id || ''), documentCode: saved.documentCode });
      announceFinishedGoodsReceipt(saved, sourceTicket, allocations.length > 0, req.user);
    } else if (direction === 'OUT') {
      publishRealtime('finished-goods:changed', { warehouseType: 'FINISHED_GOODS', direction,
        status: saved.status,
        documentId: String(saved._id), documentCode: saved.documentCode, totalQuantity: saved.totalQuantity,
        skuIds: saved.items.map((item) => String(item.skuId)) });
    }
    return sendSuccess(res, direction === 'IN' ? 'Đã nhập kho hàng loạt' : 'Đã tạo yêu cầu xuất kho hàng loạt', {
      document: { id: String(saved._id), documentCode: saved.documentCode, direction: saved.direction,
        status: saved.status, recipient: saved.recipient,
        lineCount: saved.items.length, totalQuantity: saved.totalQuantity,
        items: direction === 'IN' ? saved.items.map((item) => ({ skuId: String(item.skuId), barcodes: item.barcodes, expectedQty: item.expectedQty,
          receivedQty: item.receivedQty, acceptedQty: item.quantity, repairQty: item.repairQty,
          repairStatus: item.repairStatus })) : saved.items.map((item) => ({
            skuId: String(item.skuId), quantity: item.quantity, scannedQty: item.scannedQty || 0,
          })) },
    }, 201);
  } catch (error) {
    // Lần gửi lại chạy song song có thể đụng unique index; chỉ trả về kết quả đã ghi đầu tiên nếu nội dung khớp.
    if (error.code === 11000) {
      const prior = await FinishedGoodsBulkDocument.findOne({ confirmationKey }).lean();
      if (prior?.confirmationHash === confirmationHash && String(prior.createdByUserId) === String(req.user._id))
        return sendSuccess(res, 'Phiếu kho đã được xác nhận', { document: receiptResponse(prior) });
    }
    if (error.status) return sendError(res, error.message, { code: error.code }, error.status);
    if (error.code === 112 || error.hasErrorLabel?.('TransientTransactionError'))
      return sendError(res, 'Sức chứa hoặc nguồn hàng vừa thay đổi; hãy kiểm tra lại và thử lại',
        { code: 'STOCK_CHANGED' }, 409);
    if (error.code === 11000 && direction === 'IN') return sendError(res,
      'Lệnh kỹ thuật đã có phiếu nhập kho', { code: 'REQUEST_ALREADY_RECEIVED' }, 409);
    if (error.code === 11000) return sendError(res, 'Số chứng từ hoặc mã SKU đã tồn tại', { code: 'DUPLICATE_DOCUMENT_OR_SKU' }, 409);
    next(error);
  } finally { if (session) await session.endSession(); }
});

export default router;
