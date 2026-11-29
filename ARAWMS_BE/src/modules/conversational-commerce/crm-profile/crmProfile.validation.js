/**
 * Validation rules cho CRM Profile (UC-70, UC-71)
 */

const VN_PHONE_REGEX = /^0\d{9}$/;

// Kiểm tra email tuyến tính O(n), tránh regex backtracking (SonarQube S8786)
const isValidEmail = (value) => {
  if (!value || /\s/.test(value)) return false;
  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) return false;
  const domain = value.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  return dotIndex > 0 && dotIndex < domain.length - 1 && !domain.endsWith('.');
};

export const validateCreateCustomer = (req, res, next) => {
  const { fullName, phone, email } = req.body;
  if (!fullName || !fullName.trim()) {
    return res.status(400).json({
      success: false,
      message: 'Họ tên khách hàng là bắt buộc',
    });
  }

  if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
    const normalizedPhone = String(phone).trim();
    if (!VN_PHONE_REGEX.test(normalizedPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Số điện thoại không đúng định dạng (10 chữ số bắt đầu bằng 0)',
      });
    }
  }

  if (email !== undefined && email !== null && String(email).trim() !== '') {
    const normalizedEmail = String(email).trim();
    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Email không đúng định dạng',
      });
    }
  }

  next();
};

export default {
  validateCreateCustomer,
};
