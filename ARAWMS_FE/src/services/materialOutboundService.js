/*
 * File: materialOutboundService.js
 * Mô tả: Gọi API xuất nguyên phụ liệu (phiếu xuất, duyệt - phân công, nhân viên soạn hàng và bàn giao).
 */
import api from './api';

const root = '/raw-material-outbound';

export const materialOutboundService = {
  // Dữ liệu chọn lựa và phiếu xuất kho kiểu cũ (Quản lý kho tạo / sửa / kiểm tra / xác nhận / hủy)
  options: () => api.get(`${root}/options`),
  list: (params) => api.get(`${root}/tickets`, { params }),
  detail: (id) => api.get(`${root}/tickets/${id}`),
  create: (values) => api.post(`${root}/tickets`, values),
  update: (id, values) => api.put(`${root}/tickets/${id}`, values),
  check: (id, values) => api.post(`${root}/tickets/${id}/check`, values),
  confirm: (id, values) => api.post(`${root}/tickets/${id}/confirm`, values),
  cancel: (id) => api.post(`${root}/tickets/${id}/cancel`),

  // Quy trình: Kỹ thuật may gửi yêu cầu -> Quản lý kho duyệt & phân công -> Nhân viên soạn & quét -> Bàn giao & trừ kho
  // UC-059 - Xem danh sách / chi tiết yêu cầu xuất kho
  listRequests: (params) => api.get(`${root}/requests`, { params }),
  // Danh sách nhân viên kho để phân công
  staffUsers: () => api.get(`${root}/staff-users`),
  requestDetail: (id) => api.get(`${root}/requests/${id}`),
  // UC-057, UC-058 - Dữ liệu in lại tem các cây / lô của phiếu xuất
  requestLabels: (id) => api.get(`${root}/requests/${id}/labels`),
  // UC-058 - Duyệt yêu cầu xuất, phân bổ lô/cuộn theo FIFO, phân công nhân viên, xử lý thiếu hàng
  approveAndAssign: (id, data) => api.post(`${root}/requests/${id}/approve-and-assign`, data),
  reallocate: (id, data) => api.post(`${root}/requests/${id}/reallocate`, data),
  resolveShortage: (id, data) => api.post(`${root}/requests/${id}/resolve-shortage`, data),
  // UC-059 - Nhân viên xem các yêu cầu xuất được giao cho mình
  staffTasks: () => api.get(`${root}/staff-tasks`),
  // UC-060 - Lấy hàng theo yêu cầu: bắt đầu soạn, quét barcode, ghi số lượng, báo thiếu, tạm dừng
  startPicking: (id) => api.post(`${root}/requests/${id}/start-picking`),
  scanBarcode: (id, data) => api.post(`${root}/requests/${id}/scan`, data),
  recordQuantity: (id, data) => api.post(`${root}/requests/${id}/record-quantity`, data),
  recordPickedQuantity: (id, data) => api.post(`${root}/requests/${id}/record-quantity`, data),
  removeSource: (id, data) => api.post(`${root}/requests/${id}/remove-source`, data),
  reportShortage: (id, data) => api.post(`${root}/requests/${id}/report-shortage`, data),
  pause: (id) => api.post(`${root}/requests/${id}/pause`),
  // UC-060 - Xác nhận bàn giao hàng cho Kỹ thuật may
  confirmHandover: (id, data) => api.post(`${root}/requests/${id}/confirm-handover`, data),
};
