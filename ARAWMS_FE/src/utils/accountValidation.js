/*
 * Người thực hiện: Nguyễn Ngọc Huy-HE171157
 * Ngày thực hiện: 22-10-2026
 * Chức năng: UC-04 - Kiểm tra tên và số di động trước khi gửi tới BE.
 */

export const normalizeFullName = (value) => value.normalize('NFC').trim().replace(/ +/g, ' ');
export const fullNameError = (value) => {
  const name = normalizeFullName(value);
  return value.length <= 100 && name.length >= 2 && name.length <= 100
    && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name) && (name.match(/\p{L}/gu) || []).length >= 2
    ? '' : 'Họ tên cần từ 2 đến 100 ký tự, chỉ gồm chữ, khoảng trắng, dấu chấm, dấu nháy hoặc gạch nối.';
};
const VN_MOBILE_PHONE_REGEX = /^0(3[2-9]|5[2689]|7[06-9]|8[1-9]|9[0-9])\d{7}$/;

export const normalizePhone = (value) => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/[\s.-]+/g, '');
  const normalized = cleaned.startsWith('+84')
    ? `0${cleaned.slice(3)}`
    : cleaned.startsWith('84') && cleaned.length === 11
      ? `0${cleaned.slice(2)}`
      : cleaned;
  return VN_MOBILE_PHONE_REGEX.test(normalized) ? normalized : null;
};
