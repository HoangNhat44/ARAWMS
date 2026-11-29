/*
 * File: stocktakeSession.controller.js
 * Mô tả: Các hàm xử lý HTTP cho lịch / phiên kiểm kê kho (UC-068, UC-069, UC-070, UC-073, UC-074).
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { stocktakeOptions, listStocktake, createStocktake, setStocktakeSchedule, pauseStocktakeSchedule,
  updateStocktakeSession, cancelStocktakeSession } from './stocktakeSession.service.js';
import { stocktakeReport, approveStocktakeByManager } from './stocktakeReview.service.js';
import { adjustStocktakeInventory } from './stocktakeAdjustment.service.js';
import { upcomingStocktakes } from './stocktakeNotice.service.js';

// Bọc hàm xử lý: gọi service, trả response chuẩn và chuyển lỗi nghiệp vụ thành HTTP status
const run = (message, action, status = 200) => async (req, res, next) => {
  try { return sendSuccess(res, message, await action(req), status); }
  catch (error) {
    // Service tạo lịch dùng error.status; service duyệt (httpError) dùng error.statusCode.
    const code = error.status || error.statusCode;
    if (code) return sendError(res, error.message, { code: error.code }, code);
    next(error);
  }
};
// Dữ liệu chọn lựa để tạo kiểm kê
export const options = run('Dữ liệu kiểm kê', async () => stocktakeOptions());
// UC-070 - Xem danh sách kiểm kê
export const list = run('Danh sách kiểm kê', async (req) => listStocktake(req.query));
// UC-068 - Tạo lịch / phiên kiểm kê
export const create = run('Đã tạo lệnh kiểm kê', async (req) => createStocktake(req.body || {}, req.user), 201);
// UC-069 - Cập nhật lịch, trạng thái lịch, cập nhật / hủy phiên
export const updateSchedule = run('Đã cập nhật lịch', async (req) => ({ schedule: await setStocktakeSchedule(req.params.id, req.body || {}, req.user) }));
export const setScheduleStatus = run('Đã cập nhật trạng thái lịch', async (req) => ({ schedule: await pauseStocktakeSchedule(req.params.id, req.body || {}, req.user) }));
export const updateSession = run('Đã cập nhật phiên kiểm kê', async (req) => ({ session: await updateStocktakeSession(req.params.id, req.body || {}, req.user) }));
export const cancelSession = run('Đã hủy phiên kiểm kê', async (req) => ({ session: await cancelStocktakeSession(req.params.id, req.body || {}, req.user) }));
// UC-073 - Xem báo cáo chênh lệch kiểm kê
export const report = run('Báo cáo kiểm kê', async (req) => stocktakeReport(req.params.id));
// UC-074 - Duyệt báo cáo kiểm kê
export const approve = run('Đã duyệt báo cáo. Phiên chờ thực hiện điều chỉnh tồn kho.', async (req) => approveStocktakeByManager(req));
// UC-074 - Điều chỉnh tồn kho theo kết quả kiểm kê
export const adjust = run('Đã điều chỉnh tồn kho theo báo cáo kiểm kê.', async (req) => adjustStocktakeInventory(req));
// Thông báo lịch kiểm kê sắp tới (cho nhân viên kho / kỹ thuật)
export const announcements = run('Lịch kiểm kê sắp tới', async (req) => ({ items: await upcomingStocktakes(req.user) }));
