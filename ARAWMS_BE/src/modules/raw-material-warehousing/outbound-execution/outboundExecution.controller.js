/*
 * File: outboundExecution.controller.js
 * Mô tả: Cung cấp API cho phiếu xuất nguyên phụ liệu: lưu nháp, kiểm tra nguồn lấy, xác nhận trừ tồn và quy trình soạn hàng.
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import {
  getOutboundRequestLabels,
  getOutboundOptions,
  listOutbounds,
  getOutbound,
  saveOutbound,
  checkOutboundSource,
  confirmOutbound,
  cancelOutbound,
  listOutboundRequests,
  getStaffUsers,
  getOutboundRequestDetail,
  approveAndAssignRequest,
  listStaffOutboundTasks,
  startPicking,
  scanOutboundBarcode,
  recordPickedQuantity,
  removePickedSource,
  reportShortage,
  resolveShortage,
  reallocateSources,
  pausePicking,
  confirmHandoverAndOutbound,
} from './outboundExecution.service.js';

// Bọc hàm xử lý request: gọi service, trả response chuẩn và chuyển lỗi nghiệp vụ thành HTTP status
const handle = (message, task, status = 200) => async (req, res, next) => {
  try {
    return sendSuccess(res, message, await task(req), status);
  } catch (error) {
    console.error(`[OutboundExecution Error] [${req.method} ${req.originalUrl}]:`, error);
    if (error.status) return sendError(res, error.message, { code: error.code }, error.status);
    if (error.name === 'ValidationError' || error.name === 'CastError')
      return sendError(res, error.message || 'Dữ liệu phiếu xuất không hợp lệ', { code: 'INVALID_OUTBOUND' }, 400);
    if (error.code === 11000) return sendError(res, 'Thao tác xác nhận đã được sử dụng', { code: 'DUPLICATE_CONFIRMATION' }, 409);
    return next(error);
  }
};

// Các API phiếu xuất kiểu cũ: xem nguồn khả dụng, danh sách, chi tiết, lưu nháp, kiểm tra nguồn, xác nhận, hủy
export const options = handle('Nguồn xuất khả dụng', (req) => getOutboundOptions(req.user));
export const list = handle('Danh sách phiếu xuất', (req) => listOutbounds(req.query, req.user));
export const detail = handle('Chi tiết phiếu xuất', async (req) => {
  const ticket = await getOutbound(req.params.id, req.user);
  await ticket.populate('createdByUserId', 'fullName');
  await ticket.populate('confirmedByUserId', 'fullName');
  return ticket;
});
export const create = handle('Đã lưu bản nháp', (req) => saveOutbound(null, req.body || {}, req.user), 201);
export const update = handle('Đã cập nhật bản nháp', (req) => saveOutbound(req.params.id, req.body || {}, req.user));
export const check = handle('Đã kiểm tra nguồn lấy', (req) => checkOutboundSource(req.params.id, req.body || {}, req.user));
export const confirm = handle('Đã xác nhận xuất kho', (req) => confirmOutbound(req.params.id, req.body || {}, req.user));
export const cancel = handle('Đã hủy bản nháp', (req) => cancelOutbound(req.params.id, req.user));

// Quy trình mới: Quản lý duyệt và giao việc -> Nhân viên quét barcode -> Bàn giao và xuất kho
// UC-059 - Xem danh sách yêu cầu xuất kho
export const listRequests = handle('Danh sách yêu cầu xuất kho', (req) => listOutboundRequests(req.query, req.user));
// Danh sách nhân viên kho để phân công
export const staffUsers = handle('Danh sách nhân viên kho', (req) => getStaffUsers(req.user));
// UC-059 - Xem chi tiết yêu cầu xuất kho
export const requestDetail = handle('Chi tiết yêu cầu xuất kho', (req) => getOutboundRequestDetail(req.params.id, req.user));
// UC-057, UC-058 - In lại tem các cây vải / lô phụ liệu của phiếu xuất
export const requestLabels = handle('Tem nguyên phụ liệu của phiếu xuất', (req) => getOutboundRequestLabels(req.params.id));
// UC-058 - Duyệt yêu cầu và phân công nhân viên
export const approveAndAssign = handle('Đã duyệt yêu cầu và giao việc', (req) => approveAndAssignRequest(req.params.id, req.body || {}, req.user));
// UC-059 - Nhân viên xem các công việc lấy hàng được giao
export const staffTasks = handle('Danh sách công việc lấy hàng', (req) => listStaffOutboundTasks(req.user));
// UC-060 - Bắt đầu lấy hàng, quét barcode, ghi số lượng thực lấy, xóa nguồn lấy, báo thiếu
export const startPickingTask = handle('Bắt đầu lấy hàng', (req) => startPicking(req.params.id, req.user));
export const scanBarcode = handle('Kết quả quét barcode', (req) => scanOutboundBarcode(req.params.id, req.body || {}, req.user));
export const recordQuantity = handle('Đã ghi nhận số lượng thực lấy', (req) => recordPickedQuantity(req.params.id, req.body || {}, req.user));
export const removeSource = handle('Đã xóa nguồn lấy', (req) => removePickedSource(req.params.id, req.body || {}, req.user));
export const reportShortageTask = handle('Đã ghi nhận báo thiếu / sai lệch', (req) => reportShortage(req.params.id, req.body || {}, req.user));
// UC-058 - Quản lý xử lý sai lệch / duyệt xuất thiếu và phân bổ lại nguồn
export const resolveShortageTask = handle('Đã xử lý sai lệch / duyệt xuất thiếu', (req) => resolveShortage(req.params.id, req.body || {}, req.user));
export const reallocate = handle('Đã cập nhật phân bổ nguồn', (req) => reallocateSources(req.params.id, req.body || {}, req.user));
// UC-060 - Tạm dừng soạn hàng và lưu tiến độ
export const pauseTask = handle('Đã tạm dừng và lưu tiến độ', (req) => pausePicking(req.params.id, req.user));
// UC-060 - Xác nhận bàn giao cho Kỹ thuật may và trừ tồn kho
export const confirmHandover = handle('Đã xác nhận bàn giao và xuất kho thành công', (req) => confirmHandoverAndOutbound(req.params.id, req.body || {}, req.user));
