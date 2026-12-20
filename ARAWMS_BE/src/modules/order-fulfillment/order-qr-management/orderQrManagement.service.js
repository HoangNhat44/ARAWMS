/*
 * File: orderQrManagement.service.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: UC-091 - Tra cứu đơn hàng thật và quản lý mã QR (token) của đơn để in tem / soạn hàng.
 */
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import SalesOrder from '../../../models/SalesOrder.model.js';
import Sku from '../../../models/Sku.model.js';
import Product from '../../../models/Product.model.js';
import FinishedGoodsBatch from '../../../models/FinishedGoodsBatch.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import PackingSession from '../../../models/PackingSession.js';
import { usablePickLocationFilter } from './orderReservation.service.js';
import { ensurePackingIndexes } from '../packing-verification/packingIndexes.js';
import { canViewOrder, canIssueQr, hasCarrierWaybill } from '../../../common/services/orderAccessService.js';
import { code128DataUrl, qrDataUrl } from '../../../common/services/codeImageRenderer.js';
import { carrierCodAmount, requiredNoteLabel, shippingSender } from '../../../common/services/shippingLabelData.js';

const QR_PREFIX = 'PACK:v1:';
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const blockedStatuses = new Set(['CANCELLED', 'RETURNED', 'RETURN_COMPLETED']);

/** Sinh giá trị QR chỉ chứa một token ngẫu nhiên 256-bit. */
export const generateOrderQrValue = () => `${QR_PREFIX}${randomBytes(32).toString('hex')}`;

/** Chỉ chấp nhận đúng tiền tố QR đã cấu hình và định dạng token của nó. */
export const parseQrValue = (value) => {
  if (typeof value !== 'string' || !value.startsWith(QR_PREFIX)) return null;
  const token = value.slice(QR_PREFIX.length);
  return TOKEN_PATTERN.test(token) ? token : null;
};

// Đọc thông tin QR (kèm token ẩn) của đơn
const embeddedQr = (orderId) => SalesOrder.findById(orderId).select('+qr.token').lean();

/** Ảnh QR được vẽ từ token lưu trong MongoDB ở mỗi lần gọi; không tải ảnh lên đâu cả. */
const qrResponse = (token) => {
  const qrValue = `${QR_PREFIX}${token}`;
  return { qrValue, qrImageUrl: qrDataUrl(qrValue) };
};

/** Chuyển đơn hàng thành các trường dùng cho tem và đóng gói.
 * Lấy giá trị hiển thị cho các dòng SKU và bỏ đi giá vốn, thông tin giữ hàng nội bộ.
 */
export const publicOrderDetail = (order) => {
  const fulfillment = order.warehouseFulfillment || {};
  const financial = order.financialSummary || {};
  // Đơn bán tại quầy không đi GHN nên không có vận đơn, thu hộ hay hướng dẫn giao hàng.
  const shipsByCarrier = order.orderType !== 'POS_DIRECT';
  const waybillCode = fulfillment.waybillCode || order.shipping?.carrierCode || null;
  return {
  id: String(order._id),
  orderCode: order.orderCode,
  orderType: order.orderType || null,
  status: order.status,
  channel: order.channel || null,
  externalOrderNo: order.externalOrderNo || order.sourceDetails?.externalOrderCode || null,
  createdAt: order.createdAt || null,
  confirmedAt: order.confirmedAt || null,
  sender: shipsByCarrier ? shippingSender() : null,
  customer: order.customer ? {
    code: order.customer.code || null,
    name: order.customer.name || null,
    phone: order.customer.phone || null,
  } : null,
  recipientName: order.recipient?.name || order.shippingRecipient?.name || null,
  recipient: (order.recipient || order.shippingRecipient) ? {
    name: (order.recipient || order.shippingRecipient).name,
    phone: (order.recipient || order.shippingRecipient).phone,
    address: order.recipient
      ? [order.recipient.addressLine, order.recipient.ward, order.recipient.district, order.recipient.province].filter(Boolean).join(', ')
      : order.shippingRecipient.address,
    // Khu vực giao (phường, quận) in riêng trên tem để shipper phân tuyến nhanh.
    area: order.recipient ? [order.recipient.ward, order.recipient.district].filter(Boolean).join(', ') || null : null,
  } : null,
  paymentMethod: order.paymentMethod || null,
  paymentStatus: order.paymentStatus || null,
  shipping: shipsByCarrier ? {
    carrierName: fulfillment.carrierName || order.shipping?.marketplaceCarrierName || 'GHN',
    waybillCode,
    // Giữ tên cũ cho màn đóng hàng đang đọc carrierCode.
    carrierCode: waybillCode,
    carrierStatusName: fulfillment.ghnStatusName || null,
    expectedDeliveryAt: fulfillment.ghnExpectedDeliveryTime || order.expectedDeliveryAt || null,
    feeCustomer: financial.shippingFee ?? order.shipping?.feeCustomer ?? null,
    requiredNote: requiredNoteLabel(),
  } : null,
  amounts: (order.amounts || order.financialSummary) ? {
    subtotal: order.amounts?.subtotal ?? financial.itemsSubtotal ?? null,
    discount: order.amounts?.discount ?? financial.discountAmount ?? null,
    shippingFee: financial.shippingFee ?? null,
    total: order.amounts?.total ?? financial.totalOrderAmount ?? null,
    // Số shipper thu phải khớp cod_amount đã gửi GHN (không gồm phí ship), không dùng expectedCodAmount.
    codAmount: order.amounts?.codAmount ?? (shipsByCarrier && order.financialSummary ? carrierCodAmount(order) : null),
  } : null,
  items: order.items.map((item) => ({
    skuId: String(item.skuId),
    skuCode: item.skuCode || null,
    name: item.name || item.productName || order.variantDetails?.[String(item.skuId)]?.productName || null,
    color: item.color || order.variantDetails?.[String(item.skuId)]?.color?.name ||
      order.variantDetails?.[String(item.skuId)]?.color || null,
    size: item.size || order.variantDetails?.[String(item.skuId)]?.size?.name ||
      order.variantDetails?.[String(item.skuId)]?.size || null,
    quantity: item.quantity ?? item.orderedQty,
    unitPrice: item.unitPrice ?? item.unitSalePrice ?? null,
    discountAmount: item.discountAmount ?? null,
    lineTotal: item.lineTotal ?? ((item.orderedQty != null && item.unitSalePrice != null)
      ? item.orderedQty * item.unitSalePrice : null),
    packedBarcodes: order.packedBarcodesBySku?.[String(item.skuId)] || [],
  })),
  // Model lưu ghi chú ở `notes`; `note` chỉ còn để tương thích dữ liệu cũ.
  note: order.notes || order.note || null,
  packingStatus: order.warehouseFulfillment?.packagingVideoUrl || order.packing?.videoPublicId
    ? 'VIDEO_SAVED' : order.packing?.isComplete ? 'LEGACY_COMPLETE' : 'NOT_STARTED',
  packagingVideoUrl: order.warehouseFulfillment?.packagingVideoUrl || null,
  // UC-100 - Link video kiểm hàng hoàn (khui kiện) của lần kiểm gần nhất, hiển thị cạnh video đóng hàng
  returnUnboxingVideoUrl: order.warehouseFulfillment?.returnUnboxingVideoUrl || null,
  };
};

/** Tìm đơn MongoDB đang hoạt động và bổ sung thông tin hiển thị của SKU. */
export const findOrder = async (idOrCode) => {
  if (typeof idOrCode !== 'string' || !idOrCode.trim()) return null;
  const value = idOrCode.trim();
  const query = mongoose.isValidObjectId(value)
    ? { $or: [{ _id: value }, { orderCode: value }] }
    : { orderCode: value };
  const order = await SalesOrder.findOne({ ...query, isDeleted: { $ne: true } }).lean();
  if (!order) return null;
  const [skus, packedUnits, packingSessions] = await Promise.all([
    Sku.find({ _id: { $in: order.items.map((item) => item.skuId) } })
      .select('productId styleName color size').lean(),
    ProductUnit.find({ $or: [{ packedOrderId: order._id }, { returnedFromOrderId: order._id }] })
      .select('barcode skuId').lean(),
    PackingSession.find({ orderId: order._id }).select('scannedUnits').lean(),
  ]);
  const products = await Product.find({ _id: { $in: skus.map((sku) => sku.productId) } })
    .select('productName').lean();
  const names = new Map(products.map((product) => [String(product._id), product.productName]));
  order.variantDetails = Object.fromEntries(skus.map((sku) => [String(sku._id), {
    productName: names.get(String(sku.productId)) || sku.styleName,
    color: sku.color, size: sku.size,
  }]));
  // Gom toàn bộ barcode từng chiếc đã đóng cho đơn (kể cả chiếc đã hoàn về kệ sau khi kiểm hàng hoàn)
  const packedBarcodesBySku = {};
  const seenBySku = new Map();
  const addPackedBarcode = (skuKey, rawBarcode) => {
    const barcode = String(rawBarcode || '').trim();
    if (!skuKey || !barcode) return;
    const seen = seenBySku.get(skuKey) || new Set();
    if (seen.has(barcode)) return;
    seen.add(barcode);
    seenBySku.set(skuKey, seen);
    if (!packedBarcodesBySku[skuKey]) packedBarcodesBySku[skuKey] = [];
    packedBarcodesBySku[skuKey].push({ barcode, imageUrl: code128DataUrl(barcode) });
  };
  for (const session of packingSessions) {
    for (const scanned of session.scannedUnits || []) {
      const idx = Number.parseInt(scanned.lineKey, 10);
      const item = Number.isInteger(idx) ? order.items[idx] : null;
      const skuKey = item ? String(item.skuId) : '';
      addPackedBarcode(skuKey, scanned.barcode);
    }
  }
  for (const unit of packedUnits) {
    addPackedBarcode(String(unit.skuId), unit.barcode);
  }
  order.packedBarcodesBySku = packedBarcodesBySku;
  return order;
};

/** UC-091 - Chỉ liệt kê các đơn người dùng được xem và đánh dấu đơn đủ điều kiện cấp QR. */
/** Tổng tồn trên kệ chưa giữ của các SKU ở dòng đã giữ hàng nhưng chưa có lô/vị trí lấy hàng. */
const availableShelfStockBySku = async (orders) => {
  const skuIds = [...new Set(orders.filter((order) => ['CONFIRMED_RESERVED', 'PICKING'].includes(order.status))
    .flatMap((order) => order.items.filter((item) => !item.fifoPickList?.length).map((item) => String(item.skuId))))];
  if (!skuIds.length) return new Map();
  const locations = await WarehouseLocation.find(usablePickLocationFilter).select('_id').lean();
  const rows = await FinishedGoodsBatch.aggregate([
    { $match: { skuId: { $in: skuIds.map((id) => new mongoose.Types.ObjectId(id)) },
      locationId: { $in: locations.map((location) => location._id) },
      isDefectQuarantine: false, isDeleted: { $ne: true } } },
    { $group: { _id: '$skuId', available: { $sum: { $max: [0,
      { $subtract: ['$currentOnHandQty', { $ifNull: ['$reservedPickQty', 0] }] }] } } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.available]));
};

// UC-091 - Danh sách đơn để soạn hàng và in tem QR
export const listOrdersForQr = async (user) => {
  const isAdmin = user.roles?.some((role) => ['OWNER', 'ADMIN'].includes(role));
  const isSales = user.roles?.some((role) => ['SELLER', 'SALES'].includes(role));
  const isWarehouse = user.roles?.includes('WAREHOUSE_STAFF') || user.roles?.includes('WAREHOUSE_MANAGER');
  const query = isAdmin || isWarehouse ? {} : isSales ? { sellerId: user._id } : null;
  const realOrders = query === null ? [] : await SalesOrder.find({ ...query, isDeleted: { $ne: true } })
    .select('_id orderCode status orderType warehouseFulfillment.waybillCode warehouseFulfillment.carrierName shippingRecipient.name recipient.name items.skuId items.quantity items.orderedQty items.fifoPickList.batchId items.fifoPickList.locationId items.fifoPickList.allocatedQty createdAt')
    .sort({ createdAt: -1 }).lean();
  const visibleRealOrders = realOrders.filter((order) => canViewOrder(user, order));
  const qrOrders = visibleRealOrders.length ? await SalesOrder.find({
    _id: { $in: visibleRealOrders.map((order) => order._id) },
  }).select('_id qr.revokedAt +qr.token').lean() : [];
  const issuedReal = new Set(
    qrOrders.filter((order) => order.qr?.token && !order.qr.revokedAt).map((order) => String(order._id)));
  const shelfStock = await availableShelfStockBySku(visibleRealOrders);
  return visibleRealOrders.map((order) => {
    // ADMIN được cấp QR cho mọi đơn ở trạng thái hợp lệ
    // Người khác phải thỏa điều kiện canIssueQr và kiểm tra trạng thái
    // UC-091, UC-093 - Đơn giao hàng chưa có mã vận đơn GHN thì không được tạo / lấy tem
    const eligibleStatus = ['CONFIRMED_RESERVED', 'PICKING', 'PACKED'].includes(order.status);
    const canIssue = isAdmin 
      ? eligibleStatus && !blockedStatuses.has(order.status) && hasCarrierWaybill(order)
      : canIssueQr(user, order) && eligibleStatus;
    
    return {
      id: String(order._id), orderCode: order.orderCode, status: order.status,
      recipientName: order.recipient?.name || order.shippingRecipient?.name || null,
      itemCount: order.items.reduce((sum, item) => sum + (item.quantity ?? item.orderedQty ?? 0), 0),
      createdAt: order.createdAt, hasQr: issuedReal.has(String(order._id)),
      canIssueQr: canIssue,
      // UC-091 - Chỉ đơn chưa đóng hàng mới được chọn tạo / lấy tem hàng loạt; đơn đã đóng xong (Sẵn sàng vận chuyển)
      // chỉ lấy tem từng đơn trong "Xem đơn" → "Tạo / lấy tem đơn này".
      canBulkIssueQr: canIssue && order.status !== 'PACKED',
      // Cùng quy tắc trạm đóng gói áp dụng; dòng chưa có vị trí lấy sẽ được phân bổ lúc quét từ tồn trên kệ.
      // UC-091, UC-093 - Mã vận đơn GHN của đơn (rỗng nếu GHN chưa trả về) để hiển thị trong danh sách
      waybillCode: order.warehouseFulfillment?.waybillCode || '',
      // UC-091, UC-092 - Sẵn sàng đóng khi đã giữ hàng, đủ hàng trên kệ và đã có mã vận đơn GHN
      canPack: hasCarrierWaybill(order) && ['CONFIRMED_RESERVED', 'PICKING'].includes(order.status) && order.items?.length > 0 &&
        order.items.every((item) => item.fifoPickList?.length
          ? item.fifoPickList.every((pick) => pick.batchId && pick.locationId && pick.allocatedQty > 0) &&
            item.fifoPickList.reduce((sum, pick) => sum + pick.allocatedQty, 0) === (item.orderedQty ?? item.quantity)
          : (shelfStock.get(String(item.skuId)) || 0) >= (item.orderedQty ?? item.quantity)),
    };
  });
};

/** Lấy mã QR đang còn hiệu lực của đơn (không tạo mới, dùng được ở mọi trạng thái để kiểm tra / đổi trả). */
export const getExistingOrderQr = async (orderId) => {
  const record = (await embeddedQr(orderId))?.qr;
  if (!record?.token || record.revokedAt) return null;
  return qrResponse(record.token);
};

/** UC-091 - Trả về QR đang hiệu lực của đơn ở mọi trạng thái, hoặc tạo token mới cho đơn đủ điều kiện. */
export const issueQr = async (order, userId) => {
  await ensurePackingIndexes();
  let record = (await embeddedQr(order._id))?.qr;
  if (record?.token) {
    if (record.revokedAt) return { error: 'QR_REVOKED' };
    return qrResponse(record.token);
  }
  if (!['CONFIRMED_RESERVED', 'PICKING', 'PACKED'].includes(order.status)) {
    return { error: 'ORDER_NOT_CONFIRMED' };
  }
  const token = generateOrderQrValue().slice(QR_PREFIX.length);
  const initial = { token, revokedAt: null, issuedBy: userId };
  await SalesOrder.updateOne({ _id: order._id, 'qr.token': { $exists: false } },
    { $set: { qr: initial } }, { timestamps: false });
  record = (await embeddedQr(order._id))?.qr;
  if (!record) return { error: 'QR_NOT_FOUND' };
  if (record.revokedAt) return { error: 'QR_REVOKED' };
  return qrResponse(record.token);
};

/** Thay token của đơn để các tem QR đã in trước đó không còn dùng được. */
export const replaceQr = async (order, userId) => {
  if (!['CONFIRMED_RESERVED', 'PICKING', 'PACKED'].includes(order.status)) {
    return { error: 'ORDER_NOT_CONFIRMED' };
  }
  const token = generateOrderQrValue().slice(QR_PREFIX.length);
  await ensurePackingIndexes();
  const replaced = await SalesOrder.updateOne(
    { _id: order._id },
    { $set: { qr: { token, revokedAt: null, issuedBy: userId } } },
    { timestamps: false }
  );
  if (!replaced.matchedCount) throw new Error('Order disappeared while replacing QR');
  return qrResponse(token);
};

/** Đọc token còn hiệu lực ra đơn hàng thật mà không để lộ dữ liệu khách hàng trong QR.
 * Luồng đóng hàng giữ nguyên chặn đơn đã hủy / đã hoàn; luồng tra cứu / đổi trả cho phép đọc mọi trạng thái.
 */
export const resolveQr = async (value, { allowAllStatuses = false } = {}) => {
  const token = parseQrValue(value);
  if (!token) return { error: 'INVALID_QR' };
  const order = await SalesOrder.findOne({ 'qr.token': token, 'qr.revokedAt': null,
    isDeleted: { $ne: true } }).lean();
  if (!order) return { error: 'QR_NOT_FOUND' };
  if (!allowAllStatuses && blockedStatuses.has(order.status)) return { error: 'ORDER_NOT_PACKABLE' };
  return { order: publicOrderDetail(order) };
};
