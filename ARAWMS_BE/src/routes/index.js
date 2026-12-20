/*
 * File: index.js
 * Description: Mounts all backend API modules under their public paths.
 *              Combines warehouse, order, garment routes with accountant, carrier, seller & contract routes.
 */
import express from 'express';

// Import all warehouse, order & garment routes
import orderQrRoutes from '../modules/order-fulfillment/order-qr-management/orderQrManagement.routes.js';
import packingRoutes from '../modules/order-fulfillment/packing-verification/packingVerification.routes.js';
import productRoutes from '../modules/warehouse-management/products/product.routes.js';
import materialInboundRoutes from '../modules/raw-material-warehousing/inbound-execution/inboundExecution.routes.js';
import materialOutboundRoutes from '../modules/raw-material-warehousing/outbound-execution/outboundExecution.routes.js';
// UC-043 - Xem tồn kho nguyên phụ liệu
import materialStockRoutes from '../modules/raw-material-warehousing/stock-lookup/stockLookup.routes.js';
import layoutRoutes from '../modules/warehouse-management/location-layout/layout.routes.js';
import putawayRoutes from '../modules/warehouse-management/location-layout/putaway.routes.js';
import authRoutes from '../modules/system-administration/authentication/auth.routes.js';
import stocktakeRoutes from '../modules/inventory-auditing/stocktake-session/stocktakeSession.routes.js';
import warehouseReportRoutes from '../modules/warehouse-management/reports/warehouseReport.routes.js';
import staffDashboardRoutes from '../modules/warehouse-management/staff-dashboard/staffDashboard.routes.js';
import managerDashboardRoutes from '../modules/warehouse-management/manager-dashboard/managerDashboard.routes.js';
import shippingRoutes from '../modules/shipping/shipping.routes.js';
import garmentInboundVerificationRoutes from '../modules/garment-technical/inbound-verification/inboundVerification.routes.js';
import garmentFinishedInspectionRoutes from '../modules/garment-technical/finished-inspection/finishedInspection.routes.js';
import garmentStocktakeExecutionRoutes from '../modules/garment-technical/stocktake-execution/stocktakeExecution.routes.js';
import garmentRemnantRecoveryRoutes from '../modules/garment-technical/remnant-recovery/remnantRecovery.routes.js';
import garmentRawMaterialsRoutes from '../modules/garment-technical/raw-materials/rawMaterials.routes.js';
import garmentReturnInspectionRoutes from '../modules/garment-technical/return-inspection/returnInspection.routes.js';
import garmentLotManagementRoutes from '../modules/garment-technical/lot-management/lotManagement.routes.js';
import garmentDashboardRoutes from '../modules/garment-technical/dashboard/garmentDashboard.routes.js';
import aiAssistantRoutes from '../modules/ai-assistant/aiAssistant.routes.js';

// Import carrier, contract, accountant financial & seller routes
import apiRoutes from './api.js';

const router = express.Router();

// Health check
router.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Mount module routes
router.use('/order-qr', orderQrRoutes);
router.use('/packing', packingRoutes);
router.use('/products', productRoutes);
router.use('/raw-material-inbound', materialInboundRoutes);
router.use('/raw-material-outbound', materialOutboundRoutes);
router.use('/raw-material-stock', materialStockRoutes);
router.use('/warehouse-layout', layoutRoutes);
router.use('/warehouse-putaway', putawayRoutes);
router.use('/stocktake', stocktakeRoutes);
router.use('/warehouse-reports', warehouseReportRoutes);
// UC-009 - Dashboard của Nhân viên kho (việc chờ của kho, việc ưu tiên, số liệu hôm nay của tôi, mục cần chú ý)
router.use('/warehouse-staff/dashboard', staffDashboardRoutes);
// UC-009 - Dashboard của Quản lý kho (việc chờ duyệt, luồng hàng, tồn kho, sức chứa theo khu, đội ngũ)
router.use('/warehouse-manager/dashboard', managerDashboardRoutes);
router.use('/shipping', shippingRoutes);
router.use('/auth', authRoutes);

// Garment Technical & KCS Routes
router.use('/garment-technical/inbound-verification', garmentInboundVerificationRoutes);
router.use('/garment-technical/finished-inspection', garmentFinishedInspectionRoutes);
router.use('/garment-technical/stocktake-execution', garmentStocktakeExecutionRoutes);
router.use('/garment-technical/remnant-recovery', garmentRemnantRecoveryRoutes);
router.use('/garment-technical/raw-materials', garmentRawMaterialsRoutes);
router.use('/garment-technical/return-inspection', garmentReturnInspectionRoutes);
router.use('/garment-technical/lots', garmentLotManagementRoutes);
router.use('/garment-technical/dashboard', garmentDashboardRoutes);
router.use('/raw-materials', garmentRawMaterialsRoutes);
router.use('/ai-assistant', aiAssistantRoutes);

// Carrier, Contract Procurement, Financial Intelligence & Seller routes (from api.js)
router.use('/', apiRoutes);

export default router;
