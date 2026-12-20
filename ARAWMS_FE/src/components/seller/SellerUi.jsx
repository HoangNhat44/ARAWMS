/**
 * ============================================================================
 * @title        : Seller UI Primitives (UIDesign.md Compliance)
 * @author       : AraStore UI/UX Team
 * @description  : Các thành phần giao diện nhỏ dùng chung cho phân hệ Seller,
 *                 tuân thủ chặt chẽ AraStore UI/UX Design System (UIDesign.md).
 *                 Màu sắc, border, typography và badge trạng thái tuân thủ Section 4 & 6.
 * @module       : Conversational Commerce / Seller UI
 * @layer        : Front-end
 * ============================================================================
 */

import React from 'react';

/**
 * Định dạng số tiền VND chuẩn doanh nghiệp.
 * @param {number|string} n - Giá trị tiền.
 * @returns {string} Chuỗi tiền tệ dạng "1.000.000 đ".
 */
export const formatVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} đ`;

/**
 * Nhãn hiển thị thuần tiếng Việt cho toàn bộ trạng thái đơn hàng (không dùng mã tiếng Anh hay mở ngoặc).
 * @constant {Object<string,string>}
 */
export const ORDER_STATUS_LABELS = {
  DRAFT: 'Bản nháp',
  PENDING: 'Chờ xác nhận',
  CONFIRMED_RESERVED: 'Đã xác nhận, đã giữ hàng',
  PICKING: 'Đang soạn hàng',
  PACKED: 'Đã đóng hàng, chờ bàn giao',
  HANDED_OVER_CARRIER: 'Đã bàn giao vận chuyển',
  CARRIER_PICKED_UP: 'Đã lấy hàng',
  DELIVERED: 'Đã giao thành công',
  COMPLETED: 'Hoàn thành tại quầy',
  EXCHANGE_REQUESTED: 'Đang đổi hàng',
  RETURN_REQUESTED: 'Khách yêu cầu trả hàng',
  CANCELLED: 'Đã hủy',
  RETURNED: 'Đã hoàn về kho',
  RETURN_COMPLETED: 'Đã hoàn – Đạt kiểm định',
  PARTIALLY_RETURNED: 'Đã hoàn – Đạt một phần',
  RETURN_FAILED: 'Đã hoàn – Không đạt',
};

/**
 * Lấy nhãn thuần tiếng Việt cho trạng thái đơn hàng.
 * @param {string} status - Mã trạng thái đơn hàng từ hệ thống.
 * @returns {string}
 */
export const getOrderStatusVi = (status) => ORDER_STATUS_LABELS[status] || 'Đang xử lý';

/**
 * Bảng ánh xạ thuần tiếng Việt cho mã trạng thái Giao Hàng Nhanh (khớp ghn.service.js ở Backend).
 * @constant {Object<string,string>}
 */
export const GHN_STATUS_LABELS = {
  ready_to_pick: 'Chờ lấy hàng',
  picking: 'Đang lấy hàng',
  money_collect_picking: 'Đang lấy hàng',
  picked: 'Đã lấy hàng',
  storing: 'Đang giao hàng',
  transporting: 'Đang giao hàng',
  sorting: 'Đang giao hàng',
  delivering: 'Đang giao hàng',
  money_collect_delivering: 'Đang giao hàng',
  delivery_fail: 'Giao hàng thất bại',
  exception: 'Đơn hàng gặp sự cố',
  delivered: 'Đã giao thành công',
  waiting_to_return: 'Đang hoàn hàng',
  return: 'Đang hoàn hàng',
  return_transporting: 'Đang hoàn hàng',
  return_sorting: 'Đang hoàn hàng',
  returning: 'Đang hoàn hàng',
  return_fail: 'Hoàn hàng thất bại',
  damage: 'Hàng bị hư hỏng',
  lost: 'Hàng bị thất lạc',
  returned: 'Đã hoàn về kho',
  cancel: 'Đã hủy',
};

/**
 * Chuyển mã trạng thái Giao Hàng Nhanh sang tiếng Việt thuần túy (tránh hiển thị mã tiếng Anh như ready_to_pick).
 * @param {string} rawStatus - Mã trạng thái từ GHN.
 * @param {string} [fallbackName] - Tên tiếng Việt đã lưu sẵn nếu có.
 * @returns {string}
 */
export const getGhnStatusVi = (rawStatus, fallbackName = '') => {
  const key = String(rawStatus || '').toLowerCase().trim();
  if (key && GHN_STATUS_LABELS[key]) return GHN_STATUS_LABELS[key];
  if (fallbackName && !/^[a-z0-9_]+$/i.test(String(fallbackName).trim())) {
    return String(fallbackName).trim();
  }
  return 'Chờ lấy hàng';
};

/**
 * Ánh xạ trạng thái đơn hàng sang variant màu của Bootstrap (hỗ trợ fallback).
 * @constant {Object<string,string>}
 */
export const ORDER_STATUS_VARIANT = {
  PENDING: 'warning',
  CONFIRMED_RESERVED: 'secondary',
  PICKING: 'secondary',
  PACKED: 'secondary',
  HANDED_OVER_CARRIER: 'secondary',
  CARRIER_PICKED_UP: 'secondary',
  DELIVERED: 'success',
  COMPLETED: 'success',
  RETURN_REQUESTED: 'warning',
  PARTIALLY_RETURNED: 'warning',
  RETURN_FAILED: 'danger',
  CANCELLED: 'danger',
  RETURNED: 'dark',
  RETURN_COMPLETED: 'success',
};

/**
 * Ánh xạ trạng thái đơn hàng sang class Soft Tint Badge của AraStore Design System (UIDesign.md Section 6).
 * @constant {Object<string,string>}
 */
export const ORDER_STATUS_CLASS = {
  PENDING: 'ara-badge-pending',
  CONFIRMED_RESERVED: 'ara-badge-confirmed',
  PICKING: 'ara-badge-picking',
  PACKED: 'ara-badge-packed',
  HANDED_OVER_CARRIER: 'ara-badge-handed',
  CARRIER_PICKED_UP: 'ara-badge-carrier-picked',
  DELIVERED: 'ara-badge-delivered',
  COMPLETED: 'ara-badge-completed',
  RETURN_REQUESTED: 'ara-badge-return',
  PARTIALLY_RETURNED: 'ara-badge-return',
  RETURN_FAILED: 'ara-badge-cancelled',
  EXCHANGE_REQUESTED: 'ara-badge-handed',
  CANCELLED: 'ara-badge-cancelled',
  RETURNED: 'ara-badge-returned',
  RETURN_COMPLETED: 'ara-badge-delivered',
};

/**
 * Icon Bootstrap Icons.
 * @param {Object} props
 * @param {string} props.name - Tên icon (không kèm tiền tố "bi-"), ví dụ "bag".
 * @param {string} [props.className] - Class bổ sung.
 */
export const Icon = ({ name, className = '', ...rest }) => (
  <i className={`bi bi-${name} ${className}`} aria-hidden="true" {...rest} />
);

/**
 * Avatar tròn hiển thị chữ cái đầu tên khách hàng chuẩn Haute Logistics Editorial (khớp ảnh mẫu Pancake NQ, TM...).
 * @param {Object} props
 * @param {string} [props.name] - Tên khách hàng.
 * @param {number} [props.size=36] - Kích thước (px).
 */
export const Avatar = ({ name, size = 36, className = '' }) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  let initials = 'K';
  if (parts.length >= 2) {
    initials = (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  } else if (parts.length === 1) {
    initials = parts[0].slice(0, 2).toUpperCase();
  }

  return (
    <div
      className={`rounded-circle fw-bold d-flex align-items-center justify-content-center flex-shrink-0 ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.38)),
        backgroundColor: 'var(--wms-primary-subtle, #EFE6DA)',
        color: 'var(--wms-text-primary, #141210)',
        border: '1px solid var(--wms-border, #C8B9A6)',
        userSelect: 'none',
        letterSpacing: '0.02em',
      }}
    >
      {initials}
    </div>
  );
};

/**
 * Ảnh thu nhỏ sản phẩm, fallback icon hộp khi không có ảnh.
 * Hỗ trợ bấm vào ảnh để mở xem ảnh lớn (khi truyền `onClick`).
 * @param {Object} props
 * @param {string} [props.src] - URL ảnh.
 * @param {string} [props.alt] - Mô tả ảnh.
 * @param {number} [props.size=36] - Kích thước (px).
 * @param {Function} [props.onClick] - Callback khi bấm vào ảnh sản phẩm.
 * @param {string} [props.title] - Tooltip gợi ý khi hover ảnh.
 */
export const SkuThumb = ({ src, alt, size = 36, onClick, title }) => {
  if (!src) {
    return (
      <div
        className="rounded flex-shrink-0 d-flex align-items-center justify-content-center"
        style={{
          width: size,
          height: size,
          backgroundColor: 'var(--wms-bg-subtle, #F3EDE4)',
          border: '1px solid var(--wms-border, #C8B9A6)',
          borderRadius: '6px',
          color: 'var(--wms-accent, #8A6A46)',
        }}
      >
        <Icon name="box-seam" />
      </div>
    );
  }

  const imgEl = (
    <img
      src={src}
      alt={alt || 'SKU'}
      className="rounded flex-shrink-0 object-fit-cover d-block"
      style={{ width: size, height: size, border: '1px solid var(--wms-border, #C8B9A6)', borderRadius: '6px' }}
    />
  );

  if (typeof onClick === 'function') {
    return (
      <button
        type="button"
        className="p-0 border-0 bg-transparent flex-shrink-0 rounded position-relative"
        style={{ width: size, height: size, cursor: 'zoom-in', lineHeight: 0 }}
        title={title || 'Bấm để xem ảnh sản phẩm'}
        aria-label={`Xem ảnh ${alt || 'sản phẩm'}`}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
      >
        {imgEl}
      </button>
    );
  }

  return imgEl;
};

/**
 * Badge tồn kho khả dụng tuân thủ AraWMS Haute Logistics:
 * - Còn hàng: Text #006C4A, Bg #ECFDF5, Border #A7F3D0
 * - Hết hàng: Text #514536, Bg #F0EDED, Border #D5C4B0
 * @param {Object} props
 * @param {number} props.qty - Số lượng khả dụng.
 */
export const StockBadge = ({ qty }) =>
  qty > 0 ? (
    <span
      className="d-inline-flex align-items-center gap-1 px-2 py-0.5 rounded-pill small fw-semibold"
      style={{
        backgroundColor: '#ECFDF5',
        color: '#006C4A',
        border: '1px solid #A7F3D0',
        fontSize: '11px',
      }}
    >
      <Icon name="check-circle" /> Còn {qty}
    </span>
  ) : (
    <span
      className="d-inline-flex align-items-center gap-1 px-2 py-0.5 rounded-pill small fw-semibold"
      style={{
        backgroundColor: '#F0EDED',
        color: '#514536',
        border: '1px solid #D5C4B0',
        fontSize: '11px',
      }}
    >
      <Icon name="x-circle" /> Hết hàng
    </span>
  );

/**
 * Trạng thái rỗng (empty state) chuẩn AraWMS Haute Logistics.
 * @param {Object} props
 * @param {string} props.icon - Tên Bootstrap Icon.
 * @param {React.ReactNode} props.title - Tiêu đề.
 * @param {React.ReactNode} [props.children] - Mô tả phụ.
 */
export const EmptyState = ({ icon, title, children, className = '' }) => (
  <div className={`text-center py-5 px-3 ${className}`}>
    <div
      className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3"
      style={{
        width: 52,
        height: 52,
        backgroundColor: 'var(--wms-primary-subtle, #EFE6DA)',
        border: '1px solid var(--wms-accent-light, #D4B48C)',
        color: 'var(--wms-accent, #8A6A46)',
      }}
    >
      <Icon name={icon} className="fs-4" />
    </div>
    <div className="fw-semibold fs-6 mb-1" style={{ color: 'var(--wms-text-primary, #141210)' }}>{title}</div>
    {children && <div className="small" style={{ color: 'var(--wms-text-secondary, #574F46)' }}>{children}</div>}
  </div>
);
