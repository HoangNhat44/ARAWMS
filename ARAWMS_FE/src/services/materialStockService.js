/*
 * File: materialStockService.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Gọi API xem tồn kho nguyên phụ liệu (/api/raw-material-stock), dùng cho Quản lý kho và Nhân viên kho.
 */
import api from './api';

export const materialStockService = {
  // UC-043, UC-015 - Danh sách tồn theo mã kèm thẻ tổng quan; truyền all=1 để lấy toàn bộ khi xuất Excel
  list: (params) => api.get('/raw-material-stock', { params }),
  // UC-043 - Chi tiết cuộn vải / lô phụ liệu và phân bổ theo ô kệ của một mã
  detail: (id) => api.get(`/raw-material-stock/${id}`),
  // UC-043 - Lịch sử nhập – xuất của một mã (lọc theo ngày, phân trang)
  history: (id, params) => api.get(`/raw-material-stock/${id}/history`, { params }),
  // UC-043 - Dòng thời gian của một barcode cây vải / lô phụ liệu (chỉ Quản lý kho)
  barcodeTimeline: (barcode) => api.get(`/raw-material-stock/barcode/${encodeURIComponent(barcode)}`),
};
