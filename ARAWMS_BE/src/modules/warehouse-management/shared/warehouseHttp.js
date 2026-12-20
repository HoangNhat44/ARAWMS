/*
 * File: warehouseHttp.js
 * Author: Duy Anh
 * Date: 2026-11-18
 * Mô tả: Hàm hỗ trợ request/response dùng chung cho các controller quản lý kho: lỗi nghiệp vụ kèm
 * HTTP status, hàm bọc controller trả về response thành công chuẩn, và chuyển các lỗi dự kiến
 * (quy tắc nghiệp vụ, trùng khóa, id sai, xung đột transaction) thành response ổn định cho client.
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';

/** Lỗi nghiệp vụ mà client có thể xử lý. Các trường `extra` được gửi kèm mã lỗi. */
export const requestError = (message, code, status = 400, extra) =>
  Object.assign(new Error(message), { code, status, expected: true, ...(extra ? { extra } : {}) });

const REPLY = Symbol('reply');
/** Cho phép hàm xử lý chọn thông báo hoặc status lúc chạy (ví dụ chỉ trả 201 khi thật sự tạo mới). */
export const reply = (data, message, status = 200) => ({ [REPLY]: true, data, message, status });

/**
 * Gửi lỗi đã biết và trả về true; trả về false cho các lỗi mà bộ xử lý lỗi chung cần ghi log.
 * @param {object} [options]
 * @param {{message: string|function, code: string, status?: number}} [options.duplicate]  Response cho lỗi trùng khóa
 * MongoDB; `message` có thể là hàm nhận vào lỗi.
 * @param {{message: string, code: string, status?: number}} [options.conflict]  Response cho xung đột ghi transaction.
 * @param {{message: string, code: string}} [options.invalidId]  Response cho ObjectId sai định dạng (CastError).
 * @param {{message: string, code: string}} [options.invalidData]  Response cho lỗi kiểm tra dữ liệu của Mongoose.
 */
export const sendKnownError = (error, res, options = {}) => {
  if (error.status) {
    sendError(res, error.message, { code: error.code, ...(error.extra || {}) }, error.status);
    return true;
  }
  if (error.code === 11000 && options.duplicate) {
    const { message, code, status } = options.duplicate;
    sendError(res, typeof message === 'function' ? message(error) : message, { code }, status || 409);
    return true;
  }
  if (options.conflict && (error.code === 112 || error.hasErrorLabel?.('TransientTransactionError'))) {
    sendError(res, options.conflict.message, { code: options.conflict.code }, options.conflict.status || 409);
    return true;
  }
  if (options.invalidId && error.name === 'CastError') {
    sendError(res, options.invalidId.message, { code: options.invalidId.code }, 400);
    return true;
  }
  if (options.invalidData && error.name === 'ValidationError') {
    sendError(res, options.invalidData.message, { code: options.invalidData.code }, 400);
    return true;
  }
  return false;
};

/**
 * Tạo hàm xử lý Express chạy `task(req)` và gửi `{ success, message, data }`.
 * @param {string} message  Thông báo khi thành công.
 * @param {(req) => Promise<object>} task  Trả về dữ liệu response, hoặc reply(...) để đổi thông báo/status.
 * @param {object} [options]  `status` khi thành công (mặc định 200) cùng các tùy chọn của sendKnownError.
 */
export const handle = (message, task, options = {}) => async (req, res, next) => {
  try {
    const result = await task(req);
    if (result?.[REPLY]) return sendSuccess(res, result.message || message, result.data, result.status);
    return sendSuccess(res, message, result, options.status || 200);
  } catch (error) {
    if (!sendKnownError(error, res, options)) next(error);
  }
};
