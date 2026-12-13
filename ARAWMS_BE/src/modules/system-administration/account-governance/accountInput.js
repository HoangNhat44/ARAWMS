/*
 * Người thực hiện: Nguyễn Ngọc Huy-HE171157
 * Ngày thực hiện: 22-10-2026
 * Chức năng: UC-01, UC-04 - Kiểm tra tên, email và số điện thoại Việt Nam.
 */

export const validEmail = (value) => typeof value === 'string' && value.length <= 254
  && /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i.test(value)
  && !value.startsWith('.') && !value.includes('..') && !value.includes('.@');

export const validIdentifier = (value) => typeof value === 'string'
  && (value.includes('@') ? validEmail(value.trim()) : /^[A-Z0-9_-]{1,50}$/i.test(value.trim()));

export const normalizeFullName = (value) => typeof value === 'string'
  ? value.normalize('NFC').trim().replace(/ +/g, ' ') : '';
export const validFullName = (value) => value.length >= 2 && value.length <= 100
  && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(value)
  && (value.match(/\p{L}/gu) || []).length >= 2;

import { VN_MOBILE_PHONE_REGEX, normalizeVnPhone } from '../../../common/utils/phoneValidation.js';

// UC-04: Chỉ nhận số di động Việt Nam hợp lệ (10 chữ số, đúng đầu số nhà mạng).
export const normalizePhone = (value) => {
  if (typeof value !== 'string') return null;
  const clean = normalizeVnPhone(value);
  return VN_MOBILE_PHONE_REGEX.test(clean) ? clean : null;
};
