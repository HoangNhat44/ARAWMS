/*
 * File: layout.routes.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: Các API sơ đồ kho, tem vị trí và kế hoạch phân bổ vị trí dưới /api/warehouse-layout (dành cho quản lý).
 * Mỗi route yêu cầu một quyền sơ đồ kho riêng (layoutPermission.js). Hàm xử lý nằm trong layout.controller.js.
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { layoutPermission as can } from './layoutPermission.js';
import {
  layout, openLayoutDraft, resetLayoutDraft, saveLayoutDraft, addDraftRack, removeRack, resizeRack,
  validateLayoutDraft, publishLayoutDraft, bin, binHistory, binLabel, binLabelCode128, binLabelQr, binPrintIntent,
  rotateBin, allocationSources, skus, allocations, allocationHistory, createPlan, updatePlan, confirmPlan, cancelPlan,
  addZone, updateZone, removeZone,
} from './layout.controller.js';

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate);

// UC-022, UC-023, UC-024 - Chỉnh sửa sơ đồ kho: thay đổi được lưu vào bản nháp, kiểm tra hợp lệ rồi mới công bố.
// UC-022 - Xem sơ đồ kho hiện hành
router.get('/layout', can('warehouse.layout.view'), layout);
// UC-023, UC-024 - Mở / đặt lại / lưu bản nháp, thêm / xóa / đổi kích thước kệ
router.post('/layout/draft', can('warehouse.layout.edit'), openLayoutDraft);
router.post('/layout/draft/reset', can('warehouse.layout.edit'), resetLayoutDraft);
router.patch('/layout/draft', can('warehouse.layout.edit'), saveLayoutDraft);
router.post('/layout/draft/racks', can('warehouse.layout.edit'), addDraftRack);
router.delete('/layout/draft/racks/:id', can('warehouse.layout.edit'), removeRack);
router.post('/layout/draft/racks/:id/resize', can('warehouse.layout.edit'), resizeRack);
// UC-023 - [QUẢN LÝ KHU KHO] Thêm khu (nguyên phụ liệu / thành phẩm / hàng lỗi) vào bản nháp
router.post('/layout/draft/zones', can('warehouse.layout.edit'), addZone);
// UC-024 - [QUẢN LÝ KHU KHO] Sửa khu và xóa khu khỏi bản nháp (chỉ xóa khi khu không còn kệ)
router.patch('/layout/draft/zones/:code', can('warehouse.layout.edit'), updateZone);
router.delete('/layout/draft/zones/:code', can('warehouse.layout.edit'), removeZone);
// UC-024 - Kiểm tra hợp lệ và công bố sơ đồ kho
router.post('/layout/draft/validate', can('warehouse.layout.edit'), validateLayoutDraft);
router.post('/layout/draft/publish', can('warehouse.layout.publish'), publishLayoutDraft);

// UC-022 - Ô (bin) trên kệ và tem vị trí của ô.
// Xem chi tiết ô và lịch sử của ô
router.get('/bins/:id', can('warehouse.layout.view'), bin);
router.get('/bins/:id/history', can('warehouse.layout.view'), binHistory);
// In tem vị trí (barcode / QR), ghi nhận lượt in, đổi mã tem
router.get('/bins/:id/label', can('warehouse.location.barcode.print'), binLabel);
router.get('/bins/:id/label.png', can('warehouse.location.barcode.print'), binLabelCode128);
router.get('/bins/:id/label-qr.png', can('warehouse.location.barcode.print'), binLabelQr);
router.post('/bins/:id/print-intent', can('warehouse.location.barcode.print'), binPrintIntent);
router.post('/bins/:id/rotate', can('warehouse.location.barcode.rotate'), rotateBin);

// UC-061 - Phân bổ vị trí nhập kho (kế hoạch xếp hàng).
router.get('/allocation-options', can('warehouse.putaway.plan.view'), allocationSources);
router.get('/skus', can('warehouse.layout.view'), skus);
router.get('/allocations', can('warehouse.putaway.plan.view'), allocations);
router.get('/allocations/:id/history', can('warehouse.putaway.plan.view'), allocationHistory);
router.post('/allocations', can('warehouse.putaway.plan.create'), createPlan);
router.patch('/allocations/:id', can('warehouse.putaway.plan.modify'), updatePlan);
router.post('/allocations/:id/confirm', can('warehouse.putaway.plan.create'), confirmPlan);
router.post('/allocations/:id/cancel', can('warehouse.putaway.plan.modify'), cancelPlan);

export default router;
