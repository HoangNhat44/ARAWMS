/*
 * File: staffDashboard.controller.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Hàm xử lý HTTP cho dashboard của Nhân viên kho.
 */
import { sendSuccess } from '../../../common/utils/responseHandler.js';
import { getStaffDashboard } from './staffDashboard.service.js';

/**
 * UC-009 - Trả dữ liệu dashboard của nhân viên kho đang đăng nhập: việc chờ của cả kho, việc ưu tiên,
 * số liệu hôm nay của chính nhân viên đó và các mục cần chú ý.
 * @route GET /api/warehouse-staff/dashboard
 */
export const getDashboard = async (req, res, next) => {
  try {
    return sendSuccess(res, 'Dashboard nhân viên kho', await getStaffDashboard(req.user));
  } catch (error) {
    return next(error);
  }
};
