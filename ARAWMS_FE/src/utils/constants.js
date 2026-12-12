/*
 * File: constants.js
 * Author: Duy Anh & Nguyễn Ngọc Huy
 * Description: Defines frontend API base path, browser storage keys, and shared constants.
 */
const rawApiBaseUrl = String(import.meta.env?.VITE_API_BASE_URL || '/api').trim().replace(/\/+$/, '');
export const API_BASE_URL = rawApiBaseUrl || '/api';

export const STORAGE_KEYS = {
  TOKEN: 'arawms_auth_token',
  USER: 'arawms_user_info',
};

// Fixed number of rows for Owner tables and server-paged lists.
export const OWNER_PAGE_SIZE = 15;
