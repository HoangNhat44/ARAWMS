/*
 * File: stocktakeReview.service.js
 * Author: Duy Anh
 * Date: 2026-11-20
 * Mô tả: UC-073, UC-074 - Quản lý kho xem chi tiết báo cáo kiểm kê và duyệt báo cáo (kể cả khi còn lệch / chưa đếm đủ).
 * Vượt ngưỡng, còn dòng chưa đếm hoặc thiếu đơn giá không chặn duyệt; các vấn đề này được lưu vào approvalInfo.
 */
import StocktakeSession from '../../../models/StocktakeSession.model.js';
import StocktakeRecord from '../../../models/StocktakeRecord.model.js';
import InventoryTransaction from '../../../models/InventoryTransaction.model.js';
import { objectFields, versionField, objectId } from '../../../common/utils/ownerValidation.js';
import { ownerTransaction, ownerAudit } from '../../../common/utils/ownerOperation.js';
import { httpError } from '../../../common/utils/httpError.js';
import { reportData } from '../stock-adjustment/stockAdjustment.service.js';
import { planSession } from './stocktakeAdjustment.service.js';
import { announceStocktakeStep } from './stocktakeNotice.service.js';

/** Lý do duyệt: chỉ cần có nội dung (không giới hạn tối thiểu), cho phép xuống dòng.
 * Ký tự điều khiển khác (ngoài xuống dòng, tab) bị loại bỏ thay vì báo lỗi. */
const reasonField = (value, label, max) => {
  const text = typeof value === 'string'
    ? value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '').trim() : '';
  if (!text) throw httpError(400, `Nhập ${label.toLowerCase()}.`);
  return text.slice(0, max);
};

const active = { isDeleted: { $ne: true } };
// Kiểm kê có cần Chủ cửa hàng duyệt không (chênh lệch lớn)
const ownerRequiredFor = (stocktake, summary) => !summary || summary.requiresOwner
  || stocktake.approvalInfo?.approvalLevelRequired === 'MAJOR_OWNER';
// Mọi dòng đã được đếm chưa; báo cáo có còn mới nhất (chưa bị sửa từ lúc mở) không
const fullyCounted = (rows) => rows.length > 0 && rows.every((row) => row.scannedAt);
const assertFresh = (stocktake, input, hash) => {
  if ((stocktake.approvalRevision || 0) !== input.expectedVersion || (hash && input.reportHash !== hash)) {
    throw httpError(409, 'Báo cáo đã thay đổi. Cần tải lại và kiểm tra trước khi xử lý.');
  }
};

// Tên hiển thị của mặt hàng trong một dòng kiểm kê
const itemName = (record) => {
  if (record.skuId) return [record.skuId.skuCode, record.skuId.productName, record.skuId.color, record.skuId.size].filter(Boolean).join(' · ');
  if (record.rawMaterialId) return [record.rawMaterialId.materialCode, record.rawMaterialId.materialName, record.rawMaterialId.color].filter(Boolean).join(' · ');
  if (record.fabricRollId) return `Cuộn vải ${record.fabricRollId.rollBarcode || ''}`.trim();
  return '';
};

// UC-073 - Xem báo cáo chênh lệch kiểm kê của một phiên
export async function stocktakeReport(id) {
  objectId(id);
  const report = await reportData(id, null, { requireCost: false });
  const [stocktake, records] = await Promise.all([
    StocktakeSession.findById(id)
      .populate('inspectorId approverId createdByManagerId approvalInfo.approvedByUserId adjustmentInfo.adjustedByUserId', 'fullName employeeCode roleCode')
      .lean(),
    StocktakeRecord.find({ sessionId: id, ...active })
      .populate('locationId', 'locationCode zoneCode rackCode')
      .populate('skuId', 'skuCode productName color size')
      .populate('rawMaterialId', 'materialCode materialName color unit imageUrl images')
      .populate('fabricRollId', 'rollBarcode')
      .lean(),
  ]);
  const plans = new Map((await planSession(records)).map(({ record, plan }) => [String(record._id), plan]));
  const extra = new Map(records.map((record) => [String(record._id), {
    locationCode: record.locationId?.locationCode || '', itemName: itemName(record), unit: record.rawMaterialId?.unit || '',
    conditionNote: record.conditionNote || '', adjustment: record.adjustment?.action ? record.adjustment : null,
    plan: plans.get(String(record._id)) }]));
  const rows = report.records.map((row) => ({ ...row, ...extra.get(row.id) }));
  const ownerRequired = ownerRequiredFor(stocktake, report.summary);
  const reviewable = stocktake.status === 'VARIANCE_REVIEW' && !stocktake.approvalInfo?.approvedAt;
  return { stocktake: { ...stocktake, id: String(stocktake._id) }, records: rows, summary: report.summary,
    missingCost: report.missingCost, reportHash: report.reportHash, thresholds: report.thresholds,
    ownerRequired, counted: fullyCounted(rows),
    uncountedCount: rows.filter((row) => !row.scannedAt).length,
    // Quản lý kho được duyệt mọi báo cáo đang chờ duyệt; vượt ngưỡng / chưa đếm đủ chỉ là cảnh báo và được ghi lại khi duyệt.
    canApprove: reviewable,
    canAdjust: stocktake.status === 'APPROVED_PENDING_ADJUSTMENT' };
}

// UC-074 - Quản lý kho duyệt báo cáo kiểm kê (chưa đổi tồn, chờ điều chỉnh)
export async function approveStocktakeByManager(req) {
  objectId(req.params.id);
  const body = req.body || {};
  objectFields(body, ['expectedVersion', 'reportHash', 'adjustmentReason']);
  if (typeof body.reportHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.reportHash)) throw httpError(400, 'Cần mở lại báo cáo kiểm kê trước khi duyệt.');
  const input = { expectedVersion: versionField(body.expectedVersion), reportHash: body.reportHash,
    adjustmentReason: reasonField(body.adjustmentReason, 'Lý do duyệt', 2000) };
  const result = await ownerTransaction(async (session) => {
    const { stocktake, records, summary, missingCost, reportHash } = await reportData(req.params.id, session, { requireCost: false });
    if (stocktake.status !== 'VARIANCE_REVIEW' || stocktake.approvalInfo?.approvedAt) throw httpError(409, 'Phiên không còn ở trạng thái chờ duyệt.');
    assertFresh(stocktake, input, reportHash);
    // Không chặn khi lệch vượt ngưỡng, còn dòng chưa đếm (tính là thiếu) hay thiếu đơn giá; ghi rõ các vấn đề này vào phần duyệt.
    const uncountedCount = records.filter((row) => !row.scannedAt).length;
    if (await InventoryTransaction.exists({ referenceId: stocktake._id, transactionType: 'STOCKTAKE_ADJUSTMENT', ...active }).session(session)) {
      throw httpError(409, 'Phiên đã có bút toán điều chỉnh. Cần đối soát trước khi duyệt.');
    }
    const before = { status: stocktake.status, approvalInfo: stocktake.approvalInfo };
    // GBR-18: duyệt chưa phải ghi sổ; tồn kho chỉ đổi khi thực hiện điều chỉnh.
    stocktake.status = 'APPROVED_PENDING_ADJUSTMENT';
    stocktake.approvalRevision = input.expectedVersion + 1;
    stocktake.approvalInfo = { approvalLevelRequired: 'MINOR_MANAGER', approvedByUserId: req.user._id, approvedAt: new Date(),
      adjustmentReason: input.adjustmentReason, approvedReportHash: reportHash,
      exceededThreshold: ownerRequiredFor(stocktake, summary), uncountedCount, missingCost };
    await stocktake.save({ session });
    await ownerAudit(req, session, 'Inventory Auditing', 'Stocktake Review', 'MANAGER_APPROVE_INVENTORY_VARIANCE',
      { collection: 'stocktake_sessions', id: stocktake._id, code: stocktake.sessionCode }, before,
      { status: stocktake.status, approvalInfo: stocktake.approvalInfo, summary });
    return { stocktake, summary };
  });
  announceStocktakeStep(result.stocktake, 'APPROVED', req.user);
  return result;
}
