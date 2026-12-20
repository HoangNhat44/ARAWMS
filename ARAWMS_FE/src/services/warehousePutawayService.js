/*
 * File: warehousePutawayService.js
 * Author: Duy Anh
 * Date: 2026-10-28
 * Mô tả: Gọi API xếp hàng lên kệ của nhân viên kho và xem hàng trong kệ của quản lý kho. Mỗi lần quét đều gửi kèm requestId cố định để thử lại an toàn.
 */
import api from './api';

const root = '/warehouse-putaway';
// Tạo đường dẫn API cho một dòng công việc xếp hàng
const taskPath = (allocationId, lineId) => `${root}/tasks/${allocationId}/${lineId}`;

export const warehousePutawayService = {
  // UC-056, UC-063 - Xem danh sách hàng chờ xếp (thành phẩm và nguyên phụ liệu)
  tasks: () => api.get(`${root}/tasks`),
  materialTasks: () => api.get(`${root}/material-tasks`),
  // UC-064 - Xếp nguyên phụ liệu: danh sách vị trí, tem, quét mã ô và quét cuộn/lô
  materialLocations: () => api.get(`${root}/material-locations`),
  materialReceiptLabels: (receiptId) => api.get(`${root}/material-receipts/${receiptId}/labels`),
  materialLocation: (data) => api.post(`${root}/material-tasks/location`, data, { silentError: true }),
  materialScan: (data) => api.post(`${root}/material-tasks/scan`, data, { silentError: true }),
  // UC-057 - Lấy dữ liệu in tem barcode của phiếu nhập
  receiptLabels: (receiptId) => api.get(`${root}/receipts/${receiptId}/labels`),
  // Xếp hàng loạt: xem nhóm theo ô, rồi quét mã ô một lần để xếp cả nhóm (requestId giữ nguyên khi thử lại).
  bulkPlan: (receiptId, barcodes, locationCode = '') => api.post(`${root}/receipts/${receiptId}/bulk-plan`, { barcodes, locationCode }, { silentError: true }),
  bulkPlace: (receiptId, data) => api.post(`${root}/receipts/${receiptId}/bulk-place`, data, { silentError: true }),
  // UC-064 - Xếp từng sản phẩm: xem công việc, quét mã ô, quét sản phẩm, báo thiếu, báo sự cố
  task: (allocationId, lineId) => api.get(taskPath(allocationId, lineId)),
  location: (allocationId, lineId, barcode) => api.post(
    `${taskPath(allocationId, lineId)}/location`, { barcode }, { silentError: true }),
  scan: (allocationId, lineId, data) => api.post(`${taskPath(allocationId, lineId)}/scan`, data, { silentError: true }),
  shortage: (allocationId, lineId, reason) => api.post(
    `${taskPath(allocationId, lineId)}/shortage`, { reason }),
  incident: (allocationId, lineId, data) => api.post(
    `${taskPath(allocationId, lineId)}/incident`, data),
  // UC-061 - Quản lý kho xem và xử lý các trường hợp thiếu hàng / sự cố khi xếp
  issues: () => api.get(`${root}/issues`),
  incidents: () => api.get(`${root}/incidents`),
  reviewIncident: (id, note) => api.post(`${root}/incidents/${id}/review`, { note }),
  resolveIssue: (allocationId, lineId, accept) => api.post(
    `${root}/issues/${allocationId}/${lineId}/resolve`, { accept }),
  // UC-022 - Xem hàng đang nằm trong kệ / trong ô
  rackContents: (rackId) => api.get(`${root}/racks/${rackId}/contents`),
  binUnits: (binId, page = 1) => api.get(`${root}/bins/${binId}/units`, { params: { page } }),
};
