/**
 * Validation rules cho CRM Profile (UC-70, UC-71)
 */

import { getVnPhoneError, normalizeVnPhone } from '../../../common/utils/phoneValidation.js';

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
    const phoneErr = getVnPhoneError(phone, {
      required: false,
      label: 'Số điện thoại khách hàng',
    });
    if (phoneErr) {
      return res.status(400).json({
        success: false,
        message: phoneErr,
      });
    }
    req.body.phone = normalizeVnPhone(phone);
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
