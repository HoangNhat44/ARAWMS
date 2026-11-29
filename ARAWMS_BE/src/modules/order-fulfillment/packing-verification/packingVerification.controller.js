/*
 * File: packingVerification.controller.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Xử lý các request HTTP của phiên đóng gói (UC-092) và chuyển nghiệp vụ cho tầng service.
 */
import mongoose from 'mongoose';
import PackingSession from '../../../models/PackingSession.js';
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { findOrder, publicOrderDetail, resolveQr } from '../order-qr-management/orderQrManagement.service.js';
import { canPackOrder, canViewOrder, hasCarrierWaybill } from '../../../common/services/orderAccessService.js';
import { 
  PackingError, 
  discardPackingAttempt, 
  openPackingSession, 
  releasePackingSession, 
  removeScannedBarcodeFromPacking, 
  renewPackingSessionLease, 
  scanProductBarcodeForPacking, 
  toPackingSessionView,
  registerProductUnitBarcode 
} from './packingVerification.service.js';
import { allocateMissingFifoPicks } from '../order-qr-management/orderReservation.service.js';
import { guardPacking } from './packingStocktakeLock.js';
import { uploadPackingVideo as saveVideo, syncPackingVideo as syncVideo, streamPackingVideo } from './packingVideo.service.js';

// Trả lỗi đóng gói theo mã lỗi và HTTP status của service
const sendPackingErrorResponse = (res, error) => sendError(res, error.code, { code: error.code, ...(error.details || {}) }, error.status);

/** Chỉ tải phiên đóng gói khi người thao tác có quyền với đơn hàng của phiên. */
const loadAuthorizedPackingSession = async (req) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new PackingError('INVALID_SESSION', 400);
  const packing = await PackingSession.findById(req.params.id);
  if (!packing) throw new PackingError('SESSION_NOT_FOUND', 404);
  const order = await findOrder(packing.orderKey);
  if (!order || !canPackOrder(req.user, order)) throw new PackingError('FORBIDDEN', 403);
  return packing;
};

/** UC-092 - Mở hoặc tiếp tục phiên đóng gói tại trạm sau khi đọc QR đơn hàng và kiểm tra quyền. */
export const openPackingSessionRequest = async (req, res, next) => {
  try {
    const resolved = await resolveQr(req.body.qrValue);
    if (resolved.error) return sendError(res, 'QR không hợp lệ', { code: resolved.error }, 404);
    let order = await findOrder(resolved.order.id);
    if (!order || !canViewOrder(req.user, order)) return sendError(res, 'Không có quyền đóng đơn này', { code: 'FORBIDDEN' }, 403);
    // Đơn nhập từ sàn chỉ giữ tổng số lượng SKU; lúc này mới chọn lô và kệ, rồi tải lại đơn đã cập nhật.
    try {
      if (await allocateMissingFifoPicks(order._id)) order = await findOrder(resolved.order.id);
    } catch (error) {
      if (error.code !== 'INSUFFICIENT_SHELF_STOCK') throw error;
      return sendError(res, `Chưa đủ hàng đã xếp lên kệ cho mã ${error.skuCode} (thiếu ${error.missing}). Hãy xếp hàng từ khu chưa xếp kệ lên kệ trước khi đóng.`,
        { code: error.code, skuCode: error.skuCode, missing: error.missing }, 409);
    }
    if (!canPackOrder(req.user, order)) return sendError(res, 'Đơn chưa được phân bổ đủ hàng theo lô', { code: 'ORDER_NOT_PACKABLE' }, 409);
    // UC-092, UC-093 - Đơn giao hàng phải có mã vận đơn GHN trả về thì mới được mở phiên đóng hàng
    if (!hasCarrierWaybill(order)) return sendError(res, 'Đơn chưa có mã vận đơn GHN. Hãy tạo / đồng bộ vận đơn trước khi đóng hàng.',
      { code: 'ORDER_MISSING_WAYBILL' }, 409);
    const { restarted } = await guardPacking({ orderKey: String(order._id), resumeSilently: true });
    const session = await openPackingSession(order, req.user._id, req.body.stationId);
    if (restarted) return sendSuccess(res, 'Lần đóng trước bị hủy do kiểm kê kho. Hãy đóng lại đơn từ đầu.', { order: publicOrderDetail(order), session, restartedAfterStocktake: true });
    return sendSuccess(res, 'Đã mở phiên soạn hàng', { order: publicOrderDetail(order), session });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Trả về tiến độ quét và trạng thái video của phiên đã được cấp quyền. */
export const getPackingSession = async (req, res, next) => {
  try {
    const packing = await loadAuthorizedPackingSession(req);
    return sendSuccess(res, 'Tiến độ soạn hàng', { session: toPackingSessionView(packing) });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Gia hạn quyền giữ phiên của trạm để trạm khác không đóng gói cùng đơn. */
export const renewPackingSessionLeaseRequest = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    await guardPacking({ packingId: req.params.id });
    const session = await renewPackingSessionLease(req.params.id, req.body.stationId, req.body.leaseVersion);
    return sendSuccess(res, 'Đã gia hạn phiên', { session });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Nhả quyền giữ phiên của trạm nhưng vẫn giữ lại phiên đóng gói. */
export const releasePackingSessionRequest = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    const session = await releasePackingSession(req.params.id, req.body.stationId, req.body.leaseVersion);
    return sendSuccess(res, 'Đã tạm dừng phiên tại bàn này', { session });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Hủy lượt đóng gói chưa có video và trả lại các sản phẩm đã quét. */
export const discardPackingAttemptRequest = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    const session = await discardPackingAttempt(req.params.id, req.body.stationId, req.body.leaseVersion);
    return sendSuccess(res, 'Đã kết thúc lần đóng hàng, đơn có thể đóng lại', { session });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** UC-092 - Quét một sản phẩm thật; từ chối nếu khác SKU hoặc thuộc lô/vị trí chưa được giữ cho đơn. */
export const scanPackingProductBarcodeRequest = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    await guardPacking({ packingId: req.params.id });
    const result = await scanProductBarcodeForPacking({ sessionId: req.params.id, ...req.body });
    return sendSuccess(res, result.result === 'ACCEPTED' ? 'Đã nhận sản phẩm' : 'Barcode không được chấp nhận', result);
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Gỡ một barcode đã quét khỏi phiên. */
export const removeScannedBarcodeRequest = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    await guardPacking({ packingId: req.params.id });
    const session = await removeScannedBarcodeFromPacking({ sessionId: req.params.id, ...req.body });
    return sendSuccess(res, 'Đã gỡ barcode khỏi lần đóng hàng', { session });
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** UC-092 - Tải video đóng gói lên kho lưu trữ và đồng bộ thông tin video vào đơn hàng. */
export const uploadPackingVideo = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    await guardPacking({ packingId: req.params.id });
    const session = await saveVideo({
      sessionId: req.params.id,
      recordingId: req.header('X-Recording-Id'),
      durationMs: Number(req.header('X-Video-Duration-Ms')),
      mimeType: req.header('Content-Type')?.split(';')[0].toLowerCase(),
      input: req,
    });
    return sendSuccess(res, session.status === 'COMPLETED' ? 'Đã lưu video đóng hàng' : 'Video đang chờ đồng bộ', session,
      session.status === 'COMPLETED' ? 201 : 202);
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Đồng bộ lại thông tin video khi video đã có trên Cloudinary. */
export const syncPackingVideo = async (req, res, next) => {
  try {
    await loadAuthorizedPackingSession(req);
    await guardPacking({ packingId: req.params.id });
    const result = await syncVideo({
      sessionId: req.params.id, recordingId: req.params.recordingId,
      durationMs: Number(req.body?.durationMs) || 1,
    });
    return sendSuccess(res, result.status === 'COMPLETED' ? 'Đã đồng bộ video' : 'Video đang chờ đồng bộ', result,
      result.status === 'COMPLETED' ? 200 : 202);
  } catch (error) {
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Phát lại video đã lưu cho người có quyền với đơn hàng. */
export const getPackingVideo = async (req, res, next) => {
  try {
    const packing = await loadAuthorizedPackingSession(req);
    await streamPackingVideo(packing, req.header('Range'), res);
  } catch (error) {
    if (res.headersSent) return res.destroy(error);
    if (error instanceof PackingError) return sendPackingErrorResponse(res, error);
    next(error);
  }
};

/** Đăng ký barcode của một sản phẩm thật vào một lô thành phẩm còn khả dụng. */
export const registerProductUnit = async (req, res, next) => {
  try {
    // Kiểm tra quyền
    if (!['OWNER', 'WAREHOUSE_MANAGER'].includes(req.user.roleCode)) {
      return sendError(res, 'Không có quyền', { code: 'FORBIDDEN' }, 403);
    }
    
    // Chuyển toàn bộ nghiệp vụ cho service
    const unit = await registerProductUnitBarcode(req.body);
    
    return sendSuccess(res, 'Đã đăng ký tem sản phẩm vật lý', { 
      id: unit.id, 
      barcode: unit.barcode 
    }, 201);
  } catch (error) {
    if (error.code === 11000) {
      return sendError(res, 'Barcode đã tồn tại', { code: 'BARCODE_EXISTS' }, 409);
    }
    if (error instanceof PackingError) {
      return sendPackingErrorResponse(res, error);
    }
    next(error);
  }
};
