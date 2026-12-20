/*
 * File: productConfiguration.routes.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Các API cấu hình sản phẩm, nhập Excel, thêm biến thể (SKU) và cập nhật giá. Được gắn dưới /products/configuration
 * cho Quản lý kho và Chủ cửa hàng (xem product.routes.js). Hàm xử lý nằm trong productConfiguration.controller.js.
 */
import express from 'express';
import {
  syncOperation, previewImport, commitImport, createProduct, discontinuedStock, productConfiguration,
  updateProduct, createVariants, updateVariantPrice,
} from './productConfiguration.controller.js';

const router = express.Router();
// Middleware đọc file Excel (.xlsx) dạng nhị phân, tối đa 5MB
const excelBody = express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: '5mb' });

// Đồng bộ thao tác danh mục được lưu offline
router.post('/sync', syncOperation);
// UC-035 - Xem trước và nhập sản phẩm / SKU từ file Excel
router.post('/import/preview', excelBody, previewImport);
router.post('/import', excelBody, commitImport);
// UC-029 - Thêm sản phẩm mới
router.post('/new', createProduct);
// Danh sách SKU ngừng bán còn tồn. Khai báo trước GET /:id để đường dẫn không bị hiểu nhầm là mã sản phẩm.
router.get('/discontinued-stock', discontinuedStock);
// UC-030 - Xem cấu hình sản phẩm
router.get('/:id', productConfiguration);
// UC-031 - Cập nhật sản phẩm
router.patch('/:id', updateProduct);
// UC-032 - Thêm SKU (biến thể màu / size) cho sản phẩm
router.post('/:id/variants', createVariants);
// UC-034 - Cập nhật giá SKU
router.patch('/:id/variants/:skuId', updateVariantPrice);

export default router;
