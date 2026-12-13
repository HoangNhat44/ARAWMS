/*
 * File: stocktakeExpiry.service.js
 * Description: Automatically closes overdue stocktake sessions (dueAt <= now) as APPROVED_COMPLETED
 *              and unlocks frozen warehouse locations when no other active session locks them.
 */
import StocktakeSession from '../../models/StocktakeSession.model.js';
import WarehouseLocation from '../../models/WarehouseLocation.model.js';
import { publishRealtime } from './realtime.js';

const ACTIVE_STATUSES = ['WAITING', 'FROZEN_COUNTING'];

/**
 * Tự động kết thúc tất cả các đợt kiểm kê đang ở trạng thái WAITING / FROZEN_COUNTING
 * khi đã quá thời hạn (dueAt <= now) và mở khóa các vị trí kho liên quan nếu không còn phiên khác khóa.
 */
export async function autoCloseExpiredStocktakeSessions(now = new Date()) {
  const expired = await StocktakeSession.find({
    isDeleted: { $ne: true },
    status: { $in: ACTIVE_STATUSES },
    dueAt: { $ne: null, $lte: now },
  })
    .select('_id sessionCode warehouseType scopeLocationIds submissionInfo')
    .lean();

  if (!expired.length) return { closed: 0, sessionIds: [] };

  const closedIds = [];
  for (const s of expired) {
    const updateDoc = {
      status: 'APPROVED_COMPLETED',
    };
    if (!s.submissionInfo?.submittedAt) {
      updateDoc['submissionInfo.submittedAt'] = now;
      updateDoc['submissionInfo.note'] = s.submissionInfo?.note || 'Tự động kết thúc do quá thời hạn kiểm kê.';
    }

    const res = await StocktakeSession.updateOne(
      { _id: s._id, status: { $in: ACTIVE_STATUSES }, dueAt: { $lte: now } },
      { $set: updateDoc }
    );
    if (!res.modifiedCount) continue;

    closedIds.push(String(s._id));

    // Mở khóa các vị trí thuộc phạm vi phiên nếu không còn phiên kiểm kê nào khác đang hiệu lực trên cùng kho
    const otherActive = await StocktakeSession.exists({
      _id: { $ne: s._id },
      status: { $in: ACTIVE_STATUSES },
      isDeleted: { $ne: true },
      $or: [{ dueAt: null }, { dueAt: { $gt: now } }],
      ...(s.warehouseType !== 'ALL' ? { warehouseType: { $in: [s.warehouseType, 'ALL'] } } : {}),
    });

    if (!otherActive) {
      const unfreezeFilter = {
        isFrozenForStocktake: true,
        isDeleted: { $ne: true },
        ...(Array.isArray(s.scopeLocationIds) && s.scopeLocationIds.length > 0
          ? { _id: { $in: s.scopeLocationIds } }
          : s.warehouseType !== 'ALL'
            ? { warehouseType: s.warehouseType }
            : {}),
      };
      await WarehouseLocation.updateMany(unfreezeFilter, { $set: { isFrozenForStocktake: false } });
    }

    publishRealtime('stocktake:changed', {
      sessionId: String(s._id),
      sessionCode: s.sessionCode,
      status: 'APPROVED_COMPLETED',
      expired: true,
    });
  }

  return { closed: closedIds.length, sessionIds: closedIds };
}

/**
 * Kiểm tra một phiên kiểm kê có quá hạn chưa; nếu quá hạn thì tự động kết thúc và ném lỗi 409.
 */
export async function assertStocktakeNotExpired(sessionDoc) {
  if (!sessionDoc?.dueAt) return;
  const now = new Date();
  if (new Date(sessionDoc.dueAt) <= now) {
    await autoCloseExpiredStocktakeSessions(now);
    throw Object.assign(
      new Error('Đợt kiểm kê đã quá thời hạn kiểm kê và đã được kết thúc.'),
      { status: 409, code: 'STOCKTAKE_EXPIRED' }
    );
  }
}
