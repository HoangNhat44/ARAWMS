/*
 * File: stockLookup.routes.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: /api/raw-material-stock — UC-043 Xem tồn kho nguyên phụ liệu cho Quản lý kho và Nhân viên kho (chỉ đọc).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import { list, detail, history, barcodeTimeline } from './stockLookup.controller.js';

const router = express.Router();
// Số tồn thay đổi liên tục nên không cho trình duyệt lưu bộ nhớ đệm
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
// UC-043 - Quản lý kho, Nhân viên kho và Chủ cửa hàng được xem tồn kho nguyên phụ liệu
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'));

// UC-043, UC-015 - Danh sách tồn và thẻ tổng quan
router.get('/', list);
// UC-043 - Tra cứu dòng thời gian theo barcode cây vải / lô: chỉ Quản lý kho
router.get('/barcode/:barcode', authorizeRole('WAREHOUSE_MANAGER'), barcodeTimeline);
// UC-043 - Chi tiết cuộn / lô và phân bổ theo vị trí của một mã
router.get('/:id', detail);
// UC-043 - Lịch sử nhập – xuất của một mã
router.get('/:id/history', history);

export default router;
