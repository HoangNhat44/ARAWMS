/*
 * File: stockLookup.validation.js
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Hằng số và hàm đọc tham số lọc cho màn hình Xem tồn kho nguyên phụ liệu.
 */
import mongoose from 'mongoose';
import { requestError } from '../../warehouse-management/shared/warehouseHttp.js';

/** UC-043 - Trạng thái cuộn vải được coi là còn nằm trong kho (chưa cấp cắt, chưa hết, chưa trả NCC). */
export const ROLL_IN_WAREHOUSE = ['PENDING_QC', 'QC_PASSED', 'IN_STOCK', 'REMNANT_RETURNED', 'DEFECTIVE'];
/** UC-043 - Trạng thái lô phụ liệu còn nằm trong kho. */
export const LOT_IN_WAREHOUSE = ['PENDING_PUTAWAY', 'IN_STOCK', 'QUARANTINED'];
/** UC-043, UC-015 - Các tình trạng tồn dùng cho bộ lọc và nhãn màu. */
export const STOCK_STATUSES = [
  { value: 'OK', label: 'Đủ hàng' },
  { value: 'LOW', label: 'Dưới ngưỡng an toàn' },
  { value: 'OUT', label: 'Hết hàng' },
];
/** UC-043 - Giao dịch không làm thay đổi số tồn NPL (xếp kệ, giữ / nhả hàng), không cộng vào tổng nhập – xuất. */
export const NON_STOCK_TRANSACTIONS = ['INBOUND_PUTAWAY', 'ORDER_RESERVE', 'ORDER_CANCEL_RELEASE'];
/** UC-043 - Tên nghiệp vụ hiển thị cho từng loại giao dịch trong lịch sử nhập – xuất. */
export const TRANSACTION_LABELS = {
  INBOUND_RECEIPT: 'Nhập kho từ phiếu nhập', INBOUND_PUTAWAY: 'Xếp lên kệ', OUTBOUND_ISSUE_CUTTING: 'Xuất cấp xưởng cắt',
  REMNANT_RETURN_PUTAWAY: 'Vải thừa trả về kho', DEFECT_QUARANTINE: 'Nhập khu hàng lỗi', DEFECT_DISPOSAL: 'Xuất hủy hàng lỗi',
  SUPPLIER_RETURN_OUTBOUND: 'Trả nhà cung cấp', STOCKTAKE_ADJUSTMENT: 'Điều chỉnh sau kiểm kê', MANUAL_INBOUND: 'Nhập thủ công',
  MANUAL_OUTBOUND: 'Xuất thủ công',
};

const TYPES = ['FABRIC', 'AUXILIARY'];
const FLAGS = ['belowSafety', 'outOfStock', 'aging', 'pendingPutaway'];
// Đọc một tham số chuỗi đã cắt khoảng trắng; giá trị rỗng coi như không lọc
const text = (value, max = 100) => String(value ?? '').trim().slice(0, max);
// Đọc số nguyên dương trong khoảng cho phép, sai định dạng thì dùng giá trị mặc định
const positive = (value, fallback, max) => {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? Math.min(number, max) : fallback;
};
// Chỉ chấp nhận giá trị nằm trong danh sách cho phép
const oneOf = (value, allowed, label) => {
  const raw = text(value);
  if (!raw) return '';
  if (!allowed.includes(raw)) throw requestError(`${label} không hợp lệ.`, 'INVALID_FILTER', 400);
  return raw;
};

/**
 * UC-043 - Đọc bộ lọc danh sách tồn: từ khóa, loại, danh mục, nhà cung cấp, tình trạng tồn,
 * đang dùng / ngừng dùng, thẻ tổng quan đang chọn, phân trang (all=1 để lấy toàn bộ khi xuất Excel).
 */
export function parseListQuery(query) {
  const supplierId = text(query.supplierId);
  if (supplierId && !mongoose.isValidObjectId(supplierId)) throw requestError('Nhà cung cấp không hợp lệ.', 'INVALID_FILTER', 400);
  return {
    search: text(query.search),
    materialType: oneOf(query.materialType, TYPES, 'Loại nguyên phụ liệu'),
    category: text(query.category, 60).toUpperCase(),
    supplierId,
    stockStatus: oneOf(query.stockStatus, STOCK_STATUSES.map((status) => status.value), 'Tình trạng tồn'),
    active: oneOf(query.active, ['active', 'inactive', 'all'], 'Trạng thái sử dụng') || 'active',
    flag: oneOf(query.flag, FLAGS, 'Nhóm cảnh báo'),
    all: ['1', 'true'].includes(text(query.all)),
    page: positive(query.page, 1, 100000),
    limit: positive(query.limit, 20, 200),
  };
}

// Đọc ngày dạng YYYY-MM-DD theo giờ Việt Nam; `endOfDay` lấy mốc đầu ngày hôm sau để lọc nửa mở
const vnDate = (value, label, endOfDay = false) => {
  const raw = text(value, 10);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw requestError(`${label} không hợp lệ.`, 'INVALID_DATE', 400);
  const date = new Date(`${raw}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) throw requestError(`${label} không hợp lệ.`, 'INVALID_DATE', 400);
  return endOfDay ? new Date(date.getTime() + 24 * 60 * 60 * 1000) : date;
};

/** UC-043 - Đọc khoảng ngày và phân trang cho lịch sử nhập – xuất của một mã. */
export function parseHistoryQuery(query) {
  const from = vnDate(query.from, 'Từ ngày');
  const to = vnDate(query.to, 'Đến ngày', true);
  if (from && to && from >= to) throw requestError('Từ ngày phải trước hoặc bằng đến ngày.', 'INVALID_DATE', 400);
  return { from, to, page: positive(query.page, 1, 100000), limit: positive(query.limit, 20, 100) };
}
