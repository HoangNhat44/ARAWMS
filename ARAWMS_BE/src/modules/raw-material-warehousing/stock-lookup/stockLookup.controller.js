/*
 * File: stockLookup.controller.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Các hàm xử lý HTTP của màn hình Xem tồn kho nguyên phụ liệu (gọi stockLookup.service.js).
 */
import { handle } from '../../warehouse-management/shared/warehouseHttp.js';
import { listMaterialStock, getMaterialStockDetail, getMaterialStockHistory } from './stockLookup.service.js';
import { getBarcodeTimeline } from './barcodeTimeline.service.js';

// UC-043, UC-015 - Danh sách tồn theo mã nguyên phụ liệu kèm thẻ tổng quan (dưới ngưỡng, hết hàng, tồn lâu, chờ lên kệ)
export const list = handle('Tồn kho nguyên phụ liệu', (req) => listMaterialStock(req.query));
// UC-043 - Chi tiết tồn của một mã: cuộn vải / lô phụ liệu và phân bổ theo ô kệ
export const detail = handle('Chi tiết tồn nguyên phụ liệu', (req) => getMaterialStockDetail(req.params.id));
// UC-043 - Lịch sử nhập – xuất của một mã
export const history = handle('Lịch sử nhập xuất nguyên phụ liệu', (req) => getMaterialStockHistory(req.params.id, req.query));
// UC-043 - Tra cứu barcode cây vải / lô phụ liệu: hiện trạng và dòng thời gian di chuyển, thay đổi trong kho
export const barcodeTimeline = handle('Dòng thời gian barcode nguyên phụ liệu', (req) => getBarcodeTimeline(req.params.barcode));
