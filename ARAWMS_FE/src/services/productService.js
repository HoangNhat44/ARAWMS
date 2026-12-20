/*
 * File: productService.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Gọi API danh mục sản phẩm, nhập Excel, SKU, nhập - xuất thành phẩm và ảnh/video sản phẩm.
 */
import api from './api';

export const productService = {
  // UC-030 - Xem danh sách sản phẩm
  list: () => api.get('/products'),
  // Nhập / xuất tồn kho thành phẩm cho một sản phẩm
  moveStock: (id, values) => api.post(`/products/${id}/stock`, values),
  // Chuyển trạng thái hoạt động (Active / Inactive) của sản phẩm
  toggleStatus: (id, isActive) => api.patch(`/products/${id}/toggle-status`, isActive !== undefined ? { isActive } : {}),
  // UC-062 - Tạo phiếu nhập thành phẩm nhiều SKU và kiểm tra trạng thái xác nhận
  bulkMoveStock: (values) => api.post('/products/bulk/documents', values),
  confirmationStatus: (values) => api.post('/products/bulk/confirmations/status', values),
  recentDocuments: () => api.get('/products/bulk/documents'),
  // UC-055 - Xem yêu cầu nhập thành phẩm từ Kỹ thuật may
  technicalRequests: () => api.get('/products/bulk/technical-requests'),
  // UC-063 - Xem tiến độ nhập kho thành phẩm
  inboundProgress: () => api.get('/products/bulk/inbound-progress'),
  // UC-065 - Phiếu xuất thành phẩm: xem, quét barcode, gỡ mã quét nhầm, xác nhận xuất
  outboundDocuments: () => api.get('/products/bulk/outbound-documents'),
  outboundDocumentDetail: (id) => api.get(`/products/bulk/outbound-documents/${id}`),
  // UC-065 - QR lệnh xuất thành phẩm: quản lý lấy để in; nhân viên quét để mở lệnh, mọi thao tác soạn / xuất gửi kèm QR đã quét
  outboundDocumentQr: (id) => api.get(`/products/bulk/outbound-documents/${id}/qr`),
  openOutboundByQr: (qrValue) => api.post('/products/bulk/outbound-documents/open-by-qr', { qrValue }),
  scanOutboundBarcode: (id, barcode, qrValue) => api.post(`/products/bulk/outbound-documents/${id}/scan`, { barcode, qrValue }),
  removeOutboundScan: (id, barcode, skuId, qrValue) => api.post(`/products/bulk/outbound-documents/${id}/remove-scan`, { barcode, skuId, qrValue }),
  confirmOutboundDispatch: (id, qrValue) => api.post(`/products/bulk/outbound-documents/${id}/confirm`, { qrValue }),
  // UC-061 - Phân bổ vị trí cho phiếu nhập thành phẩm đang chờ
  pendingReceipts: () => api.get('/products/bulk/documents/pending-allocation'),
  receiptDetail: (id) => api.get(`/products/bulk/documents/${id}`),
  // UC-061 - Danh sách ô kệ còn chỗ; warehouseType = 'DEFECT_QUARANTINE' để lấy ô của khu hàng lỗi (mặc định kho thành phẩm)
  binOptions: (skuIds, warehouseType) => api.get('/products/bulk/bin-options', { params: { skuIds: skuIds.join(','), ...(warehouseType ? { warehouseType } : {}) } }),
  allocateReceipt: (id, values) => api.post(`/products/bulk/documents/${id}/allocations`, values),
  // UC-057 - Lấy danh sách barcode của phiếu nhập để in tem
  documentBarcodes: (id) => api.get(`/products/bulk/documents/${id}/barcodes`),
  // UC-030, UC-033 - Trang chi tiết sản phẩm (kho thành phẩm): dữ liệu chỉ xem, tem in được tạo khi cần.
  detail: (id) => api.get(`/products/${id}/detail`),
  shelfStock: (id) => api.get(`/products/${id}/shelf-stock`),
  productReceipts: (id, params) => api.get(`/products/${id}/receipts`, { params }),
  productReceiptUnits: (id, documentId) => api.get(`/products/${id}/receipts/${documentId}/units`),
  productLabels: (id, barcodes) => api.post(`/products/${id}/labels`, { barcodes }),
  // UC-067 - Truy vết lịch sử của một barcode sản phẩm
  barcodeTimeline: (barcode) => api.get(`/products/units/${encodeURIComponent(barcode)}/timeline`),
  // UC-066 - Kho hàng lỗi: hàng chờ vào / đang nằm trong kho lỗi, và tạo phiếu xuất hàng lỗi kèm lý do.
  defectUnits: () => api.get('/products/defects'),
  defectOutbound: (values) => api.post('/products/defects/outbound', values),
  // UC-066 - Danh sách phiếu xuất hàng lỗi đã tạo
  defectOutboundTickets: () => api.get('/products/defects/outbound-tickets'),
  // Danh sách vị trí và tạo vị trí mới
  locations: () => api.get('/products/locations'),
  createLocation: (values) => api.post('/products/locations', values),
  // UC-029, UC-031, UC-032, UC-034, UC-035 - Nhóm API cấu hình sản phẩm dùng cho form cấu hình.
  // UC-029 - Thêm sản phẩm mới
  configure: (values) => api.post('/products/configuration/new', values),
  // Đồng bộ thao tác danh mục được lưu offline lên máy chủ
  syncCatalogOperation: (operation) => api.post('/products/configuration/sync', operation, { timeout: 12000 }),
  // UC-035 - Xem trước và nhập sản phẩm từ file Excel
  previewImport: (file) => api.post('/products/configuration/import/preview', file, {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, timeout: 180000,
  }),
  importExcel: (file) => api.post('/products/configuration/import', file, {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, timeout: 180000,
  }),
  // UC-030 - Lấy cấu hình hiện tại của sản phẩm
  getConfiguration: (id) => api.get(`/products/configuration/${id}`),
  // SKU đã ngừng bán nhưng vẫn còn tồn kho (ví dụ hàng hoàn được nhập lại).
  discontinuedStock: () => api.get('/products/configuration/discontinued-stock'),
  // UC-031 - Cập nhật thông tin sản phẩm
  updateConfiguration: (id, values) => api.patch(`/products/configuration/${id}`, values),
  // UC-032 - Thêm SKU (biến thể màu/size) cho sản phẩm
  addVariants: (id, variants) => api.post(`/products/configuration/${id}/variants`, { variants }),
  // UC-034 - Cập nhật giá bán của SKU
  updateSkuPrice: (id, skuId, retailPrice) => api.patch(`/products/configuration/${id}/variants/${skuId}`, { retailPrice }),
  // UC-029, UC-031 - Gửi tệp ảnh đại diện (kind = image) hoặc video (kind = video) của sản phẩm lên máy chủ.
  // Body là tệp thô (giữ nguyên định dạng) để backend kiểm tra rồi tải lên Cloudinary; header X-Catalog-File-Id và
  // X-Content-SHA256 là mã tệp và mã hash để máy chủ không lưu trùng và kiểm tra nội dung tệp.
  upload: (id, kind, file, fileId, sha256) => api.put(`/products/${id}/${kind}`, file, {
    headers: { 'Content-Type': file.type, ...(fileId ? { 'X-Catalog-File-Id': fileId, 'X-Content-SHA256': sha256 } : {}) },
    timeout: 180000,
  }),
  // UC-029, UC-031 - Gửi một ảnh phụ của sản phẩm lên máy chủ (cùng cách gửi như upload); ảnh được thêm vào danh sách ảnh phụ
  uploadAdditionalImage: (id, file, fileId, sha256) => api.post(`/products/${id}/additional-image`, file, {
    headers: { 'Content-Type': file.type, ...(fileId ? { 'X-Catalog-File-Id': fileId, 'X-Content-SHA256': sha256 } : {}) }, timeout: 180000,
  }),
};
