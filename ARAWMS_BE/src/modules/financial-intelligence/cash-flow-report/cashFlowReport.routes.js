import express from 'express';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import * as controller from './cashFlowReport.controller.js';
import {
  validateRealtimeQuery,
  validateCreateCashFlowReport,
  validateReportIdParam,
  validateReviewCashFlowReport,
} from './cashFlowReport.validation.js';

const router = express.Router();

// 1. Tab 1: Báo cáo Dòng tiền thời gian thực (ACCOUNTANT & OWNER)
router.get('/realtime', validateRealtimeQuery, controller.getRealtimeCashFlowReport);

// 2. Tab 2: Danh sách & Chi tiết báo cáo kỳ Kế toán gửi Owner
router.get('/', controller.listCashFlowReports);
router.get('/:id', validateReportIdParam, controller.getCashFlowReportById);

// 3. Kế toán lập/chốt & gửi báo cáo dòng tiền định kỳ
router.post('/', authorizeRole('WAREHOUSE_ACCOUNTANT'), validateCreateCashFlowReport, controller.createCashFlowReport);
router.patch('/:id/submit', authorizeRole('WAREHOUSE_ACCOUNTANT'), validateReportIdParam, controller.submitCashFlowReport);

// 4. Owner xác nhận đã xem & ghi chỉ đạo phản hồi
router.patch('/:id/review', authorizeRole('OWNER'), validateReportIdParam, validateReviewCashFlowReport, controller.reviewCashFlowReport);

export default router;
