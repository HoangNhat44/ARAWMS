/*
 * File: inboundExecution.controller.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Mô tả: Xử lý các request nhập nguyên phụ liệu. Chuyển các xung đột nghiệp vụ dự kiến thành response API ổn định và để service xử lý quy tắc tồn kho.
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { createFabricRollTemplate, previewFabricRollImport } from './fabricRollExcelImport.js';
import {
  getSupplierReceiptOptions, listSupplierReceipts, getSupplierReceipt, getSupplierReceiptByDraftKey, findDeliveryMatches,
  createSupplierReceipt, updateSupplierReceipt, cancelSupplierReceipt, confirmSupplierReceipt, createSupplierMaterial,
  uploadSupplierReceiptAttachment,
} from './supplierReceipt.service.js';
import {
  createReceiptLocation, getEligibleInboundPlans, getInboundPlanDetails,
  getMaterialReceipt, getMaterialReceiptLabels, confirmMaterialPutaway,
  updateMaterialReceiptDraft, confirmMaterialReceipt,
  requestMaterialSupplierReturn, confirmMaterialSupplierReturn,
} from './inboundExecution.service.js';
import { listDeliveryPlans, getDeliveryPlan, createDeliveryPlan, setupLegacyDeliveryPlan, closeDeliveryBatch, cancelDeliveryBatch,
  reviseDeliveryWindow, reviseDeliveryItems } from './deliveryPlan.service.js';
import { listTechnicianInboundRequests, createTechnicianInboundRequest,
  reportInboundRequestDiscrepancy } from './technicianInboundRequest.service.js';
import { getInboundRequestPlacements } from './inboundRequestPlacement.service.js';

/** Trả về lỗi kiểm tra dữ liệu và lỗi trùng mã đã biết, không che giấu các lỗi bất ngờ khác. */
const respond = (error, res, next) => {
  if (error.status) return sendError(res, error.message, { code: error.code }, error.status);
  if (error.code === 11000) return sendError(res, 'Mã phiếu giao hoặc mã vị trí đã tồn tại', { code: 'DUPLICATE_CODE' }, 409);
  if (error.name === 'ValidationError' || error.name === 'CastError') return sendError(res, 'Dữ liệu phiếu nhập không hợp lệ', { code: 'INVALID_RECEIPT_DATA' }, 400);
  next(error);
};

/** Bọc hàm xử lý request để trả response thành công và lỗi nghiệp vụ thống nhất. */
const handle = (message, task, status = 200) => async (req, res, next) => {
  try { return sendSuccess(res, message, await task(req), status); }
  catch (error) { return respond(error, res, next); }
};

// Dữ liệu chọn lựa cho phiếu nhập; tạo nhanh vị trí / nguyên phụ liệu
export const options = handle('Dữ liệu chọn cho phiếu nhập', (req) => getSupplierReceiptOptions(req.user));
export const createLocation = handle('Đã tạo vị trí kho', async (req) => ({ location: await createReceiptLocation(req.body || {}, req.user) }), 201);
export const createMaterial = handle('Đã tạo nguyên phụ liệu', async (req) => ({ material: await createSupplierMaterial(req.body || {}) }), 201);
// UC-063 - Xem yêu cầu nhập của Kỹ thuật may và thông tin xếp hàng của yêu cầu
export const technicianRequests = handle('Yêu cầu nhập của kỹ thuật viên', async () => ({ requests: await listTechnicianInboundRequests() }));
export const technicianRequestPlacements = handle('Thông tin xếp hàng của yêu cầu nhập',
  (req) => getInboundRequestPlacements(req.params.id, req.user));
// UC-062 - Xem / lưu / xác nhận phiếu nhập theo kế hoạch (kiểu cũ)
export const legacyReceiptDetails = handle('Phiếu nhập theo kế hoạch', (req) => getMaterialReceipt(req.params.id, req.user));
export const updateLegacyReceipt = handle('Đã lưu phiếu nhập theo kế hoạch', async (req) => ({ receipt:
  await updateMaterialReceiptDraft(req.params.id, req.body || {}, req.user) }));
export const confirmLegacyReceipt = handle('Đã xác nhận nhập kho theo kế hoạch', async (req) => ({ receipt:
  await confirmMaterialReceipt(req.params.id, req.body || {}, req.user) }));
// Kỹ thuật may tạo yêu cầu nhập; kho báo sai lệch so với yêu cầu
export const createTechnicianRequest = handle('Đã tạo yêu cầu nhập', async (req) => ({ request:
  await createTechnicianInboundRequest(req.body || {}, req.user) }), 201);
export const reportTechnicianRequestDiscrepancy = handle('Đã báo sai lệch yêu cầu nhập', async (req) => ({ request:
  await reportInboundRequestDiscrepancy(req.params.id, req.body || {}, req.user) }));
// UC-044 - Xem kế hoạch nhập nguyên phụ liệu, chi tiết và điều chỉnh các đợt giao
export const plans = handle('Kế hoạch nhập nguyên phụ liệu', async (req) => ({ plans: await listDeliveryPlans(req.query, req.user) }));
export const planDetails = handle('Chi tiết kế hoạch nhập', async (req) => ({ plan: await getDeliveryPlan(req.params.id, req.user) }));
export const createPlan = handle('Đã tạo kế hoạch nhập', async (req) => ({ plan: await createDeliveryPlan(req.body || {}, req.user) }), 201);
export const setupLegacyPlan = handle('Đã thiết lập đợt giao cho kế hoạch cũ', async (req) => ({ plan:
  await setupLegacyDeliveryPlan(req.params.id, req.body || {}, req.user) }));
export const closeBatch = handle('Đã đóng thiếu đợt giao', async (req) => ({ plan:
  await closeDeliveryBatch(req.params.id, req.params.batchId, req.body || {}, req.user) }));
export const cancelBatch = handle('Đã hủy đợt giao', async (req) => ({ plan:
  await cancelDeliveryBatch(req.params.id, req.params.batchId, req.body || {}, req.user) }));
export const reviseBatch = handle('Đã cập nhật lịch giao', async (req) => ({ plan:
  await reviseDeliveryWindow(req.params.id, req.params.batchId, req.body || {}, req.user) }));
export const reviseBatchItems = handle('Đã điều chỉnh mặt hàng kế hoạch', async (req) => ({ plan:
  await reviseDeliveryItems(req.params.id, req.params.batchId, req.body || {}, req.user) }));
// UC-063 - Xem danh sách / chi tiết phiếu nhập và đối chiếu chứng từ giao
export const receipts = handle('Phiếu nhập nguyên phụ liệu', async (req) => ({ receipts: await listSupplierReceipts(req.query, req.user) }));
export const receiptDetails = handle('Chi tiết phiếu nhập', (req) => getSupplierReceipt(req.params.id, req.user));
export const receiptByDraftKey = handle('Phiếu nhập đã tạo', (req) => getSupplierReceiptByDraftKey(req.params.key, req.user));
export const deliveryMatches = handle('Chứng từ giao trùng', async (req) => ({ matches: await findDeliveryMatches(req.query.supplierId, req.query.code, req.query.excludeId) }));
// Tạo / cập nhật phiếu nhập nháp
export const createReceipt = handle('Đã lưu nháp phiếu nhập', async (req) => ({ receipt: await createSupplierReceipt(req.body || {}, req.user) }), 201);
export const updateReceipt = handle('Đã cập nhật phiếu nhập', async (req) => ({ receipt: await updateSupplierReceipt(req.params.id, req.body || {}, req.user) }));
// UC-062 - Xác nhận phiếu nhập kho hoặc hủy phiếu
export const confirmReceipt = handle('Đã xác nhận nhập kho', async (req) => ({ receipt: await confirmSupplierReceipt(req.params.id, req.body || {}, req.user) }));
export const cancelReceipt = handle('Đã hủy phiếu nhập', async (req) => ({ receipt: await cancelSupplierReceipt(req.params.id, req.body || {}, req.user) }));
// Đính kèm chứng từ cho phiếu nhập
export const uploadReceiptAttachment = handle('Đã đính kèm chứng từ', async (req) => ({ receipt:
  await uploadSupplierReceiptAttachment(req.params.id, req.body, req.headers['content-type']?.split(';')[0],
    req.headers['x-file-name'], req.user) }));
// UC-057 - Lấy tem barcode nguyên phụ liệu để in
export const receiptLabels = handle('Tem nguyên phụ liệu', (req) => getMaterialReceiptLabels(req.params.id, req.user));
// UC-061 - Xác nhận cất hàng vào vị trí
export const putaway = handle('Đã xác nhận cất hàng', async (req) => ({ putaway: await confirmMaterialPutaway(req.params.id, req.body || {}, req.user) }));
// Tạo / xác nhận yêu cầu trả hàng cho nhà cung cấp
export const requestSupplierReturn = handle('Đã tạo yêu cầu trả nhà cung cấp',
  async (req) => requestMaterialSupplierReturn(req.params.id, req.body || {}, req.user));
export const confirmSupplierReturn = handle('Đã xác nhận bàn giao hàng trả',
  async (req) => confirmMaterialSupplierReturn(req.params.id, req.body || {}, req.user));

/** UC-035 - Trả về file Excel mẫu dùng cho chức năng xem trước danh sách cuộn vải. */
export const rollTemplate = async (req, res, next) => {
  try {
    const buffer = await createFabricRollTemplate();
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', 'attachment; filename="fabric-roll-import.xlsx"');
    res.send(buffer);
  } catch (error) { next(error); }
};

/** UC-035 - Đọc file Excel cuộn vải, báo các dòng lỗi mà không ghi vào DB. */
export const previewRolls = async (req, res, next) => {
  try { return sendSuccess(res, 'Kết quả kiểm tra cây vải', await previewFabricRollImport(req.body, req.user)); }
  catch (error) { return respond(error, res, next); }
};
