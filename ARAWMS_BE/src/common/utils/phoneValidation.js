/**
 * Chuẩn hóa & kiểm tra hợp lệ Số điện thoại Việt Nam dùng chung toàn hệ thống.
 * - Di động Việt Nam chuẩn: 10 chữ số, đúng đầu số nhà mạng (03[2-9], 05[2689], 07[06-9], 08[1-9], 09[0-9]).
 * - Tùy chọn allowHotline: cho phép tổng đài 1800/1900 (8-10 số) hoặc máy bàn cố định 02x (10-11 số) cho đối tác/hãng vận chuyển.
 */
export const VN_MOBILE_PHONE_REGEX = /^0(3[2-9]|5[2689]|7[06-9]|8[1-9]|9[0-9])\d{7}$/;
export const VN_HOTLINE_OR_LANDLINE_REGEX = /^(1800\d{4,6}|1900\d{4,6}|02\d{8,9})$/;

export const normalizeVnPhone = (raw) => {
  const cleaned = String(raw ?? '').trim().replace(/[\s.-]+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+84')) return `0${cleaned.slice(3)}`;
  if (cleaned.startsWith('84') && cleaned.length === 11) return `0${cleaned.slice(2)}`;
  return cleaned;
};

/**
 * Trả về thông báo lỗi tiếng Việt nếu không hợp lệ, ngược lại trả về null.
 */
export const getVnPhoneError = (
  raw,
  { required = false, allowHotline = false, label = 'Số điện thoại' } = {}
) => {
  const clean = normalizeVnPhone(raw);
  if (!clean) {
    return required ? `Vui lòng nhập ${label}.` : null;
  }
  if (!/^\d+$/.test(clean)) {
    return `${label} chỉ được chứa chữ số (0-9), không chứa chữ cái hay ký tự đặc biệt.`;
  }
  if (VN_MOBILE_PHONE_REGEX.test(clean)) {
    return null;
  }
  if (allowHotline && VN_HOTLINE_OR_LANDLINE_REGEX.test(clean)) {
    return null;
  }
  return `${label} không đúng định dạng Việt Nam (10 chữ số di động đầu 03, 05, 07, 08, 09 — VD: 0901234567).`;
};
