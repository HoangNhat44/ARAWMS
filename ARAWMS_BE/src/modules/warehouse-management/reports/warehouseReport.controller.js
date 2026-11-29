/*
 * File: warehouseReport.controller.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: Các hàm xử lý HTTP cho báo cáo thống kê kho (gọi warehouseReport.service.js).
 */
import { handle } from '../shared/warehouseHttp.js';
import {
  listWarehouseReports, getWarehouseReport, createWarehouseReport, refreshWarehouseReport,
  saveWarehouseReportDraft, submitWarehouseReport, deleteWarehouseReportDraft,
} from './warehouseReport.service.js';

// UC-107 - Xem lịch sử báo cáo và chi tiết báo cáo
export const listReports = handle('Lịch sử báo cáo kho', () => listWarehouseReports());
export const getReport = handle('Báo cáo kho', (req) => getWarehouseReport(req.params.id));
// UC-105 - Tạo báo cáo nháp mới
export const createReport = handle('Đã lập báo cáo nháp', (req) => createWarehouseReport(req.body, req.user), { status: 201 });
// UC-106 - Làm mới số liệu, lưu nháp, gửi báo cáo cho Chủ cửa hàng
export const refreshReport = handle('Đã tổng hợp lại số liệu', (req) => refreshWarehouseReport(req.params.id, req.body));
export const saveDraft = handle('Đã lưu nháp', (req) => saveWarehouseReportDraft(req.params.id, req.body));
export const submitReport = handle('Đã gửi báo cáo cho Owner', (req) => submitWarehouseReport(req.params.id, req.body, req.user));
// Xóa báo cáo nháp
export const deleteDraft = handle('Đã xóa bản nháp', (req) => deleteWarehouseReportDraft(req.params.id));
