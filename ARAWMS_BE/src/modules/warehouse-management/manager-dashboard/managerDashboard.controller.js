/*
 * File: managerDashboard.controller.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Hàm xử lý HTTP cho dashboard của Quản lý kho.
 */
import { sendSuccess } from '../../../common/utils/responseHandler.js';
import { getManagerDashboard } from './managerDashboard.service.js';

/**
 * UC-009 - Trả dữ liệu dashboard quản lý kho: việc chờ duyệt, luồng hàng, tồn kho, sức chứa theo khu và đội ngũ.
 * Query period: 'today' (mặc định), '7d' hoặc '30d' - kỳ thống kê của luồng hàng và đội ngũ.
 * @route GET /api/warehouse-manager/dashboard
 */
export const getDashboard = async (req, res, next) => {
  try {
    return sendSuccess(res, 'Dashboard quản lý kho', await getManagerDashboard(String(req.query.period || 'today')));
  } catch (error) {
    return next(error);
  }
};
