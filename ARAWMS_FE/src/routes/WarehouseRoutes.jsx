/*
 * File: WarehouseRoutes.jsx
 * Author: Duy Anh
 * Date: 2026-11-18
 * Mô tả: Khai báo các route (đường dẫn màn hình) của khu vực Quản lý kho và Nhân viên kho. URL giữ nguyên; màn hình
 * của nhân viên kho giữ tiền tố cũ (/warehouse/..., /packing/qr, /orders/qr) nên hàm trả về các phần tử <Route>
 * để gắn trực tiếp vào <Routes> của AppRouter thay vì gom dưới một đường dẫn chung.
 */
import { Navigate, Outlet, Route } from 'react-router-dom';
import WarehouseManagerLayout from '../components/warehouse/WarehouseManagerLayout';
import WarehouseStaffLayout from '../components/warehouse/WarehouseStaffLayout';
import SupplierInboundPage from '../pages/warehouse/SupplierInboundPage';
import MaterialOutboundPage from '../pages/warehouse/MaterialOutboundPage';
import RawMaterialStockPage from '../pages/warehouse/RawMaterialStockPage';
import FinishedGoodsPage from '../pages/warehouse/FinishedGoodsPage';
import FinishedGoodsProductPage from '../pages/warehouse/FinishedGoodsProductPage';
import BarcodeTrackingPage from '../pages/warehouse/BarcodeTrackingPage';
import DefectWarehousePage from '../pages/warehouse/DefectWarehousePage';
import WarehouseReportPage from '../pages/warehouse/WarehouseReportPage';
import TechnicalInboundPage from '../pages/warehouse/TechnicalInboundPage';
import TechnicalOutboundPage from '../pages/warehouse/TechnicalOutboundPage';
import InboundProgressPage from '../pages/warehouse/InboundProgressPage';
import ProductConfigurationPage from '../pages/warehouse/ProductConfigurationPage';
import WarehouseLayoutPage from '../pages/warehouse/WarehouseLayoutPage';
import StocktakePage from '../pages/warehouse/StocktakePage';
import StocktakeReportDetailPage from '../pages/warehouse/StocktakeReportDetailPage';
import WarehousePutawayPage from '../pages/warehouse/WarehousePutawayPage';
import WarehousePackingPage from '../pages/warehouse/WarehousePackingPage';
import OrderQrPage from '../pages/warehouse/OrderQrPage';
import ShippingPage from '../pages/warehouse/ShippingPage';
import WarehouseStaffDashboardPage from '../pages/warehouse/WarehouseStaffDashboardPage';
import WarehouseManagerDashboardPage from '../pages/warehouse/WarehouseManagerDashboardPage';

/**
 * Khu vực Quản lý kho (WAREHOUSE_MANAGER): gom toàn bộ màn hình nghiệp vụ của quản lý kho.
 * @param {Function} ProtectedRoute  Component chặn truy cập theo vai trò của AppRouter.
 */
export const warehouseManagerRoutes = (ProtectedRoute) => (
  <Route element={<ProtectedRoute role="WAREHOUSE_MANAGER"><WarehouseManagerLayout><Outlet /></WarehouseManagerLayout></ProtectedRoute>}>
    {/* UC-009 - Tổng quan (dashboard) của quản lý kho: việc chờ duyệt, luồng hàng, tồn kho, sức chứa theo khu, đội ngũ */}
    <Route path="/warehouse/dashboard" element={<WarehouseManagerDashboardPage />} />
    {/* UC-061, UC-062, UC-063, UC-057, UC-051 - Nhập nguyên phụ liệu (phân bổ vị trí, xác nhận phiếu nhập, xem yêu cầu nhập, in tem, xem yêu cầu trả vải thừa) */}
    <Route path="/warehouse/raw-materials/inbound" element={<SupplierInboundPage />} />
    {/* UC-058, UC-059 - Xác nhận phiếu xuất / xem yêu cầu xuất nguyên phụ liệu */}
    <Route path="/warehouse/raw-materials/outbound" element={<MaterialOutboundPage />} />
    {/* UC-043, UC-015 - Xem tồn kho nguyên phụ liệu (tồn theo mã, cuộn / lô, vị trí, lịch sử nhập – xuất, xuất Excel) */}
    <Route path="/warehouse/raw-materials/stock" element={<RawMaterialStockPage />} />
    {/* UC-030, UC-033, UC-034, UC-083 - Xem sản phẩm, xem/cập nhật SKU, xem số lượng khả dụng */}
    <Route path="/warehouse/finished-goods" element={<FinishedGoodsPage />} />
    <Route path="/warehouse/finished-goods/:productId" element={<FinishedGoodsProductPage />} />
    {/* UC-067 - Truy vết lịch sử barcode */}
    <Route path="/warehouse/barcode-tracking" element={<BarcodeTrackingPage />} />
    {/* UC-066 - Tạo phiếu xuất hàng lỗi */}
    <Route path="/warehouse/defects" element={<DefectWarehousePage />} />
    {/* UC-105, UC-106, UC-107 - Tạo / cập nhật / xem báo cáo kho */}
    <Route path="/warehouse/reports" element={<WarehouseReportPage />} />
    {/* UC-055, UC-061, UC-062 - Xem yêu cầu nhập thành phẩm, phân bổ vị trí, xác nhận phiếu nhập */}
    <Route path="/warehouse/technical-inbound" element={<TechnicalInboundPage />} />
    {/* UC-065 - Tạo phiếu xuất thành phẩm */}
    <Route path="/warehouse/technical-outbound" element={<TechnicalOutboundPage />} />
    {/* UC-063 - Xem tiến độ nhập kho (các lệnh nhập đang chờ xếp kệ) */}
    <Route path="/warehouse/inbound-progress" element={<InboundProgressPage />} />
    {/* UC-029, UC-031, UC-032, UC-035 - Thêm sản phẩm, cập nhật sản phẩm, thêm SKU, nhập dữ liệu qua Excel */}
    <Route path="/warehouse/products/new" element={<ProductConfigurationPage />} />
    <Route path="/warehouse/products/:id/edit" element={<ProductConfigurationPage />} />
    {/* UC-022, UC-023, UC-024 - Xem / thêm / cập nhật vị trí kho */}
    <Route path="/warehouse/layout" element={<WarehouseLayoutPage />} />
    {/* UC-068, UC-069, UC-070 - Tạo / cập nhật / xem phiên kiểm kê */}
    <Route path="/warehouse/stocktake" element={<StocktakePage />} />
    {/* UC-073, UC-074 - Xem báo cáo chênh lệch kiểm kê và điều chỉnh tồn kho */}
    <Route path="/warehouse/stocktake/:id" element={<StocktakeReportDetailPage />} />
  </Route>
);

/**
 * Khu vực Nhân viên kho (WAREHOUSE_STAFF): gom các màn hình tác vụ hằng ngày của nhân viên kho.
 * @param {Function} ProtectedRoute  Component chặn truy cập theo vai trò của AppRouter.
 */
export const warehouseStaffRoutes = (ProtectedRoute) => (
  <Route element={<ProtectedRoute role="WAREHOUSE_STAFF"><WarehouseStaffLayout><Outlet /></WarehouseStaffLayout></ProtectedRoute>}>
    {/* UC-009 - Tổng quan (dashboard) của nhân viên kho: việc chờ của kho, việc ưu tiên, số liệu hôm nay của tôi */}
    <Route path="/warehouse/staff/dashboard" element={<WarehouseStaffDashboardPage />} />
    {/* UC-056, UC-063, UC-064, UC-057 - Xem hàng đợi nhập kho, xếp hàng lên kệ theo yêu cầu, in tem nguyên phụ liệu */}
    <Route path="/warehouse/putaway" element={<WarehousePutawayPage />} />
    {/* UC-059, UC-060 - Xem yêu cầu xuất kho và lấy hàng theo yêu cầu */}
    <Route path="/warehouse/staff/outbound" element={<MaterialOutboundPage isStaffMode />} />
    {/* UC-043 - Xem tồn kho nguyên phụ liệu (chỉ xem) */}
    <Route path="/warehouse/staff/raw-materials" element={<RawMaterialStockPage isStaffMode />} />
    {/* UC-030, UC-033, UC-083 - Xem sản phẩm / SKU / số lượng khả dụng (chỉ xem) */}
    <Route path="/warehouse/staff/finished-goods" element={<FinishedGoodsPage isStaffMode />} />
    <Route path="/warehouse/staff/finished-goods/:productId" element={<FinishedGoodsProductPage isStaffMode />} />
    {/* UC-067 - Truy vết lịch sử barcode */}
    <Route path="/warehouse/staff/barcode-tracking" element={<BarcodeTrackingPage isStaffMode />} />
    {/* Trang tiến độ nhập kho đã bỏ khỏi vai trò nhân viên; link cũ được chuyển sang màn hình xếp hàng lên kệ. */}
    <Route path="/warehouse/staff/inbound-progress" element={<Navigate to="/warehouse/putaway" replace />} />
    {/* UC-092 - Quét đóng gói đơn hàng kèm quay video */}
    <Route path="/packing/qr" element={<WarehousePackingPage />} />
    {/* UC-091 - Xem danh sách đơn cần soạn và in tem QR đơn hàng */}
    <Route path="/orders/qr" element={<OrderQrPage />} />
    {/* UC-093, UC-094, UC-095 - In vận đơn, xem vận đơn, bàn giao kiện cho nhà vận chuyển */}
    <Route path="/warehouse/shipping" element={<ShippingPage />} />
  </Route>
);
