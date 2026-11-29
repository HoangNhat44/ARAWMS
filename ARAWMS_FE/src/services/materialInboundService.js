/*
 * File: materialInboundService.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Mô tả: Gọi API nhập nguyên phụ liệu: yêu cầu nhập của kỹ thuật, phiếu nhập, vị trí và xác nhận nhập kho.
 */
import api from './api';

export const materialInboundService = {
  // Dữ liệu chọn lựa cho form nhập kho
  options: () => api.get('/raw-material-inbound/options'),
  // UC-063 - Xem yêu cầu nhập nguyên phụ liệu do Kỹ thuật may gửi và vị trí đã xếp
  technicianRequests: () => api.get('/raw-material-inbound/technician-requests'),
  technicianRequestPlacements: (requestId) => api.get(`/raw-material-inbound/technician-requests/${requestId}/placements`),
  // Báo sai lệch số lượng giữa yêu cầu nhập và hàng thực nhận
  reportTechnicianRequestDiscrepancy: (id, payload) => api.post(`/raw-material-inbound/technician-requests/${id}/discrepancies`, payload),
  // UC-062 - Xem / sửa / xác nhận phiếu nhập kiểu cũ
  legacyReceipt: (id) => api.get(`/raw-material-inbound/legacy-receipts/${id}`),
  updateLegacyReceipt: (id, values) => api.put(`/raw-material-inbound/legacy-receipts/${id}`, values),
  confirmLegacyReceipt: (id, values) => api.post(`/raw-material-inbound/legacy-receipts/${id}/confirm`, values),
  // Tạo nhanh nguyên phụ liệu hoặc vị trí mới khi nhập kho
  createMaterial: (values) => api.post('/raw-material-inbound/materials', values),
  createLocation: (values) => api.post('/raw-material-inbound/locations', values),
  // UC-063 - Xem danh sách và chi tiết phiếu nhập
  receipts: (params = {}) => api.get('/raw-material-inbound/receipts', { params }),
  receipt: (id) => api.get(`/raw-material-inbound/receipts/${id}`),
  receiptByDraftKey: (key) => api.get(`/raw-material-inbound/receipts/by-draft-key/${encodeURIComponent(key)}`),
  // Tạo / cập nhật phiếu nhập và đính kèm chứng từ
  create: (values) => api.post('/raw-material-inbound/receipts', values),
  update: (id, values) => api.put(`/raw-material-inbound/receipts/${id}`, values),
  uploadAttachment: (id, file) => api.post(`/raw-material-inbound/receipts/${id}/attachments`, file, {
    headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) }, timeout: 180000,
  }),
  // UC-062 - Xác nhận phiếu nhập kho (sinh barcode cuộn/lô, cập nhật tồn) hoặc hủy phiếu
  confirm: (id, values) => api.post(`/raw-material-inbound/receipts/${id}/confirm`, values),
  cancel: (id, values) => api.post(`/raw-material-inbound/receipts/${id}/cancel`, values),
  // UC-057 - Lấy dữ liệu in tem barcode nguyên phụ liệu
  labels: (id) => api.get(`/raw-material-inbound/receipts/${id}/labels`),
  // UC-061 - Xếp nguyên phụ liệu của phiếu vào vị trí
  putaway: (id, values) => api.post(`/raw-material-inbound/receipts/${id}/putaway`, values),
  // Yêu cầu và xác nhận trả hàng lại cho nhà cung cấp
  requestSupplierReturn: (id, values) => api.post(`/raw-material-inbound/receipts/${id}/supplier-returns`, values),
  confirmSupplierReturn: (id, values) => api.post(`/raw-material-inbound/receipts/${id}/supplier-returns/confirm`, values),
  // UC-035 - Tải mẫu Excel danh sách cuộn vải và xem trước dữ liệu nhập từ Excel
  rollTemplate: () => api.get('/raw-material-inbound/roll-template', { responseType: 'blob' }),
  previewRolls: (file) => api.post('/raw-material-inbound/roll-import/preview', file, {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, timeout: 180000,
  }),
};
