/**
 * ============================================================================
 * @title        : Raw Materials & Categories Routes
 * @author       : AraWMS Team
 * @createdDate  : 2026-11-09
 * @lastModified : 2026-11-09
 * @description  : Định tuyến các API quản lý nguyên phụ liệu và danh mục phân loại cho Phân hệ Kỹ thuật may (Garment Technician),
 *                 đồng thời cho phép Quản lý kho và Chủ doanh nghiệp (Owner) truy cập.
 * @module       : Garment Technical / Raw Materials
 * @layer        : Route
 * ============================================================================
 */

import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import {
  listMaterials,
  getMaterial,
  createMaterial,
  updateMaterial,
  toggleStatus,
  uploadMaterialImage,
  getMeta,
  previewMaterialCode,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
} from './rawMaterials.controller.js';
import { materialImageUpload } from '../../../common/services/materialImageStorage.js';

const router = express.Router();

// Tất cả các endpoints đều yêu cầu đăng nhập và có quyền GARMENT_TECHNICIAN, WAREHOUSE_MANAGER, hoặc OWNER
router.use(authenticate, authorizeRole('GARMENT_TECHNICIAN', 'WAREHOUSE_MANAGER', 'OWNER'));

// 1. Meta & Categories
router.get('/meta', getMeta);
router.get('/preview-code', previewMaterialCode);
router.get('/categories', listCategories);
router.post('/categories', createCategory);
router.put('/categories/:id', updateCategory);
router.delete('/categories/:id', deleteCategory);

// 2. Raw Materials
router.post(
  '/upload-image',
  materialImageUpload.fields([
    { name: 'images', maxCount: 10 },
    { name: 'image', maxCount: 1 },
  ]),
  uploadMaterialImage
);
router.get('/', listMaterials);
router.get('/:id', getMaterial);
router.post('/', createMaterial);
router.put('/:id', updateMaterial);
router.patch('/:id/toggle-status', toggleStatus);

export default router;
