/*
 * File: WarehouseManagerLayout.jsx
 * Role: WAREHOUSE_MANAGER (Quản lý kho)
 * Mô tả: Bố cục chung của khu vực Quản lý kho: thanh tiêu đề cao 64px, thanh điều hướng bên trái
 * thu gọn được và tương thích màn hình nhỏ, nền màu Warm Stone.
 */
import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  PackagePlus,
  Package,
  ArrowUpRight,
  Shirt,
  Sliders,
  LayoutGrid,
  ClipboardCheck,
  ArrowDownToLine,
  ArrowUpFromLine,
  TrendingUp,
  ScanBarcode,
  PackageX,
  FileBarChart,
  PanelLeftClose,
  PanelLeftOpen,
  LayoutDashboard,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import WmsHeader from '../common/WmsHeader';

/**
 * Khung giao diện Quản lý kho: sidebar chứa menu các chức năng (UC) của quản lý kho và vùng nội dung chính.
 * Menu: Tổng quan (dashboard), Nhập NPL (UC-061, UC-062), Kho NPL (UC-043), Xuất NPL (UC-058, UC-059), Kho thành phẩm (UC-030, UC-033, UC-034),
 * Kho hàng lỗi (UC-066), Tra cứu barcode (UC-067), Lệnh nhập thành phẩm (UC-055), Lệnh xuất thành phẩm (UC-065),
 * Tiến độ nhập kho (UC-063), Cấu hình sản phẩm (UC-029, UC-031, UC-032, UC-035), Cấu hình vị trí kho
 * (UC-022, UC-023, UC-024), Kiểm kê (UC-068, UC-069, UC-070, UC-073, UC-074), Báo cáo (UC-105, UC-106, UC-107).
 */
export default function WarehouseManagerLayout({ children }) {
  const { user } = useAuth();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const menuItems = [
    // UC-009 - Mục 1: Tổng quan (dashboard) - việc chờ duyệt, luồng hàng, tồn kho, sức chứa và đội ngũ
    {
      to: '/warehouse/dashboard',
      label: 'Tổng quan',
      subLabel: 'Việc chờ duyệt & tình hình kho',
      icon: LayoutDashboard,
      match: (path) => path.startsWith('/warehouse/dashboard'),
    },
    {
      to: '/warehouse/raw-materials/inbound',
      label: 'Nhập nguyên phụ liệu',
      subLabel: 'Duyệt & nhập kho từ NCC',
      icon: PackagePlus,
      match: (path) => path.startsWith('/warehouse/raw-materials/inbound'),
    },
    // UC-043 - Kho nguyên phụ liệu: xem tồn theo mã, cuộn vải / lô phụ liệu, vị trí và lịch sử nhập – xuất
    {
      to: '/warehouse/raw-materials/stock',
      label: 'Kho nguyên phụ liệu',
      subLabel: 'Tồn kho vải, phụ liệu & cảnh báo',
      icon: Package,
      match: (path) => path.startsWith('/warehouse/raw-materials/stock'),
    },
    {
      to: '/warehouse/raw-materials/outbound',
      label: 'Xuất nguyên phụ liệu',
      subLabel: 'Duyệt cấp & phân bổ cuộn/lô',
      icon: ArrowUpRight,
      match: (path) => path.startsWith('/warehouse/raw-materials/outbound'),
    },
    {
      to: '/warehouse/finished-goods',
      label: 'Kho thành phẩm',
      subLabel: 'Tồn kho theo SKU & định giá',
      icon: Shirt,
      match: (path) => path === '/warehouse/finished-goods' || path.startsWith('/warehouse/finished-goods/'),
    },
    {
      to: '/warehouse/defects',
      label: 'Kho hàng lỗi',
      subLabel: 'Hàng hoàn lỗi: xem & xuất kho',
      icon: PackageX,
      match: (path) => path.startsWith('/warehouse/defects'),
    },
    {
      to: '/warehouse/barcode-tracking',
      label: 'Tra cứu barcode',
      subLabel: 'Hành trình ra vào kho của sản phẩm',
      icon: ScanBarcode,
      match: (path) => path.startsWith('/warehouse/barcode-tracking'),
    },
    {
      to: '/warehouse/technical-inbound',
      label: 'Lệnh nhập thành phẩm',
      subLabel: 'Phiếu KCS xưởng & hàng hoàn',
      icon: ArrowDownToLine,
      match: (path) => path.startsWith('/warehouse/technical-inbound'),
    },
    {
      to: '/warehouse/technical-outbound',
      label: 'Lệnh xuất thành phẩm',
      subLabel: 'Chứng từ xuất kho thành phẩm',
      icon: ArrowUpFromLine,
      match: (path) => path.startsWith('/warehouse/technical-outbound'),
    },
    {
      to: '/warehouse/inbound-progress',
      label: 'Tiến độ nhập kho',
      subLabel: 'Theo dõi cất hàng & phân bổ kệ',
      icon: TrendingUp,
      match: (path) => path.startsWith('/warehouse/inbound-progress'),
    },
    {
      to: '/warehouse/products/new',
      label: 'Cấu hình sản phẩm',
      subLabel: 'Thông số & định mức quy cách',
      icon: Sliders,
      match: (path) => path.startsWith('/warehouse/products'),
    },
    {
      to: '/warehouse/layout',
      label: 'Cấu hình vị trí kho',
      subLabel: 'Sơ đồ khu vực, kệ & ô lưu trữ',
      icon: LayoutGrid,
      match: (path) => path.startsWith('/warehouse/layout'),
    },
    {
      to: '/warehouse/stocktake',
      label: 'Tạo lịch kiểm kê',
      subLabel: 'Lập đợt kiểm kê & đối soát',
      icon: ClipboardCheck,
      match: (path) => path.startsWith('/warehouse/stocktake'),
    },
    {
      to: '/warehouse/reports',
      label: 'Báo cáo thống kê',
      subLabel: 'Tổng hợp kho & gửi Owner',
      icon: FileBarChart,
      match: (path) => path.startsWith('/warehouse/reports'),
    },
  ];

  // Tìm tiêu đề hiện tại theo URL
  const currentItem =
    menuItems.find((item) =>
      item.match ? item.match(location.pathname) : location.pathname === item.to
    ) || menuItems[0];

  return (
    <div className="wms-workspace-shell">
      {/* Lớp nền mờ khi mở sidebar trên điện thoại */}
      {mobileOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(20, 18, 16, 0.45)',
            zIndex: 35,
            backdropFilter: 'blur(2px)',
          }}
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar của Quản lý kho */}
      <aside
        className={`wms-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Thanh điều hướng Quản lý kho"
      >
        {/* Phần logo / tên thương hiệu */}
        <div className="wms-sidebar-brand">
          <Link
            to="/warehouse/dashboard"
            className="wms-brand-link"
            title="AraStore WMS – Quản lý kho"
            onClick={() => setMobileOpen(false)}
          >
            <img src="/logo.png" alt="AraStore Logo" className="wms-brand-logo" />
            {(!collapsed || mobileOpen) && (
              <div className="wms-brand-meta">
                <span className="wms-brand-title">AraStore WMS</span>
                <span className="wms-brand-subtitle">Quản lý kho</span>
              </div>
            )}
          </Link>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {/* Nút thu gọn sidebar trên máy tính */}
            <button
              type="button"
              className="wms-icon-button"
              style={{ display: typeof window !== 'undefined' && window.innerWidth < 768 ? 'none' : 'inline-flex' }}
              onClick={() => setCollapsed((p) => !p)}
              aria-label={collapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}
              title={collapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}
            >
              {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
        </div>

        {/* Danh sách liên kết điều hướng */}
        <nav className="wms-sidebar-nav" aria-label="Danh mục nghiệp vụ quản lý kho">
          {(!collapsed || mobileOpen) && (
            <div className="wms-nav-group-title">Nghiệp vụ kho vận</div>
          )}

          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.match
              ? item.match(location.pathname)
              : location.pathname === item.to;

            return (
              <Link
                key={item.to}
                to={item.to}
                className={`wms-nav-item ${isActive ? 'active' : ''}`}
                title={collapsed && !mobileOpen ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <div className="wms-nav-icon">
                  <Icon size={18} />
                </div>
                {(!collapsed || mobileOpen) && (
                  <div className="wms-nav-text">
                    <span className="wms-nav-label">{item.label}</span>
                    {item.subLabel && (
                      <small className="wms-nav-sublabel">
                        {item.subLabel}
                      </small>
                    )}
                  </div>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Thẻ thông tin người dùng ở cuối sidebar */}
        {(!collapsed || mobileOpen) && (
          <div className="wms-sidebar-footer">
            <div className="wms-sidebar-footer-label">
              Trực ca vận hành
            </div>
            <div className="wms-sidebar-footer-name">
              {user?.fullName || user?.username || 'Quản lý kho'}
            </div>
            <div className="wms-sidebar-footer-role">
              {user?.roleCode || 'WAREHOUSE_MANAGER'}
            </div>
          </div>
        )}
      </aside>

      {/* Vùng nội dung chính */}
      <div className="wms-main-wrapper">
        <WmsHeader
          roleTitle="Quản lý kho"
          currentTitle={currentItem?.label || 'Quản lý kho'}
          navItems={menuItems}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((p) => !p)}
          onToggleMobile={() => setMobileOpen((p) => !p)}
          profilePath="/account"
          liveNotifications
        />
        <main className="wms-content-container">
          {children}
        </main>
      </div>
    </div>
  );
}
