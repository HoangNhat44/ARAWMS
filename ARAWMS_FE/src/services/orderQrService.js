/*
 * File: orderQrService.js
 * Author: Duy Anh
 * Date: 2026-10-19
 * Mô tả: Gọi API tra cứu đơn hàng, xác nhận đơn và cấp / thay mã QR đơn hàng.
 */
import api from "./api";

export const orderQrService = {
  // UC-091 - Xem danh sách đơn bán cần soạn hàng và in tem QR
  listOrdersForQr: () => api.get('/order-qr/orders'),
  // Tra cứu đơn hàng theo mã đơn
  lookupOrderByCode: (code) => api.get('/order-qr/orders/lookup', { params: { code } }),
  // UC-091 - Cấp mã QR cho nhiều đơn cùng lúc để in tem
  issueQrForOrders: (orderIds) => api.post('/order-qr/orders/qr/bulk', { orderIds }),
  // Xác nhận đơn hàng trước khi soạn
  confirmOrder: (orderId) => api.post(`/order-qr/orders/${encodeURIComponent(orderId)}/confirm`),
  // Lấy mã QR hiện tại của đơn / cấp lại mã QR mới (khi tem cũ bị hỏng, mất)
  getOrderQr: (orderId) =>
    api.get(`/order-qr/orders/${encodeURIComponent(orderId)}/qr`),
  replaceOrderQr: (orderId) =>
    api.post(`/order-qr/orders/${encodeURIComponent(orderId)}/qr/replace`),
};
