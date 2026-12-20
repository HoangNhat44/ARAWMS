/*
 * File: outboundExecution.routes.js
 * Mô tả: Các API xuất nguyên phụ liệu và toàn bộ quy trình: kỹ thuật gửi yêu cầu - quản lý duyệt - nhân viên soạn hàng - bàn giao.
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import {
  options,
  list,
  detail,
  create,
  update,
  check,
  confirm,
  cancel,
  listRequests,
  staffUsers,
  requestDetail,
  requestLabels,
  approveAndAssign,
  staffTasks,
  startPickingTask,
  scanBarcode,
  recordQuantity,
  removeSource,
  reportShortageTask,
  resolveShortageTask,
  reallocate,
  pauseTask,
  confirmHandover,
} from './outboundExecution.controller.js';

const router = express.Router();

router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'));
// Quyền quản lý xuất kho: chỉ Chủ cửa hàng và Quản lý kho
const manageOutbound = authorizeRole('OWNER', 'WAREHOUSE_MANAGER');

// Các API phiếu xuất kiểu cũ (tạo / xem / sửa / kiểm tra / xác nhận / hủy phiếu)
router.get('/options', options);
router.get('/tickets', list);
router.post('/tickets', manageOutbound, create);
router.get('/tickets/:id', manageOutbound, detail);
router.put('/tickets/:id', manageOutbound, update);
router.post('/tickets/:id/check', manageOutbound, check);
router.post('/tickets/:id/confirm', manageOutbound, confirm);
router.post('/tickets/:id/cancel', manageOutbound, cancel);

// Quy trình mới theo yêu cầu xuất của Kỹ thuật may
// UC-059 - Xem danh sách yêu cầu xuất kho chung (chỉ Quản lý kho / Chủ cửa hàng)
router.get('/requests', manageOutbound, listRequests);
// Danh sách nhân viên kho để phân công
router.get('/staff-users', manageOutbound, staffUsers);
router.get('/requests/:id', requestDetail);
// UC-057, UC-058 - Quản lý kho in lại tem các cây / lô được xuất theo phiếu
router.get('/requests/:id/labels', manageOutbound, requestLabels);
// UC-058 - Duyệt yêu cầu, phân bổ lô/cuộn FIFO, phân công nhân viên, phân bổ lại, xử lý thiếu hàng
router.post('/requests/:id/approve-and-assign', manageOutbound, approveAndAssign);
router.post('/requests/:id/reallocate', manageOutbound, reallocate);
router.post('/requests/:id/resolve-shortage', manageOutbound, resolveShortageTask);
// UC-059 - Nhân viên xem các yêu cầu xuất được giao
router.get('/staff-tasks', staffTasks);
// UC-060 - Lấy hàng theo yêu cầu: bắt đầu soạn, quét barcode, ghi số lượng, gỡ nguồn, báo thiếu, tạm dừng
router.post('/requests/:id/start-picking', startPickingTask);
router.post('/requests/:id/scan', scanBarcode);
router.post('/requests/:id/record-quantity', recordQuantity);
router.post('/requests/:id/remove-source', removeSource);
router.post('/requests/:id/report-shortage', reportShortageTask);
router.post('/requests/:id/pause', pauseTask);
// UC-060 - Xác nhận bàn giao hàng cho Kỹ thuật may (trừ tồn kho)
router.post('/requests/:id/confirm-handover', confirmHandover);

export default router;
