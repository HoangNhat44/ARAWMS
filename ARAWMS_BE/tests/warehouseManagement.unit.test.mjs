/*
 * File: warehouseManagement.unit.test.mjs
 * Description: Comprehensive Node.js built-in unit test suite covering all 18 Warehouse Management services:
 *   1.  src/modules/warehouse-management/location-layout/putawayExecution.service.js
 *   2.  src/modules/warehouse-management/location-layout/layout.service.js
 *   3.  src/modules/warehouse-management/products/bulkStock.service.js
 *   4.  src/modules/warehouse-management/products/productConfiguration.service.js
 *   5.  src/modules/warehouse-management/reports/warehouseReportSnapshot.js
 *   6.  src/modules/warehouse-management/location-layout/allocation.service.js
 *   7.  src/modules/warehouse-management/products/barcodeTracking.service.js
 *   8.  src/modules/warehouse-management/products/product.service.js
 *   9.  src/modules/warehouse-management/reports/warehouseReport.service.js
 *   10. src/modules/warehouse-management/location-layout/materialPutaway.service.js
 *   11. src/modules/warehouse-management/manager-dashboard/managerDashboard.service.js
 *   12. src/modules/warehouse-management/products/productDetail.service.js
 *   13. src/modules/warehouse-management/products/warehouseInboundProgress.service.js
 *   14. src/modules/warehouse-management/staff-dashboard/staffDashboard.service.js
 *   15. src/modules/warehouse-management/products/defectWarehouse.service.js
 *   16. src/modules/warehouse-management/location-layout/binLabel.service.js
 *   17. src/modules/warehouse-management/shared/warehouseHttp.js
 *   18. src/modules/warehouse-management/location-layout/layoutPermission.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { v2 as cloudinary } from 'cloudinary';

// Models
import Role from '../src/models/Role.model.js';
import User from '../src/models/User.model.js';
import Product from '../src/models/Product.model.js';
import Sku from '../src/models/Sku.model.js';
import ProductUnit from '../src/models/ProductUnit.js';
import FinishedGoodsBatch from '../src/models/FinishedGoodsBatch.model.js';
import FinishedGoodsBulkDocument from '../src/models/FinishedGoodsBulkDocument.model.js';
import FinishedGoodsTicket from '../src/models/FinishedGoodsTicket.model.js';
import WarehouseLayout from '../src/models/WarehouseLayout.model.js';
import WarehouseLocation from '../src/models/WarehouseLocation.model.js';
import WarehouseBarcodeHistory from '../src/models/WarehouseBarcodeHistory.model.js';
import PutawayAllocation from '../src/models/PutawayAllocation.model.js';
import PutawayScanEvent from '../src/models/PutawayScanEvent.model.js';
import PutawayIncident from '../src/models/PutawayIncident.model.js';
import CatalogOperation from '../src/models/CatalogOperation.model.js';
import InventoryTransaction from '../src/models/InventoryTransaction.model.js';
import RawMaterial from '../src/models/RawMaterial.model.js';
import MaterialCategory from '../src/models/MaterialCategory.model.js';
import Supplier from '../src/models/Supplier.model.js';
import FabricRoll from '../src/models/FabricRoll.model.js';
import MaterialStockLot from '../src/models/MaterialStockLot.model.js';
import MaterialTicket from '../src/models/MaterialTicket.model.js';
import MaterialInboundPlan from '../src/models/MaterialInboundPlan.model.js';
import ReturnInspection from '../src/models/ReturnInspection.model.js';
import SalesOrder from '../src/models/SalesOrder.model.js';
import CarrierHandover from '../src/models/CarrierHandover.model.js';
import StocktakeSession from '../src/models/StocktakeSession.model.js';
import StocktakeRecord from '../src/models/StocktakeRecord.model.js';
import ManagerReport from '../src/models/ManagerReport.model.js';
import CounterSequence from '../src/models/CounterSequence.model.js';
import SystemLog from '../src/models/SystemLog.model.js';
import Notification from '../src/models/Notification.model.js';

// Target Services (all 18 files)
import {
  requestError,
  reply,
  sendKnownError,
  handle,
} from '../src/modules/warehouse-management/shared/warehouseHttp.js';
import {
  LAYOUT_CAPABILITIES,
  roleAllows,
  layoutPermission,
  putawayRole,
} from '../src/modules/warehouse-management/location-layout/layoutPermission.js';
import {
  getLayout,
  openDraft,
  resetDraft,
  addRack,
  saveDraft,
  removeDraftRack,
  resizeDraftRack,
  addDraftZone,
  updateDraftZone,
  removeDraftZone,
  validateSnapshot,
  validateDraft,
  publishDraft,
  getLayoutOverview,
  listLayoutSkus,
} from '../src/modules/warehouse-management/location-layout/layout.service.js';
import {
  getBinHistory,
  getBinLabel,
  renderBinLabelPng,
  recordLabelPrint,
  rotateBinBarcode,
} from '../src/modules/warehouse-management/location-layout/binLabel.service.js';
import {
  fingerprint,
  remainingQuantity,
  parseLines,
  confirmReceiptAllocation,
  allocationOptions,
  listAllocations,
  createAllocation,
  updateAllocation,
  confirmAllocation as confirmAllocationPlan,
  cancelAllocation,
  binOccupancy,
  getAllocationHistory,
} from '../src/modules/warehouse-management/location-layout/allocation.service.js';
import {
  listPutawayTasks,
  getPutawayTask,
  verifyPutawayLocation,
  scanPutawayUnit,
  bulkPutawayPlan,
  bulkPlaceUnits,
  reportPutawayShortage,
  resolvePutawayShortage,
  rackContents,
  binUnits,
  listPutawayIssues,
  reportPutawayIncident,
  listPutawayIncidents,
  reviewPutawayIncident,
  listUnplacedReceiptLabels,
} from '../src/modules/warehouse-management/location-layout/putawayExecution.service.js';
import {
  listMaterialPutawayTasks,
  listMaterialPutawayLocations,
  verifyMaterialPutawayLocation,
  scanMaterialPutawayTask,
} from '../src/modules/warehouse-management/location-layout/materialPutaway.service.js';
import {
  assertProductCodeFree,
  addProductVariants,
  inspectProductWorkbook,
  importProductWorkbook,
  syncCatalogOperation,
  createConfiguredProduct,
  listDiscontinuedStock,
  getProductConfiguration,
  updateProductDetails,
  addVariants,
  updateSkuPrice,
} from '../src/modules/warehouse-management/products/productConfiguration.service.js';
import {
  listReceivingLocations,
  createReceivingLocation,
  listProductsWithStock,
  issueSkuStock,
  saveProductMedia,
  toggleProductStatus,
} from '../src/modules/warehouse-management/products/product.service.js';
import {
  PRODUCT_MEDIA,
} from '../src/modules/warehouse-management/products/product.validation.js';
import {
  receiptResponse,
  confirmationPayloadHash,
  listBinOptions,
  listTechnicalRequests,
  getConfirmationStatus,
  listInboundProgress,
  listRecentDocuments,
  getDocumentBarcodes,
  listPendingAllocation,
  getDocumentProgress,
  listOutboundDocuments,
  getOutboundDocument,
  scanOutboundBarcode,
  removeOutboundScan,
  confirmOutboundDispatch,
  confirmAllocation as confirmBulkAllocation,
  createBulkDocument,
} from '../src/modules/warehouse-management/products/bulkStock.service.js';
import {
  pickableQtyBySku,
  getProductDetail,
  getShelfStock,
  listProductReceipts,
  getReceiptUnits,
  MAX_LABELS_PER_PRINT,
  renderProductLabels,
} from '../src/modules/warehouse-management/products/productDetail.service.js';
import {
  listWarehouseInboundProgress,
} from '../src/modules/warehouse-management/products/warehouseInboundProgress.service.js';
import {
  listDefectUnits,
  listDefectOutboundTickets,
  takeOutDefectUnits,
} from '../src/modules/warehouse-management/products/defectWarehouse.service.js';
import {
  getBarcodeTimeline,
} from '../src/modules/warehouse-management/products/barcodeTracking.service.js';
import {
  REPORT_SCHEMA,
  buildWarehouseSnapshot,
} from '../src/modules/warehouse-management/reports/warehouseReportSnapshot.js';
import {
  parsePeriod,
  listWarehouseReports,
  getWarehouseReport,
  createWarehouseReport,
  refreshWarehouseReport,
  saveWarehouseReportDraft,
  submitWarehouseReport,
  deleteWarehouseReportDraft,
} from '../src/modules/warehouse-management/reports/warehouseReport.service.js';
import {
  getManagerDashboard,
} from '../src/modules/warehouse-management/manager-dashboard/managerDashboard.service.js';
import {
  getStaffDashboard,
} from '../src/modules/warehouse-management/staff-dashboard/staffDashboard.service.js';

let replSet;
const originalCloudinaryUploader = {
  upload: cloudinary.uploader.upload,
  upload_large: cloudinary.uploader.upload_large,
  upload_stream: cloudinary.uploader.upload_stream,
  upload_chunked_stream: cloudinary.uploader.upload_chunked_stream,
  destroy: cloudinary.uploader.destroy,
};
const originalCloudinaryConfig = cloudinary.config;
const originalEnv = {
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
};

const ALL_MODELS = [
  Role, User, Product, Sku, ProductUnit, FinishedGoodsBatch,
  FinishedGoodsBulkDocument, FinishedGoodsTicket, WarehouseLayout,
  WarehouseLocation, WarehouseBarcodeHistory, PutawayAllocation,
  PutawayScanEvent, PutawayIncident, CatalogOperation, InventoryTransaction,
  RawMaterial, MaterialCategory, Supplier, FabricRoll, MaterialStockLot,
  MaterialTicket, MaterialInboundPlan, ReturnInspection, SalesOrder,
  CarrierHandover, StocktakeSession, StocktakeRecord, ManagerReport,
  CounterSequence, SystemLog, Notification,
];

const uid = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
const oid = () => new mongoose.Types.ObjectId();
const flushAsyncNotifications = () => new Promise((resolve) => setTimeout(resolve, 60));

function restoreCloudinaryMocks() {
  Object.assign(cloudinary.uploader, originalCloudinaryUploader);
  cloudinary.config = originalCloudinaryConfig;
  for (const [k, v] of Object.entries(originalEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function setCloudinaryEnv() {
  process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key';
  process.env.CLOUDINARY_API_SECRET = 'test-secret';
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

async function createUser(roleCode, extra = {}) {
  const role = await Role.findOneAndUpdate(
    { roleCode },
    { $setOnInsert: { roleName: roleCode, isActive: true, permissions: extra.permissions || [] } },
    { upsert: true, new: true },
  );
  const tag = uid();
  return User.create({
    employeeCode: `${roleCode.slice(0, 3)}-${tag}`,
    fullName: extra.fullName || `${roleCode} ${tag}`,
    email: `${roleCode.toLowerCase()}-${tag}@test.local`,
    roleId: extra.roleId || role._id,
    roleCode,
    status: extra.status || 'ACTIVE',
    warehouseIds: extra.warehouseIds,
  });
}

async function createProductAndSku(overrides = {}) {
  const tag = uid();
  const productCode = overrides.productCode || `SP${tag.slice(0, 6)}`;
  const product = await Product.create({
    productCode,
    productName: overrides.productName || `Áo sơ mi ${tag}`,
    category: overrides.category || 'Áo',
    description: overrides.description || 'Mô tả sản phẩm',
    basePrice: overrides.basePrice ?? 250000,
    isActive: overrides.isActive ?? true,
    codeLockedAt: 'codeLockedAt' in overrides ? overrides.codeLockedAt : new Date(),
    sampleCode: overrides.sampleCode,
  });
  const color = overrides.color || 'Trắng';
  const size = overrides.size || 'M';
  const skuCode = overrides.skuCode || `${productCode}-TRG-${size}`;
  const sku = await Sku.create({
    productId: product._id,
    skuCode,
    skuBarcode: overrides.skuBarcode || skuCode,
    styleName: productCode,
    color,
    size,
    retailPrice: overrides.retailPrice ?? 260000,
    unitCogs: overrides.unitCogs ?? 120000,
    onHandQty: overrides.onHandQty ?? 0,
    reservedQty: overrides.reservedQty ?? 0,
    safetyStockThreshold: overrides.safetyStockThreshold ?? 10,
    fifoAgingThresholdDays: overrides.fifoAgingThresholdDays ?? 60,
    isActive: overrides.skuIsActive ?? true,
    discontinuedAt: overrides.discontinuedAt ?? null,
    variantKey: `${product._id}:${color.toLowerCase()}:${size}`,
  });
  return { product, sku };
}

async function createLocation(overrides = {}) {
  const tag = uid();
  const locationCode = overrides.locationCode || `B-01-T1-O${tag.slice(0, 2)}`;
  return WarehouseLocation.create({
    locationCode,
    barcode: overrides.barcode || `LOC-${locationCode}-${tag.slice(0, 4)}`,
    warehouseType: overrides.warehouseType || 'FINISHED_GOODS',
    zoneCode: overrides.zoneCode || 'B',
    rackCode: overrides.rackCode || '01',
    rackName: overrides.rackName || 'Kệ 01',
    shelfCode: overrides.shelfCode || 'T1',
    floorNo: overrides.floorNo ?? 1,
    binNo: overrides.binNo ?? 1,
    maxCapacity: overrides.maxCapacity ?? 100,
    capacityUnit: 'capacityUnit' in overrides ? overrides.capacityUnit : 'PIECE',
    currentOccupancy: overrides.currentOccupancy ?? 0,
    plannedReservedQty: overrides.plannedReservedQty ?? 0,
    status: overrides.status || 'ACTIVE',
    layoutBin: overrides.layoutBin ?? true,
    isSystemUnplaced: overrides.isSystemUnplaced ?? false,
    isFrozenForStocktake: overrides.isFrozenForStocktake ?? false,
  });
}

async function createSupplier(overrides = {}) {
  const tag = uid();
  return Supplier.create({
    supplierCode: overrides.supplierCode || `NCC-${tag}`,
    supplierName: overrides.supplierName || `Nhà cung cấp ${tag}`,
    phone: overrides.phone || '0901234567',
    isActive: overrides.isActive ?? true,
  });
}

async function createRawMaterial(overrides = {}) {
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
    unitCost: overrides.unitCost ?? (isAux ? 500 : 80000),
    onHandQty: overrides.onHandQty ?? 0,
    pendingPutawayQty: overrides.pendingPutawayQty ?? 0,
    reservedQty: overrides.reservedQty ?? 0,
    safetyStockThreshold: overrides.safetyStockThreshold ?? 20,
    fifoAgingThresholdDays: overrides.fifoAgingThresholdDays ?? 90,
    supplierId: overrides.supplierId ?? null,
    isActive: overrides.isActive ?? true,
  });
}

async function createSalesOrderDoc({ sellerId, sku, status = 'CONFIRMED_RESERVED', extra = {} }) {
  const tag = uid();
  return SalesOrder.create({
    orderCode: extra.orderCode || `SO-${tag}`,
    customerId: extra.customerId || oid(),
    sellerId,
    status,
    items: extra.items || [{
      skuId: sku._id,
      skuCode: sku.skuCode,
      skuBarcode: sku.skuBarcode,
      productName: 'Áo test',
      color: sku.color,
      size: sku.size,
      orderedQty: 2,
      unitSalePrice: sku.retailPrice,
      unitCogsSnapshot: sku.unitCogs || 0,
    }],
    financialSummary: {
      itemsSubtotal: 520000,
      totalOrderAmount: 520000,
      expectedCodAmount: 520000,
    },
    statusHistory: extra.statusHistory || [],
    warehouseFulfillment: extra.warehouseFulfillment || {},
  });
}

async function buildExcelBuffer(rows, { includeColorColumn = true } = {}) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SanPham');
  const header = ws.getRow(1);
  header.getCell(1).value = 'STT';
  header.getCell(2).value = 'Mã sản phẩm';
  header.getCell(3).value = 'Tên sản phẩm';
  header.getCell(6).value = 'Images';
  header.getCell(7).value = 'Videos';
  header.getCell(9).value = 'Danh mục';
  header.getCell(11).value = 'Thuộc tính';
  header.getCell(12).value = 'Mã vạch';
  header.getCell(21).value = 'Giá bán';
  header.getCell(33).value = 'Ngưỡng cảnh báo';
  header.getCell(34).value = 'Mô tả';
  header.getCell(48).value = 'SIZE (Thuộc tính)';
  if (includeColorColumn) header.getCell(49).value = 'Màu sắc';
  rows.forEach((r, idx) => {
    const row = ws.getRow(idx + 2);
    row.getCell(1).value = r.stt;
    row.getCell(2).value = r.productCode;
    row.getCell(3).value = r.productName;
    if (r.imageUrl) row.getCell(6).value = r.imageUrl;
    if (r.videoUrl) row.getCell(7).value = r.videoUrl;
    row.getCell(9).value = r.category;
    if (r.attribute) row.getCell(11).value = r.attribute;
    if (r.barcode) row.getCell(12).value = r.barcode;
    row.getCell(21).value = r.price;
    if (r.threshold !== undefined) row.getCell(33).value = r.threshold;
    if (r.description) row.getCell(34).value = r.description;
    row.getCell(48).value = r.size;
    if (includeColorColumn && r.color !== undefined) row.getCell(49).value = r.color;
  });
  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('arawms_warehouse_mgmt_unit'));
  await Promise.all(ALL_MODELS.map((model) => model.createCollection().catch(() => {})));
  await Promise.all(ALL_MODELS.map((model) => model.syncIndexes().catch(() => {})));
});

test.beforeEach(async () => {
  restoreCloudinaryMocks();
  await Promise.all(ALL_MODELS.map((model) => model.deleteMany({})));
});

test.afterEach(async () => {
  await flushAsyncNotifications();
  restoreCloudinaryMocks();
});

test.after(async () => {
  await flushAsyncNotifications();
  restoreCloudinaryMocks();
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

// ============================================================================
// TC-WM-01: Shared HTTP helper (warehouseHttp.js) & Layout Permissions (layoutPermission.js)
// ============================================================================
test('TC-WM-01: warehouseHttp (requestError, reply, sendKnownError, handle) & layoutPermission (roleAllows, layoutPermission, putawayRole)', async () => {
  // 1. requestError & reply
  const errDefault = requestError('Thiếu dữ liệu', 'BAD_INPUT');
  assert.equal(errDefault.status, 400);
  assert.equal(errDefault.code, 'BAD_INPUT');
  assert.equal(errDefault.expected, true);
  assert.equal(errDefault.extra, undefined);

  const errExtra = requestError('Xung đột', 'CONFLICT', 409, { detail: 'x' });
  assert.equal(errExtra.status, 409);
  assert.deepEqual(errExtra.extra, { detail: 'x' });

  const rep = reply({ ok: 1 }, 'Đã tạo', 201);
  assert.equal(rep.status, 201);
  assert.equal(rep.message, 'Đã tạo');

  // 2. sendKnownError: status error, duplicate (string & fn), conflict (code 112 & label), CastError, ValidationError, unknown
  let res = makeMockRes();
  assert.equal(sendKnownError(errExtra, res), true);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.detail, 'x');

  res = makeMockRes();
  assert.equal(sendKnownError({ code: 11000 }, res, { duplicate: { message: 'Trùng mã', code: 'DUP' } }), true);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.message, 'Trùng mã');

  res = makeMockRes();
  assert.equal(sendKnownError({ code: 11000, keyValue: { code: 'A1' } }, res, {
    duplicate: { message: (e) => `Trùng ${e.keyValue.code}`, code: 'DUP_FN', status: 422 },
  }), true);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.message, 'Trùng A1');

  res = makeMockRes();
  assert.equal(sendKnownError({ code: 112 }, res, { conflict: { message: 'Xung đột tx', code: 'TX_CONFLICT' } }), true);
  assert.equal(res.statusCode, 409);

  res = makeMockRes();
  assert.equal(sendKnownError({ hasErrorLabel: (l) => l === 'TransientTransactionError' }, res, {
    conflict: { message: 'Thử lại', code: 'RETRY', status: 503 },
  }), true);
  assert.equal(res.statusCode, 503);

  res = makeMockRes();
  assert.equal(sendKnownError({ name: 'CastError' }, res, { invalidId: { message: 'ID sai', code: 'BAD_ID' } }), true);
  assert.equal(res.statusCode, 400);

  res = makeMockRes();
  assert.equal(sendKnownError({ name: 'ValidationError' }, res, { invalidData: { message: 'Dữ liệu sai', code: 'BAD_DATA' } }), true);
  assert.equal(res.statusCode, 400);

  res = makeMockRes();
  assert.equal(sendKnownError(new Error('unexpected'), res, {}), false);

  // 3. handle wrapper: plain result, custom status, reply() with & without message, known error, unknown error -> next
  res = makeMockRes();
  let nextErr = null;
  await handle('Thành công', async () => ({ a: 1 }), { status: 202 })({}, res, (e) => { nextErr = e; });
  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body.data, { a: 1 });
  assert.equal(nextErr, null);

  res = makeMockRes();
  await handle('Mặc định', async () => reply({ created: true }, '', 201))({}, res, () => {});
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.message, 'Mặc định');

  res = makeMockRes();
  await handle('Mặc định', async () => reply({ created: true }, 'Riêng', 201))({}, res, () => {});
  assert.equal(res.body.message, 'Riêng');

  res = makeMockRes();
  nextErr = null;
  await handle('Lỗi biết trước', async () => { throw requestError('Lỗi nghiệp vụ', 'BIZ', 422); })({}, res, (e) => { nextErr = e; });
  assert.equal(res.statusCode, 422);
  assert.equal(nextErr, null);

  res = makeMockRes();
  nextErr = null;
  const boom = new Error('crash');
  await handle('Lỗi lạ', async () => { throw boom; })({}, res, (e) => { nextErr = e; });
  assert.equal(nextErr, boom);

  // 4. layoutPermission.js: LAYOUT_CAPABILITIES & roleAllows across all 5 roleAction branches
  assert.equal(LAYOUT_CAPABILITIES.length, 7);
  assert.equal(roleAllows([], 'warehouse.layout.edit'), true);
  assert.equal(roleAllows(null, 'warehouse.layout.publish'), true);
  const scoped = [
    { subFeature: 'warehouse.putaway.plan.view', allowedActions: ['VIEW'] },
    { subFeature: 'warehouse.layout.publish', allowedActions: ['APPROVE'] },
    { subFeature: 'warehouse.location.barcode.rotate', allowedActions: ['APPROVE'] },
    { subFeature: 'warehouse.location.barcode.print', allowedActions: ['EXPORT'] },
    { subFeature: 'warehouse.putaway.plan.create', allowedActions: ['CREATE'] },
    { subFeature: 'warehouse.layout.edit', allowedActions: ['UPDATE'] },
  ];
  assert.equal(roleAllows(scoped, 'warehouse.putaway.plan.view'), true);
  assert.equal(roleAllows(scoped, 'warehouse.layout.publish'), true);
  assert.equal(roleAllows(scoped, 'warehouse.location.barcode.rotate'), true);
  assert.equal(roleAllows(scoped, 'warehouse.location.barcode.print'), true);
  assert.equal(roleAllows(scoped, 'warehouse.putaway.plan.create'), true);
  assert.equal(roleAllows(scoped, 'warehouse.layout.edit'), true);
  assert.equal(roleAllows(scoped, 'warehouse.putaway.plan.modify'), false);
  assert.equal(roleAllows([{ subFeature: '*', allowedActions: ['UPDATE'] }], 'warehouse.putaway.plan.modify'), true);

  // layoutPermission middleware: unauthorized role -> 403
  res = makeMockRes();
  let nextCalled = false;
  await layoutPermission('warehouse.layout.edit')({ user: { roles: ['SELLER'] } }, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);

  // layoutPermission middleware: OWNER without roleId -> passes
  res = makeMockRes();
  nextCalled = false;
  await layoutPermission('warehouse.layout.edit')({ user: { roles: ['OWNER'] } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);

  // layoutPermission middleware: Role with restricted WAREHOUSE_LAYOUT permissions
  const restrictedRole = await Role.create({
    roleCode: 'WAREHOUSE_MANAGER',
    roleName: 'Quản lý kho hạn chế',
    permissions: [{ majorFeature: 'WAREHOUSE_LAYOUT', subFeature: 'warehouse.layout.edit', allowedActions: ['UPDATE'] }],
  });
  const reqAllow = { user: { roles: ['WAREHOUSE_MANAGER'], roleId: restrictedRole._id } };
  res = makeMockRes();
  nextCalled = false;
  await layoutPermission('warehouse.layout.edit')(reqAllow, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(reqAllow.layoutRolePermissions.length, 1);

  res = makeMockRes();
  nextCalled = false;
  await layoutPermission('warehouse.layout.publish')(reqAllow, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);

  // layoutPermission middleware: invalid roleId triggers catch -> next(error)
  nextErr = null;
  await layoutPermission('warehouse.layout.edit')({ user: { roles: ['OWNER'], roleId: 'not-an-oid' } }, makeMockRes(), (e) => { nextErr = e; });
  assert.ok(nextErr);

  // putawayRole middleware
  res = makeMockRes();
  nextCalled = false;
  putawayRole('WAREHOUSE_STAFF', 'WAREHOUSE_MANAGER')({ user: { roles: ['WAREHOUSE_STAFF'] } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);

  res = makeMockRes();
  nextCalled = false;
  putawayRole('WAREHOUSE_STAFF')({ user: { roles: ['SELLER'] } }, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

// ============================================================================
// TC-WM-02: layout.service.js - Layout retrieval, draft lifecycle & Zone CRUD
// ============================================================================
test('TC-WM-02: layout.service - getLayout, openDraft, resetDraft & Zone CRUD (addDraftZone, updateDraftZone, removeDraftZone)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Sơ Đồ' });

  // Empty layout returns default activeVersion = 0
  const empty = await getLayout();
  assert.equal(empty.activeVersion, 0);
  assert.deepEqual(empty.active.zones, []);
  assert.equal(empty.draft, null);

  // resetDraft before opening fails with NO_DRAFT
  await assert.rejects(() => resetDraft(manager, 0), { code: 'NO_DRAFT' });

  // openDraft creates layout & opens draft (version 1)
  const opened1 = await openDraft(manager);
  assert.equal(opened1.draftVersion, 1);
  assert.equal(opened1.draftBaseVersion, 0);

  // Calling openDraft again when base matches active returns existing draft idempotently
  const openedAgain = await openDraft(manager);
  assert.equal(openedAgain.draftVersion, 1);

  // getLayout now returns stored layout
  const loaded = await getLayout();
  assert.equal(loaded.draftVersion, 1);

  // addDraftZone validations
  await assert.rejects(() => addDraftZone(manager, { version: 999, code: 'A', name: 'Khu A', warehouseType: 'RAW_MATERIAL' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => addDraftZone(manager, { version: 1, code: 'bad code!', name: 'Khu A', warehouseType: 'RAW_MATERIAL' }), { code: 'INVALID_ZONE' });
  await assert.rejects(() => addDraftZone(manager, { version: 1, code: 'A', name: '', warehouseType: 'RAW_MATERIAL' }), { code: 'INVALID_ZONE' });
  await assert.rejects(() => addDraftZone(manager, { version: 1, code: 'A', name: 'Khu A', warehouseType: 'UNKNOWN_TYPE' }), { code: 'INVALID_ZONE' });

  // Add RAW_MATERIAL, FINISHED_GOODS, DEFECT_QUARANTINE zones
  let draft = await addDraftZone(manager, { version: 1, code: 'a', name: 'Khu Nguyên Phụ Liệu', warehouseType: 'RAW_MATERIAL', note: 'Vải & phụ liệu' });
  assert.equal(draft.draft.zones.length, 1);
  assert.equal(draft.draft.zones[0].code, 'A');
  assert.equal(draft.draft.zones[0].warehouseType, 'RAW_MATERIAL');

  await assert.rejects(() => addDraftZone(manager, { version: draft.draftVersion, code: 'A', name: 'Trùng', warehouseType: 'RAW_MATERIAL' }), { code: 'DUPLICATE_ZONE' });

  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'B', name: 'Khu Thành Phẩm', warehouseType: 'FINISHED_GOODS' });
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'HL', name: 'Khu Hàng Lỗi', warehouseType: 'DEFECT_QUARANTINE', type: 'WORK' });
  assert.equal(draft.draft.zones.length, 3);
  assert.equal(draft.draft.zones[2].type, 'WORK');

  // updateDraftZone: missing zone, empty name, valid name/note/warehouseType update
  await assert.rejects(() => updateDraftZone(manager, 'ZZ', { version: draft.draftVersion, name: 'X' }), { code: 'ZONE_NOT_FOUND' });
  await assert.rejects(() => updateDraftZone(manager, 'HL', { version: draft.draftVersion, name: '   ' }), { code: 'INVALID_ZONE' });
  draft = await updateDraftZone(manager, 'HL', { version: draft.draftVersion, name: 'Khu Cách Ly Lỗi', warehouseType: 'RAW_MATERIAL', note: 'Chuyển tạm' });
  assert.equal(draft.draft.zones.find((z) => z.code === 'HL').warehouseType, 'RAW_MATERIAL');

  // Add rack to zone HL -> changing warehouseType or removing zone is now blocked by ZONE_HAS_RACKS
  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'HL', code: 'K1', name: 'Kệ HL1', floors: 1, binsPerFloor: 1, capacityPerBin: 50, capacityUnit: 'METER' });
  await assert.rejects(() => updateDraftZone(manager, 'HL', { version: draft.draftVersion, name: 'Khu Cách Ly', warehouseType: 'DEFECT_QUARANTINE' }), { code: 'ZONE_HAS_RACKS' });
  await assert.rejects(() => removeDraftZone(manager, 'HL', draft.draftVersion), { code: 'ZONE_HAS_RACKS' });

  // Remove rack then remove zone HL, test ZONE_NOT_FOUND and LAST_ZONE
  const hlRackId = draft.draft.racks[0].id;
  draft = await removeDraftRack(manager, hlRackId, draft.draftVersion);
  draft = await removeDraftZone(manager, 'HL', draft.draftVersion);
  assert.equal(draft.draft.zones.length, 2);
  await assert.rejects(() => removeDraftZone(manager, 'NOPE', draft.draftVersion), { code: 'ZONE_NOT_FOUND' });

  draft = await removeDraftZone(manager, 'B', draft.draftVersion);
  await assert.rejects(() => removeDraftZone(manager, 'A', draft.draftVersion), { code: 'LAST_ZONE' });

  // Test 30-zone limit
  const zones30 = Array.from({ length: 30 }, (_, i) => ({
    code: `Z${String(i + 1).padStart(2, '0')}`,
    name: `Khu ${i + 1}`,
    type: 'STORAGE',
    warehouseType: 'FINISHED_GOODS',
    status: 'ACTIVE',
    note: '',
  }));
  await WarehouseLayout.updateOne({ warehouseType: 'FINISHED_GOODS' }, { $set: { 'draft.zones': zones30 } });
  await assert.rejects(() => addDraftZone(manager, { version: draft.draftVersion, code: 'Z31', name: 'Khu 31', warehouseType: 'FINISHED_GOODS' }), { code: 'ZONE_LIMIT' });

  // resetDraft: wrong version -> conflict, right version -> resets to active
  await assert.rejects(() => resetDraft(manager, 999), { code: 'VERSION_CONFLICT' });
  const reset = await resetDraft(manager, draft.draftVersion);
  assert.deepEqual(reset.draft.zones, []);

  // Stale draftBaseVersion triggers RESET_DRAFT in openDraft
  await WarehouseLayout.updateOne({ warehouseType: 'FINISHED_GOODS' }, { $set: { activeVersion: 5 } });
  const reopened = await openDraft(manager);
  assert.equal(reopened.draftBaseVersion, 5);
  const resetLogs = await SystemLog.find({ action: 'RESET_DRAFT' }).lean();
  assert.ok(resetLogs.length >= 2);
});

// ============================================================================
// TC-WM-03: layout.service.js - addRack, saveDraft, resizeDraftRack, removeDraftRack
// ============================================================================
test('TC-WM-03: layout.service - addRack, saveDraft, resizeDraftRack, removeDraftRack & activeBinUsage guards', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');

  // Guard NO_DRAFT across mutations
  await assert.rejects(() => addRack(manager, { version: 0 }), { code: 'NO_DRAFT' });
  await assert.rejects(() => saveDraft(manager, { version: 0 }), { code: 'NO_DRAFT' });
  await assert.rejects(() => removeDraftRack(manager, oid(), 0), { code: 'NO_DRAFT' });
  await assert.rejects(() => resizeDraftRack(manager, oid(), { version: 0, floors: 1, binsPerFloor: 1 }), { code: 'NO_DRAFT' });

  let draft = await openDraft(manager);
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'A', name: 'Khu NPL', warehouseType: 'RAW_MATERIAL' });
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'B', name: 'Khu TP', warehouseType: 'FINISHED_GOODS' });
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'C', name: 'Khu Tạm Tắt', warehouseType: 'FINISHED_GOODS' });
  draft = await updateDraftZone(manager, 'C', { version: draft.draftVersion, name: 'Khu Tạm Tắt', status: 'INACTIVE' });

  // addRack error paths
  await assert.rejects(() => addRack(manager, { version: 999, zoneCode: 'B', code: '01' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: 'BAD CODE' }), { code: 'INVALID_RACK' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', floors: 13, binsPerFloor: 1 }), { code: 'INVALID_RACK' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', floors: 10, binsPerFloor: 15 }), { code: 'INVALID_RACK' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', floors: 1, binsPerFloor: 1, capacityPerBin: 10.5 }), { code: 'INVALID_RACK' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'A', code: '01', floors: 1, binsPerFloor: 1, capacityPerBin: 10, capacityUnit: '@@@INVALID!!!' }), { code: 'INVALID_RACK' });
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'C', code: '01', floors: 1, binsPerFloor: 1, capacityPerBin: 10 }), { code: 'INVALID_RACK' });

  // Add FG rack & RAW rack (decimal capacity allowed for material units)
  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', name: 'Kệ B1', floors: 2, binsPerFloor: 2, capacityPerBin: 50 });
  assert.equal(draft.draft.bins.length, 4);
  await assert.rejects(() => addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', floors: 1, binsPerFloor: 1 }), { code: 'DUPLICATE_RACK' });

  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'A', code: '01', name: 'Kệ Vải A1', floors: 1, binsPerFloor: 2, capacityPerBin: 120.5, capacityUnit: 'METER' });
  const rawRack = draft.draft.racks.find((r) => r.zoneCode === 'A');
  const fgRack = draft.draft.racks.find((r) => r.zoneCode === 'B');
  const firstFgBin = draft.draft.bins.find((b) => String(b.rackId) === String(fgRack.id));

  // saveDraft error paths & success
  await assert.rejects(() => saveDraft(manager, { version: 999 }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => saveDraft(manager, { version: draft.draftVersion, racks: [{ id: oid(), name: 'X' }] }), { code: 'RACK_NOT_FOUND' });
  await assert.rejects(() => saveDraft(manager, { version: draft.draftVersion, bins: [{ id: oid(), capacity: 10 }] }), { code: 'BIN_NOT_FOUND' });
  await assert.rejects(() => saveDraft(manager, { version: draft.draftVersion, nearFullThreshold: 1.5 }), { code: 'INVALID_LAYOUT' });

  draft = await saveDraft(manager, {
    version: draft.draftVersion,
    racks: [{ id: fgRack.id, name: 'Kệ B1 Đổi Tên', note: 'Ghi chú kệ' }],
    bins: [{ id: firstFgBin.id, displayName: 'Ô Đẹp 1', capacity: 80, status: 'LOCKED', note: 'Tạm khóa' }],
    nearFullThreshold: 0.75,
  });
  assert.equal(draft.draft.nearFullThreshold, 0.75);
  assert.equal(draft.draft.bins.find((b) => String(b.id) === String(firstFgBin.id)).capacity, 80);

  // resizeDraftRack: errors, expand RAW rack (inherits METER capacityUnit), shrink FG rack
  await assert.rejects(() => resizeDraftRack(manager, rawRack.id, { version: 999, floors: 2, binsPerFloor: 2 }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => resizeDraftRack(manager, rawRack.id, { version: draft.draftVersion, floors: 0, binsPerFloor: 2 }), { code: 'INVALID_RACK' });
  await assert.rejects(() => resizeDraftRack(manager, oid(), { version: draft.draftVersion, floors: 1, binsPerFloor: 1 }), { code: 'RACK_NOT_FOUND' });

  draft = await resizeDraftRack(manager, rawRack.id, { version: draft.draftVersion, floors: 2, binsPerFloor: 2 });
  const rawBins = draft.draft.bins.filter((b) => String(b.rackId) === String(rawRack.id));
  assert.equal(rawBins.length, 4);
  assert.ok(rawBins.every((b) => b.capacityUnit === 'METER'));

  draft = await resizeDraftRack(manager, fgRack.id, { version: draft.draftVersion, floors: 1, binsPerFloor: 1 });
  assert.equal(draft.draft.bins.filter((b) => String(b.rackId) === String(fgRack.id)).length, 1);

  // Publish draft so active bins exist, then open new draft & test removeDraftRack RACK_IN_USE guard
  await publishDraft(manager, draft.draftVersion);
  draft = await openDraft(manager);
  const activeFgBinId = draft.active.bins.find((b) => String(b.rackId) === String(fgRack.id)).id;
  await WarehouseLocation.updateOne({ _id: activeFgBinId }, { $set: { currentOccupancy: 3 } });

  await assert.rejects(() => removeDraftRack(manager, fgRack.id, 999), { code: 'VERSION_CONFLICT' });
  await assert.rejects(() => removeDraftRack(manager, oid(), draft.draftVersion), { code: 'RACK_NOT_FOUND' });
  await assert.rejects(() => removeDraftRack(manager, fgRack.id, draft.draftVersion), { code: 'RACK_IN_USE' });

  // Clear occupancy -> removing rack succeeds
  await WarehouseLocation.updateOne({ _id: activeFgBinId }, { $set: { currentOccupancy: 0 } });
  draft = await removeDraftRack(manager, fgRack.id, draft.draftVersion);
  assert.equal(draft.draft.racks.some((r) => String(r.id) === String(fgRack.id)), false);
});

// ============================================================================
// TC-WM-04: layout.service.js - validateSnapshot, validateDraft, publishDraft, overview & SKUs
// ============================================================================
test('TC-WM-04: layout.service - validateSnapshot, validateDraft, publishDraft (active/inactive/remove/rawIds), getLayoutOverview, listLayoutSkus', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const rawLocExisting = await createLocation({ locationCode: 'A-OLD-T1-O01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER' });
  const staffWithRaw = await createUser('WAREHOUSE_STAFF', { warehouseIds: [rawLocExisting._id] });
  const { sku } = await createProductAndSku({ skuCode: 'LY01-TRG-M' });

  // validateDraft without draft -> NO_DRAFT; publishDraft without draft -> NO_DRAFT
  await assert.rejects(() => validateDraft(), { code: 'NO_DRAFT' });
  await assert.rejects(() => publishDraft(manager, 0), { code: 'NO_DRAFT' });

  // Setup zones A (RAW) and B (FG) + racks + publish v1
  let draft = await openDraft(manager);
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'A', name: 'Khu Vải', warehouseType: 'RAW_MATERIAL' });
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'B', name: 'Khu TP', warehouseType: 'FINISHED_GOODS' });
  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'A', code: '01', name: 'Kệ A1', floors: 1, binsPerFloor: 1, capacityPerBin: 100, capacityUnit: 'METER' });
  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', name: 'Kệ B1', floors: 1, binsPerFloor: 2, capacityPerBin: 20 });

  const validationOk = await validateDraft();
  assert.deepEqual(validationOk.errors, []);

  // publishDraft wrong version -> VERSION_CONFLICT
  await assert.rejects(() => publishDraft(manager, 999), { code: 'VERSION_CONFLICT' });

  const pub1 = await publishDraft(manager, draft.draftVersion);
  assert.equal(pub1.activeVersion, 1);

  // Verify WarehouseLocation, WarehouseBarcodeHistory, and staffWithRaw inherited new raw bin IDs
  const rawBinInDb = await WarehouseLocation.findOne({ locationCode: 'A-01-T1-O01' }).lean();
  const fgBin1InDb = await WarehouseLocation.findOne({ locationCode: 'B-01-T1-O01' }).lean();
  const fgBin2InDb = await WarehouseLocation.findOne({ locationCode: 'B-01-T1-O02' }).lean();
  assert.equal(rawBinInDb.warehouseType, 'RAW_MATERIAL');
  assert.equal(fgBin1InDb.warehouseType, 'FINISHED_GOODS');
  const hist = await WarehouseBarcodeHistory.findOne({ locationId: fgBin1InDb._id }).lean();
  assert.equal(hist.barcode, fgBin1InDb.barcode);
  const refreshedStaff = await User.findById(staffWithRaw._id).lean();
  assert.ok(refreshedStaff.warehouseIds.map(String).includes(String(rawBinInDb._id)));

  // getLayoutOverview & listLayoutSkus
  const overview = await getLayoutOverview();
  assert.equal(overview.layout.activeVersion, 1);
  assert.ok(overview.locations.length >= 3);
  const skuList = await listLayoutSkus();
  assert.equal(skuList.skus.length, 1);
  assert.equal(skuList.skus[0].skuCode, sku.skuCode);

  // Exercise validateSnapshot comprehensive error branches
  const badSnap = {
    nearFullThreshold: 0,
    zones: [
      { code: 'A', name: 'Khu A', type: 'STORAGE', warehouseType: 'RAW_MATERIAL', status: 'ACTIVE' },
      { code: 'A', name: '', type: 'INVALID', warehouseType: 'BAD', status: 'BAD' },
    ],
    racks: [
      { id: oid(), code: '01', name: 'K1', zoneCode: 'UNKNOWN', floors: 0, binsPerFloor: 1, status: 'BAD' },
      { id: oid(), code: '01', name: 'K2', zoneCode: 'UNKNOWN', floors: 1, binsPerFloor: 1, status: 'ACTIVE' },
    ],
    bins: [
      { id: oid(), rackId: oid(), locationCode: 'BAD', barcode: 'DUP', capacity: -5, status: 'BAD' },
      { id: oid(), rackId: oid(), locationCode: 'BAD', barcode: 'DUP', capacity: 10, status: 'ACTIVE' },
    ],
  };
  const snapErrors = await validateSnapshot(badSnap);
  assert.ok(snapErrors.some((e) => e.includes('Ngưỡng gần đầy')));
  assert.ok(snapErrors.some((e) => e.includes('bị trùng')));
  assert.ok(snapErrors.some((e) => e.includes('Khu')));
  assert.ok(snapErrors.some((e) => e.includes('Kệ')));
  assert.ok(snapErrors.some((e) => e.includes('Ô')));

  // Exercise stored-bin validation branches: warehouseType mismatch, raw unit change while occupied, raw capacity < occ, FG drift & capacity < total, inactive rack/zone in use
  const fabric = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER' });
  await FabricRoll.create({
    rollBarcode: `R-${uid()}`,
    rawMaterialId: fabric._id,
    locationId: rawBinInDb._id,
    initialLengthMeters: 30,
    currentLengthMeters: 30,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });
  await WarehouseLocation.updateOne({ _id: rawBinInDb._id }, { $set: { currentOccupancy: 30 } });
  await WarehouseLocation.updateOne({ _id: fgBin1InDb._id }, { $set: { currentOccupancy: 5, plannedReservedQty: 4 } });

  const driftDraft = await openDraft(manager);
  const mutated = JSON.parse(JSON.stringify(driftDraft.draft));
  mutated.racks.forEach((r) => { r.status = 'INACTIVE'; });
  mutated.zones.forEach((z) => { z.status = 'INACTIVE'; });
  const rawBinDraft = mutated.bins.find((b) => String(b.id) === String(rawBinInDb._id));
  rawBinDraft.capacityUnit = 'KG';
  rawBinDraft.capacity = 10;
  const fgBin1Draft = mutated.bins.find((b) => String(b.id) === String(fgBin1InDb._id));
  fgBin1Draft.capacity = 2;

  const driftErrors = await validateSnapshot(mutated);
  assert.ok(driftErrors.some((e) => e.includes('không thể đổi đơn vị')));
  assert.ok(driftErrors.some((e) => e.includes('không đủ sức chứa cho nguyên phụ liệu')));
  assert.ok(driftErrors.some((e) => e.includes('cần đối soát số hàng thực tế')));
  assert.ok(driftErrors.some((e) => e.includes('cần đối soát phần giữ chỗ')));
  assert.ok(driftErrors.some((e) => e.includes('không đủ sức chứa cho hàng và chỗ đã giữ')));
  assert.ok(driftErrors.some((e) => e.includes('ngừng dùng')));

  // Reset occupancy so we can test validateDraft stale base + removed occupied bin + external clash + publishDraft removing a bin & inactivating a rack
  await FabricRoll.deleteMany({});
  await WarehouseLocation.updateOne({ _id: rawBinInDb._id }, { $set: { currentOccupancy: 0 } });
  await WarehouseLocation.updateOne({ _id: fgBin1InDb._id }, { $set: { currentOccupancy: 0, plannedReservedQty: 0 } });

  // Shrink B-01 from 2 bins to 1 bin (removes fgBin2InDb), set fgBin2 occupancy=1 -> validateDraft & publishDraft block!
  const fgRackId = driftDraft.draft.racks.find((r) => r.zoneCode === 'B').id;
  let draft2 = await resizeDraftRack(manager, fgRackId, { version: driftDraft.draftVersion, floors: 1, binsPerFloor: 1 });
  await WarehouseLocation.updateOne({ _id: fgBin2InDb._id }, { $set: { currentOccupancy: 1 } });

  const vdBusy = await validateDraft();
  assert.ok(vdBusy.errors.some((e) => e.includes('còn hàng hoặc hàng chờ xếp')));
  await assert.rejects(() => publishDraft(manager, draft2.draftVersion), { code: 'BIN_IN_USE' });

  // Clear fgBin2 occupancy, inactivate rack A-01 -> publish v2 soft-deletes fgBin2 and sets A-01 bin effectiveStatus INACTIVE
  await WarehouseLocation.updateOne({ _id: fgBin2InDb._id }, { $set: { currentOccupancy: 0 } });
  const rawRackId = draft2.draft.racks.find((r) => r.zoneCode === 'A').id;
  draft2 = await saveDraft(manager, { version: draft2.draftVersion, racks: [{ id: rawRackId, status: 'INACTIVE' }] });
  const pub2 = await publishDraft(manager, draft2.draftVersion);
  assert.equal(pub2.activeVersion, 2);

  const removedBin = await WarehouseLocation.findById(fgBin2InDb._id).lean();
  assert.equal(removedBin.isDeleted, true);
  assert.equal(removedBin.status, 'INACTIVE');
  const inactiveRawBin = await WarehouseLocation.findById(rawBinInDb._id).lean();
  assert.equal(inactiveRawBin.status, 'INACTIVE');
});

// ============================================================================
// TC-WM-05: binLabel.service.js - History, Label, Code128/QR PNG, Print & Rotate
// ============================================================================
test('TC-WM-05: binLabel.service - getBinHistory, getBinLabel, renderBinLabelPng (code128 & qr), recordLabelPrint, rotateBinBarcode', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');

  // Create & publish a 1-bin active layout
  let draft = await openDraft(manager);
  draft = await addDraftZone(manager, { version: draft.draftVersion, code: 'B', name: 'Khu TP', warehouseType: 'FINISHED_GOODS' });
  draft = await addRack(manager, { version: draft.draftVersion, zoneCode: 'B', code: '01', floors: 1, binsPerFloor: 1, capacityPerBin: 50 });
  await publishDraft(manager, draft.draftVersion);

  const bin = await WarehouseLocation.findOne({ locationCode: 'B-01-T1-O01' }).lean();
  const orphanBin = await createLocation({ locationCode: 'B-99-T1-O01', layoutBin: true });

  // 404 guards
  await assert.rejects(() => getBinLabel(oid()), { code: 'BIN_NOT_FOUND', status: 404 });
  await assert.rejects(() => getBinHistory(oid()), { code: 'BIN_NOT_FOUND', status: 404 });
  await assert.rejects(() => rotateBinBarcode(oid(), 'Hỏng tem', manager), { code: 'BIN_NOT_FOUND', status: 404 });
  await assert.rejects(() => rotateBinBarcode(orphanBin._id, 'Hỏng tem', manager), { code: 'BIN_NOT_ACTIVE', status: 409 });

  // getBinLabel
  const labelRes = await getBinLabel(bin._id);
  assert.equal(labelRes.bin.locationCode, 'B-01-T1-O01');
  assert.equal(labelRes.bin.barcode, bin.barcode);

  // renderBinLabelPng (code128 & qr)
  const png128 = await renderBinLabelPng(bin._id, 'code128');
  assert.ok(Buffer.isBuffer(png128.png) && png128.png.length > 50);
  assert.equal(png128.png.subarray(0, 4).toString('hex'), '89504e47');
  assert.equal(png128.filename, 'B-01-T1-O01.png');

  const pngQr = await renderBinLabelPng(bin._id, 'qr');
  assert.ok(Buffer.isBuffer(pngQr.png) && pngQr.png.length > 50);
  assert.equal(pngQr.filename, 'B-01-T1-O01-qr.png');

  // recordLabelPrint & getBinHistory
  await recordLabelPrint(bin._id, manager);
  const hist1 = await getBinHistory(bin._id);
  assert.ok(hist1.history.some((h) => h.action === 'PRINT_REQUEST'));

  // rotateBinBarcode updates location, layout active bin, activeVersion, barcode history & SystemLog
  const oldBarcode = bin.barcode;
  const rotated = await rotateBinBarcode(bin._id, 'Tem bị rách mờ', manager);
  assert.equal(rotated.bin.locationCode, 'B-01-T1-O01');
  assert.notEqual(rotated.bin.barcode, oldBarcode);

  const updatedBin = await WarehouseLocation.findById(bin._id).lean();
  assert.equal(updatedBin.barcode, rotated.bin.barcode);
  const revokedHist = await WarehouseBarcodeHistory.findOne({ barcode: oldBarcode }).lean();
  assert.ok(revokedHist.revokedAt);
  assert.equal(revokedHist.reason, 'Tem bị rách mờ');
  const activeLayout = await WarehouseLayout.findOne({ warehouseType: 'FINISHED_GOODS' }).lean();
  assert.equal(activeLayout.activeVersion, 2);
  assert.equal(activeLayout.active.bins[0].barcode, rotated.bin.barcode);
  const hist2 = await getBinHistory(bin._id);
  assert.ok(hist2.history.some((h) => h.action === 'ROTATE'));
});

// ============================================================================
// Helper for Putaway Allocation & Execution fixtures
// ============================================================================
async function seedFgPutawayFixture({ unitCount = 5, binCapacity = 20, withBatch = true } = {}) {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'Quản lý Kho TP' });
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'Nhân viên Xếp Kệ' });
  const { product, sku } = await createProductAndSku({ onHandQty: unitCount });

  const staging = await createLocation({
    locationCode: 'FG-UNPLACED',
    barcode: 'LOC-FG-UNPLACED',
    zoneCode: 'SYSTEM',
    rackCode: 'UNPLACED',
    shelfCode: 'UNPLACED',
    layoutBin: false,
    isSystemUnplaced: true,
    maxCapacity: 1000000,
    currentOccupancy: unitCount,
  });
  const bin1 = await createLocation({
    locationCode: 'B-01-T1-O01',
    barcode: 'LOC-B-01-T1-O01',
    zoneCode: 'B',
    rackCode: '01',
    floorNo: 1,
    binNo: 1,
    layoutBin: true,
    maxCapacity: binCapacity,
  });
  const bin2 = await createLocation({
    locationCode: 'B-01-T1-O02',
    barcode: 'LOC-B-01-T1-O02',
    zoneCode: 'B',
    rackCode: '01',
    floorNo: 1,
    binNo: 2,
    layoutBin: true,
    maxCapacity: binCapacity,
  });

  const receipt = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-${uid()}`,
    direction: 'IN',
    status: 'COMPLETED',
    locationId: staging._id,
    totalQuantity: unitCount,
    createdByUserId: manager._id,
    items: [{
      productId: product._id,
      skuId: sku._id,
      expectedQty: unitCount,
      receivedQty: unitCount,
      quantity: unitCount,
      barcodes: [],
    }],
  });

  const batch = withBatch ? await FinishedGoodsBatch.create({
    batchCode: `FGB-${uid()}`,
    skuId: sku._id,
    skuBarcode: sku.skuBarcode,
    locationId: staging._id,
    initialQty: unitCount,
    labeledQty: unitCount,
    currentOnHandQty: unitCount,
    fifoInboundTimestamp: new Date(),
  }) : null;

  const units = [];
  for (let i = 0; i < unitCount; i += 1) {
    const barcode = `ARA${uid()}${String(i).padStart(2, '0')}`;
    const u = await ProductUnit.create({
      barcode,
      barcodeFormat: 'CODE_128',
      skuId: sku._id,
      warehouseId: staging._id,
      batchId: batch?._id,
      receivingDocumentId: receipt._id,
      inventoryStatus: 'AVAILABLE',
    });
    units.push(u);
  }
  await FinishedGoodsBulkDocument.updateOne({ _id: receipt._id }, { $set: { 'items.0.barcodes': units.map((u) => u.barcode) } });
  return { manager, staff, product, sku, staging, bin1, bin2, receipt, batch, units };
}

// ============================================================================
// TC-WM-06: allocation.service.js - Pure helpers, options, create, update (DRAFT & CONFIRMED adjust)
// ============================================================================
test('TC-WM-06: allocation.service - parseLines, fingerprint, remainingQuantity, allocationOptions, createAllocation, updateAllocation & history', async () => {
  const { manager, sku, bin1, bin2, receipt } = await seedFgPutawayFixture({ unitCount: 5, binCapacity: 10 });

  // Pure helper assertions & validation errors
  assert.equal(remainingQuantity({ allocatedQuantity: 5, placedQuantity: 2, shortageQuantity: 1 }), 2);
  assert.equal(remainingQuantity({ allocatedQuantity: 2, placedQuantity: 5 }), 0);

  assert.throws(() => parseLines([]), { code: 'INVALID_LINES', status: 400 });
  assert.throws(() => parseLines([{ skuId: 'bad', targetLocationId: bin1._id, allocatedQuantity: 1 }]), { code: 'INVALID_LINES' });
  assert.throws(() => parseLines([{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 0 }]), { code: 'INVALID_LINES' });
  assert.throws(() => parseLines([
    { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 1 },
    { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 },
  ]), { code: 'DUPLICATE_BIN' });

  const parsedA = parseLines([
    { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 },
    { skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 3 },
  ]);
  const parsedB = parseLines([
    { skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 3 },
    { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 },
  ]);
  assert.equal(fingerprint(parsedA), fingerprint(parsedB));

  // allocationOptions reflects eligibleQty = 5
  const opts = await allocationOptions();
  assert.equal(opts.receipts.length, 1);
  assert.equal(opts.receipts[0].items[0].eligibleQty, 5);
  assert.equal(opts.locations.length, 2);

  // createAllocation errors & success
  await assert.rejects(() => createAllocation(manager, { sourceReceiptId: 'bad', lines: parsedA }), { code: 'INVALID_SOURCE' });
  await assert.rejects(() => createAllocation(manager, { sourceReceiptId: oid(), lines: parsedA }), { code: 'SOURCE_NOT_FOUND' });

  const draft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 4 }],
    note: 'Nháp ban đầu',
  });
  assert.equal(draft.status, 'DRAFT');
  assert.equal((await listAllocations()).length, 1);

  // getAllocationHistory 404 & success
  await assert.rejects(() => getAllocationHistory(oid()), { code: 'ALLOCATION_NOT_FOUND', status: 404 });
  const hist0 = await getAllocationHistory(draft._id);
  assert.equal(hist0.history.length, 1);
  assert.equal(hist0.history[0].action, 'CREATE_DRAFT');

  // updateAllocation errors & DRAFT update
  await assert.rejects(() => updateAllocation(manager, oid(), { version: 1, lines: parsedA }), { code: 'ALLOCATION_NOT_FOUND' });
  await assert.rejects(() => updateAllocation(manager, draft._id, { version: 99, lines: parsedA }), { code: 'VERSION_CONFLICT' });

  const updatedDraft = await updateAllocation(manager, draft._id, {
    version: draft.version,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 3 }],
    note: 'Sửa nháp',
  });
  assert.equal(updatedDraft.version, 2);
  assert.equal(updatedDraft.lines[0].allocatedQuantity, 3);

  // Confirm allocation so we can test CONFIRMED adjustment
  const confirmed = await confirmAllocationPlan(manager, updatedDraft._id, {
    version: updatedDraft.version,
    idempotencyKey: `CONF-${uid()}-123456`,
  });
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 3);
  const optsAfterConfirm = await allocationOptions();
  assert.equal(optsAfterConfirm.receipts[0].items[0].eligibleQty, 2);

  // Confirm a 2nd allocation on the same receipt so checkReservation exercises prior-allocation summation
  const secondDraft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 1 }],
  });
  const secondConfirmed = await confirmAllocationPlan(manager, secondDraft._id, {
    version: secondDraft.version,
    idempotencyKey: `CONF2-${uid()}-123456`,
  });
  await cancelAllocation(manager, secondConfirmed._id, { version: secondConfirmed.version, reason: 'Trả lại cho kiểm thử điều chỉnh' });

  // Adjust CONFIRMED: missing reason -> REASON_REQUIRED
  await assert.rejects(() => updateAllocation(manager, confirmed._id, {
    version: confirmed.version,
    lines: [{ skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 3 }],
    reason: '   ',
  }), { code: 'REASON_REQUIRED' });

  // Frozen old bin blocks CONFIRMED adjustment with 423 BIN_FROZEN_STOCKTAKE
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: true } });
  await assert.rejects(() => updateAllocation(manager, confirmed._id, {
    version: confirmed.version,
    lines: [{ skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 3 }],
    reason: 'Đổi kệ',
  }), { code: 'BIN_FROZEN_STOCKTAKE', status: 423 });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: false } });

  // Valid CONFIRMED adjustment moves reservation from bin1 to bin1(1) + bin2(3)
  const adjusted = await updateAllocation(manager, confirmed._id, {
    version: confirmed.version,
    lines: [
      { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 1 },
      { skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 3 },
    ],
    reason: 'Chia đều sang ô 2',
  });
  assert.equal(adjusted.adjustmentReason, 'Chia đều sang ô 2');
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 1);
  assert.equal((await WarehouseLocation.findById(bin2._id).lean()).plannedReservedQty, 3);

  // PUTAWAY_STARTED blocks updateAllocation
  await PutawayAllocation.updateOne({ _id: adjusted._id }, { $set: { 'lines.0.placedQuantity': 1 } });
  await assert.rejects(() => updateAllocation(manager, adjusted._id, {
    version: adjusted.version,
    lines: [{ skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 2 }],
    reason: 'Không được sửa',
  }), { code: 'PUTAWAY_STARTED' });

  // ALLOCATION_CANCELLED blocks updateAllocation
  const draft2 = await createAllocation(manager, { sourceReceiptId: receipt._id, lines: [{ skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 1 }] });
  await cancelAllocation(manager, draft2._id, { version: draft2.version, reason: 'Hủy nháp' });
  await assert.rejects(() => updateAllocation(manager, draft2._id, { version: 2, lines: parsedA }), { code: 'ALLOCATION_CANCELLED' });
});

// ============================================================================
// TC-WM-07: allocation.service.js - confirmAllocation guards, idempotency, confirmReceiptAllocation, cancelAllocation, binOccupancy
// ============================================================================
test('TC-WM-07: allocation.service - confirmAllocation (guards & idempotency), confirmReceiptAllocation, cancelAllocation & binOccupancy', async () => {
  const { manager, sku, bin1, bin2, receipt } = await seedFgPutawayFixture({ unitCount: 4, binCapacity: 3 });

  // confirmReceiptAllocation with empty input returns null
  const emptySession = await mongoose.startSession();
  try {
    assert.equal(await confirmReceiptAllocation(manager, receipt._id, [], emptySession), null);
  } finally {
    await emptySession.endSession();
  }

  // Create draft for testing confirmAllocation guards
  const draft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 }],
  });

  // Guard: IDEMPOTENCY_REQUIRED, ALLOCATION_NOT_FOUND, VERSION_CONFLICT
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: '' }), { code: 'IDEMPOTENCY_REQUIRED' });
  await assert.rejects(() => confirmAllocationPlan(manager, oid(), { version: 1, idempotencyKey: 'KEY-12345678' }), { code: 'ALLOCATION_NOT_FOUND' });
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 99, idempotencyKey: 'KEY-12345678' }), { code: 'VERSION_CONFLICT' });

  // Guard: BIN_UNAVAILABLE (inactive)
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { status: 'INACTIVE' } });
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: 'KEY-12345678' }), { code: 'BIN_UNAVAILABLE' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { status: 'ACTIVE' } });

  // Guard: SKU_INACTIVE
  await Sku.updateOne({ _id: sku._id }, { $set: { isActive: false } });
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: 'KEY-12345678' }), { code: 'SKU_INACTIVE' });
  await Sku.updateOne({ _id: sku._id }, { $set: { isActive: true } });

  // Guard: RESERVATION_MISMATCH
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { plannedReservedQty: 1 } });
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: 'KEY-12345678' }), { code: 'RESERVATION_MISMATCH' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { plannedReservedQty: 0 } });

  // Guard: LOCATION_STOCK_MISMATCH
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { currentOccupancy: 1 } });
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: 'KEY-12345678' }), { code: 'LOCATION_STOCK_MISMATCH' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { currentOccupancy: 0 } });

  // Guard: BIN_CAPACITY (allocate 4 into capacity 3)
  const overBinDraft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 4 }],
  });
  await assert.rejects(() => confirmAllocationPlan(manager, overBinDraft._id, { version: 1, idempotencyKey: 'KEY-OVERBIN1' }), { code: 'BIN_CAPACITY' });

  // Guard: SOURCE_CAPACITY (allocate 5 when only 4 units exist)
  const overSrcDraft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [
      { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 3 },
      { skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 2 },
    ],
  });
  await assert.rejects(() => confirmAllocationPlan(manager, overSrcDraft._id, { version: 1, idempotencyKey: 'KEY-OVERSRC1' }), { code: 'SOURCE_CAPACITY' });

  // Happy path confirm + idempotent retry + ALREADY_CONFIRMED on different key
  const key = `CONF-OK-${uid()}`;
  const conf = await confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: key });
  assert.equal(conf.status, 'CONFIRMED');
  const retry = await confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: key });
  assert.equal(String(retry._id), String(conf._id));
  await assert.rejects(() => confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: 'OTHER-KEY-999' }), { code: 'ALREADY_CONFIRMED' });

  // binOccupancy: 404, reliable counts, and unreliable drifted counts
  await assert.rejects(() => binOccupancy(oid()), { code: 'BIN_NOT_FOUND', status: 404 });
  const occOk = await binOccupancy(bin1._id);
  assert.equal(occOk.actualReliable, true);
  assert.equal(occOk.reservationReliable, true);
  assert.equal(occOk.actual, 0);
  assert.equal(occOk.reserved, 2);
  assert.equal(occOk.available, 1);

  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { currentOccupancy: 1, plannedReservedQty: 9 } });
  const occDrift = await binOccupancy(bin1._id);
  assert.equal(occDrift.actualReliable, false);
  assert.equal(occDrift.reservationReliable, false);
  assert.equal(occDrift.actual, null);
  assert.equal(occDrift.reserved, null);
  assert.equal(occDrift.available, null);
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { currentOccupancy: 0, plannedReservedQty: 2 } });

  // cancelAllocation guards & CONFIRMED cancel releasing plannedReservedQty
  await assert.rejects(() => cancelAllocation(manager, conf._id, { version: conf.version, reason: '' }), { code: 'REASON_REQUIRED' });
  await assert.rejects(() => cancelAllocation(manager, oid(), { version: 1, reason: 'X' }), { code: 'ALLOCATION_NOT_FOUND' });
  await assert.rejects(() => cancelAllocation(manager, conf._id, { version: 99, reason: 'X' }), { code: 'VERSION_CONFLICT' });

  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: true } });
  await assert.rejects(() => cancelAllocation(manager, conf._id, { version: conf.version, reason: 'Đang khóa' }), { code: 'BIN_FROZEN_STOCKTAKE', status: 423 });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: false } });

  await PutawayAllocation.updateOne({ _id: conf._id }, { $set: { 'lines.0.placedQuantity': 1 } });
  await assert.rejects(() => cancelAllocation(manager, conf._id, { version: conf.version, reason: 'Đã xếp' }), { code: 'PUTAWAY_STARTED' });
  await PutawayAllocation.updateOne({ _id: conf._id }, { $set: { 'lines.0.placedQuantity': 0 } });

  const cancelled = await cancelAllocation(manager, conf._id, { version: conf.version, reason: 'Đổi kế hoạch' });
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 0);

  // Idempotent cancel on already CANCELLED returns same doc; confirming CANCELLED throws ALLOCATION_CANCELLED
  const cancelledAgain = await cancelAllocation(manager, conf._id, { version: 999, reason: 'Lặp lại' });
  assert.equal(cancelledAgain.status, 'CANCELLED');
  await assert.rejects(() => confirmAllocationPlan(manager, conf._id, { version: cancelled.version, idempotencyKey: 'KEY-CANC1234' }), { code: 'ALLOCATION_CANCELLED' });
});

// ============================================================================
// TC-WM-08: putawayExecution.service.js - Single-unit putaway execution, guards, batch split & UC-101 re-entry
// ============================================================================
test('TC-WM-08: putawayExecution.service - listPutawayTasks, getPutawayTask, verifyPutawayLocation, scanPutawayUnit & all tx guards', async () => {
  const { manager, staff, sku, staging, bin1, bin2, receipt, batch, units } = await seedFgPutawayFixture({ unitCount: 4, binCapacity: 10, withBatch: true });

  const allocDraft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 }],
  });
  const alloc = await confirmAllocationPlan(manager, allocDraft._id, { version: 1, idempotencyKey: `PA-${uid()}` });
  const lineId = alloc.lines[0].lineId;

  // listPutawayTasks & getPutawayTask
  const tasks = await listPutawayTasks();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].remainingQuantity, 2);

  await assert.rejects(() => getPutawayTask('bad-id', lineId), { code: 'INVALID_ID', status: 400 });
  await assert.rejects(() => getPutawayTask(alloc._id, oid()), { code: 'TASK_NOT_FOUND', status: 404 });
  const task = await getPutawayTask(alloc._id, lineId);
  assert.equal(task.locationCode, bin1.locationCode);

  // verifyPutawayLocation (barcode, locationCode, wrong location, unavailable bin)
  const vByBarcode = await verifyPutawayLocation(alloc._id, lineId, bin1.barcode.toLowerCase());
  assert.equal(vByBarcode.locationCode, bin1.locationCode);
  const vByCode = await verifyPutawayLocation(alloc._id, lineId, bin1.locationCode);
  assert.equal(vByCode.barcode, bin1.barcode);
  await assert.rejects(() => verifyPutawayLocation(alloc._id, lineId, 'WRONG-BIN'), { code: 'WRONG_LOCATION' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: true } });
  await assert.rejects(() => verifyPutawayLocation(alloc._id, lineId, bin1.barcode), { code: 'BIN_UNAVAILABLE' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { isFrozenForStocktake: false } });

  // scanPutawayUnit validation errors
  await assert.rejects(() => scanPutawayUnit(staff, 'bad', lineId, { requestId: '12345678', productBarcode: units[0].barcode }), { code: 'INVALID_SCAN' });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, { requestId: 'short', productBarcode: units[0].barcode }), { code: 'INVALID_SCAN' });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, { requestId: 'REQ-12345678', productBarcode: '' }), { code: 'INVALID_SCAN' });

  // Stocktake lock guard
  const st = await StocktakeSession.create({
    sessionCode: `KK-${uid()}`,
    warehouseType: 'FINISHED_GOODS',
    status: 'FROZEN_COUNTING',
    createdByManagerId: manager._id,
  });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-LOCK-${uid()}`,
    locationBarcode: bin1.barcode,
    productBarcode: units[0].barcode,
  }), { code: 'STOCKTAKE_LOCKED' });
  await StocktakeSession.deleteOne({ _id: st._id });

  // Wrong location, unit not found, wrong SKU, wrong receipt, unavailable unit, not in staging
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-WLOC-${uid()}`, locationBarcode: bin2.barcode, productBarcode: units[0].barcode,
  }), { code: 'WRONG_LOCATION' });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-UNF-${uid()}`, locationBarcode: bin1.barcode, productBarcode: 'NO-SUCH-BC',
  }), { code: 'UNIT_NOT_FOUND', status: 404 });

  const { sku: otherSku } = await createProductAndSku();
  const wrongSkuUnit = await ProductUnit.create({
    barcode: `WSKU-${uid()}`, barcodeFormat: 'CODE_128', skuId: otherSku._id,
    warehouseId: staging._id, receivingDocumentId: receipt._id, inventoryStatus: 'AVAILABLE',
  });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-WSKU-${uid()}`, locationBarcode: bin1.barcode, productBarcode: wrongSkuUnit.barcode,
  }), { code: 'WRONG_SKU' });

  const wrongReceiptUnit = await ProductUnit.create({
    barcode: `WRCP-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: staging._id, receivingDocumentId: oid(), inventoryStatus: 'AVAILABLE',
  });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-WRCP-${uid()}`, locationBarcode: bin1.barcode, productBarcode: wrongReceiptUnit.barcode,
  }), { code: 'WRONG_RECEIPT' });

  const unavailUnit = await ProductUnit.create({
    barcode: `UNAV-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: staging._id, receivingDocumentId: receipt._id, inventoryStatus: 'UNAVAILABLE',
  });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-UNAV-${uid()}`, locationBarcode: bin1.barcode, productBarcode: unavailUnit.barcode,
  }), { code: 'UNIT_UNAVAILABLE' });

  const nonStagingUnit = await ProductUnit.create({
    barcode: `NSTG-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: bin2._id, receivingDocumentId: receipt._id, inventoryStatus: 'AVAILABLE',
  });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-NSTG-${uid()}`, locationBarcode: bin1.barcode, productBarcode: nonStagingUnit.barcode,
  }), { code: 'UNIT_NOT_IN_STAGING' });

  // BATCH_CHANGED guard (source batch fully reserved)
  await FinishedGoodsBatch.updateOne({ _id: batch._id }, { $set: { reservedPickQty: batch.currentOnHandQty } });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `REQ-BCHG-${uid()}`, locationBarcode: bin1.barcode, productBarcode: units[0].barcode,
  }), { code: 'BATCH_CHANGED' });
  await FinishedGoodsBatch.updateOne({ _id: batch._id }, { $set: { reservedPickQty: 0 } });

  // UC-101 re-entry: an older PutawayScanEvent from a DIFFERENT allocation/receipt must NOT block placing units[0]
  await PutawayScanEvent.create({
    requestId: `OLD-SCAN-${uid()}`,
    allocationId: oid(),
    lineId: oid(),
    productUnitId: units[0]._id,
    barcode: units[0].barcode,
    sourceLocationId: staging._id,
    targetLocationId: bin2._id,
    actorId: staff._id,
  });

  // Happy path scan #1 (with batch split into FGP-... destination batch)
  const reqId1 = `SCAN-OK1-${uid()}`;
  const scan1 = await scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: reqId1, locationBarcode: bin1.barcode, productBarcode: units[0].barcode,
  });
  assert.equal(scan1.alreadyAccepted, false);
  assert.equal(scan1.task.placedQuantity, 1);
  assert.equal(scan1.task.remainingQuantity, 1);

  // Verify destination batch created & counters updated
  const destBatch = await FinishedGoodsBatch.findOne({ batchCode: `FGP-${batch._id}-${bin1._id}` }).lean();
  assert.equal(destBatch.currentOnHandQty, 1);
  assert.equal((await FinishedGoodsBatch.findById(batch._id).lean()).currentOnHandQty, 3);
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).currentOccupancy, 1);
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 1);

  // Idempotent replay & REQUEST_REUSED
  const replay1 = await scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: reqId1, locationBarcode: bin1.barcode, productBarcode: units[0].barcode,
  });
  assert.equal(replay1.alreadyAccepted, true);
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: reqId1, locationBarcode: bin1.barcode, productBarcode: units[1].barcode,
  }), { code: 'REQUEST_REUSED' });

  // Placing already placed unit with a new requestId -> UNIT_ALREADY_PLACED
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `SCAN-DUP-${uid()}`, locationBarcode: bin1.barcode, productBarcode: units[0].barcode,
  }), { code: 'UNIT_ALREADY_PLACED' });

  // Scan #2 (without batchId on units[1]) completes the task
  await ProductUnit.updateOne({ _id: units[1]._id }, { $unset: { batchId: '' } });
  const scan2 = await scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `SCAN-OK2-${uid()}`, locationBarcode: bin1.locationCode, productBarcode: units[1].barcode,
  });
  assert.equal(scan2.task.remainingQuantity, 0);

  // Task complete blocks further verify & scan
  await assert.rejects(() => verifyPutawayLocation(alloc._id, lineId, bin1.barcode), { code: 'TASK_COMPLETE' });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `SCAN-DONE-${uid()}`, locationBarcode: bin1.barcode, productBarcode: units[2].barcode,
  }), { code: 'TASK_COMPLETE' });
});

// ============================================================================
// TC-WM-09: putawayExecution.service.js - bulkPutawayPlan, bulkPlaceUnits & listUnplacedReceiptLabels
// ============================================================================
test('TC-WM-09: putawayExecution.service - bulkPutawayPlan, bulkPlaceUnits (atomic & idempotent) & listUnplacedReceiptLabels', async () => {
  const { manager, staff, sku, staging, bin1, bin2, receipt, units } = await seedFgPutawayFixture({ unitCount: 5, binCapacity: 10 });

  // Unassigned receipt fails on bulkPutawayPlan, bulkPlaceUnits, listUnplacedReceiptLabels
  await assert.rejects(() => bulkPutawayPlan('bad', ['A']), { code: 'INVALID_RECEIPT', status: 400 });
  await assert.rejects(() => bulkPutawayPlan(receipt._id, []), { code: 'INVALID_BARCODES', status: 400 });
  await assert.rejects(() => bulkPutawayPlan(receipt._id, ['A', 'A']), { code: 'INVALID_BARCODES', status: 400 });
  await assert.rejects(() => bulkPutawayPlan(receipt._id, Array.from({ length: 2001 }, (_, i) => `BC-${i}`)), { code: 'TOO_MANY_BARCODES', status: 400 });
  await assert.rejects(() => bulkPutawayPlan(receipt._id, [units[0].barcode]), { code: 'RECEIPT_NOT_ASSIGNED', status: 404 });
  await assert.rejects(() => listUnplacedReceiptLabels(receipt._id), { code: 'RECEIPT_NOT_ASSIGNED', status: 404 });

  // Allocate 2 to bin1, 2 to bin2 (leaving 1 unallocated excess for sku slot test)
  const draft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [
      { skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 2 },
      { skuId: sku._id, targetLocationId: bin2._id, allocatedQuantity: 2 },
    ],
  });
  const alloc = await confirmAllocationPlan(manager, draft._id, { version: 1, idempotencyKey: `BULK-CONF-${uid()}` });

  // listUnplacedReceiptLabels returns all 5 AVAILABLE units in FG-UNPLACED with Code128 data URLs
  const labelsRes = await listUnplacedReceiptLabels(receipt._id);
  assert.equal(labelsRes.total, 5);
  assert.ok(labelsRes.labels[0].imageUrl.startsWith('data:image/'));

  // Seed extra invalid units to exercise every invalid rejection reason in bulkPutawayPlan
  const wrongRcp = await ProductUnit.create({ barcode: `BWR-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: staging._id, receivingDocumentId: oid(), inventoryStatus: 'AVAILABLE' });
  const unavail = await ProductUnit.create({ barcode: `BUN-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: staging._id, receivingDocumentId: receipt._id, inventoryStatus: 'UNAVAILABLE' });
  const notStaging = await ProductUnit.create({ barcode: `BNS-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: bin2._id, receivingDocumentId: receipt._id, inventoryStatus: 'AVAILABLE' });
  const placedUnit = await ProductUnit.create({ barcode: `BPL-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: staging._id, receivingDocumentId: receipt._id, inventoryStatus: 'AVAILABLE' });
  await PutawayScanEvent.create({ requestId: `EV-${uid()}`, allocationId: alloc._id, lineId: alloc.lines[0].lineId, productUnitId: placedUnit._id, barcode: placedUnit.barcode, sourceLocationId: staging._id, targetLocationId: bin1._id, actorId: staff._id });

  // Freeze bin2 to verify blockedReason in bulkPutawayPlan
  await WarehouseLocation.updateOne({ _id: bin2._id }, { $set: { isFrozenForStocktake: true } });

  const plan = await bulkPutawayPlan(
    receipt._id,
    [units[0].barcode, units[1].barcode, units[2].barcode, units[3].barcode, units[4].barcode, 'MISSING-BC', wrongRcp.barcode, unavail.barcode, notStaging.barcode, placedUnit.barcode],
    bin2.locationCode, // preferredLocationCode -> bin2 gets first 2, bin1 gets next 2, units[4] rejected as no slot!
  );
  assert.equal(plan.groups.length, 2);
  const g1 = plan.groups.find((g) => g.locationCode === bin1.locationCode);
  const g2 = plan.groups.find((g) => g.locationCode === bin2.locationCode);
  assert.deepEqual(g2.barcodes, [units[0].barcode, units[1].barcode]);
  assert.equal(g2.blockedReason, 'Ô đang khóa để kiểm kê');
  assert.deepEqual(g1.barcodes, [units[2].barcode, units[3].barcode]);
  assert.equal(g1.blockedReason, null);
  assert.equal(plan.invalid.length, 6);

  // bulkPlaceUnits validation & guard errors
  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, { barcodes: [units[0].barcode], requestId: 'short', locationBarcode: bin1.barcode }), { code: 'INVALID_SCAN' });
  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, { barcodes: [units[0].barcode], requestId: `BLK-WL-${uid()}`, locationBarcode: 'UNKNOWN-LOC' }), { code: 'WRONG_LOCATION' });
  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, { barcodes: [units[0].barcode], requestId: `BLK-FRZ-${uid()}`, locationBarcode: bin2.barcode }), { code: 'BIN_UNAVAILABLE' });
  await WarehouseLocation.updateOne({ _id: bin2._id }, { $set: { isFrozenForStocktake: false } });

  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, { barcodes: ['NO-SUCH'], requestId: `BLK-NF-${uid()}`, locationBarcode: bin1.barcode }), { code: 'UNIT_NOT_FOUND' });
  // 3 units into bin1 (only 2 allocated) -> NO_SLOT_IN_BIN rolls back entire transaction
  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, {
    barcodes: [units[0].barcode, units[1].barcode, units[2].barcode],
    requestId: `BLK-OVER-${uid()}`,
    locationBarcode: bin1.barcode,
  }), { code: 'NO_SLOT_IN_BIN' });
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).currentOccupancy, 0);

  // Mid-batch unit error (units[0] valid, unavail invalid) rolls back units[0] too!
  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, {
    barcodes: [units[0].barcode, unavail.barcode],
    requestId: `BLK-RB-${uid()}`,
    locationBarcode: bin1.barcode,
  }), { code: 'UNIT_UNAVAILABLE' });
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).currentOccupancy, 0);

  // Happy path bulkPlaceUnits for 2 units into bin1
  const bulkReqId = `BULK-OK-${uid()}`;
  const bulkRes = await bulkPlaceUnits(staff, receipt._id, {
    barcodes: [units[0].barcode, units[1].barcode],
    requestId: bulkReqId,
    locationBarcode: bin1.barcode,
  });
  assert.equal(bulkRes.placed, 2);
  assert.equal(bulkRes.alreadyAccepted, false);
  assert.equal(bulkRes.locationCode, bin1.locationCode);
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).currentOccupancy, 2);

  // Idempotent replay & partial REQUEST_REUSED
  const bulkReplay = await bulkPlaceUnits(staff, receipt._id, {
    barcodes: [units[0].barcode, units[1].barcode],
    requestId: bulkReqId,
    locationBarcode: bin1.barcode,
  });
  assert.equal(bulkReplay.alreadyAccepted, true);
  assert.equal(bulkReplay.placed, 2);

  await assert.rejects(() => bulkPlaceUnits(staff, receipt._id, {
    barcodes: [units[0].barcode, units[2].barcode],
    requestId: bulkReqId,
    locationBarcode: bin1.barcode,
  }), { code: 'REQUEST_REUSED' });
});

// ============================================================================
// TC-WM-10: putawayExecution.service.js - Shortage, Incidents, rackContents & binUnits (FG & RAW)
// ============================================================================
test('TC-WM-10: putawayExecution.service - shortage report/resolve, incident report/review, rackContents & binUnits (FG & RAW)', async () => {
  const { manager, staff, sku, bin1, receipt, units } = await seedFgPutawayFixture({ unitCount: 3, binCapacity: 10 });

  // Build active layout containing both an FG rack (using bin1) and a RAW_MATERIAL rack
  const fgRackId = oid();
  const rawRackId = oid();
  const rawBin = await createLocation({
    locationCode: 'A-01-T1-O01',
    warehouseType: 'RAW_MATERIAL',
    zoneCode: 'A',
    rackCode: '01',
    floorNo: 1,
    binNo: 1,
    capacityUnit: 'METER',
    maxCapacity: 200,
    currentOccupancy: 50,
    layoutBin: true,
  });
  await WarehouseLayout.create({
    warehouseType: 'FINISHED_GOODS',
    activeVersion: 1,
    active: {
      nearFullThreshold: 0.8,
      zones: [
        { code: 'A', name: 'Khu NPL', type: 'STORAGE', warehouseType: 'RAW_MATERIAL', status: 'ACTIVE' },
        { code: 'B', name: 'Khu TP', type: 'STORAGE', warehouseType: 'FINISHED_GOODS', status: 'ACTIVE' },
      ],
      racks: [
        { id: rawRackId, code: '01', name: 'Kệ Vải 01', zoneCode: 'A', status: 'ACTIVE', floors: 1, binsPerFloor: 1 },
        { id: fgRackId, code: '01', name: 'Kệ TP 01', zoneCode: 'B', status: 'ACTIVE', floors: 1, binsPerFloor: 1 },
      ],
      bins: [
        { id: rawBin._id, rackId: rawRackId, locationCode: rawBin.locationCode, barcode: rawBin.barcode, floorNo: 1, binNo: 1, capacity: 200, capacityUnit: 'METER', status: 'ACTIVE' },
        { id: bin1._id, rackId: fgRackId, locationCode: bin1.locationCode, barcode: bin1.barcode, floorNo: 1, binNo: 1, capacity: 10, capacityUnit: 'PIECE', status: 'ACTIVE' },
      ],
    },
  });

  const allocDraft = await createAllocation(manager, {
    sourceReceiptId: receipt._id,
    lines: [{ skuId: sku._id, targetLocationId: bin1._id, allocatedQuantity: 3 }],
  });
  const alloc = await confirmAllocationPlan(manager, allocDraft._id, { version: 1, idempotencyKey: `SH-${uid()}` });
  const lineId = alloc.lines[0].lineId;

  // Place 1 unit first so remaining = 2
  await scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `SH-SCAN1-${uid()}`, locationBarcode: bin1.barcode, productBarcode: units[0].barcode,
  });

  // Shortage workflow: errors -> report -> list -> reject -> re-report -> accept
  await assert.rejects(() => reportPutawayShortage(staff, alloc._id, lineId, '  '), { code: 'REASON_REQUIRED' });
  await assert.rejects(() => reportPutawayShortage(staff, alloc._id, oid(), 'Thiếu 2 chiếc'), { code: 'TASK_NOT_FOUND' });
  await assert.rejects(() => resolvePutawayShortage(manager, alloc._id, lineId, true), { code: 'ISSUE_NOT_FOUND' });

  const reported = await reportPutawayShortage(staff, alloc._id, lineId, 'Thiếu 2 chiếc khi tìm ở khu tạm');
  assert.equal(reported.issuePending, true);
  await assert.rejects(() => reportPutawayShortage(staff, alloc._id, lineId, 'Báo lại'), { code: 'ISSUE_PENDING' });
  await assert.rejects(() => verifyPutawayLocation(alloc._id, lineId, bin1.barcode), { code: 'ISSUE_PENDING' });
  await assert.rejects(() => scanPutawayUnit(staff, alloc._id, lineId, {
    requestId: `SH-BLK-${uid()}`, locationBarcode: bin1.barcode, productBarcode: units[1].barcode,
  }), { code: 'ISSUE_PENDING' });

  const issues = await listPutawayIssues();
  assert.equal(issues.length, 1);
  assert.equal(issues[0].quantity, 2);

  // Reject shortage (accept = false): keeps reservation & clears issuePending
  const rejected = await resolvePutawayShortage(manager, alloc._id, lineId, false);
  assert.equal(rejected.issuePending, false);
  assert.equal(rejected.remainingQuantity, 2);
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 2);

  // Re-report shortage & test RESERVATION_MISMATCH then accept (accept = true)
  await reportPutawayShortage(staff, alloc._id, lineId, 'Xác nhận mất 2 chiếc');
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { plannedReservedQty: 0 } });
  await assert.rejects(() => resolvePutawayShortage(manager, alloc._id, lineId, true), { code: 'RESERVATION_MISMATCH' });
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { plannedReservedQty: 2 } });

  const accepted = await resolvePutawayShortage(manager, alloc._id, lineId, true);
  assert.equal(accepted.shortageQuantity, 2);
  assert.equal(accepted.remainingQuantity, 0);
  assert.equal((await WarehouseLocation.findById(bin1._id).lean()).plannedReservedQty, 0);
  await assert.rejects(() => reportPutawayShortage(staff, alloc._id, lineId, 'Đã xong'), { code: 'TASK_COMPLETE' });

  // Incident workflow: errors -> report (with barcode & without barcode) -> list -> review
  await assert.rejects(() => reportPutawayIncident(staff, alloc._id, lineId, { reason: '' }), { code: 'REASON_REQUIRED' });
  await assert.rejects(() => reportPutawayIncident(staff, alloc._id, oid(), { reason: 'Lỗi' }), { code: 'TASK_NOT_FOUND' });
  await assert.rejects(() => reportPutawayIncident(staff, alloc._id, lineId, { reason: 'Nhầm', barcode: 'NOT-IN-TASK' }), { code: 'BARCODE_NOT_IN_TASK' });

  const inc1 = await reportPutawayIncident(staff, alloc._id, lineId, { reason: 'Quét nhầm tem', barcode: units[0].barcode });
  const inc2 = await reportPutawayIncident(staff, alloc._id, lineId, { reason: 'Kệ bị móp' });
  const openIncidents = await listPutawayIncidents();
  assert.equal(openIncidents.length, 2);
  assert.equal(openIncidents[0].reportedBy, staff.fullName);

  await assert.rejects(() => reviewPutawayIncident(manager, 'bad', 'ok'), { code: 'INVALID_ID' });
  await assert.rejects(() => reviewPutawayIncident(manager, inc1._id, '  '), { code: 'REVIEW_NOTE_REQUIRED' });
  const reviewed = await reviewPutawayIncident(manager, inc1._id, 'Đã kiểm tra và xác nhận khớp');
  assert.equal(reviewed.status, 'REVIEWED');
  await assert.rejects(() => reviewPutawayIncident(manager, inc1._id, 'Lần 2'), { code: 'INCIDENT_NOT_FOUND', status: 404 });
  assert.ok(inc2._id);

  // rackContents & binUnits for FINISHED_GOODS
  await assert.rejects(() => rackContents('bad'), { code: 'INVALID_ID' });
  await assert.rejects(() => rackContents(oid()), { code: 'RACK_NOT_FOUND', status: 404 });
  const fgRackView = await rackContents(fgRackId);
  assert.equal(fgRackView.warehouseType, 'FINISHED_GOODS');
  assert.equal(fgRackView.actual, 1);
  assert.equal(fgRackView.skuCount, 1);

  await assert.rejects(() => binUnits('bad', 1), { code: 'INVALID_ID' });
  await assert.rejects(() => binUnits(oid(), 1), { code: 'BIN_NOT_FOUND', status: 404 });
  const fgBinUnits = await binUnits(bin1._id, 1);
  assert.equal(fgBinUnits.total, 1);
  assert.equal(fgBinUnits.units[0].barcode, units[0].barcode);
  assert.equal(fgBinUnits.units[0].placedBy, staff.fullName);

  // Seed fabric rolls (IN_STOCK + QC_PASSED) & accessory lot (actual + pending) in rawBin for RAW_MATERIAL rackContents & binUnits
  const fabric = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER', materialName: 'Vải Lụa' });
  const aux = await createRawMaterial({ materialType: 'AUXILIARY', unit: 'PIECE', materialName: 'Khóa Kéo' });
  const matTicket = await MaterialTicket.create({
    ticketCode: `PNM-${uid()}`, ticketType: 'INBOUND_FROM_SUPPLIER', status: 'COMPLETED', createdByManagerId: manager._id,
  });
  await FabricRoll.create([
    { rollBarcode: `RL1-${uid()}`, rawMaterialId: fabric._id, locationId: rawBin._id, initialLengthMeters: 40, currentLengthMeters: 40, fifoInboundTimestamp: new Date(), status: 'IN_STOCK' },
    { rollBarcode: `RL2-${uid()}`, rawMaterialId: fabric._id, locationId: rawBin._id, initialLengthMeters: 25, currentLengthMeters: 25, fifoInboundTimestamp: new Date(), status: 'QC_PASSED' },
  ]);
  await MaterialStockLot.create({
    lotBarcode: `LT1-${uid()}`, rawMaterialId: aux._id, inboundTicketId: matTicket._id, clientLineId: `cl-${uid()}`,
    initialQty: 100, currentQty: 80, quality: 'ACCEPTED', status: 'PENDING_PUTAWAY', fifoInboundTimestamp: new Date(),
    allocations: [{ locationId: rawBin._id, quantity: 100, putawayQty: 60 }],
  });

  const rawRackView = await rackContents(rawRackId);
  assert.equal(rawRackView.warehouseType, 'RAW_MATERIAL');
  assert.equal(rawRackView.materialCount, 2);
  assert.equal(rawRackView.rollCount, 1);
  assert.equal(rawRackView.lotCount, 1);
  assert.equal(rawRackView.available, 150);

  const rawBinUnits = await binUnits(rawBin._id, 1);
  assert.equal(rawBinUnits.warehouseType, 'RAW_MATERIAL');
  assert.equal(rawBinUnits.total, 4); // 2 rolls + 1 actual lot part + 1 pending lot part
  assert.ok(rawBinUnits.units.some((u) => u.kind === 'ROLL' && u.pending === false));
  assert.ok(rawBinUnits.units.some((u) => u.kind === 'ROLL' && u.pending === true));
  assert.ok(rawBinUnits.units.some((u) => u.kind === 'LOT' && u.pending === false && u.quantity === 60));
  assert.ok(rawBinUnits.units.some((u) => u.kind === 'LOT' && u.pending === true && u.quantity === 40));
});

// ============================================================================
// TC-WM-11: materialPutaway.service.js - Tasks, Locations, Verify & Scan execution
// ============================================================================
test('TC-WM-11: materialPutaway.service - listMaterialPutawayTasks, listMaterialPutawayLocations, verifyMaterialPutawayLocation & scanMaterialPutawayTask', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF');
  const receivingLoc = await createLocation({ locationCode: 'A-REC-01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 1000, layoutBin: false });
  const shelfFabric = await createLocation({ locationCode: 'A-VAI-T1-O01', barcode: 'LOC-A-VAI-01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500, plannedReservedQty: 50 });
  const shelfAux = await createLocation({ locationCode: 'A-PL-T1-O01', barcode: 'LOC-A-PL-01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'PIECE', maxCapacity: 1000, plannedReservedQty: 100 });
  const shelfWrongUnit = await createLocation({ locationCode: 'A-KG-T1-O01', barcode: 'LOC-A-KG-01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'KG', maxCapacity: 500, currentOccupancy: 10 });
  const restrictedUser = await createUser('GARMENT_TECHNICIAN', { warehouseIds: [receivingLoc._id] });

  const fabric = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER', onHandQty: 50, pendingPutawayQty: 50 });
  const aux = await createRawMaterial({ materialType: 'AUXILIARY', unit: 'PIECE', onHandQty: 150, pendingPutawayQty: 150 });

  const receipt = await MaterialTicket.create({
    ticketCode: `PNNPL-${uid()}`,
    ticketType: 'INBOUND_FROM_SUPPLIER',
    status: 'COMPLETED',
    createdByManagerId: manager._id,
    receivingLocationId: receivingLoc._id,
    usesPlannedLocationReservation: true,
  });

  const roll = await FabricRoll.create({
    rollBarcode: `ROLL-MP-${uid()}`,
    supplierRollCode: `SUP-R-${uid().slice(0, 4)}`,
    rawMaterialId: fabric._id,
    inboundTicketId: receipt._id,
    locationId: shelfFabric._id,
    initialLengthMeters: 50,
    currentLengthMeters: 50,
    fifoInboundTimestamp: new Date(),
    status: 'QC_PASSED',
  });
  const rollWrongUnit = await FabricRoll.create({
    rollBarcode: `ROLL-WU-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: receipt._id,
    locationId: shelfWrongUnit._id,
    initialLengthMeters: 20,
    currentLengthMeters: 20,
    fifoInboundTimestamp: new Date(),
    status: 'QC_PASSED',
  });
  const rollUnassigned = await FabricRoll.create({
    rollBarcode: `ROLL-UA-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: receipt._id,
    locationId: null,
    initialLengthMeters: 15,
    currentLengthMeters: 15,
    fifoInboundTimestamp: new Date(),
    status: 'QC_PASSED',
  });
  const lot = await MaterialStockLot.create({
    lotBarcode: `LOT-MP-${uid()}`,
    supplierLotCode: `SUP-L-${uid().slice(0, 4)}`,
    rawMaterialId: aux._id,
    inboundTicketId: receipt._id,
    clientLineId: `cl-mp-${uid()}`,
    initialQty: 150,
    currentQty: 150,
    quality: 'ACCEPTED',
    status: 'PENDING_PUTAWAY',
    fifoInboundTimestamp: new Date(),
    allocations: [{ locationId: shelfAux._id, quantity: 100, putawayQty: 0 }],
  });

  // listMaterialPutawayTasks: staff sees roll, rollWrongUnit, rollUnassigned, allocated lot (100) = 4 tasks
  const tasks = await listMaterialPutawayTasks(staff);
  assert.equal(tasks.length, 4);
  assert.ok(tasks.some((t) => t.objectBarcode === roll.rollBarcode && t.locationId === String(shelfFabric._id)));
  assert.ok(tasks.some((t) => t.objectBarcode === rollUnassigned.rollBarcode && t.locationId === '' && t.remainingQuantity === 15));

  // Restricted non-warehouse user without shelf access sees only unassigned roll task
  const restrictedTasks = await listMaterialPutawayTasks(restrictedUser);
  assert.equal(restrictedTasks.length, 1);

  // listMaterialPutawayLocations
  const locs = await listMaterialPutawayLocations(staff);
  assert.ok(locs.length >= 3);
  assert.equal(locs.find((l) => l.id === String(shelfFabric._id)).freeQuantity, 450);

  // verifyMaterialPutawayLocation: all guard branches & success
  await assert.rejects(() => verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: 'NOPE', plannedLocationId: shelfFabric._id, barcode: shelfFabric.barcode,
  }), { code: 'TASK_CHANGED' });
  await assert.rejects(() => verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: rollUnassigned.rollBarcode, plannedLocationId: '', barcode: shelfAux.barcode,
  }), { code: 'LOCATION_NOT_ASSIGNED' });
  await assert.rejects(() => verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: rollWrongUnit.rollBarcode, plannedLocationId: shelfWrongUnit._id, barcode: shelfWrongUnit.barcode,
  }), { code: 'LOCATION_UNIT_MISMATCH' });
  await assert.rejects(() => verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, plannedLocationId: shelfFabric._id, barcode: shelfAux.barcode,
  }), { code: 'WRONG_LOCATION' });

  await WarehouseLocation.updateOne({ _id: shelfFabric._id }, { $set: { isFrozenForStocktake: true } });
  await assert.rejects(() => verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, plannedLocationId: shelfFabric._id, barcode: shelfFabric.barcode,
  }), { code: 'LOCATION_UNAVAILABLE' });
  await WarehouseLocation.updateOne({ _id: shelfFabric._id }, { $set: { isFrozenForStocktake: false } });

  const verified = await verifyMaterialPutawayLocation(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, plannedLocationId: shelfFabric._id, barcode: shelfFabric.locationCode,
  });
  assert.equal(verified.locationCode, shelfFabric.locationCode);

  // scanMaterialPutawayTask error guards
  await assert.rejects(() => scanMaterialPutawayTask(staff, { receiptId: 'bad', locationId: shelfFabric._id }), { code: 'INVALID_TASK' });
  await assert.rejects(() => scanMaterialPutawayTask(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, scannedBarcode: 'WRONG-BC',
    locationId: shelfFabric._id, locationBarcode: shelfFabric.barcode, idempotencyKey: `MP-ERR-${uid()}`,
  }), { code: 'WRONG_MATERIAL' });
  await assert.rejects(() => scanMaterialPutawayTask(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, scannedBarcode: roll.rollBarcode,
    locationId: shelfAux._id, locationBarcode: shelfAux.barcode, idempotencyKey: `MP-NA-${uid()}`,
  }), { code: 'LOCATION_NOT_ASSIGNED' });
  await assert.rejects(() => scanMaterialPutawayTask(staff, {
    receiptId: receipt._id, objectBarcode: roll.rollBarcode, scannedBarcode: roll.rollBarcode,
    locationId: shelfFabric._id, locationBarcode: 'WRONG-SHELF-BC', idempotencyKey: `MP-WL-${uid()}`,
  }), { code: 'WRONG_LOCATION' });

  // Scan roll using supplierRollCode -> resolves to rollBarcode & confirms putaway in MongoDB transaction!
  const rollKey = `MP-ROLL-${uid()}`;
  const rollRes = await scanMaterialPutawayTask(staff, {
    receiptId: receipt._id,
    objectBarcode: roll.rollBarcode,
    scannedBarcode: roll.supplierRollCode,
    locationId: shelfFabric._id,
    locationBarcode: shelfFabric.barcode,
    idempotencyKey: rollKey,
  });
  assert.equal(rollRes.alreadyProcessed, false);
  assert.equal(rollRes.quantity, 50);
  assert.equal((await FabricRoll.findById(roll._id).lean()).status, 'IN_STOCK');

  // Replay same rollKey succeeds via replay check even though task is no longer pending!
  const rollReplay = await scanMaterialPutawayTask(staff, {
    receiptId: receipt._id,
    objectBarcode: roll.rollBarcode,
    scannedBarcode: roll.rollBarcode,
    locationId: shelfFabric._id,
    locationBarcode: shelfFabric.barcode,
    idempotencyKey: rollKey,
  });
  assert.equal(rollReplay.alreadyProcessed, true);

  // Scan lot using supplierLotCode -> puts away 100 pieces onto shelfAux
  const lotRes = await scanMaterialPutawayTask(staff, {
    receiptId: receipt._id,
    objectBarcode: lot.lotBarcode,
    scannedBarcode: lot.supplierLotCode,
    locationId: shelfAux._id,
    locationBarcode: shelfAux.locationCode,
    quantity: 100,
    idempotencyKey: `MP-LOT-${uid()}`,
  });
  assert.equal(lotRes.alreadyProcessed, false);
  assert.equal(lotRes.quantity, 100);
});

// ============================================================================
// TC-WM-12: productConfiguration.service.js - Direct APIs (create, get, update, addVariants, price, discontinued)
// ============================================================================
test('TC-WM-12: productConfiguration.service - assertProductCodeFree, createConfiguredProduct, get, update, addVariants, updateSkuPrice & listDiscontinuedStock', async () => {
  // assertProductCodeFree checks both productCode and legacy sampleCode
  const { product: legacyProd } = await createProductAndSku({ productCode: 'LEG01', sampleCode: 'OLD01' });
  await assert.rejects(() => assertProductCodeFree('LEG01'), { code: 'DUPLICATE_PRODUCT_CODE', status: 409 });
  await assert.rejects(() => assertProductCodeFree('OLD01'), { code: 'DUPLICATE_PRODUCT_CODE', status: 409 });
  await assertProductCodeFree('LEG01', null, legacyProd._id); // exceptId allowed
  await assertProductCodeFree('NEWCODE99');

  // createConfiguredProduct: invalid requestId -> 400, valid -> created: true, replay -> created: false
  await assert.rejects(() => createConfiguredProduct({ requestId: 'short' }), { code: 'INVALID_REQUEST_ID', status: 400 });
  const reqId = `CREATE_REQ_${uid()}_123456`;
  const created = await createConfiguredProduct({
    requestId: reqId,
    productCode: 'AO101',
    productName: 'Áo Polo Cổ Đức',
    category: 'Áo Polo',
    description: 'Vải cá sấu',
    basePrice: 280000,
    variants: [
      { color: 'Trắng', size: 'M', retailPrice: 280000 },
      { color: 'Đen', size: 'L', retailPrice: 290000 },
    ],
  });
  assert.equal(created.created, true);
  assert.equal(created.product.isActive, true);
  assert.ok(created.product.codeLockedAt);
  assert.equal(created.skus.length, 2);

  const replayed = await createConfiguredProduct({
    requestId: reqId,
    productCode: 'AO101',
    productName: 'Áo Polo Cổ Đức',
    category: 'Áo Polo',
    basePrice: 280000,
    variants: [{ color: 'Trắng', size: 'M' }],
  });
  assert.equal(replayed.created, false);
  assert.equal(String(replayed.product._id), String(created.product._id));

  // Duplicate product code rejected on a different requestId
  await assert.rejects(() => createConfiguredProduct({
    requestId: `CREATE_DUP_${uid()}_123456`,
    productCode: 'AO101',
    productName: 'Trùng mã',
    category: 'Áo',
    basePrice: 100000,
    variants: [{ color: 'Đỏ', size: 'S' }],
  }), { code: 'DUPLICATE_PRODUCT_CODE', status: 409 });

  // getProductConfiguration
  await assert.rejects(() => getProductConfiguration('bad-id'), { code: 'INVALID_PRODUCT_ID' });
  await assert.rejects(() => getProductConfiguration(oid()), { code: 'PRODUCT_NOT_FOUND', status: 404 });
  const cfg = await getProductConfiguration(created.product._id);
  assert.equal(cfg.skus.length, 2);

  // updateProductDetails: NOT_FOUND, PRODUCT_CODE_LOCKED, success with description
  await assert.rejects(() => updateProductDetails(oid(), {
    productName: 'X', category: 'Áo', basePrice: 100000,
  }), { code: 'PRODUCT_NOT_FOUND' });
  await assert.rejects(() => updateProductDetails(created.product._id, {
    productCode: 'AO999', productName: 'Đổi mã', category: 'Áo', basePrice: 100000,
  }), { code: 'PRODUCT_CODE_LOCKED', status: 409 });

  const upd = await updateProductDetails(created.product._id, {
    productName: 'Áo Polo Cao Cấp',
    category: 'Áo Polo',
    description: 'Cập nhật mô tả mới',
    basePrice: 300000,
  });
  assert.equal(upd.product.productName, 'Áo Polo Cao Cấp');
  assert.equal(upd.product.version, 1);

  // addVariants: NOT_FOUND, DUPLICATE_VARIANT, reactivate discontinued variant, new variant, DUPLICATE_SKU_CODE
  await assert.rejects(() => addVariants(oid(), { variants: [{ color: 'Xanh', size: 'M' }] }), { code: 'PRODUCT_NOT_FOUND' });
  await assert.rejects(() => addVariants(created.product._id, { variants: [{ color: 'Trắng', size: 'M' }] }), { code: 'DUPLICATE_VARIANT', status: 409 });

  // Discontinue one SKU, then reactivate it via addVariants alongside a brand new variant
  const blackSku = created.skus.find((s) => s.color === 'Đen');
  await Sku.updateOne({ _id: blackSku._id }, { $set: { isActive: false, discontinuedAt: new Date() } });
  const added = await addVariants(created.product._id, {
    variants: [
      { color: 'Đen', size: 'L', retailPrice: 310000 },
      { color: 'Xanh Navy', size: 'XL', retailPrice: 320000 },
    ],
  });
  assert.equal(added.skus.length, 2);
  assert.equal((await Sku.findById(blackSku._id).lean()).discontinuedAt, null);

  // addProductVariants on a legacy draft product keeps created SKU inactive & catches DUPLICATE_SKU_CODE
  const { product: draftProd } = await createProductAndSku({ productCode: 'DRF01', isActive: false, codeLockedAt: null, color: 'Kem', size: 'S' });
  const clashSku = await Sku.create({
    productId: legacyProd._id,
    skuCode: 'DRF01-XAN-M',
    skuBarcode: 'BC-CLASH-01',
    styleName: 'DRF01',
    color: 'Xanh',
    size: 'M',
    retailPrice: 100000,
  });
  const s = await mongoose.startSession();
  try {
    await s.withTransaction(async () => {
      await assert.rejects(() => addProductVariants(draftProd, [{ color: 'Đỏ', size: 'L', retailPrice: 100000, key: 'do:L', barcode: clashSku.skuBarcode }], s), { code: 'DUPLICATE_SKU_CODE' });
      const draftSkus = await addProductVariants(draftProd, [{ color: 'Đỏ', size: 'L', retailPrice: 150000, key: 'do:L', threshold: 5 }], s);
      assert.equal(draftSkus[0].isActive, false);
      assert.equal(draftSkus[0].safetyStockThreshold, 5);
    });
  } finally {
    await s.endSession();
  }

  // updateSkuPrice
  await assert.rejects(() => updateSkuPrice(created.product._id, oid(), 250000), { code: 'SKU_NOT_FOUND', status: 404 });
  const priced = await updateSkuPrice(created.product._id, blackSku._id, 333000);
  assert.equal(priced.sku.retailPrice, 333000);

  // listDiscontinuedStock: includes onHand > 0 or defectQty > 0; excludes zero-stock discontinued SKU
  const loc = await createLocation();
  const { sku: discWithStock } = await createProductAndSku({ productCode: 'DS01', skuIsActive: false, discontinuedAt: new Date(), onHandQty: 4, reservedQty: 1 });
  const { sku: discWithDefect } = await createProductAndSku({ productCode: 'DS02', skuIsActive: false, discontinuedAt: new Date(), onHandQty: 0, reservedQty: 0 });
  await createProductAndSku({ productCode: 'DS03', skuIsActive: false, discontinuedAt: new Date(), onHandQty: 0, reservedQty: 0 });
  await ProductUnit.create({ barcode: `DEF-${uid()}`, barcodeFormat: 'CODE_128', skuId: discWithDefect._id, warehouseId: loc._id, inventoryStatus: 'DEFECTIVE' });

  const discList = await listDiscontinuedStock();
  assert.equal(discList.items.length, 2);
  const foundStock = discList.items.find((i) => i.skuId === String(discWithStock._id));
  const foundDefect = discList.items.find((i) => i.skuId === String(discWithDefect._id));
  assert.equal(foundStock.onHandQty, 4);
  assert.equal(foundDefect.defectQty, 1);
});

// ============================================================================
// TC-WM-13: productConfiguration.service.js - inspectProductWorkbook & importProductWorkbook
// ============================================================================
test('TC-WM-13: productConfiguration.service - inspectProductWorkbook & importProductWorkbook (valid, media upload, conflict & invalid rows)', async () => {
  setCloudinaryEnv();
  cloudinary.config = () => ({});
  cloudinary.uploader.upload = async (url, opts) => ({ secure_url: `https://cdn.test/${opts.public_id}.jpg`, public_id: opts.public_id, resource_type: 'image' });
  cloudinary.uploader.upload_large = async (url, opts) => ({ secure_url: `https://cdn.test/${opts.public_id}.mp4`, public_id: opts.public_id, resource_type: 'video' });
  cloudinary.uploader.destroy = async () => ({ result: 'ok' });

  // 1. Valid Excel workbook with 1 product, 2 colors, 2 sizes, image & video URLs
  const validBuf = await buildExcelBuffer([
    {
      stt: 1, productCode: 'EX100', productName: 'Váy Hoa Nhí', category: 'Váy',
      price: 450000, size: 'S', color: 'Kem', threshold: 5, description: 'Chất voan',
      imageUrl: 'https://example.com/ex100-1.jpg', videoUrl: 'https://example.com/ex100.mp4',
    },
    {
      stt: 1, productCode: 'EX100', productName: 'Váy Hoa Nhí', category: 'Váy',
      price: 450000, size: 'M', color: 'Đen', threshold: 8,
      imageUrl: 'https://example.com/ex100-2.jpg',
    },
  ]);

  const inspected = await inspectProductWorkbook(validBuf);
  assert.equal(inspected.summary.productCount, 1);
  assert.equal(inspected.summary.variantCount, 2);
  assert.deepEqual(inspected.summary.errors, []);

  const imported = await importProductWorkbook(validBuf);
  assert.equal(imported.productCount, 1);
  const savedProd = await Product.findOne({ productCode: 'EX100' }).lean();
  assert.ok(savedProd);
  assert.ok(savedProd.thumbnailUrl.includes('cdn.test'));
  assert.equal(savedProd.additionalImageUrls.length, 1);
  assert.ok(savedProd.videoUrl.includes('cdn.test'));
  assert.equal(await Sku.countDocuments({ productId: savedProd._id }), 2);

  // 2. Re-importing same workbook detects DB conflict -> throws INVALID_EXCEL_DATA
  const conflictInspect = await inspectProductWorkbook(validBuf);
  assert.ok(conflictInspect.summary.errors.length > 0);
  await assert.rejects(() => importProductWorkbook(validBuf), { code: 'INVALID_EXCEL_DATA', status: 400 });

  // 3. Invalid rows (bad size, negative price) rejected cleanly without DB writes
  const badBuf = await buildExcelBuffer([
    { stt: 'abc', productCode: 'BAD!', productName: '', category: '', price: -10, size: 'HUGE', color: '' },
  ]);
  await assert.rejects(() => importProductWorkbook(badBuf), { code: 'INVALID_EXCEL_DATA', status: 400 });
});

// ============================================================================
// TC-WM-14: productConfiguration.service.js - syncCatalogOperation (all 7 types + media rollback + idempotency)
// ============================================================================
test('TC-WM-14: productConfiguration.service - syncCatalogOperation (CREATE, IMPORT_PRODUCT, UPDATE_PRODUCT, ADD_VARIANTS, SET_COLOR_ACTIVE, UPDATE_SKU, UPDATE_SKU_PRICE)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  setCloudinaryEnv();
  cloudinary.config = () => ({});
  const destroyed = [];
  cloudinary.uploader.upload = async (url, opts) => {
    if (url.includes('404')) throw Object.assign(new Error('Not found'), { http_code: 404 });
    if (url.includes('500')) throw new Error('Cloudinary down');
    return { secure_url: `https://cdn.test/${opts.public_id}.jpg`, public_id: opts.public_id, resource_type: 'image' };
  };
  cloudinary.uploader.upload_large = async (url, opts) => ({
    secure_url: `https://cdn.test/${opts.public_id}.mp4`, public_id: opts.public_id, resource_type: 'video',
  });
  cloudinary.uploader.destroy = async (publicId) => { destroyed.push(publicId); return { result: 'ok' }; };

  // 1. CREATE + replay + OPERATION_PAYLOAD_CONFLICT
  const opCreate = `OP_CREATE_${uid()}_123456`;
  const createBody = {
    operationId: opCreate,
    operationType: 'CREATE',
    payload: {
      productCode: 'SY100',
      productName: 'Áo Len Cổ Lọ',
      category: 'Áo Len',
      description: 'Len mềm',
      basePrice: 350000,
      variants: [
        { color: 'Kem', size: 'S', retailPrice: 350000 },
        { color: 'Đen', size: 'M', retailPrice: 360000 },
      ],
    },
  };
  const rCreate = await syncCatalogOperation(createBody, manager);
  assert.equal(rCreate.status, 201);
  assert.equal(rCreate.result.skus.length, 2);

  const rReplay = await syncCatalogOperation(createBody, manager);
  assert.equal(rReplay.status, 200);
  assert.equal(rReplay.result.product._id, rCreate.result.product._id);

  await assert.rejects(() => syncCatalogOperation({
    ...createBody,
    payload: { ...createBody.payload, productName: 'Tên khác' },
  }, manager), { code: 'OPERATION_PAYLOAD_CONFLICT', status: 409 });

  const prodId = rCreate.result.product._id;
  const kemSkuId = rCreate.result.skus.find((s) => s.color === 'Kem')._id;

  // 2. IMPORT_PRODUCT: media copy success (imageUrl, videoUrl, imageUrls), 404 MEDIA_URL_UNAVAILABLE, and rollback cleanup on DB error
  const rImport = await syncCatalogOperation({
    operationId: `OP_IMP_${uid()}_1234567`,
    operationType: 'IMPORT_PRODUCT',
    payload: {
      productCode: 'SY200',
      productName: 'Quần Jean',
      category: 'Quần',
      description: 'Denim',
      basePrice: 420000,
      imageUrl: 'https://example.com/main.jpg',
      videoUrl: 'https://example.com/vid.mp4',
      imageUrls: ['https://example.com/main.jpg', 'https://example.com/extra1.jpg'],
      variants: [{ color: 'Xanh', size: 'M', price: 420000, threshold: 5 }],
      rows: [2],
    },
  }, manager);
  assert.equal(rImport.status, 201);
  assert.equal(rImport.result.product.additionalImageUrls.length, 1);

  // 404 on main image -> MEDIA_URL_UNAVAILABLE (422)
  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_IMP404_${uid()}_12345`,
    operationType: 'IMPORT_PRODUCT',
    payload: {
      productCode: 'SY201', productName: 'Lỗi Ảnh', category: 'Quần', basePrice: 100000,
      imageUrl: 'https://example.com/404.jpg',
      variants: [{ color: 'Đen', size: 'S', price: 100000 }],
    },
  }, manager), { code: 'MEDIA_URL_UNAVAILABLE', status: 422 });

  // 404 on extra image -> cleans up already uploaded main image!
  destroyed.length = 0;
  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_IMPEX404_${uid()}_123`,
    operationType: 'IMPORT_PRODUCT',
    payload: {
      productCode: 'SY202', productName: 'Lỗi Ảnh Phụ', category: 'Quần', basePrice: 100000,
      imageUrl: 'https://example.com/ok.jpg',
      imageUrls: ['https://example.com/404-extra.jpg'],
      variants: [{ color: 'Đen', size: 'S', price: 100000 }],
    },
  }, manager), { code: 'MEDIA_URL_UNAVAILABLE', status: 422 });
  assert.equal(destroyed.length, 1);

  // 3. UPDATE_PRODUCT: normal update with description, PRODUCT_CODE_LOCKED, VERSION_CONFLICT, PRODUCT_NOT_FOUND, legacy draft activation
  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_UPNF_${uid()}_123456`, operationType: 'UPDATE_PRODUCT',
    serverEntityId: String(oid()), baseVersion: 0, payload: { productName: 'X' },
  }, manager), { code: 'PRODUCT_NOT_FOUND', status: 404 });

  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_UPVC_${uid()}_123456`, operationType: 'UPDATE_PRODUCT',
    serverEntityId: prodId, baseVersion: 99, payload: { productName: 'X' },
  }, manager), { code: 'VERSION_CONFLICT', status: 409 });

  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_UPLK_${uid()}_123456`, operationType: 'UPDATE_PRODUCT',
    serverEntityId: prodId, baseVersion: 0, payload: { productCode: 'OTHER99' },
  }, manager), { code: 'PRODUCT_CODE_LOCKED', status: 409 });

  const rUpd = await syncCatalogOperation({
    operationId: `OP_UPOK_${uid()}_123456`, operationType: 'UPDATE_PRODUCT',
    serverEntityId: prodId, baseVersion: 0,
    payload: { productName: 'Áo Len Cổ Lọ V2', description: 'Mô tả mới realtime' },
  }, manager);
  assert.equal(rUpd.status, 200);
  assert.equal(rUpd.result.product.version, 1);

  // Legacy draft activation via status: 'ACTIVE' activates non-discontinued SKUs
  const { product: legDraft, sku: legSku } = await createProductAndSku({ productCode: 'LGD01', isActive: false, codeLockedAt: null, skuIsActive: false });
  const rAct = await syncCatalogOperation({
    operationId: `OP_ACT_${uid()}_1234567`, operationType: 'UPDATE_PRODUCT',
    serverEntityId: String(legDraft._id), baseVersion: 0, payload: { status: 'ACTIVE' },
  }, manager);
  assert.equal(rAct.result.product.isActive, true);
  assert.equal((await Sku.findById(legSku._id).lean()).isActive, true);

  // 4. SET_COLOR_ACTIVE: stop both colors -> product stops; reopen one -> product active again; COLOR_NOT_FOUND
  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_CNF_${uid()}_1234567`, operationType: 'SET_COLOR_ACTIVE',
    serverEntityId: prodId, baseVersion: 1, payload: { color: 'Tím Mộng Mơ', isActive: false },
  }, manager), { code: 'COLOR_NOT_FOUND', status: 404 });

  const rStop1 = await syncCatalogOperation({
    operationId: `OP_SC1_${uid()}_1234567`, operationType: 'SET_COLOR_ACTIVE',
    serverEntityId: prodId, baseVersion: 1, payload: { color: 'Kem', isActive: false },
  }, manager);
  assert.equal(rStop1.result.product.isActive, true); // Đen still selling

  const rStop2 = await syncCatalogOperation({
    operationId: `OP_SC2_${uid()}_1234567`, operationType: 'SET_COLOR_ACTIVE',
    serverEntityId: prodId, baseVersion: 2, payload: { color: 'Đen', isActive: false },
  }, manager);
  assert.equal(rStop2.result.product.isActive, false); // all colors stopped

  // 5. ADD_VARIANTS re-activates stopped product
  const rAddV = await syncCatalogOperation({
    operationId: `OP_ADV_${uid()}_1234567`, operationType: 'ADD_VARIANTS',
    serverEntityId: prodId, baseVersion: 3, payload: { variants: [{ color: 'Xanh', size: 'L', retailPrice: 370000 }] },
  }, manager);
  assert.equal(rAddV.result.product.isActive, true);

  // Reopen Kem color via SET_COLOR_ACTIVE
  const rReopen = await syncCatalogOperation({
    operationId: `OP_RO_${uid()}_12345678`, operationType: 'SET_COLOR_ACTIVE',
    serverEntityId: prodId, baseVersion: 4, payload: { color: 'Kem', isActive: true },
  }, manager);
  assert.equal(rReopen.result.skus[0].isActive, true);

  // 6. UPDATE_SKU: immutable color/size rejected, invalid price rejected, valid price succeeds
  const kemLatest = await Sku.findById(kemSkuId).lean();
  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_USIM_${uid()}_123456`, operationType: 'UPDATE_SKU',
    serverEntityId: prodId, baseVersion: kemLatest.version, payload: { skuId: kemSkuId, color: 'Đỏ' },
  }, manager), { code: 'SKU_ATTRIBUTE_IMMUTABLE', status: 400 });

  await assert.rejects(() => syncCatalogOperation({
    operationId: `OP_USPR_${uid()}_123456`, operationType: 'UPDATE_SKU',
    serverEntityId: prodId, baseVersion: kemLatest.version, payload: { skuId: kemSkuId, retailPrice: -5 },
  }, manager), { code: 'INVALID_SKU_PRICE' });

  const rUpdSku = await syncCatalogOperation({
    operationId: `OP_USOK_${uid()}_123456`, operationType: 'UPDATE_SKU',
    serverEntityId: prodId, baseVersion: kemLatest.version, payload: { skuId: kemSkuId, retailPrice: 399000 },
  }, manager);
  assert.equal(rUpdSku.result.sku.retailPrice, 399000);

  // 7. UPDATE_SKU_PRICE (legacy operation type)
  const rUpdPrice = await syncCatalogOperation({
    operationId: `OP_UPP_${uid()}_1234567`, operationType: 'UPDATE_SKU_PRICE',
    serverEntityId: prodId, baseVersion: rUpdSku.result.sku.version, payload: { skuId: kemSkuId, retailPrice: 410000 },
  }, manager);
  assert.equal(rUpdPrice.result.sku.retailPrice, 410000);
});

// ============================================================================
// TC-WM-15: product.service.js - Receiving locations, product stock, issueSkuStock & toggleProductStatus
// ============================================================================
test('TC-WM-15: product.service - listReceivingLocations, createReceivingLocation, listProductsWithStock, issueSkuStock & toggleProductStatus', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');

  // Receiving locations CRUD + duplicate guard
  const createdLoc = await createReceivingLocation({ locationCode: 'NHAN-TP-01', maxCapacity: 500 });
  assert.equal(createdLoc.location.locationCode, 'NHAN-TP-01');
  await assert.rejects(() => createReceivingLocation({ locationCode: 'NHAN-TP-01', maxCapacity: 100 }), { code: 'DUPLICATE_LOCATION', status: 409 });
  const locList = await listReceivingLocations();
  assert.equal(locList.locations.length, 1);

  // listProductsWithStock computes onHandQty, reservedQty, availableQty & pickableQty
  const { product, sku } = await createProductAndSku({ onHandQty: 15, reservedQty: 3, unitCogs: 90000 });
  const shelf = await createLocation({ locationCode: 'B-01-T1-O01', layoutBin: true });
  await FinishedGoodsBatch.create({
    batchCode: `FGB-${uid()}`, skuId: sku._id, skuBarcode: sku.skuBarcode,
    locationId: shelf._id, initialQty: 10, currentOnHandQty: 10, reservedPickQty: 2, fifoInboundTimestamp: new Date(),
  });
  const stockList = await listProductsWithStock();
  assert.equal(stockList.products.length, 1);
  assert.equal(stockList.products[0].skus[0].availableQty, 12);
  assert.equal(stockList.products[0].skus[0].pickableQty, 8);

  // issueSkuStock: guard errors (NOT_FOUND, INACTIVE, STOCKTAKE_LOCKED, SKU_NOT_FOUND, SKU_INACTIVE, BARCODE_OUTBOUND_REQUIRED, INSUFFICIENT_STOCK)
  await assert.rejects(() => issueSkuStock(oid(), { direction: 'OUT', skuId: sku._id, quantity: 1 }, manager), { code: 'PRODUCT_NOT_FOUND', status: 404 });
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 1 }, manager), { code: 'BARCODE_OUTBOUND_REQUIRED', status: 409 });

  // Remove tracked batch so non-batch manual stock movement can proceed
  await FinishedGoodsBatch.deleteMany({ skuId: sku._id });
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: oid(), quantity: 1 }, manager), { code: 'SKU_NOT_FOUND', status: 404 });
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 13 }, manager), { code: 'INSUFFICIENT_STOCK', status: 409 });

  const st = await StocktakeSession.create({ sessionCode: `KK-P-${uid()}`, warehouseType: 'FINISHED_GOODS', status: 'WAITING', createdByManagerId: manager._id });
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 1 }, manager), { code: 'STOCKTAKE_LOCKED' });
  await StocktakeSession.deleteOne({ _id: st._id });

  // Happy path OUT & IN
  const outRes = await issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 5, note: 'Xuất mẫu' }, manager);
  assert.equal(outRes.onHandQty, 10);
  assert.equal(outRes.outboundValueSnapshot, 450000);
  const inRes = await issueSkuStock(product._id, { direction: 'IN', skuId: sku._id, quantity: 2, note: 'Nhập bổ sung' }, manager);
  assert.equal(inRes.onHandQty, 12);
  assert.equal(await InventoryTransaction.countDocuments({ skuId: sku._id }), 2);

  // toggleProductStatus guards + inactive + active + flip
  await assert.rejects(() => toggleProductStatus('bad-id'), { code: 'INVALID_PRODUCT_ID', status: 400 });
  await assert.rejects(() => toggleProductStatus(product._id, { isActive: 'yes' }), { code: 'INVALID_STATUS', status: 400 });
  await assert.rejects(() => toggleProductStatus(oid(), { isActive: false }), { code: 'PRODUCT_NOT_FOUND', status: 404 });

  const tOff = await toggleProductStatus(product._id, { isActive: false });
  assert.equal(tOff.product.isActive, false);
  assert.equal(tOff.updatedSkuCount, 1);
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 1 }, manager), { code: 'PRODUCT_INACTIVE', status: 409 });

  // Flip toggle without explicit isActive flips false -> true
  await Product.updateOne({ _id: product._id }, { $set: { codeLockedAt: null } });
  const tOn = await toggleProductStatus(product._id);
  assert.equal(tOn.product.isActive, true);
  assert.ok(tOn.product.codeLockedAt);

  // Deactivate SKU alone to verify SKU_INACTIVE guard in issueSkuStock
  await Sku.updateOne({ _id: sku._id }, { $set: { isActive: false } });
  await assert.rejects(() => issueSkuStock(product._id, { direction: 'OUT', skuId: sku._id, quantity: 1 }, manager), { code: 'SKU_INACTIVE', status: 409 });
});

// ============================================================================
// TC-WM-16: product.service.js - saveProductMedia (image, video chunked, additional-image, replay & errors)
// ============================================================================
test('TC-WM-16: product.service - saveProductMedia (image, video, additional-image, idempotency, hash mismatch, size limit & 503)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const { product } = await createProductAndSku({ productCode: 'MD100' });

  // PRODUCT_NOT_FOUND
  await assert.rejects(() => saveProductMedia({
    productId: oid(), kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('abc')]), manager), { code: 'PRODUCT_NOT_FOUND', status: 404 });

  // Missing Cloudinary env -> 503 CLOUDINARY_NOT_CONFIGURED
  delete process.env.CLOUDINARY_CLOUD_NAME;
  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('abc')]), manager), { code: 'CLOUDINARY_NOT_CONFIGURED', status: 503 });

  // Configure mocked Cloudinary stream uploaders
  setCloudinaryEnv();
  cloudinary.config = () => ({});
  let failMissingUrl = false;
  cloudinary.uploader.upload_stream = (options, cb) => {
    const pt = new PassThrough();
    pt.resume();
    pt.on('finish', () => {
      if (failMissingUrl) cb(null, {});
      else cb(null, { secure_url: `https://cdn.test/${options.public_id}.jpg`, public_id: options.public_id });
    });
    return pt;
  };
  cloudinary.uploader.upload_chunked_stream = (options, cb) => {
    const pt = new PassThrough();
    pt.resume();
    pt.on('finish', () => {
      cb(null, { done: false }); // intermediate chunk callback ignored
      cb(null, { done: true, secure_url: `https://cdn.test/${options.public_id}.mp4`, public_id: options.public_id });
    });
    return pt;
  };

  // 1. Main image upload with mediaOperationId & matching SHA-256
  const imgBuf = Buffer.from('fake-jpeg-bytes-123456');
  const imgHash = createHash('sha256').update(imgBuf).digest('hex');
  const opId = `MEDIA_OP_${uid()}_123456`;
  const rImg = await saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: opId, expectedHash: imgHash,
  }, Readable.from([imgBuf]), manager);
  assert.equal(rImg.alreadySaved, false);
  assert.ok(rImg.product.thumbnailUrl.includes('cdn.test'));

  // Idempotent replay with same opId & hash -> alreadySaved: true
  const rImgReplay = await saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: opId, expectedHash: imgHash,
  }, Readable.from([imgBuf]), manager);
  assert.equal(rImgReplay.alreadySaved, true);

  // Conflict with same opId but different hash -> MEDIA_OPERATION_CONFLICT
  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: opId, expectedHash: '0'.repeat(64),
  }, Readable.from([imgBuf]), manager), { code: 'MEDIA_OPERATION_CONFLICT', status: 409 });

  // 2. Video chunked upload & additional-image upload
  const rVid = await saveProductMedia({
    productId: product._id, kind: 'video', config: PRODUCT_MEDIA.video, mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('fake-mp4-stream')]), manager);
  assert.ok(rVid.product.videoUrl.includes('.mp4'));

  const rExtra = await saveProductMedia({
    productId: product._id, kind: 'additional-image', config: PRODUCT_MEDIA['additional-image'], mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('fake-extra-img')]), manager);
  assert.equal(rExtra.product.additionalImageUrls.length, 1);

  // 3. Error branches: FILE_TOO_LARGE (413), EMPTY_FILE, MEDIA_HASH_MISMATCH (409), missing secure_url
  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: { ...PRODUCT_MEDIA.image, limit: 5 }, mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('0123456789')]), manager), { code: 'FILE_TOO_LARGE', status: 413 });

  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: '', expectedHash: '',
  }, Readable.from([]), manager), { code: 'EMPTY_FILE', status: 400 });

  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: `MEDIA_MM_${uid()}_123456`, expectedHash: 'f'.repeat(64),
  }, Readable.from([Buffer.from('actual-bytes')]), manager), { code: 'MEDIA_HASH_MISMATCH', status: 409 });

  failMissingUrl = true;
  await assert.rejects(() => saveProductMedia({
    productId: product._id, kind: 'image', config: PRODUCT_MEDIA.image, mediaOperationId: '', expectedHash: '',
  }, Readable.from([Buffer.from('ok-bytes')]), manager), /Cloudinary không trả về URL/);
});

// ============================================================================
// TC-WM-17: bulkStock.service.js - Inbound (IN) receiving, listBinOptions, listTechnicalRequests & confirmation status
// ============================================================================
test('TC-WM-17: bulkStock.service - listBinOptions, listTechnicalRequests, createBulkDocument(IN) & getConfirmationStatus', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'KTV Kiểm Thành Phẩm' });
  const { product, sku } = await createProductAndSku({ onHandQty: 0, unitCogs: 110000 });
  const bin1 = await createLocation({ locationCode: 'B-01-T1-O01', rackCode: '01', floorNo: 1, binNo: 1, maxCapacity: 20, currentOccupancy: 5, plannedReservedQty: 2, layoutBin: true });
  await createLocation({ locationCode: 'B-01-T1-O02', rackCode: '01', floorNo: 1, binNo: 2, maxCapacity: 10, currentOccupancy: 0, isFrozenForStocktake: true, layoutBin: true });

  // listBinOptions calculates rack totals & excludes frozen bin
  const binOpts = await listBinOptions();
  assert.equal(binOpts.diagnostics.totalBins, 2);
  assert.equal(binOpts.bins.length, 1);
  assert.equal(binOpts.bins[0].available, 13);
  assert.equal(binOpts.racks[0].rackLabel, 'B-01');

  // Seed technical ticket READY_TO_CONFIRM
  const ticket1 = await FinishedGoodsTicket.create({
    ticketCode: `KT-${uid()}`,
    ticketType: 'INBOUND_FROM_SEWING',
    status: 'READY_TO_CONFIRM',
    garmentInspection: { inspectedByTechId: tech._id, inspectedAt: new Date(), totalBatchQty: 5, passedQty: 5, failedDefectQty: 0, qcNote: 'Đạt chuẩn' },
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: bin1._id, expectedQty: 5 }],
  });

  const techReqs = await listTechnicalRequests();
  assert.equal(techReqs.requests.length, 1);
  assert.equal(techReqs.requests[0].technician, tech.fullName);
  assert.equal(techReqs.requests[0].lines[0].expectedQty, 5);

  // Clear bin1 plannedReservedQty/currentOccupancy so allocation checkReservation matches 0 actual & 0 planned
  await WarehouseLocation.updateOne({ _id: bin1._id }, { $set: { currentOccupancy: 0, plannedReservedQty: 0 } });

  // Validation & guard error paths for createBulkDocument IN
  await assert.rejects(() => createBulkDocument({
    direction: 'IN', documentCode: `NK-${ticket1.ticketCode}`, confirmationKey: 'KEY-12345678',
    sourceTicketId: 'bad', items: [{ productId: product._id, skuId: sku._id, expectedQty: 5, receivedQty: 5, quantity: 3 }], allocations: [],
  }, manager), { code: 'TECHNICAL_REQUEST_REQUIRED' });

  await assert.rejects(() => createBulkDocument({
    direction: 'IN', documentCode: 'NK-WRONG-CODE', confirmationKey: 'KEY-12345678',
    sourceTicketId: ticket1._id, items: [{ productId: product._id, skuId: sku._id, expectedQty: 5, receivedQty: 5, quantity: 5 }], allocations: [],
  }, manager), { code: 'RECEIPT_CODE_MISMATCH' });

  await assert.rejects(() => createBulkDocument({
    direction: 'IN', documentCode: `NK-${ticket1.ticketCode}`, confirmationKey: 'KEY-12345678',
    sourceTicketId: ticket1._id, items: [{ productId: product._id, skuId: sku._id, expectedQty: 5, receivedQty: 5, quantity: 5 }],
    allocations: [], // missing allocation for 5 accepted -> ALLOCATION_INCOMPLETE
  }, manager), { code: 'ALLOCATION_INCOMPLETE' });

  // Happy path IN: 5 expected, 5 received, 4 accepted (allocated to bin1), 1 repairQty -> WAITING_RETURN
  const confKey1 = `IN-CONF-${uid()}`;
  const inBody = {
    direction: 'IN',
    documentCode: `NK-${ticket1.ticketCode}`,
    sourceTicketId: String(ticket1._id),
    confirmationKey: confKey1,
    note: 'Nhập đợt 1',
    items: [{ productId: String(product._id), skuId: String(sku._id), expectedQty: 5, receivedQty: 5, quantity: 4 }],
    allocations: [{ skuId: String(sku._id), targetLocationId: String(bin1._id), allocatedQuantity: 4 }],
  };
  const createdIn = await createBulkDocument(inBody, manager);
  assert.equal(createdIn.created, true);
  assert.equal(createdIn.document.totalQuantity, 4);
  assert.equal(createdIn.document.items[0].barcodes.length, 4);
  assert.equal(createdIn.document.items[0].repairQty, 1);
  assert.equal(createdIn.document.items[0].repairStatus, 'WAITING_RETURN');
  assert.equal((await FinishedGoodsTicket.findById(ticket1._id).lean()).status, 'COMPLETED');
  assert.equal((await Sku.findById(sku._id).lean()).onHandQty, 4);

  // Replay with same key & body returns created: false
  const replayedIn = await createBulkDocument(inBody, manager);
  assert.equal(replayedIn.created, false);
  assert.equal(replayedIn.document.id, createdIn.document.id);

  // Reusing confirmationKey with different note -> CONFIRMATION_REUSED
  await assert.rejects(() => createBulkDocument({ ...inBody, note: 'Ghi chú khác' }, manager), { code: 'CONFIRMATION_REUSED', status: 409 });

  // getConfirmationStatus: CONFIRMATION_KEY, CONFIRMATION_REUSED, SOURCE_TICKET, CONFIRMATION_NOT_FOUND
  const stByKey = await getConfirmationStatus(inBody, manager, confKey1);
  assert.equal(stByKey.data.confirmed, true);
  assert.equal(stByKey.data.matchType, 'CONFIRMATION_KEY');
  assert.ok(receiptResponse(await FinishedGoodsBulkDocument.findById(createdIn.document.id).lean()).items);
  assert.ok(confirmationPayloadHash(inBody).length === 64);

  await assert.rejects(() => getConfirmationStatus({ ...inBody, note: 'Khác' }, manager, confKey1), { code: 'CONFIRMATION_REUSED', status: 409 });

  const stByTicket = await getConfirmationStatus(inBody, manager, 'OTHER-KEY-99999');
  assert.equal(stByTicket.data.confirmed, true);
  assert.equal(stByTicket.data.matchType, 'SOURCE_TICKET');

  const stMissing = await getConfirmationStatus({ direction: 'OUT', documentCode: 'XK-NONE', items: [] }, manager, 'NO-KEY-99999');
  assert.equal(stMissing.data.confirmed, false);

  // Second technical ticket with quantity = 0 (all returned for repair) & explicit receiving location
  const recLoc = await createLocation({ locationCode: 'NHAN-02', layoutBin: false, maxCapacity: 10 });
  const ticket2 = await FinishedGoodsTicket.create({
    ticketCode: `KT2-${uid()}`,
    ticketType: 'INBOUND_FROM_RETURN',
    status: 'READY_TO_CONFIRM',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: bin1._id, expectedQty: 2 }],
  });
  const zeroIn = await createBulkDocument({
    direction: 'IN',
    documentCode: `NK-${ticket2.ticketCode}`,
    sourceTicketId: String(ticket2._id),
    locationId: String(recLoc._id),
    confirmationKey: `IN-ZERO-${uid()}`,
    items: [{ productId: String(product._id), skuId: String(sku._id), expectedQty: 2, receivedQty: 2, quantity: 0 }],
    allocations: [],
  }, manager);
  assert.equal(zeroIn.document.totalQuantity, 0);
  assert.equal(zeroIn.document.items[0].repairQty, 2);
});

// ============================================================================
// TC-WM-18: bulkStock.service.js - Progress, Barcodes, ConfirmAllocation wrapper & Outbound (OUT) full workflow
// ============================================================================
test('TC-WM-18: bulkStock.service - listRecentDocuments, getDocumentBarcodes, listPendingAllocation, getDocumentProgress, confirmAllocation & Outbound (OUT) scan/remove/dispatch', async () => {
  const { manager, product, sku, bin1, receipt, units } = await seedFgPutawayFixture({ unitCount: 3, binCapacity: 10 });

  // Inbound inspection helpers
  const recent = await listRecentDocuments();
  assert.equal(recent.documents.length, 1);
  assert.equal(recent.documents[0].unallocated, 3);

  const pendingAlloc = await listPendingAllocation();
  assert.equal(pendingAlloc.receipts.length, 1);
  assert.equal(pendingAlloc.receipts[0].unallocated, 3);

  await assert.rejects(() => getDocumentBarcodes(oid()), { code: 'DOCUMENT_NOT_FOUND', status: 404 });
  const barcodesRes = await getDocumentBarcodes(receipt._id);
  assert.equal(barcodesRes.total, 3);
  assert.ok(barcodesRes.labels[0].imageUrl.startsWith('data:image/'));

  const inbProgress = await listInboundProgress();
  assert.equal(inbProgress.receipts.length, 1);

  // bulkStock.confirmAllocation wrapper: creates, replays idempotently, rejects ALLOCATION_REUSED
  const allocKey = `BLK-ALLOC-${uid()}`;
  const allocBody = { lines: [{ skuId: String(sku._id), targetLocationId: String(bin1._id), allocatedQuantity: 2 }] };
  const a1 = await confirmBulkAllocation(String(receipt._id), allocKey, allocBody, manager);
  assert.equal(a1.created, true);
  const a2 = await confirmBulkAllocation(String(receipt._id), allocKey, allocBody, manager);
  assert.equal(a2.created, false);
  await assert.rejects(() => confirmBulkAllocation(String(receipt._id), allocKey, {
    lines: [{ skuId: String(sku._id), targetLocationId: String(bin1._id), allocatedQuantity: 1 }],
  }, manager), { code: 'ALLOCATION_REUSED', status: 409 });

  await assert.rejects(() => getDocumentProgress(oid()), { code: 'DOCUMENT_NOT_FOUND', status: 404 });
  const docProg = await getDocumentProgress(receipt._id);
  assert.equal(docProg.progress[0].pending, 2);
  assert.equal(docProg.progress[0].unallocated, 1);

  // Verify listRecentDocuments & listPendingAllocation reflect confirmed allocation progress
  const recentAfterAlloc = await listRecentDocuments();
  assert.equal(recentAfterAlloc.documents[0].pending, 2);
  assert.equal(recentAfterAlloc.documents[0].unallocated, 1);
  const pendingAfterAlloc = await listPendingAllocation();
  assert.equal(pendingAfterAlloc.receipts[0].unallocated, 1);

  // OUTBOUND (OUT): INSUFFICIENT_STOCK guard, single-SKU auto-resolve, multi-SKU SKU_REQUIRED
  await assert.rejects(() => createBulkDocument({
    direction: 'OUT', documentCode: `XK-OVER-${uid()}`, confirmationKey: `OUT-OVER-${uid()}`,
    items: [{ productId: String(product._id), skuId: String(sku._id), quantity: 10 }],
  }, manager), { code: 'INSUFFICIENT_STOCK', status: 409 });

  const outRes = await createBulkDocument({
    direction: 'OUT',
    documentCode: `XK-${uid()}`,
    confirmationKey: `OUT-OK-${uid()}`,
    recipient: 'Khách sỉ A',
    note: 'Xuất bán buôn',
    items: [{ productId: String(product._id), quantity: 2 }], // omits skuId -> auto-resolves single SKU!
  }, manager);
  assert.equal(outRes.created, true);
  assert.equal(outRes.document.status, 'WAITING_PICKING');

  // Add second SKU on product -> omitting skuId now fails with SKU_REQUIRED
  const { sku: extraSku } = await createProductAndSku({ onHandQty: 5 });
  await Sku.create({
    productId: product._id, skuCode: `${product.productCode}-DEN-L`, skuBarcode: `${product.productCode}-DEN-L`,
    styleName: product.productCode, color: 'Đen', size: 'L', retailPrice: 260000, onHandQty: 5,
  });
  await assert.rejects(() => createBulkDocument({
    direction: 'OUT', documentCode: `XK-MSKU-${uid()}`, confirmationKey: `OUT-MSKU-${uid()}`,
    items: [{ productId: String(product._id), quantity: 1 }],
  }, manager), { code: 'SKU_REQUIRED' });

  // listOutboundDocuments & getOutboundDocument
  const outList = await listOutboundDocuments();
  assert.equal(outList.documents.length, 1);
  const outId = outRes.document.id;
  await assert.rejects(() => getOutboundDocument(oid()), { code: 'DOCUMENT_NOT_FOUND', status: 404 });
  const outDetail = await getOutboundDocument(outId);
  assert.equal(outDetail.document.recipient, 'Khách sỉ A');

  // confirmOutboundDispatch before scanning -> NOTHING_SCANNED
  await assert.rejects(() => confirmOutboundDispatch(outId, manager), { code: 'NOTHING_SCANNED' });

  // scanOutboundBarcode: by unit barcode, ALREADY_SCANNED, SKU_NOT_IN_REQUEST, BARCODE_NOT_FOUND, by skuCode, QUANTITY_REACHED
  const extraUnit = await ProductUnit.create({ barcode: `EXU-${uid()}`, barcodeFormat: 'CODE_128', skuId: extraSku._id, warehouseId: bin1._id, inventoryStatus: 'AVAILABLE' });
  await assert.rejects(() => scanOutboundBarcode(outId, extraUnit.barcode), { code: 'SKU_NOT_IN_REQUEST' });
  await assert.rejects(() => scanOutboundBarcode(outId, extraSku.skuCode), { code: 'SKU_NOT_IN_REQUEST' });
  await assert.rejects(() => scanOutboundBarcode(outId, 'NO-SUCH-BARCODE'), { code: 'BARCODE_NOT_FOUND', status: 404 });

  const s1 = await scanOutboundBarcode(outId, units[0].barcode);
  assert.equal(s1.data.lineScanned, 1);
  await assert.rejects(() => scanOutboundBarcode(outId, units[0].barcode), { code: 'ALREADY_SCANNED' });

  // Scan 2nd item using skuCode (picks next available ProductUnit automatically!)
  const s2 = await scanOutboundBarcode(outId, sku.skuCode.toLowerCase());
  assert.equal(s2.data.lineScanned, 2);
  assert.equal(s2.data.document.isAllScanned, true);

  // Quantity reached blocks 3rd scan (pick whichever unit was not scanned by s1/s2)
  const thirdUnit = units.find((u) => u.barcode !== units[0].barcode && u.barcode !== s2.data.scannedBarcode);
  await assert.rejects(() => scanOutboundBarcode(outId, thirdUnit.barcode), { code: 'QUANTITY_REACHED' });

  // removeOutboundScan: by barcode, by skuId (resets to WAITING_PICKING when 0), SCAN_NOT_FOUND
  const rem1 = await removeOutboundScan(outId, units[0].barcode, null);
  assert.equal(rem1.document.totalScannedQty, 1);
  const rem2 = await removeOutboundScan(outId, null, String(sku._id));
  assert.equal(rem2.document.totalScannedQty, 0);
  assert.equal(rem2.document.status, 'WAITING_PICKING');
  await assert.rejects(() => removeOutboundScan(outId, 'MISSING', null), { code: 'SCAN_NOT_FOUND', status: 404 });

  // Scan again & confirmOutboundDispatch
  await scanOutboundBarcode(outId, units[0].barcode);
  await scanOutboundBarcode(outId, units[1].barcode);
  const dispatched = await confirmOutboundDispatch(outId, manager);
  assert.equal(dispatched.data.document.status, 'COMPLETED');
  assert.equal((await Sku.findById(sku._id).lean()).onHandQty, 1); // 3 - 2
  assert.equal((await ProductUnit.findById(units[0]._id).lean()).inventoryStatus, 'UNAVAILABLE');
  assert.equal(await InventoryTransaction.countDocuments({ referenceId: outId, transactionType: 'MANUAL_OUTBOUND' }), 1);

  // Post-completion guards
  await assert.rejects(() => scanOutboundBarcode(outId, units[2].barcode), { code: 'ALREADY_COMPLETED' });
  await assert.rejects(() => removeOutboundScan(outId, units[0].barcode, null), { code: 'ALREADY_COMPLETED' });
  await assert.rejects(() => confirmOutboundDispatch(outId, manager), { code: 'ALREADY_COMPLETED' });

  // Cancelled outbound guard
  await FinishedGoodsBulkDocument.updateOne({ _id: outId }, { $set: { status: 'CANCELLED' } });
  await assert.rejects(() => scanOutboundBarcode(outId, units[2].barcode), { code: 'CANCELLED' });
});

// ============================================================================
// TC-WM-19: productDetail.service.js & warehouseInboundProgress.service.js
// ============================================================================
test('TC-WM-19: productDetail.service (pickableQtyBySku, getProductDetail, getShelfStock, listProductReceipts, getReceiptUnits, renderProductLabels) & warehouseInboundProgress.service', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Chi Tiết' });
  const seller = await createUser('SELLER');
  const { product, sku } = await createProductAndSku({ productCode: 'PD100', onHandQty: 12, reservedQty: 2 });

  const shelf = await createLocation({ locationCode: 'B-02-T1-O01', layoutBin: true, status: 'ACTIVE' });
  const frozenShelf = await createLocation({ locationCode: 'B-02-T1-O02', layoutBin: true, status: 'ACTIVE', isFrozenForStocktake: true });
  const unplaced = await createLocation({ locationCode: 'FG-UNPLACED', layoutBin: false, isSystemUnplaced: true });

  // Batches: usable shelf (10 - 2 reserved = 8), frozen shelf (excluded), defect quarantine (excluded), unplaced (excluded)
  await FinishedGoodsBatch.create([
    { batchCode: `B1-${uid()}`, skuId: sku._id, skuBarcode: sku.skuBarcode, locationId: shelf._id, initialQty: 10, currentOnHandQty: 10, reservedPickQty: 2, fifoInboundTimestamp: new Date() },
    { batchCode: `B2-${uid()}`, skuId: sku._id, skuBarcode: sku.skuBarcode, locationId: frozenShelf._id, initialQty: 5, currentOnHandQty: 5, fifoInboundTimestamp: new Date() },
    { batchCode: `B3-${uid()}`, skuId: sku._id, skuBarcode: sku.skuBarcode, locationId: shelf._id, initialQty: 3, currentOnHandQty: 3, isDefectQuarantine: true, fifoInboundTimestamp: new Date() },
    { batchCode: `B4-${uid()}`, skuId: sku._id, skuBarcode: sku.skuBarcode, locationId: unplaced._id, initialQty: 4, currentOnHandQty: 4, fifoInboundTimestamp: new Date() },
  ]);

  const pickableMap = await pickableQtyBySku([sku._id]);
  assert.equal(pickableMap.get(String(sku._id)), 8);

  // getProductDetail errors & success
  await assert.rejects(() => getProductDetail('bad'), { code: 'INVALID_PRODUCT_ID', status: 400 });
  await assert.rejects(() => getProductDetail(oid()), { code: 'PRODUCT_NOT_FOUND', status: 404 });
  const detail = await getProductDetail(product._id);
  assert.equal(detail.product.productCode, 'PD100');
  assert.equal(detail.skus[0].pickableQty, 8);

  // Receipt & units covering all 7 statuses in getReceiptUnits
  const ticket = await FinishedGoodsTicket.create({
    ticketCode: `KTPD-${uid()}`, ticketType: 'INBOUND_FROM_SEWING', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 7 }],
  });
  const doc = await FinishedGoodsBulkDocument.create({
    documentCode: `NKPD-${uid()}`, direction: 'IN', status: 'COMPLETED',
    sourceTicketId: ticket._id, totalQuantity: 7, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, expectedQty: 7, receivedQty: 7, quantity: 7 }],
  });
  const order = await createSalesOrderDoc({ sellerId: seller._id, sku, status: 'PACKED' });
  const stSession = await StocktakeSession.create({ sessionCode: `KKPD-${uid()}`, warehouseType: 'FINISHED_GOODS', status: 'APPROVED_COMPLETED', createdByManagerId: manager._id });

  const uShelf = await ProductUnit.create({ barcode: `UPD-1-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'AVAILABLE' });
  const uUnplaced = await ProductUnit.create({ barcode: `UPD-2-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: unplaced._id, receivingDocumentId: doc._id, inventoryStatus: 'AVAILABLE' });
  const uPacked = await ProductUnit.create({ barcode: `UPD-3-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: order._id });
  const uDefPend = await ProductUnit.create({ barcode: `UPD-4-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'DEFECT_PENDING' });
  const uDef = await ProductUnit.create({ barcode: `UPD-5-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'DEFECTIVE' });
  const uDefOut = await ProductUnit.create({ barcode: `UPD-6-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'DEFECT_OUT' });
  const uWriteOff = await ProductUnit.create({
    barcode: `UPD-7-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: doc._id, inventoryStatus: 'STOCKTAKE_WRITE_OFF',
    stocktakeWriteOff: { reason: 'LOST', sessionId: stSession._id, sessionCode: stSession.sessionCode, at: new Date() },
  });

  // getShelfStock includes only AVAILABLE on layoutBin (uShelf)
  const shelfStock = await getShelfStock(product._id);
  assert.equal(shelfStock.total, 1);
  assert.deepEqual(shelfStock.items[0].barcodes, [uShelf.barcode]);

  // listProductReceipts pagination
  const rcpList = await listProductReceipts(product._id, { page: 1, limit: 5 });
  assert.equal(rcpList.total, 1);
  assert.equal(rcpList.receipts[0].confirmedBy, manager.fullName);
  assert.equal(rcpList.receipts[0].requestCode, ticket.ticketCode);
  assert.equal(rcpList.receipts[0].quantity, 7);

  // getReceiptUnits errors & status mapping
  await assert.rejects(() => getReceiptUnits(product._id, 'bad'), { code: 'INVALID_DOCUMENT', status: 400 });
  await assert.rejects(() => getReceiptUnits(product._id, oid()), { code: 'DOCUMENT_NOT_FOUND', status: 404 });
  const rcpUnits = await getReceiptUnits(product._id, doc._id);
  const byBc = new Map(rcpUnits.units.map((u) => [u.barcode, u]));
  assert.equal(byBc.get(uShelf.barcode).status, 'ON_SHELF');
  assert.equal(byBc.get(uShelf.barcode).locationCode, shelf.locationCode);
  assert.equal(byBc.get(uUnplaced.barcode).status, 'UNPLACED');
  assert.equal(byBc.get(uPacked.barcode).status, 'PACKED');
  assert.equal(byBc.get(uPacked.barcode).orderCode, order.orderCode);
  assert.equal(byBc.get(uDefPend.barcode).status, 'DEFECT_PENDING');
  assert.equal(byBc.get(uDef.barcode).status, 'DEFECTIVE');
  assert.equal(byBc.get(uDefOut.barcode).status, 'DEFECT_OUT');
  assert.equal(byBc.get(uWriteOff.barcode).status, 'STOCKTAKE_WRITE_OFF');

  // renderProductLabels errors & success
  assert.equal(MAX_LABELS_PER_PRINT, 500);
  await assert.rejects(() => renderProductLabels(product._id, []), { code: 'NO_BARCODE', status: 400 });
  await assert.rejects(() => renderProductLabels(product._id, Array.from({ length: 501 }, (_, i) => `X-${i}`)), { code: 'TOO_MANY_LABELS', status: 400 });
  await assert.rejects(() => renderProductLabels(product._id, [uShelf.barcode, 'FOREIGN-BC']), { code: 'BARCODE_NOT_IN_PRODUCT', status: 400 });
  const rendered = await renderProductLabels(product._id, [uShelf.barcode, uUnplaced.barcode]);
  assert.equal(rendered.labels.length, 2);
  assert.ok(rendered.labels[0].imageUrl.startsWith('data:image/'));

  // warehouseInboundProgress.service.js: FG allocation progress + RAW_MATERIAL putawayEvents resolution (all 4 lookup strategies)
  await PutawayAllocation.create({
    allocationCode: `PB-WIP-${uid()}`, sourceReceiptId: doc._id, status: 'CONFIRMED', createdByUserId: manager._id,
    lines: [{ skuId: sku._id, targetLocationId: shelf._id, allocatedQuantity: 5, placedQuantity: 2 }],
  });

  const fab1 = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER' });
  const aux1 = await createRawMaterial({ materialType: 'AUXILIARY', unit: 'PIECE' });
  const fab2 = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER' });

  // Multi-material raw receipt testing objectMaterial, lineBarcodeMaterial (supplierRollCode & supplierLotCode), barcodeMaterial
  const rawRecMulti = await MaterialTicket.create({
    ticketCode: `PN-MULTI-${uid()}`, ticketType: 'INBOUND_FROM_SUPPLIER', status: 'COMPLETED', createdByManagerId: manager._id,
    receiptLines: [
      { rawMaterialId: fab1._id, acceptedQty: 50, rolls: [{ clientLineId: 'r1', supplierRollCode: 'SUP-LINE-R1', lengthMeters: 20 }] },
      { rawMaterialId: aux1._id, acceptedQty: 100, lots: [{ clientLineId: 'l1', supplierLotCode: 'SUP-LINE-L1', countedQty: 100 }] },
    ],
    putawayEvents: [
      { key: 'k1', barcode: 'ROLL-OBJ-01', quantity: 20, at: new Date() },     // matched by objectMaterial
      { key: 'k2', barcode: 'SUP-LINE-R1', quantity: 10, at: new Date() },     // matched by lineBarcodeMaterial (roll)
      { key: 'k3', barcode: 'SUP-LINE-L1', quantity: 40, at: new Date() },     // matched by lineBarcodeMaterial (lot)
      { key: 'k4', barcode: 'LOT-GLOBAL-01', quantity: 20, at: new Date() },   // matched by barcodeMaterial
    ],
  });
  await FabricRoll.create({
    rollBarcode: 'ROLL-OBJ-01', rawMaterialId: fab1._id, inboundTicketId: rawRecMulti._id,
    initialLengthMeters: 20, currentLengthMeters: 20, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  await MaterialStockLot.create({
    lotBarcode: 'LOT-GLOBAL-01', rawMaterialId: aux1._id, inboundTicketId: oid(), clientLineId: `clg-${uid()}`,
    initialQty: 20, currentQty: 20, quality: 'ACCEPTED', status: 'IN_STOCK', fifoInboundTimestamp: new Date(),
  });

  // Single-material raw receipt testing singleMaterialId fallback
  const rawRecSingle = await MaterialTicket.create({
    ticketCode: `PN-SINGLE-${uid()}`, ticketType: 'INBOUND_FROM_REMNANT', status: 'COMPLETED', createdByManagerId: manager._id,
    remnantRequestId: oid(),
    receiptLines: [{ rawMaterialId: fab2._id, acceptedQty: 15 }],
    putawayEvents: [{ key: 'ks1', barcode: 'UNKNOWN-BC-FALLBACK', quantity: 12, at: new Date() }],
  });

  const progressAll = await listWarehouseInboundProgress();
  assert.equal(progressAll.length, 3);
  const fgRow = progressAll.find((r) => r.warehouse === 'FINISHED_GOODS');
  assert.equal(fgRow.lines[0].accepted, 7);
  assert.equal(fgRow.lines[0].placed, 2);
  assert.equal(fgRow.lines[0].waiting, 3);
  assert.equal(fgRow.lines[0].unallocated, 2);

  const rawMultiRow = progressAll.find((r) => r.id === String(rawRecMulti._id));
  assert.equal(rawMultiRow.lines.find((l) => l.code === fab1.materialCode).placed, 30);
  assert.equal(rawMultiRow.lines.find((l) => l.code === aux1.materialCode).placed, 60);

  const rawSingleRow = progressAll.find((r) => r.id === String(rawRecSingle._id));
  assert.equal(rawSingleRow.lines[0].placed, 12);
  assert.equal(rawSingleRow.lines[0].remaining, 3);
});

// ============================================================================
// TC-WM-20: defectWarehouse.service.js - listDefectUnits, takeOutDefectUnits, listDefectOutboundTickets
// ============================================================================
test('TC-WM-20: defectWarehouse.service - listDefectUnits, takeOutDefectUnits (guards & tx disposal) & listDefectOutboundTickets', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Kho Lỗi' });
  const tech = await createUser('GARMENT_TECHNICIAN');
  const seller = await createUser('SELLER');
  const { sku } = await createProductAndSku({ onHandQty: 10 });
  const defectLoc = await createLocation({ locationCode: 'HL-01-T1-O01', warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'HL', currentOccupancy: 1 });
  const order = await createSalesOrderDoc({ sellerId: seller._id, sku, status: 'RETURNED' });
  const inspection = await ReturnInspection.create({
    inspectionCode: `KTH-${uid()}`, orderId: order._id, orderCode: order.orderCode,
    inspectedByTechId: tech._id, inspectionResult: 'FAILED',
  });

  const uPending = await ProductUnit.create({
    barcode: `DP-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectLoc._id,
    inventoryStatus: 'DEFECT_PENDING', defectReason: 'Rách tay áo', inspectedAt: new Date(Date.now() - 2 * 86400_000),
    returnInspectionId: inspection._id, returnedFromOrderId: order._id,
  });
  const uInStock1 = await ProductUnit.create({
    barcode: `DI1-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectLoc._id,
    inventoryStatus: 'DEFECTIVE', defectReason: 'Bẩn mực', inspectedAt: new Date(Date.now() - 4 * 86400_000),
    defectReceivedAt: new Date(Date.now() - 3 * 86400_000), returnInspectionId: inspection._id, returnedFromOrderId: order._id,
  });
  const uInStock2 = await ProductUnit.create({
    barcode: `DI2-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectLoc._id,
    inventoryStatus: 'DEFECTIVE', defectReason: 'Đứt chỉ', defectReceivedAt: new Date(Date.now() - 1 * 86400_000),
  });
  const uGood = await ProductUnit.create({
    barcode: `DG-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectLoc._id, inventoryStatus: 'AVAILABLE',
  });

  // listDefectUnits
  const listed = await listDefectUnits();
  assert.equal(listed.summary.pending, 1);
  assert.equal(listed.summary.inStock, 2);
  const row1 = listed.units.find((u) => u.barcode === uInStock1.barcode);
  assert.equal(row1.locationCode, defectLoc.locationCode);
  assert.equal(row1.inspectionCode, inspection.inspectionCode);
  assert.equal(row1.orderCode, order.orderCode);
  assert.ok(row1.daysHeld >= 3);
  const rowPend = listed.units.find((u) => u.barcode === uPending.barcode);
  assert.equal(rowPend.locationCode, '');

  // takeOutDefectUnits guard errors: STOCKTAKE_LOCKED, UNIT_NOT_FOUND, DEFECT_PENDING, AVAILABLE
  const st = await StocktakeSession.create({ sessionCode: `KK-DEF-${uid()}`, warehouseType: 'FINISHED_GOODS', status: 'FROZEN_COUNTING', createdByManagerId: manager._id });
  await assert.rejects(() => takeOutDefectUnits({ barcodes: [uInStock1.barcode], reason: 'Thanh lý' }, manager), { code: 'STOCKTAKE_LOCKED' });
  await StocktakeSession.deleteOne({ _id: st._id });

  await assert.rejects(() => takeOutDefectUnits({ barcodes: ['MISSING-DEF'], reason: 'Hủy' }, manager), { code: 'UNIT_NOT_FOUND', status: 404 });
  await assert.rejects(() => takeOutDefectUnits({ barcodes: [uPending.barcode], reason: 'Hủy' }, manager), { code: 'UNIT_NOT_IN_DEFECT_WAREHOUSE', status: 409 });
  await assert.rejects(() => takeOutDefectUnits({ barcodes: [uGood.barcode], reason: 'Hủy' }, manager), { code: 'UNIT_NOT_IN_DEFECT_WAREHOUSE', status: 409 });

  // Happy path disposal: takes out 2 DEFECTIVE units; occupancy was 1 so clamps to 0; Sku.onHandQty stays 10!
  const disposed = await takeOutDefectUnits({ barcodes: [uInStock1.barcode, uInStock2.barcode], reason: 'Xuất thanh lý lô lỗi' }, manager);
  assert.equal(disposed.quantity, 2);
  assert.ok(disposed.ticketCode.startsWith('XHL-'));
  assert.equal((await Sku.findById(sku._id).lean()).onHandQty, 10);
  assert.equal((await WarehouseLocation.findById(defectLoc._id).lean()).currentOccupancy, 0);
  assert.equal((await ProductUnit.findById(uInStock1._id).lean()).inventoryStatus, 'DEFECT_OUT');

  // listDefectOutboundTickets returns the created ticket
  const tickets = await listDefectOutboundTickets({ limit: 50 });
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].ticketCode, disposed.ticketCode);
  assert.equal(tickets[0].createdBy, manager.fullName);
  assert.equal(tickets[0].reason, 'Xuất thanh lý lô lỗi');
  assert.equal(tickets[0].quantity, 2);
  assert.equal(tickets[0].items[0].barcodes.length, 2);
});

// ============================================================================
// TC-WM-21: barcodeTracking.service.js - Single-unit lifecycles (legacy, outbound, stocktake write-off, defect)
// ============================================================================
test('TC-WM-21: barcodeTracking.service - getBarcodeTimeline for legacy, manual outbound, stocktake write-off (DAMAGED/LOST) & defect lifecycles', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Truy Vết' });
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'NV Xếp Hàng' });
  const { product, sku } = await createProductAndSku({ productCode: 'BT100' });
  const unplaced = await createLocation({ locationCode: 'FG-UNPLACED', layoutBin: false, isSystemUnplaced: true });
  const shelf = await createLocation({ locationCode: 'B-05-T1-O01', layoutBin: true });
  const defectBin = await createLocation({ locationCode: 'HL-05-T1-O01', warehouseType: 'DEFECT_QUARANTINE', zoneCode: 'HL', layoutBin: true });

  // Input validation & 404
  await assert.rejects(() => getBarcodeTimeline('   '), { code: 'NO_BARCODE', status: 400 });
  await assert.rejects(() => getBarcodeTimeline('NOT-EXIST-999'), { code: 'BARCODE_NOT_FOUND', status: 404 });

  // 1. Legacy unit without receivingDocumentId (UNPLACED -> ON_SHELF, case-insensitive lookup)
  const uLegacy = await ProductUnit.create({
    barcode: `LEGACY-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: unplaced._id, inventoryStatus: 'AVAILABLE',
  });
  const tlLegacy = await getBarcodeTimeline(uLegacy.barcode.toLowerCase());
  assert.equal(tlLegacy.current.code, 'UNPLACED');
  assert.equal(tlLegacy.segments[0].events[0].title, 'Vào kho');

  await ProductUnit.updateOne({ _id: uLegacy._id }, { $set: { warehouseId: shelf._id } });
  const tlOnShelf = await getBarcodeTimeline(uLegacy.barcode);
  assert.equal(tlOnShelf.current.code, 'ON_SHELF');
  assert.ok(tlOnShelf.current.label.includes(shelf.locationCode));

  // 2. Normal receipt -> putaway -> manual bulk outbound
  const inTicket = await FinishedGoodsTicket.create({
    ticketCode: `KTBT-${uid()}`, ticketType: 'INBOUND_FROM_SEWING', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 1 }],
  });
  const inDoc = await FinishedGoodsBulkDocument.create({
    documentCode: `NKBT-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: inTicket._id,
    totalQuantity: 1, createdByUserId: manager._id, items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  const alloc = await PutawayAllocation.create({
    allocationCode: `PBBT-${uid()}`, sourceReceiptId: inDoc._id, status: 'CONFIRMED', createdByUserId: manager._id,
    lines: [{ skuId: sku._id, targetLocationId: shelf._id, allocatedQuantity: 1, placedQuantity: 1 }],
  });
  const uManualOut = await ProductUnit.create({
    barcode: `MOUT-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id,
    receivingDocumentId: inDoc._id, inventoryStatus: 'UNAVAILABLE', packedAt: new Date(Date.now() + 2000),
  });
  await PutawayScanEvent.create({
    requestId: `EVBT-${uid()}`, allocationId: alloc._id, lineId: alloc.lines[0].lineId,
    productUnitId: uManualOut._id, barcode: uManualOut.barcode, sourceLocationId: unplaced._id, targetLocationId: shelf._id, actorId: staff._id,
  });
  await FinishedGoodsBulkDocument.create({
    documentCode: `XKBT-${uid()}`, direction: 'OUT', status: 'COMPLETED', recipient: 'Đại lý HCM',
    totalQuantity: 1, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 1, scannedQty: 1, scannedBarcodes: [uManualOut.barcode] }],
  });
  const tlManualOut = await getBarcodeTimeline(uManualOut.barcode);
  assert.equal(tlManualOut.current.code, 'OUT');
  assert.deepEqual(tlManualOut.segments[0].events.map((e) => e.type), ['IN', 'PUTAWAY', 'OUT']);
  assert.ok(tlManualOut.segments[0].events[2].details.some((d) => d.includes('Đại lý HCM')));

  // 3. Stocktake write-off (DAMAGED with countedAt + LOST)
  const stSession = await StocktakeSession.create({ sessionCode: `KKBT-${uid()}`, warehouseType: 'FINISHED_GOODS', status: 'APPROVED_COMPLETED', createdByManagerId: manager._id });
  const uDamaged = await ProductUnit.create({
    barcode: `WOD-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, inventoryStatus: 'STOCKTAKE_WRITE_OFF',
    stocktakeWriteOff: { reason: 'DAMAGED', note: 'Bị mốc', sessionId: stSession._id, sessionCode: stSession.sessionCode, locationId: shelf._id, countedAt: new Date(Date.now() - 1000), at: new Date(), byUserId: manager._id },
  });
  const tlDamaged = await getBarcodeTimeline(uDamaged.barcode);
  assert.equal(tlDamaged.current.code, 'STOCKTAKE_WRITE_OFF');
  assert.ok(tlDamaged.current.label.includes('hàng hỏng'));
  assert.ok(tlDamaged.segments[0].events.some((e) => e.type === 'STOCKTAKE'));
  assert.ok(tlDamaged.segments[0].events.some((e) => e.type === 'WRITE_OFF'));

  const uLost = await ProductUnit.create({
    barcode: `WOL-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, inventoryStatus: 'STOCKTAKE_WRITE_OFF',
    stocktakeWriteOff: { reason: 'LOST', sessionId: stSession._id, at: new Date(), byUserId: manager._id },
  });
  const tlLost = await getBarcodeTimeline(uLost.barcode);
  assert.ok(tlLost.current.label.includes('thất lạc'));

  // 4. Defect lifecycle: DEFECT_PENDING, DEFECTIVE (via DEFECT_QUARANTINE_INBOUND receipt), DEFECT_OUT
  const defTicket = await FinishedGoodsTicket.create({
    ticketCode: `KTHL-${uid()}`, ticketType: 'DEFECT_QUARANTINE_INBOUND', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: defectBin._id, expectedQty: 1 }],
  });
  const defDoc = await FinishedGoodsBulkDocument.create({
    documentCode: `NKHL-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: defTicket._id,
    totalQuantity: 1, createdByUserId: manager._id, items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  const uDefPend = await ProductUnit.create({
    barcode: `BDP-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id,
    inventoryStatus: 'DEFECT_PENDING', inspectedAt: new Date(), defectReason: 'Xước vải',
  });
  assert.equal((await getBarcodeTimeline(uDefPend.barcode)).current.code, 'DEFECT_PENDING');

  const uDefIn = await ProductUnit.create({
    barcode: `BDI-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectBin._id,
    receivingDocumentId: defDoc._id, inventoryStatus: 'DEFECTIVE', inspectedAt: new Date(), defectReceivedAt: new Date(),
  });
  const tlDefIn = await getBarcodeTimeline(uDefIn.barcode);
  assert.equal(tlDefIn.current.code, 'DEFECTIVE');
  assert.ok(tlDefIn.current.label.includes(defectBin.locationCode));
  assert.ok(tlDefIn.segments[0].events.some((e) => e.title === 'Vào kho hàng lỗi'));

  const uDefOut = await ProductUnit.create({
    barcode: `BDO-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: defectBin._id,
    inventoryStatus: 'DEFECT_OUT', inspectedAt: new Date(Date.now() - 3000), defectReceivedAt: new Date(Date.now() - 2000),
    defectOutAt: new Date(), defectOutReason: 'Hủy bỏ', defectOutBy: manager._id,
  });
  const tlDefOut = await getBarcodeTimeline(uDefOut.barcode);
  assert.equal(tlDefOut.current.code, 'DEFECT_OUT');
  assert.ok(tlDefOut.segments[0].events.some((e) => e.title === 'Vào kho hàng lỗi'));
  assert.ok(tlDefOut.segments[0].events.some((e) => e.title === 'Xuất kho hàng lỗi'));
});

// ============================================================================
// TC-WM-22: barcodeTracking.service.js - Multi-cycle same barcode & cross-barcode chains (1-to-1 & ambiguous)
// ============================================================================
test('TC-WM-22: barcodeTracking.service - multi-cycle same barcode (explicit & inferred) and cross-barcode chains (exact & ambiguous)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Hoàn' });
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'NV Đóng Gói' });
  const tech = await createUser('GARMENT_TECHNICIAN');
  const seller = await createUser('SELLER');
  const { product, sku } = await createProductAndSku({ productCode: 'BT200' });
  const unplaced = await createLocation({ locationCode: 'FG-UNPLACED', layoutBin: false, isSystemUnplaced: true });
  const shelf = await createLocation({ locationCode: 'B-06-T1-O01', layoutBin: true });

  // --- Scenario A: Same barcode re-entry with explicit previousCycles + SalesOrder + CarrierHandover + ReturnInspection ---
  const t0 = new Date(Date.now() - 10 * 86400_000);
  const t1 = new Date(Date.now() - 8 * 86400_000);
  const t2 = new Date(Date.now() - 6 * 86400_000);
  const t3 = new Date(Date.now() - 4 * 86400_000);
  const t4 = new Date(Date.now() - 2 * 86400_000);

  const rec1 = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-C1-${uid()}`, direction: 'IN', status: 'COMPLETED', totalQuantity: 1, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  const retTicket1 = await FinishedGoodsTicket.create({
    ticketCode: `KTH1-${uid()}`, ticketType: 'INBOUND_FROM_RETURN', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 1 }],
  });
  const rec2 = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-C2-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: retTicket1._id, totalQuantity: 1, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  const order1 = await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'RETURNED',
    extra: {
      warehouseFulfillment: { packedAt: t1, packedByStaffId: staff._id, waybillCode: 'GHN-WB-001', handedOverAt: t2, handedOverByName: staff.fullName },
    },
  });
  const ri1 = await ReturnInspection.create({
    inspectionCode: `KTHH1-${uid()}`, orderId: order1._id, orderCode: order1.orderCode, returnWaybillCode: 'GHN-RET-001',
    inspectedByTechId: tech._id, inspectedAt: t3, inspectionResult: 'PASSED', inboundTicketId: retTicket1._id,
    scannedUnits: [{ unitBarcode: 'REUSE-BC-01', skuId: sku._id, disposition: 'RESTOCK_SALEABLE', condition: 'GOOD_INTACT', note: 'Nguyên vẹn' }],
  });
  const alloc1 = await PutawayAllocation.create({
    allocationCode: `PBC1-${uid()}`, sourceReceiptId: rec1._id, status: 'CONFIRMED', createdByUserId: manager._id,
    lines: [{ skuId: sku._id, targetLocationId: shelf._id, allocatedQuantity: 1, placedQuantity: 1 }],
  });
  const uSame = await ProductUnit.create({
    barcode: 'REUSE-BC-01', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id,
    receivingDocumentId: rec2._id, inventoryStatus: 'AVAILABLE',
    previousCycles: [{ receivingDocumentId: rec1._id, orderId: order1._id, packedAt: t1, returnInspectionId: ri1._id, reentryDocumentId: rec2._id }],
  });
  await PutawayScanEvent.create({
    requestId: `EVC1-${uid()}`, allocationId: alloc1._id, lineId: alloc1.lines[0].lineId,
    productUnitId: uSame._id, barcode: uSame.barcode, sourceLocationId: unplaced._id, targetLocationId: shelf._id, actorId: staff._id, createdAt: t0,
  });

  const tlSame = await getBarcodeTimeline('REUSE-BC-01');
  const typesSame = tlSame.segments[0].events.map((e) => e.type);
  assert.ok(typesSame.includes('IN'));
  assert.ok(typesSame.includes('PUTAWAY'));
  assert.ok(typesSame.includes('OUT'));
  assert.ok(typesSame.includes('HANDOVER'));
  assert.ok(typesSame.includes('REENTRY'));

  // --- Scenario B: Inferred previous cycle (no previousCycles stored) ---
  const retTicketInf = await FinishedGoodsTicket.create({
    ticketCode: `KTHI-${uid()}`, ticketType: 'INBOUND_FROM_RETURN', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 1 }],
  });
  const recInf = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-INF-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: retTicketInf._id, totalQuantity: 1, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  const orderInf = await createSalesOrderDoc({ sellerId: seller._id, sku, status: 'RETURNED' });
  await ReturnInspection.create({
    inspectionCode: `KTHHI-${uid()}`, orderId: orderInf._id, orderCode: orderInf.orderCode,
    inspectedByTechId: tech._id, inspectedAt: t4, inspectionResult: 'FAILED', inboundTicketId: retTicketInf._id,
    scannedUnits: [{ unitBarcode: 'INFER-BC-01', skuId: sku._id, disposition: 'QUARANTINE_DEFECT', condition: 'DIRTY_OR_DAMAGED' }],
  });
  const uInfer = await ProductUnit.create({
    barcode: 'INFER-BC-01', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: unplaced._id,
    receivingDocumentId: recInf._id, inventoryStatus: 'AVAILABLE',
  });
  await PutawayScanEvent.create({
    requestId: `EVINF-${uid()}`, allocationId: alloc1._id, lineId: alloc1.lines[0].lineId,
    productUnitId: uInfer._id, barcode: uInfer.barcode, sourceLocationId: unplaced._id, targetLocationId: shelf._id, actorId: staff._id,
  });
  const tlInfer = await getBarcodeTimeline('INFER-BC-01');
  assert.ok(tlInfer.segments[0].events.some((e) => e.title === 'Ra kho · Đóng vào đơn'));
  assert.ok(tlInfer.segments[0].events.some((e) => e.title === 'Hàng hoàn · Kỹ thuật kiểm'));

  // --- Scenario C: Clean 1-to-1 cross-barcode chain (uOld -> order -> RI -> retTicket -> recNew -> uNew) ---
  const orderChain = await createSalesOrderDoc({ sellerId: seller._id, sku, status: 'RETURNED' });
  const retTicketChain = await FinishedGoodsTicket.create({
    ticketCode: `KTHC-${uid()}`, ticketType: 'INBOUND_FROM_RETURN', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 1 }],
  });
  const recChainNew = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-CHN-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: retTicketChain._id, totalQuantity: 1, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 1 }],
  });
  await ReturnInspection.create({
    inspectionCode: `KTHHC-${uid()}`, orderId: orderChain._id, orderCode: orderChain.orderCode,
    inspectedByTechId: tech._id, inspectionResult: 'PASSED', inboundTicketId: retTicketChain._id,
  });
  const uOld = await ProductUnit.create({
    barcode: `OLD-CH-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id,
    receivingDocumentId: rec1._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderChain._id, packedAt: t1,
  });
  // Insert CarrierHandover doc matching barcodeTracking's direct query fields so HANDOVER branch executes
  await CarrierHandover.collection.insertOne({
    orderId: orderChain._id,
    waybillCode: 'GHN-DIRECT-99',
    scannedAt: t2,
    scannedByName: staff.fullName,
    packedUnitsSnapshot: [{ barcode: uOld.barcode }],
  });
  const uNew = await ProductUnit.create({
    barcode: `NEW-CH-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id,
    receivingDocumentId: recChainNew._id, inventoryStatus: 'AVAILABLE',
  });

  // Lookup from old barcode chains forward to uNew; lookup from new barcode chains backward to uOld!
  const tlFromOld = await getBarcodeTimeline(uOld.barcode);
  assert.equal(tlFromOld.segments.length, 2);
  assert.equal(tlFromOld.segments[0].barcode, uOld.barcode);
  assert.equal(tlFromOld.segments[1].barcode, uNew.barcode);
  assert.equal(tlFromOld.current.barcode, uNew.barcode);
  assert.ok(tlFromOld.segments[0].events.some((e) => e.type === 'HANDOVER'));

  const tlFromNew = await getBarcodeTimeline(uNew.barcode);
  assert.equal(tlFromNew.segments.length, 2);
  assert.equal(tlFromNew.segments[0].barcode, uOld.barcode);

  // --- Scenario D: Ambiguous 2-to-2 cross-barcode chain (triggers backward notes & forward reentryPending) ---
  const orderAmb = await createSalesOrderDoc({ sellerId: seller._id, sku, status: 'RETURNED' });
  const retTicketAmb = await FinishedGoodsTicket.create({
    ticketCode: `KTHA-${uid()}`, ticketType: 'INBOUND_FROM_RETURN', status: 'COMPLETED',
    items: [{ skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: shelf._id, expectedQty: 2 }],
  });
  const recAmb = await FinishedGoodsBulkDocument.create({
    documentCode: `NK-AMB-${uid()}`, direction: 'IN', status: 'COMPLETED', sourceTicketId: retTicketAmb._id, totalQuantity: 2, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 2 }],
  });
  await ReturnInspection.create({
    inspectionCode: `KTHHA-${uid()}`, orderId: orderAmb._id, orderCode: orderAmb.orderCode,
    inspectedByTechId: tech._id, inspectionResult: 'PASSED', inboundTicketId: retTicketAmb._id,
  });
  const uAmbOld1 = await ProductUnit.create({ barcode: `AMBO1-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderAmb._id });
  await ProductUnit.create({ barcode: `AMBO2-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderAmb._id });
  const uAmbNew1 = await ProductUnit.create({ barcode: `AMBN1-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: recAmb._id, inventoryStatus: 'AVAILABLE' });
  await ProductUnit.create({ barcode: `AMBN2-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: shelf._id, receivingDocumentId: recAmb._id, inventoryStatus: 'AVAILABLE' });

  const tlAmbForward = await getBarcodeTimeline(uAmbOld1.barcode);
  assert.equal(tlAmbForward.current.code, 'REENTERED_UNKNOWN');
  assert.equal(tlAmbForward.segments[0].events.at(-1).candidateBarcodes.length, 2);

  const tlAmbBackward = await getBarcodeTimeline(uAmbNew1.barcode);
  assert.equal(tlAmbBackward.notes.length, 1);
});

// ============================================================================
// TC-WM-23: warehouseReportSnapshot.js & warehouseReport.service.js - Full 3-section snapshot & report lifecycle
// ============================================================================
test('TC-WM-23: warehouseReportSnapshot & warehouseReport.service - parsePeriod, buildWarehouseSnapshot (A/B/C) & report CRUD/submit/lock/delete', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER', { fullName: 'QL Báo Cáo' });
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'KTV Kiểm Kê' });
  const seller = await createUser('SELLER');

  // 1. parsePeriod validation branches
  assert.throws(() => parsePeriod({}), { code: 'INVALID_PERIOD', status: 400 });
  assert.throws(() => parsePeriod({ periodStart: '2026-05-10', periodEnd: '2026-05-01' }), { code: 'INVALID_PERIOD' });
  assert.throws(() => parsePeriod({ periodStart: '2024-01-01', periodEnd: '2026-05-01' }), { code: 'INVALID_PERIOD' });
  assert.throws(() => parsePeriod({ periodStart: '2099-01-01', periodEnd: '2099-01-05' }), { code: 'INVALID_PERIOD' });

  const todayStr = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const weekAgoStr = new Date(Date.now() + 7 * 3600_000 - 7 * 86400_000).toISOString().slice(0, 10);
  const validRange = parsePeriod({ periodStart: weekAgoStr, periodEnd: todayStr });
  assert.ok(validRange.to > validRange.from);

  // 2. Seed rich dataset for Section A (Finished Goods), Section B (Materials), Section C (Common)
  const fgBin = await createLocation({ locationCode: 'B-R1-T1-O01', warehouseType: 'FINISHED_GOODS', status: 'FULL', maxCapacity: 100, currentOccupancy: 80 });
  const fgMaint = await createLocation({ locationCode: 'B-R1-T1-O02', warehouseType: 'FINISHED_GOODS', status: 'MAINTENANCE', maxCapacity: 50, currentOccupancy: 0 });
  const fgLocked = await createLocation({ locationCode: 'B-R1-T1-O03', warehouseType: 'FINISHED_GOODS', status: 'LOCKED', maxCapacity: 50, currentOccupancy: 0, isFrozenForStocktake: true });
  const fgInact = await createLocation({ locationCode: 'B-R1-T1-O04', warehouseType: 'FINISHED_GOODS', status: 'INACTIVE', maxCapacity: 50, currentOccupancy: 0 });
  const fgUnplaced = await createLocation({ locationCode: 'FG-UNPLACED', warehouseType: 'FINISHED_GOODS', layoutBin: false, isSystemUnplaced: true, maxCapacity: 10_000_000 });
  const rawBin = await createLocation({ locationCode: 'A-R1-T1-O01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 500, currentOccupancy: 120 });

  // Section A SKUs: (1) overReserved + belowSafety + aging + unlabeled + defective; (2) stoppedWithStock; (3) draftWithStock; (4) zero-stock inactive (excluded from tree)
  const { sku: skuFlagged } = await createProductAndSku({
    productCode: 'RP01', retailPrice: 300000, onHandQty: 5, reservedQty: 8, safetyStockThreshold: 10, fifoAgingThresholdDays: 30,
  });
  const { sku: skuStopped } = await createProductAndSku({
    productCode: 'RP02', retailPrice: 200000, onHandQty: 4, reservedQty: 1, skuIsActive: false, discontinuedAt: new Date(),
  });
  await createProductAndSku({
    productCode: 'RP03', isActive: false, codeLockedAt: null, skuIsActive: false, onHandQty: 3, retailPrice: 150000,
  });
  await createProductAndSku({
    productCode: 'RP04', isActive: false, skuIsActive: false, onHandQty: 0, reservedQty: 0,
  });

  await FinishedGoodsBatch.create({
    batchCode: `FGB-OLD-${uid()}`, skuId: skuFlagged._id, skuBarcode: skuFlagged.skuBarcode,
    locationId: fgBin._id, initialQty: 10, currentOnHandQty: 5, labeledQty: 2,
    fifoInboundTimestamp: new Date(Date.now() - 45 * 86400_000),
  });
  await ProductUnit.create([
    { barcode: `RPU-DP-${uid()}`, barcodeFormat: 'CODE_128', skuId: skuFlagged._id, warehouseId: fgBin._id, inventoryStatus: 'DEFECT_PENDING' },
    { barcode: `RPU-DI-${uid()}`, barcodeFormat: 'CODE_128', skuId: skuFlagged._id, warehouseId: fgBin._id, inventoryStatus: 'DEFECTIVE' },
    { barcode: `RPU-UP-${uid()}`, barcodeFormat: 'CODE_128', skuId: skuFlagged._id, warehouseId: fgUnplaced._id, inventoryStatus: 'AVAILABLE' },
  ]);

  // Returns in period: new scannedUnits format (PARTIAL) & legacy items format (FAILED)
  const retOrder = await createSalesOrderDoc({ sellerId: seller._id, sku: skuFlagged, status: 'RETURNED' });
  await ReturnInspection.create([
    {
      inspectionCode: `KTR1-${uid()}`, orderId: retOrder._id, orderCode: retOrder.orderCode,
      inspectedByTechId: tech._id, inspectedAt: new Date(Date.now() - 2 * 86400_000), inspectionResult: 'PARTIAL',
      scannedUnits: [
        { unitBarcode: 'RET-1', skuId: skuFlagged._id, condition: 'GOOD_INTACT', disposition: 'RESTOCK_SALEABLE' },
        { unitBarcode: 'RET-2', skuId: skuFlagged._id, condition: 'DIRTY_OR_DAMAGED', disposition: 'QUARANTINE_DEFECT' },
      ],
    },
    {
      inspectionCode: `KTR2-${uid()}`, orderId: retOrder._id, orderCode: retOrder.orderCode,
      inspectedByTechId: tech._id, inspectedAt: new Date(Date.now() - 1 * 86400_000), inspectionResult: 'FAILED',
      items: [{ skuId: skuFlagged._id, quantity: 2, condition: 'DEFECTIVE_SEWING', passed: false }],
    },
  ]);

  // Section B Materials, Rolls, Lots, Cutting & Period Moves
  const cat = await MaterialCategory.create({ categoryCode: 'FABRIC_ROLL', categoryName: 'Vải cuộn cao cấp', materialType: 'FABRIC' });
  const sup = await createSupplier({ supplierName: 'NCC Dệt May Việt' });
  const fabOk = await createRawMaterial({ materialType: 'FABRIC', category: cat.categoryCode, supplierId: sup._id, unit: 'METER', onHandQty: 120, pendingPutawayQty: 10, safetyStockThreshold: 20, fifoAgingThresholdDays: 60, unitCost: 90000 });
  const fabLow = await createRawMaterial({ materialType: 'FABRIC', category: cat.categoryCode, supplierId: sup._id, unit: 'METER', onHandQty: 10, safetyStockThreshold: 30, unitCost: 80000 });
  const auxOut = await createRawMaterial({ materialType: 'AUXILIARY', unit: 'PIECE', onHandQty: 0, safetyStockThreshold: 50, fifoAgingThresholdDays: 30, unitCost: 1000 });
  const matTicket = await MaterialTicket.create({ ticketCode: `PNR-${uid()}`, ticketType: 'INBOUND_FROM_SUPPLIER', status: 'COMPLETED', createdByManagerId: manager._id });

  await FabricRoll.create([
    { rollBarcode: `RR-OLD-${uid()}`, rawMaterialId: fabOk._id, locationId: rawBin._id, initialLengthMeters: 80, currentLengthMeters: 60, isRemnantRoll: true, fifoInboundTimestamp: new Date(Date.now() - 100 * 86400_000), status: 'IN_STOCK', putawayConfirmedAt: new Date() },
    { rollBarcode: `RR-DEF-${uid()}`, rawMaterialId: fabOk._id, locationId: rawBin._id, initialLengthMeters: 15, currentLengthMeters: 15, fifoInboundTimestamp: new Date(), status: 'DEFECTIVE' },
    { rollBarcode: `RR-PQC-${uid()}`, rawMaterialId: fabOk._id, initialLengthMeters: 20, currentLengthMeters: 20, fifoInboundTimestamp: new Date(), status: 'PENDING_QC' },
    { rollBarcode: `RR-QCP-${uid()}`, rawMaterialId: fabOk._id, initialLengthMeters: 25, currentLengthMeters: 25, fifoInboundTimestamp: new Date(), status: 'QC_PASSED' },
  ]);
  await MaterialStockLot.create([
    { lotBarcode: `RL-OLD-${uid()}`, rawMaterialId: auxOut._id, inboundTicketId: matTicket._id, clientLineId: 'l-old', initialQty: 100, currentQty: 50, quality: 'ACCEPTED', status: 'IN_STOCK', fifoInboundTimestamp: new Date(Date.now() - 50 * 86400_000), allocations: [{ locationId: rawBin._id, quantity: 100, putawayQty: 50 }] },
    { lotBarcode: `RL-QAR-${uid()}`, rawMaterialId: auxOut._id, inboundTicketId: matTicket._id, clientLineId: 'l-qar', initialQty: 20, currentQty: 20, quality: 'REJECTED', status: 'QUARANTINED', fifoInboundTimestamp: new Date() },
    { lotBarcode: `RL-PND-${uid()}`, rawMaterialId: auxOut._id, inboundTicketId: matTicket._id, clientLineId: 'l-pnd', initialQty: 30, currentQty: 30, quality: 'ACCEPTED', status: 'PENDING_PUTAWAY', fifoInboundTimestamp: new Date() },
  ]);

  // Section C Stocktake Session & Records (notCounted, matched, over, short) + InventoryTransactions
  const st = await StocktakeSession.create({
    sessionCode: `KK-RP-${uid()}`, name: 'Kiểm kê định kỳ', warehouseType: 'ALL',
    status: 'APPROVED_COMPLETED', scheduledAt: new Date(Date.now() - 86400_000), inspectorId: tech._id, createdByManagerId: manager._id,
  });
  await StocktakeRecord.create([
    { sessionId: st._id, locationId: fgBin._id, itemType: 'SKU_BATCH', skuId: skuFlagged._id, barcode: 'ST-NC', systemSnapshotQty: 5, actualScannedQty: 0, varianceQty: 0 },
    { sessionId: st._id, locationId: fgBin._id, itemType: 'SKU_BATCH', skuId: skuFlagged._id, barcode: 'ST-OK', systemSnapshotQty: 5, actualScannedQty: 5, varianceQty: 0, scannedAt: new Date() },
    { sessionId: st._id, locationId: fgBin._id, itemType: 'SKU_BATCH', skuId: skuFlagged._id, barcode: 'ST-OV', systemSnapshotQty: 5, actualScannedQty: 7, varianceQty: 2, scannedAt: new Date() },
    { sessionId: st._id, locationId: rawBin._id, itemType: 'FABRIC_ROLL', rawMaterialId: fabOk._id, barcode: 'ST-SH', systemSnapshotQty: 50, actualScannedQty: 45, varianceQty: -5, unitCostSnapshot: 90000, scannedAt: new Date() },
  ]);
  await InventoryTransaction.create([
    { transactionCode: `TXR1-${uid()}`, warehouseType: 'RAW_MATERIAL', itemType: 'RAW_MATERIAL', rawMaterialId: fabOk._id, transactionType: 'INBOUND_RECEIPT', referenceModel: 'MaterialTicket', referenceId: matTicket._id, quantityChange: 50, onHandBefore: 70, onHandAfter: 120, performedByUserId: manager._id },
    { transactionCode: `TXR2-${uid()}`, warehouseType: 'RAW_MATERIAL', itemType: 'RAW_MATERIAL', rawMaterialId: fabOk._id, transactionType: 'OUTBOUND_ISSUE_CUTTING', referenceModel: 'MaterialTicket', referenceId: matTicket._id, quantityChange: -20, onHandBefore: 120, onHandAfter: 100, performedByUserId: manager._id },
    { transactionCode: `TXR3-${uid()}`, warehouseType: 'FINISHED_GOODS', itemType: 'FINISHED_SKU', skuId: skuStopped._id, transactionType: 'MANUAL_INBOUND', referenceModel: 'Sku', referenceId: skuStopped._id, quantityChange: 4, onHandBefore: 0, onHandAfter: 4, performedByUserId: manager._id },
  ]);

  // 3. Direct buildWarehouseSnapshot verification
  const snap = await buildWarehouseSnapshot(validRange);
  assert.equal(snap.schema, REPORT_SCHEMA);
  assert.equal(snap.finishedGoods.attention.groups.overReserved.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.belowSafety.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.aging.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.stoppedWithStock.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.draftWithStock.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.defective.length, 1);
  assert.equal(snap.finishedGoods.attention.groups.unlabeled.length, 1);
  assert.equal(snap.finishedGoods.returns.inspections, 2);
  assert.equal(snap.finishedGoods.returns.restocked, 1);
  assert.equal(snap.finishedGoods.returns.defective, 3);

  assert.equal(snap.materials.overview.stockStatus.OK, 1);
  assert.equal(snap.materials.overview.stockStatus.LOW, 1);
  assert.equal(snap.materials.overview.stockStatus.OUT, 1);
  assert.equal(snap.materials.attention.outOfStock.length, 1);
  assert.equal(snap.materials.attention.belowSafety.length, 1);
  assert.equal(snap.materials.attention.aging.length, 2);
  assert.ok(snap.materials.attention.pendingPutaway.length >= 3);
  assert.equal(snap.materials.attention.pendingCheckOrDefect.length, 3);
  assert.equal(snap.materials.cutting.lines, 1);
  assert.ok(snap.materials.byLocation.length >= 1);

  assert.equal(snap.common.locations.unplacedFinishedUnits, 1);
  assert.equal(snap.common.stocktake.notCounted, 1);
  assert.equal(snap.common.stocktake.matched, 1);
  assert.equal(snap.common.stocktake.over, 1);
  assert.equal(snap.common.stocktake.short, 1);
  assert.equal(snap.common.stocktake.overValue, 600000);
  assert.equal(snap.common.stocktake.shortValue, -450000);
  assert.ok(snap.common.movements.length >= 3);
  assert.ok(fgMaint && fgLocked && fgInact && fabLow);

  // 4. warehouseReport.service.js CRUD, refresh, submit, seal & lock guards
  await assert.rejects(() => getWarehouseReport('bad-id'), { code: 'INVALID_REPORT_ID', status: 400 });
  await assert.rejects(() => getWarehouseReport(oid()), { code: 'REPORT_NOT_FOUND', status: 404 });

  await assert.rejects(() => createWarehouseReport({
    periodStart: weekAgoStr, periodEnd: todayStr, comments: ['not-an-object'],
  }, manager), { code: 'INVALID_COMMENTS', status: 400 });
  await assert.rejects(() => createWarehouseReport({
    periodStart: weekAgoStr, periodEnd: todayStr, comments: { finishedGoods: 'a'.repeat(2001) },
  }, manager), { code: 'INVALID_COMMENTS', status: 400 });

  const draftRep = await createWarehouseReport({
    periodStart: weekAgoStr, periodEnd: todayStr,
    comments: { finishedGoods: 'Cần bổ sung tồn', materials: 'Vải ổn', common: 'Kiểm kê xong' },
  }, manager);
  assert.equal(draftRep.status, 'DRAFT');
  assert.ok(draftRep.code.startsWith('BCK-'));
  assert.ok(draftRep.summary.includes('Thành phẩm'));

  const repList = await listWarehouseReports();
  assert.equal(repList.items.length, 1);
  const fetched = await getWarehouseReport(draftRep.id);
  assert.equal(fetched.content.comments.finishedGoods, 'Cần bổ sung tồn');

  // saveWarehouseReportDraft & refreshWarehouseReport (both keeping period and changing period)
  const savedDraft = await saveWarehouseReportDraft(draftRep.id, { comments: { finishedGoods: 'Nhận xét V2' } });
  assert.equal(savedDraft.content.comments.finishedGoods, 'Nhận xét V2');

  const refreshedSame = await refreshWarehouseReport(draftRep.id, {});
  assert.equal(refreshedSame.content.comments.finishedGoods, 'Nhận xét V2');
  const refreshedNew = await refreshWarehouseReport(draftRep.id, { periodStart: todayStr, periodEnd: todayStr, comments: { common: 'Đã làm mới' } });
  assert.equal(refreshedNew.content.comments.common, 'Đã làm mới');

  // REPORT_EMPTY guard when schema missing
  const emptyRep = await ManagerReport.create({
    code: `BCK-EMPTY-${uid()}`, reportType: 'INVENTORY', title: 'Trống', status: 'DRAFT', content: {},
  });
  await assert.rejects(() => submitWarehouseReport(emptyRep._id, {}, manager), { code: 'REPORT_EMPTY', status: 409 });
  await deleteWarehouseReportDraft(emptyRep._id);
  await assert.rejects(() => getWarehouseReport(emptyRep._id), { code: 'REPORT_NOT_FOUND', status: 404 });

  // Submit locks report permanently & seals SHA-256 hash
  const submitted = await submitWarehouseReport(draftRep.id, { comments: { finishedGoods: 'Chốt gửi Owner' } }, manager);
  assert.equal(submitted.status, 'SUBMITTED');
  assert.equal(submitted.content.seal.hash.length, 64);
  assert.equal(submitted.content.seal.sealedBy, manager.fullName);

  // All mutations on SUBMITTED report throw REPORT_LOCKED (409)
  await assert.rejects(() => saveWarehouseReportDraft(draftRep.id, { comments: {} }), { code: 'REPORT_LOCKED', status: 409 });
  await assert.rejects(() => refreshWarehouseReport(draftRep.id, {}), { code: 'REPORT_LOCKED', status: 409 });
  await assert.rejects(() => submitWarehouseReport(draftRep.id, {}, manager), { code: 'REPORT_LOCKED', status: 409 });
  await assert.rejects(() => deleteWarehouseReportDraft(draftRep.id), { code: 'REPORT_LOCKED', status: 409 });
});

// ============================================================================
// TC-WM-24: managerDashboard.service.js - getManagerDashboard (all 5 blocks & periods)
// ============================================================================
test('TC-WM-24: managerDashboard.service - getManagerDashboard across periods (today, 7d, 30d, fallback) & all 5 blocks', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'NV A' });
  const seller = await createUser('SELLER');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const supplier = await createSupplier();

  // Baseline empty DB run covers empty unallocatedReceipts & fallback invalid period -> 'today'
  const emptyDash = await getManagerDashboard('invalid_period');
  assert.equal(emptyDash.period, 'today');
  assert.equal(emptyDash.approvals.find((a) => a.key === 'UNALLOCATED').count, 0);
  assert.equal(emptyDash.flow.putaway.placedPercent, 100);

  // Seed comprehensive data for all 5 blocks
  const now = new Date();
  const fgBin = await createLocation({ locationCode: 'B-01-T1-O01', warehouseType: 'FINISHED_GOODS', zoneCode: 'B', maxCapacity: 100, currentOccupancy: 30, plannedReservedQty: 10, layoutBin: true });
  const rawBin = await createLocation({ locationCode: 'A-01-T1-O01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', maxCapacity: 200, currentOccupancy: 50, layoutBin: true });
  const staging = await createLocation({ locationCode: 'FG-UNPLACED', warehouseType: 'FINISHED_GOODS', layoutBin: false, isSystemUnplaced: true });

  await WarehouseLayout.create({
    warehouseType: 'FINISHED_GOODS', activeVersion: 1,
    active: {
      nearFullThreshold: 0.8,
      zones: [
        { code: 'A', name: 'Khu NPL', type: 'STORAGE', warehouseType: 'RAW_MATERIAL', status: 'ACTIVE' },
        { code: 'B', name: 'Khu TP', type: 'STORAGE', warehouseType: 'FINISHED_GOODS', status: 'ACTIVE' },
        { code: 'Z', name: 'Khu Rỗng', type: 'STORAGE', warehouseType: 'FINISHED_GOODS', status: 'ACTIVE' },
      ],
      racks: [], bins: [],
    },
  });

  const { product, sku: lowSku } = await createProductAndSku({ onHandQty: 3, reservedQty: 1, safetyStockThreshold: 10 });
  await createProductAndSku({ skuIsActive: false, discontinuedAt: new Date(), onHandQty: 5 });
  const lowMat = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER', onHandQty: 5, reservedQty: 1, pendingPutawayQty: 1, safetyStockThreshold: 20 });

  // Block A queues
  await FinishedGoodsTicket.create([
    { ticketCode: `MD-IN-${uid()}`, ticketType: 'INBOUND_FROM_SEWING', status: 'READY_TO_CONFIRM', items: [{ skuId: lowSku._id, skuBarcode: lowSku.skuBarcode, designatedFifoLocationId: fgBin._id, expectedQty: 3 }] },
    { ticketCode: `MD-DF-${uid()}`, ticketType: 'DEFECT_QUARANTINE_INBOUND', status: 'READY_TO_CONFIRM', items: [{ skuId: lowSku._id, skuBarcode: lowSku.skuBarcode, designatedFifoLocationId: fgBin._id, expectedQty: 1 }] },
  ]);
  await MaterialTicket.create([
    { ticketCode: `MD-OUTR-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'WAITING_SCAN', createdByManagerId: manager._id },
    { ticketCode: `MD-OUTS-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'PICKING', createdByManagerId: manager._id, assignedStaffId: staff._id },
    { ticketCode: `MD-MP-${uid()}`, ticketType: 'INBOUND_FROM_SUPPLIER', status: 'COMPLETED', createdByManagerId: manager._id, putawayEvents: [{ key: 'mp1', barcode: 'R1', quantity: 10, at: now, byUserId: staff._id }] },
  ]);
  await StocktakeSession.create([
    { sessionCode: `MD-ST1-${uid()}`, warehouseType: 'FINISHED_GOODS', status: 'VARIANCE_REVIEW', createdByManagerId: manager._id },
    { sessionCode: `MD-ST2-${uid()}`, warehouseType: 'RAW_MATERIAL', status: 'APPROVED_PENDING_ADJUSTMENT', createdByManagerId: manager._id },
  ]);

  const rcp = await FinishedGoodsBulkDocument.create({
    documentCode: `MD-NK-${uid()}`, direction: 'IN', status: 'COMPLETED', totalQuantity: 4, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: lowSku._id, quantity: 4 }],
  });
  const alloc = await PutawayAllocation.create({
    allocationCode: `MD-PB-${uid()}`, sourceReceiptId: rcp._id, status: 'CONFIRMED', createdByUserId: manager._id,
    lines: [{ skuId: lowSku._id, targetLocationId: fgBin._id, allocatedQuantity: 2, placedQuantity: 1 }],
  });
  const u1 = await ProductUnit.create({ barcode: `MD-U1-${uid()}`, barcodeFormat: 'CODE_128', skuId: lowSku._id, warehouseId: staging._id, receivingDocumentId: rcp._id, inventoryStatus: 'AVAILABLE' });
  await ProductUnit.create({ barcode: `MD-U2-${uid()}`, barcodeFormat: 'CODE_128', skuId: lowSku._id, warehouseId: staging._id, receivingDocumentId: rcp._id, inventoryStatus: 'AVAILABLE' });
  await ProductUnit.create({ barcode: `MD-DFU-${uid()}`, barcodeFormat: 'CODE_128', skuId: lowSku._id, warehouseId: fgBin._id, inventoryStatus: 'DEFECTIVE' });
  await PutawayIncident.create({ allocationId: alloc._id, lineId: alloc.lines[0].lineId, reason: 'Tem mờ', reportedByUserId: staff._id, status: 'OPEN' });
  await PutawayScanEvent.create({ requestId: `MD-EV-${uid()}`, allocationId: alloc._id, lineId: alloc.lines[0].lineId, productUnitId: u1._id, barcode: u1.barcode, sourceLocationId: staging._id, targetLocationId: fgBin._id, actorId: staff._id, createdAt: now });

  // Block B flow: plans, inventory transactions, orders
  await MaterialInboundPlan.create([
    { planCode: `PL1-${uid()}`, supplierId: supplier._id, scheduledDeliveryDate: now, status: 'VERIFIED_MATCHED', createdByAccountantId: accountant._id },
    { planCode: `PL2-${uid()}`, supplierId: supplier._id, scheduledDeliveryDate: now, status: 'SCHEDULED', createdByAccountantId: accountant._id },
  ]);
  await InventoryTransaction.create([
    { transactionCode: `MD-TX1-${uid()}`, warehouseType: 'FINISHED_GOODS', itemType: 'FINISHED_SKU', skuId: lowSku._id, transactionType: 'MANUAL_INBOUND', referenceModel: 'FinishedGoodsBulkDocument', referenceId: rcp._id, quantityChange: 4, onHandBefore: 0, onHandAfter: 4, performedByUserId: manager._id },
    { transactionCode: `MD-TX2-${uid()}`, warehouseType: 'DEFECT_QUARANTINE', itemType: 'FINISHED_SKU', skuId: lowSku._id, transactionType: 'DEFECT_QUARANTINE', referenceModel: 'FinishedGoodsBulkDocument', referenceId: rcp._id, quantityChange: 1, onHandBefore: 4, onHandAfter: 4, performedByUserId: manager._id },
  ]);
  await createSalesOrderDoc({ sellerId: seller._id, sku: lowSku, status: 'CONFIRMED_RESERVED' });
  await createSalesOrderDoc({ sellerId: seller._id, sku: lowSku, status: 'PACKED', extra: { warehouseFulfillment: { packedByStaffId: staff._id, packedAt: now } } });
  await createSalesOrderDoc({ sellerId: seller._id, sku: lowSku, status: 'HANDED_OVER_CARRIER', extra: { warehouseFulfillment: { handedOverByStaffId: staff._id, handedOverAt: now } } });

  const dash7d = await getManagerDashboard('7d', now);
  assert.equal(dash7d.period, '7d');
  const byKey = new Map(dash7d.approvals.map((a) => [a.key, a]));
  assert.equal(byKey.get('FINISHED_INBOUND').count, 1);
  assert.equal(byKey.get('DEFECT_INBOUND').count, 1);
  assert.equal(byKey.get('OUTBOUND_REQUEST').count, 1);
  assert.equal(byKey.get('UNALLOCATED').count, 1); // 2 units in staging - 1 remaining allocated = 1
  assert.equal(byKey.get('STOCKTAKE_REVIEW').count, 1);
  assert.equal(byKey.get('STOCKTAKE_ADJUST').count, 1);
  assert.equal(byKey.get('INCIDENT').count, 1);

  assert.equal(dash7d.flow.materialPlans.total, 2);
  assert.equal(dash7d.flow.materialPlans.received, 1);
  assert.equal(dash7d.flow.finishedReceived, 4);
  assert.equal(dash7d.flow.defectReceived, 1);
  assert.equal(dash7d.flow.putaway.allocated, 2);
  assert.equal(dash7d.flow.putaway.remaining, 1);
  assert.equal(dash7d.flow.putaway.placedPercent, 50);
  assert.equal(dash7d.flow.putaway.placedInPeriod, 1);
  assert.equal(dash7d.flow.orders.waitingPack, 1);
  assert.equal(dash7d.flow.orders.waitingHandover, 1);
  assert.equal(dash7d.flow.orders.handedOver, 1);

  assert.equal(dash7d.health.lowSkus.count, 1);
  assert.equal(dash7d.health.lowMaterials.count, 1);
  assert.equal(dash7d.health.defectiveUnits, 1);
  assert.equal(dash7d.health.discontinuedWithStock, 1);

  const zA = dash7d.zones.find((z) => z.code === 'A');
  const zB = dash7d.zones.find((z) => z.code === 'B');
  const zEmpty = dash7d.zones.find((z) => z.code === 'Z');
  assert.equal(zA.basis, 'BIN');
  assert.equal(zA.percent, 100);
  assert.equal(zB.basis, 'PIECE');
  assert.equal(zB.percent, 40);
  assert.equal(zEmpty.percent, 0);

  assert.equal(dash7d.team.length, 1);
  assert.equal(dash7d.team[0].putawayUnits, 1);
  assert.equal(dash7d.team[0].materialPutaways, 1);
  assert.equal(dash7d.team[0].packedOrders, 1);
  assert.equal(dash7d.team[0].handedOverOrders, 1);
  assert.equal(dash7d.team[0].openOutbound, 1);
  assert.ok(rawBin && lowMat);

  // Also test '30d' period option
  const dash30d = await getManagerDashboard('30d', now);
  assert.equal(dash30d.period, '30d');
});

// ============================================================================
// TC-WM-25: staffDashboard.service.js - getStaffDashboard (pending, priorityTasks, myToday/byDay, attention)
// ============================================================================
test('TC-WM-25: staffDashboard.service - getStaffDashboard (pending queues, priorityTasks top 8, myToday/byDay & attention)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF', { fullName: 'NV Dashboard' });
  const seller = await createUser('SELLER');
  const { product, sku } = await createProductAndSku({ onHandQty: 20 });

  // Choose a fixed Wednesday 15:00 VN time (08:00 UTC) so "Monday earlier this week" and "today" are always in the same week!
  const wednesdayNow = new Date('2026-11-18T08:00:00.000Z');
  const mondaySameWeek = new Date('2026-11-16T04:00:00.000Z');
  const earlierToday = new Date('2026-11-18T03:00:00.000Z');

  const fgBin = await createLocation({ locationCode: 'B-S1-T1-O01', layoutBin: true });
  const staging = await createLocation({ locationCode: 'FG-UNPLACED', layoutBin: false, isSystemUnplaced: true });
  const rawRecLoc = await createLocation({ locationCode: 'A-SREC-01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', layoutBin: false });
  const rawShelf = await createLocation({ locationCode: 'A-S1-T1-O01', warehouseType: 'RAW_MATERIAL', zoneCode: 'A', capacityUnit: 'METER', layoutBin: true });
  const fab = await createRawMaterial({ materialType: 'FABRIC', unit: 'METER' });

  // 1. Confirmed PutawayAllocations (1 with remaining=3, 1 already completed remaining=0)
  const rcp = await FinishedGoodsBulkDocument.create({
    documentCode: `SD-NK-${uid()}`, direction: 'IN', status: 'COMPLETED', totalQuantity: 5, createdByUserId: manager._id,
    items: [{ productId: product._id, skuId: sku._id, quantity: 5 }],
  });
  const allocOpen = await PutawayAllocation.create({
    allocationCode: `SD-PB1-${uid()}`, sourceReceiptId: rcp._id, status: 'CONFIRMED', createdByUserId: manager._id,
    confirmedAt: new Date(wednesdayNow.getTime() - 5 * 3600_000),
    lines: [{ skuId: sku._id, targetLocationId: fgBin._id, allocatedQuantity: 4, placedQuantity: 1 }],
  });
  await PutawayAllocation.create({
    allocationCode: `SD-PB2-${uid()}`, sourceReceiptId: rcp._id, status: 'CONFIRMED', createdByUserId: manager._id,
    lines: [{ skuId: sku._id, targetLocationId: fgBin._id, allocatedQuantity: 1, placedQuantity: 1 }],
  });

  // 2. Material putaway task (QC_PASSED roll) & material putawayEvents for myToday/byDay
  const matRcp = await MaterialTicket.create({
    ticketCode: `SD-PNM-${uid()}`, ticketType: 'INBOUND_FROM_SUPPLIER', status: 'COMPLETED',
    createdByManagerId: manager._id, receivingLocationId: rawRecLoc._id,
    putawayEvents: [
      { key: 'ev-mon', barcode: 'R-M1', quantity: 10, at: mondaySameWeek, byUserId: staff._id },
      { key: 'ev-wed', barcode: 'R-M2', quantity: 15, at: earlierToday, byUserId: staff._id },
    ],
  });
  await FabricRoll.create({
    rollBarcode: `SD-ROLL-${uid()}`, rawMaterialId: fab._id, inboundTicketId: matRcp._id, locationId: rawShelf._id,
    initialLengthMeters: 30, currentLengthMeters: 30, fifoInboundTimestamp: mondaySameWeek, status: 'QC_PASSED',
  });

  // 3. Material outbound tickets (WAITING_PICKING & PICKING)
  for (let i = 0; i < 6; i += 1) {
    await MaterialTicket.create({
      ticketCode: `SD-MO-${i}-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING',
      status: i < 3 ? 'WAITING_PICKING' : 'PICKING',
      createdByManagerId: manager._id, assignedStaffId: staff._id, assignedStaffName: staff.fullName,
      department: 'Xưởng cắt', recipient: 'Tổ 1', purpose: 'Cắt lô',
      assignedAt: new Date(wednesdayNow.getTime() - (10 - i) * 3600_000),
      lines: [{ rawMaterialId: fab._id, quantity: 10 }],
    });
  }

  // 4. Packing orders (with waybillCode & statusHistory vs without waybillCode excluded) + PACKED + HANDED_OVER
  await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'CONFIRMED_RESERVED',
    extra: {
      warehouseFulfillment: { waybillCode: 'GHN-PACK-1' },
      statusHistory: [{ from: 'PENDING', to: 'CONFIRMED_RESERVED', at: new Date(wednesdayNow.getTime() - 12 * 3600_000) }],
    },
  });
  await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'PICKING',
    extra: { warehouseFulfillment: { waybillCode: 'GHN-PACK-2' } }, // no statusHistory -> falls back to createdAt
  });
  await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'CONFIRMED_RESERVED',
    extra: { warehouseFulfillment: { waybillCode: '' } }, // no waybill -> excluded from packing queue
  });
  await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'PACKED',
    extra: { warehouseFulfillment: { packedByStaffId: staff._id, packedAt: earlierToday } },
  });
  await createSalesOrderDoc({
    sellerId: seller._id, sku, status: 'HANDED_OVER_CARRIER',
    extra: { warehouseFulfillment: { packedByStaffId: staff._id, packedAt: mondaySameWeek, handedOverByStaffId: staff._id, handedOverAt: earlierToday } },
  });

  // 5. PutawayScanEvents (1 on Monday, 1 today), open PutawayIncident, FinishedGoodsBulkDocument OUT
  const u1 = await ProductUnit.create({ barcode: `SD-U1-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: fgBin._id, inventoryStatus: 'AVAILABLE' });
  const u2 = await ProductUnit.create({ barcode: `SD-U2-${uid()}`, barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: fgBin._id, inventoryStatus: 'AVAILABLE' });
  await PutawayScanEvent.create([
    { requestId: `SD-EV1-${uid()}`, allocationId: allocOpen._id, lineId: allocOpen.lines[0].lineId, productUnitId: u1._id, barcode: u1.barcode, sourceLocationId: staging._id, targetLocationId: fgBin._id, actorId: staff._id, createdAt: mondaySameWeek },
    { requestId: `SD-EV2-${uid()}`, allocationId: allocOpen._id, lineId: allocOpen.lines[0].lineId, productUnitId: u2._id, barcode: u2.barcode, sourceLocationId: staging._id, targetLocationId: fgBin._id, actorId: staff._id, createdAt: earlierToday },
  ]);
  await PutawayIncident.create({ allocationId: allocOpen._id, lineId: allocOpen.lines[0].lineId, reason: 'Kệ đầy', reportedByUserId: staff._id, status: 'OPEN' });
  await FinishedGoodsBulkDocument.create([
    { documentCode: `SD-FO1-${uid()}`, direction: 'OUT', status: 'WAITING_PICKING', recipient: 'Shop 1', note: 'Gấp', totalQuantity: 5, createdByUserId: manager._id, items: [{ productId: product._id, skuId: sku._id, quantity: 5, scannedQty: 0 }] },
    { documentCode: `SD-FO2-${uid()}`, direction: 'OUT', status: 'PICKING', recipient: 'Shop 2', totalQuantity: 4, createdByUserId: manager._id, items: [{ productId: product._id, skuId: sku._id, quantity: 4, scannedQty: 2 }] },
  ]);

  const dash = await getStaffDashboard(staff, wednesdayNow);
  assert.equal(dash.pending.putaway.finishedUnits, 3);
  assert.equal(dash.pending.putaway.materialItems, 1);
  assert.ok(dash.pending.putaway.oldestAt);
  assert.equal(dash.pending.outbound.waiting, 3);
  assert.equal(dash.pending.outbound.picking, 3);
  assert.equal(dash.pending.packing.orders, 2);
  assert.equal(dash.pending.handover.orders, 1);

  // priorityTasks capped at 8, oldest waitingSince first (PACKING from 12h ago is #1)
  assert.equal(dash.priorityTasks.length, 8);
  assert.equal(dash.priorityTasks[0].type, 'PACKING');

  // myToday counts only Wednesday events, while byDay has Monday (index 0) and Wednesday (index 2)
  assert.equal(dash.myToday.putawayUnits, 1);
  assert.equal(dash.myToday.materialPutaways, 1);
  assert.equal(dash.myToday.packedOrders, 1);
  assert.equal(dash.myToday.handedOverOrders, 1);
  assert.equal(dash.myToday.byDay.length, 7);
  assert.equal(dash.myToday.byDay[0].putaway, 1);          // Monday
  assert.equal(dash.myToday.byDay[0].materialPutaway, 1);  // Monday
  assert.equal(dash.myToday.byDay[0].packed, 1);           // Monday
  assert.equal(dash.myToday.byDay[2].putaway, 1);          // Wednesday
  assert.equal(dash.myToday.byDay[2].materialPutaway, 1);  // Wednesday
  assert.equal(dash.myToday.byDay[2].packed, 1);           // Wednesday
  assert.equal(dash.myToday.byDay[2].handedOver, 1);       // Wednesday

  // attention: openIncidents, materialOutbound (capped at 5), finishedOutbound
  assert.equal(dash.attention.openIncidents, 1);
  assert.equal(dash.attention.materialOutbound.orders.length, 5);
  assert.equal(dash.attention.finishedOutbound.waiting, 1);
  assert.equal(dash.attention.finishedOutbound.picking, 1);
  assert.equal(dash.attention.finishedOutbound.orders.find((o) => o.status === 'PICKING').scannedQuantity, 2);
});
