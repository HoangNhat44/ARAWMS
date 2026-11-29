/*
 * File: managerDashboardService.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Gọi API dashboard của Quản lý kho.
 */
import api from './api';

export const managerDashboardService = {
  // UC-009 - Lấy dữ liệu dashboard quản lý kho; period = 'today' | '7d' | '30d' là kỳ thống kê của khối luồng hàng và đội ngũ
  get: (period = 'today') => api.get('/warehouse-manager/dashboard', { params: { period } }),
};
