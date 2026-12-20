/*
 * File: globalToast.js
 * Description: Event-bus helpers for triggering unified floating notifications
 *              from anywhere in ARAWMS_FE (React components, Axios interceptors, utilities).
 */

import { isLoggingOut } from './authStorage';

export const GLOBAL_TOAST_EVENT = 'arawms:global-toast';

export const SCAN_TOAST_KEY = 'scan-feedback';

// Các màn hình có quét QR / barcode: thông báo mới sẽ thay thế ngay thông báo cũ thay vì xếp chồng.
export const SCAN_ROUTE_PREFIXES = [
  '/warehouse/putaway',
  '/warehouse/staff/outbound',
  '/warehouse/raw-materials/outbound',
  '/warehouse/shipping',
  '/warehouse/barcode-tracking',
  '/warehouse/staff/barcode-tracking',
  '/warehouse/defects',
  '/packing',
  '/orders/qr',
  '/garment/return-inspection',
  '/garment/stocktake-execution',
  '/garment/remnant-recovery',
];

export const isScanPathname = (pathname = '') => {
  const path = String(pathname || '');
  return SCAN_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
};

/**
 * Làm sạch thông điệp thông báo trước khi hiển thị cho người dùng:
 * - Loại bỏ tiền tố kỹ thuật như [BR: GBR-xx], Error:, TypeError:...
 * - Chuyển lỗi runtime/network thô sang tiếng Việt dễ hiểu.
 */
export const sanitizeToastMessage = (rawMsg) => {
  if (!rawMsg) return 'Đã xảy ra sự cố, vui lòng thử lại.';
  let str = typeof rawMsg === 'string' ? rawMsg : (rawMsg.message || String(rawMsg));

  str = str.replace(/\[\s*(BR\s*:\s*)?[A-Z0-9_-]+\s*\]/gi, '').trim();
  str = str.replace(/^(Error|TypeError|ReferenceError|AxiosError|SyntaxError):\s*/i, '').trim();

  if (/(\bat\s+[\w$./\\-]+\b|\bCannot read propert|\bis not a function|\bundefined is not|\bNetwork Error\b)/i.test(str)) {
    return 'Đã xảy ra sự cố kết nối hoặc xử lý. Vui lòng thử lại sau.';
  }

  if (/is not a valid enum value for path/i.test(str) || /validation failed/i.test(str)) {
    return 'Dữ liệu hoặc trạng thái thao tác không hợp lệ với quy trình hiện tại. Vui lòng kiểm tra lại.';
  }

  if (/Thiếu trường \w+/i.test(str)) {
    str = str.replace(/Thiếu trường customerId/i, 'Vui lòng nhập đầy đủ thông tin người nhận ở mục "Thông tin người nhận hàng"');
    str = str.replace(/Thiếu trường \w+Id/i, 'Thiếu thông tin bắt buộc');
  }

  str = str.replace(/[`]/g, '');
  str = str.replace(/\((ready_to_pick|picking|picked|storing|delivering|delivered|cancel|return|returned|TMĐT)\)/gi, '').trim();
  str = str.replace(/\s+/g, ' ').trim();

  return str || 'Thông báo hệ thống';
};

export const inferToastVariant = (message, fallback = 'info') => {
  const text = String(message || '').toLowerCase();
  if (/(thành công|đã lưu|đã tạo|đã cập nhật|đã xóa|đã duyệt|đã xác nhận|đã xuất|đã hoàn tất|hoàn thành)/.test(text)) {
    return 'success';
  }
  if (/(vui lòng|chưa có|cảnh báo|không đủ|bắt buộc|nhập |chọn |ghi rõ)/.test(text)) {
    return 'warning';
  }
  if (/(lỗi|thất bại|không thể|từ chối|hết hạn|hỏng|sai lệch|không hợp lệ|error|failed)/.test(text)) {
    return 'danger';
  }
  return fallback;
};

export const emitGlobalToast = ({ message, title, variant = 'info', delay, replaceKey } = {}) => {
  if (typeof window === 'undefined') return;
  if (isLoggingOut() && (variant === 'danger' || variant === 'warning')) return;
  const cleanMessage = sanitizeToastMessage(message);
  if (!cleanMessage) return;

  window.dispatchEvent(
    new CustomEvent(GLOBAL_TOAST_EVENT, {
      detail: {
        message: cleanMessage,
        title,
        variant,
        delay,
        replaceKey,
      },
    })
  );
};

export const toastSuccess = (message, title, delay) =>
  emitGlobalToast({ message, title, variant: 'success', delay });

export const toastError = (message, title, delay) =>
  emitGlobalToast({ message, title, variant: 'danger', delay });

export const toastWarning = (message, title, delay) =>
  emitGlobalToast({ message, title, variant: 'warning', delay });

export const toastInfo = (message, title, delay) =>
  emitGlobalToast({ message, title, variant: 'info', delay });

export const notifyFeedback = (fb) => {
  if (!fb) return;
  const baseText = typeof fb === 'string' ? fb : fb.text || fb.message;
  const extra = Array.isArray(fb?.errorList) && fb.errorList.length > 0
    ? ` (${fb.errorList.slice(0, 2).join('; ')}${fb.errorList.length > 2 ? ` và ${fb.errorList.length - 2} lỗi khác` : ''})`
    : '';
  const text = `${baseText || ''}${extra}`.trim();
  if (!text) return;
  const type = String(fb.type || '').toLowerCase();
  if (type === 'success') toastSuccess(text);
  else if (type === 'warning') toastWarning(text);
  else if (type === 'info') toastInfo(text);
  else toastError(text);
};

export const extractErrorMessage = (err, fallback = 'Đã xảy ra lỗi, vui lòng thử lại.') => {
  if (!err) return fallback;
  return (
    err?.response?.data?.message ||
    err?.data?.message ||
    err?.message ||
    (typeof err === 'string' ? err : fallback)
  );
};
