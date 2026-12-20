/*
 * File: orderQrManagement.controller.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Xử lý các request xác nhận đơn hàng và mã QR đơn hàng (UC-091).
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { findOrder, getExistingOrderQr, issueQr, listOrdersForQr, replaceQr, publicOrderDetail, resolveQr } from './orderQrManagement.service.js';
import { canViewOrder, canIssueQr, canConfirmOrder, hasCarrierWaybill } from '../../../common/services/orderAccessService.js';
import { reserveOrderStock } from './orderReservation.service.js';

const sendOrderAccessDenied = (res) => sendError(res, 'Tài khoản chưa có quyền với đơn hàng này', { code: 'FORBIDDEN' }, 403);

/** UC-091 - Lấy danh sách đơn hàng mà người dùng được xem để quản lý mã QR / soạn hàng. */
export const listOrders = async (req, res, next) => {
  try {
    return sendSuccess(res, 'Danh sách đơn hàng', { orders: await listOrdersForQr(req.user) });
  } catch (error) { next(error); }
};

/** UC-091 - Cấp mã QR cho tối đa 100 đơn khác nhau và báo lỗi riêng cho từng đơn. */
export const issueOrderQrBulk = async (req, res, next) => {
  try {
    const ids = req.body?.orderIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
        ids.some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(ids).size !== ids.length) {
      return sendError(res, 'Chọn từ 1 đến 100 đơn không trùng nhau', { code: 'INVALID_ORDER_IDS' }, 400);
    }
    const results = new Array(ids.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (cursor < ids.length) {
        const index = cursor++;
        const id = ids[index];
        try {
          const order = await findOrder(id);
          if (!order) { results[index] = { id, error: 'ORDER_NOT_FOUND' }; continue; }
          // UC-091, UC-093 - Đơn chưa có mã vận đơn GHN thì không cấp tem
          if (!hasCarrierWaybill(order)) { results[index] = { id, orderCode: order.orderCode, error: 'ORDER_MISSING_WAYBILL' }; continue; }
          if (!canIssueQr(req.user, order)) { results[index] = { id, error: 'FORBIDDEN' }; continue; }
          // UC-091 - Đơn đã đóng hàng (Sẵn sàng vận chuyển) không lấy tem hàng loạt; lấy từng đơn trong chi tiết đơn.
          if (order.status === 'PACKED') { results[index] = { id, orderCode: order.orderCode, error: 'ORDER_ALREADY_PACKED' }; continue; }
          const result = await issueQr(order, req.user._id);
          results[index] = { id, orderCode: order.orderCode, ...result,
            ...(result.qrValue ? { order: publicOrderDetail(order) } : {}) };
        } catch (error) {
          console.error('[Order QR] Bulk issue failed', id, error);
          results[index] = { id, error: 'QR_IMAGE_UPLOAD_FAILED' };
        }
      }
    }));
    return sendSuccess(res, 'Kết quả cấp QR hàng loạt', { results });
  } catch (error) { next(error); }
};

/** Tra cứu đơn theo mã sau khi kiểm tra quyền truy cập của người gọi; kèm QR đang có để kiểm tra / đổi trả mọi trạng thái. */
export const lookupOrder = async (req, res, next) => {
  try {
    const order = await findOrder(req.query.code);
    if (!order) return sendError(res, 'Không tìm thấy đơn hàng', { code: 'ORDER_NOT_FOUND' }, 404);
    if (!canViewOrder(req.user, order)) return sendOrderAccessDenied(res);
    const existingQr = await getExistingOrderQr(order._id);
    return sendSuccess(res, 'Chi tiết đơn hàng', {
      order: publicOrderDetail(order),
      ...(existingQr || {}),
    });
  } catch (error) {
    next(error);
  }
};

/** Trả về QR đang hiệu lực của đơn ở mọi trạng thái, hoặc tạo mới cho đơn đủ điều kiện. */
export const getOrderQr = async (req, res, next) => {
  try {
    const order = await findOrder(req.params.id);
    if (!order) return sendError(res, 'Không tìm thấy đơn hàng', { code: 'ORDER_NOT_FOUND' }, 404);
    if (!canViewOrder(req.user, order)) return sendOrderAccessDenied(res);
    const existingQr = await getExistingOrderQr(order._id);
    if (existingQr) {
      return sendSuccess(res, 'QR đơn hàng đang hiệu lực', { ...existingQr, order: publicOrderDetail(order) });
    }
    // UC-091, UC-093 - Chỉ đơn chưa có QR mới cần kiểm tra quyền cấp mới và mã vận đơn GHN
    if (!hasCarrierWaybill(order)) return sendError(res, 'Đơn chưa có mã vận đơn GHN nên chưa tạo / lấy tem được', { code: 'ORDER_MISSING_WAYBILL' }, 409);
    if (!canIssueQr(req.user, order)) return sendOrderAccessDenied(res);
    const result = await issueQr(order, req.user._id);
    if (result.error) return sendError(res, 'Không thể cấp QR cho đơn hàng này', { code: result.error }, 409);
    return sendSuccess(res, 'QR đơn hàng đang hiệu lực', { ...result, order: publicOrderDetail(order) });
  } catch (error) {
    next(error);
  }
};

/** Đọc mã QR vừa quét để tìm đơn mà người gọi được xem (hỗ trợ mọi trạng thái để tra cứu / kiểm hàng hoàn).
 * Điều kiện đóng gói (vai trò, phân bổ lô, trạng thái) do /packing/prepare kiểm tra riêng.
 */
export const resolveOrderQr = async (req, res, next) => {
  try {
    const result = await resolveQr(req.body.qrValue, { allowAllStatuses: true });
    if (result.error) return sendError(res, 'QR không hợp lệ hoặc không còn hiệu lực', { code: result.error }, 404);
    const order = await findOrder(result.order.id);
    if (!order || !canViewOrder(req.user, order)) return sendOrderAccessDenied(res);
    return sendSuccess(res, 'Đã xác thực QR đơn hàng', { order: publicOrderDetail(order) });
  } catch (error) {
    next(error);
  }
};

/** Thu hồi mã QR cũ và cấp mã QR mới cho cùng một đơn. */
export const replaceOrderQr = async (req, res, next) => {
  try {
    const order = await findOrder(req.params.id);
    if (!order) return sendError(res, 'Không tìm thấy đơn hàng', { code: 'ORDER_NOT_FOUND' }, 404);
    // UC-091, UC-093 - Đơn chưa có mã vận đơn GHN thì không cấp lại tem
    if (!hasCarrierWaybill(order)) return sendError(res, 'Đơn chưa có mã vận đơn GHN nên chưa tạo / lấy tem được', { code: 'ORDER_MISSING_WAYBILL' }, 409);
    if (!canIssueQr(req.user, order)) return sendOrderAccessDenied(res);
    const result = await replaceQr(order, req.user._id);
    if (result.error) return sendError(res, 'Không thể thay QR cho đơn hàng này', { code: result.error }, 409);
    return sendSuccess(res, 'Đã thu hồi QR cũ và cấp QR mới', { ...result, order: publicOrderDetail(order) });
  } catch (error) {
    next(error);
  }
};

/** Chỉ xác nhận đơn đang chờ khi giữ hàng (reserve tồn kho) thành công. */
export const confirmOrder = async (req, res, next) => {
  try {
    const order = await findOrder(req.params.id);
    if (!order) return sendError(res, 'Không tìm thấy đơn', { code: 'ORDER_NOT_FOUND' }, 404);
    if (!canConfirmOrder(req.user, order)) return sendError(res, 'Không có quyền chốt đơn', { code: 'FORBIDDEN' }, 403);
    if (order.status !== 'PENDING') return sendError(res, 'Đơn không còn chờ chốt', { code: 'ORDER_NOT_PENDING' }, 409);
    const confirmed = await reserveOrderStock(order._id, req.user._id);
    const qr = await issueQr(confirmed, req.user._id);
    if (qr.error) return sendError(res, 'Đơn đã giữ hàng nhưng chưa thể cấp QR', { code: qr.error }, 409);
    const detail = await findOrder(String(confirmed._id));
    return sendSuccess(res, 'Đã giữ hàng và cấp QR', { order: publicOrderDetail(detail),
      qrValue: qr.qrValue, qrImageUrl: qr.qrImageUrl });
  } catch (error) {
    if (error.status) return sendError(res, 'Không thể giữ đủ hàng cho đơn', { code: error.code }, error.status);
    next(error);
  }
};
