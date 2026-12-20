/*
 * File: stocktakeService.js
 * Mô tả: Gọi các API kiểm kê kho (/api/stocktake) cho Quản lý kho.
 */
import api from './api';

// Các hàm gọi API kiểm kê kho
export const stocktakeService = {
  // Lấy dữ liệu chọn lựa (khu vực, kệ, người kiểm kê) để tạo lịch kiểm kê
  options: () => api.get('/stocktake/options'),
  // UC-070 - Xem danh sách lịch / phiên kiểm kê
  list: () => api.get('/stocktake'),
  // UC-068 - Tạo lịch / phiên kiểm kê mới (khóa nhập - xuất kho trong phạm vi kiểm kê)
  create: (payload) => api.post('/stocktake', payload),
  // UC-069 - Cập nhật lịch kiểm kê, đổi trạng thái lịch, cập nhật hoặc hủy phiên kiểm kê
  updateSchedule: (id, payload) => api.put(`/stocktake/schedules/${id}`, payload),
  setScheduleStatus: (id, payload) => api.patch(`/stocktake/schedules/${id}/status`, payload),
  updateSession: (id, payload) => api.put(`/stocktake/sessions/${id}`, payload),
  cancelSession: (id, payload) => api.post(`/stocktake/sessions/${id}/cancel`, payload),
  // UC-073 - Xem báo cáo chênh lệch của một phiên kiểm kê
  report: (id) =>api.get(`/stocktake/sessions/${id}`),
  // UC-074 - Duyệt kết quả kiểm kê
  approve: (id, payload) => api.post(`/stocktake/sessions/${id}/approve`, payload),
  // Lấy thông báo kiểm kê đang diễn ra (nhân viên kho cũng dùng để biết kho đang bị khóa)
  announcements: () => api.get('/stocktake/announcements'),
  // UC-074 - Điều chỉnh tồn kho theo kết quả kiểm kê và mở khóa kho
  adjust: (id, payload) => api.post(`/stocktake/sessions/${id}/adjust`, payload),
};
