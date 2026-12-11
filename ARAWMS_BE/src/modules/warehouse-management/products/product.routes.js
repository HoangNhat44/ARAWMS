/*
 * File: product.routes.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Các API kho thành phẩm dưới /api/products. Chủ cửa hàng, Quản lý kho và Nhân viên kho được xem;
 * thao tác ghi (thêm, sửa, xuất) chỉ dành cho Chủ cửa hàng và Quản lý kho. Hàm xử lý nằm trong product.controller.js.
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import bulkStockRoutes from './bulkStock.routes.js';
import productConfigurationRoutes from './productConfiguration.routes.js';
import {
  locations, createLocation, products, issueStock, uploadMedia, barcodeTimeline, productDetail, shelfStock,
  productReceipts, receiptUnits, productLabels, toggleStatus,
} from './product.controller.js';
import { defectUnits, defectOutbound, defectOutboundTickets } from './defectWarehouse.controller.js';

// Quyền ghi dữ liệu sản phẩm: chỉ Chủ cửa hàng và Quản lý kho
const router = express.Router();
const manageProducts = authorizeRole('OWNER', 'WAREHOUSE_MANAGER');

// Mọi API dưới đây yêu cầu đăng nhập với vai trò kho (Chủ cửa hàng / Quản lý kho / Nhân viên kho)
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'));
// UC-061, UC-062, UC-065 - Nhập / phân bổ vị trí / xuất thành phẩm theo phiếu (xem bulkStock.routes.js)
router.use('/bulk', bulkStockRoutes);
// UC-029, UC-031, UC-032, UC-034, UC-035 - Cấu hình sản phẩm, SKU và nhập Excel (xem productConfiguration.routes.js)
router.use('/configuration', manageProducts, productConfigurationRoutes);

// Xem danh sách vị trí kho thành phẩm; tạo vị trí mới (chỉ quản lý)
router.get('/locations', locations);
router.post('/locations', manageProducts, createLocation);
// UC-030 - Xem danh sách sản phẩm
router.get('/', products);

// UC-066 - Kho hàng lỗi: mọi người trong kho được xem; tạo phiếu xuất hàng lỗi chỉ dành cho Quản lý kho.
router.get('/defects', defectUnits);
// UC-066 - Danh sách phiếu xuất hàng lỗi đã tạo (mọi người trong kho được xem)
router.get('/defects/outbound-tickets', defectOutboundTickets);
router.post('/defects/outbound', manageProducts, defectOutbound);

// Trang chi tiết sản phẩm và tra cứu barcode (chỉ xem; tem được tạo khi cần in).
// UC-067 - Truy vết lịch sử barcode
router.get('/units/:barcode/timeline', barcodeTimeline);
// UC-030, UC-033, UC-083 - Xem chi tiết sản phẩm, SKU, tồn theo kệ và số lượng khả dụng
router.get('/:id/detail', productDetail);
router.get('/:id/shelf-stock', shelfStock);
// Xem các phiếu nhập của sản phẩm và danh sách barcode trong từng phiếu
router.get('/:id/receipts', productReceipts);
router.get('/:id/receipts/:documentId/units', receiptUnits);
// In tem barcode sản phẩm
router.post('/:id/labels', productLabels);

// Nhập / xuất tồn thành phẩm cho một sản phẩm (chỉ quản lý)
router.post('/:id/stock', manageProducts, issueStock);
// Chuyển trạng thái hoạt động (Active / Inactive) của sản phẩm (chỉ quản lý / chủ cửa hàng)
router.patch('/:id/toggle-status', manageProducts, toggleStatus);
// UC-029, UC-031 - Tải ảnh đại diện / video (PUT) và ảnh phụ (POST) của sản phẩm từ máy lên Cloudinary và lưu URL
// vào sản phẩm (chỉ chủ cửa hàng và quản lý kho); body là tệp thô, xử lý ở uploadMedia → saveProductMedia
router.put('/:id/:kind(image|video)', manageProducts, uploadMedia);
router.post('/:id/:kind(additional-image)', manageProducts, uploadMedia);

export default router;
