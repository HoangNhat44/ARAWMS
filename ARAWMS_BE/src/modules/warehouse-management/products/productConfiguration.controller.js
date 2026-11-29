/*
 * File: productConfiguration.controller.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Các hàm xử lý HTTP cho cấu hình sản phẩm: đọc request, gọi productConfiguration.service.js
 * và trả về response chuẩn. Quy tắc nghiệp vụ nằm ở service, kiểm tra dữ liệu đầu vào nằm ở file validation.
 */
import { sendError, sendSuccess } from '../../../common/utils/responseHandler.js';
import { handle, reply, sendKnownError } from '../shared/warehouseHttp.js';
import { assertExcelBuffer, assertSkuPriceRequest } from './productConfiguration.validation.js';
import {
  syncCatalogOperation, inspectProductWorkbook, importProductWorkbook, createConfiguredProduct, listDiscontinuedStock,
  getProductConfiguration, updateProductDetails, addVariants, updateSkuPrice,
} from './productConfiguration.service.js';

// Bảng chuyển mã lỗi nghiệp vụ sang HTTP status
const productErrors = {
  duplicate: { message: 'Mã sản phẩm hoặc biến thể đã tồn tại', code: 'DUPLICATE_PRODUCT_OR_VARIANT' },
};

// Đồng bộ một thao tác danh mục được lưu offline từ client
export const syncOperation = handle('Đã đồng bộ', async (req) => {
  const { result, status } = await syncCatalogOperation(req.body, req.user);
  return reply(result, 'Đã đồng bộ', status);
}, productErrors);

/** UC-035 - Xem trước: báo lỗi dữ liệu và trùng lặp mà không ghi DB; nhập thật: lưu toàn bộ file hoặc không lưu gì. */
const excelHandler = (preview) => async (req, res, next) => {
  try {
    assertExcelBuffer(req.body);
    if (preview) return sendSuccess(res, 'Kết quả kiểm tra file Excel', (await inspectProductWorkbook(req.body)).summary);
    return sendSuccess(res, 'Đã import sản phẩm và biến thể', await importProductWorkbook(req.body), 201);
  } catch (error) {
    if (['INVALID_EXCEL_FILE', 'INVALID_EXCEL_DATA'].includes(error.code)) return sendKnownError(error, res);
    if (error.status === 400) return sendError(res, error.message, { code: 'INVALID_EXCEL_FILE' }, 400);
    if (error.code === 11000) return sendError(res, 'Mã sản phẩm, mã mẫu mã hoặc mã vạch đã tồn tại; chưa import sản phẩm nào',
      { code: 'DUPLICATE_PRODUCT_OR_VARIANT' }, 409);
    if (/zip|xlsx|workbook|archive/i.test(error.message)) return sendError(res, 'Không đọc được file Excel', { code: 'INVALID_EXCEL_FILE' }, 400);
    next(error);
  }
};
export const previewImport = excelHandler(true);
export const commitImport = excelHandler(false);

// UC-029 - Thêm sản phẩm mới
export const createProduct = handle('Đã cấu hình sản phẩm', async (req) => {
  const { product, skus, created } = await createConfiguredProduct(req.body);
  return created ? reply({ product, skus }, 'Đã cấu hình sản phẩm', 201) : reply({ product, skus }, 'Sản phẩm đã được tạo');
}, productErrors);

// Danh sách SKU ngừng bán nhưng còn tồn
export const discontinuedStock = handle('SKU ngừng bán còn tồn', () => listDiscontinuedStock());

// UC-030 - Xem cấu hình sản phẩm
export const productConfiguration = handle('Cấu hình sản phẩm', (req) => getProductConfiguration(req.params.id));

// UC-031 - Cập nhật thông tin sản phẩm
export const updateProduct = handle('Đã cập nhật thông tin sản phẩm',
  (req) => updateProductDetails(req.params.id, req.body), productErrors);

// UC-032 - Thêm SKU (biến thể) cho sản phẩm
export const createVariants = handle('Đã thêm biến thể', (req) => addVariants(req.params.id, req.body),
  { ...productErrors, status: 201 });

// UC-034 - Cập nhật giá bán của SKU
export const updateVariantPrice = handle('Đã cập nhật giá SKU', (req) => {
  assertSkuPriceRequest(req.params.id, req.params.skuId, req.body);
  return updateSkuPrice(req.params.id, req.params.skuId, req.body.retailPrice);
});
