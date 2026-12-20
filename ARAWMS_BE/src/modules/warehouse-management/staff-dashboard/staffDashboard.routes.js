/*
 * File: staffDashboard.routes.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - API dashboard của Nhân viên kho dưới /api/warehouse-staff/dashboard (chỉ vai trò WAREHOUSE_STAFF).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import { getDashboard } from './staffDashboard.controller.js';

const router = express.Router();
// UC-009 - Số liệu thay đổi liên tục nên không cho lưu cache
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorizeRole('WAREHOUSE_STAFF'));
// UC-009 - Xem dashboard: việc chờ, việc ưu tiên, số liệu hôm nay của tôi, mục cần chú ý
router.get('/', getDashboard);

export default router;
