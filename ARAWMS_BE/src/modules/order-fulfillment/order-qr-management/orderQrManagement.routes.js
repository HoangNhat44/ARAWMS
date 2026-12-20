/*
 * File: orderQrManagement.routes.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Các API tra cứu đơn hàng, xác nhận đơn và cấp mã QR đơn hàng (UC-091).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import {
  listOrders,
  issueOrderQrBulk,
  lookupOrder,
  getOrderQr,
  resolveOrderQr,
  replaceOrderQr,
  confirmOrder,
} from './orderQrManagement.controller.js';

const router = express.Router();

router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_STAFF', 'WAREHOUSE_MANAGER', 'SELLER'));

// UC-091 - Xem danh sách đơn bán cần soạn hàng
router.get('/orders', listOrders);
// UC-091 - Cấp mã QR cho nhiều đơn để in tem
router.post('/orders/qr/bulk', issueOrderQrBulk);
// Tra cứu đơn theo mã
router.get('/orders/lookup', lookupOrder);
// Lấy mã QR của đơn
router.get('/orders/:id/qr', getOrderQr);
// Đọc mã QR khi quét để tìm đơn tương ứng
router.post('/qr/resolve', resolveOrderQr);
// Cấp lại mã QR mới cho đơn
router.post('/orders/:id/qr/replace', replaceOrderQr);
// Xác nhận đơn hàng
router.post('/orders/:id/confirm', confirmOrder);

export default router;
