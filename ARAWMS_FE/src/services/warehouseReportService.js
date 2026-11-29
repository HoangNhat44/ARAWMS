/*
 * File: warehouseReportService.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: Gọi API báo cáo thống kê kho (/api/warehouse-reports) của Quản lý kho.
 */
import api from './api';

export const warehouseReportService = {
  // UC-107 - Xem danh sách báo cáo và chi tiết một báo cáo
  list: () => api.get('/warehouse-reports'),
  get: (id) => api.get(`/warehouse-reports/${id}`),
  // UC-105 - Tạo báo cáo kho mới (tổng hợp nhập, xuất, tồn, sự cố)
  create: (values) => api.post('/warehouse-reports', values),
  // UC-106 - Làm mới số liệu, lưu nháp nhận xét, gửi báo cáo cho Chủ cửa hàng
  refresh: (id, values) => api.post(`/warehouse-reports/${id}/refresh`, values),
  saveDraft: (id, comments) => api.patch(`/warehouse-reports/${id}`, { comments }),
  submit: (id, comments) => api.post(`/warehouse-reports/${id}/submit`, { comments }),
  // Xóa báo cáo đang ở trạng thái nháp
  remove: (id) => api.delete(`/warehouse-reports/${id}`),
};
