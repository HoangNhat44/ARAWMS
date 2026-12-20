/*
 * File: stocktakeExecution.service.js
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06
 * Description: Business logic for Garment Technician executing inventory stocktakes assigned by Warehouse Managers.
 * Implements two-step scanning: 1. Shelf/Rack Barcode -> 2. Product Barcode on that shelf.
 */
import mongoose from 'mongoose';
import StocktakeSession from '../../../models/StocktakeSession.model.js';
import StocktakeRecord from '../../../models/StocktakeRecord.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import ProductUnit from '../../../models/ProductUnit.js';
import FabricRoll from '../../../models/FabricRoll.model.js';
import MaterialStockLot from '../../../models/MaterialStockLot.model.js';
import Sku from '../../../models/Sku.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import { announceStocktakeStep, publishStocktakeChanged } from '../../inventory-auditing/stocktake-session/stocktakeNotice.service.js';
import { assertStocktakeNotExpired, autoCloseExpiredStocktakeSessions } from '../../../common/services/stocktakeExpiry.service.js';

// UC-071 - Báo cáo đã duyệt hoặc đã hủy thì khóa: không quét, sửa hay nộp lại được nữa.
const CLOSED_STATUSES = ['APPROVED_PENDING_ADJUSTMENT', 'APPROVED_COMPLETED', 'CANCELLED'];
const CLOSED_MESSAGE = 'Đợt kiểm kê này đã được duyệt hoặc đã hủy, không thể thay đổi';

const fail = (ok, message, code = 'INVALID_INPUT', status = 400) => {
  if (!ok) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    throw error;
  }
};

/**
 * List all stocktake sessions assigned to garment technician or available for counting
 */
export async function listAssignedSessions(user, query = {}) {
  await autoCloseExpiredStocktakeSessions();
  const filter = {
    isDeleted: { $ne: true },
  };

  if (query.status && query.status !== 'ALL') {
    filter.status = query.status;
  } else {
    // Default show sessions that are active or in review
    filter.status = { $in: ['WAITING', 'FROZEN_COUNTING', 'VARIANCE_REVIEW', 'APPROVED_PENDING_ADJUSTMENT', 'APPROVED_COMPLETED'] };
  }

  // If specific inspector is assigned, allow filtering, but in dev/general allow Garment Technicians to access
  const sessions = await StocktakeSession.find(filter)
    .sort({ scheduledAt: -1, createdAt: -1 })
    .populate('inspectorId', 'fullName employeeCode roleCode')
    .populate('approverId', 'fullName employeeCode roleCode')
    .populate('createdByManagerId', 'fullName employeeCode roleCode')
    .populate('scopeLocationIds', 'locationCode barcode zoneCode rackCode shelfCode warehouseType')
    .lean();

  return sessions;
}

/**
 * Get full session details along with counted records
 */
export async function getSessionDetails(sessionId) {
  fail(mongoose.isValidObjectId(sessionId), 'ID phiên kiểm kê không hợp lệ');

  const session = await StocktakeSession.findOne({ _id: sessionId, isDeleted: { $ne: true } })
    .populate('inspectorId', 'fullName employeeCode roleCode')
    .populate('approverId', 'fullName employeeCode roleCode')
    .populate('createdByManagerId', 'fullName employeeCode roleCode')
    .populate('scopeLocationIds', 'locationCode barcode zoneCode rackCode shelfCode warehouseType')
    .lean();

  fail(session, 'Không tìm thấy đợt kiểm kê', 'SESSION_NOT_FOUND', 404);

  const records = await StocktakeRecord.find({ sessionId, isDeleted: { $ne: true } })
    .populate('locationId', 'locationCode barcode zoneCode rackCode shelfCode')
    .populate({
      path: 'skuId',
      select: 'skuCode productName color size barcode unit price',
    })
    .populate({
      path: 'rawMaterialId',
      select: 'materialCode materialName unit color materialGroup',
    })
    .populate({
      path: 'fabricRollId',
      select: 'rollBarcode currentLengthMeters initialLengthMeters status',
    })
    .sort({ updatedAt: -1 })
    .lean();

  return { session, records };
}

/**
 * Step 1: Scan and verify shelf/rack barcode
 * Verifies whether location exists and belongs to the stocktake session scope.
 * Pre-populates/snapshots existing database inventory if not yet snapshotted.
 */
export async function verifyShelfLocation(sessionId, shelfBarcode) {
  fail(mongoose.isValidObjectId(sessionId), 'ID phiên kiểm kê không hợp lệ');
  const barcode = String(shelfBarcode || '').trim();
  fail(barcode, 'Vui lòng nhập hoặc quét mã kệ kho');

  const session = await StocktakeSession.findOne({ _id: sessionId, isDeleted: { $ne: true } });
  fail(session, 'Không tìm thấy đợt kiểm kê', 'SESSION_NOT_FOUND', 404);
  await assertStocktakeNotExpired(session);
  fail(
    !CLOSED_STATUSES.includes(session.status),
    CLOSED_MESSAGE,
    'SESSION_CLOSED',
    400
  );

  // Find location by barcode or locationCode
  const location = await WarehouseLocation.findOne({
    $or: [
      { barcode: barcode },
      { locationCode: barcode.toUpperCase() },
      { barcode: barcode.toUpperCase() },
    ],
    isDeleted: { $ne: true },
  }).lean();

  if (!location) {
    // Hay gặp: quét nhầm mã từng chiếc sản phẩm (ARA...) ở bước quét kệ. Chỉ rõ ô chứa để người kiểm quét đúng mã kệ.
    const unit = await ProductUnit.findOne({ barcode: barcode.toUpperCase() })
      .populate('warehouseId', 'locationCode barcode').select('warehouseId').lean();
    fail(!unit, unit?.warehouseId
      ? `"${barcode}" là mã sản phẩm, không phải mã kệ. Hãy quét mã kệ trước (sản phẩm này thuộc ô ${unit.warehouseId.locationCode}, mã kệ ${unit.warehouseId.barcode || unit.warehouseId.locationCode}), sau đó mới quét sản phẩm.`
      : `"${barcode}" là mã sản phẩm, không phải mã kệ. Hãy quét mã kệ trước, sau đó mới quét sản phẩm.`,
    'PRODUCT_BARCODE_AT_SHELF_STEP', 400);
  }
  fail(location, `Không tìm thấy vị trí / kệ nào khớp với mã "${barcode}"`, 'LOCATION_NOT_FOUND', 404);

  // Validate scope
  if (session.warehouseType !== 'ALL' && location.warehouseType !== session.warehouseType) {
    const locWarehouseName = location.warehouseType === 'RAW_MATERIAL' ? 'Kho Nguyên phụ liệu' : 'Kho Thành phẩm';
    const reqWarehouseName = session.warehouseType === 'RAW_MATERIAL' ? 'Kho Nguyên phụ liệu' : 'Kho Thành phẩm';
    fail(
      false,
      `Kệ ${location.locationCode} thuộc ${locWarehouseName}, nhưng phiên kiểm kê này áp dụng cho ${reqWarehouseName}.`,
      'LOCATION_OUT_OF_SCOPE',
      400
    );
  }

  if (session.scopeType === 'ZONE' && session.zoneCode) {
    fail(
      String(location.zoneCode).toUpperCase() === String(session.zoneCode).toUpperCase(),
      `Kệ ${location.locationCode} thuộc Khu ${location.zoneCode}, ngoài phạm vi kiểm kê Khu ${session.zoneCode}.`,
      'LOCATION_OUT_OF_SCOPE',
      400
    );
  }

  if (Array.isArray(session.scopeLocationIds) && session.scopeLocationIds.length > 0) {
    const isInScope = session.scopeLocationIds.some((locId) => String(locId) === String(location._id));
    fail(
      isInScope,
      `Kệ ${location.locationCode} không nằm trong danh sách các vị trí chỉ định của đợt kiểm kê này.`,
      'LOCATION_OUT_OF_SCOPE',
      400
    );
  }

  // If session was waiting, transition to counting
  if (session.status === 'WAITING') {
    session.status = 'FROZEN_COUNTING';
    await session.save();
    // Báo trang quản lý / dải thông báo nhân viên kho: phiên đã bắt đầu đếm (khóa đóng hàng nếu kho thành phẩm)
    publishStocktakeChanged(session, 'COUNTING_STARTED');
  }

  // Freeze location
  await WarehouseLocation.findByIdAndUpdate(location._id, { isFrozenForStocktake: true });

  // Check if records already exist for this location in this session
  let records = await StocktakeRecord.find({
    sessionId,
    locationId: location._id,
    isDeleted: { $ne: true },
  })
    .populate({
      path: 'skuId',
      select: 'skuCode productName color size barcode unit price',
    })
    .populate({
      path: 'rawMaterialId',
      select: 'materialCode materialName unit color materialGroup',
    })
    .populate({
      path: 'fabricRollId',
      select: 'rollBarcode currentLengthMeters initialLengthMeters status',
    })
    .lean();

  // If no records exist yet for this shelf, create snapshot from current inventory in database
  if (records.length === 0) {
    const newRecords = [];

    // Snapshot Finished Goods
    if (
      location.warehouseType === 'FINISHED_GOODS' ||
      location.warehouseType === 'DEFECT_QUARANTINE' ||
      session.warehouseType === 'ALL'
    ) {
      const productUnits = await ProductUnit.find({
        warehouseId: location._id,
        // UNAVAILABLE = đã đóng gói cho đơn (packedAt/packedOrderId), không còn nằm trên kệ dù warehouseId vẫn trỏ về ô;
        // đưa vào sẽ thành "thiếu" giả mà không ai tìm được để quét.
        inventoryStatus: { $in: ['AVAILABLE', 'DEFECTIVE'] },
      }).lean();

      for (const unit of productUnits) {
        newRecords.push({
          sessionId,
          locationId: location._id,
          itemType: 'SKU_BATCH',
          skuId: unit.skuId,
          batchId: unit.batchId,
          barcode: unit.barcode,
          systemSnapshotQty: 1,
          actualScannedQty: 0,
          varianceQty: -1,
        });
      }
    }

    // Snapshot Raw Materials
    if (location.warehouseType === 'RAW_MATERIAL' || session.warehouseType === 'ALL') {
      const rolls = await FabricRoll.find({
        locationId: location._id,
        status: { $in: ['IN_STOCK', 'AVAILABLE', 'REMNANT', 'PENDING_QC'] },
        isDeleted: { $ne: true },
      }).lean();

      for (const roll of rolls) {
        newRecords.push({
          sessionId,
          locationId: location._id,
          itemType: 'FABRIC_ROLL',
          fabricRollId: roll._id,
          rawMaterialId: roll.rawMaterialId,
          barcode: roll.rollBarcode,
          systemSnapshotQty: 1,
          actualScannedQty: 0,
          varianceQty: -1,
          fifoInboundTimestamp: roll.fifoInboundTimestamp,
        });
      }

      const lots = await MaterialStockLot.find({
        'allocations.locationId': location._id,
        isDeleted: { $ne: true },
      }).lean();

      for (const lot of lots) {
        const alloc = lot.allocations.find((a) => String(a.locationId) === String(location._id));
        const expectedQty = alloc ? (alloc.putawayQty || alloc.quantity || 0) : lot.currentQty;
        newRecords.push({
          sessionId,
          locationId: location._id,
          itemType: 'RAW_MATERIAL',
          rawMaterialId: lot.rawMaterialId,
          barcode: lot.lotBarcode,
          systemSnapshotQty: expectedQty,
          actualScannedQty: 0,
          varianceQty: -expectedQty,
          fifoInboundTimestamp: lot.fifoInboundTimestamp,
        });
      }
    }

    if (newRecords.length > 0) {
      await StocktakeRecord.insertMany(newRecords);
    }

    // Reload populated records
    records = await StocktakeRecord.find({
      sessionId,
      locationId: location._id,
      isDeleted: { $ne: true },
    })
      .populate({
        path: 'skuId',
        select: 'skuCode productName color size barcode unit price',
      })
      .populate({
        path: 'rawMaterialId',
        select: 'materialCode materialName unit color materialGroup',
      })
      .populate({
        path: 'fabricRollId',
        select: 'rollBarcode currentLengthMeters initialLengthMeters status',
      })
      .lean();
  }

  // Update total items expected in session
  const allRecords = await StocktakeRecord.find({ sessionId, isDeleted: { $ne: true } }).lean();
  const totalExpected = allRecords.reduce((sum, r) => sum + (r.systemSnapshotQty || 0), 0);
  await StocktakeSession.findByIdAndUpdate(sessionId, { totalItemsExpected: totalExpected });

  return {
    location,
    records,
  };
}

/**
 * Step 2: Scan product barcode on the active shelf
 * Increments scanned quantity, recalculates variance, or creates surprise item record if foreign to shelf.
 */
export async function recordScannedItem(sessionId, { locationId, barcode, qty = 1 }, user) {
  fail(mongoose.isValidObjectId(sessionId), 'ID phiên kiểm kê không hợp lệ');
  fail(mongoose.isValidObjectId(locationId), 'ID vị trí kệ không hợp lệ');
  const code = String(barcode || '').trim();
  fail(code, 'Mã barcode sản phẩm không hợp lệ');

  const session = await StocktakeSession.findOne({ _id: sessionId, isDeleted: { $ne: true } });
  fail(session, 'Không tìm thấy đợt kiểm kê', 'SESSION_NOT_FOUND', 404);
  await assertStocktakeNotExpired(session);
  fail(
    !CLOSED_STATUSES.includes(session.status),
    CLOSED_MESSAGE,
    'SESSION_CLOSED',
    400
  );

  let record = await StocktakeRecord.findOne({
    sessionId,
    locationId,
    barcode: code,
    isDeleted: { $ne: true },
  });

  let isNewItem = false;

  if (record) {
    record.actualScannedQty = (record.actualScannedQty || 0) + Number(qty);
    record.varianceQty = record.actualScannedQty - record.systemSnapshotQty;
    record.scannedByStaffId = user?._id;
    record.scannedAt = new Date();
    await record.save();
  } else {
    // Chặn quét nhầm mã vị trí kệ (LOC-...) vào bước quét hàng hóa
    const matchedLocation = await WarehouseLocation.findOne({
      $or: [{ barcode: code }, { locationCode: code.toUpperCase() }],
      isDeleted: { $ne: true },
    })
      .select('locationCode barcode')
      .lean();
    fail(
      !matchedLocation && !/^LOC-/i.test(code),
      `Mã "${code}" là mã vị trí kệ${matchedLocation ? ` (${matchedLocation.locationCode})` : ''}, không phải mã hàng hóa. Vui lòng chuyển sang Bước 1 để quét kệ này.`,
      'LOCATION_BARCODE_IN_ITEM_SCAN',
      400
    );

    // Barcode was not in this shelf's snapshot! Find what it is in database
    isNewItem = true;
    let itemType = null;
    let skuId = null;
    let fabricRollId = null;
    let rawMaterialId = null;
    let batchId = null;

    const unit = await ProductUnit.findOne({ barcode: code }).lean();
    if (unit) {
      itemType = 'SKU_BATCH';
      skuId = unit.skuId;
      batchId = unit.batchId;
    } else {
      const roll = await FabricRoll.findOne({ rollBarcode: code }).lean();
      if (roll) {
        itemType = 'FABRIC_ROLL';
        fabricRollId = roll._id;
        rawMaterialId = roll.rawMaterialId;
      } else {
        const lot = await MaterialStockLot.findOne({ lotBarcode: code }).lean();
        if (lot) {
          itemType = 'RAW_MATERIAL';
          rawMaterialId = lot.rawMaterialId;
        } else {
          const sku = await Sku.findOne({
            $or: [{ barcode: code }, { skuCode: code.toUpperCase() }],
          }).lean();
          if (sku) {
            itemType = 'SKU_BATCH';
            skuId = sku._id;
          }
        }
      }
    }

    fail(
      Boolean(itemType),
      `Không tìm thấy mã vạch "${code}" trong hệ thống (không khớp sản phẩm, cuộn vải hay lô nguyên phụ liệu nào).`,
      'UNKNOWN_BARCODE',
      404
    );

    if (session.warehouseType === 'RAW_MATERIAL') {
      fail(
        itemType !== 'SKU_BATCH',
        `Mã "${code}" là Thành phẩm, không thuộc phiên kiểm kê Kho Nguyên phụ liệu.`,
        'WAREHOUSE_TYPE_MISMATCH',
        400
      );
    } else if (session.warehouseType === 'FINISHED_GOODS') {
      fail(
        itemType === 'SKU_BATCH',
        `Mã "${code}" là Nguyên phụ liệu, không thuộc phiên kiểm kê Kho Thành phẩm.`,
        'WAREHOUSE_TYPE_MISMATCH',
        400
      );
    }

    record = await StocktakeRecord.create({
      sessionId,
      locationId,
      itemType,
      skuId,
      fabricRollId,
      rawMaterialId,
      batchId,
      barcode: code,
      systemSnapshotQty: 0,
      actualScannedQty: Number(qty),
      varianceQty: Number(qty),
      scannedByStaffId: user?._id,
      scannedAt: new Date(),
    });
  }

  // Load populated record
  const populatedRecord = await StocktakeRecord.findById(record._id)
    .populate({
      path: 'skuId',
      select: 'skuCode productName color size barcode unit price',
    })
    .populate({
      path: 'rawMaterialId',
      select: 'materialCode materialName unit color materialGroup',
    })
    .populate({
      path: 'fabricRollId',
      select: 'rollBarcode currentLengthMeters initialLengthMeters status',
    })
    .lean();

  // Load all records for this location to return fresh list
  const shelfRecords = await StocktakeRecord.find({
    sessionId,
    locationId,
    isDeleted: { $ne: true },
  })
    .populate({
      path: 'skuId',
      select: 'skuCode productName color size barcode unit price',
    })
    .populate({
      path: 'rawMaterialId',
      select: 'materialCode materialName unit color materialGroup',
    })
    .populate({
      path: 'fabricRollId',
      select: 'rollBarcode currentLengthMeters initialLengthMeters status',
    })
    .sort({ updatedAt: -1 })
    .lean();

  return {
    scannedRecord: populatedRecord,
    isNewItem,
    shelfRecords,
  };
}

/**
 * Manually update counted quantity for a record (e.g. if mis-scanned or editing count)
 */
export async function updateRecordQty(recordId, { actualScannedQty, damagedQty, conditionNote } = {}, user) {
  fail(mongoose.isValidObjectId(recordId), 'ID bản ghi không hợp lệ');
  const qty = Number(actualScannedQty);
  fail(!Number.isNaN(qty) && qty >= 0, 'Số lượng kiểm kê thực tế phải là số không âm');
  // Báo hỏng: số hỏng nằm trong số đã đếm (vd đếm 12, hỏng 2 vì để lâu) và bắt buộc mô tả tình trạng.
  const damaged = damagedQty === undefined || damagedQty === '' ? 0 : Number(damagedQty);
  fail(Number.isFinite(damaged) && damaged >= 0 && damaged <= qty, 'Số lượng hỏng phải từ 0 đến số lượng đã đếm');
  const note = typeof conditionNote === 'string' ? conditionNote.trim().slice(0, 500) : '';
  fail(!damaged || note.length >= 3, 'Ghi rõ tình trạng hàng hỏng (vd: ố vàng do để lâu)');

  const record = await StocktakeRecord.findById(recordId);
  fail(record, 'Không tìm thấy bản ghi kiểm kê', 'RECORD_NOT_FOUND', 404);
  const owningSession = await StocktakeSession.findOne({ _id: record.sessionId, isDeleted: { $ne: true } }).select('status dueAt').lean();
  fail(owningSession, 'Không tìm thấy đợt kiểm kê', 'SESSION_NOT_FOUND', 404);
  await assertStocktakeNotExpired(owningSession);
  fail(!CLOSED_STATUSES.includes(owningSession.status), CLOSED_MESSAGE, 'SESSION_CLOSED', 400);

  record.actualScannedQty = qty;
  record.varianceQty = qty - record.systemSnapshotQty;
  record.damagedQty = damaged;
  record.conditionNote = damaged ? note : '';
  record.scannedByStaffId = user?._id;
  record.scannedAt = new Date();
  await record.save();

  const updated = await StocktakeRecord.findById(recordId)
    .populate({
      path: 'skuId',
      select: 'skuCode productName color size barcode unit price',
    })
    .populate({
      path: 'rawMaterialId',
      select: 'materialCode materialName unit color materialGroup',
    })
    .populate({
      path: 'fabricRollId',
      select: 'rollBarcode currentLengthMeters initialLengthMeters status',
    })
    .lean();

  return updated;
}

/**
 * Submit stocktake count to Warehouse Manager for variance review
 */
export async function submitSessionCompletion(sessionId, user, body = {}) {
  fail(mongoose.isValidObjectId(sessionId), 'ID phiên kiểm kê không hợp lệ');

  const session = await StocktakeSession.findOne({ _id: sessionId, isDeleted: { $ne: true } });
  fail(session, 'Không tìm thấy đợt kiểm kê', 'SESSION_NOT_FOUND', 404);
  await assertStocktakeNotExpired(session);
  // Nộp lại báo cáo đã duyệt/đã trả về sẽ kéo nó về "Chờ duyệt" và mở lại quyết định đã chốt.
  fail(!CLOSED_STATUSES.includes(session.status), CLOSED_MESSAGE, 'SESSION_CLOSED', 400);

  const records = await StocktakeRecord.find({ sessionId, isDeleted: { $ne: true } }).lean();

  const totalItemsExpected = records.reduce((sum, r) => sum + (r.systemSnapshotQty || 0), 0);
  const totalActualScanned = records.reduce((sum, r) => sum + (r.actualScannedQty || 0), 0);
  const totalDiscrepancies = records.filter((r) => (r.actualScannedQty || 0) !== (r.systemSnapshotQty || 0)).length;
  const uncounted = records.filter((r) => !r.scannedAt).length;

  // Happy case (mọi dòng đã đếm và khớp) nộp thẳng; có lệch, sót dòng hoặc chưa ghi nhận gì thì phải ghi lý do.
  const damagedLines = records.filter((r) => (r.damagedQty || 0) > 0).length;
  const hasIssues = records.length === 0 || totalDiscrepancies > 0 || uncounted > 0 || damagedLines > 0;
  const note = typeof body.note === 'string' ? body.note.normalize('NFC').trim() : '';
  fail(note.length <= 1000, 'Ghi chú tối đa 1000 ký tự');
  fail(!hasIssues || note.length > 0,
    `Phiên có ${totalDiscrepancies} dòng lệch${uncounted ? `, ${uncounted} dòng chưa đếm` : ''}${damagedLines ? `, ${damagedLines} dòng có hàng hỏng` : ''}${records.length ? '' : ' (chưa ghi nhận dòng nào)'}. Vui lòng ghi lý do trước khi gửi.`,
    'SUBMISSION_NOTE_REQUIRED', 400);

  session.status = 'VARIANCE_REVIEW';
  session.totalItemsExpected = totalItemsExpected;
  session.totalDiscrepancyCount = totalDiscrepancies;
  session.submissionInfo = { submittedByUserId: user?._id, submittedAt: new Date(), hasIssues, note };
  await session.save();

  // Unfreeze locations associated with this session (including ITEM-scope sessions with empty scopeLocationIds)
  // only when no other WAITING/FROZEN_COUNTING stocktake session is active on the same warehouse
  const otherActiveSession = await StocktakeSession.exists({
    _id: { $ne: session._id },
    status: { $in: ['WAITING', 'FROZEN_COUNTING'] },
    ...(session.warehouseType !== 'ALL' ? { warehouseType: { $in: [session.warehouseType, 'ALL'] } } : {}),
    isDeleted: { $ne: true },
  });
  if (!otherActiveSession) {
    const unfreezeFilter = Array.isArray(session.scopeLocationIds) && session.scopeLocationIds.length > 0
      ? { _id: { $in: session.scopeLocationIds } }
      : {
          ...(session.warehouseType !== 'ALL' ? { warehouseType: session.warehouseType } : {}),
          isFrozenForStocktake: true,
        };
    await WarehouseLocation.updateMany(unfreezeFilter, { $set: { isFrozenForStocktake: false } });
  }

  announceStocktakeStep(session, 'SUBMITTED', user, { hasIssues, discrepancies: totalDiscrepancies });

  return {
    session,
    summary: {
      totalItemsExpected,
      totalActualScanned,
      totalDiscrepancies,
      totalRecords: records.length,
    },
  };
}

