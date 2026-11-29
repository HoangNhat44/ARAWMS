/*
 * File: warehouseLayoutService.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: Gọi API sơ đồ kho, tem vị trí và kế hoạch xếp hàng (phân bổ vị trí) của Quản lý kho.
 */
import api from './api';
const root = '/warehouse-layout';
export const warehouseLayoutService = {
  // UC-022 - Xem sơ đồ kho hiện hành
  layout: () => api.get(`${root}/layout`),
  // UC-023, UC-024 - Mở bản nháp sơ đồ, thêm / xóa / đổi kích thước kệ, kiểm tra và công bố sơ đồ
  openDraft: () => api.post(`${root}/layout/draft`),
  resetDraft: (version) => api.post(`${root}/layout/draft/reset`, { version }),
  saveDraft: (data) => api.patch(`${root}/layout/draft`, data),
  addRack: (data) => api.post(`${root}/layout/draft/racks`, data),
  removeRack: (id, version) => api.delete(`${root}/layout/draft/racks/${id}`, { params: { version } }),
  resizeRack: (id, data) => api.post(`${root}/layout/draft/racks/${id}/resize`, data),
  // UC-023 - [QUẢN LÝ KHU KHO] Thêm khu vào bản nháp: { version, code, name, warehouseType, note }
  addZone: (data) => api.post(`${root}/layout/draft/zones`, data),
  // UC-024 - [QUẢN LÝ KHU KHO] Sửa khu (tên, ghi chú, trạng thái, loại kho) và xóa khu khỏi bản nháp
  updateZone: (code, data) => api.patch(`${root}/layout/draft/zones/${encodeURIComponent(code)}`, data),
  removeZone: (code, version) => api.delete(`${root}/layout/draft/zones/${encodeURIComponent(code)}`, { params: { version } }),
  validate: () => api.post(`${root}/layout/draft/validate`),
  publish: (version) => api.post(`${root}/layout/draft/publish`, { version }),
  // UC-022 - Xem chi tiết một ô (bin) và lịch sử của ô
  bin: (id) => api.get(`${root}/bins/${id}`),
  history: (id) => api.get(`${root}/bins/${id}/history`),
  // In tem vị trí: lấy thông tin tem, ảnh barcode / QR, ghi nhận lượt in, đổi mã tem
  label: (id) => api.get(`${root}/bins/${id}/label`),
  labelImage: (id) => api.get(`${root}/bins/${id}/label.png`, { responseType: 'blob' }),
  labelQrImage: (id) => api.get(`${root}/bins/${id}/label-qr.png`, { responseType: 'blob' }),
  printIntent: (id) => api.post(`${root}/bins/${id}/print-intent`),
  rotate: (id, reason) => api.post(`${root}/bins/${id}/rotate`, { reason }),
  // UC-061 - Phân bổ vị trí nhập kho: nguồn hàng cần xếp, SKU, kế hoạch phân bổ và lịch sử
  options: () => api.get(`${root}/allocation-options`),
  skus: () => api.get(`${root}/skus`),
  allocations: () => api.get(`${root}/allocations`),
  allocationHistory: (id) => api.get(`${root}/allocations/${id}/history`),
  // UC-061 - Tạo / sửa / xác nhận / hủy kế hoạch phân bổ vị trí
  createAllocation: (data) => api.post(`${root}/allocations`, data),
  updateAllocation: (id, data) => api.patch(`${root}/allocations/${id}`, data),
  confirmAllocation: (id, data) => api.post(`${root}/allocations/${id}/confirm`, data),
  cancelAllocation: (id, data) => api.post(`${root}/allocations/${id}/cancel`, data),
};
