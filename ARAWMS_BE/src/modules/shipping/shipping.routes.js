/*
 * File: shipping.routes.js
 * Mô tả: Các API vận chuyển GHN dưới /api/shipping: xem vận đơn, in tem vận đơn, bàn giao kiện cho nhà vận chuyển (UC-095) và xuất biên bản bàn giao (UC-096).
 */
import express from 'express';
import { authenticate } from '../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../common/middlewares/authorizeRole.js';
import {
  deleteHandoverParcel,
  getCarrierHandovers,
  getGhnProvinceOptions,
  getGhnWardOptions,
  getHandedOverOrders,
  getHandoverReadyOrders,
  getShippingOrders,
  getShippingShipments,
  postConfirmHandover,
  postCreateHandover,
  postCreateShipment,
  postGhnWebhook,
  postPrintToken,
  postScanHandoverParcel,
  postScanOrderHandover,
} from './shipping.controller.js';

const router = express.Router();
// Quét bàn giao đổi trạng thái đơn nên bắt buộc đăng nhập đúng vai trò kho; chỉ ShippingPage gọi và luôn gửi token.
// Middleware chung: đăng nhập và thuộc vai trò kho
const warehouseAuth = [authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF')];
// UC-095 - Xem đơn sẵn sàng bàn giao / đã bàn giao và quét bàn giao nhanh
router.get('/handover/ready', ...warehouseAuth, getHandoverReadyOrders);
// UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] FE dùng danh sách đơn đã bàn giao này để chọn đơn và in biên bản giao nhận
router.get('/handover/handed-over', ...warehouseAuth, getHandedOverOrders);
router.post('/handover/scan', ...warehouseAuth, postScanOrderHandover);
// Webhook GHN gửi cập nhật trạng thái vận đơn (không cần đăng nhập)
router.post('/webhooks/ghn', postGhnWebhook);
router.use(authenticate, authorizeRole('OWNER', 'WAREHOUSE_MANAGER', 'WAREHOUSE_STAFF'));
// UC-094 - Xem đơn cần giao và vận đơn GHN
router.get('/orders', getShippingOrders);
router.get('/shipments', getShippingShipments);
// UC-096 - Phiên lập biên bản bàn giao kiện: xem / tạo phiên, quét / gỡ kiện, xác nhận (chưa có màn hình nào gọi)
router.get('/handovers', getCarrierHandovers);
router.post('/handovers', postCreateHandover);
router.post('/handovers/:id/scan', postScanHandoverParcel);
router.delete('/handovers/:id/parcels/:waybillCode', deleteHandoverParcel);
router.post('/handovers/:id/confirm', postConfirmHandover);
// Lấy danh sách tỉnh / phường GHN
router.get('/ghn/provinces', getGhnProvinceOptions);
router.get('/ghn/wards', getGhnWardOptions);
// Tạo vận đơn GHN cho đơn hàng
router.post('/orders/:orderId/shipments', postCreateShipment);
// UC-093 - Lấy token in tem vận đơn GHN
router.post('/shipments/:id/print-token', postPrintToken);
export default router;
