/*
 * File: bulkStock.controller.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Các hàm xử lý HTTP cho nhập kho thành phẩm, yêu cầu xuất hàng loạt, soạn hàng xuất và phân bổ ô kệ.
 * Đọc request, gọi bulkStock.service.js và trả về response chuẩn.
 */
import { handle, reply } from '../shared/warehouseHttp.js';
import { parseSkuIdList, parseConfirmationKey, parseScanBarcode, parseAllocationRequest,
  assertObjectId } from './bulkStock.validation.js';
import {
  listBinOptions, listTechnicalRequests, getConfirmationStatus, listInboundProgress, listOutboundDocuments,
  getOutboundDocument, scanOutboundBarcode, removeOutboundScan, confirmOutboundDispatch, listRecentDocuments,
  getDocumentBarcodes, listPendingAllocation, getDocumentProgress, confirmAllocation, createBulkDocument,
} from './bulkStock.service.js';

// Trả về dữ liệu kèm thông báo do service tạo ra
const withMessage = ({ message, data }) => reply(data, message);

// UC-061 - Lấy danh sách ô kệ còn chỗ cho các SKU
export const binOptions = handle('Ô kệ còn chỗ', (req) => {
  parseSkuIdList(req.query.skuIds);
  return listBinOptions();
});
// UC-055 - Xem yêu cầu nhập thành phẩm từ Kỹ thuật may
export const technicalRequests = handle('Lệnh nhập thành phẩm từ nhân viên kỹ thuật', () => listTechnicalRequests());
// UC-062 - Kiểm tra trạng thái một lần xác nhận nhập trước đó
export const confirmationStatus = handle('Trạng thái xác nhận', async (req) =>
  withMessage(await getConfirmationStatus(req.body, req.user, parseConfirmationKey(req.body))));
// UC-063 - Xem tiến độ nhập và xếp kệ
export const inboundProgress = handle('Tiến độ nhập và xếp kệ', () => listInboundProgress());

// UC-065 - Xem danh sách / chi tiết phiếu xuất thành phẩm
export const outboundDocuments = handle('Phiếu xuất kho thành phẩm', () => listOutboundDocuments());
export const outboundDocument = handle('Chi tiết yêu cầu xuất kho thành phẩm', (req) => getOutboundDocument(req.params.id));
// UC-065 - Quét barcode sản phẩm cho phiếu xuất
export const scanOutbound = handle('Đã quét', async (req) => {
  // Kiểm tra mã phiếu trước rồi mới kiểm tra barcode.
  assertObjectId(req.params.id, 'Mã yêu cầu không hợp lệ', 'INVALID_ID');
  return withMessage(await scanOutboundBarcode(req.params.id, parseScanBarcode(req.body)));
});
// UC-065 - Gỡ mã quét nhầm
export const removeOutbound = handle('Đã gỡ mã quét thành công', (req) =>
  removeOutboundScan(req.params.id, String(req.body?.barcode || '').trim(), String(req.body?.skuId || '').trim()));
// UC-065 - Xác nhận xuất kho và trừ tồn
export const confirmOutbound = handle('Đã xuất kho', async (req) => withMessage(await confirmOutboundDispatch(req.params.id, req.user)));

// Xem các phiếu kho gần đây
export const recentDocuments = handle('Phiếu kho gần đây', () => listRecentDocuments());
// UC-057 - Lấy tem barcode của phiếu nhập để in
export const documentBarcodes = handle('Tem sản phẩm của phiếu nhập', (req) => getDocumentBarcodes(req.params.id));
// UC-061 - Xem hàng chờ phân bổ vị trí và chi tiết tiến độ phiếu
export const pendingAllocation = handle('Hàng chờ phân bổ', () => listPendingAllocation());
export const documentProgress = handle('Chi tiết phiếu kho', (req) => getDocumentProgress(req.params.id));

// UC-061 - Phân bổ vị trí kệ (giữ chỗ chờ xếp)
export const createAllocation = handle('Đã giữ chỗ chờ xếp', async (req) => {
  const key = parseAllocationRequest(req.params.id, req.body);
  const { allocation, created } = await confirmAllocation(req.params.id, key, req.body, req.user);
  return created ? reply({ allocation }, 'Đã giữ chỗ chờ xếp', 201) : reply({ allocation }, 'Phân bổ đã được xác nhận');
});

// UC-062 - Xác nhận phiếu nhập kho thành phẩm (hoặc tạo phiếu xuất)
export const createDocument = handle('Đã nhập kho hàng loạt', async (req) => {
  const { document, created, direction } = await createBulkDocument(req.body, req.user);
  if (!created) return reply({ document }, 'Phiếu kho đã được xác nhận');
  return reply({ document }, direction === 'IN' ? 'Đã nhập kho hàng loạt' : 'Đã tạo yêu cầu xuất kho hàng loạt', 201);
});
