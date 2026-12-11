/*
 * File: product.controller.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Các hàm xử lý HTTP của danh mục kho thành phẩm: danh sách tồn, vị trí nhận hàng, xuất một SKU,
 * ảnh/video sản phẩm, trang chi tiết sản phẩm và tra cứu barcode.
 */
import { sendSuccess } from '../../../common/utils/responseHandler.js';
import { handle, reply, sendKnownError } from '../shared/warehouseHttp.js';
import { parseLocationInput, parseStockMovement, parseMediaUpload } from './product.validation.js';
import { listReceivingLocations, createReceivingLocation, listProductsWithStock, issueSkuStock,
  saveProductMedia, toggleProductStatus } from './product.service.js';
import { getProductDetail, getShelfStock, listProductReceipts, getReceiptUnits,
  renderProductLabels } from './productDetail.service.js';
import { getBarcodeTimeline } from './barcodeTracking.service.js';

// Lấy danh sách vị trí nhận hàng của kho thành phẩm
export const locations = handle('Vị trí kho thành phẩm', () => listReceivingLocations());
// Tạo vị trí nhận hàng mới
export const createLocation = handle('Đã tạo vị trí kho', (req) => createReceivingLocation(parseLocationInput(req.body)),
  { status: 201 });
// UC-030 - Xem danh sách sản phẩm kèm tồn kho
export const products = handle('Danh sách kho thành phẩm', () => listProductsWithStock());

// Nhập / xuất tồn cho một SKU thành phẩm
export const issueStock = handle('Đã xuất kho', async (req) => {
  const movement = parseStockMovement(req.params.id, req.body);
  return reply(await issueSkuStock(req.params.id, movement, req.user), movement.direction === 'IN' ? 'Đã nhập kho' : 'Đã xuất kho');
}, { duplicate: { message: 'Mã SKU đã tồn tại', code: 'DUPLICATE_SKU' } });

/** UC-029, UC-031 - Nhận tệp ảnh / video / ảnh phụ của sản phẩm: kiểm tra header (parseMediaUpload) rồi chuyển
 * luồng tệp thô cho saveProductMedia tải lên Cloudinary; trả về sản phẩm đã có URL mới. */
export const uploadMedia = async (req, res, next) => {
  try {
    const upload = parseMediaUpload(req.params, req.headers);
    const { product, alreadySaved } = await saveProductMedia(upload, req, req.user);
    return sendSuccess(res, alreadySaved ? 'Tệp đã được lưu' : 'Đã lưu tệp sản phẩm', { product });
  } catch (error) {
    if (!(error.expected && sendKnownError(error, res))) next(error);
  }
};

// Trang chi tiết sản phẩm và tra cứu barcode: chỉ xem, nhân viên kho cũng dùng được.
// UC-067 - Truy vết lịch sử barcode
export const barcodeTimeline = handle('Hành trình barcode', (req) => getBarcodeTimeline(req.params.barcode));
// UC-030, UC-033 - Xem chi tiết sản phẩm và SKU
export const productDetail = handle('Chi tiết sản phẩm', (req) => getProductDetail(req.params.id));
// UC-083 - Xem hàng đang trên kệ (tồn theo từng ô)
export const shelfStock = handle('Hàng đang trên kệ', (req) => getShelfStock(req.params.id));
// Xem các phiếu nhập đã xác nhận của sản phẩm
export const productReceipts = handle('Phiếu nhập đã xác nhận', (req) =>
  listProductReceipts(req.params.id, { page: req.query.page, limit: req.query.limit }));
// Xem barcode của sản phẩm trong một phiếu nhập
export const receiptUnits = handle('Barcode của sản phẩm trong phiếu', (req) =>
  getReceiptUnits(req.params.id, req.params.documentId));
// Tạo dữ liệu tem barcode sản phẩm để in
export const productLabels = handle('Tem barcode', (req) => renderProductLabels(req.params.id, req.body?.barcodes));
// Đổi trạng thái hoạt động (Active / Inactive) của sản phẩm
export const toggleStatus = handle('Đã cập nhật trạng thái sản phẩm', async (req) => {
  const result = await toggleProductStatus(req.params.id, req.body);
  return reply(
    result,
    result.product.isActive
      ? `Đã kích hoạt hoạt động cho sản phẩm "${result.product.productName}"`
      : `Đã chuyển sản phẩm "${result.product.productName}" sang Ngừng hoạt động`
  );
});
