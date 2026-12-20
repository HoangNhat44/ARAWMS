/*
 * File: managerDashboard.routes.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - API dashboard của Quản lý kho dưới /api/warehouse-manager/dashboard (Quản lý kho và Chủ cửa hàng).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import { getDashboard } from './managerDashboard.controller.js';

const router = express.Router();
// UC-009 - Số liệu thay đổi liên tục nên không cho lưu cache
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorizeRole('WAREHOUSE_MANAGER', 'OWNER'));
// UC-009 - Xem dashboard: việc chờ duyệt, luồng hàng, tồn kho, sức chứa theo khu, đội ngũ
router.get('/', getDashboard);

export default router;
