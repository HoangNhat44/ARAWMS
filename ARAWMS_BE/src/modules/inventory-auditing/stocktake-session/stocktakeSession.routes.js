/*
 * File: stocktakeSession.routes.js
 * Mô tả: Các API lịch / phiên kiểm kê kho dưới /api/stocktake (Quản lý kho tạo, cập nhật, duyệt và điều chỉnh tồn).
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import { options, list, create, updateSchedule, setScheduleStatus, updateSession, cancelSession, report, approve, adjust, announcements } from './stocktakeSession.controller.js';

// Không cho lưu cache vì trạng thái kiểm kê thay đổi liên tục
const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
// UC-070 - Nhân viên kho và kỹ thuật cũng cần biết lịch kiểm kê (chuẩn bị đi kiểm / khóa đóng hàng).
router.get('/announcements', authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF', 'GARMENT_TECHNICIAN'), announcements);
// Các API bên dưới chỉ dành cho Chủ cửa hàng và Quản lý kho
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER'));
router.get('/options', options);
// UC-070 - Xem danh sách lịch / phiên kiểm kê
router.get('/', list);
// UC-068 - Tạo lịch / phiên kiểm kê (khóa nhập - xuất kho)
router.post('/', create);
// UC-069 - Cập nhật lịch kiểm kê và đổi trạng thái lịch
router.put('/schedules/:id', updateSchedule);
router.patch('/schedules/:id/status', setScheduleStatus);
// UC-073, UC-074 - Xem báo cáo chênh lệch, duyệt chênh lệch và điều chỉnh tồn kho.
// UC-069 - Sửa / hủy phiên chưa bắt đầu kiểm.
router.put('/sessions/:id', updateSession);
router.post('/sessions/:id/cancel', cancelSession);
// UC-073 - Xem báo cáo chênh lệch của phiên
router.get('/sessions/:id', report);
// UC-074 - Duyệt kết quả kiểm kê
router.post('/sessions/:id/approve', approve);
// UC-074 - Điều chỉnh tồn kho và mở khóa kho
router.post('/sessions/:id/adjust', adjust);
export default router;
