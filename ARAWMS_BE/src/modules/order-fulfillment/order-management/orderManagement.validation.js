/**
 * ============================================================================
 * @title        : Order Management Validation
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-14
 * @description  : Xác thực tính hợp lệ của dữ liệu đầu vào cho quy trình tạo đơn,
 *                 xác nhận và hủy đơn hàng của phân hệ Seller.
 * @module       : Order Fulfillment / Order Management
 * @layer        : Validation
 * ============================================================================
 */

import { ORDER_STATUS } from '../../../common/constants/enums.js';
import { getVnPhoneError, normalizeVnPhone } from '../../../common/utils/phoneValidation.js';

/**
 * Validation rules cho Tạo đơn hàng (UC-78)
 * @middleware
 * @businessRule GBR-10 Đơn hàng phải chứa ít nhất 1 sản phẩm hợp lệ để giữ chỗ tồn kho
 */
export const validateCreateOrder = (req, res, next) => {
  const { customerId, items, shippingRecipient, orderType, channel } = req.body;
  const isPos = req.originalUrl?.includes('pos-direct') || req.path?.includes('pos-direct') || orderType === 'POS_DIRECT' || channel === 'POS';

  // 1. Kiểm tra danh sách sản phẩm
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng chọn ít nhất một sản phẩm ở mục "Chọn sản phẩm" trước khi tạo đơn hàng.',
    });
  }

  for (const item of items) {
    const qty = Number(item.orderedQty);
    if (!item.skuId || !Number.isInteger(qty) || qty < 1) {
      return res.status(400).json({
        success: false,
        message: 'Số lượng đặt mua của mỗi sản phẩm phải là số nguyên từ 1 trở lên.',
      });
    }
    if (item.unitSalePrice !== undefined && item.unitSalePrice !== null && item.unitSalePrice !== '') {
      const price = Number(item.unitSalePrice);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({
          success: false,
          message: 'Đơn giá bán sản phẩm không được là số âm.',
        });
      }
    }
  }

  const fs = req.body.financialSummary || {};
  if (fs.shippingFee !== undefined && fs.shippingFee !== null && fs.shippingFee !== '') {
    const ship = Number(fs.shippingFee);
    if (!Number.isFinite(ship) || ship < 0) {
      return res.status(400).json({
        success: false,
        message: 'Phí vận chuyển không được là số âm.',
      });
    }
  }
  if (fs.discountAmount !== undefined && fs.discountAmount !== null && fs.discountAmount !== '') {
    const disc = Number(fs.discountAmount);
    if (!Number.isFinite(disc) || disc < 0) {
      return res.status(400).json({
        success: false,
        message: 'Số tiền giảm giá không được là số âm.',
      });
    }
  }

  // 2. Với đơn Online giao hàng: Bắt buộc thông tin người nhận nếu không có sẵn khách hàng từ Chat
  if (!isPos) {
    const phone = shippingRecipient?.phone?.trim();
    const name = shippingRecipient?.name?.trim();
    const address = shippingRecipient?.address?.trim();

    if (!phone && !customerId) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập Số điện thoại người nhận ở mục "Thông tin người nhận hàng".',
      });
    }

    const cleanPhone = normalizeVnPhone(phone);
    if (cleanPhone && cleanPhone !== '0900000000') {
      const phoneErr = getVnPhoneError(phone, {
        required: false,
        label: 'Số điện thoại người nhận',
      });
      if (phoneErr) {
        return res.status(400).json({
          success: false,
          message: phoneErr,
        });
      }
      if (shippingRecipient) shippingRecipient.phone = cleanPhone;
    }

    if (!name && !customerId) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập Họ và tên người nhận ở mục "Thông tin người nhận hàng".',
      });
    }

    if (!address) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập Địa chỉ giao hàng chi tiết ở mục "Thông tin người nhận hàng".',
      });
    }
  }

  next();
};

/**
 * Validation rules cho Sửa sản phẩm đơn hàng khi đang ở trạng thái PENDING (chưa giữ chỗ theo GBR-10)
 */
export const validateUpdateOrderItems = (req, res, next) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Đơn hàng phải chứa ít nhất một sản phẩm hợp lệ.',
    });
  }

  for (const it of items) {
    if (!it.skuId) {
      return res.status(400).json({
        success: false,
        message: 'Mỗi dòng sản phẩm bắt buộc phải có thông tin SKU.',
      });
    }
    const qty = Number(it.orderedQty);
    if (!Number.isInteger(qty) || qty < 1) {
      return res.status(400).json({
        success: false,
        message: 'Số lượng đặt mua phải là số nguyên lớn hơn hoặc bằng 1.',
      });
    }
    if (it.unitSalePrice !== undefined && it.unitSalePrice !== null) {
      const price = Number(it.unitSalePrice);
      if (Number.isNaN(price) || price < 0) {
        return res.status(400).json({
          success: false,
          message: 'Đơn giá bán không được là số âm.',
        });
      }
    }
  }

  next();
};

/**
 * Validation rules cho Hủy đơn hàng (UC-81)
 */
export const validateCancelOrder = (req, res, next) => {
  const { cancelReason } = req.body;
  if (!cancelReason || !String(cancelReason).trim()) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập lý do hủy đơn hàng.',
    });
  }

  if (String(cancelReason).trim().length < 3) {
    return res.status(400).json({
      success: false,
      message: 'Lý do hủy đơn hàng quá ngắn. Vui lòng nhập tối thiểu 3 ký tự.',
    });
  }

  next();
};

/**
 * Validation rules cho Cập nhật thông tin người nhận hàng (dữ liệu thật thay thế thông tin bị che *)
 */
export const validateUpdateOrderRecipient = (req, res, next) => {
  const { name, phone, address } = req.body || {};

  const cleanName = String(name || '').trim();
  const rawPhone = String(phone || '').trim();
  const cleanAddress = String(address || '').trim();

  if (!cleanName || cleanName.includes('*')) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập Họ tên người nhận thật (không chứa ký tự che *).',
    });
  }

  if (!rawPhone || rawPhone.includes('*')) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập Số điện thoại thật (không chứa ký tự che *).',
    });
  }

  const normalizedPhone = rawPhone.replace(/^\+84/, '0').replace(/\D/g, '');
  const VN_PHONE_REGEX = /^(0[35789])[0-9]{8}$/;
  if (!VN_PHONE_REGEX.test(normalizedPhone)) {
    return res.status(400).json({
      success: false,
      message: 'Số điện thoại người nhận không đúng định dạng Việt Nam (10 chữ số, đầu số 03, 05, 07, 08, 09).',
    });
  }

  if (!cleanAddress || cleanAddress.includes('*') || cleanAddress.length < 5) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập Địa chỉ giao hàng chi tiết thật (tối thiểu 5 ký tự, không chứa ký tự che *).',
    });
  }

  req.body.name = cleanName;
  req.body.phone = normalizedPhone;
  req.body.address = cleanAddress;

  next();
};

export default {
  validateCreateOrder,
  validateUpdateOrderItems,
  validateCancelOrder,
  validateUpdateOrderRecipient,
};
