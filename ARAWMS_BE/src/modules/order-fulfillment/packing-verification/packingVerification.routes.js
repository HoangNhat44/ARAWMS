/*
 * File: packingVerification.routes.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Các API phiên đóng gói, quét barcode sản phẩm và video đóng gói (UC-092).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import {
  openPackingSessionRequest,
  getPackingSession,
  renewPackingSessionLeaseRequest,
  releasePackingSessionRequest,
  discardPackingAttemptRequest,
  scanPackingProductBarcodeRequest,
  removeScannedBarcodeRequest,
  uploadPackingVideo,
  syncPackingVideo,
  getPackingVideo,
  registerProductUnit,
} from './packingVerification.controller.js';

const router = express.Router();

// Chủ cửa hàng, Nhân viên kho và Quản lý kho được dùng
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_STAFF', 'WAREHOUSE_MANAGER'));

// Đăng ký barcode cho một sản phẩm (ProductUnit)
router.post('/product-units/register', registerProductUnit);
// UC-092 - Mở phiên đóng gói theo QR đơn hàng
router.post('/prepare', openPackingSessionRequest);
// Xem phiên, gia hạn / nhả quyền giữ phiên, hủy lượt đóng gói
router.get('/sessions/:id', getPackingSession);
router.post('/sessions/:id/heartbeat', renewPackingSessionLeaseRequest);
router.post('/sessions/:id/release', releasePackingSessionRequest);
router.post('/sessions/:id/cancel', discardPackingAttemptRequest);
// UC-092 - Quét barcode sản phẩm vào phiên / gỡ mã quét nhầm
router.post('/sessions/:id/scan', scanPackingProductBarcodeRequest);
router.post('/sessions/:id/scans/remove', removeScannedBarcodeRequest);
// UC-092 - Tải lên video đóng gói, đồng bộ lại thông tin video, xem video đã lưu
router.post('/sessions/:id/video', uploadPackingVideo);
router.post('/sessions/:id/video/:recordingId/sync', syncPackingVideo);
router.get('/sessions/:id/video', getPackingVideo);

export default router;
