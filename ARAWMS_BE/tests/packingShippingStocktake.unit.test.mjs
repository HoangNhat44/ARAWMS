/*
 * File: packingShippingStocktake.unit.test.mjs
 * Description: Comprehensive Node.js built-in unit test suite covering:
 *   - Shipping & Carrier Handover (shipping.service.js)
 *   - Order Reservation & QR Management (orderReservation.service.js, orderQrManagement.service.js, packingIndexes.js)
 *   - Order Packing Verification, Stock Deduction, Stocktake Lock & Video (packingVerification.service.js,
 *     packingVideo.service.js, packingStock.service.js, packingStocktakeLock.js)
 *   - Inventory Auditing & Stocktake (stocktakeSession.service.js, stocktakeAdjustment.service.js,
 *     stocktakeReview.service.js, stockAdjustment.service.js, stocktakeNotice.service.js,
 *     stocktakeExpiry.service.js, stocktakeLockGuard.js)
 * Runs 100% offline with MongoMemoryReplSet (native MongoDB transactions) and mocked HTTP/Cloudinary calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PassThrough, Readable, Writable } from 'node:stream';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { v2 as cloudinary } from 'cloudinary';

import { ENV } from '../src/config/env.js';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../src/config/cloudinaryFolders.js';

import Role from '../src/models/Role.model.js';
import User from '../src/models/User.model.js';
import Customer from '../src/models/Customer.model.js';
import Product from '../src/models/Product.model.js';
import Sku from '../src/models/Sku.model.js';
import RawMaterial from '../src/models/RawMaterial.model.js';
import WarehouseLocation from '../src/models/WarehouseLocation.model.js';
import WarehouseLayout from '../src/models/WarehouseLayout.model.js';
import FinishedGoodsBatch from '../src/models/FinishedGoodsBatch.model.js';
import ProductUnit from '../src/models/ProductUnit.js';
import MaterialStockLot from '../src/models/MaterialStockLot.model.js';
import FabricRoll from '../src/models/FabricRoll.model.js';
import SalesOrder from '../src/models/SalesOrder.model.js';
import PackingSession from '../src/models/PackingSession.js';
import PackingScanEvent from '../src/models/PackingScanEvent.js';
import CarrierShipment from '../src/models/CarrierShipment.model.js';
import CarrierShipmentEvent from '../src/models/CarrierShipmentEvent.model.js';
import CarrierHandover from '../src/models/CarrierHandover.model.js';
import StocktakeSession from '../src/models/StocktakeSession.model.js';
import StocktakeSchedule from '../src/models/StocktakeSchedule.model.js';
import StocktakeRecord from '../src/models/StocktakeRecord.model.js';
import InventoryTransaction from '../src/models/InventoryTransaction.model.js';
import CounterSequence from '../src/models/CounterSequence.model.js';
import SystemSetting from '../src/models/SystemSetting.model.js';
import SystemLog from '../src/models/SystemLog.model.js';
import Notification from '../src/models/Notification.model.js';
import ChatConversation from '../src/models/ChatConversation.model.js';
import ChatMessage from '../src/models/ChatMessage.model.js';

import notificationTemplateService from '../src/modules/conversational-commerce/chat-interface/notificationTemplate.service.js';

import {
  ShippingError,
  listShippingOrders,
  createCarrierShipment,
  listShipments,
  listHandovers,
  createHandoverDraft,
  scanParcelIntoHandover,
  removeParcelFromHandover,
  confirmCarrierHandover,
  getGhnProvinces,
  getGhnWards,
  getPrintToken,
  acceptGhnWebhook,
  listReadyForHandover,
  listHandedOverOrders,
  scanOrderHandover,
} from '../src/modules/shipping/shipping.service.js';

import {
  stocktakeOptions,
  listStocktake,
  createStocktake,
  setStocktakeSchedule,
  pauseStocktakeSchedule,
  isSessionEditable,
  updateStocktakeSession,
  cancelStocktakeSession,
  scheduleOccursOn,
  generateScheduledSessions,
  startStocktakeScheduleRunner,
} from '../src/modules/inventory-auditing/stocktake-session/stocktakeSession.service.js';

import {
  PackingError,
  toPackingSessionView,
  evaluatePackingBarcodeScan,
  checkScannedUnitStock,
  openPackingSession,
  renewPackingSessionLease,
  releasePackingSession,
  discardPackingAttempt,
  removeScannedBarcodeFromPacking,
  scanProductBarcodeForPacking,
  registerProductUnitBarcode,
} from '../src/modules/order-fulfillment/packing-verification/packingVerification.service.js';

import {
  MAX_VIDEO_BYTES,
  syncPackingVideo,
  uploadPackingVideo,
  streamPackingVideo,
} from '../src/modules/order-fulfillment/packing-verification/packingVideo.service.js';

import {
  REASON_LABEL,
  planLine,
  planSession,
  adjustStocktakeInventory,
} from '../src/modules/inventory-auditing/stocktake-session/stocktakeAdjustment.service.js';

import {
  generateOrderQrValue,
  parseQrValue,
  publicOrderDetail,
  findOrder,
  listOrdersForQr,
  issueQr,
  replaceQr,
  resolveQr,
} from '../src/modules/order-fulfillment/order-qr-management/orderQrManagement.service.js';

import {
  usablePickLocationFilter,
  allocateMissingFifoPicks,
  reserveOrderStock,
} from '../src/modules/order-fulfillment/order-qr-management/orderReservation.service.js';

import {
  activeStocktakeLock,
  stocktakeInterrupting,
  resetPackingAttempt,
  guardPacking,
} from '../src/modules/order-fulfillment/packing-verification/packingStocktakeLock.js';

import {
  stocktakeReport,
  approveStocktakeByManager,
} from '../src/modules/inventory-auditing/stocktake-session/stocktakeReview.service.js';

import {
  listStocktakes,
  reportData,
  stocktakeDetail,
  approveStocktake,
} from '../src/modules/inventory-auditing/stock-adjustment/stockAdjustment.service.js';

import {
  consumePackedStock,
} from '../src/modules/order-fulfillment/packing-verification/packingStock.service.js';

import {
  publishStocktakeChanged,
  announceStocktakeStep,
  locksPacking,
  windowText,
  notifyStocktakeScheduled,
  upcomingStocktakes,
} from '../src/modules/inventory-auditing/stocktake-session/stocktakeNotice.service.js';

import {
  autoCloseExpiredStocktakeSessions,
  assertStocktakeNotExpired,
} from '../src/common/services/stocktakeExpiry.service.js';

import {
  findFrozenStocktake,
  assertWarehouseUnlockedForStocktake,
} from '../src/common/services/stocktakeLockGuard.js';

import {
  ensurePackingIndexes,
} from '../src/modules/order-fulfillment/packing-verification/packingIndexes.js';

let replSet;

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = {
  GHN_TOKEN: process.env.GHN_TOKEN,
  GHN_SHOP_ID: process.env.GHN_SHOP_ID,
  GHN_BASE_URL: process.env.GHN_BASE_URL,
  GHN_API_BASE_URL: process.env.GHN_API_BASE_URL,
  GHN_WEBHOOK_SECRET: process.env.GHN_WEBHOOK_SECRET,
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
};
const ORIGINAL_ENV_GHN = { ...ENV.GHN };
const ORIGINAL_CLOUDINARY = {
  config: cloudinary.config,
  upload_chunked_stream: cloudinary.uploader.upload_chunked_stream,
  destroy: cloudinary.uploader.destroy,
  resource: cloudinary.api.resource,
  url: cloudinary.url,
};
const ORIGINAL_SEND_CHAT = notificationTemplateService.sendOrderNotificationToChat;

const uid = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 45));
const vnDateOffset = (daysOffset = 0) => {
  const date = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(date);
};

function restoreEnvAndMocks() {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const [key, val] of Object.entries(ORIGINAL_ENV)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  Object.assign(ENV.GHN, ORIGINAL_ENV_GHN);
  cloudinary.config = ORIGINAL_CLOUDINARY.config;
  cloudinary.uploader.upload_chunked_stream = ORIGINAL_CLOUDINARY.upload_chunked_stream;
  cloudinary.uploader.destroy = ORIGINAL_CLOUDINARY.destroy;
  cloudinary.api.resource = ORIGINAL_CLOUDINARY.resource;
  cloudinary.url = ORIGINAL_CLOUDINARY.url;
  notificationTemplateService.sendOrderNotificationToChat = ORIGINAL_SEND_CHAT;
}

function setGhnEnv({ token = 'test-ghn-token', shopId = '199999', baseUrl = 'https://dev-online-gateway.ghn.vn', webhookSecret = 'wh-secret-2026' } = {}) {
  ENV.GHN.TOKEN = token;
  ENV.GHN.SHOP_ID = shopId ? Number(shopId) : 0;
  ENV.GHN.BASE_URL = baseUrl;
  if (token) process.env.GHN_TOKEN = token; else delete process.env.GHN_TOKEN;
  if (shopId) process.env.GHN_SHOP_ID = String(shopId); else delete process.env.GHN_SHOP_ID;
  if (baseUrl) process.env.GHN_BASE_URL = baseUrl; else delete process.env.GHN_BASE_URL;
  delete process.env.GHN_API_BASE_URL;
  if (webhookSecret) process.env.GHN_WEBHOOK_SECRET = webhookSecret; else delete process.env.GHN_WEBHOOK_SECRET;
}

function setCloudinaryEnv(enabled = true) {
  if (enabled) {
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';
  } else {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
  }
}

function makeReq(user, params = {}, body = {}) {
  return {
    user,
    params,
    body,
    ip: '127.0.0.1',
    get: (header) => (String(header).toLowerCase() === 'user-agent' ? 'node-unit-test/1.0' : ''),
  };
}

async function createUser(roleCode, extra = {}) {
  const role = await Role.findOneAndUpdate(
    { roleCode },
    { $setOnInsert: { roleName: roleCode, isActive: true } },
    { upsert: true, new: true },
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

async function createCustomer(overrides = {}) {
  const tag = uid();
  return Customer.create({
    customerCode: overrides.customerCode || `CUS-${tag}`,
    fullName: overrides.fullName || `Khách hàng ${tag}`,
    phone: overrides.phone || '0909123456',
  });
}

async function createLocation(overrides = {}) {
  const tag = uid();
  const warehouseType = overrides.warehouseType || 'FINISHED_GOODS';
  const locationCode = overrides.locationCode || `${warehouseType === 'RAW_MATERIAL' ? 'A' : 'B'}-LOC-${tag}`;
  const doc = {
    locationCode,
    barcode: overrides.barcode || `LOC-${locationCode}`,
    warehouseType,
    zoneCode: overrides.zoneCode || (warehouseType === 'RAW_MATERIAL' ? 'A' : 'B'),
    rackCode: overrides.rackCode || 'K01',
    rackName: overrides.rackName || 'Kệ 01',
    shelfCode: overrides.shelfCode || 'T1-O1',
    maxCapacity: overrides.maxCapacity ?? 500,
    currentOccupancy: overrides.currentOccupancy ?? 10,
    status: overrides.status || 'ACTIVE',
    isFrozenForStocktake: overrides.isFrozenForStocktake ?? false,
    isSystemUnplaced: overrides.isSystemUnplaced ?? false,
    layoutBin: overrides.layoutBin ?? true,
  };
  if ('capacityUnit' in overrides) {
    if (overrides.capacityUnit !== undefined) doc.capacityUnit = overrides.capacityUnit;
  } else if (warehouseType === 'RAW_MATERIAL') {
    doc.capacityUnit = 'METER';
  }
  return WarehouseLocation.create(doc);
}

async function createProductAndSku(overrides = {}) {
  const tag = uid();
  const product = await Product.create({
    productCode: overrides.productCode || `PRD-${tag}`,
    productName: overrides.productName || `Áo sơ mi ${tag}`,
    category: overrides.category || 'SHIRT',
    basePrice: overrides.basePrice ?? 250000,
    isActive: true,
  });
  const sku = await Sku.create({
    skuCode: overrides.skuCode || `SKU-${tag}`,
    skuBarcode: overrides.skuBarcode || `SKUBC-${tag}`,
    productId: product._id,
    styleName: overrides.styleName || product.productName,
    color: overrides.color || 'Trắng',
    size: overrides.size || 'M',
    retailPrice: overrides.retailPrice ?? 250000,
    unitCogs: overrides.unitCogs ?? 120000,
    onHandQty: overrides.onHandQty ?? 20,
    reservedQty: overrides.reservedQty ?? 0,
    isActive: overrides.isActive ?? true,
  });
  return { product, sku };
}

async function createBatch(sku, location, overrides = {}) {
  const tag = uid();
  return FinishedGoodsBatch.create({
    batchCode: overrides.batchCode || `FGB-${tag}`,
    skuId: sku._id,
    skuBarcode: sku.skuBarcode,
    locationId: location._id,
    initialQty: overrides.initialQty ?? 10,
    labeledQty: overrides.labeledQty ?? 0,
    currentOnHandQty: overrides.currentOnHandQty ?? 10,
    reservedPickQty: overrides.reservedPickQty ?? 0,
    fifoInboundTimestamp: overrides.fifoInboundTimestamp || new Date(Date.now() - 86_400_000),
    isDefectQuarantine: overrides.isDefectQuarantine ?? false,
  });
}

async function createUnit(sku, location, batch, overrides = {}) {
  const tag = uid();
  return ProductUnit.create({
    barcode: overrides.barcode || `PU-${tag}`,
    barcodeFormat: overrides.barcodeFormat || 'CODE_128',
    skuId: sku._id,
    warehouseId: location._id,
    batchId: 'batchId' in overrides ? overrides.batchId : batch?._id,
    inventoryStatus: overrides.inventoryStatus || 'AVAILABLE',
    packingClaim: overrides.packingClaim,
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
    unitCost: overrides.unitCost ?? (isAux ? 2000 : 80000),
    onHandQty: overrides.onHandQty ?? 100,
    pendingPutawayQty: overrides.pendingPutawayQty ?? 0,
    reservedQty: overrides.reservedQty ?? 0,
    isActive: overrides.isActive ?? true,
  });
}

async function createSalesOrder({ customer, seller, sku, batch, location, overrides = {} }) {
  const tag = uid();
  const orderedQty = overrides.orderedQty ?? 2;
  const unitSalePrice = overrides.unitSalePrice ?? 250000;
  const items = overrides.items ?? [{
    skuId: sku._id,
    skuCode: sku.skuCode,
    skuBarcode: sku.skuBarcode,
    productName: sku.styleName,
    color: sku.color,
    size: sku.size,
    orderedQty,
    unitSalePrice,
    unitCogsSnapshot: sku.unitCogs || 120000,
    fifoPickList: overrides.fifoPickList ?? (batch && location ? [{
      batchId: batch._id,
      locationId: location._id,
      locationCode: location.locationCode,
      allocatedQty: orderedQty,
      pickedConfirmed: false,
    }] : []),
  }];
  const subtotal = items.reduce((s, i) => s + (i.orderedQty || 0) * (i.unitSalePrice || 0), 0);
  return SalesOrder.create({
    orderCode: overrides.orderCode || `ORD-${tag}`,
    customerId: customer._id,
    sellerId: seller._id,
    orderType: overrides.orderType || 'DIRECT_SALES',
    status: overrides.status || 'CONFIRMED_RESERVED',
    paymentMethod: overrides.paymentMethod || 'COD',
    paymentStatus: overrides.paymentStatus || 'PENDING',
    notes: overrides.notes || '',
    shippingRecipient: 'shippingRecipient' in overrides ? overrides.shippingRecipient : {
      name: 'Nguyễn Văn A',
      phone: '0901234567',
      address: '123 Lê Lợi, Q1, TP.HCM',
    },
    items,
    financialSummary: overrides.financialSummary || {
      itemsSubtotal: subtotal,
      shippingFee: 30000,
      discountAmount: 0,
      totalOrderAmount: subtotal + 30000,
      expectedCodAmount: subtotal + 30000,
    },
    warehouseFulfillment: overrides.warehouseFulfillment || {
      carrierName: 'GHN',
      waybillCode: `GHNWB${tag}`,
    },
    qr: overrides.qr,
  });
}

function makeMockJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function makeMockExpressRes() {
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  res.headersMap = {};
  res.status = (code) => { res.statusCode = code; return res; };
  res.set = (name, val) => { res.headersMap[name.toLowerCase()] = val; return res; };
  res.getBodyBuffer = () => Buffer.concat(chunks);
  return res;
}

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('arawms_packing_shipping_stocktake_unit'));
  await Promise.all([
    Role, User, Customer, Product, Sku, RawMaterial, WarehouseLocation, WarehouseLayout,
    FinishedGoodsBatch, ProductUnit, MaterialStockLot, FabricRoll, SalesOrder,
    PackingSession, PackingScanEvent, CarrierShipment, CarrierShipmentEvent, CarrierHandover,
    StocktakeSession, StocktakeSchedule, StocktakeRecord, InventoryTransaction,
    CounterSequence, SystemSetting, SystemLog, Notification, ChatConversation, ChatMessage,
  ].map((model) => model.createCollection().catch(() => {})));
  await Promise.all([
    SalesOrder, PackingSession, PackingScanEvent, ProductUnit,
    CarrierShipment, CarrierShipmentEvent, StocktakeSession,
  ].map((model) => model.createIndexes().catch(() => {})));
});

test.beforeEach(async () => {
  restoreEnvAndMocks();
  await flushAsync();
  for (const col of Object.values(mongoose.connection.collections)) {
    await col.deleteMany({});
  }
});

test.afterEach(() => {
  restoreEnvAndMocks();
});

test.after(async () => {
  restoreEnvAndMocks();
  await flushAsync();
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

// ============================================================================
// GROUP A: STOCKTAKE EXPIRY, LOCK GUARDS & NOTICES (Files 12, 13, 14)
// ============================================================================




// ============================================================================
// GROUP B: ORDER RESERVATION & QR MANAGEMENT (Files 6, 7, 15)
// ============================================================================





// ============================================================================
// GROUP C: ORDER PACKING VERIFICATION, STOCK, LOCK & VIDEO (Files 3, 4, 8, 11)
// ============================================================================


test('TC-PS-09: packingVerification.service.js - vòng đời lease của openPackingSession, renew, release và discardPackingAttempt', async () => {
  const staff = await createUser('WAREHOUSE_STAFF');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku({ onHandQty: 10, reservedQty: 4 });
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const batch = await createBatch(sku, loc, { currentOnHandQty: 6, reservedPickQty: 4 });
  const unit1 = await createUnit(sku, loc, batch, { barcode: `PACK-U1-${uid()}` });

  const order1 = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderedQty: 2 } });
  const order2 = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderedQty: 2 } });

  // Validation errors before opening
  const order1Plain = order1.toObject();
  const order2Plain = order2.toObject();
  await assert.rejects(() => openPackingSession(order1Plain, staff._id, 'bad'), (e) => e.code === 'INVALID_STATION' && e.status === 400);
  await assert.rejects(() => openPackingSession({ ...order1Plain, status: 'PENDING' }, staff._id, 'STATION-01'), (e) => e.code === 'ORDER_NOT_PACKABLE');
  await assert.rejects(() => openPackingSession({ ...order1Plain, warehouseFulfillment: {} }, staff._id, 'STATION-01'), (e) => e.code === 'ORDER_MISSING_WAYBILL');
  await assert.rejects(() => openPackingSession({ ...order1Plain, items: [{ ...order1Plain.items[0], fifoPickList: [] }] }, staff._id, 'STATION-01'), (e) => e.code === 'ORDER_NOT_PACKABLE');

  // Batch mismatch & insufficient reservedPickQty
  const badLocOrder = { ...order1Plain, items: [{ ...order1Plain.items[0], fifoPickList: [{ batchId: batch._id, locationId: new mongoose.Types.ObjectId(), allocatedQty: 2 }] }] };
  await assert.rejects(() => openPackingSession(badLocOrder, staff._id, 'STATION-01'), (e) => e.code === 'ORDER_NOT_PACKABLE');
  await FinishedGoodsBatch.updateOne({ _id: batch._id }, { $set: { reservedPickQty: 1 } });
  await assert.rejects(() => openPackingSession(order1Plain, staff._id, 'STATION-01'), (e) => e.code === 'ORDER_NOT_PACKABLE');
  await FinishedGoodsBatch.updateOne({ _id: batch._id }, { $set: { reservedPickQty: 4 } });

  // Open on STATION-01
  const view1 = await openPackingSession(order1Plain, staff._id, 'STATION-01');
  assert.equal(view1.state, 'SCANNING');
  assert.equal(view1.leaseVersion, 1);

  // Station busy with another order -> STATION_BUSY
  await assert.rejects(() => openPackingSession(order2Plain, staff._id, 'STATION-01'), (e) => e.code === 'STATION_BUSY');

  // Different station while lease active -> ORDER_LOCKED
  await assert.rejects(() => openPackingSession(order1Plain, staff._id, 'STATION-02'), (e) => e.code === 'ORDER_LOCKED');

  // Same station re-open while active -> keeps leaseVersion=1
  const reOpenSame = await openPackingSession(order1Plain, staff._id, 'STATION-01');
  assert.equal(reOpenSame.leaseVersion, 1);

  // Order updated while no units scanned -> refreshes orderVersion silently
  const updatedOrder1 = await SalesOrder.findByIdAndUpdate(order1._id, { $set: { notes: 'Updated note' } }, { new: true }).lean();
  const refreshedView = await openPackingSession(updatedOrder1, staff._id, 'STATION-01');
  assert.equal(refreshedView.leaseVersion, 1);

  // Renew lease (happy + expired/wrong version)
  const renewed = await renewPackingSessionLease(refreshedView.id, 'STATION-01', 1);
  assert.equal(renewed.leaseVersion, 1);
  await assert.rejects(() => renewPackingSessionLease(refreshedView.id, 'STATION-01', 99), (e) => e.code === 'LEASE_EXPIRED');

  // Release lease -> leaseVersion becomes 2, then STATION-02 takes over -> leaseVersion becomes 3
  const released = await releasePackingSession(refreshedView.id, 'STATION-01', 1);
  assert.equal(released.leaseVersion, 2);
  await assert.rejects(() => releasePackingSession(refreshedView.id, 'STATION-01', 2), (e) => e.code === 'LEASE_EXPIRED');

  const takenOver = await openPackingSession(updatedOrder1, staff._id, 'STATION-02');
  assert.equal(takenOver.leaseVersion, 3);

  // Same station re-open after lease expires -> increments leaseVersion to 4
  await PackingSession.updateOne({ _id: takenOver.id }, { $set: { leaseUntil: new Date(Date.now() - 1000) } });
  const reclaimed = await openPackingSession(updatedOrder1, staff._id, 'STATION-02');
  assert.equal(reclaimed.leaseVersion, 4);

  // Scan one unit, then modify order -> re-open throws ORDER_CHANGED
  await scanProductBarcodeForPacking({
    sessionId: reclaimed.id, stationId: 'STATION-02', leaseVersion: 4,
    clientEventId: `EVT-${uid()}`, barcode: unit1.barcode,
  });
  const mutatedOrder = await SalesOrder.findByIdAndUpdate(order1._id, { $set: { notes: 'Mutated after scan' } }, { new: true }).lean();
  await assert.rejects(() => openPackingSession(mutatedOrder, staff._id, 'STATION-02'), (e) => e.code === 'ORDER_CHANGED');

  // discardPackingAttempt errors + happy path
  await assert.rejects(() => discardPackingAttempt('not-an-id', 'STATION-02', 4), (e) => e.code === 'INVALID_SESSION' && e.status === 400);
  await assert.rejects(() => discardPackingAttempt(new mongoose.Types.ObjectId(), 'STATION-02', 4), (e) => e.code === 'SESSION_NOT_FOUND' && e.status === 404);
  await assert.rejects(() => discardPackingAttempt(reclaimed.id, 'STATION-02', 99), (e) => e.code === 'LEASE_EXPIRED');

  await PackingSession.updateOne({ _id: reclaimed.id }, { $set: { 'video.publicId': 'fake/vid' } });
  await assert.rejects(() => discardPackingAttempt(reclaimed.id, 'STATION-02', 4), (e) => e.code === 'VIDEO_ALREADY_SAVED');
  await PackingSession.updateOne({ _id: reclaimed.id }, { $unset: { video: '' } });

  const discarded = await discardPackingAttempt(reclaimed.id, 'STATION-02', 4);
  assert.equal(discarded.scannedUnits.length, 0);
  assert.equal(discarded.state, 'SCANNING');
  assert.equal(discarded.leaseVersion, 5);
  assert.equal((await ProductUnit.findById(unit1._id).lean()).packingClaim, undefined);
  assert.equal(await PackingScanEvent.countDocuments({ sessionId: reclaimed.id }), 0);
});

test('TC-PS-10: packingVerification.service.js - scanProductBarcodeForPacking (idempotent/từ chối/hoàn thành) và removeScannedBarcodeFromPacking', async () => {
  const staff = await createUser('WAREHOUSE_STAFF');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku({ onHandQty: 10, reservedQty: 4 });
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const batch = await createBatch(sku, loc, { currentOnHandQty: 6, reservedPickQty: 4 });
  const u1 = await createUnit(sku, loc, batch, { barcode: `SCAN-U1-${uid()}` });
  const u2 = await createUnit(sku, loc, batch, { barcode: `SCAN-U2-${uid()}` });
  const uClaimedSame = await createUnit(sku, loc, batch, { barcode: `SCAN-SAME-${uid()}` });
  const uClaimedOther = await createUnit(sku, loc, batch, {
    barcode: `SCAN-OTH-${uid()}`,
    packingClaim: { orderKey: 'OTHER-ORD', sessionId: new mongoose.Types.ObjectId(), lineKey: '0', claimedAt: new Date() },
  });

  const order = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderedQty: 2 } });
  const sessionView = await openPackingSession(order.toObject(), staff._id, 'STATION-SCAN');

  // Input validation errors (400) & missing/expired session
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: 'bad', stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: 'EVT-12345678', barcode: u1.barcode }), (e) => e.code === 'INVALID_SESSION');
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: sessionView.id, stationId: 'x', leaseVersion: 1, clientEventId: 'EVT-12345678', barcode: u1.barcode }), (e) => e.code === 'INVALID_STATION');
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: 'x', barcode: u1.barcode }), (e) => e.code === 'INVALID_EVENT_ID');
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: 'EVT-12345678', barcode: '!' }), (e) => e.code === 'INVALID_BARCODE');
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: new mongoose.Types.ObjectId(), stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: 'EVT-12345678', barcode: u1.barcode }), (e) => e.code === 'SESSION_NOT_FOUND');
  await assert.rejects(() => scanProductBarcodeForPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 99, clientEventId: 'EVT-12345678', barcode: u1.barcode }), (e) => e.code === 'LEASE_EXPIRED');

  // Rejected scans: unknown barcode, claimed by same order, claimed by other order
  const rej1 = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-${uid()}`, barcode: 'UNKNOWN-BC-999',
  });
  assert.equal(rej1.result, 'REJECTED');
  assert.equal(rej1.reason, 'BARCODE_NOT_FOUND');

  await ProductUnit.updateOne({ _id: uClaimedSame._id }, {
    $set: { packingClaim: { orderKey: String(order._id), sessionId: sessionView.id, lineKey: '0', claimedAt: new Date() } },
  });
  const rejSame = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-${uid()}`, barcode: uClaimedSame.barcode,
  });
  assert.equal(rejSame.reason, 'BARCODE_ALREADY_ASSIGNED');

  const rejOther = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-${uid()}`, barcode: uClaimedOther.barcode,
  });
  assert.equal(rejOther.reason, 'BARCODE_ASSIGNED_OTHER_ORDER');

  // Accept unit 1 + duplicate idempotent replay
  const evt1 = `EVT-OK1-${uid()}`;
  const acc1 = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: evt1, barcode: u1.barcode,
  });
  assert.equal(acc1.result, 'ACCEPTED');
  assert.equal(acc1.duplicate, false);
  assert.equal(acc1.session.state, 'SCANNING');

  const dup1 = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: evt1, barcode: u1.barcode,
  });
  assert.equal(dup1.duplicate, true);
  assert.equal(dup1.result, 'ACCEPTED');

  // Accept unit 2 -> transitions state to READY_TO_RECORD; further scan throws SCAN_CLOSED
  const acc2 = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-OK2-${uid()}`, barcode: u2.barcode,
  });
  assert.equal(acc2.result, 'ACCEPTED');
  assert.equal(acc2.session.state, 'READY_TO_RECORD');

  await assert.rejects(() => scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-CLS-${uid()}`, barcode: u1.barcode,
  }), (e) => e.code === 'SCAN_CLOSED');

  // removeScannedBarcodeFromPacking: validations, missing barcode, allocation missing, happy path
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: 'bad', stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u1.barcode }), (e) => e.code === 'INVALID_SESSION');
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: sessionView.id, stationId: 'x', leaseVersion: 1, barcode: u1.barcode }), (e) => e.code === 'INVALID_STATION');
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: '!' }), (e) => e.code === 'INVALID_BARCODE');
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: new mongoose.Types.ObjectId(), stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u1.barcode }), (e) => e.code === 'SESSION_NOT_FOUND');
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 99, barcode: u1.barcode }), (e) => e.code === 'LEASE_EXPIRED');
  await assert.rejects(() => removeScannedBarcodeFromPacking({ sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: 'NOT-SCANNED' }), (e) => e.code === 'BARCODE_NOT_SCANNED');

  // Remove unit 1 -> returns to SCANNING, marks event reversedAt, replay evt1 now reports BARCODE_REMOVED!
  const afterRemove = await removeScannedBarcodeFromPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u1.barcode,
  });
  assert.equal(afterRemove.state, 'SCANNING');
  assert.equal(afterRemove.scannedBarcodes.length, 1);
  const dupAfterRemove = await scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: evt1, barcode: u1.barcode,
  });
  assert.equal(dupAfterRemove.duplicate, true);
  assert.equal(dupAfterRemove.result, 'REJECTED');
  assert.equal(dupAfterRemove.reason, 'BARCODE_REMOVED');

  // BARCODE_ALLOCATION_MISSING when claim removed out-of-band; VIDEO_ALREADY_SAVED; ORDER_CHANGED
  await ProductUnit.updateOne({ _id: u2._id }, { $unset: { packingClaim: '' } });
  await assert.rejects(() => removeScannedBarcodeFromPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u2.barcode,
  }), (e) => e.code === 'BARCODE_ALLOCATION_MISSING');

  await PackingSession.updateOne({ _id: sessionView.id }, { $set: { 'video.publicId': 'saved/vid' } });
  await assert.rejects(() => removeScannedBarcodeFromPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u2.barcode,
  }), (e) => e.code === 'VIDEO_ALREADY_SAVED');
  await PackingSession.updateOne({ _id: sessionView.id }, { $unset: { video: '' } });

  await SalesOrder.updateOne({ _id: order._id }, { $set: { notes: 'Changed!' } });
  await assert.rejects(() => removeScannedBarcodeFromPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, barcode: u2.barcode,
  }), (e) => e.code === 'ORDER_CHANGED');
  await assert.rejects(() => scanProductBarcodeForPacking({
    sessionId: sessionView.id, stationId: 'STATION-SCAN', leaseVersion: 1, clientEventId: `EVT-OC-${uid()}`, barcode: u1.barcode,
  }), (e) => e.code === 'ORDER_CHANGED');
});



test('TC-PS-13: packingVideo.service.js - uploadPackingVideo kiểm tra đầu vào, giới hạn dung lượng, lỗi Cloudinary và hoàn tất đóng gói', async () => {
  const staff = await createUser('WAREHOUSE_STAFF');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku({ onHandQty: 10, reservedQty: 1 });
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS', currentOccupancy: 5 });
  const batch = await createBatch(sku, loc, { currentOnHandQty: 5, reservedPickQty: 1 });
  const u1 = await createUnit(sku, loc, batch, { barcode: `VID-U1-${uid()}` });

  const order = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderCode: 'ORD-VID01', orderedQty: 1 } });
  const view = await openPackingSession(order.toObject(), staff._id, 'STATION-VID');
  await scanProductBarcodeForPacking({
    sessionId: view.id, stationId: 'STATION-VID', leaseVersion: 1, clientEventId: `EVT-V1-${uid()}`, barcode: u1.barcode,
  });

  // Validation errors before Cloudinary
  setCloudinaryEnv(false);
  await assert.rejects(() => uploadPackingVideo({ sessionId: 'bad', recordingId: 'recording_abcdef1234', mimeType: 'video/webm', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'INVALID_SESSION' && e.status === 400);
  await assert.rejects(() => uploadPackingVideo({ sessionId: view.id, recordingId: 'bad', mimeType: 'video/webm', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'INVALID_RECORDING_ID' && e.status === 400);
  await assert.rejects(() => uploadPackingVideo({ sessionId: view.id, recordingId: 'recording_abcdef1234', mimeType: 'image/png', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'UNSUPPORTED_VIDEO_TYPE' && e.status === 415);
  await assert.rejects(() => uploadPackingVideo({ sessionId: view.id, recordingId: 'recording_abcdef1234', mimeType: 'video/webm', durationMs: 0, input: Readable.from(['x']) }), (e) => e.code === 'INVALID_VIDEO_DURATION' && e.status === 400);
  await assert.rejects(() => uploadPackingVideo({ sessionId: view.id, recordingId: 'recording_abcdef1234', mimeType: 'video/webm', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'CLOUDINARY_NOT_CONFIGURED' && e.status === 503);

  setCloudinaryEnv(true);
  cloudinary.config = () => {};
  cloudinary.api.resource = async () => { throw Object.assign(new Error('Not found'), { http_code: 404 }); };

  // Missing session & invalid order code
  await assert.rejects(() => uploadPackingVideo({ sessionId: new mongoose.Types.ObjectId(), recordingId: 'recording_abcdef1234', mimeType: 'video/webm', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'SESSION_NOT_FOUND' && e.status === 404);
  await SalesOrder.collection.updateOne({ _id: order._id }, { $set: { orderCode: '!' } });
  await assert.rejects(() => uploadPackingVideo({ sessionId: view.id, recordingId: 'recording_abcdef1234', mimeType: 'video/webm', durationMs: 5000, input: Readable.from(['x']) }), (e) => e.code === 'INVALID_ORDER_CODE' && e.status === 400);
  await SalesOrder.collection.updateOne({ _id: order._id }, { $set: { orderCode: 'ORD-VID01' } });

  // Mock upload_chunked_stream helper
  const mockUpload = (behavior) => {
    cloudinary.uploader.upload_chunked_stream = (opts, cb) => {
      const pt = new PassThrough();
      let total = 0;
      pt.on('data', (chunk) => { total += chunk.length; });
      pt.on('finish', () => behavior(opts, total, cb));
      return pt;
    };
  };

  // 1) EMPTY_VIDEO (0 bytes)
  mockUpload((opts, total, cb) => cb(null, { public_id: opts.public_id, secure_url: 'https://cdn/v.webm', asset_id: 'a1', format: 'webm', bytes: total }));
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_empty12345', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([]),
  }), (e) => e.code === 'EMPTY_VIDEO' && e.status === 400);

  // 2) VIDEO_TOO_LARGE (> 512MB reusing one 64MB buffer)
  assert.equal(MAX_VIDEO_BYTES, 512 * 1024 * 1024);
  const chunk64 = Buffer.alloc(64 * 1024 * 1024);
  let sentChunks = 0;
  const hugeStream = new Readable({
    read() {
      if (sentChunks < 9) { sentChunks += 1; this.push(chunk64); }
      else this.push(null);
    },
  });
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_huge123456', mimeType: 'video/webm', durationMs: 2000, input: hugeStream,
  }), (e) => e.code === 'VIDEO_TOO_LARGE' && e.status === 413);

  // 3) CLOUDINARY_AUTH_FAILED
  mockUpload((_opts, _total, cb) => cb(new Error('Invalid Signature for upload')));
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_auth123456', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('video-bytes')]),
  }), (e) => e.code === 'CLOUDINARY_AUTH_FAILED' && e.status === 503);

  // 4) Incomplete metadata from Cloudinary
  mockUpload((_opts, _total, cb) => cb(null, { public_id: 'only-id' }));
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_meta123456', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('video-bytes')]),
  }), /complete video metadata/);

  // 5) VIDEO_RESOURCE_MISMATCH when result.existing=true and bytes differ
  mockUpload((opts, _total, cb) => cb(null, {
    public_id: opts.public_id, secure_url: 'https://cdn/v.webm', asset_id: 'a1', format: 'webm', bytes: 99999, existing: true,
  }));
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_mis1234567', mimeType: 'video/webm', durationMs: 2000, input: Readable.from([Buffer.from('short')]),
  }), (e) => e.code === 'VIDEO_RESOURCE_MISMATCH' && e.status === 502);

  // 6) Happy path upload -> stages -> completes -> deducts stock -> marks order PACKED -> swallows chat notify error
  notificationTemplateService.sendOrderNotificationToChat = async () => { throw new Error('Chat offline'); };
  const recId = 'recording_happy123456';
  const expectedPubId = `${ARASTORE_CLOUDINARY_FOLDERS.packingVideos}/ORD-VID01_happy123456`;
  mockUpload((opts, total, cb) => cb(null, {
    public_id: opts.public_id, secure_url: 'https://cdn.example/ORD-VID01.webm', asset_id: 'asset-happy-1',
    format: 'webm', bytes: total, duration: 12.4, created_at: new Date().toISOString(),
  }));
  const uploaded = await uploadPackingVideo({
    sessionId: view.id, recordingId: recId, mimeType: 'video/webm', durationMs: 12000,
    input: Readable.from([Buffer.from('real-packing-video-payload')]),
  });
  assert.equal(uploaded.status, 'COMPLETED');
  assert.equal(uploaded.session.video.status, 'SAVED');
  assert.equal(uploaded.session.video.url, 'https://cdn.example/ORD-VID01.webm');
  const packedOrder = await SalesOrder.findById(order._id).lean();
  assert.equal(packedOrder.status, 'PACKED');
  assert.equal(packedOrder.warehouseFulfillment.packagingVideoUrl, 'https://cdn.example/ORD-VID01.webm');
  assert.equal((await Sku.findById(sku._id).lean()).onHandQty, 9);
  assert.equal((await ProductUnit.findById(u1._id).lean()).inventoryStatus, 'UNAVAILABLE');
  const sessAfter = await PackingSession.findById(view.id).lean();
  assert.equal(sessAfter.video.publicId, expectedPubId);

  // 7) Re-upload with same recordingId -> idempotent COMPLETED; with different recordingId -> VIDEO_ALREADY_SAVED
  const retrySame = await uploadPackingVideo({
    sessionId: view.id, recordingId: recId, mimeType: 'video/mp4', durationMs: 12000, input: Readable.from([Buffer.from('dup')]),
  });
  assert.equal(retrySame.status, 'COMPLETED');
  await assert.rejects(() => uploadPackingVideo({
    sessionId: view.id, recordingId: 'recording_diff999999', mimeType: 'video/mp4', durationMs: 12000, input: Readable.from([Buffer.from('diff')]),
  }), (e) => e.code === 'VIDEO_ALREADY_SAVED' && e.status === 409);
});


// ============================================================================
// GROUP D: SHIPPING & CARRIER HANDOVER (File 1: shipping.service.js)
// ============================================================================

test('TC-PS-15: shipping.service.js - listShippingOrders, listShipments và createCarrierShipment (validate + tạo vận đơn GHN)', async () => {
  setGhnEnv({ baseUrl: 'https://dev-online-gateway.ghn.vn' });
  const staff = await createUser('WAREHOUSE_STAFF');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku({ skuCode: 'SKU-SHP-01' });
  const locFg = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const locRm = await createLocation({ warehouseType: 'RAW_MATERIAL' });
  const batchFg = await createBatch(sku, locFg);

  const validInput = {
    address: '123 Lê Lợi', wardName: 'Phường Bến Nghé', provinceName: 'Hồ Chí Minh',
    weight: 500, length: 20, width: 15, height: 10,
    serviceTypeId: 2, paymentTypeId: 1, codAmount: 250000, declaredValue: 300000,
    requiredNote: 'KHONGCHOXEMHANG', note: 'Gọi trước khi giao',
  };

  // Order 1: PACKED with completed video -> eligible
  const order1 = await createSalesOrder({
    customer, seller, sku, batch: batchFg, location: locFg,
    overrides: { orderCode: 'ORD-SHP-01', status: 'PACKED', orderedQty: 1, warehouseFulfillment: { packedAt: new Date() } },
  });
  await PackingSession.create({
    orderKey: String(order1._id), orderId: order1._id, operatorId: staff._id,
    stationId: 'STATION-S1', leaseUntil: new Date(Date.now() + 60_000), state: 'READY_TO_RECORD',
    items: [{ lineKey: '0', skuId: sku._id, warehouseId: locFg._id, skuCode: sku.skuCode, name: sku.styleName, quantity: 1 }],
    scannedUnits: [{ barcode: 'SHP-BC-01', lineKey: '0', batchId: batchFg._id, scannedAt: new Date() }],
    video: { recordingId: 'rec_shp_1', publicId: 'pub/shp1', url: 'https://cdn/1.mp4', status: 'COMPLETED' },
  });

  // Order 2: PACKED without completed video -> excluded from listShippingOrders
  const orderNoVid = await createSalesOrder({
    customer, seller, sku, batch: batchFg, location: locFg,
    overrides: { orderCode: 'ORD-SHP-NOVID', status: 'PACKED', orderedQty: 1 },
  });
  await PackingSession.create({
    orderKey: String(orderNoVid._id), orderId: orderNoVid._id, operatorId: staff._id,
    stationId: 'STATION-S2', leaseUntil: new Date(Date.now() + 60_000), state: 'SCANNING',
    items: [{ lineKey: '0', skuId: sku._id, skuCode: sku.skuCode, quantity: 1 }],
    scannedUnits: [{ barcode: 'SHP-BC-02', lineKey: '0', batchId: batchFg._id, scannedAt: new Date() }],
    video: { publicId: 'pub/incomplete' },
  });

  const shippingList = await listShippingOrders();
  assert.equal(shippingList.length, 1);
  assert.equal(shippingList[0].orderCode, 'ORD-SHP-01');
  assert.equal(shippingList[0].shipment, null);

  // Guard errors on createCarrierShipment
  await assert.rejects(() => createCarrierShipment('bad-id', validInput, staff._id), (e) => e instanceof ShippingError && e.code === 'ORDER_NOT_FOUND' && e.status === 404);
  const pendingOrd = await createSalesOrder({ customer, seller, sku, overrides: { status: 'PENDING' } });
  await assert.rejects(() => createCarrierShipment(pendingOrd._id, validInput, staff._id), (e) => e.code === 'ORDER_NOT_READY_FOR_SHIPPING' && e.status === 409);
  await assert.rejects(() => createCarrierShipment(orderNoVid._id, validInput, staff._id), (e) => e.code === 'FINAL_PACKING_NOT_CONFIRMED' && e.status === 409);

  // Missing recipient details
  await SalesOrder.updateOne({ _id: order1._id }, { $set: { shippingRecipient: { name: 'Only Name' } } });
  await assert.rejects(() => createCarrierShipment(order1._id, validInput, staff._id), (e) => e.code === 'RECIPIENT_DETAILS_REQUIRED' && e.status === 409);
  await SalesOrder.updateOne({ _id: order1._id }, { $set: { shippingRecipient: { name: 'Nguyễn Văn A', phone: '0901234567', address: '123 Lê Lợi' } } });

  // Multiple warehouses -> ORDER_HAS_MULTIPLE_WAREHOUSES; unresolvable -> WAREHOUSE_CANNOT_RESOLVE
  const multiWhOrder = await createSalesOrder({
    customer, seller, sku, overrides: {
      status: 'PACKED', orderedQty: 2,
      fifoPickList: [
        { batchId: batchFg._id, locationId: locFg._id, allocatedQty: 1 },
        { batchId: batchFg._id, locationId: locRm._id, allocatedQty: 1 },
      ],
    },
  });
  await PackingSession.create({
    orderKey: String(multiWhOrder._id), orderId: multiWhOrder._id, operatorId: staff._id,
    stationId: 'STATION-MW', leaseUntil: new Date(Date.now() + 60_000), state: 'READY_TO_RECORD',
    items: [{ lineKey: '0', skuId: sku._id, skuCode: sku.skuCode, quantity: 2 }],
    scannedUnits: [{ barcode: 'MW-1', lineKey: '0', scannedAt: new Date() }],
    video: { recordingId: 'rec_mw', publicId: 'pub/mw', status: 'COMPLETED' },
  });
  await assert.rejects(() => createCarrierShipment(multiWhOrder._id, validInput, staff._id), (e) => e.code === 'ORDER_HAS_MULTIPLE_WAREHOUSES');

  const noWhOrder = await createSalesOrder({ customer, seller, sku, overrides: { status: 'PACKED', orderedQty: 1, fifoPickList: [] } });
  await PackingSession.create({
    orderKey: String(noWhOrder._id), orderId: noWhOrder._id, operatorId: staff._id,
    stationId: 'STATION-NW', leaseUntil: new Date(Date.now() + 60_000), state: 'READY_TO_RECORD',
    items: [{ lineKey: '0', skuId: sku._id, skuCode: sku.skuCode, quantity: 1 }],
    scannedUnits: [{ barcode: 'NW-1', lineKey: '0', scannedAt: new Date() }],
    video: { recordingId: 'rec_nw', publicId: 'pub/nw', status: 'COMPLETED' },
  });
  await assert.rejects(() => createCarrierShipment(noWhOrder._id, validInput, staff._id), (e) => e.code === 'WAREHOUSE_CANNOT_RESOLVE');

  // normalizeCreatePayload validation errors
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, address: ' ' }, staff._id), (e) => e.code === 'GHN_ADDRESS_REQUIRED');
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, weight: 0 }, staff._id), (e) => e.code === 'PARCEL_DIMENSIONS_REQUIRED');
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, serviceTypeId: 9 }, staff._id), (e) => e.code === 'GHN_SERVICE_REQUIRED');
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, paymentTypeId: 3 }, staff._id), (e) => e.code === 'GHN_PAYER_REQUIRED');
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, requiredNote: 'BAD' }, staff._id), (e) => e.code === 'GHN_DELIVERY_NOTE_REQUIRED');
  await assert.rejects(() => createCarrierShipment(order1._id, { ...validInput, codAmount: -5 }, staff._id), (e) => e.code === 'INVALID_COD_OR_DECLARED_VALUE');

  // Happy path GHN creation
  let fetchCalls = 0;
  let sentBody = null;
  globalThis.fetch = async (url, opts) => {
    fetchCalls += 1;
    assert.ok(url.endsWith('/shiip/public-api/v2/shipping-order/create'));
    sentBody = JSON.parse(opts.body);
    return makeMockJsonResponse(200, {
      code: 200,
      data: {
        order_code: 'GHN-WB-10001',
        total_fee: 32000,
        expected_delivery_time: '2026-12-20T10:00:00Z',
        status: 'ready_to_pick',
      },
    });
  };
  const created = await createCarrierShipment(order1._id, validInput, staff._id);
  assert.equal(created.createStatus, 'CREATED');
  assert.equal(created.waybillCode, 'GHN-WB-10001');
  assert.equal(created.fee, 32000);
  assert.equal(created.shipmentStatus, 'WAITING_FOR_PICKUP');
  assert.equal(sentBody.cod_amount, 250000);

  // Idempotent call returns existing CREATED shipment without calling fetch again
  const idem = await createCarrierShipment(order1._id, validInput, staff._id);
  assert.equal(idem.waybillCode, 'GHN-WB-10001');
  assert.equal(fetchCalls, 1);

  // listShippingOrders now attaches shipment; listShipments returns it
  const afterList = await listShippingOrders();
  assert.equal(afterList[0].shipment.waybillCode, 'GHN-WB-10001');
  const allShipments = await listShipments();
  assert.equal(allShipments.length, 1);
});


test('TC-PS-17: shipping.service.js - quản lý phiên bàn giao kiện (createHandoverDraft, scanParcel, removeParcel, confirmCarrierHandover)', async () => {
  const staff = await createUser('WAREHOUSE_STAFF');
  const seller = await createUser('SELLER');
  const customer = await createCustomer();
  const { sku } = await createProductAndSku();
  const loc = await createLocation({ warehouseType: 'FINISHED_GOODS' });
  const batch = await createBatch(sku, loc);
  const unit = await createUnit(sku, loc, batch, { barcode: 'PROD-UNIT-BC-01' });

  const ord1 = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderCode: 'ORD-HO-01', status: 'PACKED', orderedQty: 1 } });
  const ord2 = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderCode: 'ORD-HO-02', status: 'PACKED', orderedQty: 1 } });
  const ordNotPacked = await createSalesOrder({ customer, seller, sku, batch, location: loc, overrides: { orderCode: 'ORD-HO-NP', status: 'PENDING', orderedQty: 1 } });

  const makeShip = (order, extra = {}) => CarrierShipment.create({
    orderId: order._id, orderCode: order.orderCode, packingSessionId: new mongoose.Types.ObjectId(),
    clientOrderCode: `CLI-${uid()}`, createStatus: 'CREATED', shipmentStatus: 'WAITING_FOR_PICKUP',
    warehouseType: 'FINISHED_GOODS', handoverStatus: 'WAITING', waybillCode: `WB-${uid()}`,
    ...extra,
  });

  const ship1 = await makeShip(ord1);
  const ship2 = await makeShip(ord2);
  const shipFailed = await makeShip(ord1, { createStatus: 'FAILED', waybillCode: 'WB-FAIL' });
  const shipNoWh = await makeShip(ord1, { warehouseType: undefined, waybillCode: 'WB-NOWH' });
  const shipWrongWh = await makeShip(ord1, { warehouseType: 'RAW_MATERIAL', waybillCode: 'WB-RM' });
  const shipInTransit = await makeShip(ord1, { shipmentStatus: 'IN_TRANSIT', waybillCode: 'WB-TR' });
  const shipOrderNotPacked = await makeShip(ordNotPacked, { waybillCode: 'WB-NP' });
  const shipAlreadyTaken = await makeShip(ord1, { handoverStatus: 'IN_DRAFT', waybillCode: 'WB-TAKEN' });

  // createHandoverDraft validation & creation
  await assert.rejects(() => createHandoverDraft({ senderName: '', receiverName: 'B' }), (e) => e.code === 'HANDOVER_PEOPLE_REQUIRED' && e.status === 400);
  const draft = await createHandoverDraft({ senderName: 'Kho A', receiverName: 'Shipper GHN', note: 'Đợt sáng' });
  assert.equal(draft.status, 'DRAFT');
  assert.equal((await listHandovers()).length, 1);

  // Confirm empty draft & missing confirmed flag
  await assert.rejects(() => confirmCarrierHandover(draft.id, false), (e) => e.code === 'HANDOVER_CONFIRMATION_REQUIRED');
  await assert.rejects(() => confirmCarrierHandover(draft.id, true), (e) => e.code === 'HANDOVER_EMPTY' && e.status === 409);

  // scanParcelIntoHandover error branches
  await assert.rejects(() => scanParcelIntoHandover(draft.id, '   '), (e) => e.code === 'PARCEL_CODE_REQUIRED');
  await assert.rejects(() => scanParcelIntoHandover(new mongoose.Types.ObjectId(), ship1.waybillCode), (e) => e.code === 'HANDOVER_NOT_DRAFT');
  await assert.rejects(() => scanParcelIntoHandover(draft.id, unit.barcode), (e) => e.code === 'PRODUCT_BARCODE_NOT_PARCEL' && e.status === 404);
  await assert.rejects(() => scanParcelIntoHandover(draft.id, 'UNKNOWN-WB'), (e) => e.code === 'PARCEL_NOT_FOUND' && e.status === 404);
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipFailed.waybillCode), (e) => e.code === 'SHIPMENT_NOT_CREATED');
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipNoWh.waybillCode), (e) => e.code === 'WAREHOUSE_CANNOT_RESOLVE');
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipInTransit.waybillCode), (e) => e.code === 'PARCEL_NOT_WAITING_FOR_PICKUP');
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipOrderNotPacked.waybillCode), (e) => e.code === 'ORDER_NOT_PACKED');
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipAlreadyTaken.waybillCode), (e) => e.code === 'PARCEL_ALREADY_IN_HANDOVER');

  // Scan ship1 by waybillCode -> locks warehouseType to FINISHED_GOODS; duplicate returns duplicate=true
  const scan1 = await scanParcelIntoHandover(draft.id, ship1.waybillCode, staff.fullName);
  assert.equal(scan1.duplicate, false);
  assert.equal(scan1.handover.warehouseType, 'FINISHED_GOODS');
  assert.equal(scan1.handover.parcels.length, 1);

  const scan1Dup = await scanParcelIntoHandover(draft.id, ship1.waybillCode);
  assert.equal(scan1Dup.duplicate, true);

  // Scanning RAW_MATERIAL parcel into FINISHED_GOODS draft -> PARCEL_WRONG_WAREHOUSE
  await assert.rejects(() => scanParcelIntoHandover(draft.id, shipWrongWh.waybillCode), (e) => e.code === 'PARCEL_WRONG_WAREHOUSE');

  // Scan ship2 by clientOrderCode
  const scan2 = await scanParcelIntoHandover(draft.id, ship2.clientOrderCode, 'Staff 2');
  assert.equal(scan2.handover.parcels.length, 2);

  // removeParcelFromHandover: missing draft, missing parcel, remove ship2 then ship1 (clears warehouseType)
  await assert.rejects(() => removeParcelFromHandover(new mongoose.Types.ObjectId(), ship1.waybillCode), (e) => e.code === 'HANDOVER_NOT_DRAFT');
  await assert.rejects(() => removeParcelFromHandover(draft.id, 'WB-NONE'), (e) => e.code === 'PARCEL_NOT_IN_HANDOVER' && e.status === 404);
  const afterRem2 = await removeParcelFromHandover(draft.id, ship2.waybillCode);
  assert.equal(afterRem2.parcels.length, 1);
  assert.equal(afterRem2.warehouseType, 'FINISHED_GOODS');
  const afterRem1 = await removeParcelFromHandover(draft.id, ship1.waybillCode);
  assert.equal(afterRem1.parcels.length, 0);
  assert.equal(afterRem1.warehouseType, undefined);
  assert.equal((await CarrierShipment.findById(ship1._id).lean()).handoverStatus, 'WAITING');

  // Re-scan ship1; mutate order status to trigger HANDOVER_PARCEL_INVALID; restore and confirm
  await scanParcelIntoHandover(draft.id, ship1.waybillCode, staff.fullName);
  await SalesOrder.updateOne({ _id: ord1._id }, { $set: { status: 'CANCELLED' } });
  await assert.rejects(() => confirmCarrierHandover(draft.id, true), (e) => e.code === 'HANDOVER_PARCEL_INVALID' && e.status === 409);

  await SalesOrder.updateOne({ _id: ord1._id }, { $set: { status: 'PACKED' } });
  const confirmed = await confirmCarrierHandover(draft.id, true);
  assert.equal(confirmed.status, 'HANDED_OVER');
  assert.match(confirmed.reportCode, /^GHN-\d{8}-[A-F0-9]{8}$/);
  assert.ok(confirmed.confirmedAt);
  assert.equal((await CarrierShipment.findById(ship1._id).lean()).handoverStatus, 'HANDED_OVER');
  await assert.rejects(() => confirmCarrierHandover(draft.id, true), (e) => e.code === 'HANDOVER_NOT_DRAFT');
});


// ============================================================================
// GROUP E: INVENTORY AUDITING & STOCKTAKE LIFECYCLE (Files 2, 5, 9, 10)
// ============================================================================


test('TC-PS-20: stocktakeSession.service.js - createStocktake kiểm tra ràng buộc, phân công, phạm vi và tạo phiên ONCE / định kỳ', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF');
  const tech = await createUser('GARMENT_TECHNICIAN');

  const locFg = await createLocation({ warehouseType: 'FINISHED_GOODS', zoneCode: 'B', rackCode: 'K1', isFrozenForStocktake: false });
  const locRm = await createLocation({ warehouseType: 'RAW_MATERIAL', zoneCode: 'A', rackCode: 'K-RM', isFrozenForStocktake: false });
  const rackActiveId = new mongoose.Types.ObjectId();
  const rackInactiveId = new mongoose.Types.ObjectId();
  await WarehouseLayout.create({
    warehouseType: 'FINISHED_GOODS',
    active: {
      racks: [
        { id: rackActiveId, code: 'K1', zoneCode: 'B', status: 'ACTIVE' },
        { id: rackInactiveId, code: 'K2', zoneCode: 'B', status: 'INACTIVE' },
      ],
      bins: [{ id: locFg._id, rackId: rackActiveId }],
    },
  });
  const material = await createRawMaterial({ materialType: 'FABRIC' });
  const { sku } = await createProductAndSku();

  const tomorrow = vnDateOffset(1);
  const yesterday = vnDateOffset(-1);
  const baseInput = {
    name: 'Kiểm kê định kỳ kho',
    warehouseType: 'FINISHED_GOODS',
    scopeType: 'WAREHOUSE',
    recurrence: 'ONCE',
    startDate: tomorrow,
    startTime: '09:00',
    endTime: '11:00',
    inspectorId: tech._id,
    approverId: manager._id,
    instructions: 'Kiểm kỹ từng ô',
  };

  // Forbidden role
  await assert.rejects(() => createStocktake(baseInput, staff), (e) => e.status === 403 && e.code === 'FORBIDDEN');

  // Validation errors
  await assert.rejects(() => createStocktake({ ...baseInput, name: 'A' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, warehouseType: 'ALL', scopeType: 'ZONE', zoneCode: 'B' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'BAD' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'ZONE', zoneCode: '' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'RACK', rackId: 'bad' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'ITEM', itemId: 'bad' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, recurrence: 'WEEKLY', weekday: 9 }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, recurrence: 'MONTHLY', monthDay: 35 }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, recurrence: 'QUARTERLY', quarterMonth: 4 }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, startDate: yesterday }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, endDate: yesterday }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, endTime: '09:05' }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, endTime: undefined, durationHours: 100 }, manager), (e) => e.status === 400);
  await assert.rejects(() => createStocktake({ ...baseInput, approverId: tech._id }, manager), (e) => e.status === 400);

  // Assignee role validation errors
  await assert.rejects(() => createStocktake({ ...baseInput, inspectorId: staff._id }, manager), /kỹ thuật xưởng/);
  await assert.rejects(() => createStocktake({ ...baseInput, approverId: staff._id }, manager), /quản lý kho/);

  // Scope resolution errors
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'RACK', rackId: rackInactiveId, zoneCode: 'B' }, manager), /Kệ không hoạt động/);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'RACK', rackId: rackActiveId, zoneCode: 'Z' }, manager), /Kệ không thuộc khu/);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'ZONE', zoneCode: 'NOZONE' }, manager), /không có vị trí/);
  await assert.rejects(() => createStocktake({ ...baseInput, scopeType: 'ITEM', itemId: new mongoose.Types.ObjectId() }, manager), /Mặt hàng không hoạt động/);

  // Happy path ONCE: RACK, ITEM (RAW_MATERIAL & SKU), WAREHOUSE (ALL)
  const resRack = await createStocktake({ ...baseInput, scopeType: 'RACK', rackId: rackActiveId, zoneCode: 'B' }, manager);
  assert.equal(resRack.session.status, 'WAITING');
  assert.equal(resRack.session.scopeLocationIds.length, 1);
  assert.equal((await WarehouseLocation.findById(locFg._id).lean()).isFrozenForStocktake, true);

  const resItemRm = await createStocktake({
    ...baseInput, warehouseType: 'RAW_MATERIAL', scopeType: 'ITEM', itemId: material._id, endTime: undefined, durationHours: 2,
  }, manager);
  assert.equal(resItemRm.session.itemType, 'RAW_MATERIAL');
  assert.equal((await WarehouseLocation.findById(locRm._id).lean()).isFrozenForStocktake, true);

  const resItemSku = await createStocktake({ ...baseInput, scopeType: 'ITEM', itemId: sku._id }, manager);
  assert.equal(resItemSku.session.itemType, 'SKU');

  const resAll = await createStocktake({ ...baseInput, warehouseType: 'ALL', scopeType: 'WAREHOUSE' }, manager);
  assert.equal(resAll.session.itemType, 'MIXED');

  // Recurring WEEKLY schedule (weekday matching tomorrow) -> creates schedule and auto-generates session
  const tomorrowDow = new Date(`${tomorrow}T00:00:00Z`).getUTCDay();
  const resWeekly = await createStocktake({
    ...baseInput, name: 'Lịch kiểm tuần', recurrence: 'WEEKLY', weekday: tomorrowDow,
  }, manager);
  assert.equal(resWeekly.schedule.status, 'ACTIVE');
  const genSessions = await StocktakeSession.find({ scheduleId: resWeekly.schedule._id }).lean();
  assert.equal(genSessions.length, 1);
});

test('TC-PS-21: stocktakeSession.service.js - sửa/tạm dừng lịch định kỳ, sửa/hủy phiên kiểm kê và generateScheduledSessions / runner', async () => {
  const manager = await createUser('WAREHOUSE_MANAGER');
  const staff = await createUser('WAREHOUSE_STAFF');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const locFg1 = await createLocation({ warehouseType: 'FINISHED_GOODS', zoneCode: 'B', rackCode: 'K1', isFrozenForStocktake: false });
  const locFg2 = await createLocation({ warehouseType: 'FINISHED_GOODS', zoneCode: 'C', rackCode: 'K2', isFrozenForStocktake: false });

  const tomorrow = vnDateOffset(1);
  const inTwoDays = vnDateOffset(2);
  const tomorrowDow = new Date(`${tomorrow}T00:00:00Z`).getUTCDay();
  const inTwoDow = new Date(`${inTwoDays}T00:00:00Z`).getUTCDay();

  const { schedule } = await createStocktake({
    name: 'Lịch tuần TP', warehouseType: 'FINISHED_GOODS', scopeType: 'ZONE', zoneCode: 'B',
    recurrence: 'WEEKLY', weekday: tomorrowDow, startDate: tomorrow, startTime: '08:00', endTime: '10:00',
    inspectorId: tech._id, approverId: manager._id,
  }, manager);

  // setStocktakeSchedule errors: 403, 404, 409 version, 400 ONCE
  await assert.rejects(() => setStocktakeSchedule(schedule._id, { version: 0 }, staff), (e) => e.status === 403);
  await assert.rejects(() => setStocktakeSchedule(new mongoose.Types.ObjectId(), { version: 0 }, manager), (e) => e.code === 'SCHEDULE_NOT_FOUND' && e.status === 404);
  await assert.rejects(() => setStocktakeSchedule(schedule._id, { version: 99 }, manager), (e) => e.code === 'VERSION_CONFLICT' && e.status === 409);
  await assert.rejects(() => setStocktakeSchedule(schedule._id, { version: 0, recurrence: 'ONCE' }, manager), (e) => e.status === 400);

  // setStocktakeSchedule happy path: change zone B -> C, weekday -> inTwoDays, remove endTime (fallback durationHours)
  const updatedSch = await setStocktakeSchedule(schedule._id, {
    version: 0, name: 'Lịch tuần khu C', zoneCode: 'C', weekday: inTwoDow, endTime: '',
  }, manager);
  assert.equal(updatedSch.version, 1);
  assert.equal(updatedSch.zoneCode, 'C');
  // Old waiting session soft-deleted & locFg1 unfrozen, new session created for zone C & locFg2 frozen
  assert.equal((await WarehouseLocation.findById(locFg1._id).lean()).isFrozenForStocktake, false);
  assert.equal((await WarehouseLocation.findById(locFg2._id).lean()).isFrozenForStocktake, true);

  // pauseStocktakeSchedule: 403, invalid status, version conflict, PAUSE -> ACTIVE -> CANCELLED
  await assert.rejects(() => pauseStocktakeSchedule(schedule._id, { status: 'PAUSED', version: 1 }, staff), (e) => e.status === 403);
  await assert.rejects(() => pauseStocktakeSchedule(schedule._id, { status: 'BAD', version: 1 }, manager), (e) => e.status === 400);
  await assert.rejects(() => pauseStocktakeSchedule(schedule._id, { status: 'PAUSED', version: 0 }, manager), (e) => e.code === 'VERSION_CONFLICT');
  const paused = await pauseStocktakeSchedule(schedule._id, { status: 'PAUSED', version: 1 }, manager);
  assert.equal(paused.status, 'PAUSED');
  const resumed = await pauseStocktakeSchedule(schedule._id, { status: 'ACTIVE', version: 2 }, manager);
  assert.equal(resumed.status, 'ACTIVE');
  const cancelledSch = await pauseStocktakeSchedule(schedule._id, { status: 'CANCELLED', version: 3 }, manager);
  assert.equal(cancelledSch.status, 'CANCELLED');
  await assert.rejects(() => setStocktakeSchedule(schedule._id, { version: 4, name: 'Nope' }, manager), (e) => e.code === 'SCHEDULE_CANCELLED');

  // updateStocktakeSession & cancelStocktakeSession
  const sess = await StocktakeSession.findOne({ scheduleId: schedule._id, isDeleted: { $ne: true } }).lean();
  await assert.rejects(() => updateStocktakeSession(sess._id, {}, staff), (e) => e.status === 403);
  await assert.rejects(() => updateStocktakeSession('bad', {}, manager), (e) => e.status === 400);
  await assert.rejects(() => updateStocktakeSession(new mongoose.Types.ObjectId(), {}, manager), (e) => e.code === 'SESSION_NOT_FOUND');
  await assert.rejects(() => updateStocktakeSession(sess._id, { updatedAt: new Date(0) }, manager), (e) => e.code === 'VERSION_CONFLICT');

  const editedSess = await updateStocktakeSession(sess._id, {
    updatedAt: sess.updatedAt,
    name: 'Phiên sửa khu B', warehouseType: 'FINISHED_GOODS', scopeType: 'ZONE', zoneCode: 'B',
    startDate: inTwoDays, startTime: '13:00', endTime: '15:00', inspectorId: tech._id, approverId: manager._id,
  }, manager);
  assert.equal(editedSess.name, 'Phiên sửa khu B');
  assert.equal((await WarehouseLocation.findById(locFg2._id).lean()).isFrozenForStocktake, false);
  assert.equal((await WarehouseLocation.findById(locFg1._id).lean()).isFrozenForStocktake, true);

  // cancelStocktakeSession errors & happy path
  await assert.rejects(() => cancelStocktakeSession(editedSess._id, {}, staff), (e) => e.status === 403);
  await assert.rejects(() => cancelStocktakeSession(new mongoose.Types.ObjectId(), {}, manager), (e) => e.code === 'SESSION_NOT_FOUND');

  const pastSess = await StocktakeSession.create({
    sessionCode: `KK-PAST-${uid()}`, warehouseType: 'FINISHED_GOODS', scopeType: 'WAREHOUSE',
    createdByManagerId: manager._id, status: 'WAITING',
    scheduledAt: new Date(Date.now() - 600_000), dueAt: new Date(Date.now() + 3600_000),
  });
  await assert.rejects(() => cancelStocktakeSession(pastSess._id, {}, manager), (e) => e.code === 'SESSION_TIME_REACHED');
  await StocktakeSession.updateOne({ _id: pastSess._id }, { $set: { status: 'FROZEN_COUNTING' } });
  await assert.rejects(() => cancelStocktakeSession(pastSess._id, {}, manager), (e) => e.code === 'SESSION_STARTED');
  await StocktakeSession.deleteOne({ _id: pastSess._id });

  const cancelledSess = await cancelStocktakeSession(editedSess._id, { reason: 'Đổi kế hoạch' }, manager);
  assert.equal(cancelledSess.status, 'CANCELLED');
  assert.equal((await WarehouseLocation.findById(locFg1._id).lean()).isFrozenForStocktake, false);

  // generateScheduledSessions error isolation (schedule with invalid zone doesn't throw) + startStocktakeScheduleRunner
  await StocktakeSchedule.create({
    name: 'Lịch lỗi zone', warehouseType: 'FINISHED_GOODS', scopeType: 'ZONE', zoneCode: 'MISSING',
    recurrence: 'WEEKLY', weekday: tomorrowDow, startDate: new Date(`${tomorrow}T00:00:00Z`),
    startTime: '10:00', durationHours: 2, inspectorId: tech._id, approverId: manager._id,
    createdByUserId: manager._id, status: 'ACTIVE',
  });
  const genRes = await generateScheduledSessions();
  assert.equal(genRes.created, 0);

  const timers = startStocktakeScheduleRunner();
  assert.ok(timers.expiryTimer && timers.scheduleTimer);
  clearInterval(timers.expiryTimer);
  clearInterval(timers.scheduleTimer);
  await flushAsync();
});



test('TC-PS-24: stocktakeAdjustment.service.js - planLine, planSession và adjustStocktakeInventory (writeOffUnit, adjustLot, adjustFabricRoll)', async () => {
  assert.equal(REASON_LABEL.DAMAGED, 'Hỏng khi kiểm kê');
  assert.equal(REASON_LABEL.LOST, 'Thất lạc khi kiểm kê');

  // Pure planLine coverage across all branches
  const fakeUnit = { barcode: 'U1' };
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 1, damagedQty: 1, scannedAt: new Date() }, fakeUnit).kind, 'WRITE_OFF');
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 1, damagedQty: 1, scannedAt: new Date() }, fakeUnit).reasonFixed, true);
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 0, scannedAt: new Date() }, fakeUnit).defaultReason, 'LOST');
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 0, actualScannedQty: 1, scannedAt: new Date() }, fakeUnit).kind, 'MANUAL');
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 1, scannedAt: new Date() }, fakeUnit).kind, 'NONE');
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 0 }, null).kind, 'MANUAL');
  assert.equal(planLine({ itemType: 'SKU_BATCH', systemSnapshotQty: 1, actualScannedQty: 1, scannedAt: new Date() }, null).kind, 'NONE');
  assert.equal(planLine({ itemType: 'RAW_MATERIAL', systemSnapshotQty: 10, actualScannedQty: 10, scannedAt: new Date() }, null).kind, 'NONE');
  assert.deepEqual(planLine({ itemType: 'RAW_MATERIAL', systemSnapshotQty: 10, actualScannedQty: 10, damagedQty: 2, scannedAt: new Date() }, null),
    { kind: 'QTY_ADJUST', quantity: -2, defaultReason: 'DAMAGED', reasonFixed: true });
  assert.deepEqual(planLine({ itemType: 'FABRIC_ROLL', systemSnapshotQty: 10, actualScannedQty: 12, scannedAt: new Date() }, null),
    { kind: 'QTY_ADJUST', quantity: 2, defaultReason: undefined, reasonFixed: false });
  assert.deepEqual(planLine({ itemType: 'FABRIC_ROLL', systemSnapshotQty: 10, actualScannedQty: 0 }, null),
    { kind: 'QTY_ADJUST', quantity: -10, defaultReason: 'LOST', reasonFixed: false });

  const manager = await createUser('WAREHOUSE_MANAGER');
  const tech = await createUser('GARMENT_TECHNICIAN');
  const locFg = await createLocation({ warehouseType: 'FINISHED_GOODS', currentOccupancy: 10, isFrozenForStocktake: true });
  const locRm = await createLocation({ warehouseType: 'RAW_MATERIAL', currentOccupancy: 100, isFrozenForStocktake: true });

  const { sku } = await createProductAndSku({ onHandQty: 5, unitCogs: 150000 });
  const batch = await createBatch(sku, locFg, { currentOnHandQty: 5 });
  const uDamaged = await createUnit(sku, locFg, batch, { barcode: `ADJ-UDMG-${uid()}` });
  const uLost = await createUnit(sku, locFg, batch, { barcode: `ADJ-ULST-${uid()}` });
  const uMoved = await createUnit(sku, locFg, batch, { barcode: `ADJ-UMOV-${uid()}`, inventoryStatus: 'UNAVAILABLE' });

  const aux = await createRawMaterial({ materialType: 'AUXILIARY', unitCost: 1000, onHandQty: 50 });
  const fabric = await createRawMaterial({ materialType: 'FABRIC', unitCost: 70000, onHandQty: 80 });
  const lotOk = await MaterialStockLot.create({
    lotBarcode: `LOT-ADJ-${uid()}`, rawMaterialId: aux._id, inboundTicketId: new mongoose.Types.ObjectId(),
    clientLineId: `cl-${uid()}`, initialQty: 30, currentQty: 30, quality: 'ACCEPTED', status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(), allocations: [{ locationId: locRm._id, quantity: 30, putawayQty: 30 }],
  });
  const rollDefective = await FabricRoll.create({
    rollBarcode: `ROLL-DMG-${uid()}`, rawMaterialId: fabric._id, initialLengthMeters: 10, currentLengthMeters: 10,
    unitCostPerMeter: 70000, locationId: locRm._id, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  const rollDepleted = await FabricRoll.create({
    rollBarcode: `ROLL-DEP-${uid()}`, rawMaterialId: fabric._id, initialLengthMeters: 5, currentLengthMeters: 5,
    unitCostPerMeter: 70000, locationId: locRm._id, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });
  const rollSurplus = await FabricRoll.create({
    rollBarcode: `ROLL-SUR-${uid()}`, rawMaterialId: fabric._id, initialLengthMeters: 20, currentLengthMeters: 20,
    unitCostPerMeter: 70000, locationId: locRm._id, fifoInboundTimestamp: new Date(), status: 'IN_STOCK',
  });

  const stocktake = await StocktakeSession.create({
    sessionCode: `KK-ADJ-${uid()}`, warehouseType: 'ALL', scopeType: 'WAREHOUSE',
    scopeLocationIds: [locFg._id, locRm._id], createdByManagerId: manager._id, inspectorId: tech._id,
    status: 'APPROVED_PENDING_ADJUSTMENT', approvalRevision: 1,
  });

  const recs = await StocktakeRecord.create([
    { sessionId: stocktake._id, locationId: locFg._id, itemType: 'SKU_BATCH', skuId: sku._id, barcode: uDamaged.barcode, systemSnapshotQty: 1, actualScannedQty: 1, damagedQty: 1, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locFg._id, itemType: 'SKU_BATCH', skuId: sku._id, barcode: uLost.barcode, systemSnapshotQty: 1, actualScannedQty: 0, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locFg._id, itemType: 'SKU_BATCH', skuId: sku._id, barcode: uMoved.barcode, systemSnapshotQty: 1, actualScannedQty: 0, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'RAW_MATERIAL', rawMaterialId: aux._id, barcode: lotOk.lotBarcode, systemSnapshotQty: 30, actualScannedQty: 26, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'RAW_MATERIAL', rawMaterialId: aux._id, barcode: 'LOT-MISSING', systemSnapshotQty: 10, actualScannedQty: 5, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'FABRIC_ROLL', fabricRollId: rollDefective._id, barcode: rollDefective.rollBarcode, systemSnapshotQty: 10, actualScannedQty: 10, damagedQty: 10, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'FABRIC_ROLL', fabricRollId: rollDepleted._id, barcode: rollDepleted.rollBarcode, systemSnapshotQty: 5, actualScannedQty: 0, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'FABRIC_ROLL', fabricRollId: rollSurplus._id, barcode: rollSurplus.rollBarcode, systemSnapshotQty: 20, actualScannedQty: 23, scannedAt: new Date() },
    { sessionId: stocktake._id, locationId: locRm._id, itemType: 'FABRIC_ROLL', barcode: 'ROLL-MISSING', systemSnapshotQty: 10, actualScannedQty: 5, scannedAt: new Date() },
  ]);

  const planned = await planSession(recs);
  assert.equal(planned.length, 9);

  // Validation & guard errors
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, { expectedVersion: 1, lines: 'not-arr' })), (e) => e.statusCode === 400);
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, { expectedVersion: 1, lines: [{ recordId: String(recs[0]._id), reason: 'WRONG' }] })), (e) => e.statusCode === 400);
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, { expectedVersion: 1, lines: [{ recordId: String(recs[0]._id), note: 'a'.repeat(301) }] })), (e) => e.statusCode === 400);
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(new mongoose.Types.ObjectId()) }, { expectedVersion: 1 })), (e) => e.statusCode === 404);
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, { expectedVersion: 0 })), (e) => e.statusCode === 409);

  // Execute full adjustment
  const adjRes = await adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, {
    expectedVersion: 1,
    lines: [
      { recordId: String(recs[1]._id), reason: 'LOST', note: 'Thất lạc tại kệ B' },
      { recordId: String(recs[5]._id), reason: 'DAMAGED', note: 'Vải ố ẩm' },
    ],
  }));
  assert.equal(adjRes.stocktake.status, 'APPROVED_COMPLETED');
  assert.equal(adjRes.stocktake.approvalRevision, 2);
  assert.equal(adjRes.writtenOffUnits, 2); // uDamaged + uLost
  assert.equal(adjRes.quantityAdjustedLines, 4); // lotOk + 3 rolls
  assert.equal(adjRes.manualLines, 3); // uMoved + LOT-MISSING + ROLL-MISSING

  // Verify DB mutations & location unfreeze
  assert.equal((await ProductUnit.findById(uDamaged._id).lean()).inventoryStatus, 'STOCKTAKE_WRITE_OFF');
  assert.equal((await ProductUnit.findById(uLost._id).lean()).stocktakeWriteOff.reason, 'LOST');
  assert.equal((await Sku.findById(sku._id).lean()).onHandQty, 3);
  assert.equal((await FinishedGoodsBatch.findById(batch._id).lean()).currentOnHandQty, 3);
  assert.equal((await MaterialStockLot.findById(lotOk._id).lean()).currentQty, 26);
  assert.equal((await RawMaterial.findById(aux._id).lean()).onHandQty, 46);
  const rDef = await FabricRoll.findById(rollDefective._id).lean();
  assert.equal(rDef.status, 'DEFECTIVE');
  assert.equal(rDef.currentLengthMeters, 0);
  assert.equal(rDef.defectReason, 'Vải ố ẩm');
  assert.equal((await FabricRoll.findById(rollDepleted._id).lean()).status, 'DEPLETED');
  assert.equal((await FabricRoll.findById(rollSurplus._id).lean()).currentLengthMeters, 23);
  assert.equal((await RawMaterial.findById(fabric._id).lean()).onHandQty, 68); // 80 - 10 - 5 + 3
  assert.equal((await WarehouseLocation.findById(locFg._id).lean()).isFrozenForStocktake, false);
  assert.equal((await WarehouseLocation.findById(locRm._id).lean()).isFrozenForStocktake, false);
  assert.equal(await SystemLog.countDocuments({ action: 'APPLY_STOCKTAKE_ADJUSTMENT' }), 1);

  // Re-adjusting completed session -> 409
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stocktake._id) }, { expectedVersion: 2 })), (e) => e.statusCode === 409);

  // Low-stock 409 rollback paths (SKU onHand=0, RawMaterial onHand=0 for lot & roll) + empty scopeLocationIds unfreeze
  const locItem = await createLocation({ warehouseType: 'FINISHED_GOODS', isFrozenForStocktake: true });
  const { sku: zeroSku } = await createProductAndSku({ onHandQty: 0 });
  const uZero = await createUnit(zeroSku, locItem, null, { barcode: `ADJ-ZERO-${uid()}` });
  const stZero = await StocktakeSession.create({
    sessionCode: `KK-ZERO-${uid()}`, warehouseType: 'FINISHED_GOODS', scopeType: 'ITEM',
    scopeLocationIds: [], createdByManagerId: manager._id, status: 'APPROVED_PENDING_ADJUSTMENT', approvalRevision: 0,
  });
  await StocktakeRecord.create({
    sessionId: stZero._id, locationId: locItem._id, itemType: 'SKU_BATCH', skuId: zeroSku._id,
    barcode: uZero.barcode, systemSnapshotQty: 1, actualScannedQty: 0, scannedAt: new Date(),
  });
  await assert.rejects(() => adjustStocktakeInventory(makeReq(manager, { id: String(stZero._id) }, { expectedVersion: 0 })), (e) => e.statusCode === 409);

  // Now test empty scopeLocationIds unfreeze on clean session
  await StocktakeRecord.deleteMany({ sessionId: stZero._id });
  const emptyAdj = await adjustStocktakeInventory(makeReq(manager, { id: String(stZero._id) }, { expectedVersion: 0 }));
  assert.equal(emptyAdj.stocktake.status, 'APPROVED_COMPLETED');
  assert.equal((await WarehouseLocation.findById(locItem._id).lean()).isFrozenForStocktake, false);
  await flushAsync();
});
