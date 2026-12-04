import express from 'express';
import * as controller from './codReconciliation.controller.js';
import {
  validateSyncCodRequest,
  validateResolveDisputeRequest,
} from './codReconciliation.validation.js';

const router = express.Router();

// 1. Lấy danh sách các đơn hàng COD
router.get('/orders', controller.getCodOrdersList);

// 2. NÚT CHÍNH: Thực thi Đối soát Tự động qua API Giao Hàng Nhanh
router.post('/sync-ghn', validateSyncCodRequest, controller.executeAutomatedCodReconciliation);

// 3. Lấy danh sách cờ đỏ (Red Flag Discrepancies)
router.get('/red-flags', controller.getRedFlagDiscrepancies);

// 4. Xử lý & chốt điều chỉnh sai lệch COD
router.post('/disputes/:itemId', validateResolveDisputeRequest, controller.resolveDispute);

export default router;

