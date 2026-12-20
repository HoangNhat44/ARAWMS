/*
 * File: packingSessionService.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Gọi API phiên đóng gói (UC-092): mở phiên theo QR đơn, quét barcode sản phẩm và tải video đóng gói.
 */
import api from './api';

export const packingSessionService = {
  // Đọc mã QR đơn hàng để biết đơn nào đang được đóng gói
  resolveOrderQr: (qrValue) => api.post('/order-qr/qr/resolve', { qrValue }),
  // Mở phiên đóng gói, gia hạn / nhả quyền giữ phiên của trạm, hủy lượt đóng gói hiện tại
  openSession: (qrValue, stationId) => api.post('/packing/prepare', { qrValue, stationId }),
  renewSessionLease: (sessionId, stationId, leaseVersion) => api.post(`/packing/sessions/${sessionId}/heartbeat`, { stationId, leaseVersion }),
  releaseSession: (sessionId, stationId, leaseVersion) => api.post(`/packing/sessions/${sessionId}/release`, { stationId, leaseVersion }),
  discardAttempt: (sessionId, stationId, leaseVersion) => api.post(`/packing/sessions/${sessionId}/cancel`, { stationId, leaseVersion }),
  // Quét barcode từng sản phẩm vào phiên, hoặc gỡ một mã đã quét nhầm
  scanProductBarcode: (sessionId, payload) => api.post(`/packing/sessions/${sessionId}/scan`, payload),
  removeScannedBarcode: (sessionId, payload) => api.post(`/packing/sessions/${sessionId}/scans/remove`, payload),
  // Gửi video gốc kèm mã ghi hình cố định để máy chủ nhận lại nhiều lần vẫn không bị trùng.
  uploadRecording: (job, blob, onUploadProgress) => api.post(`/packing/sessions/${job.sessionId}/video`, blob, {
    headers: {
      'Content-Type': job.mimeType,
      'X-Recording-Id': job.recordingId,
      'X-Video-Duration-Ms': String(job.durationMs),
    },
    onUploadProgress,
  }),
  // Đồng bộ lại thông tin video khi Cloudinary đã có video nhưng MongoDB chưa lưu.
  // Bật silentError vì video mới quay sẽ luôn trả 404 VIDEO_NOT_UPLOADED ở bước kiểm tra trước khi tải lên.
  syncRecording: (job) => api.post(`/packing/sessions/${job.sessionId}/video/${job.recordingId}/sync`, {
    durationMs: job.durationMs,
  }, { silentError: true }),
  // Tải lại video đóng gói đã lưu để xem
  getSavedRecording: (sessionId) => api.get(`/packing/sessions/${sessionId}/video`, { responseType: 'blob' }),
};
