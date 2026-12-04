/*
 * File: WarehouseStaffLayout.jsx
 * Role: WAREHOUSE_STAFF (Nhân viên kho)
 * Mô tả: Bố cục chung của khu vực Nhân viên kho: thanh tiêu đề cao 64px, thanh điều hướng bên trái
 * thu gọn được và tương thích màn hình nhỏ, nền màu Warm Stone.
 */
import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Box,
  Package,
  Grid,
  QrCode,
  Truck,
  Shirt,
  ArrowUpRight,
  ScanBarcode,
  PanelLeftClose,
  PanelLeftOpen,
  LayoutDashboard,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import WmsHeader from '../common/WmsHeader';
import StocktakeNoticeBanner from '../common/StocktakeNoticeBanner';

/**
 * Khung giao diện Nhân viên kho: sidebar chứa menu các chức năng (UC) của nhân viên kho và vùng nội dung chính.
 * Menu: Tổng quan (dashboard), Nhập NPL và thành phẩm - xếp kệ (UC-056, UC-063, UC-064), Lệnh xuất (UC-059, UC-060),
 * Kho thành phẩm (UC-030, UC-033, UC-083), Tra cứu barcode (UC-067), Đóng hàng (UC-092),
 * Đơn hàng & In tem (UC-091), Vận chuyển & Bàn giao (UC-093, UC-094, UC-095).
 */
export default function WarehouseStaffLayout({ children }) {
  const { user } = useAuth();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const menuItems = [
    // UC-009 - Mục 1: Tổng quan (dashboard) - việc chờ của kho và kết quả hôm nay của nhân viên
    {
      to: '/warehouse/staff/dashboard',
      label: 'Tổng quan',
      subLabel: 'Việc cần làm & kết quả hôm nay',
      icon: LayoutDashboard,
      match: (path) => path.startsWith('/warehouse/staff/dashboard'),
    },
    {
      to: '/warehouse/putaway',
      label: 'Nhập nguyên phụ liệu và thành phẩm',
      subLabel: 'Quét mã & cất hàng vào ô kệ',
      icon: Grid,
      match: (path) => path.startsWith('/warehouse/putaway'),
    },
    {
      to: '/warehouse/staff/outbound',
      label: 'Lệnh xuất nguyên phụ liệu và thành phẩm',
      subLabel: 'Lấy hàng theo FIFO & xuất kho',
      icon: ArrowUpRight,
      match: (path) => path.startsWith('/warehouse/staff/outbound'),
    },
    // UC-043 - Kho nguyên phụ liệu: tra cứu tồn vải, phụ liệu và vị trí cuộn / lô (chỉ xem)
    {
      to: '/warehouse/staff/raw-materials',
      label: 'Kho nguyên phụ liệu',
      subLabel: 'Tra cứu tồn vải, phụ liệu',
      icon: Package,
      match: (path) => path.startsWith('/warehouse/staff/raw-materials'),
    },
    {
      to: '/warehouse/staff/finished-goods',
      label: 'Kho thành phẩm',
      subLabel: 'Tra cứu tồn kho theo SKU',
      icon: Shirt,
      match: (path) => path === '/warehouse/staff/finished-goods' || path.startsWith('/warehouse/staff/finished-goods/'),
    },
    {
      to: '/warehouse/staff/barcode-tracking',
      label: 'Tra cứu barcode',
      subLabel: 'Hành trình ra vào kho của sản phẩm',
      icon: ScanBarcode,
      match: (path) => path.startsWith('/warehouse/staff/barcode-tracking'),
    },
    {
      to: '/packing/qr',
      label: 'Đóng hàng',
      subLabel: 'Quét QR đóng gói & video',
      icon: Box,
      match: (path) => path.startsWith('/packing'),
    },
    {
      to: '/orders/qr',
      label: 'Đơn hàng & In tem',
      subLabel: 'Tra cứu đơn, tạo và in tem đơn hàng',
      icon: QrCode,
      match: (path) => path.startsWith('/orders'),
    },
    {
      to: '/warehouse/shipping',
      label: 'Vận chuyển & Bàn giao',
      subLabel: 'Điều phối & bàn giao đơn',
      icon: Truck,
      match: (path) => path.startsWith('/warehouse/shipping'),
    },
  ];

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

      {/* Sidebar của Nhân viên kho */}
      <aside
        className={`wms-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Thanh điều hướng Nhân viên kho"
      >
        {/* Phần logo / tên thương hiệu */}
        <div className="wms-sidebar-brand">
          <Link
            to="/warehouse/staff/dashboard"
            className="wms-brand-link"
            title="AraStore WMS – Nhân viên kho"
            onClick={() => setMobileOpen(false)}
          >
            <img src="/logo.png" alt="AraStore Logo" className="wms-brand-logo" />
            {(!collapsed || mobileOpen) && (
              <div className="wms-brand-meta">
                <span className="wms-brand-title">AraStore WMS</span>
                <span className="wms-brand-subtitle">Nhân viên kho</span>
              </div>
            )}
          </Link>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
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
        <nav className="wms-sidebar-nav" aria-label="Danh mục tác vụ nhân viên kho">
          {(!collapsed || mobileOpen) && (
            <div className="wms-nav-group-title">Tác vụ vận hành kho</div>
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
              Nhân viên trực ca
            </div>
            <div className="wms-sidebar-footer-name">
              {user?.fullName || user?.username || 'Nhân viên kho'}
            </div>
            <div className="wms-sidebar-footer-role">
              {user?.roleCode || 'WAREHOUSE_STAFF'}
            </div>
          </div>
        )}
      </aside>

      {/* Vùng nội dung chính */}
      <div className="wms-main-wrapper">
        <WmsHeader
          roleTitle="Nhân viên kho"
          currentTitle={currentItem?.label || 'Nhân viên kho'}
          navItems={menuItems}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((p) => !p)}
          onToggleMobile={() => setMobileOpen((p) => !p)}
          profilePath="/account"
          liveNotifications
        />
        <main className="wms-content-container">
          <StocktakeNoticeBanner role="WAREHOUSE_STAFF" />
          {children}
        </main>
      </div>
    </div>
  );
}
