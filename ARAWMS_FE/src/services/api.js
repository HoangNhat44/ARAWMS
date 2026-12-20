/*
 * File: api.js
 * Author: Duy Anh & Nguyễn Ngọc Huy
 * Description: Shared Axios client for ARAWMS with token attachment and unified error handling.
 */
import axios from 'axios';
import { API_BASE_URL, STORAGE_KEYS } from '../utils/constants';
import { AUTH_EXPIRED_EVENT, clearAuth, getToken, isLoggingOut } from '../utils/authStorage';
import { toastError, toastWarning } from '../utils/globalToast';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request Interceptor: Tự động đính kèm Bearer Token vào Header nếu có
api.interceptors.request.use(
  (config) => {
    const token = getToken() || localStorage.getItem(STORAGE_KEYS.TOKEN);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Chuẩn hóa payload phản hồi và xử lý phiên hết hạn (401)
api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const isCanceled = error?.code === 'ERR_CANCELED' || error?.name === 'AbortError';
    const isSilent = Boolean(error?.config?.silentError);

    let sessionExpired = false;
    if (
      error.response?.status === 401 &&
      error.config?.headers?.Authorization &&
      error.config.headers.Authorization === `Bearer ${getToken()}`
    ) {
      sessionExpired = true;
      clearAuth();
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }

    const message = error.response?.data?.message || 'Có lỗi kết nối đến máy chủ';
    const apiError = new Error(message);
    apiError.status = error.response?.status;
    apiError.code =
      error.response?.data?.error?.code ||
      error.response?.data?.details?.code ||
      error.response?.data?.errors?.code;
    apiError.details = error.response?.data?.details || error.response?.data?.error || null;
    apiError.response = error.response; // Giữ full response cho màn hình kho & kiểm kê

    const isLogoutRequest = String(error?.config?.url || '').includes('/auth/logout');
    const suppressLogoutAuthError =
      isLoggingOut() ||
      isLogoutRequest ||
      (error.response?.status === 401 && (!getToken() || window.location.pathname === '/login'));

    if (!isCanceled && !isSilent && !suppressLogoutAuthError) {
      if (sessionExpired) {
        toastWarning('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      } else {
        toastError(message);
      }
    }

    return Promise.reject(apiError);
  }
);

export default api;
