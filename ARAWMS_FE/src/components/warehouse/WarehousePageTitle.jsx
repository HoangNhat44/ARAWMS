/*
 * File: WarehousePageTitle.jsx
 * Mô tả: Tiêu đề trang chuẩn của khu vực kho, theo đúng thiết kế trang Nhập kho Nguyên Phụ Liệu:
 *        dòng nhãn nhỏ màu vàng (icon + "KHU / CHỨC NĂNG") và tiêu đề trang bên dưới.
 *        Mọi trang kho dùng chung component này để cỡ chữ, kiểu chữ, màu và khoảng cách giống hệt nhau.
 */
import {
  ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, FileBarChart, LayoutDashboard, LayoutGrid,
  Package, PackageX, ScanBarcode, Shirt, Sliders, TrendingUp,
} from 'lucide-react';
import '../../styles/warehousePageTitle.css';

// Icon dùng cho dòng nhãn, đặt tên theo khu / chức năng (giống icon trên menu Quản lý kho)
const ICONS = {
  dashboard: LayoutDashboard,
  material: Package,
  inbound: ArrowDownToLine,
  outbound: ArrowUpFromLine,
  finished: Shirt,
  barcode: ScanBarcode,
  defect: PackageX,
  report: FileBarChart,
  progress: TrendingUp,
  product: Sliders,
  layout: LayoutGrid,
  stocktake: ClipboardCheck,
};

/**
 * Tiêu đề trang kho.
 * @param {string} icon      Khóa icon trong ICONS (ví dụ 'material', 'finished').
 * @param {string} eyebrow   Dòng nhãn nhỏ phía trên, dạng "KHO NGUYÊN PHỤ LIỆU / TIẾP NHẬN TỪ NCC".
 * @param {React.ReactNode} title  Tiêu đề trang.
 * @param {React.ReactNode} [children]  Dòng dữ liệu bổ sung dưới tiêu đề (ví dụ mã sản phẩm), nếu có.
 */
export default function WarehousePageTitle({ icon, eyebrow, title, children }) {
  const Icon = ICONS[icon] || Package;
  return (
    <div className="wms-std-title">
      <div className="wms-std-title-eyebrow"><Icon size={15} /> {eyebrow}</div>
      <h1 className="wms-std-title-h1">{title}</h1>
      {children}
    </div>
  );
}
