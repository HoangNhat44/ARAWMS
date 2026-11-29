/*
 * File: shipping.controller.js
 * Mô tả: Các hàm xử lý HTTP vận chuyển GHN: vận đơn, in tem vận đơn, bàn giao kiện (UC-093, UC-094, UC-095) và xuất biên bản bàn giao (UC-096).
 */
import { sendError, sendSuccess } from '../../common/utils/responseHandler.js';
import { listHandedOverOrders, listReadyForHandover, scanOrderHandover } from './shipping.service.js';
import { acceptGhnWebhook, confirmCarrierHandover, createCarrierShipment, createHandoverDraft, getGhnProvinces, getGhnWards, getPrintToken, listHandovers, listShipments, listShippingOrders, removeParcelFromHandover, scanParcelIntoHandover, ShippingError } from './shipping.service.js';

// Chuyển lỗi vận chuyển (ShippingError) thành response lỗi, các lỗi khác chuyển tiếp
const handle = (res, error, next) => error instanceof ShippingError
  ? sendError(res, messageFor(error.code), { code: error.code }, error.status) : next(error);
// Thông báo tiếng Việt tương ứng với từng mã lỗi vận chuyển
const messageFor = (code) => ({
  GHN_NOT_CONFIGURED: 'Chưa cấu hình kết nối GHN trên máy chủ.',
  SHIPMENT_RESULT_UNKNOWN: 'Chưa xác định được GHN đã tạo vận đơn hay chưa. Hãy kiểm tra lại bằng cùng yêu cầu.',
  ORDER_NOT_READY_FOR_SHIPPING: 'Đơn chưa hoàn tất đóng hàng.',
  FINAL_PACKING_NOT_CONFIRMED: 'Chưa có kết quả đóng hàng final hợp lệ.',
  GHN_CREATE_FAILED: 'GHN chưa tạo được vận đơn. Kiểm tra thông tin rồi thử lại.',
  RECIPIENT_DETAILS_REQUIRED: 'Đơn còn thiếu thông tin người nhận.',
  WAREHOUSE_CANNOT_RESOLVE: 'Không xác định được kho xuất hàng từ phân bổ đóng hàng.',
  ORDER_HAS_MULTIPLE_WAREHOUSES: 'Đơn lấy hàng từ nhiều kho; cần tách biên bản theo từng kho.',
  WAREHOUSE_REQUIRED: 'Cần chọn kho bàn giao.',
  HANDOVER_NOT_DRAFT: 'Biên bản không còn ở trạng thái nháp.',
  HANDOVER_EMPTY: 'Biên bản chưa có kiện nào được quét.',
  HANDOVER_CONFIRMATION_REQUIRED: 'Cần xác nhận đã bàn giao thực tế.',
  HANDOVER_PARCEL_INVALID: 'Có kiện không còn hợp lệ. Kiểm tra lại danh sách trước khi xác nhận.',
  PARCEL_CODE_REQUIRED: 'Quét mã vận đơn GHN trên kiện.',
  PRODUCT_BARCODE_NOT_PARCEL: 'Đây là barcode sản phẩm. Hãy quét mã vận đơn GHN trên kiện.',
  PARCEL_NOT_FOUND: 'Không tìm thấy vận đơn GHN này.',
  PARCEL_ALREADY_IN_HANDOVER: 'Kiện đã nằm trong biên bản bàn giao khác.',
  PARCEL_WRONG_WAREHOUSE: 'Kiện thuộc kho khác với biên bản.',
  PARCEL_NOT_WAITING_FOR_PICKUP: 'Vận đơn không còn ở trạng thái chờ GHN lấy.',
  HANDOVER_PEOPLE_REQUIRED: 'Cần nhập tên người giao và người nhận phía GHN.',
  ORDER_CODE_REQUIRED: 'Hãy quét QR đơn hàng hoặc nhập mã đơn.',
  INVALID_ORDER_QR: 'QR không đúng định dạng QR đơn hàng.',
  ORDER_NOT_FOUND: 'Không tìm thấy đơn hàng tương ứng với mã đã quét.',
  ORDER_ALREADY_HANDED_OVER: 'Đơn này đã được bàn giao cho bên vận chuyển trước đó.',
  ORDER_NOT_PACKED: 'Đơn chưa đóng hàng thành công nên chưa thể bàn giao.',
  NO_PARCELS_FOR_WAREHOUSE: 'Kho này chưa có kiện GHN nào đủ điều kiện chờ bàn giao.',
}[code] || code);

// UC-094 - Xem danh sách đơn cần giao
export async function getShippingOrders(req, res, next) {
  try { return sendSuccess(res, 'Danh sách đơn đủ điều kiện gửi', { orders: await listShippingOrders() }); }
  catch (error) { return handle(res, error, next); }
}
// UC-094 - Xem danh sách vận đơn GHN
export async function getShippingShipments(req, res, next) {
  try { return sendSuccess(res, 'Danh sách vận đơn', { shipments: await listShipments() }); }
  catch (error) { return handle(res, error, next); }
}
// Tạo vận đơn GHN cho đơn hàng
export async function postCreateShipment(req, res, next) {
  try { return sendSuccess(res, 'Đã tạo vận đơn GHN', { shipment: await createCarrierShipment(req.params.orderId, req.body, req.user?._id) }); }
  catch (error) { return handle(res, error, next); }
}
// UC-093 - Lấy token in tem vận đơn GHN
export async function postPrintToken(req, res, next) {
  try { return sendSuccess(res, 'Mã in tem GHN', await getPrintToken(req.params.id)); }
  catch (error) { return handle(res, error, next); }
}
// Lấy danh sách tỉnh GHN
export async function getGhnProvinceOptions(req, res, next) {
  try { return sendSuccess(res, 'Danh mục tỉnh GHN', { provinces: await getGhnProvinces() }); }
  catch (error) { return handle(res, error, next); }
}
// Lấy danh sách phường GHN theo tỉnh
export async function getGhnWardOptions(req, res, next) {
  try { return sendSuccess(res, 'Danh mục phường GHN', { wards: await getGhnWards(req.query.provinceId) }); }
  catch (error) { return handle(res, error, next); }
}
// Nhận webhook cập nhật trạng thái từ GHN
export async function postGhnWebhook(req, res, next) {
  try {
    const result = await acceptGhnWebhook(req.body, req.get('x-ghn-webhook-secret'));
    return sendSuccess(res, 'Đã tiếp nhận cập nhật GHN', result);
  } catch (error) { return handle(res, error, next); }
}

// UC-096 - Xem danh sách phiên bàn giao (lập biên bản bàn giao kiện)
export async function getCarrierHandovers(req, res, next) {
  try { return sendSuccess(res, 'Biên bản bàn giao', { handovers: await listHandovers() }); }
  catch (error) { return handle(res, error, next); }
}
// UC-096 - Tạo phiên bàn giao mới (lập biên bản bàn giao kiện)
export async function postCreateHandover(req, res, next) {
  try { return sendSuccess(res, 'Đã tạo biên bản nháp', { handover: await createHandoverDraft(req.body) }, 201); }
  catch (error) { return handle(res, error, next); }
}
// UC-096 - Quét kiện vào phiên bàn giao (lập biên bản bàn giao kiện)
export async function postScanHandoverParcel(req, res, next) {
  try { return sendSuccess(res, 'Đã ghi nhận kiện vào biên bản', await scanParcelIntoHandover(req.params.id, req.body.code, req.body.scannedByName)); }
  catch (error) { return handle(res, error, next); }
}
// UC-096 - Gỡ kiện khỏi phiên bàn giao (lập biên bản bàn giao kiện)
export async function deleteHandoverParcel(req, res, next) {
  try { return sendSuccess(res, 'Đã bỏ kiện khỏi biên bản nháp', { handover: await removeParcelFromHandover(req.params.id, req.params.waybillCode) }); }
  catch (error) { return handle(res, error, next); }
}
// UC-096 - Xác nhận bàn giao cho tài xế (lập biên bản bàn giao kiện)
export async function postConfirmHandover(req, res, next) {
  try { return sendSuccess(res, 'Đã xác nhận bàn giao thực tế', { handover: await confirmCarrierHandover(req.params.id, req.body.confirmed) }); }
  catch (error) { return handle(res, error, next); }
}

// UC-095 - Xem đơn sẵn sàng bàn giao
export async function getHandoverReadyOrders(req, res, next) {
  try { return sendSuccess(res, 'Đơn có thể bàn giao', { orders: await listReadyForHandover() }); }
  catch (error) { return handle(res, error, next); }
}
// UC-095 - Xem đơn đã bàn giao
// UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] API này cũng là nguồn dữ liệu để in biên bản giao nhận ở FE:
// trả về danh sách đơn đã bàn giao kèm mã đơn, người nhận (tên, SĐT, địa chỉ), tiền thu hộ và thời điểm bàn giao.
export async function getHandedOverOrders(req, res, next) {
  try { return sendSuccess(res, 'Đơn đã bàn giao', { orders: await listHandedOverOrders() }); }
  catch (error) { return handle(res, error, next); }
}
// UC-095 - Quét mã đơn để bàn giao nhanh
export async function postScanOrderHandover(req, res, next) {
  try { return sendSuccess(res, 'Đã bàn giao đơn cho bên vận chuyển', { order: await scanOrderHandover(req.body?.code, req.user) }); }
  catch (error) { return handle(res, error, next); }
}
