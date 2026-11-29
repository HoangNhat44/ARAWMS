/*
 * File: shippingService.js
 * Mô tả: Gọi API vận chuyển GHN: xem vận đơn, in tem vận đơn, bàn giao kiện cho nhà vận chuyển (UC-095) và xuất biên bản bàn giao (UC-096).
 */
import api from './api';

// Các hàm gọi API vận chuyển và bàn giao
export const shippingService = {
  // UC-094 - Xem các đơn đã đóng gói sẵn sàng bàn giao và các đơn đã bàn giao
  getHandoverReady: () => api.get('/shipping/handover/ready'),
  // UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Danh sách đơn đã bàn giao cũng là dữ liệu để in biên bản giao nhận
  getHandedOver: () => api.get('/shipping/handover/handed-over'),
  // UC-095 - Quét mã đơn / vận đơn để bàn giao nhanh
  scanOrderHandover: (code) => api.post('/shipping/handover/scan', { code }),
  // UC-094 - Xem danh sách đơn cần giao và vận đơn GHN đã tạo
  getOrders: () => api.get('/shipping/orders'),
  getShipments: () => api.get('/shipping/shipments'),
  // UC-096 - Phiên lập biên bản bàn giao: tạo phiên, quét / gỡ kiện, xác nhận bàn giao cho tài xế (chưa dùng trên màn hình)
  getHandovers: () => api.get('/shipping/handovers'),
  createHandover: (payload) => api.post('/shipping/handovers', payload),
  scanHandoverParcel: (handoverId, code, scannedByName) => api.post(`/shipping/handovers/${handoverId}/scan`, { code, scannedByName }),
  removeHandoverParcel: (handoverId, waybillCode) => api.delete(`/shipping/handovers/${handoverId}/parcels/${encodeURIComponent(waybillCode)}`),
  confirmHandover: (handoverId) => api.post(`/shipping/handovers/${handoverId}/confirm`, { confirmed: true }),
  // Lấy danh sách tỉnh / phường của GHN để nhập địa chỉ giao hàng
  getProvinces: () => api.get('/shipping/ghn/provinces'),
  getWards: (provinceId) => api.get('/shipping/ghn/wards', { params: { provinceId } }),
  // Tạo vận đơn GHN cho đơn hàng
  createShipment: (orderId, payload) => api.post(`/shipping/orders/${orderId}/shipments`, payload),
  // UC-093 - Lấy token in để in tem vận đơn GHN
  getPrintToken: (shipmentId) => api.post(`/shipping/shipments/${shipmentId}/print-token`),
};
