/*
 * File: garmentTechnical.unit.test.mjs
 * Description: Comprehensive Node.js built-in service unit tests for the Garment Technical & Return Inspection cluster:
 *   1. returnInspection.service.js
 *   2. returnInspectionVideo.service.js
 *   3. inboundVerification.service.js
 *   4. rawMaterials.service.js
 *   5. remnantReturn.service.js
 *   6. lotManagement.service.js
 *   7. remnantRecovery.service.js
 *   8. stocktakeExecution.service.js
 *   9. finishedInspection.service.js
 *  10. garmentDashboard.service.js
 * Uses MongoMemoryReplSet so MongoDB transactions (session.withTransaction) run natively.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PassThrough, Readable, Writable } from 'node:stream';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { v2 as cloudinary } from 'cloudinary';

import Role from '../src/models/Role.model.js';
import User from '../src/models/User.model.js';
import Customer from '../src/models/Customer.model.js';
import Product from '../src/models/Product.model.js';
import Sku from '../src/models/Sku.model.js';
import ProductUnit from '../src/models/ProductUnit.js';
import SalesOrder from '../src/models/SalesOrder.model.js';
import ReturnRequest from '../src/models/ReturnRequest.model.js';
import ReturnInspection from '../src/models/ReturnInspection.model.js';
import FinishedGoodsTicket from '../src/models/FinishedGoodsTicket.model.js';
import WarehouseLocation from '../src/models/WarehouseLocation.model.js';
import CounterSequence from '../src/models/CounterSequence.model.js';
import Supplier from '../src/models/Supplier.model.js';
import SupplierContract from '../src/models/SupplierContract.model.js';
import RawMaterial from '../src/models/RawMaterial.model.js';
import MaterialCategory from '../src/models/MaterialCategory.model.js';
import MaterialInboundPlan from '../src/models/MaterialInboundPlan.model.js';
import MaterialTicket from '../src/models/MaterialTicket.model.js';
import FabricRoll from '../src/models/FabricRoll.model.js';
import MaterialStockLot from '../src/models/MaterialStockLot.model.js';
import GarmentLot from '../src/models/GarmentLot.model.js';
import RemnantRecoveryRequest from '../src/models/RemnantRecoveryRequest.model.js';
import InventoryTransaction from '../src/models/InventoryTransaction.model.js';
import StocktakeSession from '../src/models/StocktakeSession.model.js';
import StocktakeRecord from '../src/models/StocktakeRecord.model.js';
import SystemSetting from '../src/models/SystemSetting.model.js';
import Notification from '../src/models/Notification.model.js';
import SystemLog from '../src/models/SystemLog.model.js';

// 1. Return Inspection Service
import {
  ALLOWED_RETURN_SCAN_STATUSES,
  computeOrderReturnOutcome,
  lookupOrderByCode,
  getRecentReturnableOrders,
  submitReturnInspection,
  listReturnInspections,
  createReturnInboundTicket,
  openReturnInspectionSession,
  scanReturnUnitBarcode,
  removeReturnScannedUnit,
  finishReturnRecordingSession,
  cancelReturnInspectionSession,
  finalizeReturnInspectionsAndRequestInbound,
} from '../src/modules/garment-technical/return-inspection/returnInspection.service.js';

// 2. Return Inspection Video Service
import {
  MAX_RETURN_VIDEO_BYTES,
  ReturnVideoError,
  syncReturnInspectionVideo,
  uploadReturnInspectionVideo,
  streamReturnInspectionVideo,
} from '../src/modules/garment-technical/return-inspection/returnInspectionVideo.service.js';

// 3. Inbound Verification Service
import {
  getInboundVerificationOptions,
  listInboundPlans,
  getInboundPlanDetails,
  verifyInboundPlan,
  listInboundRequests,
  createDirectInboundRequest,
} from '../src/modules/garment-technical/inbound-verification/inboundVerification.service.js';

// 4. Raw Materials Service
import {
  DEFAULT_CATEGORIES,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  listRawMaterials,
  getRawMaterialById,
  toMaterialInitialsPrefix,
  previewRawMaterialCode,
  createRawMaterial,
  updateRawMaterial,
  toggleRawMaterialStatus,
  getRawMaterialMeta,
} from '../src/modules/garment-technical/raw-materials/rawMaterials.service.js';

// 5. Remnant Return Service
import {
  syncOutboundRemnantStatus,
  lookupRemnantSources,
  submitRemnantReturn,
  submitMergedRemnantReturn,
  listRemnantReturns,
  reportRemnantDiscrepancy,
  closeRemnantReturn,
  confirmRemnantReturn,
} from '../src/modules/garment-technical/remnant-recovery/remnantReturn.service.js';

// 6. Lot Management Service
import {
  buildLotQrValue,
  generateNextLotCode,
  getLotFormOptions,
  listGarmentLots,
  getGarmentLotById,
  createGarmentLot,
  updateGarmentLot,
  deleteGarmentLot,
  sendLotsToWarehouse,
} from '../src/modules/garment-technical/lot-management/lotManagement.service.js';

// 7. Remnant Recovery Service
import {
  getSystemThreshold,
  getOutboundOptions,
  createOutboundRequest,
  listGarmentOutboundRequests,
  getOutboundRequestDetail,
  listIssuedRollsForCutting,
  recordCuttingAndRemnant,
  listRemnantRecoveryHistory,
} from '../src/modules/garment-technical/remnant-recovery/remnantRecovery.service.js';

// 8. Stocktake Execution Service
import {
  listAssignedSessions,
  getSessionDetails,
  verifyShelfLocation,
  recordScannedItem,
  updateRecordQty,
  submitSessionCompletion,
} from '../src/modules/garment-technical/stocktake-execution/stocktakeExecution.service.js';

// 9. Finished Inspection Service
import {
  getFinishedInspectionOptions,
  listFinishedGoodsTickets,
  getFinishedGoodsTicketDetails,
  createFinishedGoodsInboundTicket,
} from '../src/modules/garment-technical/finished-inspection/finishedInspection.service.js';

// 10. Garment Dashboard Service
import {
  getGarmentDashboardSummary,
} from '../src/modules/garment-technical/dashboard/garmentDashboard.service.js';

let replSet;

const uid = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
const flushAsyncNotifications = () => new Promise((resolve) => setTimeout(resolve, 35));

// ============================================================================
// SHARED FIXTURE HELPERS
// ============================================================================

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
  });
}

async function createCustomer(overrides = {}) {
  const tag = uid();
  return Customer.create({
    customerCode: overrides.customerCode || `KH-${tag}`,
    fullName: overrides.fullName || `Khách hàng ${tag}`,
    phone: overrides.phone || `090${Math.floor(1000000 + Math.random() * 8999999)}`,
    email: overrides.email || `kh-${tag}@test.local`,
  });
}

async function createLocation(overrides = {}) {
  const tag = uid();
  const warehouseType = overrides.warehouseType || 'FINISHED_GOODS';
  const locationCode = overrides.locationCode || `${warehouseType === 'RAW_MATERIAL' ? 'RM' : 'FG'}-${tag}`;
  return WarehouseLocation.create({
    locationCode,
    barcode: overrides.barcode || `LOC-${locationCode}`,
    warehouseType,
    zoneCode: overrides.zoneCode || (warehouseType === 'RAW_MATERIAL' ? 'A' : 'B'),
    rackCode: overrides.rackCode || 'K1',
    rackName: overrides.rackName || 'Kệ tiêu chuẩn',
    shelfCode: overrides.shelfCode || 'T1-O1',
    maxCapacity: overrides.maxCapacity ?? 1000,
    capacityUnit: overrides.capacityUnit ?? (warehouseType === 'RAW_MATERIAL' ? 'METER' : 'PIECE'),
    currentOccupancy: overrides.currentOccupancy ?? 0,
    status: overrides.status || 'ACTIVE',
    isFrozenForStocktake: overrides.isFrozenForStocktake ?? false,
    layoutBin: overrides.layoutBin ?? true,
    floorNo: overrides.floorNo ?? 1,
    binNo: overrides.binNo ?? 1,
  });
}

async function createProductAndSku(overrides = {}) {
  const tag = uid();
  const product = overrides.product || await Product.create({
    productCode: `PRD-${tag}`,
    productName: overrides.productName || `Áo Sơ Mi ${tag}`,
    category: overrides.productCategory || 'SHIRT',
    basePrice: overrides.basePrice ?? 350000,
    isActive: overrides.productActive ?? true,
  });
  const skuCode = overrides.skuCode || `SKU-${tag}`;
  const sku = await Sku.create({
    skuCode,
    skuBarcode: overrides.skuBarcode || `BC-${skuCode}`,
    productId: product._id,
    styleName: overrides.styleName || product.productName,
    color: overrides.color || 'Trắng',
    size: overrides.size || 'M',
    retailPrice: overrides.retailPrice ?? 350000,
    unitCogs: overrides.unitCogs ?? 150000,
    onHandQty: overrides.onHandQty ?? 20,
    isActive: overrides.skuActive ?? true,
  });
  return { product, sku };
}

async function createSalesOrder({ customer, seller, sku, status = 'RETURN_REQUESTED', qty = 2, extra = {} }) {
  const tag = uid();
  const subtotal = qty * (sku.retailPrice || 350000);
  return SalesOrder.create({
    orderCode: extra.orderCode || `ORD-${tag}`,
    customerId: customer._id,
    sellerId: seller._id,
    status,
    shippingRecipient: extra.shippingRecipient || {
      name: customer.fullName,
      phone: customer.phone,
      address: '123 Đường Lê Lợi, Hà Nội',
    },
    items: extra.items || [
      {
        skuId: sku._id,
        skuCode: sku.skuCode,
        skuBarcode: sku.skuBarcode,
        productName: sku.styleName,
        color: sku.color,
        size: sku.size,
        orderedQty: qty,
        unitSalePrice: sku.retailPrice,
        unitCogsSnapshot: sku.unitCogs,
      },
    ],
    financialSummary: {
      itemsSubtotal: subtotal,
      shippingFee: 20000,
      discountAmount: 0,
      totalOrderAmount: subtotal + 20000,
      expectedCodAmount: subtotal + 20000,
    },
    warehouseFulfillment: extra.warehouseFulfillment || {
      waybillCode: `GHN-${tag}`,
    },
    sourceDetails: extra.sourceDetails || {
      sourceType: 'FANPAGE',
      externalOrderCode: `EXT-${tag}`,
      externalTrackingCode: `TRK-${tag}`,
    },
    qr: extra.qr,
  });
}

async function createSupplier(overrides = {}) {
  const tag = uid();
  return Supplier.create({
    supplierCode: overrides.supplierCode || `NCC-${tag}`,
    supplierName: overrides.supplierName || `Công ty Vải ${tag}`,
    phone: overrides.phone || '0901234567',
    contactName: overrides.contactName || 'Anh Minh',
    isActive: overrides.isActive ?? true,
  });
}

async function createRawMaterialDoc(overrides = {}) {
  const tag = uid();
  const isAux = overrides.materialType === 'AUXILIARY';
  return RawMaterial.create({
    materialCode: overrides.materialCode || `${isAux ? 'PL' : 'CV'}-${tag}`,
    materialName: overrides.materialName || (isAux ? `Cúc áo ${tag}` : `Vải Cotton ${tag}`),
    materialType: overrides.materialType || 'FABRIC',
    category: overrides.category || (isAux ? 'BUTTON' : 'FABRIC_ROLL'),
    unit: overrides.unit || (isAux ? 'PIECE' : 'METER'),
    color: overrides.color || 'Trắng',
    widthCm: isAux ? undefined : (overrides.widthCm ?? 150),
    gsm: isAux ? undefined : (overrides.gsm ?? 200),
    unitCost: overrides.unitCost ?? (isAux ? 1000 : 85000),
    onHandQty: overrides.onHandQty ?? 0,
    pendingPutawayQty: overrides.pendingPutawayQty ?? 0,
    reservedQty: overrides.reservedQty ?? 0,
    safetyStockThreshold: overrides.safetyStockThreshold ?? 10,
    fifoAgingThresholdDays: overrides.fifoAgingThresholdDays ?? 90,
    supplierId: overrides.supplierId ?? null,
    isActive: overrides.isActive ?? true,
  });
}

async function withCloudinaryMock(overrides, fn) {
  const origEnv = {
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
  };
  const origConfig = cloudinary.config;
  const origResource = cloudinary.api.resource;
  const origUploadChunked = cloudinary.uploader.upload_chunked_stream;
  const origDestroy = cloudinary.uploader.destroy;
  const origUrl = cloudinary.url;
  const origFetch = globalThis.fetch;

  if (overrides.clearEnv) {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
  } else {
    process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
    process.env.CLOUDINARY_API_KEY = 'test-key';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';
  }

  cloudinary.config = () => ({});
  if (overrides.resource) cloudinary.api.resource = overrides.resource;
  if (overrides.upload_chunked_stream) cloudinary.uploader.upload_chunked_stream = overrides.upload_chunked_stream;
  if (overrides.destroy) cloudinary.uploader.destroy = overrides.destroy;
  if (overrides.url) cloudinary.url = overrides.url;
  if (overrides.fetch) globalThis.fetch = overrides.fetch;

  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    cloudinary.config = origConfig;
    cloudinary.api.resource = origResource;
    cloudinary.uploader.upload_chunked_stream = origUploadChunked;
    cloudinary.uploader.destroy = origDestroy;
    cloudinary.url = origUrl;
    globalThis.fetch = origFetch;
  }
}

function makeMockUploadStream(handler) {
  return (options, callback) => {
    let bytes = 0;
    return new Writable({
      write(chunk, _enc, cb) {
        bytes += chunk.length;
        cb();
      },
      final(cb) {
        try {
          const out = handler(options, bytes);
          if (out?.error) {
            callback(out.error);
          } else {
            callback(null, out?.result ?? out);
          }
        } catch (err) {
          callback(err);
        }
        cb();
      },
    });
  };
}

// ============================================================================
// LIFECYCLE HOOKS
// ============================================================================

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('arawms_garment_technical_unit'));
  // Pre-create all collections so MongoDB transactions never hit missing-namespace errors.
  await Promise.all([
    Role, User, Customer, Product, Sku, ProductUnit, SalesOrder, ReturnRequest,
    ReturnInspection, FinishedGoodsTicket, WarehouseLocation, CounterSequence,
    Supplier, SupplierContract, RawMaterial, MaterialCategory, MaterialInboundPlan,
    MaterialTicket, FabricRoll, MaterialStockLot, GarmentLot, RemnantRecoveryRequest,
    InventoryTransaction, StocktakeSession, StocktakeRecord, SystemSetting,
    Notification, SystemLog,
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
// GROUP 1: RETURN INSPECTION (returnInspection.service.js)
// ============================================================================

test('TC-01: computeOrderReturnOutcome, lookupOrderByCode (mọi kiểu mã) và getRecentReturnableOrders', async () => {
  assert.deepEqual(ALLOWED_RETURN_SCAN_STATUSES, ['EXCHANGE_REQUESTED', 'RETURN_REQUESTED', 'RETURNED']);

  // Pure outcome calculations (PASSED / PARTIAL / FAILED)
  assert.deepEqual(
    computeOrderReturnOutcome(2, [{ disposition: 'RESTOCK_SALEABLE' }, { disposition: 'RESTOCK_SALEABLE' }]),
    { inspectionResult: 'PASSED', orderStatus: 'RETURN_COMPLETED', rmaStatus: 'UNBOXED_INSPECTED', passedQty: 2, defectQty: 0 }
  );
  assert.deepEqual(
    computeOrderReturnOutcome(2, [{ disposition: 'RESTOCK_SALEABLE' }, { disposition: 'QUARANTINE_DEFECT' }]),
    { inspectionResult: 'PARTIAL', orderStatus: 'PARTIALLY_RETURNED', rmaStatus: 'UNBOXED_INSPECTED', passedQty: 1, defectQty: 1 }
  );
  assert.deepEqual(
    computeOrderReturnOutcome(2, [{ disposition: 'RESTOCK_SALEABLE' }]),
    { inspectionResult: 'PARTIAL', orderStatus: 'PARTIALLY_RETURNED', rmaStatus: 'UNBOXED_INSPECTED', passedQty: 1, defectQty: 0 }
  );
  assert.deepEqual(
    computeOrderReturnOutcome(2, [{ disposition: 'QUARANTINE_DEFECT' }]),
    { inspectionResult: 'FAILED', orderStatus: 'RETURN_FAILED', rmaStatus: 'UNBOXED_INSPECTED', passedQty: 0, defectQty: 1 }
  );

  // Empty code rejected
  await assert.rejects(() => lookupOrderByCode('   '), { status: 400 });

  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku();
  const hex64 = 'a'.repeat(64);

  const order1 = await createSalesOrder({
    customer, seller, sku, status: 'RETURN_REQUESTED',
    extra: {
      orderCode: 'ORD-RET-9901',
      qr: { token: hex64 },
      warehouseFulfillment: { waybillCode: 'GHN-WAY-9901' },
      sourceDetails: { sourceType: 'FANPAGE', externalOrderCode: 'EXT-9901', externalTrackingCode: 'TRK-9901' },
    },
  });
  const rma1 = await ReturnRequest.create({
    rmaCode: 'RMA-9901',
    originalOrderId: order1._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    returnWaybillCode: 'RWB-9901',
  });

  // 1. Lookup via PACK:v1:<hex64> and raw <hex64>
  const byPackQr = await lookupOrderByCode(`PACK:v1:${hex64}`);
  assert.equal(String(byPackQr.order._id), String(order1._id));
  assert.equal(byPackQr.rma.rmaCode, 'RMA-9901');

  const byRawHex = await lookupOrderByCode(hex64);
  assert.equal(String(byRawHex.order._id), String(order1._id));

  // 2. Lookup via exact orderCode, waybillCode, externalTrackingCode, and ObjectId
  assert.equal(String((await lookupOrderByCode('ORD-RET-9901')).order._id), String(order1._id));
  assert.equal(String((await lookupOrderByCode('GHN-WAY-9901')).order._id), String(order1._id));
  assert.equal(String((await lookupOrderByCode('TRK-9901')).order._id), String(order1._id));
  assert.equal(String((await lookupOrderByCode(String(order1._id))).order._id), String(order1._id));

  // 3. Lookup via ReturnRequest rmaCode and returnWaybillCode
  const byRma = await lookupOrderByCode('RMA-9901');
  assert.equal(String(byRma.order._id), String(order1._id));
  assert.equal(String(byRma.rma._id), String(rma1._id));
  const byRwb = await lookupOrderByCode('RWB-9901');
  assert.equal(String(byRwb.order._id), String(order1._id));

  // 4. Lookup via partial orderCode (>=4 chars)
  const byPartial = await lookupOrderByCode('RET-9901');
  assert.equal(String(byPartial.order._id), String(order1._id));

  // 5. Not found -> 404
  await assert.rejects(() => lookupOrderByCode('NON-EXISTENT-9999'), { status: 404 });

  // 6. getRecentReturnableOrders excludes DELIVERED and FINALIZED orders
  const order2 = await createSalesOrder({ customer, seller, sku, status: 'EXCHANGE_REQUESTED' });
  await createSalesOrder({ customer, seller, sku, status: 'DELIVERED' });
  await ReturnInspection.create({
    inspectionCode: 'KTH-FIN-01',
    sessionStatus: 'FINALIZED',
    orderId: order1._id,
    orderCode: order1.orderCode,
    inspectionResult: 'PASSED',
    inspectedByTechId: tech._id,
  });
  const recent = await getRecentReturnableOrders();
  assert.equal(recent.length, 1);
  assert.equal(String(recent[0]._id), String(order2._id));
});

test('TC-02: submitReturnInspection (PASSED/FAILED + validation), listReturnInspections và createReturnInboundTicket', async () => {
  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật KCS' });
  const customer = await createCustomer({ fullName: 'Nguyễn Thị Hoa', phone: '0912345678' });
  const { sku } = await createProductAndSku();
  const fgLoc = await createLocation({ warehouseType: 'FINISHED_GOODS' });

  // Validation checks
  await assert.rejects(() => submitReturnInspection({ orderId: 'bad-id', inspectionResult: 'PASSED' }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: new mongoose.Types.ObjectId(), inspectionResult: 'UNKNOWN' }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: new mongoose.Types.ObjectId(), inspectionResult: 'FAILED' }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: new mongoose.Types.ObjectId(), inspectionResult: 'FAILED', videoUrl: 'https://v.test/1.mp4' }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: new mongoose.Types.ObjectId(), inspectionResult: 'PASSED', items: [] }, tech), { status: 404 });

  const deliveredOrder = await createSalesOrder({ customer, seller, sku, status: 'DELIVERED' });
  await assert.rejects(() => submitReturnInspection({ orderId: deliveredOrder._id, inspectionResult: 'PASSED', items: [{ skuId: sku._id, quantity: 1 }] }, tech), { status: 400 });

  const orderPass = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 2 });
  await ReturnRequest.create({
    rmaCode: 'RMA-PASS-01',
    originalOrderId: orderPass._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    returnWaybillCode: 'RWB-PASS-01',
  });

  // Invalid items / sku checks
  await assert.rejects(() => submitReturnInspection({ orderId: orderPass._id, inspectionResult: 'PASSED', items: [] }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: orderPass._id, inspectionResult: 'PASSED', items: [{ skuId: 'bad' }] }, tech), { status: 400 });
  await assert.rejects(() => submitReturnInspection({ orderId: orderPass._id, inspectionResult: 'PASSED', items: [{ skuId: new mongoose.Types.ObjectId() }] }, tech), { status: 404 });

  // PASSED happy path
  const passedInsp = await submitReturnInspection(
    {
      orderId: orderPass._id,
      inspectionResult: 'PASSED',
      qcNote: 'Hàng nguyên tem mác',
      videoUrl: 'https://cdn.test/return-pass.mp4',
      imageUrls: ['https://cdn.test/img1.jpg'],
      items: [{ skuId: sku._id, quantity: 2, condition: 'GOOD_INTACT', passed: true, note: 'Đẹp' }],
    },
    tech
  );
  assert.equal(passedInsp.inspectionResult, 'PASSED');
  assert.match(passedInsp.inspectionCode, /^KTH-/);
  const updatedOrderPass = await SalesOrder.findById(orderPass._id).lean();
  assert.equal(updatedOrderPass.status, 'RETURN_COMPLETED');
  assert.equal(updatedOrderPass.warehouseFulfillment.returnUnboxingVideoUrl, 'https://cdn.test/return-pass.mp4');
  const updatedRmaPass = await ReturnRequest.findOne({ originalOrderId: orderPass._id }).lean();
  assert.equal(updatedRmaPass.status, 'UNBOXED_INSPECTED');

  // FAILED happy path with RMA refundRequest PENDING_ACCOUNTANT
  const orderFail = await createSalesOrder({ customer, seller, sku, status: 'RETURN_REQUESTED', qty: 1 });
  await ReturnRequest.create({
    rmaCode: 'RMA-FAIL-01',
    originalOrderId: orderFail._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    refundRequest: { status: 'PENDING_ACCOUNTANT', requestedAmount: 350000 },
  });
  const failedInsp = await submitReturnInspection(
    {
      orderId: orderFail._id,
      inspectionResult: 'FAILED',
      rejectReason: 'Áo bị rách gấu và bẩn mực',
      videoUrl: 'https://cdn.test/return-fail.mp4',
      items: [{ skuId: sku._id, quantity: 1, condition: 'DIRTY_OR_DAMAGED' }],
    },
    tech
  );
  assert.equal(failedInsp.inspectionResult, 'FAILED');
  assert.equal((await SalesOrder.findById(orderFail._id).lean()).status, 'RETURN_FAILED');
  const updatedRmaFail = await ReturnRequest.findOne({ originalOrderId: orderFail._id }).lean();
  assert.equal(updatedRmaFail.status, 'REJECTED');
  assert.equal(updatedRmaFail.refundRequest.status, 'REJECTED');

  // listReturnInspections with filters & search
  const listAll = await listReturnInspections({});
  assert.equal(listAll.stats.totalCount, 2);
  assert.equal(listAll.stats.passedCount, 1);
  assert.equal(listAll.stats.failedCount, 1);
  assert.equal(listAll.stats.pendingInboundCount, 1);

  const listPending = await listReturnInspections({ inboundStatus: 'PENDING', search: 'Hoa', result: 'PASSED' });
  assert.equal(listPending.inspections.length, 1);
  const listBySession = await listReturnInspections({ sessionStatus: 'FINALIZED', search: 'rách' });
  assert.equal(listBySession.inspections.length, 1);

  // createReturnInboundTicket error branches
  await assert.rejects(() => createReturnInboundTicket({ inspectionIds: [] }, tech), { status: 400 });
  await assert.rejects(() => createReturnInboundTicket({ inspectionIds: [new mongoose.Types.ObjectId()] }, tech), { status: 404 });
  await assert.rejects(() => createReturnInboundTicket({ inspectionIds: [failedInsp._id] }, tech), { status: 400 });

  // createReturnInboundTicket happy path
  const inboundRes = await createReturnInboundTicket({ inspectionIds: [passedInsp._id] }, tech);
  assert.equal(inboundRes.inspectionsCount, 1);
  assert.equal(inboundRes.totalQty, 2);
  assert.equal(inboundRes.ticket.ticketType, 'INBOUND_FROM_RETURN');
  assert.equal(String(inboundRes.ticket.items[0].designatedFifoLocationId), String(fgLoc._id));

  // Already requested -> 400
  await assert.rejects(() => createReturnInboundTicket({ inspectionIds: [passedInsp._id] }, tech), { status: 400 });

  const listRequested = await listReturnInspections({ inboundStatus: 'REQUESTED' });
  assert.equal(listRequested.inspections.length, 1);

  // Missing active location branch
  const orderPass2 = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const passedInsp2 = await submitReturnInspection(
    { orderId: orderPass2._id, inspectionResult: 'PASSED', items: [{ skuId: sku._id, quantity: 1 }] },
    tech
  );
  await WarehouseLocation.deleteMany({});
  await assert.rejects(() => createReturnInboundTicket({ inspectionIds: [passedInsp2._id] }, tech), { status: 400 });
});

test('TC-03: Vòng đời phiên quay KCS hàng hoàn (open, scan ProductUnit & SKU fallback, remove, finish, cancel)', async () => {
  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku({ skuCode: 'SKU-SESS-01', skuBarcode: 'BC-SESS-01' });
  const { sku: otherSku } = await createProductAndSku({ skuCode: 'SKU-OTHER-01', skuBarcode: 'BC-OTHER-01' });
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS' });

  // Invalid order status -> 409
  const badOrder = await createSalesOrder({ customer, seller, sku, status: 'PACKED' });
  await assert.rejects(() => openReturnInspectionSession(badOrder.orderCode, tech), { code: 'INVALID_ORDER_STATUS', status: 409 });

  // Order with packed ProductUnits
  const orderA = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const otherOrder = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });

  const unitGood = await ProductUnit.create({
    barcode: 'ARA-U-GOOD-01', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: loc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderA._id,
  });
  await ProductUnit.create({
    barcode: 'ARA-U-OTHERORD', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: loc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: otherOrder._id,
  });
  await ProductUnit.create({
    barcode: 'ARA-U-ON-SHELF', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: loc._id, inventoryStatus: 'AVAILABLE',
  });
  await ProductUnit.create({
    barcode: 'ARA-U-WRONGSKU', barcodeFormat: 'CODE_128', skuId: otherSku._id,
    warehouseId: loc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderA._id,
  });
  await ProductUnit.create({
    barcode: 'ARA-U-EXTRA-02', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: loc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: orderA._id,
  });

  const opened = await openReturnInspectionSession(orderA.orderCode, tech);
  assert.equal(opened.session.sessionStatus, 'RECORDING');
  assert.equal(opened.packedUnits.length, 3);
  const sessId = opened.session._id;

  // Finish recording -> PENDING_REVIEW, then reopen without video resets back to RECORDING
  const finished = await finishReturnRecordingSession(sessId);
  assert.equal(finished.session.sessionStatus, 'PENDING_REVIEW');
  const reopened = await openReturnInspectionSession(orderA.orderCode, tech);
  assert.equal(reopened.session.sessionStatus, 'RECORDING');

  // scanReturnUnitBarcode validation errors
  await assert.rejects(() => scanReturnUnitBarcode('bad-id', 'ARA-U-GOOD-01'), { code: 'INVALID_SESSION', status: 400 });
  await assert.rejects(() => scanReturnUnitBarcode(sessId, '!!'), { code: 'INVALID_BARCODE', status: 400 });
  await assert.rejects(() => scanReturnUnitBarcode(new mongoose.Types.ObjectId(), 'ARA-U-GOOD-01'), { code: 'SESSION_NOT_FOUND', status: 404 });

  // Rejected unit scan cases
  assert.equal((await scanReturnUnitBarcode(sessId, 'ARA-U-OTHERORD')).reason, 'BARCODE_ASSIGNED_OTHER_ORDER');
  assert.equal((await scanReturnUnitBarcode(sessId, 'ARA-U-ON-SHELF')).reason, 'BARCODE_NOT_PACKED_IN_ORDER');
  assert.equal((await scanReturnUnitBarcode(sessId, 'ARA-U-WRONGSKU')).reason, 'ITEM_NOT_IN_ORDER');
  assert.equal((await scanReturnUnitBarcode(sessId, sku.skuBarcode)).reason, 'UNIT_BARCODE_REQUIRED');

  // Accepted ProductUnit scan + duplicate + qty exceeded
  const acc1 = await scanReturnUnitBarcode(sessId, unitGood.barcode);
  assert.equal(acc1.result, 'ACCEPTED');
  assert.equal(acc1.scannedUnit.unitBarcode, 'ARA-U-GOOD-01');
  assert.equal((await scanReturnUnitBarcode(sessId, 'ARA-U-GOOD-01')).reason, 'BARCODE_ALREADY_SCANNED');
  assert.equal((await scanReturnUnitBarcode(sessId, 'ARA-U-EXTRA-02')).reason, 'QTY_EXCEEDED');

  // removeReturnScannedUnit happy & error paths
  await assert.rejects(() => removeReturnScannedUnit('bad-id', 'ARA-U-GOOD-01'), { code: 'INVALID_SESSION' });
  await assert.rejects(() => removeReturnScannedUnit(new mongoose.Types.ObjectId(), 'ARA-U-GOOD-01'), { code: 'SESSION_NOT_FOUND' });
  await assert.rejects(() => removeReturnScannedUnit(sessId, 'NO-SUCH-CODE'), { code: 'BARCODE_NOT_SCANNED', status: 404 });
  const afterRemove = await removeReturnScannedUnit(sessId, 'ARA-U-GOOD-01');
  assert.equal(afterRemove.session.scannedUnits.length, 0);

  // Cancel session blocked when video.publicId exists
  await ReturnInspection.updateOne({ _id: sessId }, { $set: { 'video.publicId': 'vid/123' } });
  await assert.rejects(() => cancelReturnInspectionSession(sessId), { code: 'VIDEO_ALREADY_SAVED', status: 409 });
  await ReturnInspection.updateOne({ _id: sessId }, { $unset: { video: 1 } });
  const cancelled = await cancelReturnInspectionSession(sessId);
  assert.equal(cancelled.session.sessionStatus, 'CANCELLED');

  // Error branches for finish & cancel
  await assert.rejects(() => finishReturnRecordingSession('bad'), { code: 'INVALID_SESSION' });
  await assert.rejects(() => finishReturnRecordingSession(new mongoose.Types.ObjectId()), { code: 'SESSION_NOT_FOUND' });
  await assert.rejects(() => cancelReturnInspectionSession('bad'), { code: 'INVALID_SESSION' });
  await assert.rejects(() => cancelReturnInspectionSession(new mongoose.Types.ObjectId()), { code: 'SESSION_NOT_FOUND' });

  // Fallback SKU barcode scanning on legacy order without ProductUnits
  const legacyOrder = await createSalesOrder({ customer, seller, sku, status: 'EXCHANGE_REQUESTED', qty: 1 });
  const legSess = (await openReturnInspectionSession(legacyOrder.orderCode, tech)).session;
  assert.equal((await scanReturnUnitBarcode(legSess._id, 'UNKNOWN-SKU-99')).reason, 'BARCODE_NOT_FOUND');
  const legAcc = await scanReturnUnitBarcode(legSess._id, sku.skuBarcode);
  assert.equal(legAcc.result, 'ACCEPTED');
  assert.equal(legAcc.scannedUnit.unitBarcode, `${sku.skuBarcode}#1`);
  assert.equal((await scanReturnUnitBarcode(legSess._id, sku.skuCode)).reason, 'QTY_EXCEEDED');

  // Finalized session cannot be cancelled or reopened
  await ReturnInspection.updateOne({ _id: legSess._id }, { $set: { sessionStatus: 'FINALIZED', inspectionResult: 'PASSED' } });
  await assert.rejects(() => cancelReturnInspectionSession(legSess._id), { code: 'SESSION_FINALIZED', status: 409 });
  await assert.rejects(() => openReturnInspectionSession(legacyOrder.orderCode, tech), { code: 'ORDER_ALREADY_INSPECTED', status: 409 });
});

test('TC-04: finalizeReturnInspectionsAndRequestInbound — chốt lô đa đơn (PASSED/PARTIAL/FAILED), tự tạo kho lỗi và phiếu nhập', async () => {
  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku();
  const fgLoc = await createLocation({ warehouseType: 'FINISHED_GOODS' });

  // Empty batch & invalid id guards
  await assert.rejects(() => finalizeReturnInspectionsAndRequestInbound({ inspections: [] }, tech), { code: 'EMPTY_BATCH', status: 400 });
  await assert.rejects(() => finalizeReturnInspectionsAndRequestInbound({ inspections: [{ inspectionId: 'bad' }] }, tech), { code: 'INVALID_INSPECTION_ID', status: 400 });
  await assert.rejects(
    () => finalizeReturnInspectionsAndRequestInbound({ inspections: [{ inspectionId: new mongoose.Types.ObjectId() }] }, tech),
    { code: 'INSPECTION_UNAVAILABLE', status: 409 }
  );

  // Order 1: PASSED (1/1 saleable)
  const ord1 = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const rma1 = await ReturnRequest.create({
    rmaCode: 'RMA-FIN-01', originalOrderId: ord1._id, customerId: customer._id,
    createdBySellerId: seller._id, returnType: 'RETURN_FOR_REFUND',
  });
  const u1 = await ProductUnit.create({
    barcode: 'ARA-FIN-U1', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: fgLoc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: ord1._id,
  });
  const sess1 = (await openReturnInspectionSession(ord1.orderCode, tech)).session;
  await scanReturnUnitBarcode(sess1._id, u1.barcode);

  // Missing video -> 409 VIDEO_UPLOAD_PENDING
  await assert.rejects(
    () => finalizeReturnInspectionsAndRequestInbound({ inspections: [{ inspectionId: sess1._id }] }, tech),
    { code: 'VIDEO_UPLOAD_PENDING', status: 409 }
  );
  await ReturnInspection.updateOne({ _id: sess1._id }, { $set: { videoUrl: 'https://cdn.test/v1.webm' } });

  // Order 2: PARTIAL (1 saleable + 1 QUARANTINE_DEFECT)
  const ord2 = await createSalesOrder({ customer, seller, sku, status: 'RETURN_REQUESTED', qty: 2 });
  const u2a = await ProductUnit.create({
    barcode: 'ARA-FIN-U2A', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: fgLoc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: ord2._id,
  });
  const u2b = await ProductUnit.create({
    barcode: 'ARA-FIN-U2B', barcodeFormat: 'CODE_128', skuId: sku._id,
    warehouseId: fgLoc._id, inventoryStatus: 'UNAVAILABLE', packedOrderId: ord2._id,
  });
  const sess2 = (await openReturnInspectionSession(ord2.orderCode, tech)).session;
  await scanReturnUnitBarcode(sess2._id, u2a.barcode);
  await scanReturnUnitBarcode(sess2._id, u2b.barcode);
  await ReturnInspection.updateOne({ _id: sess2._id }, { $set: { videoUrl: 'https://cdn.test/v2.webm' } });

  // Order 3: FAILED (0 scanned -> shortage)
  const ord3 = await createSalesOrder({ customer, seller, sku, status: 'EXCHANGE_REQUESTED', qty: 1 });
  const sess3 = (await openReturnInspectionSession(ord3.orderCode, tech)).session;
  await ReturnInspection.updateOne({ _id: sess3._id }, { $set: { videoUrl: 'https://cdn.test/v3.webm' } });

  const res = await finalizeReturnInspectionsAndRequestInbound(
    {
      inspections: [
        {
          inspectionId: sess1._id,
          qcNote: 'Đủ và nguyên vẹn',
          units: [{ unitBarcode: u1.barcode, disposition: 'RESTOCK_SALEABLE', condition: 'GOOD_INTACT' }],
        },
        {
          inspectionId: sess2._id,
          qcNote: '1 đạt, 1 rách',
          units: [
            { unitBarcode: u2a.barcode, disposition: 'RESTOCK_SALEABLE' },
            { unitBarcode: u2b.barcode, disposition: 'QUARANTINE_DEFECT', condition: 'DEFECTIVE_SEWING', note: 'Bung chỉ nách' },
          ],
        },
        {
          inspectionId: sess3._id,
          rejectReason: 'Khách gửi hộp rỗng',
          units: [],
        },
      ],
    },
    tech
  );

  assert.equal(res.finalizedCount, 3);
  assert.equal(res.results[0].inspectionResult, 'PASSED');
  assert.equal(res.results[0].orderStatus, 'RETURN_COMPLETED');
  assert.equal(res.results[1].inspectionResult, 'PARTIAL');
  assert.equal(res.results[1].orderStatus, 'PARTIALLY_RETURNED');
  assert.equal(res.results[2].inspectionResult, 'FAILED');
  assert.equal(res.results[2].orderStatus, 'RETURN_FAILED');

  // Verify restock & defect tickets created
  assert.ok(res.restockTicket);
  assert.equal(res.restockTicket.ticketType, 'INBOUND_FROM_RETURN');
  assert.equal(res.restockTicket.garmentInspection.passedQty, 2);
  assert.ok(res.defectTicket);
  assert.equal(res.defectTicket.ticketType, 'DEFECT_QUARANTINE_INBOUND');
  assert.equal(res.defectTicket.garmentInspection.failedDefectQty, 1);

  // Verify auto-provisioned DEFECT_QUARANTINE location & DEFECT_PENDING ProductUnit
  const defectLoc = await WarehouseLocation.findOne({ warehouseType: 'DEFECT_QUARANTINE' }).lean();
  assert.ok(defectLoc);
  assert.equal(defectLoc.locationCode, 'KHU-HANG-LOI-01');
  const updatedDefectUnit = await ProductUnit.findById(u2b._id).lean();
  assert.equal(updatedDefectUnit.inventoryStatus, 'DEFECT_PENDING');
  assert.equal(updatedDefectUnit.defectReason, 'Bung chỉ nách');
  assert.equal((await ReturnRequest.findById(rma1._id).lean()).status, 'UNBOXED_INSPECTED');
});

// ============================================================================
// GROUP 2: RETURN INSPECTION VIDEO (returnInspectionVideo.service.js)
// ============================================================================

test('TC-05: uploadReturnInspectionVideo và syncReturnInspectionVideo — upload mới, idempotent và đồng bộ video đã có', async () => {
  assert.equal(MAX_RETURN_VIDEO_BYTES, 512 * 1024 * 1024);
  const errSample = new ReturnVideoError('TEST_CODE', 409, 'msg');
  assert.equal(errSample.name, 'ReturnVideoError');

  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku();
  const order = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const rma = await ReturnRequest.create({
    rmaCode: 'RMA-VID-01', originalOrderId: order._id, customerId: customer._id,
    createdBySellerId: seller._id, returnType: 'RETURN_FOR_REFUND',
  });
  const sess = (await openReturnInspectionSession(order.orderCode, tech)).session;
  const recId = 'recording_abcdef123456';

  // 1. Fresh upload -> streams to Cloudinary and syncs ReturnInspection, SalesOrder, ReturnRequest
  const uploaded = await withCloudinaryMock(
    {
      resource: async () => { const e = new Error('not found'); e.http_code = 404; throw e; },
      upload_chunked_stream: makeMockUploadStream((opts, bytes) => ({
        public_id: opts.public_id,
        asset_id: 'asset-001',
        secure_url: `https://res.cloudinary.com/test/video/authenticated/${opts.public_id}.webm`,
        format: 'webm',
        bytes,
        duration: 12.4,
        created_at: new Date().toISOString(),
      })),
    },
    () => uploadReturnInspectionVideo({
      sessionId: sess._id,
      recordingId: recId,
      mimeType: 'video/webm',
      durationMs: 12000,
      input: Readable.from([Buffer.from('fake-webm-bytes-12345')]),
    })
  );

  assert.equal(uploaded.status, 'COMPLETED');
  assert.equal(uploaded.video.recordingId, recId);
  assert.equal((await SalesOrder.findById(order._id).lean()).warehouseFulfillment.returnUnboxingVideoUrl, uploaded.video.url);
  assert.equal((await ReturnRequest.findById(rma._id).lean()).warehouseInspection.unboxingVideoUrl, uploaded.video.url);

  // 2. Idempotent re-upload with same recordingId returns COMPLETED without calling Cloudinary upload
  const reupload = await withCloudinaryMock({}, () =>
    uploadReturnInspectionVideo({
      sessionId: sess._id,
      recordingId: recId,
      mimeType: 'video/webm',
      durationMs: 12000,
      input: Readable.from([Buffer.from('ignored')]),
    })
  );
  assert.equal(reupload.status, 'COMPLETED');

  // 3. Re-upload with different recordingId -> 409 VIDEO_ALREADY_SAVED
  await assert.rejects(
    () => withCloudinaryMock({}, () =>
      uploadReturnInspectionVideo({
        sessionId: sess._id,
        recordingId: 'recording_other999999',
        mimeType: 'video/mp4',
        durationMs: 5000,
        input: Readable.from([Buffer.from('other')]),
      })
    ),
    { code: 'VIDEO_ALREADY_SAVED', status: 409 }
  );

  // 4. syncReturnInspectionVideo when already saved (same vs different recordingId)
  const syncSame = await withCloudinaryMock({}, () =>
    syncReturnInspectionVideo({ sessionId: sess._id, recordingId: recId })
  );
  assert.equal(syncSame.status, 'COMPLETED');
  await assert.rejects(
    () => withCloudinaryMock({}, () =>
      syncReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_different12' })
    ),
    { code: 'VIDEO_ALREADY_SAVED', status: 409 }
  );

  // 5. Resuming interrupted upload when asset already exists on Cloudinary
  const order2 = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const sess2 = (await openReturnInspectionSession(order2.orderCode, tech)).session;
  const recId2 = 'recording_resume123456';
  const existingAsset = {
    public_id: 'ARASTORE/return-videos/existing',
    asset_id: 'asset-002',
    secure_url: 'https://res.cloudinary.com/test/video/authenticated/existing.mp4',
    format: 'mp4',
    bytes: 1024,
    duration: 8.0,
  };
  const resumed = await withCloudinaryMock(
    { resource: async () => existingAsset },
    () => uploadReturnInspectionVideo({
      sessionId: sess2._id,
      recordingId: recId2,
      mimeType: 'video/mp4',
      durationMs: 8000,
      input: Readable.from([Buffer.from('bytes')]),
    })
  );
  assert.equal(resumed.status, 'COMPLETED');
  assert.equal(resumed.video.assetId, 'asset-002');

  // 6. syncReturnInspectionVideo links existing resource & rejects missing resource
  const order3 = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const sess3 = (await openReturnInspectionSession(order3.orderCode, tech)).session;
  await assert.rejects(
    () => withCloudinaryMock(
      { resource: async () => { const e = new Error('missing'); e.http_code = 404; throw e; } },
      () => syncReturnInspectionVideo({ sessionId: sess3._id, recordingId: 'recording_notfound123' })
    ),
    { code: 'VIDEO_NOT_UPLOADED', status: 404 }
  );
  const synced = await withCloudinaryMock(
    { resource: async () => existingAsset },
    () => syncReturnInspectionVideo({ sessionId: sess3._id, recordingId: 'recording_syncok1234', durationMs: 4000 })
  );
  assert.equal(synced.status, 'COMPLETED');
  assert.equal(synced.video.publicId, existingAsset.public_id);
});

test('TC-06: uploadReturnInspectionVideo xử lý lỗi Cloudinary/validation và streamReturnInspectionVideo hỗ trợ HTTP Range', async () => {
  const seller = await createUser('SELLER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku();
  const order = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 1 });
  const sess = (await openReturnInspectionSession(order.orderCode, tech)).session;

  // Validation errors
  await assert.rejects(
    () => uploadReturnInspectionVideo({ sessionId: 'bad', recordingId: 'recording_12345678', mimeType: 'video/webm', durationMs: 1000, input: Readable.from([]) }),
    { code: 'INVALID_SESSION', status: 400 }
  );
  await assert.rejects(
    () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'bad', mimeType: 'video/webm', durationMs: 1000, input: Readable.from([]) }),
    { code: 'INVALID_RECORDING_ID', status: 400 }
  );
  await assert.rejects(
    () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_12345678', mimeType: 'video/avi', durationMs: 1000, input: Readable.from([]) }),
    { code: 'UNSUPPORTED_VIDEO_TYPE', status: 415 }
  );
  await assert.rejects(
    () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_12345678', mimeType: 'video/webm', durationMs: 0, input: Readable.from([]) }),
    { code: 'INVALID_VIDEO_DURATION', status: 400 }
  );

  // Missing Cloudinary credentials -> 503
  await assert.rejects(
    () => withCloudinaryMock({ clearEnv: true }, () =>
      uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_12345678', mimeType: 'video/webm', durationMs: 1000, input: Readable.from([Buffer.from('a')]) })
    ),
    { code: 'CLOUDINARY_NOT_CONFIGURED', status: 503 }
  );

  // Session not found & cancelled
  await assert.rejects(
    () => withCloudinaryMock({}, () =>
      uploadReturnInspectionVideo({ sessionId: new mongoose.Types.ObjectId(), recordingId: 'recording_12345678', mimeType: 'video/webm', durationMs: 1000, input: Readable.from([Buffer.from('a')]) })
    ),
    { code: 'SESSION_NOT_FOUND', status: 404 }
  );

  // Empty video -> 400 EMPTY_VIDEO
  const notFoundResource = async () => { const e = new Error('404'); e.http_code = 404; throw e; };
  await assert.rejects(
    () => withCloudinaryMock(
      { resource: notFoundResource, upload_chunked_stream: makeMockUploadStream(() => ({ public_id: 'p', secure_url: 'u', asset_id: 'a' })) },
      () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_empty12345', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([]) })
    ),
    { code: 'EMPTY_VIDEO', status: 400 }
  );

  // Cloudinary auth failure -> 503 CLOUDINARY_AUTH_FAILED
  await assert.rejects(
    () => withCloudinaryMock(
      { resource: notFoundResource, upload_chunked_stream: makeMockUploadStream(() => ({ error: new Error('Invalid Signature') })) },
      () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_authfail12', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('data')]) })
    ),
    { code: 'CLOUDINARY_AUTH_FAILED', status: 503 }
  );

  // Existing resource mismatch -> 502 VIDEO_RESOURCE_MISMATCH
  await assert.rejects(
    () => withCloudinaryMock(
      {
        resource: notFoundResource,
        upload_chunked_stream: makeMockUploadStream(() => ({
          public_id: 'p1', secure_url: 'https://x/1.webm', asset_id: 'a1', existing: true, bytes: 999999,
        })),
      },
      () => uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_mismatch12', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('1234')]) })
    ),
    { code: 'VIDEO_RESOURCE_MISMATCH', status: 502 }
  );

  // Cancelled session rejected
  await ReturnInspection.updateOne({ _id: sess._id }, { $set: { sessionStatus: 'CANCELLED' } });
  await assert.rejects(
    () => withCloudinaryMock({}, () =>
      uploadReturnInspectionVideo({ sessionId: sess._id, recordingId: 'recording_cancel1234', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('1')]) })
    ),
    { code: 'SESSION_CANCELLED', status: 409 }
  );

  // streamReturnInspectionVideo error branches
  await assert.rejects(() => streamReturnInspectionVideo('bad', '', {}), { code: 'INVALID_SESSION', status: 400 });
  await assert.rejects(() => streamReturnInspectionVideo(new mongoose.Types.ObjectId(), '', {}), { code: 'SESSION_NOT_FOUND', status: 404 });
  await assert.rejects(() => streamReturnInspectionVideo(sess._id, '', {}), { code: 'VIDEO_NOT_FOUND', status: 404 });

  // Attach video metadata and test streamReturnInspectionVideo 502 & 206 happy path
  await ReturnInspection.updateOne(
    { _id: sess._id },
    { $set: { video: { publicId: 'ARASTORE/v/clip', url: 'https://cdn.test/clip.webm', status: 'COMPLETED' } } }
  );

  await assert.rejects(
    () => withCloudinaryMock(
      {
        url: () => 'https://signed.cloudinary.test/clip.webm',
        fetch: async () => new Response('fail', { status: 500 }),
      },
      () => streamReturnInspectionVideo(sess._id, 'bytes=0-10', {})
    ),
    { code: 'VIDEO_UNAVAILABLE', status: 502 }
  );

  const mockRes = new PassThrough();
  const resHeaders = {};
  let resStatus = 0;
  mockRes.status = (code) => { resStatus = code; return mockRes; };
  mockRes.set = (k, v) => { resHeaders[k.toLowerCase()] = v; return mockRes; };
  const chunks = [];
  mockRes.on('data', (c) => chunks.push(c));

  await withCloudinaryMock(
    {
      url: () => 'https://signed.cloudinary.test/clip.webm',
      fetch: async (_url, opts) => {
        assert.equal(opts.headers.Range, 'bytes=0-11');
        return new Response(Buffer.from('VIDEO_STREAM'), {
          status: 206,
          headers: {
            'content-type': 'video/webm',
            'content-length': '12',
            'content-range': 'bytes 0-11/12',
            'accept-ranges': 'bytes',
          },
        });
      },
    },
    () => streamReturnInspectionVideo(sess._id, 'bytes=0-11', mockRes)
  );
  assert.equal(resStatus, 206);
  assert.equal(resHeaders['content-type'], 'video/webm');
  assert.equal(resHeaders['cache-control'], 'private, no-store');
  assert.equal(Buffer.concat(chunks).toString(), 'VIDEO_STREAM');
});

// ============================================================================
// GROUP 3: INBOUND VERIFICATION (inboundVerification.service.js)
// ============================================================================

test('TC-07: getInboundVerificationOptions, listInboundPlans và getInboundPlanDetails (ẩn hợp đồng chưa kích hoạt)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const supplier = await createSupplier({ supplierName: 'NCC Dệt Kim Hà Nội' });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', supplierId: supplier._id });
  await createLocation({ warehouseType: 'RAW_MATERIAL' });

  const activeContract = await SupplierContract.create({
    contractCode: `HD-ACT-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 50000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 80000 }],
  });
  const draftContract = await SupplierContract.create({
    contractCode: `HD-DRF-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    status: 'DRAFT_FRAMEWORK',
    totalContractAmount: 20000000,
  });

  const opts = await getInboundVerificationOptions();
  assert.equal(opts.suppliers.length, 1);
  assert.equal(opts.materials.length, 1);
  assert.equal(opts.contracts.length, 1);
  assert.equal(opts.locations.length, 1);

  const visiblePlan = await MaterialInboundPlan.create({
    planCode: `KH-VIS-${uid()}`,
    contractId: activeContract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    deliveryNote: 'Giao vải Cotton đợt 1',
    status: 'SCHEDULED',
    totalBatches: 2,
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 100 }],
    batches: [
      { batchNumber: 1, scheduledDeliveryDate: new Date(), status: 'VERIFIED_MATCHED', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
      { batchNumber: 2, scheduledDeliveryDate: new Date(), status: 'SCHEDULED', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
    ],
  });
  const hiddenPlan = await MaterialInboundPlan.create({
    planCode: `KH-HID-${uid()}`,
    contractId: draftContract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 20 }],
  });

  // listInboundPlans hides DRAFT_FRAMEWORK contract plans (both default filter & filtered)
  const listedAll = await listInboundPlans({}, tech);
  assert.equal(listedAll.plans.length, 1);

  const listed = await listInboundPlans({ status: 'SCHEDULED', supplierId: supplier._id, search: 'Cotton' }, tech);
  assert.equal(listed.plans.length, 1);
  assert.equal(listed.plans[0].hasMultipleBatches, true);
  assert.equal(listed.plans[0].completedBatchesCount, 1);
  assert.equal(listed.stats.totalScheduled, 1);

  // getInboundPlanDetails populates legacy path deliveryBatches.items.rawMaterialId -> override strictPopulate in scope
  const prevStrictPopulate = mongoose.get('strictPopulate');
  mongoose.set('strictPopulate', false);
  try {
    const detail = await getInboundPlanDetails(String(visiblePlan._id));
    assert.equal(detail.planCode, visiblePlan.planCode);
    assert.equal(detail.totalBatches, 2);
    const detailCompound = await getInboundPlanDetails(`${visiblePlan._id}_batch_1`);
    assert.equal(detailCompound.planCode, visiblePlan.planCode);

    // Error branches
    await assert.rejects(() => getInboundPlanDetails('bad-id'), { status: 400 });
    await assert.rejects(() => getInboundPlanDetails(String(new mongoose.Types.ObjectId())), { status: 404 });
    await assert.rejects(() => getInboundPlanDetails(String(hiddenPlan._id)), { status: 403 });
  } finally {
    mongoose.set('strictPopulate', prevStrictPopulate);
  }
});

test('TC-08: verifyInboundPlan — nghiệm thu 1 đợt, đa đợt, báo sai lệch (cờ hợp đồng + thông báo Kế toán) và sinh lô LOT-NL', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật KCS A' });
  const supplier = await createSupplier({ supplierName: 'NCC Vải Việt' });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', supplierId: supplier._id });

  const contract = await SupplierContract.create({
    contractCode: `HD-VER-${uid()}`,
    supplierId: supplier._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    contractedMaterials: [
      {
        rawMaterialId: fabric._id,
        contractedQty: 100,
        unitPrice: 90000,
        rollDetails: [{ rollIndex: 1, rollCode: 'C-01', rollQty: 1, lengthMeters: 50, rollPrice: 4500000 }],
      },
    ],
  });

  // Invalid / not found / cancelled plan / non-active contract errors
  await assert.rejects(() => verifyInboundPlan('bad', {}, tech), { status: 400 });
  await assert.rejects(() => verifyInboundPlan(String(new mongoose.Types.ObjectId()), {}, tech), { status: 404 });

  const cancelledPlan = await MaterialInboundPlan.create({
    planCode: `KH-CAN-${uid()}`, contractId: contract._id, supplierId: supplier._id,
    scheduledDeliveryDate: new Date(), createdByAccountantId: accountant._id, status: 'CANCELLED',
  });
  await assert.rejects(() => verifyInboundPlan(String(cancelledPlan._id), {}, tech), { status: 400 });

  const termContract = await SupplierContract.create({
    contractCode: `HD-TRM-${uid()}`, supplierId: supplier._id, draftedByAccountantId: accountant._id,
    status: 'TERMINATED', totalContractAmount: 1000,
  });
  const termPlan = await MaterialInboundPlan.create({
    planCode: `KH-TRM-${uid()}`, contractId: termContract._id, supplierId: supplier._id,
    scheduledDeliveryDate: new Date(), createdByAccountantId: accountant._id, status: 'SCHEDULED',
  });
  await assert.rejects(() => verifyInboundPlan(String(termPlan._id), {}, tech), { status: 400 });

  // Multi-batch plan: Batch 1 MATCHED -> IN_INSPECTION; Batch 2 MATCHED -> VERIFIED_MATCHED
  const multiPlan = await MaterialInboundPlan.create({
    planCode: `KH-MULTI-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    totalBatches: 2,
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 100 }],
    batches: [
      {
        batchNumber: 1, scheduledDeliveryDate: new Date(), status: 'SCHEDULED',
        expectedItems: [{
          rawMaterialId: fabric._id, plannedQty: 60,
          selectedRolls: [
            { rollIndex: 1, rollCode: 'R-01', lengthMeters: 30 },
            { rollIndex: 2, rollCode: 'R-02', lengthMeters: 30 },
          ],
        }],
      },
      {
        batchNumber: 2, scheduledDeliveryDate: new Date(), status: 'SCHEDULED',
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 40, rollDetails: [{ rollIndex: 1, rollCode: 'R-03', lengthMeters: 40 }] }],
      },
    ],
  });

  // Integrity check: passed + defective !== plannedQty -> 400
  await assert.rejects(
    () => verifyInboundPlan(`${multiPlan._id}_batch_1`, {
      isMatchedWithPlan: true,
      verifiedItems: [{ rawMaterialId: fabric._id, actualVerifiedPassedQty: 50, actualDefectiveOrShortQty: 0 }],
    }, tech),
    { status: 400 }
  );

  // Batch 1 verified MATCHED -> plan moves to IN_INSPECTION, creates MaterialTicket + GarmentLot
  const b1Res = await verifyInboundPlan(`${multiPlan._id}_batch_1`, {
    isMatchedWithPlan: true,
    supplierDeliveryCode: 'DN-B1',
    verifiedItems: [{ rawMaterialId: fabric._id, actualVerifiedPassedQty: 60, actualDefectiveOrShortQty: 0 }],
  }, tech);
  assert.equal(b1Res.plan.status, 'IN_INSPECTION');
  assert.ok(b1Res.ticket);
  assert.match(b1Res.ticket.ticketCode, /^PNNL-/);
  assert.equal(b1Res.ticket.receiptLines[0].rolls.length, 2);
  assert.ok(b1Res.ticket.receiptLines[0].lotId);

  const createdLot = await GarmentLot.findById(b1Res.ticket.receiptLines[0].lotId).lean();
  assert.equal(createdLot.lotType, 'RAW_MATERIAL');
  assert.equal(createdLot.status, 'REQUESTED');

  // Batch 2 verified MATCHED -> plan moves to VERIFIED_MATCHED
  const b2Res = await verifyInboundPlan(String(multiPlan._id), {
    batchNumber: 2,
    isMatchedWithPlan: true,
    verifiedItems: [{ rawMaterialId: fabric._id, actualVerifiedPassedQty: 40, actualDefectiveOrShortQty: 0 }],
  }, tech);
  assert.equal(b2Res.plan.status, 'VERIFIED_MATCHED');

  // Single-batch plan with DEVIATION_REPORTED (missing summary -> 400, valid -> flags contract + notifies accountant)
  const devPlan = await MaterialInboundPlan.create({
    planCode: `KH-DEV-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }],
  });

  await assert.rejects(
    () => verifyInboundPlan(String(devPlan._id), { isMatchedWithPlan: false, deviationSummary: '  ' }, tech),
    { status: 400 }
  );

  const devRes = await verifyInboundPlan(String(devPlan._id), {
    isMatchedWithPlan: false,
    deviationSummary: 'Thiếu 10m vải do lỗi nhuộm',
    createInboundRequest: true,
    verifiedItems: [{ rawMaterialId: fabric._id, actualVerifiedPassedQty: 40, actualDefectiveOrShortQty: 10, defectReason: 'Loang màu' }],
  }, tech);
  assert.equal(devRes.plan.status, 'DEVIATION_REPORTED');
  assert.ok(devRes.ticket);
  assert.equal((await SupplierContract.findById(contract._id).lean()).status, 'DEVIATION_FLAGGED');
  const notifCount = await Notification.countDocuments({ type: 'CONTRACT_DEVIATION' });
  assert.ok(notifCount >= 1);

  // Multi-batch plan with batch-level DEVIATION_REPORTED (sets targetBatch.deviationResolution & plan DEVIATION_REPORTED)
  const multiDevPlan = await MaterialInboundPlan.create({
    planCode: `KH-MDEV-${uid()}`,
    contractId: contract._id,
    supplierId: supplier._id,
    scheduledDeliveryDate: new Date(),
    createdByAccountantId: accountant._id,
    status: 'SCHEDULED',
    totalBatches: 2,
    expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }],
    batches: [
      { batchNumber: 1, scheduledDeliveryDate: new Date(), status: 'SCHEDULED', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 30 }] },
      { batchNumber: 2, scheduledDeliveryDate: new Date(), status: 'SCHEDULED', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 20 }] },
    ],
  });
  const mDevRes = await verifyInboundPlan(`${multiDevPlan._id}_batch_1`, {
    isMatchedWithPlan: false,
    deviationSummary: 'Đợt 1 rách biên vải 5m',
    verifiedItems: [{ rawMaterialId: fabric._id, actualVerifiedPassedQty: 25, actualDefectiveOrShortQty: 5 }],
  }, tech);
  assert.equal(mDevRes.plan.status, 'DEVIATION_REPORTED');
  assert.equal(mDevRes.plan.batches[0].deviationResolution.status, 'UNRESOLVED');
  assert.equal(mDevRes.ticket, null);
});

test('TC-09: createDirectInboundRequest (vải + phụ liệu, NCC danh mục & nhập tay) và listInboundRequests', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'Kỹ thuật Trực Tiếp' });
  const supplier = await createSupplier({ supplierName: 'NCC Đồng Xuân' });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', materialName: 'Vải Lanh' });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY', materialName: 'Chỉ may trắng' });
  const loc = await createLocation({ warehouseType: 'RAW_MATERIAL' });

  // Validation checks
  await assert.rejects(() => createDirectInboundRequest({ supplierId: 'bad', items: [] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: new mongoose.Types.ObjectId(), items: [] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ items: [] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierName: 'A'.repeat(161), items: [] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: 'bad' }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: fabric._id }, { rawMaterialId: fabric._id }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: new mongoose.Types.ObjectId() }] }, tech), { status: 400 });

  // Fabric roll detail validation
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: fabric._id, rollDetails: [] }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: fabric._id, rollDetails: [{ rollQty: 0, lengthMeters: 50, rollPrice: 1000 }] }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: fabric._id, rollDetails: [{ rollQty: 1, lengthMeters: 0, rollPrice: 1000 }] }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: fabric._id, rollDetails: [{ rollQty: 1, lengthMeters: 50, rollPrice: 0 }] }] }, tech), { status: 400 });

  // Auxiliary qty/price validation
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: aux._id, quantity: 0, unitPrice: 1000 }] }, tech), { status: 400 });
  await assert.rejects(() => createDirectInboundRequest({ supplierId: supplier._id, items: [{ rawMaterialId: aux._id, quantity: 10, unitPrice: 0 }] }, tech), { status: 400 });

  // Happy path 1: Catalog supplier with fabric + auxiliary + invoice images
  const ticket1 = await createDirectInboundRequest(
    {
      supplierId: supplier._id,
      supplierDeliveryCode: 'HD-NGOAI-01',
      note: 'Mua gấp cho đơn hàng mẫu',
      invoiceImages: [{ url: 'https://cdn.test/inv1.jpg', publicId: 'inv/1', fileName: 'hoadon.jpg' }],
      items: [
        { rawMaterialId: fabric._id, rollDetails: [{ rollQty: 2, lengthMeters: 25, rollPrice: 2000000, note: 'Cuộn đẹp' }] },
        { rawMaterialId: aux._id, quantity: 100, unitPrice: 5000 },
      ],
    },
    tech
  );
  assert.equal(ticket1.receiptSource, 'DIRECT');
  assert.equal(ticket1.totalDirectAmount, 4500000);
  assert.equal(ticket1.receiptLines[0].rolls.length, 2);
  assert.equal(ticket1.receiptLines[0].acceptedQty, 50);
  assert.equal(ticket1.receiptLines[1].acceptedQty, 100);

  // Happy path 2: Free-typed supplierName
  const ticket2 = await createDirectInboundRequest(
    {
      supplierName: 'Chợ Ninh Hiệp - Quầy 12',
      items: [{ rawMaterialId: aux._id, quantity: 20, unitPrice: 2000 }],
    },
    tech
  );
  assert.equal(ticket2.purchaseSourceName, 'Chợ Ninh Hiệp - Quầy 12');

  // Attach a FabricRoll to ticket1 so listInboundRequests populates line.fabricRolls
  await FabricRoll.create({
    rollBarcode: `ROLL-DIR-${uid()}`,
    rawMaterialId: fabric._id,
    inboundTicketId: ticket1._id,
    locationId: loc._id,
    initialLengthMeters: 25,
    currentLengthMeters: 25,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });

  const readyList = await listInboundRequests({ status: 'READY_TO_CONFIRM', search: 'HD-NGOAI' }, tech);
  assert.equal(readyList.length, 1);
  assert.equal(readyList[0].receiptLines[0].fabricRolls.length, 1);

  const allCompleted = await listInboundRequests({ status: 'COMPLETED' }, tech);
  assert.equal(allCompleted.length, 0);
});

// ============================================================================
// GROUP 4: RAW MATERIALS & CATEGORIES (rawMaterials.service.js)
// ============================================================================

test('TC-10: CRUD Danh mục nguyên phụ liệu (auto-seed, create, update, chặn xóa khi còn NPL) và getRawMaterialMeta', async () => {
  assert.ok(DEFAULT_CATEGORIES.length >= 10);

  // listCategories auto-seeds DEFAULT_CATEGORIES
  const seeded = await listCategories();
  assert.equal(seeded.length, DEFAULT_CATEGORIES.length);

  // Validation errors on createCategory
  await assert.rejects(() => createCategory({ categoryName: '', materialType: 'FABRIC' }), { status: 400 });
  await assert.rejects(() => createCategory({ categoryName: 'Lụa', materialType: 'INVALID' }), { status: 400 });

  // Create with auto-generated code and custom code
  const autoCat = await createCategory({ categoryName: 'Vải Lụa Tơ Tằm', materialType: 'FABRIC', description: 'Lụa cao cấp' });
  assert.match(autoCat.categoryCode, /^CAT-FAB-/);
  assert.equal(autoCat.itemCount, 0);

  const customCat = await createCategory({ categoryCode: 'ZIP_GOLD', categoryName: 'Khóa kéo đồng vàng', materialType: 'AUXILIARY', displayOrder: 3 });
  assert.equal(customCat.categoryCode, 'ZIP_GOLD');

  // Duplicate code / duplicate name -> 409
  await assert.rejects(() => createCategory({ categoryCode: 'ZIP_GOLD', categoryName: 'Tên khác', materialType: 'AUXILIARY' }), { status: 409 });
  await assert.rejects(() => createCategory({ categoryName: '  vải lụa tơ tằm  ', materialType: 'FABRIC' }), { status: 409 });

  // updateCategory happy path & errors
  await assert.rejects(() => updateCategory('bad-id', {}), { status: 400 });
  await assert.rejects(() => updateCategory(String(new mongoose.Types.ObjectId()), {}), { status: 404 });
  await assert.rejects(() => updateCategory(String(customCat._id), { categoryName: 'Vải Lụa Tơ Tằm' }), { status: 409 });

  const updated = await updateCategory(String(customCat._id), {
    categoryName: 'Khóa kéo đồng cao cấp',
    description: 'Mới cập nhật',
    displayOrder: 5,
    isActive: true,
  });
  assert.equal(updated.categoryName, 'Khóa kéo đồng cao cấp');
  assert.equal(updated.displayOrder, 5);

  // deleteCategory blocked while category contains RawMaterial
  await assert.rejects(() => deleteCategory('bad-id'), { status: 400 });
  await assert.rejects(() => deleteCategory(String(new mongoose.Types.ObjectId())), { status: 404 });
  const rm = await createRawMaterialDoc({ materialType: 'AUXILIARY', category: 'ZIP_GOLD' });
  await assert.rejects(() => deleteCategory(String(customCat._id)), { status: 400, itemCount: 1 });

  // Remove material -> deleteCategory succeeds
  await RawMaterial.findByIdAndDelete(rm._id);
  const deleted = await deleteCategory(String(customCat._id));
  assert.equal(deleted.success, true);

  // getRawMaterialMeta
  await createSupplier({ supplierName: 'NCC Meta' });
  const meta = await getRawMaterialMeta();
  assert.equal(meta.suppliers.length, 1);
  assert.ok(meta.units.length > 0);
  assert.equal(meta.types.length, 2);
});

test('TC-11: toMaterialInitialsPrefix, previewRawMaterialCode và createRawMaterial (Owner vs Kỹ thuật viên + chặn trùng thông số)', async () => {
  assert.equal(toMaterialInitialsPrefix('Vải Cotton Đen'), 'VCD');
  assert.equal(toMaterialInitialsPrefix('Kaki'), 'KA');
  assert.equal(toMaterialInitialsPrefix(''), 'NL');

  await listCategories(); // seed defaults
  await SystemSetting.create({ settingKey: 'GLOBAL_CONFIG', defaultFifoAgingAlertDays: 75 });

  const emptyPreview = await previewRawMaterialCode({ materialType: 'FABRIC', materialName: '  ' });
  assert.equal(emptyPreview.materialCode, '');
  const fabPreview = await previewRawMaterialCode({ materialType: 'FABRIC', materialName: 'Vải Linen Xanh' });
  assert.equal(fabPreview.materialCode, 'CV-VLX-001');

  const owner = await createUser('OWNER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const activeSup = await createSupplier({ supplierName: 'NCC Hoạt Động' });
  const inactiveSup = await createSupplier({ supplierName: 'NCC Ngừng', isActive: false });
  await MaterialCategory.create({ categoryCode: 'CAT_OFF', categoryName: 'DM Ngừng', materialType: 'AUXILIARY', isActive: false });

  // Validation errors
  await assert.rejects(() => createRawMaterial({ materialName: '' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'BAD' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'AUXILIARY', category: 'CAT_OFF' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'AUXILIARY', category: 'NO_EXIST' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'PIECE' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', widthCm: 5 }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', gsm: 5000 }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', supplierId: 'bad' }, owner), { status: 400 });
  await assert.rejects(() => createRawMaterial({ materialName: 'X', materialType: 'FABRIC', category: 'FABRIC_ROLL', unit: 'METER', supplierId: inactiveSup._id }, owner), { status: 400 });

  // Owner creates fabric with full cost/supplier/images
  const fab = await createRawMaterial(
    {
      materialName: 'Vải Linen Xanh',
      materialType: 'FABRIC',
      category: 'FABRIC_ROLL',
      unit: 'm',
      color: 'Xanh Navy',
      widthCm: 150,
      gsm: 180,
      unitCost: 95000,
      safetyStockThreshold: 30,
      supplierId: activeSup._id,
      images: [
        { url: 'https://cdn.test/img1.jpg', publicId: 'pub-1', fileName: '1.jpg' },
        'https://cdn.test/img1.jpg', // duplicate ignored
        'https://cdn.test/img2.jpg',
      ],
    },
    owner
  );
  assert.equal(fab.materialCode, 'CV-VLX-001');
  assert.equal(fab.unit, 'METER');
  assert.equal(fab.unitCost, 95000);
  assert.equal(fab.images.length, 2);
  assert.equal(fab.fifoAgingThresholdDays, 75);

  // Duplicate 4-field spec rejected -> 409
  await assert.rejects(
    () => createRawMaterial({
      materialName: '  vải linen xanh ', materialType: 'FABRIC', category: 'FABRIC_ROLL',
      unit: 'METER', color: 'xanh navy', widthCm: 150, gsm: 180,
    }, owner),
    { status: 409 }
  );

  // Technician creates auxiliary: cost/safetyStock/supplierId forced to 0/null
  const aux = await createRawMaterial(
    {
      materialName: 'Cúc Nhựa 4 Lỗ',
      materialType: 'AUXILIARY',
      category: 'BUTTON',
      unit: 'PIECE',
      color: 'Đen',
      unitCost: 9999,
      safetyStockThreshold: 50,
      supplierId: activeSup._id,
      imageUrl: 'https://cdn.test/btn.jpg',
      imagePublicId: 'pub-btn',
    },
    tech
  );
  assert.match(aux.materialCode, /^PL-CN4L-/);
  assert.equal(aux.unitCost, 0);
  assert.equal(aux.safetyStockThreshold, 0);
  assert.equal(aux.supplierId, null);
  assert.equal(aux.images.length, 1);
});

test('TC-12: listRawMaterials (filter/sort/lowStock), getRawMaterialById, updateRawMaterial (xóa ảnh Cloudinary cũ) và toggleRawMaterialStatus', async () => {
  await listCategories();
  const owner = await createUser('OWNER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const sup1 = await createSupplier({ supplierName: 'NCC Một' });
  const sup2 = await createSupplier({ supplierName: 'NCC Hai' });

  const mat1 = await createRawMaterialDoc({
    materialCode: 'CV-A-001', materialName: 'Vải A', materialType: 'FABRIC',
    category: 'FABRIC_ROLL', unit: 'METER', color: 'Đỏ', widthCm: 150, gsm: 200,
    onHandQty: 5, safetyStockThreshold: 20, supplierId: sup1._id, isActive: true,
  });
  await RawMaterial.updateOne(
    { _id: mat1._id },
    { $set: { images: [{ url: 'https://cdn.test/old.jpg', publicId: 'old-pub-id' }], imageUrl: 'https://cdn.test/old.jpg', imagePublicId: 'old-pub-id' } }
  );
  const mat2 = await createRawMaterialDoc({
    materialCode: 'PL-B-001', materialName: 'Phụ liệu B', materialType: 'AUXILIARY',
    category: 'BUTTON', unit: 'PIECE', color: 'Trắng', onHandQty: 200, safetyStockThreshold: 10,
    supplierId: sup2._id, isActive: false,
  });

  // listRawMaterials with all filters & sorts
  const r1 = await listRawMaterials({ status: 'ACTIVE', materialType: 'FABRIC', category: 'FABRIC_ROLL', supplierId: sup1._id, search: 'Đỏ', lowStock: 'true', sortBy: 'code_asc' });
  assert.equal(r1.items.length, 1);
  assert.equal(r1.items[0].isLowStock, true);
  assert.equal(r1.stats.lowStockMaterials, 1);

  assert.equal((await listRawMaterials({ status: 'INACTIVE', sortBy: 'name_asc' })).items.length, 1);
  assert.equal((await listRawMaterials({ sortBy: 'onHand_desc' })).items[0].materialCode, 'PL-B-001');
  assert.equal((await listRawMaterials({ sortBy: 'onHand_asc' })).items[0].materialCode, 'CV-A-001');

  // getRawMaterialById errors & happy path
  await assert.rejects(() => getRawMaterialById('bad-id'), { status: 400 });
  await assert.rejects(() => getRawMaterialById(String(new mongoose.Types.ObjectId())), { status: 404 });
  const detail = await getRawMaterialById(String(mat1._id));
  assert.equal(detail.availableQty, 5);

  // updateRawMaterial validation errors
  await assert.rejects(() => updateRawMaterial('bad', {}, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(new mongoose.Types.ObjectId()), {}, owner), { status: 404 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { materialCode: 'PL-B-001' }, owner), { status: 409 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { category: 'BAD_CAT' }, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { unit: 'PIECE' }, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { gsm: 9999 }, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { widthCm: 2 }, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { supplierId: 'bad' }, owner), { status: 400 });
  await assert.rejects(() => updateRawMaterial(String(mat1._id), { supplierId: new mongoose.Types.ObjectId() }, owner), { status: 400 });

  // Owner updates material & replaces images (triggers destroyMaterialImages mocked)
  const destroyedIds = [];
  const updated = await withCloudinaryMock(
    { destroy: async (pid) => { destroyedIds.push(pid); return { result: 'ok' }; } },
    () => updateRawMaterial(String(mat1._id), {
      materialCode: 'CV-A-009',
      materialName: 'Vải A Nâng Cấp',
      color: 'Đỏ Đô',
      gsm: 220,
      widthCm: 160,
      unitCost: 110000,
      safetyStockThreshold: 25,
      fifoAgingThresholdDays: 120,
      supplierId: sup2._id,
      images: [{ url: 'https://cdn.test/new.jpg', publicId: 'new-pub-id' }],
    }, owner)
  );
  assert.equal(updated.materialCode, 'CV-A-009');
  assert.equal(updated.unitCost, 110000);
  assert.deepEqual(destroyedIds, ['old-pub-id']);

  // Owner clears supplierId; technician cannot modify unitCost
  const clearedSup = await updateRawMaterial(String(mat1._id), { supplierId: null, isActive: true }, owner);
  assert.equal(clearedSup.supplierId, null);
  const techUpd = await updateRawMaterial(String(mat1._id), { unitCost: 1, color: 'Đỏ Đậm' }, tech);
  assert.equal(techUpd.unitCost, 110000);
  assert.equal(techUpd.color, 'Đỏ Đậm');

  // toggleRawMaterialStatus
  await assert.rejects(() => toggleRawMaterialStatus('bad'), { status: 400 });
  await assert.rejects(() => toggleRawMaterialStatus(String(new mongoose.Types.ObjectId())), { status: 404 });
  const t1 = await toggleRawMaterialStatus(String(mat1._id));
  assert.equal(t1.isActive, false);
  const t2 = await toggleRawMaterialStatus(String(mat1._id));
  assert.equal(t2.isActive, true);
});

// ============================================================================
// GROUP 5: REMNANT RETURN (remnantReturn.service.js)
// ============================================================================

async function seedIssuedFabricFixture() {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const seller = await createUser('SELLER');
  const supplier = await createSupplier();
  const loc = await createLocation({ warehouseType: 'RAW_MATERIAL', capacityUnit: 'METER', maxCapacity: 500 });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', onHandQty: 0, unitCost: 100000, supplierId: supplier._id });

  const roll1 = await FabricRoll.create({
    rollBarcode: `ROLL-R1-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    supplierNameSnapshot: supplier.supplierName,
    measuredWidthCm: 150,
    initialLengthMeters: 50,
    currentLengthMeters: 0,
    unitCostPerMeter: 100000,
    locationId: loc._id,
    fifoInboundTimestamp: new Date(Date.now() - 10 * 86400_000),
    status: 'DEPLETED',
  });
  const roll2 = await FabricRoll.create({
    rollBarcode: `ROLL-R2-${uid()}`,
    rawMaterialId: fabric._id,
    supplierId: supplier._id,
    supplierNameSnapshot: supplier.supplierName,
    measuredWidthCm: 150,
    initialLengthMeters: 40,
    currentLengthMeters: 0,
    unitCostPerMeter: 120000,
    locationId: loc._id,
    fifoInboundTimestamp: new Date(Date.now() - 3 * 86400_000),
    status: 'DEPLETED',
  });

  const outbound = await MaterialTicket.create({
    ticketCode: `PXNL-${uid()}`,
    ticketType: 'OUTBOUND_FOR_CUTTING',
    status: 'WAITING_REMNANT_RETURN',
    department: 'XƯỞNG MAY',
    purpose: 'Cắt áo sơ mi lô 1',
    createdByUserId: tech._id,
    createdByManagerId: manager._id,
    confirmedAt: new Date(),
    lines: [
      {
        rawMaterialId: fabric._id,
        materialCode: fabric.materialCode,
        materialName: fabric.materialName,
        unit: 'METER',
        quantity: 90,
        sources: [
          { kind: 'ROLL', objectId: roll1._id, barcode: roll1.rollBarcode, locationId: loc._id, quantity: 50 },
          { kind: 'ROLL', objectId: roll2._id, barcode: roll2.rollBarcode, locationId: loc._id, quantity: 40 },
        ],
      },
    ],
  });

  return { manager, tech, seller, supplier, loc, fabric, roll1, roll2, outbound };
}

test('TC-13: lookupRemnantSources, submitRemnantReturn (đạt ngưỡng, khúc rời, dưới ngưỡng, dùng hết, không nhập lại) và syncOutboundRemnantStatus', async () => {
  const fx = await seedIssuedFabricFixture();

  // lookupRemnantSources errors & happy path
  await assert.rejects(() => lookupRemnantSources(''), { code: 'BARCODE_REQUIRED', status: 400 });
  await assert.rejects(() => lookupRemnantSources('UNKNOWN-ROLL'), { code: 'ROLL_NOT_FOUND', status: 404 });

  const looked = await lookupRemnantSources(fx.roll1.rollBarcode);
  assert.equal(looked.roll.barcode, fx.roll1.rollBarcode);
  assert.equal(looked.issues.length, 1);
  assert.equal(looked.issues[0].availableLengthMeters, 50);

  // Legacy items-based outbound lookup
  const legacyRoll = await FabricRoll.create({
    rollBarcode: `ROLL-LEG-${uid()}`, rawMaterialId: fx.fabric._id, initialLengthMeters: 30,
    currentLengthMeters: 0, fifoInboundTimestamp: new Date(), status: 'DEPLETED',
  });
  const legacyTicket = await MaterialTicket.create({
    ticketCode: `PXNL-LEG-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'COMPLETED',
    createdByUserId: fx.tech._id, createdByManagerId: fx.manager._id,
    items: [{
      rawMaterialId: fx.fabric._id, fabricRollId: legacyRoll._id, rollBarcode: legacyRoll.rollBarcode,
      designatedFifoLocationId: fx.loc._id, expectedQty: 30, scannedQty: 30, isScannedCompleted: true,
    }],
  });
  const legLooked = await lookupRemnantSources(legacyRoll.rollBarcode, legacyTicket._id);
  assert.equal(legLooked.issues[0].issuedLengthMeters, 30);

  // submitRemnantReturn validation & permission checks
  await assert.rejects(() => submitRemnantReturn({}, fx.seller), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => submitRemnantReturn({ operationKey: 'short' }, fx.tech), { code: 'OPERATION_KEY_REQUIRED' });
  await assert.rejects(() => submitRemnantReturn({ operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode }, fx.tech), { code: 'SOURCE_SELECTION_REQUIRED' });
  await assert.rejects(() => submitRemnantReturn({ operationKey: 'op-key-123456', barcode: 'NO-ROLL', outboundLineIndex: 0, outboundSourceIndex: 0 }, fx.tech), { code: 'ROLL_NOT_FOUND', status: 404 });
  await assert.rejects(() => submitRemnantReturn({ operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundLineIndex: 0, outboundSourceIndex: 0, returnKind: 'BAD' }, fx.tech), { status: 400 });
  await assert.rejects(() => submitRemnantReturn({ operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundLineIndex: 0, outboundSourceIndex: 0, measuredRemnantLengthMeters: 1.2345 }, fx.tech), { status: 400 });
  await assert.rejects(() => submitRemnantReturn({
    operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundTicketId: fx.outbound._id,
    outboundLineIndex: 0, outboundSourceIndex: 0, measuredRemnantLengthMeters: 5, doNotReturnToWarehouse: true, conditionNote: 'ngắn',
  }, fx.tech), { code: 'NO_RETURN_REASON_REQUIRED' });
  await assert.rejects(() => submitRemnantReturn({
    operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundTicketId: fx.outbound._id,
    outboundLineIndex: 0, outboundSourceIndex: 0, measuredRemnantLengthMeters: 5, returnKind: 'SEPARATE_PIECES',
    pieces: [{ lengthMeters: 2 }],
  }, fx.tech), { status: 400 });
  await assert.rejects(() => submitRemnantReturn({
    operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundTicketId: fx.outbound._id,
    outboundLineIndex: 0, outboundSourceIndex: 0, measuredRemnantLengthMeters: 5, reusable: false,
  }, fx.tech), { code: 'NOT_REUSABLE', status: 409 });
  await assert.rejects(() => submitRemnantReturn({
    operationKey: 'op-key-123456', barcode: fx.roll1.rollBarcode, outboundTicketId: fx.outbound._id,
    outboundLineIndex: 0, outboundSourceIndex: 0, measuredRemnantLengthMeters: 99,
  }, fx.tech), { code: 'RETURN_EXCEEDS_ISSUE', status: 409 });

  // 1. Above threshold ORIGINAL_ROLL -> WAITING_WAREHOUSE_CONFIRMATION + idempotency + conflict
  const op1 = `op-orig-${uid()}`;
  const req1 = await submitRemnantReturn({
    operationKey: op1, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 10, consumedCuttingLengthMeters: 40,
    returnKind: 'ORIGINAL_ROLL', conditionNote: 'Vải còn tốt',
  }, fx.tech);
  assert.equal(req1.recovery.status, 'WAITING_WAREHOUSE_CONFIRMATION');
  assert.equal(req1.isAboveThreshold, true);

  // Replay identical operationKey -> alreadyProcessed
  const replay = await submitRemnantReturn({
    operationKey: op1, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 10, returnKind: 'ORIGINAL_ROLL',
  }, fx.tech);
  assert.equal(replay.alreadyProcessed, true);
  // Conflicting payload on same operationKey -> 409
  await assert.rejects(() => submitRemnantReturn({
    operationKey: op1, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 12, returnKind: 'ORIGINAL_ROLL',
  }, fx.tech), { code: 'OPERATION_CONFLICT', status: 409 });

  // 2. Below threshold (< 2m) on roll2 -> SCRAPPED_BELOW_THRESHOLD
  const reqScrap = await submitRemnantReturn({
    operationKey: `op-scrap-${uid()}`, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1,
    barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 1.5,
  }, fx.tech);
  assert.equal(reqScrap.recovery.status, 'SCRAPPED_BELOW_THRESHOLD');
  assert.equal(reqScrap.isAboveThreshold, false);
  // Roll2 already scrapped -> subsequent attempt rejected
  await assert.rejects(() => submitRemnantReturn({
    operationKey: `op-scrap2-${uid()}`, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1,
    barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 1,
  }, fx.tech), { code: 'SCRAP_FINALIZED', status: 409 });

  // 3. fullyConsumed & doNotReturnToWarehouse on another outbound ticket -> auto-completes outbound
  const fx2 = await seedIssuedFabricFixture();
  const reqFull = await submitRemnantReturn({
    operationKey: `op-full-${uid()}`, outboundTicketId: fx2.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx2.roll1.rollBarcode, fullyConsumed: true,
  }, fx2.tech);
  assert.equal(reqFull.recovery.status, 'FULLY_CONSUMED');
  assert.equal(reqFull.outboundStatus, 'WAITING_REMNANT_RETURN');

  const reqNoRet = await submitRemnantReturn({
    operationKey: `op-noret-${uid()}`, outboundTicketId: fx2.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1,
    barcode: fx2.roll2.rollBarcode, measuredRemnantLengthMeters: 5, doNotReturnToWarehouse: true,
    conditionNote: 'Vải bị dính dầu máy không thể tái sử dụng',
  }, fx2.tech);
  assert.equal(reqNoRet.recovery.status, 'NO_RETURN_DAMAGED');
  assert.equal(reqNoRet.outboundStatus, 'COMPLETED');
  assert.equal(await syncOutboundRemnantStatus(null), null);
});

test('TC-14: submitMergedRemnantReturn — gom nhiều cây vải thừa đạt ngưỡng, dưới ngưỡng và kiểm tra lỗi', async () => {
  const fx = await seedIssuedFabricFixture();

  // Validation errors
  await assert.rejects(() => submitMergedRemnantReturn({}, fx.seller), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => submitMergedRemnantReturn({ operationKey: 'bad' }, fx.tech), { code: 'OPERATION_KEY_REQUIRED' });
  await assert.rejects(() => submitMergedRemnantReturn({ operationKey: 'merge-op-0001', sources: [{}] }, fx.tech), { code: 'MERGE_MIN_SOURCES' });
  await assert.rejects(() => submitMergedRemnantReturn({ operationKey: 'merge-op-0001', sources: [{}, {}], targetRollBarcode: '' }, fx.tech), { code: 'TARGET_BARCODE_REQUIRED' });
  await assert.rejects(() => submitMergedRemnantReturn({
    operationKey: 'merge-op-0001', targetRollBarcode: 'OTHER',
    sources: [
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0, barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 5 },
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1, barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 4 },
    ],
  }, fx.tech), { code: 'INVALID_TARGET_BARCODE' });

  // Above threshold merge -> WAITING_WAREHOUSE_CONFIRMATION
  const opMerge = `merge-op-${uid()}`;
  const res = await submitMergedRemnantReturn({
    operationKey: opMerge,
    targetRollBarcode: fx.roll1.rollBarcode,
    conditionNote: 'Gom 2 cây cùng mã vải',
    sources: [
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0, barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 6 },
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1, barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 4 },
    ],
  }, fx.tech);
  assert.equal(res.recovery.isMergedReturn, true);
  assert.equal(res.recovery.measuredRemnantLengthMeters, 10);
  assert.equal(res.recovery.status, 'WAITING_WAREHOUSE_CONFIRMATION');
  assert.equal(res.recovery.mergedSources.length, 2);

  // Idempotent replay
  const replay = await submitMergedRemnantReturn({ operationKey: opMerge }, fx.tech);
  assert.equal(replay.alreadyProcessed, true);

  // Already recovered roll rejected
  await assert.rejects(() => submitMergedRemnantReturn({
    operationKey: `merge-dup-${uid()}`,
    targetRollBarcode: fx.roll1.rollBarcode,
    sources: [
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0, barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 2 },
      { outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1, barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 2 },
    ],
  }, fx.tech), { code: 'ALREADY_RECOVERED', status: 409 });

  // Below threshold merge -> SCRAPPED_BELOW_THRESHOLD & settles outbound ticket
  const fx2 = await seedIssuedFabricFixture();
  const scrapMerge = await submitMergedRemnantReturn({
    operationKey: `merge-scr-${uid()}`,
    targetRollBarcode: fx2.roll1.rollBarcode,
    sources: [
      { outboundTicketId: fx2.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0, barcode: fx2.roll1.rollBarcode, measuredRemnantLengthMeters: 0.8 },
      { outboundTicketId: fx2.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1, barcode: fx2.roll2.rollBarcode, measuredRemnantLengthMeters: 0.7 },
    ],
  }, fx2.tech);
  assert.equal(scrapMerge.isAboveThreshold, false);
  assert.equal(scrapMerge.recovery.status, 'SCRAPPED_BELOW_THRESHOLD');
  assert.equal((await MaterialTicket.findById(fx2.outbound._id).lean()).status, 'COMPLETED');
});

test('TC-15: listRemnantReturns, reportRemnantDiscrepancy và closeRemnantReturn', async () => {
  const fx = await seedIssuedFabricFixture();
  const submitted = await submitRemnantReturn({
    operationKey: `op-list-${uid()}`, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 8,
  }, fx.tech);
  const reqId = submitted.recovery._id;

  // Permission guards
  await assert.rejects(() => listRemnantReturns(fx.tech), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => reportRemnantDiscrepancy(reqId, 'Lệch', fx.tech), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => closeRemnantReturn(reqId, 'REJECTED', fx.tech), { code: 'FORBIDDEN', status: 403 });

  const list = await listRemnantReturns(fx.manager);
  assert.equal(list.length, 1);

  // Validation & reportRemnantDiscrepancy
  await assert.rejects(() => reportRemnantDiscrepancy(reqId, '   ', fx.manager), { status: 400 });
  const disc = await reportRemnantDiscrepancy(reqId, 'Thực đo chỉ còn 6m', fx.manager);
  assert.equal(disc.status, 'DISCREPANCY_REPORTED');
  // Calling reportRemnantDiscrepancy again fails (not WAITING_WAREHOUSE_CONFIRMATION)
  await assert.rejects(() => reportRemnantDiscrepancy(reqId, 'Lần 2', fx.manager), { code: 'REQUEST_CHANGED', status: 409 });

  // closeRemnantReturn validation & success (DISCREPANCY_REPORTED is still pending)
  await assert.rejects(() => closeRemnantReturn(reqId, 'INVALID', fx.manager), { status: 400 });
  const closed = await closeRemnantReturn(reqId, 'REJECTED', fx.manager);
  assert.equal(closed.status, 'REJECTED');
  // Closing again fails
  await assert.rejects(() => closeRemnantReturn(reqId, 'CANCELLED', fx.manager), { code: 'REQUEST_CHANGED', status: 409 });
});

test('TC-16: confirmRemnantReturn — xác nhận nhập lại cây gốc, khúc rời (SEPARATE_PIECES), gom cây (weighted cost + FIFO) và chặn khóa kiểm kê', async () => {
  const fx = await seedIssuedFabricFixture();

  // Case A: ORIGINAL_ROLL + error checks + stocktake lock
  const origReq = (await submitRemnantReturn({
    operationKey: `op-cfm-a-${uid()}`, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0,
    barcode: fx.roll1.rollBarcode, measuredRemnantLengthMeters: 12, returnKind: 'ORIGINAL_ROLL',
  }, fx.tech)).recovery;

  await assert.rejects(() => confirmRemnantReturn(origReq._id, {}, fx.tech), { code: 'FORBIDDEN', status: 403 });
  await assert.rejects(() => confirmRemnantReturn(new mongoose.Types.ObjectId(), {}, fx.manager), { code: 'REQUEST_NOT_FOUND', status: 404 });
  await assert.rejects(() => confirmRemnantReturn(origReq._id, { barcode: 'WRONG', lengthMeters: 12 }, fx.manager), { code: 'BARCODE_MISMATCH', status: 409 });
  await assert.rejects(() => confirmRemnantReturn(origReq._id, { barcode: fx.roll1.rollBarcode, lengthMeters: 10 }, fx.manager), { code: 'QUANTITY_MISMATCH', status: 409 });

  // Stocktake lock guard -> 409 STOCKTAKE_LOCKED
  const activeSt = await StocktakeSession.create({
    sessionCode: `KK-LOCK-${uid()}`, warehouseType: 'RAW_MATERIAL',
    createdByManagerId: fx.manager._id, status: 'FROZEN_COUNTING',
  });
  await assert.rejects(
    () => confirmRemnantReturn(origReq._id, { barcode: fx.roll1.rollBarcode, lengthMeters: 12 }, fx.manager),
    { code: 'STOCKTAKE_LOCKED', status: 409 }
  );
  await StocktakeSession.findByIdAndDelete(activeSt._id);

  // Confirm ORIGINAL_ROLL happy path
  const cfmA = await confirmRemnantReturn(origReq._id, { barcode: fx.roll1.rollBarcode, lengthMeters: 12 }, fx.manager);
  assert.equal(cfmA.request.status, 'WAITING_PUTAWAY_SCAN');
  assert.ok(cfmA.receiptId);
  const updatedRoll1 = await FabricRoll.findById(fx.roll1._id).lean();
  assert.equal(updatedRoll1.status, 'QC_PASSED');
  assert.equal(updatedRoll1.currentLengthMeters, 12);
  assert.equal((await RawMaterial.findById(fx.fabric._id).lean()).onHandQty, 12);
  assert.equal(await InventoryTransaction.countDocuments({ referenceId: cfmA.receiptId }), 1);

  // Idempotent re-confirm returns alreadyProcessed: true
  const cfmReplay = await confirmRemnantReturn(origReq._id, { barcode: fx.roll1.rollBarcode, lengthMeters: 12 }, fx.manager);
  assert.equal(cfmReplay.alreadyProcessed, true);

  // Case B: SEPARATE_PIECES on roll2 -> creates 2 new REM-... FabricRolls and completes outbound
  const piecesReq = (await submitRemnantReturn({
    operationKey: `op-cfm-b-${uid()}`, outboundTicketId: fx.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1,
    barcode: fx.roll2.rollBarcode, measuredRemnantLengthMeters: 7, returnKind: 'SEPARATE_PIECES',
    pieces: [{ lengthMeters: 4 }, { lengthMeters: 3 }],
  }, fx.tech)).recovery;
  const cfmB = await confirmRemnantReturn(piecesReq._id, { barcode: fx.roll2.rollBarcode, lengthMeters: 7, locationId: fx.loc._id }, fx.manager);
  assert.equal(cfmB.rolls.length, 2);
  assert.match(cfmB.rolls[0].barcode, /^REM-/);
  assert.equal(cfmB.outboundStatus, 'COMPLETED');

  // Case C: Merged return confirmation -> weighted avg cost & earliest FIFO & mergedIntoRollId
  const fxM = await seedIssuedFabricFixture();
  const mergedReq = (await submitMergedRemnantReturn({
    operationKey: `op-cfm-m-${uid()}`,
    targetRollBarcode: fxM.roll2.rollBarcode,
    sources: [
      { outboundTicketId: fxM.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 0, barcode: fxM.roll1.rollBarcode, measuredRemnantLengthMeters: 6 },
      { outboundTicketId: fxM.outbound._id, outboundLineIndex: 0, outboundSourceIndex: 1, barcode: fxM.roll2.rollBarcode, measuredRemnantLengthMeters: 4 },
    ],
  }, fxM.tech)).recovery;

  const cfmM = await confirmRemnantReturn(mergedReq._id, { barcode: fxM.roll2.rollBarcode, lengthMeters: 10 }, fxM.manager);
  assert.equal(cfmM.outboundStatus, 'COMPLETED');
  const primaryAfter = await FabricRoll.findById(fxM.roll2._id).lean();
  const secondaryAfter = await FabricRoll.findById(fxM.roll1._id).lean();
  // Weighted average: (6*100000 + 4*120000) / 10 = 108000
  assert.equal(primaryAfter.unitCostPerMeter, 108000);
  assert.equal(primaryAfter.isRemnantRoll, true);
  assert.deepEqual(primaryAfter.mergedSourceBarcodes, [fxM.roll1.rollBarcode]);
  assert.equal(String(secondaryAfter.mergedIntoRollId), String(fxM.roll2._id));
});

// ============================================================================
// GROUP 6: LOT MANAGEMENT (lotManagement.service.js)
// ============================================================================

test('TC-17: CRUD Lô hàng (GarmentLot) thành phẩm & nguyên phụ liệu, bộ lọc danh sách và validation', async () => {
  assert.equal(buildLotQrValue('FINISHED_GOODS', 'lot-tp-01'), 'LOT:FG:LOT-TP-01');
  assert.equal(buildLotQrValue('RAW_MATERIAL', 'lot-nl-01'), 'LOT:RM:LOT-NL-01');
  assert.match(await generateNextLotCode('FINISHED_GOODS'), /^LOT-TP-/);

  const tech = await createUser('GARMENT_TECHNICIAN');
  const supplier = await createSupplier({ supplierName: 'NCC Lô Vải' });
  const { sku } = await createProductAndSku();
  const { sku: inactiveSku } = await createProductAndSku({ skuActive: false });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', unit: 'METER', supplierId: supplier._id });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY', unit: 'PIECE', supplierId: supplier._id });
  const inactiveMat = await createRawMaterialDoc({ materialType: 'FABRIC', isActive: false });

  const opts = await getLotFormOptions();
  assert.equal(opts.skus.length, 1);
  assert.equal(opts.materials.length, 2);
  assert.equal(opts.suppliers.length, 1);

  // Create validation errors
  await assert.rejects(() => createGarmentLot({ lotType: 'BAD' }, tech), { code: 'INVALID_LOT_TYPE' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: 'bad' }, tech), { code: 'SKU_REQUIRED' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: new mongoose.Types.ObjectId(), quantity: 5 }, tech), { code: 'SKU_NOT_FOUND', status: 404 });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: inactiveSku._id, quantity: 5 }, tech), { code: 'SKU_OR_PRODUCT_INACTIVE' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 501 }, tech), { code: 'INVALID_QUANTITY' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 5, failedQty: -1 }, tech), { code: 'INVALID_FAILED_QTY' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 5, failedQty: 2, totalQty: 10 }, tech), { code: 'QTY_MISMATCH' });
  await assert.rejects(() => createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 5, lotCode: '@@' }, tech), { code: 'INVALID_LOT_CODE' });

  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: 'bad' }, tech), { code: 'MATERIAL_REQUIRED' });
  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: new mongoose.Types.ObjectId() }, tech), { code: 'MATERIAL_NOT_FOUND', status: 404 });
  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: inactiveMat._id, quantity: 10, supplierId: supplier._id }, tech), { code: 'MATERIAL_INACTIVE' });
  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: aux._id, quantity: 1.5, supplierId: supplier._id }, tech), { code: 'INVALID_INTEGER_QTY' });
  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: fabric._id, quantity: 10 }, tech), { code: 'SUPPLIER_REQUIRED' });
  await assert.rejects(() => createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: fabric._id, quantity: 10, supplierId: new mongoose.Types.ObjectId() }, tech), { code: 'SUPPLIER_NOT_FOUND' });

  // Create FG & RM lots
  const fgLot = await createGarmentLot({
    lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 18, failedQty: 2, totalQty: 20,
    defectCategory: 'SEWING_DEFECT', defectNote: 'Lệch đường may cổ', workshopName: 'Xưởng 1',
    productionOrderCode: 'LSX-01', lotCode: 'LOT-CUSTOM-01',
  }, tech);
  assert.equal(fgLot.lotCode, 'LOT-CUSTOM-01');
  assert.equal(fgLot.qrValue, 'LOT:FG:LOT-CUSTOM-01');

  const rmLot = await createGarmentLot({
    lotType: 'RAW_MATERIAL', rawMaterialId: fabric._id, quantity: 45.5, supplierId: supplier._id,
    supplierLotCode: 'SL-01', dyeLot: 'DYE-A', packageUnit: 'Cuộn', packageCount: 2, unitsPerPackage: 22.75,
  }, tech);
  assert.match(rmLot.lotCode, /^LOT-NL-/);

  // Read & list with search/filters
  await assert.rejects(() => getGarmentLotById('bad'), { code: 'INVALID_LOT_ID' });
  await assert.rejects(() => getGarmentLotById(String(new mongoose.Types.ObjectId())), { code: 'LOT_NOT_FOUND', status: 404 });
  assert.equal((await getGarmentLotById(String(fgLot._id))).lotCode, 'LOT-CUSTOM-01');

  const listed = await listGarmentLots({ lotType: 'FINISHED_GOODS', status: 'DRAFT', search: 'Xưởng 1' });
  assert.equal(listed.lots.length, 1);
  assert.equal(listed.stats.fgCount, 1);
  assert.equal(listed.stats.rmCount, 1);

  // Update DRAFT lot
  await assert.rejects(() => updateGarmentLot('bad', {}), { code: 'INVALID_LOT_ID' });
  await assert.rejects(() => updateGarmentLot(String(new mongoose.Types.ObjectId()), {}), { code: 'LOT_NOT_FOUND', status: 404 });
  const updated = await updateGarmentLot(String(fgLot._id), {
    skuId: sku._id, quantity: 20, failedQty: 0, lotCode: 'LOT-CUSTOM-02',
  });
  assert.equal(updated.lotCode, 'LOT-CUSTOM-02');
  assert.equal(updated.qrValue, 'LOT:FG:LOT-CUSTOM-02');

  // Delete DRAFT lot
  await assert.rejects(() => deleteGarmentLot('bad'), { code: 'INVALID_LOT_ID' });
  await assert.rejects(() => deleteGarmentLot(String(new mongoose.Types.ObjectId())), { code: 'LOT_NOT_FOUND', status: 404 });
  const del = await deleteGarmentLot(String(rmLot._id));
  assert.equal(del.lotCode, rmLot.lotCode);

  // Locked (REQUESTED) lot cannot be updated or deleted
  await GarmentLot.updateOne({ _id: fgLot._id }, { $set: { status: 'REQUESTED' } });
  await assert.rejects(() => updateGarmentLot(String(fgLot._id), { skuId: sku._id, quantity: 10 }), { code: 'LOT_LOCKED', status: 409 });
  await assert.rejects(() => deleteGarmentLot(String(fgLot._id)), { code: 'LOT_LOCKED', status: 409 });
});

test('TC-18: sendLotsToWarehouse (lô thành phẩm & lô nguyên phụ liệu) và tự đồng bộ trạng thái RECEIVED khi phiếu hoàn tất', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN');
  const sup1 = await createSupplier({ supplierName: 'NCC A' });
  const sup2 = await createSupplier({ supplierName: 'NCC B' });
  const { sku } = await createProductAndSku();
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', unit: 'METER' });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY', unit: 'PIECE' });

  // Basic validation guards
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'BAD', lotIds: [] }, tech), { code: 'INVALID_LOT_TYPE' });
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: [] }, tech), { code: 'EMPTY_LOTS' });
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: ['bad'] }, tech), { code: 'INVALID_LOT_ID' });
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: [new mongoose.Types.ObjectId()] }, tech), { code: 'LOT_UNAVAILABLE', status: 409 });

  // FG lots: missing location -> 400, >500 qty -> 400, happy path -> PNTP
  const fg1 = await createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 300, failedQty: 5, defectCategory: 'STAIN_DAMAGE', defectNote: 'Bẩn nhẹ' }, tech);
  const fg2 = await createGarmentLot({ lotType: 'FINISHED_GOODS', skuId: sku._id, quantity: 250 }, tech);
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: [fg1._id, fg2._id] }, tech), { code: 'INVALID_REQUEST_QUANTITY', status: 400 });
  await assert.rejects(() => sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: [fg1._id] }, tech), { code: 'NO_LOCATION', status: 400 });

  await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const fgSent = await sendLotsToWarehouse({ lotType: 'FINISHED_GOODS', lotIds: [fg1._id], defectAction: 'REPAIR_AT_WORKSHOP' }, tech);
  assert.equal(fgSent.ticketModel, 'FinishedGoodsTicket');
  assert.match(fgSent.ticket.ticketCode, /^PNTP-/);
  assert.equal(fgSent.sentCount, 1);

  // Mark FinishedGoodsTicket COMPLETED -> getGarmentLotById syncs REQUESTED -> RECEIVED
  await FinishedGoodsTicket.updateOne({ _id: fgSent.ticket._id }, { $set: { status: 'COMPLETED' } });
  const fgSynced = await getGarmentLotById(String(fg1._id));
  assert.equal(fgSynced.status, 'RECEIVED');

  // RM lots: mixed suppliers rejected; same supplier (FABRIC + AUXILIARY) succeeds -> YCNNL
  const rmFab = await createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: fabric._id, quantity: 50, supplierId: sup1._id }, tech);
  const rmAux = await createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: aux._id, quantity: 100, supplierId: sup1._id }, tech);
  const rmOtherSup = await createGarmentLot({ lotType: 'RAW_MATERIAL', rawMaterialId: fabric._id, quantity: 20, supplierId: sup2._id }, tech);

  await assert.rejects(
    () => sendLotsToWarehouse({ lotType: 'RAW_MATERIAL', lotIds: [rmFab._id, rmOtherSup._id] }, tech),
    { code: 'MIXED_SUPPLIER_LOTS', status: 400 }
  );

  const rmSent = await sendLotsToWarehouse({ lotType: 'RAW_MATERIAL', lotIds: [rmFab._id, rmAux._id], requestNote: 'Gửi 2 lô NPL' }, tech);
  assert.equal(rmSent.ticketModel, 'MaterialTicket');
  assert.match(rmSent.ticket.ticketCode, /^YCNNL-/);
  assert.equal(rmSent.ticket.requestLines[0].rolls.length, 1);
  assert.equal(rmSent.ticket.requestLines[1].lots.length, 1);

  // Complete MaterialTicket -> listGarmentLots syncs RM lots to RECEIVED
  await MaterialTicket.updateOne({ _id: rmSent.ticket._id }, { $set: { status: 'COMPLETED' } });
  const rmListed = await listGarmentLots({ lotType: 'RAW_MATERIAL', status: 'REQUESTED' });
  assert.ok(rmListed.lots.every((l) => l.status === 'RECEIVED'));
});

// ============================================================================
// GROUP 7: REMNANT RECOVERY (remnantRecovery.service.js)
// ============================================================================

test('TC-19: getSystemThreshold, getOutboundOptions, createOutboundRequest, listGarmentOutboundRequests và getOutboundRequestDetail', async () => {
  // Default threshold fallback (2.0) vs custom DB SystemSetting
  assert.equal((await getSystemThreshold()).thresholdMeters, 2.0);
  await SystemSetting.create({ settingKey: 'GLOBAL_CONFIG', defaultFabricLeftoverThresholdMeters: 2.5 });
  assert.equal((await getSystemThreshold()).thresholdMeters, 2.5);

  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'KTV Cắt May' });
  const loc = await createLocation({ warehouseType: 'RAW_MATERIAL' });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC', onHandQty: 100 });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY', onHandQty: 500 });
  const inactiveMat = await createRawMaterialDoc({ materialType: 'AUXILIARY', isActive: false });

  const roll1 = await FabricRoll.create({
    rollBarcode: `ROLL-OPT1-${uid()}`, rawMaterialId: fabric._id, locationId: loc._id,
    initialLengthMeters: 60, currentLengthMeters: 60, pendingReturnQty: 0,
    fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  const roll2 = await FabricRoll.create({
    rollBarcode: `ROLL-OPT2-${uid()}`, rawMaterialId: fabric._id, locationId: loc._id,
    initialLengthMeters: 40, currentLengthMeters: 40, pendingReturnQty: 0,
    fifoInboundTimestamp: new Date(), status: 'REMNANT_RETURNED',
  });

  const opts = await getOutboundOptions(tech);
  assert.equal(opts.threshold, 2.5);
  const fabOpt = opts.materials.find((m) => String(m._id) === String(fabric._id));
  assert.equal(fabOpt.rolls.length, 2);
  assert.equal(fabOpt.availableRollLength, 100);

  // Validation errors on createOutboundRequest
  await assert.rejects(() => createOutboundRequest({ lines: [{ rawMaterialId: String(aux._id), quantity: 10 }, { rawMaterialId: String(aux._id), quantity: 5 }] }, tech), { code: 'DUPLICATE_MATERIAL' });
  await assert.rejects(() => createOutboundRequest({ lines: [{ rawMaterialId: String(inactiveMat._id), quantity: 5 }] }, tech), { code: 'MATERIAL_INACTIVE' });
  await assert.rejects(() => createOutboundRequest({ lines: [{ rawMaterialId: String(aux._id), quantity: 0 }] }, tech), { code: 'INVALID_QUANTITY' });
  await assert.rejects(() => createOutboundRequest({ lines: [{ rawMaterialId: String(fabric._id), rolls: [] }] }, tech), { code: 'ROLLS_REQUIRED' });
  await assert.rejects(() => createOutboundRequest({ lines: [{ rawMaterialId: String(fabric._id), rolls: [{ rollId: String(roll1._id), expectedQuantity: 99 }] }] }, tech), { code: 'INVALID_EXPECTED_QUANTITY' });

  // Create outbound request with 1 fabric roll + 1 auxiliary
  const ticket = await createOutboundRequest({
    department: 'TỔ CẮT 1',
    purpose: 'Cắt lô áo thun mùa hè',
    lines: [
      { rawMaterialId: String(fabric._id), rolls: [{ rollId: String(roll1._id), expectedQuantity: 52 }] },
      { rawMaterialId: String(aux._id), quantity: 100 },
    ],
  }, tech);
  assert.match(ticket.ticketCode, /^PXNL-/);
  assert.equal(ticket.status, 'WAITING_SCAN');
  assert.equal(ticket.lines[0].expectedUsageQty, 52);
  assert.equal(ticket.lines[0].expectedRemnantQty, 8);

  // roll1 is now reserved in open outbound ticket -> excluded from options & rejected if requested again
  const optsAfter = await getOutboundOptions(tech);
  assert.equal(optsAfter.materials.find((m) => String(m._id) === String(fabric._id)).rolls.length, 1);
  assert.equal(String(optsAfter.materials.find((m) => String(m._id) === String(fabric._id)).rolls[0]._id), String(roll2._id));
  await assert.rejects(
    () => createOutboundRequest({ lines: [{ rawMaterialId: String(fabric._id), rolls: [{ rollId: String(roll1._id), expectedQuantity: 10 }] }] }, tech),
    { code: 'ROLL_NOT_AVAILABLE', status: 409 }
  );

  // listGarmentOutboundRequests & getOutboundRequestDetail
  const list = await listGarmentOutboundRequests(tech, { status: 'WAITING_SCAN', search: 'mùa hè' });
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].remnantReturns, []);

  await assert.rejects(() => getOutboundRequestDetail('bad'), { status: 400 });
  await assert.rejects(() => getOutboundRequestDetail(String(new mongoose.Types.ObjectId())), { code: 'TICKET_NOT_FOUND', status: 404 });
  const detail = await getOutboundRequestDetail(String(ticket._id));
  assert.equal(detail.ticketCode, ticket.ticketCode);
});

test('TC-20: listIssuedRollsForCutting, recordCuttingAndRemnant (trên/dưới ngưỡng) và listRemnantRecoveryHistory', async () => {
  const fx = await seedIssuedFabricFixture();

  // listIssuedRollsForCutting finds both rolls & supports search
  const allIssued = await listIssuedRollsForCutting(fx.tech, {});
  assert.equal(allIssued.length, 2);
  assert.equal(allIssued.every((r) => r.isRecovered === false), true);
  const searched = await listIssuedRollsForCutting(fx.tech, { search: fx.roll1.rollBarcode });
  assert.equal(searched.length, 1);

  // Validation errors on recordCuttingAndRemnant
  await assert.rejects(() => recordCuttingAndRemnant({ outboundTicketId: 'bad', rollId: String(fx.roll1._id) }, fx.tech), { status: 400 });
  await assert.rejects(() => recordCuttingAndRemnant({ outboundTicketId: String(new mongoose.Types.ObjectId()), rollId: String(fx.roll1._id) }, fx.tech), { code: 'TICKET_NOT_FOUND', status: 404 });
  await assert.rejects(() => recordCuttingAndRemnant({ outboundTicketId: String(fx.outbound._id), rollId: String(new mongoose.Types.ObjectId()) }, fx.tech), { code: 'ROLL_NOT_FOUND', status: 404 });

  // Above threshold (>= 2m): creates new remnant roll & INBOUND_FROM_REMNANT ticket
  const above = await recordCuttingAndRemnant({
    outboundTicketId: String(fx.outbound._id),
    rollId: String(fx.roll1._id),
    consumedCuttingLengthMeters: 44,
    measuredRemnantLengthMeters: 6,
    measuredRemnantWeightKg: 1.8,
  }, fx.tech);
  assert.equal(above.isAboveThreshold, true);
  assert.equal(above.recovery.status, 'PENDING_RECEIPT_TICKET');
  assert.ok(above.remnantRoll);
  assert.ok(above.inboundTicket);

  // Duplicate record rejected
  await assert.rejects(() => recordCuttingAndRemnant({
    outboundTicketId: String(fx.outbound._id),
    rollId: String(fx.roll1._id),
    consumedCuttingLengthMeters: 44,
    measuredRemnantLengthMeters: 6,
  }, fx.tech), { code: 'ALREADY_RECORDED', status: 400 });

  // Below threshold (< 2m): scrapped without inbound ticket
  const below = await recordCuttingAndRemnant({
    outboundTicketId: String(fx.outbound._id),
    rollId: String(fx.roll2._id),
    consumedCuttingLengthMeters: 39,
    measuredRemnantLengthMeters: 1,
  }, fx.tech);
  assert.equal(below.isAboveThreshold, false);
  assert.equal(below.recovery.status, 'SCRAPPED_BELOW_THRESHOLD');
  assert.equal(below.inboundTicket, null);

  // Both rolls now marked isRecovered = true
  const afterIssued = await listIssuedRollsForCutting(fx.tech, {});
  assert.equal(afterIssued.every((r) => r.isRecovered === true), true);

  // Legacy items-based outbound ticket & merged recovery detection in listIssuedRollsForCutting
  const legRoll = await FabricRoll.create({
    rollBarcode: `ROLL-L20-${uid()}`, rawMaterialId: fx.fabric._id, initialLengthMeters: 25,
    currentLengthMeters: 0, fifoInboundTimestamp: new Date(), status: 'DEPLETED',
  });
  const legTicket = await MaterialTicket.create({
    ticketCode: `PX-L20-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'COMPLETED',
    createdByUserId: fx.tech._id, createdByManagerId: fx.manager._id,
    items: [{
      rawMaterialId: fx.fabric._id, fabricRollId: legRoll._id, rollBarcode: legRoll.rollBarcode,
      designatedFifoLocationId: fx.loc._id, expectedQty: 25, scannedQty: 25, isScannedCompleted: true,
    }],
  });
  await RemnantRecoveryRequest.create({
    requestCode: `THVL-M20-${uid()}`, outboundTicketId: legTicket._id, originalRollId: legRoll._id,
    rawMaterialId: fx.fabric._id, technicianId: fx.tech._id, issuedLengthMeters: 25,
    consumedCuttingLengthMeters: 20, measuredRemnantLengthMeters: 5, appliedThresholdMeters: 2,
    isMergedReturn: true, status: 'WAITING_WAREHOUSE_CONFIRMATION',
    mergedSources: [{ outboundTicketId: legTicket._id, rollId: legRoll._id, rollBarcode: legRoll.rollBarcode, outboundLineIndex: 0, outboundSourceIndex: 0 }],
  });
  const withLeg = await listIssuedRollsForCutting(fx.tech, { search: legRoll.rollBarcode });
  assert.equal(withLeg.length, 1);
  assert.equal(withLeg[0].isRecovered, true);

  // listRemnantRecoveryHistory
  assert.equal((await listRemnantRecoveryHistory(fx.tech, {})).length, 3);
  assert.equal((await listRemnantRecoveryHistory(fx.tech, { status: 'SCRAPPED_BELOW_THRESHOLD' })).length, 1);
});

// ============================================================================
// GROUP 8: STOCKTAKE EXECUTION (stocktakeExecution.service.js)
// ============================================================================

test('TC-21: listAssignedSessions, getSessionDetails và verifyShelfLocation (snapshot kho thành phẩm & kho NPL + chặn phạm vi/quá hạn)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const locFg = await createLocation({ warehouseType: 'FINISHED_GOODS', zoneCode: 'B', locationCode: 'B-K1-01', barcode: 'LOC-B-K1-01' });
  const locFgOut = await createLocation({ warehouseType: 'FINISHED_GOODS', zoneCode: 'C', locationCode: 'C-K1-01', barcode: 'LOC-C-K1-01' });
  const locRm = await createLocation({ warehouseType: 'RAW_MATERIAL', zoneCode: 'A', locationCode: 'A-K1-01', barcode: 'LOC-A-K1-01' });

  const { sku } = await createProductAndSku();
  await ProductUnit.create({ barcode: 'ARA-ST-AVAIL', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: locFg._id, inventoryStatus: 'AVAILABLE' });
  await ProductUnit.create({ barcode: 'ARA-ST-UNAVAIL', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: locFg._id, inventoryStatus: 'UNAVAILABLE' });

  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC' });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY' });
  const dummyTicket = await MaterialTicket.create({
    ticketCode: `PNNL-ST-${uid()}`, ticketType: 'INBOUND_FROM_PLAN', status: 'COMPLETED',
    createdByUserId: manager._id, createdByManagerId: manager._id,
  });
  await FabricRoll.create({
    rollBarcode: `ROLL-ST-${uid()}`, rawMaterialId: fabric._id, locationId: locRm._id,
    initialLengthMeters: 50, currentLengthMeters: 50, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  await MaterialStockLot.create({
    lotBarcode: `LOT-ST-${uid()}`, rawMaterialId: aux._id, inboundTicketId: dummyTicket._id,
    clientLineId: 'l1', initialQty: 40, currentQty: 40, quality: 'ACCEPTED', status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(), allocations: [{ locationId: locRm._id, quantity: 40, putawayQty: 40 }],
  });

  // Expired session auto-closed on listAssignedSessions
  const expiredSession = await StocktakeSession.create({
    sessionCode: `KK-EXP-${uid()}`, warehouseType: 'FINISHED_GOODS',
    createdByManagerId: manager._id, status: 'WAITING', dueAt: new Date(Date.now() - 60_000),
  });
  const fgSession = await StocktakeSession.create({
    sessionCode: `KK-FG-${uid()}`, warehouseType: 'FINISHED_GOODS', scopeType: 'ZONE', zoneCode: 'B',
    scopeLocationIds: [locFg._id], inspectorId: tech._id, createdByManagerId: manager._id,
    status: 'WAITING', dueAt: new Date(Date.now() + 3600_000),
  });
  const rmSession = await StocktakeSession.create({
    sessionCode: `KK-RM-${uid()}`, warehouseType: 'RAW_MATERIAL', scopeType: 'WAREHOUSE',
    inspectorId: tech._id, createdByManagerId: manager._id, status: 'WAITING',
  });

  const sessions = await listAssignedSessions(tech, {});
  assert.equal(sessions.length, 3);
  assert.equal((await StocktakeSession.findById(expiredSession._id).lean()).status, 'APPROVED_COMPLETED');
  assert.equal((await listAssignedSessions(tech, { status: 'WAITING' })).length, 2);

  // getSessionDetails errors & happy path
  await assert.rejects(() => getSessionDetails('bad'), { status: 400 });
  await assert.rejects(() => getSessionDetails(String(new mongoose.Types.ObjectId())), { code: 'SESSION_NOT_FOUND', status: 404 });
  assert.equal((await getSessionDetails(String(fgSession._id))).session.sessionCode, fgSession.sessionCode);

  // verifyShelfLocation errors
  await assert.rejects(() => verifyShelfLocation('bad', 'LOC-B-K1-01'), { status: 400 });
  await assert.rejects(() => verifyShelfLocation(String(fgSession._id), ''), { status: 400 });
  await assert.rejects(() => verifyShelfLocation(String(expiredSession._id), 'LOC-B-K1-01'), { code: 'STOCKTAKE_EXPIRED', status: 409 });
  await assert.rejects(() => verifyShelfLocation(String(fgSession._id), 'ARA-ST-AVAIL'), { code: 'PRODUCT_BARCODE_AT_SHELF_STEP', status: 400 });
  await assert.rejects(() => verifyShelfLocation(String(fgSession._id), 'NO-SHELF'), { code: 'LOCATION_NOT_FOUND', status: 404 });
  await assert.rejects(() => verifyShelfLocation(String(fgSession._id), locRm.barcode), { code: 'LOCATION_OUT_OF_SCOPE', status: 400 });
  await assert.rejects(() => verifyShelfLocation(String(fgSession._id), locFgOut.barcode), { code: 'LOCATION_OUT_OF_SCOPE', status: 400 });

  // Verify FG shelf -> snapshots AVAILABLE (skips UNAVAILABLE), freezes shelf, transitions to FROZEN_COUNTING
  const fgRes = await verifyShelfLocation(String(fgSession._id), locFg.barcode);
  assert.equal(fgRes.records.length, 1);
  assert.equal(fgRes.records[0].barcode, 'ARA-ST-AVAIL');
  assert.equal((await StocktakeSession.findById(fgSession._id).lean()).status, 'FROZEN_COUNTING');
  assert.equal((await WarehouseLocation.findById(locFg._id).lean()).isFrozenForStocktake, true);

  // Verify RM shelf -> snapshots FabricRoll + MaterialStockLot
  const rmRes = await verifyShelfLocation(String(rmSession._id), locRm.locationCode);
  assert.equal(rmRes.records.length, 2);
});

test('TC-22: recordScannedItem — quét khớp snapshot, phát hiện hàng mới (ProductUnit/FabricRoll/Lot/Sku) và chặn sai loại kho/mã kệ', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const locFg = await createLocation({ warehouseType: 'FINISHED_GOODS', barcode: 'LOC-FG-22' });
  const locRm = await createLocation({ warehouseType: 'RAW_MATERIAL', barcode: 'LOC-RM-22' });

  const { sku } = await createProductAndSku({ skuCode: 'SKU-SCAN-22', skuBarcode: 'BC-SCAN-22' });
  const unitOnShelf = await ProductUnit.create({ barcode: 'ARA-SCAN-01', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: locFg._id, inventoryStatus: 'AVAILABLE' });
  const unitSurprise = await ProductUnit.create({ barcode: 'ARA-SCAN-NEW', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: locRm._id, inventoryStatus: 'AVAILABLE' });

  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC' });
  const aux = await createRawMaterialDoc({ materialType: 'AUXILIARY' });
  const dummyTicket = await MaterialTicket.create({
    ticketCode: `PNNL-S22-${uid()}`, ticketType: 'INBOUND_FROM_PLAN', status: 'COMPLETED',
    createdByUserId: manager._id, createdByManagerId: manager._id,
  });
  const rollSurprise = await FabricRoll.create({
    rollBarcode: 'ROLL-SURPRISE-22', rawMaterialId: fabric._id,
    initialLengthMeters: 30, currentLengthMeters: 30, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  const lotSurprise = await MaterialStockLot.create({
    lotBarcode: 'LOT-SURPRISE-22', rawMaterialId: aux._id, inboundTicketId: dummyTicket._id,
    clientLineId: 'l22', initialQty: 15, currentQty: 15, quality: 'ACCEPTED', status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(), allocations: [],
  });

  const fgSess = await StocktakeSession.create({
    sessionCode: `KK-FG22-${uid()}`, warehouseType: 'FINISHED_GOODS', createdByManagerId: manager._id, status: 'WAITING',
  });
  const rmSess = await StocktakeSession.create({
    sessionCode: `KK-RM22-${uid()}`, warehouseType: 'RAW_MATERIAL', createdByManagerId: manager._id, status: 'WAITING',
  });

  await verifyShelfLocation(String(fgSess._id), locFg.barcode);
  await verifyShelfLocation(String(rmSess._id), locRm.barcode);

  // Validation & error guards
  await assert.rejects(() => recordScannedItem('bad', { locationId: locFg._id, barcode: 'X' }, tech), { status: 400 });
  await assert.rejects(() => recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: '' }, tech), { status: 400 });
  await assert.rejects(() => recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: locFg.barcode }, tech), { code: 'LOCATION_BARCODE_IN_ITEM_SCAN', status: 400 });
  await assert.rejects(() => recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: 'UNKNOWN-999' }, tech), { code: 'UNKNOWN_BARCODE', status: 404 });
  await assert.rejects(() => recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: rollSurprise.rollBarcode }, tech), { code: 'WAREHOUSE_TYPE_MISMATCH', status: 400 });
  await assert.rejects(() => recordScannedItem(String(rmSess._id), { locationId: locRm._id, barcode: unitSurprise.barcode }, tech), { code: 'WAREHOUSE_TYPE_MISMATCH', status: 400 });

  // Scan existing snapshot item -> variance becomes 0
  const s1 = await recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: unitOnShelf.barcode, qty: 1 }, tech);
  assert.equal(s1.isNewItem, false);
  assert.equal(s1.scannedRecord.varianceQty, 0);

  // Surprise items: ProductUnit, SkuCode fallback, FabricRoll, MaterialStockLot
  const s2 = await recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: unitSurprise.barcode, qty: 1 }, tech);
  assert.equal(s2.isNewItem, true);
  assert.equal(s2.scannedRecord.varianceQty, 1);

  const s3 = await recordScannedItem(String(fgSess._id), { locationId: locFg._id, barcode: sku.skuCode, qty: 2 }, tech);
  assert.equal(s3.isNewItem, true);
  assert.equal(s3.scannedRecord.itemType, 'SKU_BATCH');

  const s4 = await recordScannedItem(String(rmSess._id), { locationId: locRm._id, barcode: rollSurprise.rollBarcode, qty: 1 }, tech);
  assert.equal(s4.isNewItem, true);
  assert.equal(s4.scannedRecord.itemType, 'FABRIC_ROLL');

  const s5 = await recordScannedItem(String(rmSess._id), { locationId: locRm._id, barcode: lotSurprise.lotBarcode, qty: 5 }, tech);
  assert.equal(s5.isNewItem, true);
  assert.equal(s5.scannedRecord.itemType, 'RAW_MATERIAL');
});

test('TC-23: updateRecordQty (báo hỏng + validation) và submitSessionCompletion (khớp/lệch bắt ghi chú + mở khóa kệ)', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS', barcode: 'LOC-FG-23' });
  const { sku } = await createProductAndSku();
  const u1 = await ProductUnit.create({ barcode: 'ARA-S23-1', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: loc._id, inventoryStatus: 'AVAILABLE' });

  const sess1 = await StocktakeSession.create({
    sessionCode: `KK-S23-1-${uid()}`, warehouseType: 'FINISHED_GOODS',
    scopeLocationIds: [loc._id], createdByManagerId: manager._id, status: 'WAITING',
  });
  const snap = await verifyShelfLocation(String(sess1._id), loc.barcode);
  const recId = snap.records[0]._id;

  // updateRecordQty validation errors
  await assert.rejects(() => updateRecordQty('bad', { actualScannedQty: 1 }, tech), { status: 400 });
  await assert.rejects(() => updateRecordQty(String(recId), { actualScannedQty: -1 }, tech), { status: 400 });
  await assert.rejects(() => updateRecordQty(String(recId), { actualScannedQty: 1, damagedQty: 2, conditionNote: 'Ố vàng' }, tech), { status: 400 });
  await assert.rejects(() => updateRecordQty(String(recId), { actualScannedQty: 1, damagedQty: 1, conditionNote: 'ab' }, tech), { status: 400 });
  await assert.rejects(() => updateRecordQty(String(new mongoose.Types.ObjectId()), { actualScannedQty: 1 }, tech), { code: 'RECORD_NOT_FOUND', status: 404 });

  // Report damaged item -> submitting without note fails -> submitting with note succeeds & unfreezes shelf
  const updDamaged = await updateRecordQty(String(recId), { actualScannedQty: 1, damagedQty: 1, conditionNote: 'Bị ố vàng góc áo' }, tech);
  assert.equal(updDamaged.damagedQty, 1);
  assert.equal(updDamaged.conditionNote, 'Bị ố vàng góc áo');

  await assert.rejects(() => submitSessionCompletion('bad', tech, {}), { status: 400 });
  await assert.rejects(() => submitSessionCompletion(String(new mongoose.Types.ObjectId()), tech, {}), { code: 'SESSION_NOT_FOUND', status: 404 });
  await assert.rejects(() => submitSessionCompletion(String(sess1._id), tech, { note: '' }), { code: 'SUBMISSION_NOTE_REQUIRED', status: 400 });
  await assert.rejects(() => submitSessionCompletion(String(sess1._id), tech, { note: 'x'.repeat(1001) }), { status: 400 });

  const submitted1 = await submitSessionCompletion(String(sess1._id), tech, { note: 'Phát hiện 1 áo ố vàng do lưu kho lâu' });
  assert.equal(submitted1.session.status, 'VARIANCE_REVIEW');
  assert.equal(submitted1.summary.totalItemsExpected, 1);
  assert.equal((await WarehouseLocation.findById(loc._id).lean()).isFrozenForStocktake, false);

  // Clean matched session submits without note; closed session cannot be edited or submitted
  const sess2 = await StocktakeSession.create({
    sessionCode: `KK-S23-2-${uid()}`, warehouseType: 'FINISHED_GOODS', createdByManagerId: manager._id, status: 'WAITING',
  });
  await verifyShelfLocation(String(sess2._id), loc.barcode);
  await recordScannedItem(String(sess2._id), { locationId: loc._id, barcode: u1.barcode, qty: 1 }, tech);
  const submitted2 = await submitSessionCompletion(String(sess2._id), tech, {});
  assert.equal(submitted2.session.status, 'VARIANCE_REVIEW');
  assert.equal(submitted2.summary.totalDiscrepancies, 0);

  await StocktakeSession.updateOne({ _id: sess2._id }, { $set: { status: 'APPROVED_COMPLETED' } });
  await assert.rejects(() => submitSessionCompletion(String(sess2._id), tech, {}), { code: 'SESSION_CLOSED', status: 400 });
});

// ============================================================================
// GROUP 9: FINISHED INSPECTION (finishedInspection.service.js)
// ============================================================================

test('TC-24: getFinishedInspectionOptions, createFinishedGoodsInboundTicket (đạt 100% & có lỗi), list và details', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN', { fullName: 'KCS Thành Phẩm' });
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const { sku } = await createProductAndSku({ skuCode: 'SKU-FG-01', skuBarcode: 'BC-FG-01' });

  const opts = await getFinishedInspectionOptions();
  assert.equal(opts.skus.length, 1);
  assert.equal(opts.locations.length, 1);

  // 1. All passed using default fallback location
  const t1 = await createFinishedGoodsInboundTicket({
    totalBatchQty: 20,
    passedQty: 20,
    failedDefectQty: 0,
    qcNote: 'Lô may đạt chuẩn 100%',
    items: [{ skuId: sku._id, expectedQty: 20, workshopName: 'Xưởng May A', productionOrderCode: 'LSX-24' }],
  }, tech);
  assert.match(t1.ticketCode, /^PNTP-/);
  assert.equal(t1.status, 'READY_TO_CONFIRM');
  assert.equal(t1.defectAction, 'NONE');
  assert.ok(t1.items[0].lotId);

  const syncedLot = await GarmentLot.findById(t1.items[0].lotId).lean();
  assert.equal(syncedLot.status, 'REQUESTED');
  assert.equal(syncedLot.linkedTicketCode, t1.ticketCode);

  // 2. Partial defects with explicit location, per-row defect details, and LIQUIDATION action
  const t2 = await createFinishedGoodsInboundTicket({
    totalBatchQty: 15,
    passedQty: 12,
    failedDefectQty: 3,
    defectAction: 'LIQUIDATION',
    items: [{
      skuId: sku._id,
      designatedFifoLocationId: loc._id,
      totalQty: 15,
      expectedQty: 12,
      failedQty: 3,
      defectCategory: 'FABRIC_DEFECT',
      defectNote: 'Xước sợi bề mặt',
      batchCode: 'LOT-TP-CUSTOM-24',
    }],
  }, tech);
  assert.equal(t2.defectAction, 'LIQUIDATION');
  assert.equal(t2.items[0].batchCode, 'LOT-TP-CUSTOM-24');
  assert.match(t2.garmentInspection.qcNote, /Xước sợi bề mặt/);

  // listFinishedGoodsTickets & getFinishedGoodsTicketDetails
  const listed = await listFinishedGoodsTickets({ status: 'READY_TO_CONFIRM', search: 'Xước sợi' }, tech);
  assert.equal(listed.tickets.length, 1);
  assert.equal(listed.stats.totalTickets, 2);
  assert.equal(listed.stats.readyTickets, 2);

  await assert.rejects(() => getFinishedGoodsTicketDetails('bad'), { status: 400 });
  await assert.rejects(() => getFinishedGoodsTicketDetails(String(new mongoose.Types.ObjectId())), { status: 404 });
  const detail = await getFinishedGoodsTicketDetails(String(t1._id));
  assert.equal(detail.ticketCode, t1.ticketCode);
});

test('TC-25: createFinishedGoodsInboundTicket — đầy đủ nhánh kiểm tra quyền và validation lỗi', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN');
  const seller = await createUser('SELLER');
  const fgLoc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const rmLoc = await createLocation({ warehouseType: 'RAW_MATERIAL' });
  const { sku } = await createProductAndSku();
  const { sku: inactiveSku } = await createProductAndSku({ skuActive: false });
  const { sku: inactiveProdSku } = await createProductAndSku({ productActive: false });

  // Non-technician -> 403
  await assert.rejects(() => createFinishedGoodsInboundTicket({}, seller), { code: 'TECHNICIAN_REQUIRED', status: 403 });
  // Quantity rules
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 0, passedQty: 0, failedDefectQty: 0 }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 10, passedQty: 5.5, failedDefectQty: 4.5, items: [{ skuId: sku._id, expectedQty: 5.5 }] }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 10, passedQty: 8, failedDefectQty: 1, items: [{ skuId: sku._id, expectedQty: 8 }] }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 10, passedQty: 10, failedDefectQty: 0, items: [] }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 10, passedQty: 10, failedDefectQty: 0, items: [{ skuId: sku._id, expectedQty: 5 }] }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 501, passedQty: 501, failedDefectQty: 0, items: [{ skuId: sku._id, expectedQty: 501 }] }, tech), { code: 'INVALID_REQUEST_QUANTITY', status: 400 });

  // SKU & Location rules
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: 'bad', expectedQty: 5 }] }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: new mongoose.Types.ObjectId(), expectedQty: 5 }] }, tech), { status: 404 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: inactiveSku._id, expectedQty: 5 }] }, tech), { code: 'SKU_OR_PRODUCT_INACTIVE', status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: inactiveProdSku._id, expectedQty: 5 }] }, tech), { code: 'SKU_OR_PRODUCT_INACTIVE', status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: sku._id, expectedQty: 5, designatedFifoLocationId: 'bad' }] }, tech), { code: 'INVALID_LOCATION_ID', status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({ totalBatchQty: 5, passedQty: 5, items: [{ skuId: sku._id, expectedQty: 5, designatedFifoLocationId: rmLoc._id }] }, tech), { code: 'INVALID_FIFO_LOCATION', status: 400 });

  // Per-row defect validation & missing qcNote when failed > 0
  await assert.rejects(() => createFinishedGoodsInboundTicket({
    totalBatchQty: 5, passedQty: 4, failedDefectQty: 1,
    items: [{ skuId: sku._id, expectedQty: 4, failedQty: -1, designatedFifoLocationId: fgLoc._id }],
  }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({
    totalBatchQty: 5, passedQty: 4, failedDefectQty: 1,
    items: [{ skuId: sku._id, expectedQty: 4, failedQty: 1, totalQty: 10, designatedFifoLocationId: fgLoc._id }],
  }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({
    totalBatchQty: 5, passedQty: 4, failedDefectQty: 1,
    items: [{ skuId: sku._id, expectedQty: 4, failedQty: 0, designatedFifoLocationId: fgLoc._id }],
  }, tech), { status: 400 });
  await assert.rejects(() => createFinishedGoodsInboundTicket({
    totalBatchQty: 5, passedQty: 4, failedDefectQty: 1,
    items: [{ skuId: sku._id, expectedQty: 4, failedQty: 1, designatedFifoLocationId: fgLoc._id }],
  }, tech), { status: 400 });

  // Missing fallback location
  await WarehouseLocation.deleteMany({});
  await assert.rejects(() => createFinishedGoodsInboundTicket({
    totalBatchQty: 5, passedQty: 5, items: [{ skuId: sku._id, expectedQty: 5 }],
  }, tech), { status: 400 });
});

// ============================================================================
// GROUP 10: GARMENT DASHBOARD (garmentDashboard.service.js)
// ============================================================================

test('TC-26: getGarmentDashboardSummary — tổng hợp KPI đa module, lọc khoảng thời gian (7d/30d/all/mặc định) và dữ liệu rỗng', async () => {
  const tech = await createUser('GARMENT_TECHNICIAN');
  const manager = await createUser('WAREHOUSE_MANAGER');
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const supplier = await createSupplier();
  const fgLoc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const { sku } = await createProductAndSku({ skuCode: 'SKU-DASH-01' });
  const fabric = await createRawMaterialDoc({ materialType: 'FABRIC' });

  // Empty DB baseline
  const emptySummary = await getGarmentDashboardSummary({ range: 'invalid' }, tech);
  assert.equal(emptySummary.range, '30d');
  assert.equal(emptySummary.sewingKcs.passRate, 100);
  assert.equal(emptySummary.returnKcs.totalOrders, 0);

  // 1. Sewing KCS tickets (1 per-item defect + 1 legacy ticket with untracked failedDefectQty)
  await FinishedGoodsTicket.create({
    ticketCode: `PNTP-D1-${uid()}`, ticketType: 'INBOUND_FROM_SEWING', status: 'READY_TO_CONFIRM',
    defectAction: 'REPAIR_AT_WORKSHOP',
    garmentInspection: { inspectedByTechId: tech._id, totalBatchQty: 20, passedQty: 17, failedDefectQty: 3, qcNote: 'Lỗi may' },
    items: [{
      skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: fgLoc._id,
      totalQty: 20, expectedQty: 17, failedQty: 3, defectCategory: 'SEWING_DEFECT', defectNote: 'Lệch đường chỉ',
    }],
  });
  await FinishedGoodsTicket.create({
    ticketCode: `PNTP-D2-${uid()}`, ticketType: 'INBOUND_FROM_SEWING', status: 'COMPLETED',
    defectAction: 'LIQUIDATION',
    garmentInspection: { inspectedByTechId: tech._id, totalBatchQty: 10, passedQty: 8, failedDefectQty: 2, qcNote: 'Legacy' },
    items: [{
      skuId: sku._id, skuBarcode: sku.skuBarcode, designatedFifoLocationId: fgLoc._id,
      totalQty: 10, expectedQty: 8, failedQty: 0,
    }],
  });

  // 2. Return Inspections (1 RECORDING, 1 PASSED scannedUnits, 1 PARTIAL scannedUnits, 1 FAILED legacy items)
  const ord = await createSalesOrder({ customer, seller, sku, status: 'RETURNED', qty: 2 });
  await ReturnInspection.create([
    { inspectionCode: `KTH-D0-${uid()}`, sessionStatus: 'RECORDING', orderId: ord._id, orderCode: ord.orderCode, inspectedByTechId: tech._id },
    {
      inspectionCode: `KTH-D1-${uid()}`, sessionStatus: 'FINALIZED', inspectionResult: 'PASSED',
      orderId: ord._id, orderCode: ord.orderCode, inspectedByTechId: tech._id,
      scannedUnits: [{ unitBarcode: 'U-D1', skuId: sku._id, disposition: 'RESTOCK_SALEABLE', condition: 'GOOD_INTACT' }],
    },
    {
      inspectionCode: `KTH-D2-${uid()}`, sessionStatus: 'FINALIZED', inspectionResult: 'PARTIAL',
      orderId: ord._id, orderCode: ord.orderCode, inspectedByTechId: tech._id,
      scannedUnits: [
        { unitBarcode: 'U-D2A', skuId: sku._id, disposition: 'RESTOCK_SALEABLE', condition: 'GOOD_INTACT' },
        { unitBarcode: 'U-D2B', skuId: sku._id, disposition: 'QUARANTINE_DEFECT', condition: 'MISSING_TAG' },
      ],
    },
    {
      inspectionCode: `KTH-D3-${uid()}`, sessionStatus: 'FINALIZED', inspectionResult: 'FAILED',
      orderId: ord._id, orderCode: ord.orderCode, inspectedByTechId: tech._id,
      items: [{ skuId: sku._id, quantity: 2, condition: 'USED', passed: false }],
    },
  ]);

  // 3. Defective ProductUnits held in system
  await ProductUnit.create([
    { barcode: 'ARA-DEF-D1', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: fgLoc._id, inventoryStatus: 'DEFECT_PENDING' },
    { barcode: 'ARA-DEF-D2', barcodeFormat: 'CODE_128', skuId: sku._id, warehouseId: fgLoc._id, inventoryStatus: 'DEFECTIVE' },
  ]);

  // 4. GarmentLots (FG + RM across DRAFT, REQUESTED, RECEIVED)
  await GarmentLot.create([
    { lotCode: `L-D1-${uid()}`, lotType: 'FINISHED_GOODS', qrValue: `LOT:FG:${uid()}`, status: 'DRAFT', quantity: 10, createdByTechId: tech._id },
    { lotCode: `L-D2-${uid()}`, lotType: 'FINISHED_GOODS', qrValue: `LOT:FG:${uid()}`, status: 'RECEIVED', quantity: 15, createdByTechId: tech._id },
    { lotCode: `L-D3-${uid()}`, lotType: 'RAW_MATERIAL', qrValue: `LOT:RM:${uid()}`, status: 'REQUESTED', quantity: 50, createdByTechId: tech._id },
  ]);

  // 5. MaterialInboundPlans (1 visible SCHEDULED, 1 visible VERIFIED_MATCHED, 1 hidden DRAFT_FRAMEWORK contract)
  const actContract = await SupplierContract.create({
    contractCode: `HD-D1-${uid()}`, supplierId: supplier._id, draftedByAccountantId: accountant._id,
    status: 'ACTIVE', totalContractAmount: 100000,
  });
  const hidContract = await SupplierContract.create({
    contractCode: `HD-D2-${uid()}`, supplierId: supplier._id, draftedByAccountantId: accountant._id,
    status: 'DRAFT_FRAMEWORK', totalContractAmount: 100000,
  });
  await MaterialInboundPlan.create([
    { planCode: `KH-D1-${uid()}`, contractId: actContract._id, supplierId: supplier._id, scheduledDeliveryDate: new Date(), createdByAccountantId: accountant._id, status: 'SCHEDULED' },
    { planCode: `KH-D2-${uid()}`, contractId: actContract._id, supplierId: supplier._id, scheduledDeliveryDate: new Date(), createdByAccountantId: accountant._id, status: 'VERIFIED_MATCHED' },
    { planCode: `KH-D3-${uid()}`, contractId: hidContract._id, supplierId: supplier._id, scheduledDeliveryDate: new Date(), createdByAccountantId: accountant._id, status: 'SCHEDULED' },
  ]);

  // 6. StocktakeSessions
  await StocktakeSession.create([
    { sessionCode: `KK-D1-${uid()}`, warehouseType: 'FINISHED_GOODS', inspectorId: tech._id, createdByManagerId: manager._id, status: 'WAITING' },
    { sessionCode: `KK-D2-${uid()}`, warehouseType: 'RAW_MATERIAL', inspectorId: null, createdByManagerId: manager._id, status: 'VARIANCE_REVIEW' },
    { sessionCode: `KK-D3-${uid()}`, warehouseType: 'RAW_MATERIAL', inspectorId: tech._id, createdByManagerId: manager._id, status: 'APPROVED_COMPLETED' },
  ]);

  // 7. RemnantRecoveryRequests
  const dummyOut = await MaterialTicket.create({
    ticketCode: `PX-D-${uid()}`, ticketType: 'OUTBOUND_FOR_CUTTING', status: 'COMPLETED',
    createdByUserId: tech._id, createdByManagerId: manager._id,
  });
  const dummyRoll = await FabricRoll.create({
    rollBarcode: `ROLL-D-${uid()}`, rawMaterialId: fabric._id, initialLengthMeters: 50,
    currentLengthMeters: 0, fifoInboundTimestamp: new Date(), status: 'DEPLETED',
  });
  await RemnantRecoveryRequest.create([
    {
      requestCode: `THVL-D1-${uid()}`, outboundTicketId: dummyOut._id, originalRollId: dummyRoll._id,
      rawMaterialId: fabric._id, technicianId: tech._id, issuedLengthMeters: 50,
      consumedCuttingLengthMeters: 42, measuredRemnantLengthMeters: 8, appliedThresholdMeters: 2,
      status: 'WAITING_WAREHOUSE_CONFIRMATION',
    },
    {
      requestCode: `THVL-D2-${uid()}`, outboundTicketId: dummyOut._id, originalRollId: dummyRoll._id,
      rawMaterialId: fabric._id, technicianId: tech._id, issuedLengthMeters: 50,
      consumedCuttingLengthMeters: 45, measuredRemnantLengthMeters: 5, appliedThresholdMeters: 2,
      status: 'RESTOCKED',
    },
    {
      requestCode: `THVL-D3-${uid()}`, outboundTicketId: dummyOut._id, originalRollId: dummyRoll._id,
      rawMaterialId: fabric._id, technicianId: tech._id, issuedLengthMeters: 50,
      consumedCuttingLengthMeters: 49, measuredRemnantLengthMeters: 1, appliedThresholdMeters: 2,
      status: 'SCRAPPED_BELOW_THRESHOLD',
    },
  ]);

  // Query with 7d and all ranges
  const summary7d = await getGarmentDashboardSummary({ range: '7d' }, tech);
  assert.equal(summary7d.range, '7d');
  assert.deepEqual(summary7d.actionQueue, {
    plansPendingVerification: 1,
    returnsPendingReview: 1,
    draftLotsCount: 1,
    stocktakesPending: 1,
  });
  assert.equal(summary7d.sewingKcs.ticketCount, 2);
  assert.equal(summary7d.sewingKcs.totalBatchQty, 30);
  assert.equal(summary7d.sewingKcs.passedQty, 25);
  assert.equal(summary7d.sewingKcs.failedDefectQty, 5);
  assert.equal(summary7d.sewingKcs.defectByCategory.length, 2); // SEWING_DEFECT (3) + OTHER legacy remainder (2)
  assert.equal(summary7d.sewingKcs.topDefectSkus.length, 1);
  assert.equal(summary7d.sewingKcs.dailySewingTrend.length, 1);

  assert.equal(summary7d.returnKcs.totalOrders, 3);
  assert.equal(summary7d.returnKcs.passedOrders, 1);
  assert.equal(summary7d.returnKcs.partialOrders, 1);
  assert.equal(summary7d.returnKcs.failedOrders, 1);
  assert.equal(summary7d.returnKcs.restockUnits, 2);
  assert.equal(summary7d.returnKcs.defectUnits, 3);
  assert.equal(summary7d.returnKcs.totalDefectiveProductUnitsInSystem, 2);
  assert.equal(summary7d.returnKcs.conditionBreakdown.length, 2);

  assert.equal(summary7d.lots.total, 3);
  assert.equal(summary7d.materialPlans.total, 2);
  assert.equal(summary7d.stocktake.total, 3);
  assert.equal(summary7d.remnant.totalRequests, 3);
  assert.equal(summary7d.remnant.recoveredMeters, 13);
  assert.equal(summary7d.remnant.waitingConfirmation, 1);
  assert.equal(summary7d.remnant.restocked, 1);
  assert.ok(summary7d.recentActivities.length > 0);

  const summaryAll = await getGarmentDashboardSummary({ range: 'all' }, manager);
  assert.equal(summaryAll.range, 'all');
  assert.equal(summaryAll.sewingKcs.ticketCount, 2);
});
