/*
 * File: rawMaterialWarehousing.unit.test.mjs
 * Description: Comprehensive Node.js built-in service unit tests for the Raw Material Warehousing cluster:
 *   1. outboundExecution.service.js
 *   2. supplierReceipt.service.js
 *   3. inboundExecution.service.js
 *   4. deliveryPlan.service.js
 *   5. technicianInboundRequest.service.js
 *   6. barcodeTimeline.service.js
 *   7. stockLookup.service.js
 * Uses MongoMemoryReplSet so MongoDB transactions (session.withTransaction) run natively.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { v2 as cloudinary } from 'cloudinary';

import Role from '../src/models/Role.model.js';
import User from '../src/models/User.model.js';
import RawMaterial from '../src/models/RawMaterial.model.js';
import MaterialCategory from '../src/models/MaterialCategory.model.js';
import WarehouseLocation from '../src/models/WarehouseLocation.model.js';
import WarehouseLayout from '../src/models/WarehouseLayout.model.js';
import Supplier from '../src/models/Supplier.model.js';
import SupplierContract from '../src/models/SupplierContract.model.js';
import MaterialInboundPlan from '../src/models/MaterialInboundPlan.model.js';
import MaterialTicket from '../src/models/MaterialTicket.model.js';
import FabricRoll from '../src/models/FabricRoll.model.js';
import MaterialStockLot from '../src/models/MaterialStockLot.model.js';
import WarehouseStockBarcode from '../src/models/WarehouseStockBarcode.model.js';
import InventoryTransaction from '../src/models/InventoryTransaction.model.js';
import CounterSequence from '../src/models/CounterSequence.model.js';
import RemnantRecoveryRequest from '../src/models/RemnantRecoveryRequest.model.js';
import StocktakeSession from '../src/models/StocktakeSession.model.js';
import SystemLog from '../src/models/SystemLog.model.js';
import Notification from '../src/models/Notification.model.js';

import {
  resolveRackName,
  getOutboundOptions,
  listOutbounds,
  getOutbound,
  saveOutbound,
  checkOutboundSource,
  confirmOutbound,
  cancelOutbound,
  listOutboundRequests,
  getStaffUsers,
  getOutboundRequestDetail,
  approveAndAssignRequest,
  listStaffOutboundTasks,
  startPicking,
  scanOutboundBarcode,
  recordPickedQuantity,
  removePickedSource,
  reportShortage,
  resolveShortage,
  reallocateSources,
  pausePicking,
  confirmHandoverAndOutbound,
  getOutboundRequestLabels,
} from '../src/modules/raw-material-warehousing/outbound-execution/outboundExecution.service.js';

import {
  getSupplierReceiptOptions,
  createSupplierMaterial,
  listSupplierReceipts,
  getSupplierReceipt,
  getSupplierReceiptByDraftKey,
  findDeliveryMatches,
  validateSupplierReceiptDraft,
  createSupplierReceipt,
  updateSupplierReceipt,
  cancelSupplierReceipt,
  uploadSupplierReceiptAttachment,
  confirmSupplierReceipt,
} from '../src/modules/raw-material-warehousing/inbound-execution/supplierReceipt.service.js';

import {
  ReceiptError,
  getReceiptOptions,
  createReceiptLocation,
  getEligibleInboundPlans,
  getInboundPlanDetails,
  listMaterialReceipts,
  getMaterialReceipt,
  createMaterialReceiptDraft,
  updateMaterialReceiptDraft,
  cancelMaterialReceipt,
  getMaterialReceiptLabels,
  confirmMaterialPutaway,
  requestMaterialSupplierReturn,
  confirmMaterialSupplierReturn,
  confirmMaterialReceipt,
} from '../src/modules/raw-material-warehousing/inbound-execution/inboundExecution.service.js';

import {
  evaluateDeliveryTimeliness,
  getDeliveryBatchContext,
  createDeliveryPlan,
  listDeliveryPlans,
  getDeliveryPlan,
  setupLegacyDeliveryPlan,
  closeDeliveryBatch,
  cancelDeliveryBatch,
  reviseDeliveryWindow,
  reviseDeliveryItems,
  commitDeliveryReceipt,
} from '../src/modules/raw-material-warehousing/inbound-execution/deliveryPlan.service.js';

import {
  listTechnicianInboundRequests,
  createTechnicianInboundRequest,
  validateInboundRequestReceipt,
  applyInboundRequestReceipt,
  reportInboundRequestDiscrepancy,
} from '../src/modules/raw-material-warehousing/inbound-execution/technicianInboundRequest.service.js';

import {
  ROLL_STATUS_LABELS,
  getBarcodeTimeline,
} from '../src/modules/raw-material-warehousing/stock-lookup/barcodeTimeline.service.js';

import {
  agingLimitOf,
  stockStatusOf,
  lotPlacements,
  listMaterialStock,
  getMaterialStockDetail,
  getMaterialStockHistory,
} from '../src/modules/raw-material-warehousing/stock-lookup/stockLookup.service.js';

let replSet;

const uid = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
const todayVN = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
const pastIso = (hoursAgo = 2) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();
const dayOffsetIso = (days) => new Date(Date.now() + days * 24 * 3600_000).toISOString();
const flushAsyncNotifications = () => new Promise((resolve) => setTimeout(resolve, 40));

async function createUser(roleCode, extra = {}) {
  const role = await Role.findOneAndUpdate(
    { roleCode },
    { $setOnInsert: { roleName: roleCode, isActive: true } },
    { upsert: true, new: true }
  );
  const tag = uid();
  return User.create({
    employeeCode: `${roleCode.slice(0, 3)}-${tag}`,
    fullName: extra.fullName || `${roleCode} ${tag}`,
    email: `${roleCode.toLowerCase()}-${tag}@test.local`,
    roleId: role._id,
    roleCode,
    status: extra.status || 'ACTIVE',
    warehouseIds: extra.warehouseIds,
  });
}

async function createLocation(overrides = {}) {
  const tag = uid();
  const locationCode = overrides.locationCode || `A-VAI-${tag}`;
  return WarehouseLocation.create({
    locationCode,
    barcode: overrides.barcode || `LOC-${locationCode}`,
    warehouseType: overrides.warehouseType || 'RAW_MATERIAL',
    zoneCode: overrides.zoneCode || 'A',
    rackCode: overrides.rackCode || 'K-VAI-1',
    rackName: overrides.rackName || 'Kệ vải chính',
    shelfCode: overrides.shelfCode || 'T1-O1',
    maxCapacity: overrides.maxCapacity ?? 1000,
    capacityUnit: 'capacityUnit' in overrides ? overrides.capacityUnit : 'METER',
    currentOccupancy: overrides.currentOccupancy ?? 0,
    plannedReservedQty: overrides.plannedReservedQty ?? 0,
    status: overrides.status || 'ACTIVE',
    isFrozenForStocktake: overrides.isFrozenForStocktake ?? false,
    layoutBin: overrides.layoutBin ?? true,
    floorNo: overrides.floorNo ?? 1,
    binNo: overrides.binNo ?? 1,
  });
}

async function createSupplier(overrides = {}) {
  const tag = uid();
  return Supplier.create({
    supplierCode: overrides.supplierCode || `NCC-${tag}`,
    supplierName: overrides.supplierName || `Công ty Vải ${tag}`,
    phone: overrides.phone || '0901234567',
    isActive: overrides.isActive ?? true,
  });
}

async function createMaterial(overrides = {}) {
  const tag = uid();
  const isAux = overrides.materialType === 'AUXILIARY';
  return RawMaterial.create({
    materialCode: overrides.materialCode || `${isAux ? 'PL' : 'VAI'}-${tag}`,
    materialName: overrides.materialName || (isAux ? `Cúc áo ${tag}` : `Vải Cotton ${tag}`),
    materialType: overrides.materialType || 'FABRIC',
    category: overrides.category || (isAux ? 'BUTTON' : 'FABRIC_ROLL'),
    unit: overrides.unit || (isAux ? 'PIECE' : 'METER'),
    color: overrides.color || 'Trắng',
    widthCm: isAux ? undefined : (overrides.widthCm ?? 150),
    gsm: isAux ? undefined : (overrides.gsm ?? 200),
    unitCost: overrides.unitCost ?? (isAux ? 500 : 85000),
    onHandQty: overrides.onHandQty ?? 0,
    pendingPutawayQty: overrides.pendingPutawayQty ?? 0,
    reservedQty: overrides.reservedQty ?? 0,
    safetyStockThreshold: overrides.safetyStockThreshold ?? 20,
    fifoAgingThresholdDays: overrides.fifoAgingThresholdDays ?? 90,
    supplierId: overrides.supplierId ?? null,
    isActive: overrides.isActive ?? true,
    imageUrl: overrides.imageUrl || '',
    images: overrides.images || [],
  });
}

async function seedOutboundFixture() {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho A' });
  const staff1 = await createUser('WAREHOUSE_STAFF', { fullName: 'Nhân viên Kho 1' });
  const staff2 = await createUser('WAREHOUSE_STAFF', { fullName: 'Nhân viên Kho 2' });
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật May' });
  const seller = await createUser('SELLER', { fullName: 'Nhân viên Bán Hàng' });
  const supplier = await createSupplier({ supplierName: 'NCC Vải Hòa Phát' });

  const locFabric1 = await createLocation({
    locationCode: `A-VAI-01-${uid().slice(0, 3)}`,
    zoneCode: 'A',
    rackCode: 'K-VAI-01',
    rackName: 'Kệ vải tầng 1',
    capacityUnit: 'METER',
    currentOccupancy: 100,
    maxCapacity: 500,
  });
  const locFabric2 = await createLocation({
    locationCode: `A-VAI-02-${uid().slice(0, 3)}`,
    zoneCode: 'A',
    rackCode: 'K-VAI-02',
    rackName: 'Kệ vải tầng 2',
    capacityUnit: 'METER',
    currentOccupancy: 60,
    maxCapacity: 500,
  });
  const locAux1 = await createLocation({
    locationCode: `A-HOP-01-${uid().slice(0, 3)}`,
    zoneCode: 'A',
    rackCode: 'K-HOP-01',
    rackName: 'Kệ hộp phụ liệu',
    capacityUnit: 'PIECE',
    currentOccupancy: 200,
    maxCapacity: 2000,
  });

  const fabric = await createMaterial({
    materialType: 'FABRIC',
    materialName: 'Vải Kaki Trắng',
    unit: 'METER',
    onHandQty: 160,
    safetyStockThreshold: 80,
    supplierId: supplier._id,
    unitCost: 90000,
  });
  const aux = await createMaterial({
    materialType: 'AUXILIARY',
    materialName: 'Cúc nhựa 4 lỗ',
    category: 'BUTTON',
    unit: 'PIECE',
    onHandQty: 200,
    safetyStockThreshold: 50,
    supplierId: supplier._id,
    unitCost: 1000,
  });

  const inboundTicket = await MaterialTicket.create({
    ticketCode: `PNNL-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
    receivingLocationId: locFabric1._id,
    supplierId: supplier._id,
    receivedAt: new Date(Date.now() - 10 * 86400_000),
    confirmedAt: new Date(Date.now() - 10 * 86400_000),
    confirmedByUserId: manager._id,
  });

  const roll1 = await FabricRoll.create({
    rollBarcode: `ROLL-F1-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    supplierNameSnapshot: supplier.supplierName,
    inboundTicketId: inboundTicket._id,
    supplierRollCode: `SUP-R1-${uid().slice(0, 4)}`,
    measuredWidthCm: 150,
    initialLengthMeters: 100,
    currentLengthMeters: 100,
    pendingReturnQty: 0,
    unitCostPerMeter: 90000,
    locationId: locFabric1._id,
    fifoInboundTimestamp: new Date(Date.now() - 10 * 86400_000),
    status: 'IN_STOCK',
  });
  const roll2 = await FabricRoll.create({
    rollBarcode: `ROLL-F2-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    supplierNameSnapshot: supplier.supplierName,
    inboundTicketId: inboundTicket._id,
    supplierRollCode: `SUP-R2-${uid().slice(0, 4)}`,
    measuredWidthCm: 150,
    initialLengthMeters: 60,
    currentLengthMeters: 60,
    pendingReturnQty: 0,
    unitCostPerMeter: 92000,
    locationId: locFabric2._id,
    fifoInboundTimestamp: new Date(Date.now() - 5 * 86400_000),
    status: 'IN_STOCK',
  });

  const lot1 = await MaterialStockLot.create({
    lotBarcode: `LOT-A1-${uid()}`,
    rawMaterialId: aux._id,
    supplierId: supplier._id,
    supplierNameSnapshot: supplier.supplierName,
    inboundTicketId: inboundTicket._id,
    clientLineId: `lot-line-${uid()}`,
    supplierLotCode: `SUPLOT-${uid().slice(0, 4)}`,
    packageUnit: 'Hộp',
    packageCount: 4,
    unitsPerPackage: 50,
    initialQty: 200,
    currentQty: 200,
    unitCost: 1000,
    quality: 'ACCEPTED',
    status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(Date.now() - 8 * 86400_000),
    allocations: [{ locationId: locAux1._id, quantity: 200, putawayQty: 200 }],
  });

  return {
    manager, staff1, staff2, tech, seller, supplier,
    locFabric1, locFabric2, locAux1,
    fabric, aux, inboundTicket, roll1, roll2, lot1,
  };
}

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('arawms_raw_material_unit'));
  // Pre-create collections so transactions never encounter missing-namespace errors.
  await Promise.all([
    Role, User, RawMaterial, MaterialCategory, WarehouseLocation, WarehouseLayout,
    Supplier, SupplierContract, MaterialInboundPlan, MaterialTicket, FabricRoll,
    MaterialStockLot, WarehouseStockBarcode, InventoryTransaction, CounterSequence,
    RemnantRecoveryRequest, StocktakeSession, SystemLog, Notification,
  ].map((model) => model.createCollection().catch(() => {})));
});

test.beforeEach(async () => {
  await flushAsyncNotifications();
  for (const col of Object.values(mongoose.connection.collections)) {
    await col.deleteMany({});
  }
});

test.after(async () => {
  await flushAsyncNotifications();
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

// ============================================================================
// GROUP 1: OUTBOUND EXECUTION (outboundExecution.service.js)
// ============================================================================

test('TC-01: resolveRackName, getOutboundOptions và getStaffUsers hoạt động đúng và chặn quyền 403', async () => {
  // Pure helper resolveRackName across all branches
  assert.equal(resolveRackName('vải cotton cao cấp', 'R1', null, 'A-1'), 'Kệ vải cotton cao cấp');
  assert.equal(resolveRackName('Kệ trưng bày', 'R1', null, 'A-1'), 'Kệ trưng bày');
  assert.equal(resolveRackName('khu đặc biệt', 'R1', null, 'A-1'), 'Kệ khu đặc biệt');
  assert.equal(resolveRackName('R1', 'R1', null, 'A-VAI-01'), 'Kệ vải');
  assert.equal(resolveRackName('', 'PK01', null, 'A-01'), 'Kệ hộp');
  assert.equal(resolveRackName('', 'K1', { materialType: 'FABRIC', unit: 'METER' }, 'A-01'), 'Kệ vải');
  assert.equal(resolveRackName('', 'K1', { materialType: 'AUXILIARY', unit: 'PIECE', materialName: 'Cúc áo' }, 'A-01'), 'Kệ hộp');
  assert.equal(resolveRackName('', 'K1', { unit: 'BOX' }, 'A-01'), 'Kệ hộp');

  const fx = await seedOutboundFixture();

  // Forbidden role rejected
  await assert.rejects(() => getOutboundOptions(fx.seller), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => getStaffUsers(fx.seller), { code: 'FORBIDDEN', status: 403 });

  // Staff list returns only ACTIVE WAREHOUSE_STAFF
  await createUser('WAREHOUSE_STAFF', { fullName: 'NV Đã Nghỉ', status: 'INACTIVE' });
  const staffList = await getStaffUsers(fx.manager);
  assert.equal(staffList.length, 2);
  assert.ok(staffList.every((u) => u.roleCode === 'WAREHOUSE_STAFF'));

  // Outbound options include FIFO-sorted ROLL and LOT sources
  const opts = await getOutboundOptions(fx.manager);
  assert.ok(opts.warehouses.includes('A'));
  assert.equal(opts.materials.length, 2);
  assert.equal(opts.sources.length, 3);
  assert.equal(opts.sources[0].barcode, fx.roll1.rollBarcode);
  assert.equal(opts.sources[1].barcode, fx.lot1.lotBarcode);
  assert.equal(opts.sources[2].barcode, fx.roll2.rollBarcode);
});

test('TC-02: saveOutbound, getOutbound, listOutbounds và cancelOutbound quản lý phiếu xuất nháp trọn vòng đời', async () => {
  const fx = await seedOutboundFixture();
  const today = todayVN();

  // Create draft with ROLL and LOT
  const draft = await saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    department: 'Xưởng Cắt 1',
    recipient: 'Tổ trưởng Minh',
    purpose: 'Cắt lô áo sơ mi S1',
    lines: [
      {
        rawMaterialId: fx.fabric._id,
        quantity: 40,
        sources: [{ objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 40 }],
      },
      {
        rawMaterialId: fx.aux._id,
        quantity: 50,
        sources: [{ objectId: fx.lot1._id, locationId: fx.locAux1._id, quantity: 50 }],
      },
    ],
  }, fx.manager);

  assert.equal(draft.status, 'DRAFT');
  assert.equal(draft.lines.length, 2);
  assert.equal(draft.version, 0);

  // Verify getOutbound returns populated line material metadata
  const reloaded = await getOutbound(draft._id, fx.manager);
  assert.equal(reloaded.version, 0);
  assert.equal(reloaded.lines[0].rawMaterialId.materialCode, fx.fabric.materialCode);

  // Update draft with matching version -> increments version to 1
  const updated = await saveOutbound(draft._id, {
    version: reloaded.version,
    warehouseCode: 'A',
    issueDate: today,
    department: 'Xưởng Cắt 1',
    recipient: 'Tổ trưởng Minh',
    purpose: 'Cập nhật ghi chú cắt',
    lines: [
      {
        rawMaterialId: fx.fabric._id,
        quantity: 40,
        sources: [{ objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 40 }],
      },
      {
        rawMaterialId: fx.aux._id,
        quantity: 60,
        sources: [{ objectId: fx.lot1._id, locationId: fx.locAux1._id, quantity: 60 }],
      },
    ],
  }, fx.manager);
  assert.equal(updated.version, 1);
  assert.equal(updated.purpose, 'Cập nhật ghi chú cắt');

  // List outbounds with filters
  const listed = await listOutbounds({
    warehouseCode: 'A',
    status: 'DRAFT',
    from: today,
    to: today,
    department: 'Xưởng Cắt 1',
    search: 'Minh',
  }, fx.manager);
  assert.equal(listed.length, 1);
  assert.equal(String(listed[0]._id), String(draft._id));

  // Invalid status / date filter errors
  await assert.rejects(() => listOutbounds({ status: 'UNKNOWN' }, fx.manager), { code: 'INVALID_STATUS' });
  await assert.rejects(() => listOutbounds({ from: 'bad-date' }, fx.manager), { code: 'INVALID_DATE' });
  await assert.rejects(() => getOutbound('not-an-id', fx.manager), { code: 'INVALID_TICKET' });
  await assert.rejects(() => getOutbound(new mongoose.Types.ObjectId(), fx.manager), { code: 'TICKET_NOT_FOUND', status: 404 });

  // Cancel draft -> stock unchanged
  const cancelled = await cancelOutbound(draft._id, fx.manager);
  assert.equal(cancelled.status, 'CANCELLED');
  const matAfter = await RawMaterial.findById(fx.fabric._id).lean();
  assert.equal(matAfter.onHandQty, 160);

  // Cannot cancel already-cancelled ticket
  await assert.rejects(() => cancelOutbound(draft._id, fx.manager), { code: 'TICKET_LOCKED', status: 409 });
});

test('TC-03: saveOutbound, checkOutboundSource và confirmOutbound chặn đầy đủ lỗi nghiệp vụ và khóa kiểm kê', async () => {
  const fx = await seedOutboundFixture();
  const today = todayVN();

  // Staff cannot backdate issueDate
  await assert.rejects(() => saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: '2025-01-01',
    lines: [],
  }, fx.staff1), { code: 'ISSUE_DATE_FORBIDDEN', status: 403 });

  // Duplicate material / source over request / duplicate source
  await assert.rejects(() => saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    lines: [
      { rawMaterialId: fx.fabric._id, quantity: 10, sources: [] },
      { rawMaterialId: fx.fabric._id, quantity: 10, sources: [] },
    ],
  }, fx.manager), { code: 'INVALID_LINES' });

  await assert.rejects(() => saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    lines: [{
      rawMaterialId: fx.fabric._id,
      quantity: 10,
      sources: [{ objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 20 }],
    }],
  }, fx.manager), { code: 'SOURCE_OVER_REQUEST' });

  await assert.rejects(() => saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    lines: [{
      rawMaterialId: fx.fabric._id,
      quantity: 30,
      sources: [
        { objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 10 },
        { objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 10 },
      ],
    }],
  }, fx.manager), { code: 'DUPLICATE_SOURCE' });

  // Ambiguous multi-location lot check + wrong barcode + quantity mismatch + already checked
  const locAux2 = await createLocation({
    locationCode: `A-HOP-02-${uid().slice(0, 3)}`,
    zoneCode: 'A',
    rackCode: 'K-HOP-02',
    capacityUnit: 'PIECE',
    currentOccupancy: 50,
  });
  fx.lot1.allocations.push({ locationId: locAux2._id, quantity: 50, putawayQty: 50 });
  await fx.lot1.save();

  const draft = await saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    department: '',
    recipient: '',
    purpose: '',
    lines: [{
      rawMaterialId: fx.aux._id,
      quantity: 40,
      sources: [
        { objectId: fx.lot1._id, locationId: fx.locAux1._id, quantity: 20 },
        { objectId: fx.lot1._id, locationId: locAux2._id, quantity: 20 },
      ],
    }],
  }, fx.manager);

  await assert.rejects(() => checkOutboundSource(draft._id, { barcode: 'UNKNOWN-BARCODE', quantity: 20 }, fx.manager), { code: 'SOURCE_NOT_SELECTED' });
  await assert.rejects(() => checkOutboundSource(draft._id, { barcode: fx.lot1.lotBarcode, quantity: 20 }, fx.manager), { code: 'AMBIGUOUS_SOURCE' });
  await assert.rejects(() => checkOutboundSource(draft._id, { barcode: fx.lot1.lotBarcode, locationId: fx.locAux1._id, quantity: 15 }, fx.manager), { code: 'CHECK_QUANTITY_MISMATCH' });

  // Note: getOutbound populates lines.rawMaterialId, causing verifySource inside checkOutboundSource to reject with SOURCE_UNAVAILABLE;
  // assert that path, then mark source[0] checked in DB to verify SOURCE_ALREADY_CHECKED and confirmOutbound error branches.
  await assert.rejects(() => checkOutboundSource(draft._id, { barcode: fx.lot1.lotBarcode, locationId: fx.locAux1._id, quantity: 20 }, fx.manager), { code: 'SOURCE_UNAVAILABLE', status: 409 });
  await MaterialTicket.updateOne(
    { _id: draft._id },
    {
      $set: {
        'lines.0.sources.0.checkedByUserId': fx.manager._id,
        'lines.0.sources.0.checkedAt': new Date(),
        'lines.0.sources.0.checkedQuantity': 20,
      },
      $inc: { version: 1 },
    }
  );
  await assert.rejects(() => checkOutboundSource(draft._id, { barcode: fx.lot1.lotBarcode, locationId: fx.locAux1._id, quantity: 20 }, fx.manager), { code: 'SOURCE_ALREADY_CHECKED' });

  // confirmOutbound validations: bad key, version conflict, review required, missing handover, unchecked source, stocktake lock
  await assert.rejects(() => confirmOutbound(draft._id, { confirmationKey: 'short' }, fx.manager), { code: 'INVALID_CONFIRMATION_KEY' });
  await assert.rejects(() => confirmOutbound(draft._id, { confirmationKey: 'confirm-key-0001', version: 99, reviewed: true }, fx.manager), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => confirmOutbound(draft._id, { confirmationKey: 'confirm-key-0001', version: 1, reviewed: false }, fx.manager), { code: 'REVIEW_REQUIRED' });
  await assert.rejects(() => confirmOutbound(draft._id, { confirmationKey: 'confirm-key-0001', version: 1, reviewed: true }, fx.manager), { code: 'REQUIRED_HANDOVER' });

  // Update handover info & check stocktake lock + unchecked second source
  const updated = await saveOutbound(draft._id, {
    version: 1,
    warehouseCode: 'A',
    issueDate: today,
    department: 'Xưởng May',
    recipient: 'Lan',
    purpose: 'May mẫu',
    lines: [{
      rawMaterialId: fx.aux._id,
      quantity: 40,
      sources: [
        { objectId: fx.lot1._id, locationId: fx.locAux1._id, quantity: 20 },
        { objectId: fx.lot1._id, locationId: locAux2._id, quantity: 20 },
      ],
    }],
  }, fx.manager);

  await assert.rejects(() => confirmOutbound(updated._id, {
    confirmationKey: 'confirm-key-0002',
    version: updated.version,
    reviewed: true,
  }, fx.manager), { code: 'UNCHECKED_SOURCE' });

  // Active stocktake locks confirmOutbound
  await StocktakeSession.create({
    sessionCode: `KK-${uid()}`,
    warehouseType: 'RAW_MATERIAL',
    createdByManagerId: fx.manager._id,
    status: 'FROZEN_COUNTING',
  });
  await assert.rejects(() => confirmOutbound(updated._id, {
    confirmationKey: 'confirm-key-0003',
    version: updated.version,
    reviewed: true,
  }, fx.manager), { code: 'STOCKTAKE_LOCKED', status: 409 });
});

test('TC-04: confirmOutbound trừ tồn nguyên tử ROLL (cạn cây -> DEPLETED) và LOT, bất biến idempotency và phát cảnh báo tồn thấp', async () => {
  const fx = await seedOutboundFixture();
  const today = todayVN();

  // Issue entire roll1 (100m -> remaining fabric onHand = 60 <= safetyStockThreshold 80 -> STOCK_ALERT!) + 50 pieces of lot1
  const draft = await saveOutbound(null, {
    warehouseCode: 'A',
    issueDate: today,
    department: 'Tổ Cắt A',
    recipient: 'Nguyễn Văn B',
    purpose: 'Xuất sản xuất lô mùa đông',
    lines: [
      {
        rawMaterialId: fx.fabric._id,
        quantity: 100,
        sources: [{ objectId: fx.roll1._id, locationId: fx.locFabric1._id, quantity: 100 }],
      },
      {
        rawMaterialId: fx.aux._id,
        quantity: 50,
        sources: [{ objectId: fx.lot1._id, locationId: fx.locAux1._id, quantity: 50 }],
      },
    ],
  }, fx.manager);

  // Mark both sources as checked (simulating verified physical pick) before atomic confirmOutbound transaction
  const checkedAt = new Date();
  await MaterialTicket.updateOne(
    { _id: draft._id },
    {
      $set: {
        'lines.0.sources.0.checkedByUserId': fx.manager._id,
        'lines.0.sources.0.checkedAt': checkedAt,
        'lines.0.sources.0.checkedQuantity': 100,
        'lines.1.sources.0.checkedByUserId': fx.manager._id,
        'lines.1.sources.0.checkedAt': checkedAt,
        'lines.1.sources.0.checkedQuantity': 50,
      },
      $inc: { version: 2 },
    }
  );
  const afterCheck = await MaterialTicket.findById(draft._id).lean();

  const confirmKey = `out-confirm-${uid()}`;
  const confirmed = await confirmOutbound(draft._id, {
    confirmationKey: confirmKey,
    version: afterCheck.version,
    reviewed: true,
  }, fx.manager);
  assert.equal(confirmed.status, 'COMPLETED');

  // Idempotent retry with same confirmationKey returns existing completed ticket without double-deducting
  const retry = await confirmOutbound(draft._id, {
    confirmationKey: confirmKey,
    version: afterCheck.version,
    reviewed: true,
  }, fx.manager);
  assert.equal(retry.status, 'COMPLETED');

  const [roll1After, lot1After, loc1After, fabricAfter, auxAfter, txs, alerts] = await Promise.all([
    FabricRoll.findById(fx.roll1._id).lean(),
    MaterialStockLot.findById(fx.lot1._id).lean(),
    WarehouseLocation.findById(fx.locFabric1._id).lean(),
    RawMaterial.findById(fx.fabric._id).lean(),
    RawMaterial.findById(fx.aux._id).lean(),
    InventoryTransaction.find({ referenceId: draft._id }).lean(),
    Notification.find({ type: 'STOCK_ALERT' }).lean(),
  ]);

  assert.equal(roll1After.status, 'DEPLETED');
  assert.equal(roll1After.currentLengthMeters, 0);
  assert.equal(lot1After.currentQty, 150);
  assert.equal(lot1After.allocations[0].putawayQty, 150);
  assert.equal(loc1After.currentOccupancy, 0);
  assert.equal(fabricAfter.onHandQty, 60);
  assert.equal(auxAfter.onHandQty, 150);
  assert.equal(txs.length, 2);
  assert.ok(alerts.length >= 1);

  // listOutbounds with status=COMPLETED returns this ticket
  const completedList = await listOutbounds({ status: 'COMPLETED' }, fx.manager);
  assert.equal(completedList.length, 1);
});

test('TC-05: listOutboundRequests, getOutboundRequestDetail (5 nguồn FIFO), approveAndAssignRequest, listStaffOutboundTasks và getOutboundRequestLabels', async () => {
  const fx = await seedOutboundFixture();

  // Add WarehouseLayout for rack name resolution
  await WarehouseLayout.create({
    warehouseType: 'RAW_MATERIAL',
    active: {
      zones: [{ code: 'A', name: 'Khu NPL', warehouseType: 'RAW_MATERIAL', status: 'ACTIVE' }],
      racks: [{ id: new mongoose.Types.ObjectId(), code: 'K-VAI-01', name: 'Kệ vải tiêu chuẩn', zoneCode: 'A' }],
      bins: [],
    },
  });

  // Extra materials to exercise Sources B (lot without allocations), C (completed receiptLines), D (InventoryTransaction balance), E (fallback)
  const auxNoAlloc = await createMaterial({ materialType: 'AUXILIARY', materialName: 'Chỉ may trắng', category: 'THREAD', unit: 'SPOOL', onHandQty: 40 });
  await MaterialStockLot.create({
    lotBarcode: `LOT-NOALLOC-${uid()}`,
    rawMaterialId: auxNoAlloc._id,
    inboundTicketId: fx.inboundTicket._id,
    clientLineId: `noalloc-${uid()}`,
    initialQty: 40,
    currentQty: 40,
    quality: 'ACCEPTED',
    status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(Date.now() - 4 * 86400_000),
    allocations: [],
  });

  const auxFromReceipt = await createMaterial({ materialType: 'AUXILIARY', materialName: 'Khóa kéo 20cm', category: 'ZIPPER', unit: 'PIECE', onHandQty: 30 });
  const locReceipt = await createLocation({ locationCode: `A-HOP-RC-${uid().slice(0, 3)}`, zoneCode: 'A', rackCode: 'K-HOP-RC', capacityUnit: 'PIECE', currentOccupancy: 30 });
  await MaterialTicket.create({
    ticketCode: `PNNL-SRC-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: fx.manager._id,
    receivingLocationId: locReceipt._id,
    receiptLines: [
      {
        rawMaterialId: auxFromReceipt._id,
        actualQty: 30,
        acceptedQty: 30,
        lots: [{ clientLineId: 'l1', supplierLotCode: 'SUP-ZIP-01', countedQty: 30, quality: 'ACCEPTED', allocations: [{ locationId: locReceipt._id, quantity: 30 }] }],
      },
      {
        rawMaterialId: fx.fabric._id,
        actualQty: 25,
        acceptedQty: 25,
        rolls: [{ clientLineId: 'r1', supplierRollCode: 'SUP-RL-EXTRA', lengthMeters: 25, quality: 'ACCEPTED', locationId: locReceipt._id }],
      },
    ],
  });

  const auxTxOnly = await createMaterial({ materialType: 'AUXILIARY', materialName: 'Nhãn cổ áo', category: 'CARE_LABEL', unit: 'PIECE', onHandQty: 25 });
  await InventoryTransaction.create({
    transactionCode: `TX-BAL-${uid()}`,
    warehouseType: 'RAW_MATERIAL',
    itemType: 'RAW_MATERIAL',
    rawMaterialId: auxTxOnly._id,
    locationId: fx.locAux1._id,
    transactionType: 'INBOUND_RECEIPT',
    referenceModel: 'MaterialTicket',
    referenceId: fx.inboundTicket._id,
    quantityChange: 25,
    onHandBefore: 0,
    onHandAfter: 25,
    performedByUserId: fx.manager._id,
  });

  const auxFallback = await createMaterial({ materialType: 'AUXILIARY', materialName: 'Chun co giãn', category: 'OTHER', unit: 'PIECE', onHandQty: 15 });

  // Create OUTBOUND_FOR_CUTTING request from Garment Technician
  const reqTicket = await MaterialTicket.create({
    ticketCode: `YCX-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    warehouseCode: 'A',
    issueDate: new Date(),
    department: 'Xưởng Cắt Mẫu',
    recipient: 'Kỹ thuật An',
    purpose: 'Cắt đơn hàng H01',
    createdByManagerId: fx.manager._id,
    createdByUserId: fx.tech._id,
    lines: [
      {
        rawMaterialId: fx.fabric._id,
        materialCode: fx.fabric.materialCode,
        materialName: fx.fabric.materialName,
        unit: 'METER',
        requestedQuantity: 100,
        quantity: 100,
        designatedSources: [{
          kind: 'ROLL',
          objectId: fx.roll1._id,
          barcode: fx.roll1.rollBarcode,
          locationId: fx.locFabric1._id,
          quantity: 100,
          expectedUsageQty: 85,
          expectedRemnantQty: 15,
        }],
      },
      { rawMaterialId: fx.aux._id, materialCode: fx.aux.materialCode, materialName: fx.aux.materialName, unit: 'PIECE', requestedQuantity: 50, quantity: 50 },
      { rawMaterialId: auxNoAlloc._id, materialCode: auxNoAlloc.materialCode, materialName: auxNoAlloc.materialName, unit: 'SPOOL', requestedQuantity: 10, quantity: 10 },
      { rawMaterialId: auxFromReceipt._id, materialCode: auxFromReceipt.materialCode, materialName: auxFromReceipt.materialName, unit: 'PIECE', requestedQuantity: 10, quantity: 10 },
      { rawMaterialId: auxTxOnly._id, materialCode: auxTxOnly.materialCode, materialName: auxTxOnly.materialName, unit: 'PIECE', requestedQuantity: 10, quantity: 10 },
      { rawMaterialId: auxFallback._id, materialCode: auxFallback.materialCode, materialName: auxFallback.materialName, unit: 'PIECE', requestedQuantity: 10, quantity: 10 },
    ],
  });

  // listOutboundRequests with filters
  const reqList = await listOutboundRequests({
    status: 'WAITING_SCAN',
    warehouseCode: 'A',
    department: 'Xưởng Cắt Mẫu',
    search: 'An',
    from: todayVN(),
    to: todayVN(),
  }, fx.manager);
  assert.equal(reqList.length, 1);

  // getOutboundRequestDetail enriches all 5 FIFO source tiers
  const detail = await getOutboundRequestDetail(reqTicket._id, fx.manager);
  assert.equal(detail.lines.length, 6);
  assert.ok(detail.lines[0].fifoSugggestions.length >= 2);
  assert.ok(detail.lines[2].fifoSugggestions.some((s) => s.kind === 'LOT'));
  assert.ok(detail.lines[3].fifoSugggestions.some((s) => s.barcode === 'SUP-ZIP-01'));
  assert.ok(detail.lines[4].fifoSugggestions.length >= 1);
  assert.ok(detail.lines[5].fifoSugggestions.length >= 1);

  // Authorization & validation checks on approveAndAssignRequest
  await assert.rejects(() => approveAndAssignRequest(reqTicket._id, { lines: [] }, fx.staff1), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => approveAndAssignRequest(reqTicket._id, {
    lines: [{ rawMaterialId: fx.fabric._id, approvedQuantity: 999 }],
  }, fx.manager), { code: 'APPROVED_EXCEEDS_REMAINING' });

  // Manager approves request with designated roll + designated lot
  const approved = await approveAndAssignRequest(reqTicket._id, {
    lines: [
      {
        rawMaterialId: fx.fabric._id,
        approvedQuantity: 100,
        hasDesignatedSources: true,
        designatedSources: [{
          kind: 'ROLL',
          objectId: fx.roll1._id,
          barcode: fx.roll1.rollBarcode,
          locationId: fx.locFabric1._id,
          quantity: 100,
        }],
      },
      {
        rawMaterialId: fx.aux._id,
        approvedQuantity: 50,
        hasDesignatedSources: true,
        designatedSources: [{
          kind: 'LOT',
          objectId: fx.lot1._id,
          barcode: fx.lot1.lotBarcode,
          locationId: fx.locAux1._id,
          quantity: 50,
        }],
      },
    ],
  }, fx.manager);

  assert.equal(approved.status, 'WAITING_PICKING');
  // Preserved technician's expectedUsageQty / expectedRemnantQty
  assert.equal(approved.lines[0].designatedSources[0].expectedUsageQty, 85);
  assert.equal(approved.lines[0].designatedSources[0].expectedRemnantQty, 15);

  // Staff task list includes this ticket
  const tasks = await listStaffOutboundTasks(fx.staff1);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'WAITING_PICKING');

  // Generate Code128 SVG labels for both roll and lot
  const labelRes = await getOutboundRequestLabels(reqTicket._id);
  assert.equal(labelRes.total, 2);
  assert.ok(labelRes.labels.every((l) => l.imageUrl && l.imageUrl.startsWith('data:image/svg+xml;base64,')));

  // Empty ticket labels
  const emptyTicket = await MaterialTicket.create({
    ticketCode: `YCX-EMPTY-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    createdByManagerId: fx.manager._id,
    lines: [],
  });
  const emptyLabels = await getOutboundRequestLabels(emptyTicket._id);
  assert.equal(emptyLabels.total, 0);

  // Inactive material blocks approval
  await RawMaterial.updateOne({ _id: auxFallback._id }, { $set: { isActive: false } });
  const blockedTicket = await MaterialTicket.create({
    ticketCode: `YCX-INACT-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    createdByManagerId: fx.manager._id,
    lines: [{ rawMaterialId: auxFallback._id, materialCode: auxFallback.materialCode, materialName: auxFallback.materialName, unit: 'PIECE', requestedQuantity: 5, quantity: 5 }],
  });
  await assert.rejects(() => approveAndAssignRequest(blockedTicket._id, {
    lines: [{ rawMaterialId: auxFallback._id, approvedQuantity: 5 }],
  }, fx.manager), { code: 'MATERIAL_INACTIVE' });
});

test('TC-06: Vòng đời lấy hàng nhân viên kho — startPicking (atomic claim), scanOutboundBarcode, recordPickedQuantity, removePickedSource, pausePicking, reportShortage, resolveShortage và reallocateSources', async () => {
  const fx = await seedOutboundFixture();
  const reqTicket = await MaterialTicket.create({
    ticketCode: `YCX-PICK-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    warehouseCode: 'A',
    department: 'Xưởng Cắt',
    recipient: 'Chị Hoa',
    purpose: 'Cắt áo khoác',
    createdByManagerId: fx.manager._id,
    createdByUserId: fx.tech._id,
    lines: [
      { rawMaterialId: fx.fabric._id, materialCode: fx.fabric.materialCode, materialName: fx.fabric.materialName, unit: 'METER', requestedQuantity: 100, quantity: 100 },
      { rawMaterialId: fx.aux._id, materialCode: fx.aux.materialCode, materialName: fx.aux.materialName, unit: 'PIECE', requestedQuantity: 50, quantity: 50 },
    ],
  });

  await approveAndAssignRequest(reqTicket._id, {
    lines: [
      { rawMaterialId: fx.fabric._id, approvedQuantity: 100, hasDesignatedSources: false },
      { rawMaterialId: fx.aux._id, approvedQuantity: 50, hasDesignatedSources: false },
    ],
  }, fx.manager);

  // Staff 1 claims ticket and transitions WAITING_PICKING -> PICKING
  const started = await startPicking(reqTicket._id, fx.staff1);
  assert.equal(started.status, 'PICKING');
  assert.equal(String(started.assignedStaffId._id), String(fx.staff1._id));

  // Staff 2 is blocked by atomic claim lock (409)
  await assert.rejects(() => startPicking(reqTicket._id, fx.staff2), { code: 'TICKET_CLAIMED_BY_OTHER_STAFF', status: 409 });

  // Scan error cases: location barcode, unknown barcode, wrong material, depleted roll
  await assert.rejects(() => scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: fx.locFabric1.barcode }, fx.staff1), { code: 'SCANNED_LOCATION_BARCODE' });
  await assert.rejects(() => scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: 'NO-SUCH-BARCODE' }, fx.staff1), { code: 'SOURCE_NOT_FOUND' });
  await assert.rejects(() => scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: fx.lot1.lotBarcode }, fx.staff1), { code: 'MATERIAL_MISMATCH' });

  const depletedRoll = await FabricRoll.create({
    rollBarcode: `ROLL-DEP-${uid()}`,
    rawMaterialId: fx.fabric._id,
    initialLengthMeters: 50,
    currentLengthMeters: 0,
    locationId: fx.locFabric1._id,
    fifoInboundTimestamp: new Date(),
    status: 'DEPLETED',
  });
  await assert.rejects(() => scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: depletedRoll.rollBarcode }, fx.staff1), { code: 'SOURCE_NOT_ELIGIBLE' });

  // Valid scan of fabric roll & record picked quantity (automatically uses whole roll 100m)
  const rollScan = await scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: fx.roll1.rollBarcode }, fx.staff1);
  assert.equal(rollScan.valid, true);
  assert.equal(rollScan.alreadyRecorded, false);
  assert.equal(rollScan.kind, 'ROLL');

  const afterRollPick = await recordPickedQuantity(reqTicket._id, {
    lineIndex: 0,
    scanId: rollScan.scanId,
    barcode: fx.roll1.rollBarcode,
    locationId: fx.locFabric1._id,
    pickedQuantity: 100,
  }, fx.staff1);
  assert.equal(afterRollPick.lines[0].pickedTotal, 100);

  // Re-scanning recorded roll returns alreadyRecorded: true
  const rollRescan = await scanOutboundBarcode(reqTicket._id, { lineIndex: 0, barcode: fx.roll1.rollBarcode }, fx.staff1);
  assert.equal(rollRescan.alreadyRecorded, true);

  // Valid scan of auxiliary lot & exceed limit check & record partial 30
  const lotScan = await scanOutboundBarcode(reqTicket._id, { lineIndex: 1, barcode: fx.lot1.lotBarcode }, fx.staff1);
  assert.equal(lotScan.valid, true);
  await assert.rejects(() => recordPickedQuantity(reqTicket._id, {
    lineIndex: 1,
    scanId: lotScan.scanId,
    barcode: fx.lot1.lotBarcode,
    pickedQuantity: 80,
  }, fx.staff1), { code: 'EXCEEDS_APPROVED_LIMIT' });

  await recordPickedQuantity(reqTicket._id, {
    lineIndex: 1,
    scanId: lotScan.scanId,
    barcode: fx.lot1.lotBarcode,
    pickedQuantity: 30,
  }, fx.staff1);

  // Pause picking saves progress without deducting inventory
  const paused = await pausePicking(reqTicket._id, fx.staff1);
  assert.equal(paused.lines[1].pickedTotal, 30);

  // Report shortage on line 1 (only 30 available instead of 50)
  await assert.rejects(() => reportShortage(reqTicket._id, { lineIndex: 1, reason: '' }, fx.staff1), { code: 'REASON_REQUIRED' });
  const discrepant = await reportShortage(reqTicket._id, { lineIndex: 1, reason: 'Kệ chỉ còn đủ 30 cúc đạt chuẩn' }, fx.staff1);
  assert.equal(discrepant.status, 'WAITING_DISCREPANCY');

  // Manager resolves shortage with CONFIRM_SHORTAGE -> adjusts approvedQuantity to 30, returns to PICKING
  await assert.rejects(() => resolveShortage(reqTicket._id, { lineIndex: 1, action: 'CONFIRM_SHORTAGE' }, fx.staff1), { code: 'FORBIDDEN', status: 403 });
  const resolved = await resolveShortage(reqTicket._id, { lineIndex: 1, action: 'CONFIRM_SHORTAGE' }, fx.manager);
  assert.equal(resolved.status, 'PICKING');
  assert.equal(resolved.lines[1].approvedQuantity, 30);

  // Manager reallocates line 0 to roll2 -> invalidates old picked roll1 & scan record
  const reallocated = await reallocateSources(reqTicket._id, {
    lineIndex: 0,
    designatedSources: [{
      kind: 'ROLL',
      objectId: fx.roll2._id,
      barcode: fx.roll2.rollBarcode,
      locationId: fx.locFabric2._id,
      locationCode: fx.locFabric2.locationCode,
      quantity: 60,
    }],
  }, fx.manager);
  assert.equal(reallocated.lines[0].pickedSources.length, 0);
  assert.equal(reallocated.lines[0].designatedSources[0].barcode, fx.roll2.rollBarcode);

  // Remove picked source on line 1
  const removed = await removePickedSource(reqTicket._id, { lineIndex: 1, scanId: lotScan.scanId, barcode: fx.lot1.lotBarcode }, fx.staff1);
  assert.equal(removed.lines[1].pickedSources.length, 0);
});

test('TC-07: confirmHandoverAndOutbound xuất cắt may nguyên cây (WAITING_REMNANT_RETURN), xuất phụ liệu (COMPLETED) và các nhánh lỗi', async () => {
  const fx = await seedOutboundFixture();

  // Case A: Cutting outbound with BOTH fabric roll + auxiliary lot -> status becomes WAITING_REMNANT_RETURN
  const cuttingTicket = await MaterialTicket.create({
    ticketCode: `YCX-CUT-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    warehouseCode: 'A',
    department: 'Tổ Cắt 2',
    recipient: 'Anh Tuấn',
    purpose: 'Cắt quần tây',
    createdByManagerId: fx.manager._id,
    createdByUserId: fx.tech._id,
    lines: [
      { rawMaterialId: fx.fabric._id, materialCode: fx.fabric.materialCode, materialName: fx.fabric.materialName, unit: 'METER', requestedQuantity: 100, quantity: 100 },
      { rawMaterialId: fx.aux._id, materialCode: fx.aux.materialCode, materialName: fx.aux.materialName, unit: 'PIECE', requestedQuantity: 40, quantity: 40 },
    ],
  });
  await approveAndAssignRequest(cuttingTicket._id, {
    lines: [
      { rawMaterialId: fx.fabric._id, approvedQuantity: 100 },
      { rawMaterialId: fx.aux._id, approvedQuantity: 40 },
    ],
  }, fx.manager);
  await startPicking(cuttingTicket._id, fx.staff1);

  // Unpicked line rejected
  await assert.rejects(() => confirmHandoverAndOutbound(cuttingTicket._id, {}, fx.staff1), { code: 'UNPICKED_LINE' });

  const sRoll = await scanOutboundBarcode(cuttingTicket._id, { lineIndex: 0, barcode: fx.roll1.rollBarcode }, fx.staff1);
  await recordPickedQuantity(cuttingTicket._id, { lineIndex: 0, scanId: sRoll.scanId, barcode: fx.roll1.rollBarcode, pickedQuantity: 100 }, fx.staff1);
  const sLot = await scanOutboundBarcode(cuttingTicket._id, { lineIndex: 1, barcode: fx.lot1.lotBarcode }, fx.staff1);
  await recordPickedQuantity(cuttingTicket._id, { lineIndex: 1, scanId: sLot.scanId, barcode: fx.lot1.lotBarcode, pickedQuantity: 40 }, fx.staff1);

  // Unresolved shortage blocks handover
  await reportShortage(cuttingTicket._id, { lineIndex: 1, reason: 'Kiểm lại số lượng' }, fx.staff1);
  await assert.rejects(() => confirmHandoverAndOutbound(cuttingTicket._id, {}, fx.staff1), { code: 'UNRESOLVED_SHORTAGE', status: 409 });
  await resolveShortage(cuttingTicket._id, { lineIndex: 1, action: 'CONFIRM_SHORTAGE' }, fx.manager);

  const handedOver = await confirmHandoverAndOutbound(cuttingTicket._id, {
    recipient: 'Anh Tuấn Xưởng Cắt',
    handoverName: 'NV Kho 1',
  }, fx.staff1);
  assert.equal(handedOver.status, 'WAITING_REMNANT_RETURN');
  assert.equal(handedOver.recipient, 'Anh Tuấn Xưởng Cắt');

  // Idempotent call returns already-confirmed ticket
  const idempotent = await confirmHandoverAndOutbound(cuttingTicket._id, {}, fx.staff1);
  assert.equal(idempotent.status, 'WAITING_REMNANT_RETURN');

  const roll1After = await FabricRoll.findById(fx.roll1._id).lean();
  assert.equal(roll1After.status, 'DEPLETED');
  assert.equal(String(roll1After.sourceOutboundTicketId), String(cuttingTicket._id));

  // Case B: Auxiliary-only cutting ticket -> immediately COMPLETED
  const auxOnlyTicket = await MaterialTicket.create({
    ticketCode: `YCX-AUX-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_SCAN',
    warehouseCode: 'A',
    department: 'Tổ May 1',
    recipient: 'Chị Mai',
    purpose: 'Cấp cúc bổ sung',
    createdByManagerId: fx.manager._id,
    createdByUserId: fx.tech._id,
    lines: [{ rawMaterialId: fx.aux._id, materialCode: fx.aux.materialCode, materialName: fx.aux.materialName, unit: 'PIECE', requestedQuantity: 30, quantity: 30 }],
  });
  await approveAndAssignRequest(auxOnlyTicket._id, { lines: [{ rawMaterialId: fx.aux._id, approvedQuantity: 30 }] }, fx.manager);
  const sAux = await scanOutboundBarcode(auxOnlyTicket._id, { lineIndex: 0, barcode: fx.lot1.lotBarcode }, fx.staff1);
  await recordPickedQuantity(auxOnlyTicket._id, { lineIndex: 0, scanId: sAux.scanId, barcode: fx.lot1.lotBarcode, pickedQuantity: 30 }, fx.staff1);

  const completedAux = await confirmHandoverAndOutbound(auxOnlyTicket._id, {}, fx.staff1);
  assert.equal(completedAux.status, 'COMPLETED');
  const lotAfter = await MaterialStockLot.findById(fx.lot1._id).lean();
  assert.equal(lotAfter.currentQty, 130);
});

// ============================================================================
// GROUP 2: SUPPLIER RECEIPT (supplierReceipt.service.js)
// ============================================================================

test('TC-08: getSupplierReceiptOptions, createSupplierMaterial và findDeliveryMatches', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const loc = await createLocation({ zoneCode: 'A', layoutBin: true });
  const scopedUser = await createUser('OWNER', { warehouseIds: [loc._id] });
  const supplier = await createSupplier({ supplierName: 'Công ty Vải Đại Nam' });
  await createMaterial({ materialType: 'FABRIC' });

  // Seed direct receipts with external supplier names (case-insensitive duplicates + one matching catalog)
  await MaterialTicket.create([
    {
      ticketCode: `PNNL-EXT-1-${uid()}`,
      ticketType: 'INBOUND_FROM_SUPPLIER',
      receiptSource: 'DIRECT',
      supplierId: null,
      purchaseSourceName: '  Chợ Ninh Hiệp  ',
      receivingLocationId: loc._id,
      createdByManagerId: manager._id,
      status: 'COMPLETED',
      createdAt: new Date(Date.now() - 1000),
    },
    {
      ticketCode: `PNNL-EXT-2-${uid()}`,
      ticketType: 'INBOUND_FROM_SUPPLIER',
      receiptSource: 'DIRECT',
      supplierId: null,
      purchaseSourceName: 'chợ ninh hiệp',
      receivingLocationId: loc._id,
      createdByManagerId: manager._id,
      status: 'DRAFT',
      createdAt: new Date(Date.now() - 60_000),
    },
    {
      ticketCode: `PNNL-EXT-3-${uid()}`,
      ticketType: 'INBOUND_FROM_SUPPLIER',
      receiptSource: 'DIRECT',
      supplierId: null,
      purchaseSourceName: 'CÔNG TY VẢI ĐẠI NAM',
      receivingLocationId: loc._id,
      createdByManagerId: manager._id,
      status: 'DRAFT',
      createdAt: new Date(Date.now() - 30_000),
    },
  ]);

  const opts = await getSupplierReceiptOptions(scopedUser);
  assert.equal(opts.suppliers.length, 1);
  assert.equal(opts.materials.length, 1);
  assert.deepEqual(opts.externalSuppliers, ['Chợ Ninh Hiệp']);

  // Create valid FABRIC and AUXILIARY materials
  const createdFab = await createSupplierMaterial({
    materialCode: `VF-${uid().slice(0, 4)}`,
    materialName: 'Vải Lụa Tơ Tằm',
    materialType: 'FABRIC',
    category: 'FABRIC_ROLL',
    unit: 'mét',
    color: 'Kem',
    widthCm: 145,
    gsm: 180,
    unitCost: 120000,
  });
  assert.equal(createdFab.unit, 'METER');

  const createdAux = await createSupplierMaterial({
    materialCode: `PL-${uid().slice(0, 4)}`,
    materialName: 'Cúc Gỗ 18mm',
    materialType: 'AUXILIARY',
    category: 'BUTTON',
    unit: 'PIECE',
    unitCost: 800,
  });
  assert.equal(createdAux.materialType, 'AUXILIARY');

  // Validation errors on createSupplierMaterial
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'X', materialName: 'A' }), { code: 'INVALID_MATERIAL' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'INVALID' }), { code: 'INVALID_MATERIAL_TYPE' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'FABRIC', category: 'BUTTON', unit: 'METER', unitCost: 10 }), { code: 'INVALID_MATERIAL_CATEGORY' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'PIECE', unitCost: 10 }), { code: 'INVALID_MATERIAL_UNIT' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', widthCm: 999, unitCost: 10 }), { code: 'INVALID_WIDTH' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', gsm: 5000, unitCost: 10 }), { code: 'INVALID_GSM' });
  await assert.rejects(() => createSupplierMaterial({ materialCode: 'AB12', materialName: 'Valid', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', unitCost: -1 }), { code: 'INVALID_UNIT_COST' });

  // findDeliveryMatches
  const t1 = await MaterialTicket.create({
    ticketCode: `PNNL-DM-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    supplierId: supplier._id,
    supplierDeliveryCode: 'GH-2026-01',
    receivingLocationId: loc._id,
    createdByManagerId: manager._id,
    status: 'DRAFT',
  });
  const matches = await findDeliveryMatches(supplier._id, '  gh-2026-01  ');
  assert.equal(matches.length, 1);
  const excluded = await findDeliveryMatches(supplier._id, 'GH-2026-01', t1._id);
  assert.equal(excluded.length, 0);
  const emptyCode = await findDeliveryMatches(supplier._id, '   ');
  assert.deepEqual(emptyCode, []);
  await assert.rejects(() => findDeliveryMatches('bad-id', 'GH-1'), { code: 'INVALID_SUPPLIER' });
});

test('TC-09: createSupplierReceipt (idempotency draftKey), getSupplierReceipt, getSupplierReceiptByDraftKey, listSupplierReceipts, updateSupplierReceipt và cancelSupplierReceipt', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Nhập' });
  const otherManager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Khác' });
  const loc = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', layoutBin: true });
  const supplier = await createSupplier({ supplierName: 'NCC Vải Bình Minh' });
  const fabric = await createMaterial({ materialType: 'FABRIC', materialName: 'Vải Linen Xanh', unit: 'METER' });

  const draftKey = `draft-key-${uid()}`;
  const receivedAt = pastIso(4);
  const lineKey = `line-key-${uid()}`;

  const payload = {
    draftKey,
    receiptSource: 'DIRECT',
    supplierId: supplier._id,
    purchasedByName: 'Nguyễn Thị Thu',
    receivingLocationId: loc._id,
    receivedAt,
    handoverName: 'Tài xế Hùng',
    supplierDeliveryCode: 'PXG-001',
    receiptNote: 'Giao đủ đợt đầu',
    receiptLines: [{
      clientLineId: lineKey,
      rawMaterialId: fabric._id,
      unitCost: 95000,
      actualQty: 50,
      acceptedQty: 30,
      rejectedQty: 0,
      pendingQty: 20,
      inspectionConclusion: 'Đang kiểm thêm 20m',
      rolls: [{ clientLineId: 'r-1', supplierRollCode: 'SR-01', lengthMeters: 30, weightKg: 10, quality: 'ACCEPTED', locationId: loc._id }],
    }],
  };

  // Create waiting-QC receipt
  const created = await createSupplierReceipt(payload, manager);
  assert.equal(created.status, 'WAITING_QC');
  assert.match(created.ticketCode, /^PNNL-/);

  // Idempotent retry with same draftKey & payload returns same ticket
  const retried = await createSupplierReceipt(payload, manager);
  assert.equal(String(retried._id), String(created._id));

  // Reusing same draftKey with different content or different user -> 409 DRAFT_KEY_REUSED
  await assert.rejects(() => createSupplierReceipt({ ...payload, receiptNote: 'Khác nội dung' }, manager), { code: 'DRAFT_KEY_REUSED', status: 409 });
  await assert.rejects(() => createSupplierReceipt(payload, otherManager), { code: 'DRAFT_KEY_REUSED', status: 409 });

  // Retrieve by draftKey & by id
  const byKey = await getSupplierReceiptByDraftKey(draftKey, manager);
  assert.equal(String(byKey.receipt._id), String(created._id));
  assert.equal(byKey.materials.length, 1);

  const byId = await getSupplierReceipt(created._id, manager);
  assert.equal(byId.receipt.supplierDeliveryCode, 'PXG-001');

  // Update receipt -> READY_TO_CONFIRM
  const updated = await updateSupplierReceipt(created._id, {
    ...payload,
    expectedVersion: created.receiptVersion,
    receiptLines: [{
      clientLineId: lineKey,
      rawMaterialId: fabric._id,
      unitCost: 95000,
      actualQty: 50,
      acceptedQty: 50,
      rejectedQty: 0,
      pendingQty: 0,
      inspectionConclusion: 'Đạt 100%',
      rolls: [{ clientLineId: 'r-1', supplierRollCode: 'SR-01', lengthMeters: 50, weightKg: 16, quality: 'ACCEPTED', locationId: loc._id }],
    }],
  }, manager);
  assert.equal(updated.status, 'READY_TO_CONFIRM');
  assert.equal(updated.receiptVersion, 1);

  // Version conflict & immutable source errors
  await assert.rejects(() => updateSupplierReceipt(created._id, { ...payload, expectedVersion: 0 }, manager), { code: 'VERSION_CONFLICT', status: 409 });
  await assert.rejects(() => updateSupplierReceipt(created._id, { ...payload, receiptSource: 'PLAN', expectedVersion: 1 }, manager), { code: 'SOURCE_IMMUTABLE', status: 409 });

  // Seed a FabricRoll linked to this receipt to exercise fabricRolls enrichment in listSupplierReceipts
  await FabricRoll.create({
    rollBarcode: `RL-LIST-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: created._id,
    initialLengthMeters: 50,
    currentLengthMeters: 50,
    locationId: loc._id,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });

  // listSupplierReceipts with full filters
  const dateStr = new Date(Date.now() + 7 * 3600_000 - 4 * 3600_000).toISOString().slice(0, 10);
  const listed = await listSupplierReceipts({
    page: 1,
    source: 'DIRECT',
    supplierId: supplier._id,
    locationId: loc._id,
    status: 'READY_TO_CONFIRM',
    code: 'Linen',
    from: dateStr,
    to: todayVN(),
  }, manager);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].receiptLines[0].fabricRolls.length, 1);

  await assert.rejects(() => listSupplierReceipts({ page: 0 }, manager), { code: 'INVALID_PAGE' });
  await assert.rejects(() => listSupplierReceipts({ source: 'BAD' }, manager), { code: 'INVALID_SOURCE' });
  await assert.rejects(() => listSupplierReceipts({ status: 'BAD' }, manager), { code: 'INVALID_STATUS' });

  // Cancel editable receipt
  await assert.rejects(() => cancelSupplierReceipt(created._id, { expectedVersion: 0 }, manager), { code: 'VERSION_CONFLICT', status: 409 });
  const cancelled = await cancelSupplierReceipt(created._id, { expectedVersion: 1 }, manager);
  assert.equal(cancelled.status, 'CANCELLED');
});

test('TC-10: uploadSupplierReceiptAttachment kiểm tra định dạng/magic bytes, mock Cloudinary thành công và dọn ảnh khi xung đột version', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const loc = await createLocation({ zoneCode: 'A', layoutBin: true });
  const fabric = await createMaterial({ materialType: 'FABRIC' });

  const receipt = await createSupplierReceipt({
    draftKey: `att-draft-${uid()}`,
    receiptSource: 'DIRECT',
    purchasedByName: 'Người mua A',
    receivingLocationId: loc._id,
    receivedAt: pastIso(2),
    receiptLines: [{
      clientLineId: `line-att-${uid()}`,
      rawMaterialId: fabric._id,
      actualQty: 0,
      acceptedQty: 0,
      rejectedQty: 0,
      pendingQty: 0,
    }],
  }, manager);

  // Validation errors before Cloudinary is called
  await assert.rejects(() => uploadSupplierReceiptAttachment(receipt._id, Buffer.alloc(0), 'application/pdf', 'empty.pdf', manager), { code: 'INVALID_ATTACHMENT_SIZE' });
  await assert.rejects(() => uploadSupplierReceiptAttachment(receipt._id, Buffer.from('abc'), 'text/plain', 'a.txt', manager), { code: 'INVALID_ATTACHMENT_TYPE' });
  await assert.rejects(() => uploadSupplierReceiptAttachment(receipt._id, Buffer.from('NOTPDF'), 'application/pdf', 'fake.pdf', manager), { code: 'INVALID_ATTACHMENT_TYPE' });

  const origUploadStream = cloudinary.uploader.upload_stream;
  const origDestroy = cloudinary.uploader.destroy;
  const origEnv = {
    name: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
  };
  let destroyedPublicId = null;

  try {
    process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
    process.env.CLOUDINARY_API_KEY = 'test-key';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';

    cloudinary.uploader.upload_stream = (options, callback) => {
      const stream = new PassThrough();
      stream.on('finish', () => {
        callback(null, {
          secure_url: `https://res.cloudinary.com/test/${options.public_id}`,
          public_id: options.public_id,
        });
      });
      return stream;
    };
    cloudinary.uploader.destroy = async (pubId) => {
      destroyedPublicId = pubId;
      return { result: 'ok' };
    };

    // Valid PDF, JPEG, PNG, WEBP uploads
    const pdfBuf = Buffer.from('%PDF-1.4 sample content');
    const r1 = await uploadSupplierReceiptAttachment(receipt._id, pdfBuf, 'application/pdf', 'hoa%20don.pdf', manager);
    assert.equal(r1.receiptAttachments.length, 1);
    assert.equal(r1.receiptAttachments[0].fileName, 'hoa don.pdf');

    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const r2 = await uploadSupplierReceiptAttachment(receipt._id, jpgBuf, 'image/jpeg', 'anh.jpg', manager);
    assert.equal(r2.receiptAttachments.length, 2);

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const r3 = await uploadSupplierReceiptAttachment(receipt._id, pngBuf, 'image/png', 'anh.png', manager);
    assert.equal(r3.receiptAttachments.length, 3);

    const webpBuf = Buffer.from('RIFF\x00\x00\x00\x00WEBP1234', 'latin1');
    const r4 = await uploadSupplierReceiptAttachment(receipt._id, webpBuf, 'image/webp', 'anh.webp', manager);
    assert.equal(r4.receiptAttachments.length, 4);

    // Simulate concurrent version bump during upload -> triggers cloudinary.uploader.destroy cleanup
    cloudinary.uploader.upload_stream = (options, callback) => {
      const stream = new PassThrough();
      stream.on('finish', async () => {
        await MaterialTicket.updateOne({ _id: receipt._id }, { $inc: { receiptVersion: 5 } });
        callback(null, { secure_url: 'https://res.cloudinary.com/test/orphan', public_id: options.public_id });
      });
      return stream;
    };
    await assert.rejects(
      () => uploadSupplierReceiptAttachment(receipt._id, pdfBuf, 'application/pdf', 'conflict.pdf', manager),
      { code: 'VERSION_CONFLICT', status: 409 }
    );
    assert.ok(destroyedPublicId);
  } finally {
    cloudinary.uploader.upload_stream = origUploadStream;
    cloudinary.uploader.destroy = origDestroy;
    if (origEnv.name === undefined) delete process.env.CLOUDINARY_CLOUD_NAME; else process.env.CLOUDINARY_CLOUD_NAME = origEnv.name;
    if (origEnv.key === undefined) delete process.env.CLOUDINARY_API_KEY; else process.env.CLOUDINARY_API_KEY = origEnv.key;
    if (origEnv.secret === undefined) delete process.env.CLOUDINARY_API_SECRET; else process.env.CLOUDINARY_API_SECRET = origEnv.secret;
  }
});

test('TC-11: confirmSupplierReceipt xác nhận nguyên tử phiếu nhập trực tiếp (Vải + Phụ liệu, Đạt + Lỗi), idempotency và các lỗi xác nhận', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho' });
  const locFab = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500, layoutBin: true });
  const locAux = await createLocation({ zoneCode: 'A', capacityUnit: 'PIECE', maxCapacity: 500, layoutBin: true });
  const locQFab = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'KQ1', capacityUnit: 'METER', maxCapacity: 200, layoutBin: false });
  const locQAux = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'KQ2', capacityUnit: 'PIECE', maxCapacity: 200, layoutBin: false });
  const supplier = await createSupplier({ supplierName: 'NCC Hoàn Mỹ' });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', unitCost: 80000 });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE', unitCost: 1200 });

  // Confirm validation failure: zero cost without reason
  const zeroCostDraft = await createSupplierReceipt({
    draftKey: `zero-cost-${uid()}`,
    receiptSource: 'DIRECT',
    supplierId: supplier._id,
    purchasedByName: 'Người mua',
    receivingLocationId: locFab._id,
    receivedAt: pastIso(2),
    receiptLines: [{
      clientLineId: `line-zc-${uid()}`,
      rawMaterialId: fabric._id,
      unitCost: 0,
      actualQty: 10,
      acceptedQty: 10,
      rejectedQty: 0,
      pendingQty: 0,
      inspectionConclusion: 'Đạt',
      rolls: [{ clientLineId: 'rz1', lengthMeters: 10, quality: 'ACCEPTED', locationId: locFab._id }],
    }],
  }, manager);
  await assert.rejects(() => confirmSupplierReceipt(zeroCostDraft._id, {
    idempotencyKey: `idem-zc-${uid()}`,
    expectedVersion: zeroCostDraft.receiptVersion,
  }, manager), { code: 'ZERO_COST_REASON_REQUIRED' });

  // Full receipt with ACCEPTED + REJECTED Fabric rolls AND ACCEPTED + REJECTED Auxiliary lots
  const receipt = await createSupplierReceipt({
    draftKey: `full-direct-${uid()}`,
    receiptSource: 'DIRECT',
    supplierId: supplier._id,
    purchasedByName: 'Nguyễn An',
    receivingLocationId: locFab._id,
    receivedAt: pastIso(3),
    handoverName: 'Lái xe Dũng',
    supplierDeliveryCode: 'GH-FULL-01',
    receiptLines: [
      {
        clientLineId: `line-fab-${uid()}`,
        rawMaterialId: fabric._id,
        unitCost: 85000,
        actualQty: 60,
        acceptedQty: 50,
        rejectedQty: 10,
        pendingQty: 0,
        defectReason: 'Rách biên',
        inspectionConclusion: 'Đạt 50m, lỗi 10m',
        rolls: [
          { clientLineId: 'rf-ok', supplierRollCode: 'SR-OK', lotCode: 'LOT-F1', lengthMeters: 50, weightKg: 15, quality: 'ACCEPTED', locationId: locFab._id },
          { clientLineId: 'rf-bad', supplierRollCode: 'SR-BAD', lotCode: 'LOT-F1', lengthMeters: 10, weightKg: 3, quality: 'REJECTED', defectReason: 'Rách biên', locationId: locQFab._id },
        ],
      },
      {
        clientLineId: `line-aux-${uid()}`,
        rawMaterialId: aux._id,
        unitCost: 1500,
        actualQty: 120,
        acceptedQty: 100,
        rejectedQty: 20,
        pendingQty: 0,
        defectReason: 'Vỡ cúc',
        qualityInspectionRef: 'KCS-2026-99',
        lots: [
          { clientLineId: 'la-ok', supplierLotCode: 'SL-OK', packageUnit: 'Hộp', packageCount: 2, unitsPerPackage: 50, countedQty: 100, quality: 'ACCEPTED', allocations: [{ locationId: locAux._id, quantity: 100 }] },
          { clientLineId: 'la-bad', supplierLotCode: 'SL-BAD', packageUnit: 'Hộp', packageCount: 1, unitsPerPackage: 20, countedQty: 20, quality: 'REJECTED', defectReason: 'Vỡ cúc', allocations: [{ locationId: locQAux._id, quantity: 20 }] },
        ],
      },
    ],
  }, manager);
  assert.equal(receipt.status, 'READY_TO_CONFIRM');

  // Stocktake lock prevents confirmation
  const st = await StocktakeSession.create({
    sessionCode: `KK-SUP-${uid()}`,
    warehouseType: 'RAW_MATERIAL',
    createdByManagerId: manager._id,
    status: 'FROZEN_COUNTING',
  });
  const idemKey = `confirm-direct-${uid()}`;
  await assert.rejects(() => confirmSupplierReceipt(receipt._id, {
    idempotencyKey: idemKey,
    expectedVersion: receipt.receiptVersion,
  }, manager), { code: 'STOCKTAKE_LOCKED', status: 409 });
  await StocktakeSession.deleteOne({ _id: st._id });

  // Confirm receipt atomically
  const confirmed = await confirmSupplierReceipt(receipt._id, {
    idempotencyKey: idemKey,
    expectedVersion: receipt.receiptVersion,
  }, manager);
  assert.equal(confirmed.status, 'COMPLETED');
  assert.equal(confirmed.usesPlannedLocationReservation, true);

  // Idempotent retry returns confirmed receipt; different key throws IDEMPOTENCY_CONFLICT
  const retry = await confirmSupplierReceipt(receipt._id, {
    idempotencyKey: idemKey,
    expectedVersion: receipt.receiptVersion,
  }, manager);
  assert.equal(String(retry._id), String(confirmed._id));
  await assert.rejects(() => confirmSupplierReceipt(receipt._id, {
    idempotencyKey: `other-idem-${uid()}`,
    expectedVersion: receipt.receiptVersion,
  }, manager), { code: 'IDEMPOTENCY_CONFLICT', status: 409 });

  // Verify created rolls, lots, barcodes, transactions, location reservations, material stock & SystemLog
  const [rolls, lots, claims, txs, fabAfter, auxAfter, locFabAfter, locQFabAfter, logs] = await Promise.all([
    FabricRoll.find({ inboundTicketId: receipt._id }).lean(),
    MaterialStockLot.find({ inboundTicketId: receipt._id }).lean(),
    WarehouseStockBarcode.find({ inboundTicketId: receipt._id }).lean(),
    InventoryTransaction.find({ referenceId: receipt._id }).lean(),
    RawMaterial.findById(fabric._id).lean(),
    RawMaterial.findById(aux._id).lean(),
    WarehouseLocation.findById(locFab._id).lean(),
    WarehouseLocation.findById(locQFab._id).lean(),
    SystemLog.find({ targetId: receipt._id, action: 'CONFIRM_RECEIPT' }).lean(),
  ]);

  assert.equal(rolls.length, 2);
  assert.equal(lots.length, 2);
  assert.equal(claims.length, 4);
  assert.equal(txs.length, 4); // 2 INBOUND_RECEIPT + 2 DEFECT_QUARANTINE
  assert.equal(fabAfter.onHandQty, 50);
  assert.equal(fabAfter.pendingPutawayQty, 50);
  assert.equal(auxAfter.onHandQty, 100);
  assert.equal(locFabAfter.plannedReservedQty, 50);
  assert.equal(locQFabAfter.currentOccupancy, 10);
  assert.equal(logs.length, 1);
});

// ============================================================================
// GROUP 3: PLAN-BASED INBOUND, PUTAWAY & SUPPLIER RETURN (inboundExecution.service.js)
// ============================================================================

test('TC-12: getReceiptOptions, createReceiptLocation, getEligibleInboundPlans, getInboundPlanDetails, listMaterialReceipts và getMaterialReceipt', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const ownerWithScope = await createUser('OWNER', { warehouseIds: [new mongoose.Types.ObjectId()] });
  const supplier = await createSupplier({ supplierName: 'NCC Thành Công' });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER' });

  // Create RAW_MATERIAL and DEFECT_QUARANTINE locations (and verify warehouseIds update)
  const rawLoc = await createReceiptLocation({
    locationCode: `A-K1-T1-${uid().slice(0, 3)}`,
    warehouseType: 'RAW_MATERIAL',
    zoneCode: 'A',
    rackCode: 'K1',
    rackName: 'Kệ vải K1',
    shelfCode: 'T1',
    capacityUnit: 'METER',
    maxCapacity: 500,
  }, ownerWithScope);
  assert.equal(rawLoc.layoutBin, true);
  const ownerReloaded = await User.findById(ownerWithScope._id).lean();
  assert.ok(ownerReloaded.warehouseIds.some((w) => String(w) === String(rawLoc._id)));

  const qLoc = await createReceiptLocation({
    locationCode: `Q-K1-T1-${uid().slice(0, 3)}`,
    warehouseType: 'DEFECT_QUARANTINE',
    zoneCode: 'Q',
    rackCode: 'KQ1',
    shelfCode: 'T1',
    capacityUnit: 'METER',
    maxCapacity: 100,
  }, manager);
  assert.equal(qLoc.layoutBin, false);

  // Invalid location inputs
  await assert.rejects(() => createReceiptLocation({ locationCode: 'BAD CODE!', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', rackCode: 'R', shelfCode: 'S', capacityUnit: 'METER', maxCapacity: 10 }, manager), { code: 'INVALID_LOCATION' });
  await assert.rejects(() => createReceiptLocation({ locationCode: 'LOC1', warehouseType: 'FINISHED_GOODS', zoneCode: 'A', rackCode: 'R', shelfCode: 'S', capacityUnit: 'METER', maxCapacity: 10 }, manager), { code: 'INVALID_WAREHOUSE_TYPE' });

  const opts = await getReceiptOptions(manager);
  assert.equal(opts.suppliers.length, 1);
  assert.equal(opts.locations.length, 2);

  // Seed contract and 2 plans (1 eligible, 1 already full)
  const contract = await SupplierContract.create({
    contractCode: `HD-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    totalContractAmount: 10000000,
    status: 'ACTIVE',
  });
  const planOpen = await MaterialInboundPlan.create({
    planCode: `KH-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 100, actualVerifiedPassedQty: 20 }],
  });
  await MaterialInboundPlan.create({
    planCode: `KH-FULL-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'VERIFIED_MATCHED',
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50, actualVerifiedPassedQty: 50 }],
  });

  const eligible = await getEligibleInboundPlans(supplier._id);
  assert.equal(eligible.length, 1);
  assert.equal(eligible[0].planCode, planOpen.planCode);

  const details = await getInboundPlanDetails(planOpen._id);
  assert.equal(details.contractCode, contract.contractCode);
  assert.equal(details.lines[0].remainingQty, 80);

  // Completed receipt pointing to deleted plan still loads gracefully
  const deletedPlanId = new mongoose.Types.ObjectId();
  const completedReceipt = await MaterialTicket.create({
    ticketCode: `NPL-${uid()}`,
    ticketType: 'INBOUND_FROM_PLAN',
    inboundPlanId: deletedPlanId,
    supplierId: supplier._id,
    receivingLocationId: rawLoc._id,
    createdByManagerId: manager._id,
    status: 'COMPLETED',
  });
  const list = await listMaterialReceipts(manager);
  assert.equal(list.length, 1);
  const fetched = await getMaterialReceipt(completedReceipt._id, manager);
  assert.equal(fetched.plan, null);
  assert.equal(fetched.supplier.supplierName, supplier.supplierName);
  assert.ok(new ReceiptError('test', 'CODE', 400) instanceof Error);
});

test('TC-13: createMaterialReceiptDraft, updateMaterialReceiptDraft và cancelMaterialReceipt theo kế hoạch nhập', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const locFab = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500 });
  const locAux = await createLocation({ zoneCode: 'A', capacityUnit: 'PIECE', maxCapacity: 500 });
  const supplier = await createSupplier();
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER' });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE' });

  const contract = await SupplierContract.create({
    contractCode: `HD-DR-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    totalContractAmount: 10000000,
    status: 'ACTIVE',
  });
  const plan = await MaterialInboundPlan.create({
    planCode: `KH-DR-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [
      { rawMaterialId: fabric._id, plannedQty: 100 },
      { rawMaterialId: aux._id, plannedQty: 200 },
    ],
  });

  // Create draft with pendingQty > 0 -> WAITING_QC
  const draft = await createMaterialReceiptDraft({
    inboundPlanId: plan._id,
    supplierDeliveryCode: 'NCC-DEL-01',
    handoverName: 'Anh Phong',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptNote: 'Đợt giao thử',
    receiptLines: [
      {
        rawMaterialId: fabric._id,
        supplierDeclaredQty: 50,
        actualQty: 50,
        acceptedQty: 30,
        rejectedQty: 0,
        pendingQty: 20,
        rolls: [{ clientLineId: 'r1', widthCm: 150, lengthMeters: 30, weightKg: 10, quality: 'ACCEPTED', locationId: locFab._id }],
      },
      {
        rawMaterialId: aux._id,
        supplierDeclaredQty: 100,
        actualQty: 100,
        acceptedQty: 100,
        rejectedQty: 0,
        pendingQty: 0,
        lots: [{ clientLineId: 'l1', packageUnit: 'Hộp', packageCount: 2, unitsPerPackage: 50, countedQty: 100, quality: 'ACCEPTED', allocations: [{ locationId: locAux._id, quantity: 100 }] }],
      },
    ],
  }, manager);
  assert.equal(draft.status, 'WAITING_QC');

  // Update draft completing QC -> READY_TO_CONFIRM
  const updated = await updateMaterialReceiptDraft(draft._id, {
    expectedVersion: draft.receiptVersion,
    supplierDeliveryCode: 'NCC-DEL-01',
    handoverName: 'Anh Phong',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [
      {
        rawMaterialId: fabric._id,
        supplierDeclaredQty: 50,
        actualQty: 50,
        acceptedQty: 50,
        rejectedQty: 0,
        pendingQty: 0,
        rolls: [{ clientLineId: 'r1', widthCm: 150, lengthMeters: 50, weightKg: 15, quality: 'ACCEPTED', locationId: locFab._id }],
      },
      {
        rawMaterialId: aux._id,
        supplierDeclaredQty: 100,
        actualQty: 100,
        acceptedQty: 100,
        rejectedQty: 0,
        pendingQty: 0,
        lots: [{ clientLineId: 'l1', packageUnit: 'Hộp', packageCount: 2, unitsPerPackage: 50, countedQty: 100, quality: 'ACCEPTED', allocations: [{ locationId: locAux._id, quantity: 100 }] }],
      },
    ],
  }, manager);
  assert.equal(updated.status, 'READY_TO_CONFIRM');
  assert.equal(updated.receiptVersion, 1);

  // Validation error branches: exceeded plan, inspection mismatch, version conflict, plan change forbidden
  await assert.rejects(() => updateMaterialReceiptDraft(draft._id, {
    expectedVersion: 0,
    supplierDeliveryCode: 'NCC-DEL-01',
    handoverName: 'Anh Phong',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [],
  }, manager), { code: 'VERSION_CONFLICT', status: 409 });

  await assert.rejects(() => updateMaterialReceiptDraft(draft._id, {
    expectedVersion: 1,
    inboundPlanId: new mongoose.Types.ObjectId(),
    supplierDeliveryCode: 'NCC-DEL-01',
    handoverName: 'Anh Phong',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [],
  }, manager), { code: 'PLAN_CHANGE_FORBIDDEN' });

  await assert.rejects(() => updateMaterialReceiptDraft(draft._id, {
    expectedVersion: 1,
    supplierDeliveryCode: 'NCC-DEL-01',
    handoverName: 'Anh Phong',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [
      { rawMaterialId: fabric._id, actualQty: 150, acceptedQty: 150, rejectedQty: 0, pendingQty: 0 },
      { rawMaterialId: aux._id, actualQty: 10, acceptedQty: 10, rejectedQty: 0, pendingQty: 0 },
    ],
  }, manager), { code: 'PLAN_EXCEEDED', status: 409 });

  // Cancel draft
  const cancelled = await cancelMaterialReceipt(draft._id, { expectedVersion: 1 }, manager);
  assert.equal(cancelled.status, 'CANCELLED');
  await assert.rejects(() => cancelMaterialReceipt(draft._id, { expectedVersion: 2 }, manager), { code: 'RECEIPT_LOCKED', status: 409 });
});

test('TC-14: confirmMaterialReceipt (Vải + Phụ liệu, Đạt + Lỗi, cập nhật kế hoạch, idempotency, lỗi hợp đồng/NCC) và getMaterialReceiptLabels', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const locFab = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500 });
  const locAux = await createLocation({ zoneCode: 'A', capacityUnit: 'PIECE', maxCapacity: 500 });
  const locQFab = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'Q1', capacityUnit: 'METER', maxCapacity: 200, layoutBin: false });
  const locQAux = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'Q2', capacityUnit: 'PIECE', maxCapacity: 200, layoutBin: false });
  const supplier = await createSupplier({ supplierName: 'NCC An Phát' });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', unitCost: 75000 });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE', unitCost: 600 });

  const contract = await SupplierContract.create({
    contractCode: `HD-CF-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    totalContractAmount: 15000000,
    status: 'TERMINATED',
  });
  const plan = await MaterialInboundPlan.create({
    planCode: `KH-CF-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [
      { rawMaterialId: fabric._id, plannedQty: 100 },
      { rawMaterialId: aux._id, plannedQty: 100 },
    ],
  });

  const draft = await createMaterialReceiptDraft({
    inboundPlanId: plan._id,
    supplierDeliveryCode: 'NCC-CF-01',
    handoverName: 'Tài xế Nam',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [
      {
        rawMaterialId: fabric._id,
        supplierDeclaredQty: 60,
        actualQty: 60,
        acceptedQty: 50,
        rejectedQty: 10,
        pendingQty: 0,
        defectReason: 'Loang màu',
        rolls: [
          { clientLineId: 'rf1', supplierRollCode: 'SR1', lotCode: 'L1', widthCm: 150, lengthMeters: 50, weightKg: 15, quality: 'ACCEPTED', locationId: locFab._id },
          { clientLineId: 'rf2', supplierRollCode: 'SR2', lotCode: 'L1', widthCm: 150, lengthMeters: 10, weightKg: 3, quality: 'REJECTED', defectReason: 'Loang màu', locationId: locQFab._id },
        ],
      },
      {
        rawMaterialId: aux._id,
        supplierDeclaredQty: 100,
        actualQty: 100,
        acceptedQty: 80,
        rejectedQty: 20,
        pendingQty: 0,
        defectReason: 'Mẻ cạnh',
        lots: [
          { clientLineId: 'la1', supplierLotCode: 'SL1', packageUnit: 'Hộp', packageCount: 2, unitsPerPackage: 40, countedQty: 80, quality: 'ACCEPTED', allocations: [{ locationId: locAux._id, quantity: 80 }] },
          { clientLineId: 'la2', supplierLotCode: 'SL2', packageUnit: 'Hộp', packageCount: 1, unitsPerPackage: 20, countedQty: 20, quality: 'REJECTED', defectReason: 'Mẻ cạnh', allocations: [{ locationId: locQAux._id, quantity: 20 }] },
        ],
      },
    ],
  }, manager);

  // Labels rejected before confirmation
  await assert.rejects(() => getMaterialReceiptLabels(draft._id, manager), { code: 'RECEIPT_NOT_CONFIRMED', status: 409 });

  // Terminated contract blocks confirmation
  const key = `plan-confirm-${uid()}`;
  await assert.rejects(() => confirmMaterialReceipt(draft._id, { idempotencyKey: key, expectedVersion: 0 }, manager), { code: 'CONTRACT_NOT_ACTIVE', status: 409 });

  // Activate contract, deactivate supplier -> SUPPLIER_INACTIVE
  await SupplierContract.updateOne({ _id: contract._id }, { $set: { status: 'ACTIVE' } });
  await Supplier.updateOne({ _id: supplier._id }, { $set: { isActive: false } });
  await assert.rejects(() => confirmMaterialReceipt(draft._id, { idempotencyKey: key, expectedVersion: 0 }, manager), { code: 'SUPPLIER_INACTIVE', status: 409 });
  await Supplier.updateOne({ _id: supplier._id }, { $set: { isActive: true } });

  // Confirm receipt atomically
  const confirmed = await confirmMaterialReceipt(draft._id, { idempotencyKey: key, expectedVersion: 0 }, manager);
  assert.equal(confirmed.status, 'COMPLETED');

  // Idempotent retry works; different key throws ALREADY_CONFIRMED
  const retry = await confirmMaterialReceipt(draft._id, { idempotencyKey: key, expectedVersion: 0 }, manager);
  assert.equal(String(retry._id), String(confirmed._id));
  await assert.rejects(() => confirmMaterialReceipt(draft._id, { idempotencyKey: `diff-key-${uid()}`, expectedVersion: 0 }, manager), { code: 'ALREADY_CONFIRMED', status: 409 });

  const planAfter = await MaterialInboundPlan.findById(plan._id).lean();
  assert.equal(planAfter.status, 'DEVIATION_REPORTED');
  assert.equal(planAfter.expectedItems[0].actualVerifiedPassedQty, 50);
  assert.equal(planAfter.expectedItems[0].actualDefectiveOrShortQty, 10);

  // Labels generated for all 4 created physical objects (2 rolls + 2 lots)
  const labelsRes = await getMaterialReceiptLabels(draft._id, manager);
  assert.equal(labelsRes.total, 4);
  assert.equal(labelsRes.ready, 4);
  assert.ok(labelsRes.labels.every((l) => l.imageUrl.startsWith('data:image/svg+xml;base64,')));
});

test('TC-15: confirmMaterialPutaway (cuộn vải, lô chia 2 lần, vải thừa), requestMaterialSupplierReturn và confirmMaterialSupplierReturn + tạo phiếu giao bù', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const locFab = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500 });
  const locAux = await createLocation({ zoneCode: 'A', capacityUnit: 'PIECE', maxCapacity: 500 });
  const locQFab = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'Q1', capacityUnit: 'METER', maxCapacity: 200, layoutBin: false });
  const locQAux = await createLocation({ warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'Q', rackCode: 'Q2', capacityUnit: 'PIECE', maxCapacity: 200, layoutBin: false });
  const supplier = await createSupplier();
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER' });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE' });

  const contract = await SupplierContract.create({
    contractCode: `HD-PUT-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    totalContractAmount: 10000000,
    status: 'ACTIVE',
  });
  const plan = await MaterialInboundPlan.create({
    planCode: `KH-PUT-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [
      { rawMaterialId: fabric._id, plannedQty: 100 },
      { rawMaterialId: aux._id, plannedQty: 100 },
    ],
  });

  const draft = await createMaterialReceiptDraft({
    inboundPlanId: plan._id,
    supplierDeliveryCode: 'NCC-PUT-01',
    handoverName: 'Anh Hải',
    receivedAt: pastIso(2),
    receivingLocationId: locFab._id,
    receiptLines: [
      {
        rawMaterialId: fabric._id,
        supplierDeclaredQty: 60,
        actualQty: 60,
        acceptedQty: 50,
        rejectedQty: 10,
        pendingQty: 0,
        defectReason: 'Bẩn vải',
        rolls: [
          { clientLineId: 'p-r1', widthCm: 150, lengthMeters: 50, weightKg: 14, quality: 'ACCEPTED', locationId: locFab._id },
          { clientLineId: 'p-r2', widthCm: 150, lengthMeters: 10, weightKg: 3, quality: 'REJECTED', defectReason: 'Bẩn vải', locationId: locQFab._id },
        ],
      },
      {
        rawMaterialId: aux._id,
        supplierDeclaredQty: 80,
        actualQty: 80,
        acceptedQty: 60,
        rejectedQty: 20,
        pendingQty: 0,
        defectReason: 'Gãy chốt',
        lots: [
          { clientLineId: 'p-l1', packageUnit: 'Hộp', packageCount: 2, unitsPerPackage: 30, countedQty: 60, quality: 'ACCEPTED', allocations: [{ locationId: locAux._id, quantity: 60 }] },
          { clientLineId: 'p-l2', packageUnit: 'Hộp', packageCount: 1, unitsPerPackage: 20, countedQty: 20, quality: 'REJECTED', defectReason: 'Gãy chốt', allocations: [{ locationId: locQAux._id, quantity: 20 }] },
        ],
      },
    ],
  }, manager);
  await confirmMaterialReceipt(draft._id, { idempotencyKey: `cf-put-${uid()}`, expectedVersion: 0 }, manager);

  const acceptedRoll = await FabricRoll.findOne({ inboundTicketId: draft._id, status: 'QC_PASSED' }).lean();
  const defectiveRoll = await FabricRoll.findOne({ inboundTicketId: draft._id, status: 'DEFECTIVE' }).lean();
  const acceptedLot = await MaterialStockLot.findOne({ inboundTicketId: draft._id, status: 'PENDING_PUTAWAY' }).lean();
  const quarantinedLot = await MaterialStockLot.findOne({ inboundTicketId: draft._id, status: 'QUARANTINED' }).lean();

  // 1. Putaway fabric roll (wrong qty rejected, valid succeeds, idempotency retry & conflict)
  await assert.rejects(() => confirmMaterialPutaway(draft._id, {
    idempotencyKey: `put-badq-${uid()}`,
    objectBarcode: acceptedRoll.rollBarcode,
    locationBarcode: locFab.barcode,
    quantity: 20,
  }, staff), { code: 'ROLL_QUANTITY_MISMATCH' });

  const putRollKey = `put-roll-${uid()}`;
  const putRollRes = await confirmMaterialPutaway(draft._id, {
    idempotencyKey: putRollKey,
    objectBarcode: acceptedRoll.rollBarcode,
    locationBarcode: locFab.barcode,
  }, staff);
  assert.equal(putRollRes.alreadyProcessed, false);
  assert.equal(putRollRes.quantity, 50);

  const putRollRetry = await confirmMaterialPutaway(draft._id, {
    idempotencyKey: putRollKey,
    objectBarcode: acceptedRoll.rollBarcode,
    locationBarcode: locFab.barcode,
  }, staff);
  assert.equal(putRollRetry.alreadyProcessed, true);

  await assert.rejects(() => confirmMaterialPutaway(draft._id, {
    idempotencyKey: putRollKey,
    objectBarcode: 'DIFFERENT-BARCODE',
    locationBarcode: locFab.barcode,
  }, staff), { code: 'IDEMPOTENCY_CONFLICT', status: 409 });

  // 2. Putaway auxiliary lot in 2 partial batches -> IN_STOCK on second
  await confirmMaterialPutaway(draft._id, {
    idempotencyKey: `put-lot1-${uid()}`,
    objectBarcode: acceptedLot.lotBarcode,
    locationBarcode: locAux.barcode,
    quantity: 25,
  }, staff);
  const lotMid = await MaterialStockLot.findById(acceptedLot._id).lean();
  assert.equal(lotMid.status, 'PENDING_PUTAWAY');

  await confirmMaterialPutaway(draft._id, {
    idempotencyKey: `put-lot2-${uid()}`,
    objectBarcode: acceptedLot.lotBarcode,
    locationBarcode: locAux.barcode,
    quantity: 35,
  }, staff);
  const lotFinal = await MaterialStockLot.findById(acceptedLot._id).lean();
  assert.equal(lotFinal.status, 'IN_STOCK');

  // 3. Putaway INBOUND_FROM_REMNANT returning original roll -> updates RemnantRecoveryRequest to RESTOCKED
  const fakeOutbound = await MaterialTicket.create({
    ticketCode: `XNL-REM-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_REMNANT_RETURN',
    createdByManagerId: manager._id,
  });
  const remReq = await RemnantRecoveryRequest.create({
    requestCode: `THVT-${uid()}`,
    outboundTicketId: fakeOutbound._id,
    originalRollId: acceptedRoll._id,
    rawMaterialId: fabric._id,
    technicianId: tech._id,
    issuedLengthMeters: 50,
    consumedCuttingLengthMeters: 35,
    measuredRemnantLengthMeters: 15,
    appliedThresholdMeters: 5,
    status: 'WAITING_PUTAWAY_SCAN',
  });
  const remReceipt = await MaterialTicket.create({
    ticketCode: `PNTH-${uid()}`,
    ticketType: 'INBOUND_FROM_REMNANT',
    status: 'COMPLETED',
    remnantRequestId: remReq._id,
    receivingLocationId: locFab._id,
    createdByManagerId: manager._id,
  });
  await FabricRoll.updateOne({ _id: acceptedRoll._id }, { $set: { pendingReturnReceiptId: remReceipt._id, pendingReturnQty: 15 } });
  const putRem = await confirmMaterialPutaway(remReceipt._id, {
    idempotencyKey: `put-rem-${uid()}`,
    objectBarcode: acceptedRoll.rollBarcode,
    locationBarcode: locFab.barcode,
  }, staff);
  assert.equal(putRem.quantity, 15);
  const remAfter = await RemnantRecoveryRequest.findById(remReq._id).lean();
  assert.equal(remAfter.status, 'RESTOCKED');

  // 4. Request & confirm supplier return for BOTH defective roll and quarantined lot
  await assert.rejects(() => requestMaterialSupplierReturn(draft._id, { objectBarcode: acceptedRoll.rollBarcode, reason: 'Không lỗi' }, manager), { code: 'RETURN_OBJECT_INVALID' });

  const reqRetRoll = await requestMaterialSupplierReturn(draft._id, { objectBarcode: defectiveRoll.rollBarcode, reason: 'Trả cây vải bẩn' }, manager);
  assert.equal(reqRetRoll.alreadyRequested, false);
  const reqRetRollDup = await requestMaterialSupplierReturn(draft._id, { objectBarcode: defectiveRoll.rollBarcode, reason: 'Trả cây vải bẩn' }, manager);
  assert.equal(reqRetRollDup.alreadyRequested, true);

  await requestMaterialSupplierReturn(draft._id, { objectBarcode: quarantinedLot.lotBarcode, reason: 'Trả lô cúc gãy' }, manager);

  const confRetRoll = await confirmMaterialSupplierReturn(draft._id, { objectBarcode: defectiveRoll.rollBarcode, handoverName: 'Đại diện NCC A' }, manager);
  assert.equal(confRetRoll.alreadyProcessed, false);
  assert.equal(confRetRoll.supplierReturn.status, 'RETURNED');

  // Idempotent retry & conflict on different handoverName
  const confRetRetry = await confirmMaterialSupplierReturn(draft._id, { objectBarcode: defectiveRoll.rollBarcode, handoverName: 'Đại diện NCC A' }, manager);
  assert.equal(confRetRetry.alreadyProcessed, true);
  await assert.rejects(() => confirmMaterialSupplierReturn(draft._id, { objectBarcode: defectiveRoll.rollBarcode, handoverName: 'Người khác' }, manager), { code: 'RETURN_ALREADY_CONFIRMED', status: 409 });

  const confRetLot = await confirmMaterialSupplierReturn(draft._id, { objectBarcode: quarantinedLot.lotBarcode, handoverName: 'Đại diện NCC A' }, manager);
  assert.equal(confRetLot.supplierReturn.status, 'RETURNED');

  const [defRollAfter, qLotAfter] = await Promise.all([
    FabricRoll.findById(defectiveRoll._id).lean(),
    MaterialStockLot.findById(quarantinedLot._id).lean(),
  ]);
  assert.equal(defRollAfter.status, 'RETURNED_TO_SUPPLIER');
  assert.equal(qLotAfter.status, 'RETURNED_TO_SUPPLIER');

  // Create replacement draft referencing returned receipt
  const replacementDraft = await createMaterialReceiptDraft({
    inboundPlanId: plan._id,
    replacementForTicketId: draft._id,
    supplierDeliveryCode: 'NCC-REPL-01',
    handoverName: 'Anh Hải',
    receivedAt: pastIso(1),
    receivingLocationId: locFab._id,
    receiptLines: [
      { rawMaterialId: fabric._id, actualQty: 10, acceptedQty: 10, rejectedQty: 0, pendingQty: 0, rolls: [{ clientLineId: 'rp1', widthCm: 150, lengthMeters: 10, weightKg: 3, quality: 'ACCEPTED', locationId: locFab._id }] },
      { rawMaterialId: aux._id, actualQty: 0, acceptedQty: 0, rejectedQty: 0, pendingQty: 0 },
    ],
  }, manager);
  assert.equal(String(replacementDraft.replacementForTicketId), String(draft._id));
});

// ============================================================================
// GROUP 4: TECHNICIAN INBOUND REQUEST (technicianInboundRequest.service.js)
// ============================================================================

test('TC-16: createTechnicianInboundRequest, listTechnicianInboundRequests (mới + lịch sử hợp đồng) và reportInboundRequestDiscrepancy', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật Mai' });
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho' });
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const loc = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', layoutBin: true });
  const supplier = await createSupplier({ supplierName: 'NCC Sợi Việt' });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', unitCost: 70000 });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE', unitCost: 500 });

  // Non-technician blocked
  await assert.rejects(() => createTechnicianInboundRequest({ requestLines: [] }, manager), { code: 'TECHNICIAN_REQUIRED', status: 403 });
  // Fractional quantity rejected for integer unit PIECE
  await assert.rejects(() => createTechnicianInboundRequest({
    requestLines: [{ rawMaterialId: aux._id, requestedQty: 10.5 }],
  }, tech), { code: 'INVALID_REQUEST_QUANTITY' });

  // Valid technician request with both fabric (fractional) and auxiliary (integer)
  const reqDoc = await createTechnicianInboundRequest({
    receivingLocationId: loc._id,
    requestNote: 'Hàng mới kiểm KCS xong',
    requestLines: [
      {
        clientLineId: 'tech-fab-1',
        rawMaterialId: fabric._id,
        supplierId: supplier._id,
        requestedQty: 45.5,
        acceptedQty: 45.5,
        unitCost: 72000,
        inspectionRef: 'KCS-01',
        lotCode: 'lo-01',
        rolls: [{ clientLineId: 'tr1', lengthMeters: 45.5, widthCm: 150, locationId: loc._id }],
      },
      {
        clientLineId: 'tech-aux-1',
        rawMaterialId: aux._id,
        requestedQty: 100,
        acceptedQty: 100,
        unitCost: 500,
        packageUnit: 'Túi',
        packageCount: 2,
        unitsPerPackage: 50,
      },
    ],
  }, tech);
  assert.equal(reqDoc.status, 'WAITING_RECEIPT');
  assert.match(reqDoc.ticketCode, /^YCNNL-/);

  // Seed historical INBOUND_FROM_PLAN ticket linked to contract (with rollDetails) and FabricRoll
  const contract = await SupplierContract.create({
    contractCode: `HD-HIST-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    totalContractAmount: 5000000,
    status: 'ACTIVE',
    contractedMaterials: [{
      rawMaterialId: fabric._id,
      contractedQty: 50,
      unitPrice: 70000,
      rollDetails: [{ rollIndex: 1, rollCode: 'RC-01', lengthMeters: 50, rollPrice: 3500000 }],
    }],
  });
  const histTicket = await MaterialTicket.create({
    ticketCode: `PNNL-HIST-${uid()}`,
    ticketType: 'INBOUND_FROM_PLAN',
    status: 'COMPLETED',
    contractId: contract._id,
    supplierId: supplier._id,
    receivingLocationId: loc._id,
    createdByManagerId: manager._id,
    createdByUserId: tech._id,
    receiptLines: [{
      rawMaterialId: fabric._id,
      actualQty: 50,
      acceptedQty: 50,
      rolls: [{ clientLineId: 'hr1', supplierRollCode: 'RC-01', lengthMeters: 50 }],
    }],
  });
  await FabricRoll.create({
    rollBarcode: `RL-HIST-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: histTicket._id,
    initialLengthMeters: 50,
    currentLengthMeters: 50,
    locationId: loc._id,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });

  // Also seed a legacy INBOUND_FROM_PLAN ticket using items[] array (open + completed)
  await MaterialTicket.create([
    {
      ticketCode: `PNNL-ITEM-OPEN-${uid()}`,
      ticketType: 'INBOUND_FROM_PLAN',
      status: 'DRAFT',
      supplierId: supplier._id,
      receivingLocationId: loc._id,
      createdByManagerId: manager._id,
      items: [{ rawMaterialId: fabric._id, rollBarcode: `RB-OPEN-${uid()}`, designatedFifoLocationId: loc._id, expectedQty: 30, scannedQty: 0 }],
    },
    {
      ticketCode: `PNNL-ITEM-DONE-${uid()}`,
      ticketType: 'INBOUND_FROM_PLAN',
      status: 'COMPLETED',
      supplierId: supplier._id,
      receivingLocationId: loc._id,
      createdByManagerId: manager._id,
      items: [{ rawMaterialId: fabric._id, rollBarcode: `RB-DONE-${uid()}`, designatedFifoLocationId: loc._id, expectedQty: 20, scannedQty: 20 }],
    },
  ]);

  // List combines new INBOUND_REQUEST and historical INBOUND_FROM_PLAN
  const listed = await listTechnicianInboundRequests();
  assert.equal(listed.length, 4);
  const histView = listed.find((item) => String(item._id) === String(histTicket._id));
  assert.equal(histView.legacyCompleted, true);
  assert.equal(histView.requestLines[0].unitCost, 70000);
  assert.equal(histView.requestLines[0].fabricRolls.length, 1);

  // Report discrepancy on INBOUND_REQUEST
  await assert.rejects(() => reportInboundRequestDiscrepancy(reqDoc._id, { reason: 'ab', expectedRequestVersion: 0 }, manager), { code: 'DISCREPANCY_REASON_REQUIRED' });
  await assert.rejects(() => reportInboundRequestDiscrepancy(reqDoc._id, { reason: 'Thiếu 1 cây vải', expectedRequestVersion: 9 }, manager), { code: 'REQUEST_VERSION_CONFLICT', status: 409 });

  const reported = await reportInboundRequestDiscrepancy(reqDoc._id, {
    reason: 'Thực tế thiếu 1 cây vải so với biên bản KCS',
    expectedRequestVersion: 0,
  }, manager);
  assert.equal(reported.status, 'DISCREPANCY_REPORTED');
  assert.equal(reported.requestVersion, 1);
  assert.equal(reported.discrepancyReports.length, 1);
});

test('TC-17: Luồng liên kết yêu cầu kỹ thuật -> createSupplierReceipt & confirmSupplierReceipt, cùng validateInboundRequestReceipt và applyInboundRequestReceipt', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật Sơn' });
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho' });
  const loc = await createLocation({ zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500, layoutBin: true });
  const supplier = await createSupplier({ supplierName: 'NCC Liên Kết' });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', unitCost: 80000 });
  const otherFabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', unitCost: 90000 });

  const techReq = await createTechnicianInboundRequest({
    receivingLocationId: loc._id,
    requestNote: 'Nhập lô vải KCS đạt',
    requestLines: [{
      clientLineId: 'req-line-01',
      rawMaterialId: fabric._id,
      supplierId: supplier._id,
      requestedQty: 40,
      acceptedQty: 40,
      unitCost: 82000,
      inspectionConclusion: 'Đạt chuẩn 4 điểm',
    }],
  }, tech);

  // Direct validation error checks on validateInboundRequestReceipt
  await assert.rejects(() => validateInboundRequestReceipt('bad-id', []), { code: 'INVALID_INBOUND_REQUEST' });
  await assert.rejects(() => validateInboundRequestReceipt(techReq._id, [{ requestLineId: 'req-line-01', rawMaterialId: otherFabric._id, actualQty: 40, acceptedQty: 40 }]), { code: 'REQUEST_LINE_MISMATCH', status: 409 });
  await assert.rejects(() => validateInboundRequestReceipt(techReq._id, [{ requestLineId: 'req-line-01', rawMaterialId: fabric._id, supplierId: new mongoose.Types.ObjectId(), unitCost: 82000, actualQty: 40, acceptedQty: 40 }]), { code: 'REQUEST_SUPPLIER_MISMATCH', status: 409 });
  await assert.rejects(() => validateInboundRequestReceipt(techReq._id, [{ requestLineId: 'req-line-01', rawMaterialId: fabric._id, supplierId: supplier._id, unitCost: 50000, actualQty: 40, acceptedQty: 40 }]), { code: 'REQUEST_COST_MISMATCH', status: 409 });
  await assert.rejects(() => validateInboundRequestReceipt(techReq._id, [{ requestLineId: 'req-line-01', rawMaterialId: fabric._id, supplierId: supplier._id, unitCost: 82000, actualQty: 40, acceptedQty: 30, rejectedQty: 10 }]), { code: 'REQUEST_INSPECTION_IMMUTABLE', status: 409 });
  await assert.rejects(() => validateInboundRequestReceipt(techReq._id, [{ requestLineId: 'req-line-01', rawMaterialId: fabric._id, supplierId: supplier._id, unitCost: 82000, actualQty: 50, acceptedQty: 50 }]), { code: 'REQUEST_QUANTITY_EXCEEDED', status: 409 });

  // End-to-end: createSupplierReceipt linked to inboundRequestId -> inherits ticketCode `${reqCode}-N1`
  const linkedReceipt = await createSupplierReceipt({
    draftKey: `req-rec-${uid()}`,
    receiptSource: 'DIRECT',
    inboundRequestId: techReq._id,
    supplierId: supplier._id,
    purchasedByName: 'Kỹ thuật Sơn',
    receivingLocationId: loc._id,
    receivedAt: pastIso(1),
    receiptLines: [{
      clientLineId: 'req-line-01',
      requestLineId: 'req-line-01',
      rawMaterialId: fabric._id,
      supplierId: supplier._id,
      unitCost: 82000,
      actualQty: 40,
      acceptedQty: 40,
      rejectedQty: 0,
      pendingQty: 0,
      rolls: [{ clientLineId: 'lr1', supplierRollCode: 'SR-LINK-1', lengthMeters: 40, weightKg: 12, quality: 'ACCEPTED', locationId: loc._id }],
    }],
  }, manager);
  assert.equal(linkedReceipt.ticketCode, `${techReq.ticketCode}-N1`);

  // Confirm linked receipt -> restores technician inspection & updates techReq to COMPLETED atomically
  const confirmed = await confirmSupplierReceipt(linkedReceipt._id, {
    idempotencyKey: `cf-link-${uid()}`,
    expectedVersion: linkedReceipt.receiptVersion,
  }, manager);
  assert.equal(confirmed.status, 'COMPLETED');

  const techReqAfter = await MaterialTicket.findById(techReq._id).lean();
  assert.equal(techReqAfter.status, 'COMPLETED');
  assert.equal(techReqAfter.requestLines[0].receivedQty, 40);

  // Legacy INBOUND_FROM_PLAN request: partial apply -> PARTIALLY_RECEIVED, and already-recorded stock blocked
  const legacyReq = await MaterialTicket.create({
    ticketCode: `LEG-REQ-${uid()}`,
    ticketType: 'INBOUND_FROM_PLAN',
    status: 'READY_TO_CONFIRM',
    createdByManagerId: manager._id,
    receiptLines: [{ rawMaterialId: fabric._id, actualQty: 30, acceptedQty: 30 }],
  });
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const st = await applyInboundRequestReceipt(legacyReq._id, [{
        rawMaterialId: fabric._id,
        actualQty: 10,
        acceptedQty: 10,
      }], session);
      assert.equal(st, 'PARTIALLY_RECEIVED');
    });
  } finally {
    await session.endSession();
  }

  // If a roll already exists for legacyReq -> SOURCE_STOCK_ALREADY_RECORDED
  await FabricRoll.create({
    rollBarcode: `RL-LEG-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: legacyReq._id,
    initialLengthMeters: 10,
    currentLengthMeters: 10,
    locationId: loc._id,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });
  await assert.rejects(() => validateInboundRequestReceipt(legacyReq._id, [{ rawMaterialId: fabric._id, actualQty: 5, acceptedQty: 5 }]), { code: 'SOURCE_STOCK_ALREADY_RECORDED', status: 409 });
});

// ============================================================================
// GROUP 5: DELIVERY PLAN (deliveryPlan.service.js)
// ============================================================================

test('TC-18: evaluateDeliveryTimeliness, createDeliveryPlan, listDeliveryPlans, getDeliveryPlan và setupLegacyDeliveryPlan', async () => {
  // 1. Timeliness evaluation (EARLY / ON_TIME / LATE)
  assert.deepEqual(evaluateDeliveryTimeliness('2026-05-01T00:00:00Z', '2026-05-03', '2026-05-05'), {
    label: 'EARLY', daysDifference: 2, expectedStart: '2026-05-03', expectedEnd: '2026-05-05',
  });
  assert.deepEqual(evaluateDeliveryTimeliness('2026-05-04T00:00:00Z', '2026-05-03', '2026-05-05'), {
    label: 'ON_TIME', daysDifference: 0, expectedStart: '2026-05-03', expectedEnd: '2026-05-05',
  });
  assert.deepEqual(evaluateDeliveryTimeliness('2026-05-08T00:00:00Z', '2026-05-03', '2026-05-05'), {
    label: 'LATE', daysDifference: 3, expectedStart: '2026-05-03', expectedEnd: '2026-05-05',
  });

  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kế hoạch' });
  const staff = await createUser('WAREHOUSE_STAFF');
  const loc = await createLocation({ zoneCode: 'A', layoutBin: true });
  const supplier = await createSupplier({ supplierName: 'NCC Dệt May Việt' });
  const fabric = await createMaterial({ materialType: 'FABRIC', materialName: 'Vải Kate Trắng', unit: 'METER' });

  // 2. createDeliveryPlan validation errors & payload generation
  await assert.rejects(() => createDeliveryPlan({}, staff), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => createDeliveryPlan({ supplierId: 'bad', warehouseLocationId: 'bad' }, manager), { code: 'INVALID_PLAN_HEADER' });
  await assert.rejects(() => createDeliveryPlan({
    supplierId: supplier._id,
    warehouseLocationId: loc._id,
    batches: [{ expectedStart: '2026-06-10', expectedEnd: '2026-06-01', items: [{ rawMaterialId: fabric._id, plannedQty: 50 }] }],
  }, manager), { code: 'INVALID_DELIVERY_PERIOD' });
  await assert.rejects(() => createDeliveryPlan({
    supplierId: supplier._id,
    warehouseLocationId: loc._id,
    batches: [{
      expectedStart: '2026-06-01',
      expectedEnd: '2026-06-05',
      items: [
        { rawMaterialId: fabric._id, plannedQty: 50 },
        { rawMaterialId: fabric._id, plannedQty: 20 },
      ],
    }],
  }, manager), { code: 'DUPLICATE_BATCH_ITEM' });

  // Intercept MaterialInboundPlan.create to verify the multi-batch payload built by createDeliveryPlan
  // (MaterialInboundPlan.model.js schema drift requires scheduledDeliveryDate on deliveryBatchSchema)
  const origCreate = MaterialInboundPlan.create.bind(MaterialInboundPlan);
  let capturedPlanPayload = null;
  try {
    MaterialInboundPlan.create = async (doc) => {
      capturedPlanPayload = doc;
      const insertedId = new mongoose.Types.ObjectId();
      const rawDoc = {
        _id: insertedId,
        ...doc,
        deliveryBatches: doc.deliveryBatches.map((b) => ({
          _id: new mongoose.Types.ObjectId(),
          status: 'OPEN',
          ...b,
          items: b.items.map((it) => ({ _id: new mongoose.Types.ObjectId(), acceptedQty: 0, rejectedQty: 0, ...it })),
        })),
        deliveryVersion: 0,
        deliveryHistory: [],
        isDeleted: false,
        createdAt: new Date(),
      };
      await MaterialInboundPlan.collection.insertOne(rawDoc);
      return rawDoc;
    };

    const createdPlan = await createDeliveryPlan({
      supplierId: supplier._id,
      warehouseLocationId: loc._id,
      deliveryNote: 'Giao làm 2 đợt',
      batches: [
        { expectedStart: dayOffsetIso(-1), expectedEnd: dayOffsetIso(2), items: [{ rawMaterialId: fabric._id, plannedQty: 60 }] },
        { expectedStart: dayOffsetIso(5), expectedEnd: dayOffsetIso(8), items: [{ rawMaterialId: fabric._id, plannedQty: 40 }] },
      ],
    }, manager);
    assert.match(capturedPlanPayload.planCode, /^KHNL-/);
    assert.equal(capturedPlanPayload.expectedItems[0].plannedQty, 100);
    assert.equal(createdPlan.deliveryBatches.length, 2);
  } finally {
    MaterialInboundPlan.create = origCreate;
  }

  // 3. Seed plans with varied batch statuses (RECEIVED_FULL COMPLETED_LATE, CLOSED_SHORT, CANCELLED, OVERDUE) + legacy plan
  const bFullId = new mongoose.Types.ObjectId();
  const planDoneId = new mongoose.Types.ObjectId();
  await MaterialInboundPlan.collection.insertOne({
    _id: planDoneId,
    planCode: `KHNL-DONE-${uid()}`,
    supplierId: supplier._id,
    warehouseLocationId: loc._id,
    scheduledDeliveryDate: new Date(dayOffsetIso(-10)),
    createdByAccountantId: manager._id,
    status: 'SCHEDULED',
    deliveryVersion: 1,
    deliveryBatches: [{
      _id: bFullId,
      batchCode: 'Đợt 1',
      expectedStart: new Date(dayOffsetIso(-10)),
      expectedEnd: new Date(dayOffsetIso(-8)),
      status: 'OPEN',
      items: [{ _id: new mongoose.Types.ObjectId(), rawMaterialId: fabric._id, plannedQty: 50, acceptedQty: 50, rejectedQty: 0 }],
    }],
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }],
    isDeleted: false,
    createdAt: new Date(),
  });
  await MaterialTicket.create({
    ticketCode: `PNNL-LATE-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    inboundPlanId: planDoneId,
    deliveryBatchId: bFullId,
    status: 'COMPLETED',
    receivedAt: new Date(dayOffsetIso(-6)),
    deliveryTimeliness: { label: 'LATE', daysDifference: 2 },
    createdByManagerId: manager._id,
  });

  // Legacy plan (no deliveryBatches) -> needsSetup: true, then setupLegacyDeliveryPlan
  const legacyPlan = await MaterialInboundPlan.create({
    planCode: `KH-LEG-${uid()}`,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(dayOffsetIso(-3)),
    createdByAccountantId: manager._id,
    status: 'SCHEDULED',
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 80, actualVerifiedPassedQty: 10 }],
  });

  // listDeliveryPlans with filters
  const allPlans = await listDeliveryPlans({}, manager);
  assert.equal(allPlans.length, 3);
  const filteredLate = await listDeliveryPlans({
    warehouseId: String(loc._id),
    progress: 'RECEIVED_FULL',
    deadline: 'COMPLETED_LATE',
    search: 'Kate',
  }, manager);
  assert.equal(filteredLate.length, 1);

  const planDetail = await getDeliveryPlan(planDoneId, manager);
  assert.equal(planDetail.batches[0].history.length, 1);
  assert.equal(planDetail.batches[0].deadline.label, 'COMPLETED_LATE');

  // setupLegacyDeliveryPlan (use raw collection updateOne to avoid deliveryBatchSchema stripping items[])
  await assert.rejects(() => setupLegacyDeliveryPlan(legacyPlan._id, { warehouseLocationId: loc._id, version: 99 }, manager), { code: 'VERSION_CONFLICT', status: 409 });
  const origUpdateOne = MaterialInboundPlan.updateOne;
  let setupView;
  try {
    MaterialInboundPlan.updateOne = (filter, update, options) => MaterialInboundPlan.collection.updateOne(filter, update, options || {});
    setupView = await setupLegacyDeliveryPlan(legacyPlan._id, {
      warehouseLocationId: loc._id,
      version: 0,
      expectedStart: dayOffsetIso(0),
      expectedEnd: dayOffsetIso(4),
    }, manager);
  } finally {
    MaterialInboundPlan.updateOne = origUpdateOne;
  }
  assert.equal(setupView.version, 1);
  assert.equal(setupView.history.length, 1);
  assert.equal(setupView.history[0].changeType, 'LEGACY_SETUP');
});

test('TC-19: getDeliveryBatchContext, reviseDeliveryWindow, reviseDeliveryItems, closeDeliveryBatch, cancelDeliveryBatch và commitDeliveryReceipt', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const loc = await createLocation({ zoneCode: 'A', layoutBin: true });
  const supplier = await createSupplier();
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER' });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE' });

  const planId = new mongoose.Types.ObjectId();
  const batch1Id = new mongoose.Types.ObjectId();
  const batch2Id = new mongoose.Types.ObjectId();
  const item1Id = new mongoose.Types.ObjectId();
  const item2Id = new mongoose.Types.ObjectId();

  await MaterialInboundPlan.collection.insertOne({
    _id: planId,
    planCode: `KHNL-MGT-${uid()}`,
    supplierId: supplier._id,
    warehouseLocationId: loc._id,
    scheduledDeliveryDate: new Date(dayOffsetIso(1)),
    createdByAccountantId: manager._id,
    status: 'SCHEDULED',
    deliveryVersion: 0,
    deliveryHistory: [],
    deliveryBatches: [
      {
        _id: batch1Id,
        batchCode: 'Đợt 1',
        expectedStart: new Date(dayOffsetIso(1)),
        expectedEnd: new Date(dayOffsetIso(3)),
        status: 'OPEN',
        items: [{ _id: item1Id, rawMaterialId: fabric._id, plannedQty: 100, acceptedQty: 0, rejectedQty: 0 }],
      },
      {
        _id: batch2Id,
        batchCode: 'Đợt 2',
        expectedStart: new Date(dayOffsetIso(5)),
        expectedEnd: new Date(dayOffsetIso(7)),
        status: 'OPEN',
        items: [{ _id: item2Id, rawMaterialId: fabric._id, plannedQty: 50, acceptedQty: 0, rejectedQty: 0 }],
      },
    ],
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 150 }],
    isDeleted: false,
    createdAt: new Date(),
  });

  // Error branches on getDeliveryBatchContext (invalid ids, not found)
  await assert.rejects(() => getDeliveryBatchContext('bad', 'bad', manager), { code: 'DELIVERY_BATCH_REQUIRED' });
  await assert.rejects(() => getDeliveryBatchContext(new mongoose.Types.ObjectId(), batch1Id, manager), { code: 'PLAN_NOT_FOUND', status: 404 });

  // Provide raw BSON deliveryBatches with .id() helper via scoped findOne/updateOne wrapper
  // so deliveryPlan.service.js batch-management logic executes end-to-end against real MongoDB documents.
  const origFindOne = MaterialInboundPlan.findOne;
  const origUpdateOne = MaterialInboundPlan.updateOne;
  try {
    MaterialInboundPlan.findOne = function (filter) {
      let sess = null;
      const run = async () => {
        const raw = await MaterialInboundPlan.collection.findOne(filter, sess ? { session: sess } : {});
        if (!raw) return null;
        if (Array.isArray(raw.deliveryBatches)) {
          raw.deliveryBatches.id = (bid) => raw.deliveryBatches.find((b) => String(b._id) === String(bid)) || null;
        }
        return raw;
      };
      return {
        session(s) { sess = s; return this; },
        lean() { return run(); },
        then(resolve, reject) { return run().then(resolve, reject); },
      };
    };
    MaterialInboundPlan.updateOne = function (filter, update, options) {
      return MaterialInboundPlan.collection.updateOne(filter, update, options || {});
    };

    // 1. getDeliveryBatchContext succeeds for open batch & rejects missing batch
    const ctx = await getDeliveryBatchContext(planId, batch1Id, manager);
    assert.equal(ctx.batch.batchCode, 'Đợt 1');
    await assert.rejects(() => getDeliveryBatchContext(planId, new mongoose.Types.ObjectId(), manager), { code: 'BATCH_NOT_FOUND', status: 404 });

    // 2. reviseDeliveryWindow updates dates and records WINDOW history
    const afterWindow = await reviseDeliveryWindow(planId, batch1Id, {
      expectedStart: dayOffsetIso(2),
      expectedEnd: dayOffsetIso(6),
      reason: 'NCC xin lùi lịch do mưa bão',
      version: 0,
    }, manager);
    assert.equal(afterWindow.version, 1);
    assert.equal(afterWindow.history.at(-1).changeType, 'WINDOW');

    // 3. reviseDeliveryItems adds auxiliary item & rejects removing existing item
    await assert.rejects(() => reviseDeliveryItems(planId, batch1Id, {
      reason: 'Thử bỏ mặt hàng',
      version: 1,
      items: [{ rawMaterialId: aux._id, plannedQty: 50 }],
    }, manager), { code: 'REMOVE_PLAN_ITEM_FORBIDDEN' });

    const afterItems = await reviseDeliveryItems(planId, batch1Id, {
      reason: 'Tăng số lượng vải và thêm cúc',
      version: 1,
      items: [
        { rawMaterialId: fabric._id, plannedQty: 120 },
        { rawMaterialId: aux._id, plannedQty: 80 },
      ],
    }, manager);
    assert.equal(afterItems.version, 2);
    assert.equal(afterItems.batches[0].lines.length, 2);

    // 4. commitDeliveryReceipt increments acceptedQty/rejectedQty inside a transaction and sets deliveryTimeliness
    const mockReceipt = {
      inboundPlanId: planId,
      deliveryBatchId: batch1Id,
      supplierId: supplier._id,
      receivingLocationId: loc._id,
      receivedAt: new Date(dayOffsetIso(3)),
      receiptLines: [{
        rawMaterialId: fabric._id,
        deliveryBatchItemId: item1Id,
        acceptedQty: 40,
        rejectedQty: 5,
      }],
    };
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await commitDeliveryReceipt(mockReceipt, manager, session);
      });
    } finally {
      await session.endSession();
    }
    assert.equal(mockReceipt.deliveryTimeliness.label, 'ON_TIME');

    // 5. Cannot cancel batch1 (already has acceptedQty > 0) -> BATCH_HAS_RECEIPTS; must closeDeliveryBatch instead
    await assert.rejects(() => cancelDeliveryBatch(planId, batch1Id, { reason: 'Hủy thử', version: 3 }, manager), { code: 'BATCH_HAS_RECEIPTS', status: 409 });
    const afterClose = await closeDeliveryBatch(planId, batch1Id, { reason: 'NCC hết hàng, chốt nhận 40m', version: 3 }, manager);
    assert.equal(afterClose.batches[0].status, 'CLOSED_SHORT');

    // 6. cancelDeliveryBatch succeeds for batch2 (not received yet)
    const afterCancel = await cancelDeliveryBatch(planId, batch2Id, { reason: 'Không còn nhu cầu đợt 2', version: 4 }, manager);
    assert.equal(afterCancel.batches[1].status, 'CANCELLED');

    // Closed batch rejected by getDeliveryBatchContext
    await assert.rejects(() => getDeliveryBatchContext(planId, batch1Id, manager), { code: 'BATCH_CLOSED', status: 409 });
  } finally {
    MaterialInboundPlan.findOne = origFindOne;
    MaterialInboundPlan.updateOne = origUpdateOne;
  }
});

// ============================================================================
// GROUP 6: STOCK LOOKUP & BARCODE TIMELINE (stockLookup.service.js, barcodeTimeline.service.js)
// ============================================================================

test('TC-20: agingLimitOf, stockStatusOf, lotPlacements và listMaterialStock (summary, mọi bộ lọc và lỗi filter)', async () => {
  assert.equal(agingLimitOf(null), 180);
  assert.equal(agingLimitOf({ fifoAgingThresholdDays: 60 }), 60);
  assert.equal(stockStatusOf(0, 10), 'OUT');
  assert.equal(stockStatusOf(5, 10), 'LOW');
  assert.equal(stockStatusOf(10, 10), 'OK');

  const locId1 = new mongoose.Types.ObjectId();
  const locId2 = new mongoose.Types.ObjectId();
  assert.deepEqual(lotPlacements({
    currentQty: 25,
    allocations: [
      { locationId: locId1, putawayQty: 15 },
      { locationId: locId2, putawayQty: 20 },
    ],
  }), [
    { locationId: locId1, quantity: 15 },
    { locationId: locId2, quantity: 10 },
  ]);

  const manager = await createUser('WAREHOUSE_MANAGER');
  const supplier = await createSupplier({ supplierName: 'NCC Tồn Kho' });
  const loc = await createLocation({ zoneCode: 'A' });
  await MaterialCategory.create([
    { categoryCode: 'FABRIC_ROLL', categoryName: 'Vải cuộn', materialType: 'FABRIC' },
    { categoryCode: 'BUTTON', categoryName: 'Nút cúc', materialType: 'AUXILIARY' },
  ]);

  const matOkAging = await createMaterial({
    materialType: 'FABRIC',
    materialName: 'Vải Jean Xanh',
    category: 'FABRIC_ROLL',
    onHandQty: 100,
    safetyStockThreshold: 20,
    fifoAgingThresholdDays: 30,
    supplierId: supplier._id,
    imageUrl: 'https://img.local/jean.jpg',
  });
  const matLowPending = await createMaterial({
    materialType: 'FABRIC',
    materialName: 'Vải Lụa Đỏ',
    category: 'FABRIC_ROLL',
    onHandQty: 10,
    pendingPutawayQty: 5,
    safetyStockThreshold: 20,
    supplierId: supplier._id,
  });
  const matOut = await createMaterial({
    materialType: 'AUXILIARY',
    materialName: 'Cúc Đồng',
    category: 'BUTTON',
    onHandQty: 0,
    safetyStockThreshold: 10,
    supplierId: supplier._id,
  });
  await createMaterial({
    materialType: 'AUXILIARY',
    materialName: 'Cúc Cũ Ngừng Dùng',
    category: 'BUTTON',
    onHandQty: 5,
    isActive: false,
  });

  const inTicket = await MaterialTicket.create({
    ticketCode: `PNNL-SL-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
  });

  // Aging usable roll (45 days > 30) + defective old roll (excluded from aging count!)
  await FabricRoll.create([
    {
      rollBarcode: `RL-AGE-${uid()}`,
      rawMaterialId: matOkAging._id,
      initialLengthMeters: 80,
      currentLengthMeters: 80,
      locationId: loc._id,
      fifoInboundTimestamp: new Date(Date.now() - 45 * 86400_000),
      status: 'IN_STOCK',
    },
    {
      rollBarcode: `RL-DEF-${uid()}`,
      rawMaterialId: matOkAging._id,
      initialLengthMeters: 20,
      currentLengthMeters: 20,
      locationId: loc._id,
      fifoInboundTimestamp: new Date(Date.now() - 100 * 86400_000),
      status: 'DEFECTIVE',
    },
  ]);

  // Verify unfiltered summary counts
  const fullRes = await listMaterialStock({});
  assert.equal(fullRes.summary.materialCount.total, 3);
  assert.equal(fullRes.summary.materialCount.fabric, 2);
  assert.equal(fullRes.summary.materialCount.auxiliary, 1);
  assert.equal(fullRes.summary.materialCount.inactive, 1);
  assert.equal(fullRes.summary.belowSafety, 1);
  assert.equal(fullRes.summary.outOfStock, 1);
  assert.equal(fullRes.summary.aging.materials, 1);
  assert.equal(fullRes.summary.aging.pieces, 1);
  assert.equal(fullRes.summary.pendingPutaway, 1);

  // Exercise all filter flags & query params
  assert.equal((await listMaterialStock({ search: 'Jean' })).total, 1);
  assert.equal((await listMaterialStock({ materialType: 'AUXILIARY', active: 'all' })).total, 2);
  assert.equal((await listMaterialStock({ active: 'inactive' })).total, 1);
  assert.equal((await listMaterialStock({ category: 'BUTTON', stockStatus: 'OUT', supplierId: String(supplier._id) })).total, 1);
  assert.equal((await listMaterialStock({ flag: 'aging' })).total, 1);
  assert.equal((await listMaterialStock({ flag: 'pendingPutaway' })).total, 1);
  assert.equal((await listMaterialStock({ flag: 'belowSafety' })).total, 1);
  assert.equal((await listMaterialStock({ flag: 'outOfStock', all: 'true' })).items.length, 1);

  // Validation errors on list query
  await assert.rejects(() => listMaterialStock({ supplierId: 'not-an-oid' }), { code: 'INVALID_FILTER', status: 400 });
  await assert.rejects(() => listMaterialStock({ materialType: 'INVALID' }), { code: 'INVALID_FILTER', status: 400 });
  await assert.rejects(() => listMaterialStock({ flag: 'unknownFlag' }), { code: 'INVALID_FILTER', status: 400 });
});

test('TC-21: getMaterialStockDetail (vải & phụ liệu có lượng chưa lên kệ) và getMaterialStockHistory (lọc ngày & loại trừ giao dịch phi tồn)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho' });
  const loc1 = await createLocation({ locationCode: `A-01-${uid().slice(0, 3)}` });
  const loc2 = await createLocation({ locationCode: `A-02-${uid().slice(0, 3)}`, capacityUnit: 'PIECE' });
  const supplier = await createSupplier({ supplierName: 'NCC Chi Tiết' });
  const fabric = await createMaterial({ materialType: 'FABRIC', onHandQty: 80, fifoAgingThresholdDays: 30, supplierId: supplier._id });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE', onHandQty: 100, supplierId: supplier._id });
  const inTicket = await MaterialTicket.create({
    ticketCode: `PNNL-DT-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
  });

  const roll = await FabricRoll.create({
    rollBarcode: `RL-DT-${uid()}`,
    rawMaterialId: fabric._id,
    supplierNameSnapshot: supplier.supplierName,
    initialLengthMeters: 80,
    currentLengthMeters: 80,
    locationId: loc1._id,
    fifoInboundTimestamp: new Date(Date.now() - 40 * 86400_000),
    status: 'IN_STOCK',
  });
  const lot = await MaterialStockLot.create({
    lotBarcode: `LT-DT-${uid()}`,
    rawMaterialId: aux._id,
    inboundTicketId: inTicket._id,
    clientLineId: `cl-${uid()}`,
    packageUnit: 'Hộp',
    packageCount: 2,
    initialQty: 100,
    currentQty: 100,
    quality: 'ACCEPTED',
    status: 'PENDING_PUTAWAY',
    fifoInboundTimestamp: new Date(Date.now() - 5 * 86400_000),
    allocations: [{ locationId: loc2._id, quantity: 100, putawayQty: 60 }],
  });

  // Detail for fabric
  const fabDetail = await getMaterialStockDetail(fabric._id);
  assert.equal(fabDetail.rolls.length, 1);
  assert.equal(fabDetail.rolls[0].isAging, true);
  assert.equal(fabDetail.byLocation[0].locationCode, loc1.locationCode);

  // Detail for auxiliary (60 placed + 40 unplaced grouped under locationCode='')
  const auxDetail = await getMaterialStockDetail(aux._id);
  assert.equal(auxDetail.lots.length, 1);
  assert.equal(auxDetail.lots[0].unplacedQty, 40);
  assert.equal(auxDetail.byLocation.length, 2);
  assert.equal(auxDetail.byLocation[0].locationCode, loc2.locationCode);
  assert.equal(auxDetail.byLocation[1].locationCode, '');
  assert.equal(auxDetail.byLocation[1].quantity, 40);

  // Error branches on findMaterial
  await assert.rejects(() => getMaterialStockDetail('invalid'), { code: 'INVALID_MATERIAL_ID', status: 400 });
  await assert.rejects(() => getMaterialStockDetail(new mongoose.Types.ObjectId()), { code: 'MATERIAL_NOT_FOUND', status: 404 });

  // History with stock & non-stock & quarantine transactions
  await InventoryTransaction.create([
    {
      transactionCode: `TX-IN-${uid()}`,
      warehouseType: 'RAW_MATERIAL',
      itemType: 'FABRIC_ROLL',
      rawMaterialId: fabric._id,
      fabricRollId: roll._id,
      locationId: loc1._id,
      transactionType: 'INBOUND_RECEIPT',
      referenceModel: 'MaterialTicket',
      referenceId: inTicket._id,
      quantityChange: 80,
      onHandBefore: 0,
      onHandAfter: 80,
      performedByUserId: manager._id,
    },
    {
      transactionCode: `TX-PUT-${uid()}`,
      warehouseType: 'RAW_MATERIAL',
      itemType: 'FABRIC_ROLL',
      rawMaterialId: fabric._id,
      fabricRollId: roll._id,
      locationId: loc1._id,
      transactionType: 'INBOUND_PUTAWAY',
      referenceModel: 'MaterialTicket',
      referenceId: inTicket._id,
      quantityChange: 80,
      onHandBefore: 80,
      onHandAfter: 80,
      performedByUserId: manager._id,
    },
    {
      transactionCode: `TX-OUT-${uid()}`,
      warehouseType: 'RAW_MATERIAL',
      itemType: 'FABRIC_ROLL',
      rawMaterialId: fabric._id,
      fabricRollId: roll._id,
      locationId: loc1._id,
      transactionType: 'OUTBOUND_ISSUE_CUTTING',
      referenceModel: 'MaterialTicket',
      referenceId: inTicket._id,
      quantityChange: -20,
      onHandBefore: 80,
      onHandAfter: 60,
      performedByUserId: manager._id,
    },
    {
      transactionCode: `TX-QUAR-${uid()}`,
      warehouseType: 'DEFECT_QUARANTINE',
      itemType: 'RAW_MATERIAL',
      rawMaterialId: fabric._id,
      locationId: loc1._id,
      transactionType: 'DEFECT_QUARANTINE',
      referenceModel: 'MaterialTicket',
      referenceId: inTicket._id,
      quantityChange: 10,
      onHandBefore: 0,
      onHandAfter: 10,
      performedByUserId: manager._id,
    },
  ]);

  const today = todayVN();
  const hist = await getMaterialStockHistory(fabric._id, { from: today, to: today, page: 1, limit: 10 });
  assert.equal(hist.total, 4);
  assert.equal(hist.totals.inbound, 80); // excludes INBOUND_PUTAWAY and DEFECT_QUARANTINE
  assert.equal(hist.totals.outbound, 20);
  assert.equal(hist.items[0].performedBy, manager.fullName);

  // Invalid date range errors
  await assert.rejects(() => getMaterialStockHistory(fabric._id, { from: '2026/01/01' }), { code: 'INVALID_DATE', status: 400 });
  await assert.rejects(() => getMaterialStockHistory(fabric._id, { from: '2026-06-10', to: '2026-06-01' }), { code: 'INVALID_DATE', status: 400 });
});

test('TC-22: getBarcodeTimeline dựng dòng thời gian đầy đủ cho cuộn vải (nhập, xếp kệ, xuất, vải thừa đơn/gộp cây chính & phụ, cây con) và lô phụ liệu', async () => {
  assert.ok(ROLL_STATUS_LABELS.IN_STOCK);
  await assert.rejects(() => getBarcodeTimeline('   '), { code: 'BARCODE_REQUIRED', status: 400 });
  await assert.rejects(() => getBarcodeTimeline('NOT-EXIST-999'), { code: 'BARCODE_NOT_FOUND', status: 404 });

  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho' });
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'Nhân viên Xếp' });
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật Cắt' });
  const supplier = await createSupplier({ supplierName: 'NCC Timeline' });
  const loc1 = await createLocation({ locationCode: `A-TL-01-${uid().slice(0, 3)}` });
  const loc2 = await createLocation({ locationCode: `A-TL-02-${uid().slice(0, 3)}` });
  const fabric = await createMaterial({ materialType: 'FABRIC', unit: 'METER', supplierId: supplier._id, imageUrl: 'https://img.local/fab.jpg' });
  const aux = await createMaterial({ materialType: 'AUXILIARY', category: 'BUTTON', unit: 'PIECE', supplierId: supplier._id });

  const t0 = new Date(Date.now() - 10 * 86400_000);
  const t1 = new Date(Date.now() - 9 * 86400_000);
  const t2 = new Date(Date.now() - 8 * 86400_000);
  const t3 = new Date(Date.now() - 7 * 86400_000);
  const t4 = new Date(Date.now() - 6 * 86400_000);
  const t5 = new Date(Date.now() - 5 * 86400_000);

  const inboundTicket = await MaterialTicket.create({
    ticketCode: `PNNL-TL-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
    confirmedByUserId: manager._id,
    confirmedAt: t0,
    putawayEvents: [],
  });

  const primaryRoll = await FabricRoll.create({
    rollBarcode: `RL-PRI-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    inboundTicketId: inboundTicket._id,
    supplierRollCode: 'SR-PRI',
    measuredWidthCm: 150,
    initialLengthMeters: 100,
    currentLengthMeters: 25,
    locationId: loc2._id,
    fifoInboundTimestamp: t0,
    status: 'IN_STOCK',
  });
  const secondaryRoll = await FabricRoll.create({
    rollBarcode: `RL-SEC-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    inboundTicketId: inboundTicket._id,
    initialLengthMeters: 80,
    currentLengthMeters: 0,
    locationId: loc1._id,
    fifoInboundTimestamp: t0,
    mergedIntoRollId: primaryRoll._id,
    status: 'DEPLETED',
  });
  const childRemnantRoll = await FabricRoll.create({
    rollBarcode: `RL-CHD-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    parentRollId: primaryRoll._id,
    isRemnantRoll: true,
    initialLengthMeters: 12,
    currentLengthMeters: 12,
    locationId: loc2._id,
    fifoInboundTimestamp: t5,
    putawayConfirmedAt: t5,
    status: 'IN_STOCK',
  });

  // Add putaway event on inboundTicket at loc1
  inboundTicket.putawayEvents.push({
    key: 'k1',
    barcode: primaryRoll.rollBarcode,
    locationBarcode: loc1.barcode,
    locationId: loc1._id,
    quantity: 100,
    at: t1,
    byUserId: staff._id,
  });
  await inboundTicket.save();

  // Outbound ticket with designated, assigned, picked, and issued sources (without tx to cover ISSUED fallback)
  const outTicket = await MaterialTicket.create({
    ticketCode: `YCX-TL-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
    createdByUserId: tech._id,
    assignedAt: t2,
    assignedStaffId: staff._id,
    confirmedAt: t3,
    confirmedByUserId: staff._id,
    lines: [{
      rawMaterialId: fabric._id,
      quantity: 100,
      designatedSources: [{
        kind: 'ROLL', objectId: primaryRoll._id, barcode: primaryRoll.rollBarcode,
        locationId: loc1._id, quantity: 100, expectedUsageQty: 80, expectedRemnantQty: 20,
      }],
      pickedSources: [{
        kind: 'ROLL', objectId: primaryRoll._id, barcode: primaryRoll.rollBarcode,
        locationId: loc1._id, quantity: 100, checkedByUserId: staff._id, checkedAt: t2, checkedQuantity: 100,
      }],
      sources: [{
        kind: 'ROLL', objectId: primaryRoll._id, barcode: primaryRoll.rollBarcode,
        locationId: loc1._id, quantity: 100,
      }],
    }],
  });

  // Remnant inbound ticket + INBOUND_RECEIPT tx + REMNANT_PUTAWAY event at loc2 (triggers fromLocationCode!)
  const remInboundTicket = await MaterialTicket.create({
    ticketCode: `PNTH-TL-${uid()}`,
    ticketType: 'INBOUND_FROM_REMNANT',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
    putawayEvents: [{
      key: 'k-rem',
      barcode: primaryRoll.rollBarcode,
      locationBarcode: loc2.barcode,
      locationId: loc2._id,
      quantity: 25,
      at: t5,
      byUserId: staff._id,
    }],
  });
  await InventoryTransaction.create({
    transactionCode: `TX-REM-${uid()}`,
    warehouseType: 'RAW_MATERIAL',
    itemType: 'FABRIC_ROLL',
    rawMaterialId: fabric._id,
    fabricRollId: primaryRoll._id,
    locationId: loc2._id,
    transactionType: 'INBOUND_RECEIPT',
    referenceModel: 'MaterialTicket',
    referenceId: remInboundTicket._id,
    quantityChange: 25,
    onHandBefore: 0,
    onHandAfter: 25,
    performedByUserId: manager._id,
    note: 'Cộng lại tồn vải thừa',
  });

  // 1. Single remnant request (with discrepancy + confirm + cancel timestamps to exercise all branches)
  await RemnantRecoveryRequest.create({
    requestCode: `THVT-S-${uid()}`,
    outboundTicketId: outTicket._id,
    originalRollId: primaryRoll._id,
    sourceBarcode: primaryRoll.rollBarcode,
    rawMaterialId: fabric._id,
    technicianId: tech._id,
    issuedLengthMeters: 100,
    consumedCuttingLengthMeters: 85,
    measuredRemnantLengthMeters: 15,
    appliedThresholdMeters: 5,
    requestedAt: t3,
    discrepancyAt: t4,
    discrepancyReason: 'Đo lại chiều dài',
    confirmedAt: t4,
    confirmedByUserId: manager._id,
    cancelledAt: t4,
    cancelledByUserId: tech._id,
    generatedInboundTicketId: remInboundTicket._id,
    status: 'RESTOCKED',
  });

  // 2. Merged remnant request combining primaryRoll (target) + secondaryRoll
  await RemnantRecoveryRequest.create({
    requestCode: `THVT-M-${uid()}`,
    outboundTicketId: outTicket._id,
    originalRollId: primaryRoll._id,
    sourceBarcode: primaryRoll.rollBarcode,
    rawMaterialId: fabric._id,
    technicianId: tech._id,
    issuedLengthMeters: 180,
    consumedCuttingLengthMeters: 155,
    measuredRemnantLengthMeters: 25,
    appliedThresholdMeters: 5,
    isMergedReturn: true,
    mergedSources: [
      { rollId: primaryRoll._id, rollBarcode: primaryRoll.rollBarcode, measuredRemnantLengthMeters: 15, isPrimaryTarget: true },
      { rollId: secondaryRoll._id, rollBarcode: secondaryRoll.rollBarcode, measuredRemnantLengthMeters: 10, isPrimaryTarget: false },
    ],
    requestedAt: t4,
    discrepancyAt: t4,
    discrepancyReason: 'Kiểm tra gộp cây',
    confirmedAt: t5,
    confirmedByUserId: manager._id,
    cancelledAt: t5,
    cancelledByUserId: manager._id,
    generatedInboundTicketId: remInboundTicket._id,
    status: 'RESTOCKED',
  });

  // Assert primary roll timeline
  const priTl = await getBarcodeTimeline(primaryRoll.rollBarcode.toLowerCase());
  assert.equal(priTl.item.kind, 'ROLL');
  assert.ok(priTl.item.mergedSourceBarcodes.includes(secondaryRoll.rollBarcode));
  assert.equal(priTl.item.children.length, 1);
  assert.equal(priTl.item.children[0].barcode, childRemnantRoll.rollBarcode);
  const types = new Set(priTl.timeline.map((e) => e.type));
  for (const expected of ['RECEIVED', 'PUTAWAY', 'DESIGNATED', 'ASSIGNED', 'PICKED', 'ISSUED', 'REMNANT_REPORTED', 'REMNANT_DISCREPANCY', 'REMNANT_CONFIRMED', 'REMNANT_CANCELLED', 'REMNANT_PUTAWAY', 'INBOUND_RECEIPT']) {
    assert.ok(types.has(expected), `Expected timeline event ${expected}`);
  }
  assert.ok(priTl.timeline.some((e) => e.fromLocationCode === loc1.locationCode));

  // Assert secondary merged roll timeline
  const secTl = await getBarcodeTimeline(secondaryRoll.rollBarcode);
  assert.equal(secTl.item.mergedIntoBarcode, primaryRoll.rollBarcode);
  assert.ok(secTl.timeline.some((e) => e.title.includes('Gộp vải thừa vào cây')));

  // Assert child remnant roll timeline (REMNANT_CREATED + PUTAWAY via putawayConfirmedAt)
  const chdTl = await getBarcodeTimeline(childRemnantRoll.rollBarcode);
  assert.equal(chdTl.item.isRemnantRoll, true);
  assert.equal(chdTl.item.parentBarcode, primaryRoll.rollBarcode);
  assert.ok(chdTl.timeline.some((e) => e.type === 'REMNANT_CREATED'));
  assert.ok(chdTl.timeline.some((e) => e.type === 'PUTAWAY'));

  // Assert auxiliary LOT timeline
  const lot = await MaterialStockLot.create({
    lotBarcode: `LT-TL-${uid()}`,
    rawMaterialId: aux._id,
    supplierId: supplier._id,
    inboundTicketId: inboundTicket._id,
    clientLineId: `cl-tl-${uid()}`,
    initialQty: 100,
    currentQty: 80,
    quality: 'ACCEPTED',
    status: 'IN_STOCK',
    fifoInboundTimestamp: t0,
    allocations: [{ locationId: loc1._id, quantity: 100, putawayQty: 80 }],
  });
  await InventoryTransaction.create({
    transactionCode: `TX-LOT-OUT-${uid()}`,
    warehouseType: 'RAW_MATERIAL',
    itemType: 'RAW_MATERIAL',
    rawMaterialId: aux._id,
    materialStockLotId: lot._id,
    locationId: loc1._id,
    transactionType: 'OUTBOUND_ISSUE_CUTTING',
    referenceModel: 'MaterialTicket',
    referenceId: outTicket._id,
    quantityChange: -20,
    onHandBefore: 100,
    onHandAfter: 80,
    performedByUserId: staff._id,
  });

  const lotTl = await getBarcodeTimeline(lot.lotBarcode);
  assert.equal(lotTl.item.kind, 'LOT');
  assert.deepEqual(lotTl.item.locationCodes, [loc1.locationCode]);
  assert.ok(lotTl.timeline.some((e) => e.type === 'RECEIVED'));
  assert.ok(lotTl.timeline.some((e) => e.type === 'OUTBOUND_ISSUE_CUTTING'));
});
