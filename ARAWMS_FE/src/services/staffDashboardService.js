/*
 * File: staffDashboardService.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Gọi API dashboard của Nhân viên kho.
 */
import api from './api';

export const staffDashboardService = {
  // UC-009 - Lấy dữ liệu dashboard nhân viên kho: việc chờ của kho, việc ưu tiên, số liệu hôm nay của tôi và các mục cần chú ý
  get: () => api.get('/warehouse-staff/dashboard'),
};
