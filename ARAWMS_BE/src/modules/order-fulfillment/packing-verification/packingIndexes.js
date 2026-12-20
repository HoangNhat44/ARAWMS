/*
 * File: packingIndexes.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: Tạo các index cần cho nghiệp vụ đóng gói và mã QR.
 */
import SalesOrder from '../../../models/SalesOrder.model.js';
import PackingSession from '../../../models/PackingSession.js';
import PackingScanEvent from '../../../models/PackingScanEvent.js';
import ProductUnit from '../../../models/ProductUnit.js';

let initialization;

/** Tạo các unique index trước lần ghi đóng gói đầu tiên.
 * Dùng lại một promise khởi tạo để các request đồng thời dùng chung một lần thiết lập. */
export const ensurePackingIndexes = () => {
  if (!initialization) {
    initialization = Promise.all([
      SalesOrder, PackingSession, PackingScanEvent, ProductUnit,
    ].map((model) => model.createIndexes()));
  }
  return initialization;
};
