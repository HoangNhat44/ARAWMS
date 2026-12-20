
/*
 * Người thực hiện: Nguyễn Ngọc Huy-HE171157
 * Ngày thực hiện: 30-10-2026
 * Chức năng: Khung Owner responsive, điều hướng, breadcrumb và thao tác tài khoản.
 */
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Avatar, Button, Dropdown, Grid, Result, Tooltip } from 'antd';
import { BarChart3, ClipboardCheck, FileText, History, Layers, LogOut, Menu as MenuIcon, Package, Settings, Users, User as UserIcon, ChevronLeft, ChevronRight, AlertTriangle, Wallet } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { ResourceState } from './OwnerUI';
import OwnerHeaderTools from './OwnerHeaderTools';
import OwnerSidebar from './OwnerSidebar';
import AiAssistantWidget from '../../components/common/AiAssistantWidget';
import '../../styles/owner.css';

// Một đường dẫn cho một màn hình; chức năng chi tiết giữ cùng mục điều hướng với danh sách cha.
const groups = [
  // Nguyễn Ngọc Huy-HE171157, 2-11-2026: Phản hồi 1/6/8 - Các nghiệp vụ chính hiện đầy đủ, nhân sự/thu chi ở dưới.
  { title: 'Điều hành kinh doanh', items: [['dashboard', 'Tổng quan', BarChart3], ['purchases', 'Nhập hàng và công nợ', Package], ['plan-deviations', 'Sai lệch kế hoạch', AlertTriangle], ['bi', 'Báo cáo bán hàng', Layers], ['cash-flow-report', 'Báo cáo dòng tiền', Wallet], ['products', 'Danh mục sản phẩm', Package]] },
  { title: 'Tồn kho và kiểm kê', items: [['material-valuation', 'Tồn kho nguyên liệu', Package], ['asset-valuation', 'Tồn kho thành phẩm', Layers], ['stock-adjustments', 'Báo cáo kiểm kê', ClipboardCheck]] },
  // Nguyễn Ngọc Huy-HE171157, 2-11-2026: Phản hồi bổ sung - Quản lý và nhân sự là nhóm cuối cùng.
  { title: 'Công nợ và cài đặt', items: [['payables', 'Lập phiếu chi trả nợ', FileText], ['settings/integrations', 'Kết nối dịch vụ', Settings], ['settings/fabric', 'Thu hồi vải dư', Settings], ['settings/inventory', 'Mức tồn tối thiểu', Settings], ['settings/returns', 'Chính sách đổi trả', Settings]] },
  { title: 'Quản lý và nhân sự', items: [['manager-reports', 'Báo cáo quản lý', FileText], ['employees', 'Nhân viên', Users], ['activity', 'Nhật ký hoạt động', History]] },
];
const pageTitles = Object.fromEntries(groups.flatMap((g) => g.items.map(([path, title]) => [`/owner/${path}`, title])));
/** Suy ra tiêu đề cho đường dẫn chi tiết động dựa trên loại bản ghi và cấu trúc URL. */
const detailTitle = (path) => path.startsWith('/owner/deviations') || path.startsWith('/owner/inbound-plans') || path.startsWith('/owner/plans/') || path.startsWith('/owner/plan-deviations/') ? 'Chi tiết sai lệch KCS' : path === '/owner/plan-deviations' ? 'Sai lệch kế hoạch' : /^\/owner\/contracts\/[^/]+\/materials\/[^/]+$/.test(path) ? 'Quy cách nguyên liệu' : /^\/owner\/contracts\/[^/]+\/plans\/[^/]+$/.test(path) ? 'Chi tiết kế hoạch nhập' : path.startsWith('/owner/contracts/') ? 'Chi tiết hợp đồng' : path.endsWith('/permissions') ? 'Phân quyền nhân viên' : path === '/owner/employees/new' ? 'Tạo nhân viên'
  : path.startsWith('/owner/manager-reports/') ? 'Chi tiết báo cáo'
    : path.startsWith('/owner/stock-adjustments/') ? 'Duyệt báo cáo kiểm kê'
      : path.startsWith('/owner/settings/') ? 'Cấu hình vận hành' : path === '/owner/account' ? 'Tài khoản của tôi' : 'Khu vực chủ cửa hàng';

/** Kiểm tra người dùng thuộc vai trò Owner rồi dựng không gian làm việc dành cho chủ cửa hàng. */
export default function OwnerLayout() {
  const { user } = useAuth();
  // Điều hướng ngoài khu vực Owner nếu phiên hiện tại thuộc vai trò khác.
  if (user?.roleCode !== 'OWNER') return <Result status="403" title={<h1>Không có quyền truy cập</h1>} subTitle="Khu vực này chỉ dành cho chủ cửa hàng." extra={<Link to="/">Về trang chủ</Link>} />;
  return <OwnerWorkspace user={user} />;
}
/** Dựng menu, thanh đầu trang và vùng route con. Đồng bộ tiêu đề và trạng thái menu với đường dẫn hiện tại. */
function OwnerWorkspace({ user }) {
  const { logout } = useAuth(); const navigate = useNavigate(); const location = useLocation(); const screens = Grid.useBreakpoint();
  const [drawer, setDrawer] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const menuButton = useRef(null);
  const desktop = screens.lg; const title = pageTitles[location.pathname] || detailTitle(location.pathname);
  const allItems = groups.flatMap((group) => group.items);
  const selected = location.pathname.startsWith('/owner/deviations')
    ? 'plan-deviations'
    : location.pathname.startsWith('/owner/contracts/')
    ? 'purchases'
    : allItems.find(([path]) => location.pathname === `/owner/${path}`)?.[0] ||
      allItems.find(([path]) => location.pathname.startsWith(`/owner/${path}/`))?.[0];
  // Đổi trang thì đóng menu di động và cập nhật tên tab để người dùng biết đang ở màn hình nào.
  useEffect(() => { setDrawer(false); document.title = `${title} | AraStore`; }, [location.pathname, title]);
  useEffect(() => {
    if (desktop) setDrawer(false);
  }, [desktop]);
  /** Đóng menu trên di động và trả tiêu điểm về nút mở menu. */
  const closeDrawer = useCallback(() => {
    if (!drawer) return;
    setDrawer(false);
    menuButton.current?.focus();
  }, [drawer]);
  useEffect(() => {
    if (!drawer || desktop) return;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeDrawer();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [drawer, desktop, closeDrawer]);
  /** Kết thúc phiên đang dùng và đưa người dùng về trang đăng nhập. */
  const signOut = async () => {
    setBusy(true); setError('');
    try { await logout(); navigate('/login', { replace: true }); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const account = { items: [{ key: 'profile', label: 'Tài khoản & bảo mật', icon: <UserIcon size={16} />, onClick: () => navigate('/owner/account') },
    { type: 'divider' }, { key: 'logout', danger: true, disabled: busy, label: busy ? 'Đang đăng xuất…' : 'Đăng xuất', icon: <LogOut size={16} />, onClick: signOut }] };
  return (
    <div className={`owner-shell${desktop && collapsed ? ' owner-nav-collapsed' : ''}`}>
      {drawer && !desktop && (
        <div
          className="owner-sidebar-backdrop"
          onClick={closeDrawer}
          aria-hidden="true"
        />
      )}

      <OwnerSidebar
        groups={groups}
        selected={selected}
        collapsed={desktop && collapsed}
        onToggleCollapse={() => setCollapsed(value => !value)}
        mobileOpen={drawer && !desktop}
        onCloseMobile={closeDrawer}
      />

      <div className="owner-workspace">
        <header className="owner-header">
          <div className="owner-header-context">
            {!desktop && <Tooltip rootClassName="owner-tooltip" title="Mở điều hướng">
              <Button
                ref={menuButton}
                type="text"
                className="owner-icon-button"
                aria-label="Mở điều hướng"
                aria-controls="owner-sidebar"
                aria-expanded={drawer}
                onClick={() => setDrawer(true)}
                icon={<MenuIcon size={20} />}
              />
            </Tooltip>}
            <Tooltip rootClassName="owner-tooltip" title="Quay lại trang trước">
              <Button
                type="text"
                className="owner-icon-button"
                aria-label="Quay lại trang trước"
                onClick={() => navigate(-1)}
                icon={<ChevronLeft size={18} />}
              />
            </Tooltip>
            <div className="owner-header-titles">
              <span className="owner-header-brand">AraStore WMS</span>
              <span className="owner-header-sep">/</span>
              <span className="owner-header-page-title" title={title}>{title}</span>
            </div>
          </div>
          <div className="owner-header-actions">
            <OwnerHeaderTools groups={groups} />
            <Dropdown menu={account} trigger={['click']} overlayClassName="owner-profile-dropdown" rootClassName="owner-profile-dropdown-root">
              <Button type="text" className="owner-profile-button" aria-label="Mở menu tài khoản">
                <Avatar size={28} className="owner-avatar">{user.fullName?.trim()?.[0] || 'O'}</Avatar>
                <span className="owner-profile-info">
                  <strong>{user.fullName}</strong>
                  <small>Chủ cửa hàng</small>
                </span>
              </Button>
            </Dropdown>
          </div>
        </header>
        <div className="owner-main">
          {error && <Alert type="error" showIcon title={error} role="alert" />}
          <Suspense fallback={<ResourceState resource={{ loading: true }} />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
      <AiAssistantWidget />
    </div>
  );
}
