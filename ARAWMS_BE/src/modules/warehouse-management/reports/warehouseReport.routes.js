/*
 * File: warehouseReport.routes.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: /api/warehouse-reports — Quản lý kho lập báo cáo thống kê gửi Chủ cửa hàng.
 * Chủ cửa hàng đọc các báo cáo đã gửi tại /api/manager-reports (Báo cáo quản lý).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import { listReports, getReport, createReport, refreshReport, saveDraft, submitReport, deleteDraft } from './warehouseReport.controller.js';

const router = express.Router();
// Chỉ Quản lý kho được dùng các API này
router.use(authenticate, authorizeRole('WAREHOUSE_MANAGER'));

// UC-107 - Xem danh sách báo cáo
router.get('/', listReports);
// UC-105 - Tạo báo cáo mới
router.post('/', createReport);
// UC-107 - Xem chi tiết báo cáo
router.get('/:id', getReport);
// UC-106 - Làm mới số liệu, lưu nháp nhận xét và gửi báo cáo cho Chủ cửa hàng
router.post('/:id/refresh', refreshReport);
router.patch('/:id', saveDraft);
router.post('/:id/submit', submitReport);
// Xóa báo cáo nháp
router.delete('/:id', deleteDraft);

export default router;
