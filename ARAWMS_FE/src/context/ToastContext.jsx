/**
 * ============================================================================
 * @title        : Global Floating Toast Notification Context & Provider
 * @description  : Hệ thống thông báo nổi đồng bộ toàn hệ thống ARAWMS.
 *                 - Render qua React Portal trực tiếp vào document.body (z-index tối đa),
 *                   luôn hiển thị nổi bật trên màn hình hiện tại mà không cần scroll hay bị che khuất.
 *                 - Hỗ trợ gọi từ React hook (useToast) và ngoài React (emitGlobalToast / Axios).
 *                 - Tự động đồng bộ window.alert() và các banner thông báo nội tuyến mới xuất hiện.
 *                 - Tự động chống trùng lặp thông báo trong cửa sổ 2.5 giây.
 * ============================================================================
 */

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  GLOBAL_TOAST_EVENT,
  SCAN_TOAST_KEY,
  isScanPathname,
  sanitizeToastMessage,
  inferToastVariant,
} from '../utils/globalToast';
import '../styles/globalToast.css';

const ToastContext = createContext(null);

const MAX_VISIBLE_TOASTS = 5;
const DEDUPE_WINDOW_MS = 2500;

const VARIANT_META = {
  success: { icon: 'bi-check-lg', title: 'Thành công', defaultDelay: 3800 },
  danger: { icon: 'bi-exclamation-octagon-fill', title: 'Thông báo lỗi', defaultDelay: 5200 },
  warning: { icon: 'bi-exclamation-triangle-fill', title: 'Cảnh báo', defaultDelay: 4600 },
  info: { icon: 'bi-info-lg', title: 'Thông báo', defaultDelay: 3800 },
};

const INLINE_BANNER_SELECTOR = [
  '.wms-feedback-banner',
  '.stocktake-error',
  '.alert-danger',
  '.alert-success',
  '.alert-warning',
  '[role="alert"]',
].join(', ');

const resolveBannerVariant = (el, text) => {
  const cls = String(el?.className || '').toLowerCase();
  if (cls.includes('danger') || cls.includes('error')) return 'danger';
  if (cls.includes('success') || cls.includes('notice')) return 'success';
  if (cls.includes('warning')) return 'warning';
  return inferToastVariant(text, 'info');
};

const extractBannerText = (el) => {
  if (!el || el.dataset?.noToast === 'true') return '';
  if (el.closest?.('.ara-global-toast-root')) return '';
  // Bỏ qua các khối có chứa bảng/form hoặc nội dung hướng dẫn dài nhiều dòng
  if (el.querySelector?.('table, form, input, textarea, select')) return '';
  const text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 4 || text.length > 260) return '';
  return text;
};

export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);
  const toastsRef = useRef([]);
  const timersRef = useRef(new Map());
  const recentKeysRef = useRef(new Map());

  const commitToasts = useCallback((next) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const removeToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    commitToasts(toastsRef.current.filter((t) => t.id !== id));
  }, [commitToasts]);

  const showToast = useCallback(({ message, title, variant = 'info', delay, replaceKey } = {}) => {
    const normalizedVariant = VARIANT_META[variant] ? variant : 'info';
    const meta = VARIANT_META[normalizedVariant];
    const cleanMessage = sanitizeToastMessage(message);
    if (!cleanMessage) return null;

    const cleanTitle = title
      ? String(title).replace(/\[\s*(BR\s*:\s*)?[A-Z0-9_-]+\s*\]/gi, '').trim()
      : undefined;

    // Trên tất cả màn hình quét QR / barcode, luôn thay thế thông báo cũ bằng thông báo mới nhất.
    const onScanPage = typeof window !== 'undefined' && isScanPathname(window.location.pathname);
    const effectiveReplaceKey = replaceKey || (onScanPage ? SCAN_TOAST_KEY : undefined);

    const now = Date.now();
    const dedupeKey = `${normalizedVariant}::${cleanMessage.toLowerCase()}`;
    const lastShownAt = recentKeysRef.current.get(dedupeKey) || 0;

    if (effectiveReplaceKey) {
      const sameVisible = toastsRef.current.some(
        (t) => (onScanPage || t.replaceKey === effectiveReplaceKey) &&
          t.variant === normalizedVariant &&
          t.message === cleanMessage
      );
      if (sameVisible) return null;
      // Chống dội trùng tức thì từ MutationObserver / interceptor trong 600ms
      if (now - lastShownAt < 600) return null;
    } else if (now - lastShownAt < DEDUPE_WINDOW_MS) {
      return null;
    }
    recentKeysRef.current.set(dedupeKey, now);

    // Dọn dẹp bộ nhớ dedupe cũ
    if (recentKeysRef.current.size > 60) {
      for (const [key, ts] of recentKeysRef.current.entries()) {
        if (now - ts > DEDUPE_WINDOW_MS * 2) {
          recentKeysRef.current.delete(key);
        }
      }
    }

    const duration = typeof delay === 'number' && delay > 0 ? delay : meta.defaultDelay;
    const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const newToast = {
      id,
      message: cleanMessage,
      title: cleanTitle,
      variant: normalizedVariant,
      delay: duration,
      replaceKey: effectiveReplaceKey,
    };

    let next;
    if (effectiveReplaceKey) {
      // Hủy timer và gỡ toàn bộ thông báo cũ thuộc cùng nhóm (hoặc toàn bộ trên trang quét)
      const kept = [];
      for (const existing of toastsRef.current) {
        const shouldReplace = onScanPage || existing.replaceKey === effectiveReplaceKey;
        if (shouldReplace) {
          const oldTimer = timersRef.current.get(existing.id);
          if (oldTimer) {
            clearTimeout(oldTimer);
            timersRef.current.delete(existing.id);
          }
        } else {
          kept.push(existing);
        }
      }
      next = [...kept, newToast];
    } else {
      next = [...toastsRef.current, newToast];
      if (next.length > MAX_VISIBLE_TOASTS) {
        const dropped = next.shift();
        if (dropped) {
          const oldTimer = timersRef.current.get(dropped.id);
          if (oldTimer) {
            clearTimeout(oldTimer);
            timersRef.current.delete(dropped.id);
          }
        }
      }
    }
    commitToasts(next);

    const timer = setTimeout(() => {
      timersRef.current.delete(id);
      commitToasts(toastsRef.current.filter((t) => t.id !== id));
    }, duration);
    timersRef.current.set(id, timer);

    return id;
  }, [commitToasts]);

  const showSuccess = useCallback((message, title, delay) => {
    return showToast({ message, title, variant: 'success', delay });
  }, [showToast]);

  const showError = useCallback((message, title, delay) => {
    return showToast({ message, title, variant: 'danger', delay });
  }, [showToast]);

  const showWarning = useCallback((message, title, delay) => {
    return showToast({ message, title, variant: 'warning', delay });
  }, [showToast]);

  const showInfo = useCallback((message, title, delay) => {
    return showToast({ message, title, variant: 'info', delay });
  }, [showToast]);

  // 1. Lắng nghe sự kiện global toast từ Axios interceptors và các module ngoài React
  useEffect(() => {
    const handleGlobalEvent = (event) => {
      const detail = event?.detail;
      if (!detail || !detail.message) return;
      showToast(detail);
    };
    window.addEventListener(GLOBAL_TOAST_EVENT, handleGlobalEvent);
    return () => window.removeEventListener(GLOBAL_TOAST_EVENT, handleGlobalEvent);
  }, [showToast]);

  // 2. Đồng bộ mọi lời gọi window.alert() sang thông báo nổi của hệ thống
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const originalAlert = window.alert;
    window.alert = (msg) => {
      const text = typeof msg === 'string' ? msg : String(msg ?? '');
      if (!text.trim()) return;
      const variant = inferToastVariant(text, 'warning');
      showToast({ message: text, variant });
    };
    return () => {
      window.alert = originalAlert;
    };
  }, [showToast]);

  // 3. Tự động phản chiếu các inline feedback banner mới xuất hiện lên floating toast
  //    để người dùng luôn nhìn thấy ngay tại màn hình hiện tại mà không cần scroll lên đầu trang
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;

    const mirrorBannerElement = (el) => {
      if (!el || el.nodeType !== 1) return;
      const text = extractBannerText(el);
      if (!text) return;
      const variant = resolveBannerVariant(el, text);
      showToast({ message: text, variant });
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.closest?.('.ara-global-toast-root')) continue;
            if (node.matches?.(INLINE_BANNER_SELECTOR)) {
              mirrorBannerElement(node);
            } else if (node.querySelectorAll) {
              const nested = node.querySelectorAll(INLINE_BANNER_SELECTOR);
              nested.forEach(mirrorBannerElement);
            }
          }
        } else if (mutation.type === 'characterData') {
          const parentBanner = mutation.target?.parentElement?.closest?.(INLINE_BANNER_SELECTOR);
          if (parentBanner) {
            mirrorBannerElement(parentBanner);
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => observer.disconnect();
  }, [showToast]);

  // Dọn dẹp toàn bộ timer khi unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  const toastPortal = typeof document !== 'undefined'
    ? createPortal(
      <div
        className="ara-global-toast-root"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((t) => {
          const meta = VARIANT_META[t.variant] || VARIANT_META.info;
          return (
            <div
              key={t.id}
              className={`ara-global-toast-card ara-global-toast-card--${t.variant}`}
              role="status"
            >
              <div className="ara-global-toast-icon" aria-hidden="true">
                <i className={`bi ${meta.icon}`} />
              </div>

              <div className="ara-global-toast-content">
                <div className="ara-global-toast-header">
                  <span className="ara-global-toast-title">{t.title || meta.title}</span>
                </div>
                <div className="ara-global-toast-message">{t.message}</div>
              </div>

              <button
                type="button"
                className="ara-global-toast-close"
                onClick={() => removeToast(t.id)}
                aria-label="Đóng thông báo"
                title="Đóng"
              >
                <i className="bi bi-x-lg" />
              </button>

              <span
                className="ara-global-toast-progress"
                style={{ animationDuration: `${t.delay}ms` }}
              />
            </div>
          );
        })}
      </div>,
      document.body
    )
    : null;

  return (
    <ToastContext.Provider value={{ showToast, showSuccess, showError, showWarning, showInfo, removeToast }}>
      {children}
      {toastPortal}
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
};

export default ToastContext;
