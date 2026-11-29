/*
 * File: defectWarehouse.controller.js
 * Author: Duy Anh
 * Date: 2026-11-19
 * Mô tả: Các hàm xử lý HTTP của kho hàng lỗi thành phẩm: xem danh sách hàng lỗi và tạo phiếu xuất hàng lỗi
 * kèm loại lý do (UC-066). Quy tắc nghiệp vụ nằm trong defectWarehouse.service.js.
 */
import { handle, requestError } from '../shared/warehouseHttp.js';
import { listDefectUnits, listDefectOutboundTickets, takeOutDefectUnits } from './defectWarehouse.service.js';

/** Kiểm tra body phiếu xuất hàng lỗi: 1-500 barcode không trùng và lý do dài 1-500 ký tự. */
const parseDefectOutbound = (body) => {
  const reason = String(body?.reason ?? '').trim();
  if (!reason) throw requestError('Vui lòng nhập lý do xuất hàng lỗi', 'REASON_REQUIRED');
  if (reason.length > 500) throw requestError('Lý do xuất tối đa 500 ký tự', 'REASON_TOO_LONG');
  const barcodes = Array.isArray(body?.barcodes)
    ? [...new Set(body.barcodes.map((value) => String(value ?? '').trim()).filter(Boolean))] : [];
  if (!barcodes.length) throw requestError('Chưa quét tem hàng lỗi nào', 'BARCODES_REQUIRED');
  if (barcodes.length > 500) throw requestError('Mỗi lần xuất tối đa 500 chiếc', 'TOO_MANY_BARCODES');
  if (barcodes.some((barcode) => !/^[A-Za-z0-9_-]{3,128}$/.test(barcode))) throw requestError('Tem không hợp lệ', 'INVALID_BARCODE');
  return { barcodes, reason };
};

// UC-066 - Xem danh sách hàng lỗi
export const defectUnits = handle('Kho hàng lỗi', () => listDefectUnits());
// UC-066 - Xem danh sách phiếu xuất hàng lỗi đã tạo
export const defectOutboundTickets = handle('Phiếu xuất hàng lỗi', () => listDefectOutboundTickets());
// UC-066 - Tạo phiếu xuất hàng lỗi (trả xưởng sửa hoặc hủy)
export const defectOutbound = handle('Đã xuất hàng lỗi', (req) => takeOutDefectUnits(parseDefectOutbound(req.body), req.user),
  { status: 201, conflict: { message: 'Hàng lỗi vừa được thay đổi, hãy thử lại', code: 'DEFECT_OUTBOUND_CONFLICT' } });
