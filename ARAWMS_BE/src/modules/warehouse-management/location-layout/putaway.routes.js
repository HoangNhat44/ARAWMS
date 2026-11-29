/*
 * File: putaway.routes.js
 * Author: Duy Anh
 * Date: 2026-10-28
 * Mô tả: Các API xếp hàng lên kệ bằng barcode dưới /api/warehouse-putaway. Quét chỉ dành cho Nhân viên kho;
 * xem xét thiếu hàng, sự cố và xem hàng trong kệ dành cho Chủ cửa hàng và Quản lý kho.
 * Hàm xử lý nằm trong putaway.controller.js.
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { putawayRole } from './layoutPermission.js';
import {
  materialTasks, materialLocations, materialReceiptLabels, verifyMaterialLocation, scanMaterial, tasks, receiptLabels,
  task, verifyLocation, scanUnit, reportShortage, reportIncident, issues, incidents, reviewIncident, resolveShortage,
  rack, binUnitPage, bulkPlan, bulkPlace,
} from './putaway.controller.js';

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
// Không cho trình duyệt lưu cache vì dữ liệu công việc thay đổi liên tục
router.use(authenticate);
const staff = putawayRole('WAREHOUSE_STAFF');
// Phân quyền: nhóm nhân viên kho và nhóm quản lý
const manager = putawayRole('OWNER', 'WAREHOUSE_MANAGER');

// UC-056, UC-063, UC-064, UC-057 - Xếp nguyên phụ liệu lên kệ (Nhân viên kho): xem việc, vị trí, in tem, quét ô, quét cuộn/lô.
router.get('/material-tasks', staff, materialTasks);
router.get('/material-locations', staff, materialLocations);
router.get('/material-receipts/:receiptId/labels', staff, materialReceiptLabels);
router.post('/material-tasks/location', staff, verifyMaterialLocation);
router.post('/material-tasks/scan', staff, scanMaterial);

// UC-056, UC-063, UC-064 - Xếp thành phẩm lên kệ (Nhân viên kho).
router.get('/tasks', staff, tasks);
router.get('/receipts/:receiptId/labels', staff, receiptLabels);
// Xếp hàng loạt các tem đã chọn: xem nhóm theo ô, rồi quét mã ô một lần cho cả nhóm.
router.post('/receipts/:receiptId/bulk-plan', staff, bulkPlan);
router.post('/receipts/:receiptId/bulk-place', staff, bulkPlace);
// UC-064 - Xếp từng sản phẩm: xem việc, quét mã ô, quét sản phẩm, báo thiếu, báo sự cố
router.get('/tasks/:allocationId/:lineId', staff, task);
router.post('/tasks/:allocationId/:lineId/location', staff, verifyLocation);
router.post('/tasks/:allocationId/:lineId/scan', staff, scanUnit);
router.post('/tasks/:allocationId/:lineId/shortage', staff, reportShortage);
router.post('/tasks/:allocationId/:lineId/incident', staff, reportIncident);

// UC-061 - Xem xét thiếu hàng / sự cố khi xếp và xem hàng trong kệ (Chủ cửa hàng và Quản lý kho).
router.get('/issues', manager, issues);
router.get('/incidents', manager, incidents);
router.post('/incidents/:id/review', manager, reviewIncident);
router.post('/issues/:allocationId/:lineId/resolve', manager, resolveShortage);
router.get('/racks/:rackId/contents', manager, rack);
router.get('/bins/:binId/units', manager, binUnitPage);

export default router;
