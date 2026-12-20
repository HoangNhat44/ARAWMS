/**
 * Chuẩn hóa & kiểm tra hợp lệ Số tài khoản ngân hàng (chuẩn ngân hàng Việt Nam: 6-20 chữ số, không toàn số 0).
 */
export const BANK_ACCOUNT_NO_REGEX = /^\d{6,20}$/;

export const normalizeBankAccountNo = (raw) =>
  String(raw ?? '').replace(/\s+/g, '');

/**
 * Trả về chuỗi thông báo lỗi tiếng Việt nếu không hợp lệ, ngược lại trả về null.
 */
export const getBankAccountNoError = (raw, { required = false, label = 'Số tài khoản ngân hàng' } = {}) => {
  const clean = normalizeBankAccountNo(raw);
  if (!clean) {
    return required ? `Vui lòng nhập ${label}.` : null;
  }
  if (!/^\d+$/.test(clean)) {
    return `${label} chỉ được chứa chữ số (0-9), không chứa chữ cái hay ký tự đặc biệt.`;
  }
  if (!BANK_ACCOUNT_NO_REGEX.test(clean)) {
    return `${label} phải gồm từ 6 đến 20 chữ số (VD: 0123456789).`;
  }
  if (/^0+$/.test(clean)) {
    return `${label} không hợp lệ (không được gồm toàn chữ số 0).`;
  }
  return null;
};
