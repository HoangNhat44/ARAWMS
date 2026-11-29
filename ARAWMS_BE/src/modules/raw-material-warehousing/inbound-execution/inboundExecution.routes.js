/*
 * File: inboundExecution.routes.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Mô tả: Các API yêu cầu nhập của Kỹ thuật may và nghiệp vụ nhận / nhập nguyên phụ liệu vào kho.
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import {
  options, createLocation, createMaterial, plans, planDetails, receipts, receiptDetails, deliveryMatches,
  createReceipt, updateReceipt, confirmReceipt, cancelReceipt, receiptByDraftKey, uploadReceiptAttachment,
  receiptLabels, rollTemplate, previewRolls, putaway,
  requestSupplierReturn, confirmSupplierReturn,
  createPlan, setupLegacyPlan, closeBatch, cancelBatch, reviseBatch, reviseBatchItems,
  technicianRequests, createTechnicianRequest, technicianRequestPlacements,
  reportTechnicianRequestDiscrepancy,
  legacyReceiptDetails, updateLegacyReceipt, confirmLegacyReceipt,
} from './inboundExecution.controller.js';

const router = express.Router();
// Danh sách phiếu nhập và lựa chọn kho phụ thuộc người đăng nhập và tồn hiện tại, nên không cho lưu cache.
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  next();
});
router.use(authenticate);
// Kỹ thuật may gửi yêu cầu nhập nguyên phụ liệu
router.post('/technician-requests', authorizeRole('GARMENT_TECHNICIAN'), createTechnicianRequest);
// UC-063 - Xem yêu cầu nhập và vị trí đã xếp (Chủ cửa hàng, Quản lý kho, Nhân viên kho)
router.get('/technician-requests', authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'), technicianRequests);
router.get('/technician-requests/:id/placements', authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'), technicianRequestPlacements);
// Các API bên dưới chỉ dành cho Chủ cửa hàng và Quản lý kho
router.use(authorizeRole('OWNER', 'WAREHOUSE_MANAGER'));

// Dữ liệu chọn lựa cho form nhập kho
router.get('/options', options);
// UC-035 - Tải mẫu Excel cuộn vải và xem trước dữ liệu nhập từ Excel
router.get('/roll-template', rollTemplate);
router.post('/roll-import/preview', express.raw({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', limit: '5mb' }), previewRolls);
// Tạo nhanh vị trí / nguyên phụ liệu mới
router.post('/locations', createLocation);
router.post('/materials', createMaterial);
// UC-062 - Xem / sửa / xác nhận phiếu nhập kiểu cũ
router.get('/legacy-receipts/:id', legacyReceiptDetails);
router.put('/legacy-receipts/:id', updateLegacyReceipt);
router.post('/legacy-receipts/:id/confirm', confirmLegacyReceipt);
// Báo sai lệch giữa yêu cầu nhập của kỹ thuật và hàng thực nhận
router.post('/technician-requests/:id/discrepancies', reportTechnicianRequestDiscrepancy);
// UC-044 - Xem kế hoạch nhập nguyên phụ liệu và điều chỉnh các đợt giao
router.get('/plans', plans);
router.post('/plans', createPlan);
router.get('/plans/:id', planDetails);
router.post('/plans/:id/setup-legacy', setupLegacyPlan);
router.post('/plans/:id/batches/:batchId/close-short', closeBatch);
router.post('/plans/:id/batches/:batchId/cancel', cancelBatch);
router.put('/plans/:id/batches/:batchId/window', reviseBatch);
router.put('/plans/:id/batches/:batchId/items', reviseBatchItems);
// UC-063 - Xem danh sách phiếu nhập và đối chiếu đợt giao
router.get('/receipts', receipts);
router.get('/delivery-matches', deliveryMatches);
// Tạo / xem / sửa phiếu nhập và đính kèm chứng từ
router.post('/receipts', createReceipt);
router.get('/receipts/by-draft-key/:key', receiptByDraftKey);
router.get('/receipts/:id', receiptDetails);
router.put('/receipts/:id', updateReceipt);
router.post('/receipts/:id/attachments', express.raw({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], limit: '6mb' }), uploadReceiptAttachment);
// UC-062 - Xác nhận phiếu nhập kho (sinh barcode, cập nhật tồn) hoặc hủy phiếu
router.post('/receipts/:id/confirm', confirmReceipt);
router.post('/receipts/:id/cancel', cancelReceipt);
// UC-057 - Lấy dữ liệu in tem barcode nguyên phụ liệu
router.get('/receipts/:id/labels', receiptLabels);
// UC-061 - Xếp nguyên phụ liệu của phiếu vào vị trí
router.post('/receipts/:id/putaway', putaway);
// Yêu cầu và xác nhận trả hàng cho nhà cung cấp
router.post('/receipts/:id/supplier-returns', requestSupplierReturn);
router.post('/receipts/:id/supplier-returns/confirm', confirmSupplierReturn);

export default router;
