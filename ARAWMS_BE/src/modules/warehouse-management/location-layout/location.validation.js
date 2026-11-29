/*
 * File: location.validation.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: Kiểm tra dữ liệu đầu vào cho sơ đồ kho và xếp hàng mà service không kiểm tra.
 */
import mongoose from 'mongoose';
import { requestError } from '../shared/warehouseHttp.js';

/** Đổi barcode ô làm tem đã in mất hiệu lực, nên bắt buộc có lý do. */
export const parseRotateReason = (body) => {
  const reason = String(body?.reason || '').trim();
  if (!reason) throw requestError('Cần ghi lý do đổi mã', 'REASON_REQUIRED');
  return reason;
};

// Kiểm tra id phiếu nhập là ObjectId hợp lệ
export const assertReceiptId = (value) => {
  if (!mongoose.isValidObjectId(value)) throw requestError('Phiếu nhập không hợp lệ', 'INVALID_RECEIPT');
};

/** Quản lý chấp nhận báo thiếu (true) hoặc trả dòng về để nhân viên lấy / xếp lại (false). */
export const parseShortageDecision = (body) => {
  if (typeof body?.accept !== 'boolean') throw requestError('Cần chọn chấp nhận hoặc trả lại để xếp tiếp', 'INVALID_DECISION');
  return body.accept;
};
