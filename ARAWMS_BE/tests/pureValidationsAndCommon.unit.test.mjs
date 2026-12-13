/*
 * File: pureValidationsAndCommon.unit.test.mjs
 * Description: Comprehensive zero-DB / light-mock unit tests (`node:test` + `node:assert/strict`)
 *              for pure validation modules, Excel product import, material cost breakdown service,
 *              and shared utilities, services, and middlewares across ARAWMS_BE/src/.
 *              Tagged by test type: [N] Normal, [A] Abnormal, [B] Boundary.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import jwt from 'jsonwebtoken';
import { v2 as cloudinary } from 'cloudinary';

import { ENV } from '../src/config/env.js';

// --- Models (mocked in-memory via patch/restore; zero DB connections) ---
import FabricRoll from '../src/models/FabricRoll.model.js';
import MaterialStockLot from '../src/models/MaterialStockLot.model.js';
import RawMaterial from '../src/models/RawMaterial.model.js';
import Supplier from '../src/models/Supplier.model.js';
import MaterialInboundPlan from '../src/models/MaterialInboundPlan.model.js';
import SupplierContract from '../src/models/SupplierContract.model.js';
import MaterialTicket from '../src/models/MaterialTicket.model.js';
import Product from '../src/models/Product.model.js';
import Sku from '../src/models/Sku.model.js';
import ProductUnit from '../src/models/ProductUnit.js';
import CounterSequence from '../src/models/CounterSequence.model.js';
import WarehouseBarcodeHistory from '../src/models/WarehouseBarcodeHistory.model.js';
import WarehouseLocation from '../src/models/WarehouseLocation.model.js';
import WarehouseStockBarcode from '../src/models/WarehouseStockBarcode.model.js';
import SystemLog from '../src/models/SystemLog.model.js';
import User from '../src/models/User.model.js';

// --- 1. Supplier Contracts ---
import {
  validateCreateSupplier,
  validateUpdateSupplier,
  validateDraftContract,
  validateContractIdParam,
  validateContractStatusUpdate,
  validateTerminateContract,
} from '../src/modules/supplier-contracts/contract-workspace/contractWorkspace.validation.js';
import {
  validateScheduleInboundPlan,
  validatePlanIdParam,
  validatePlanStatusUpdate,
  validateAmendInboundPlan,
} from '../src/modules/supplier-contracts/inbound-planning/inboundPlanning.validation.js';
import {
  validateDeviationIdParam,
  validateResolveDeviation,
} from '../src/modules/supplier-contracts/deviation-resolution/deviationResolution.validation.js';

// --- 2. Material Cost Breakdown & Product Excel Import ---
import {
  resolveContractUnitPricesForReceipt,
  getMaterialCostBreakdowns,
  syncRawMaterialUnitCost,
} from '../src/common/services/materialCostBreakdown.service.js';
import {
  parseProductWorkbook,
  findImportConflicts,
  saveImportedProducts,
} from '../src/modules/warehouse-management/products/productExcelImport.js';
import {
  configureProductCloudinary,
  productMediaOptions,
  copyProductMediaUrl,
  removeProductMedia,
} from '../src/common/services/productMediaStorage.js';

// --- 3. Financial Intelligence ---
import {
  validateCreatePaymentVoucher,
  validateUpdatePaymentVoucher,
  validateExecutePayment,
  validateCancelVoucher,
} from '../src/modules/financial-intelligence/accounts-payable/accountsPayable.validation.js';
import {
  validateRealtimeQuery,
  validateCreateCashFlowReport,
  validateReportIdParam,
  validateReviewCashFlowReport,
} from '../src/modules/financial-intelligence/cash-flow-report/cashFlowReport.validation.js';
import {
  validateSupplierIdParam,
  validateUpdateCarrierConfigRequest,
  validateSettleCarrierCodPaymentRequest,
  validateSettleCarrierShippingFeeRequest,
} from '../src/modules/financial-intelligence/debt-management/debtManagement.validation.js';
import { validateDashboardQuery } from '../src/modules/financial-intelligence/accountant-dashboard/accountantDashboard.validation.js';
import {
  validateSyncCodRequest,
  validateResolveDisputeRequest,
} from '../src/modules/financial-intelligence/cod-reconciliation/codReconciliation.validation.js';

// --- 4. Warehouse Management & Raw Material Stock Lookup ---
import {
  PRODUCT_SIZES,
  SYNC_OPERATION_TYPES,
  readProductCode,
  parseProductDetails,
  assertValidProductCode,
  parseProductCatalogInput,
  parseProductVariantInputs,
  parseImportProductPayload,
  assertImportMediaUrl,
  parseSyncOperation,
  assertUpdatableProductFields,
  assertProductId,
  assertColorStatusPayload,
  assertSkuUpdatePayload,
  isValidSkuPrice,
  assertSkuPricePayload,
  assertSkuPriceRequest,
  assertRequestId,
  assertExcelBuffer,
} from '../src/modules/warehouse-management/products/productConfiguration.validation.js';
import {
  receivingQuantityError,
  receiptAllocationError,
  assertObjectId,
  parseSkuIdList,
  parseConfirmationKey,
  parseScanBarcode,
  parseAllocationRequest,
  readBulkDocument,
  assertReceivingLines,
  assertConfirmation,
  assertMatchesTechnicalTicket,
  assertBulkDocumentShape,
} from '../src/modules/warehouse-management/products/bulkStock.validation.js';
import {
  parseLocationInput,
  parseStockMovement,
  parseMediaUpload,
} from '../src/modules/warehouse-management/products/product.validation.js';
import {
  parseRotateReason,
  assertReceiptId,
  parseShortageDecision,
} from '../src/modules/warehouse-management/location-layout/location.validation.js';
import {
  parseListQuery,
  parseHistoryQuery,
  STOCK_STATUSES,
  TRANSACTION_LABELS,
} from '../src/modules/raw-material-warehousing/stock-lookup/stockLookup.validation.js';
import { validateSkuLookup } from '../src/modules/conversational-commerce/inventory-widget/inventoryWidget.validation.js';

// --- 5. Garment Technical ---
import {
  validateCreateOutboundRequest,
  validateRecordCutting,
} from '../src/modules/garment-technical/remnant-recovery/remnantRecovery.validation.js';
import {
  validateVerifyShelf,
  validateScanItem,
} from '../src/modules/garment-technical/stocktake-execution/stocktakeExecution.validation.js';
import { validateFinishedGoodsPayload } from '../src/modules/garment-technical/finished-inspection/finishedInspection.validation.js';
import { validateVerificationPayload } from '../src/modules/garment-technical/inbound-verification/inboundVerification.validation.js';

// --- 6. System Administration, User Management, Auditing & Analytics ---
import {
  validEmail,
  validIdentifier,
  normalizeFullName,
  validFullName,
  normalizePhone,
} from '../src/modules/system-administration/account-governance/accountInput.js';
import {
  validateProfile,
  validatePassword,
} from '../src/modules/system-administration/account-governance/accountGovernance.validation.js';
import { validateGooglePassword } from '../src/modules/system-administration/account-governance/googleLink.validation.js';
import {
  validatePhoneRequest,
  validatePhoneConfirmation,
} from '../src/modules/system-administration/account-governance/phoneChange.validation.js';
import { validateLogin } from '../src/modules/system-administration/authentication/auth.validation.js';
import {
  isObjectBody,
  validCurrentPassword,
  validateGoogleCredential,
} from '../src/modules/system-administration/authentication/googleAuth.validation.js';
import {
  validateForgotPassword,
  validateResetPassword,
} from '../src/modules/system-administration/authentication/passwordRecovery.validation.js';
import {
  validateSettings,
  validateInventoryThreshold,
} from '../src/modules/system-administration/system-settings/systemSettings.validation.js';
import {
  encryptSecret,
  decryptSecret,
} from '../src/modules/system-administration/system-settings/integrationSecrets.js';
import {
  employeeRoles,
  validateEmployee,
  validateEmployeeAction,
} from '../src/modules/user-management/employee-management/employeeManagement.validation.js';
import { validatePermissions } from '../src/modules/user-management/employee-permissions/employeePermissions.validation.js';
import {
  activityFilter,
  redactActivity,
} from '../src/modules/user-management/system-activity/systemActivity.validation.js';
import {
  validateApproval,
  varianceSummary,
  assertApprovalAllowed,
} from '../src/modules/inventory-auditing/stock-adjustment/stockAdjustment.validation.js';
import { dashboardRange } from '../src/modules/managerial-financial-analytics/executive-dashboard/executiveDashboard.validation.js';
import { summarizeFinance } from '../src/modules/managerial-financial-analytics/financial-reports/financialReports.validation.js';

// --- 7. Common Utils, Constants, Services & Middlewares ---
import {
  humanizeErrorMessage,
  successResponse,
  errorResponse,
} from '../src/common/utils/apiResponse.js';
import {
  normalizeBankAccountNo,
  getBankAccountNoError,
} from '../src/common/utils/bankAccountValidation.js';
import {
  normalizeVnPhone,
  getVnPhoneError,
} from '../src/common/utils/phoneValidation.js';
import {
  validateFabricWidthCm,
  validateFabricGsm,
} from '../src/common/utils/fabricSpecValidation.js';
import {
  normalizeProductCode,
  isValidProductCode,
  normalizeColorKey,
  toColorCode,
  buildSkuCode,
  colorNameFromCode,
  splitColoredProductCode,
} from '../src/common/utils/productCode.js';
import {
  objectFields,
  textField,
  numberField,
  objectId,
  versionField,
  pagination,
  escapedSearch,
} from '../src/common/utils/ownerValidation.js';
import { readQuery, safeUrl } from '../src/common/utils/ownerReadQuery.js';
import { ownerTransaction, ownerAudit } from '../src/common/utils/ownerOperation.js';
import { httpError, asyncHandler } from '../src/common/utils/httpError.js';
import { sendSuccess, sendError } from '../src/common/utils/responseHandler.js';
import {
  normalizeMaterialUnit,
  isValidMaterialUnit,
  isValidMaterialUnitForType,
  isFractionalMaterialUnit,
  materialUnitLabel,
} from '../src/common/constants/materialUnits.js';
import { getOrderStatusLabel } from '../src/common/constants/enums.js';
import {
  requestError,
  reply,
  sendKnownError,
  handle,
} from '../src/modules/warehouse-management/shared/warehouseHttp.js';
import { withDefectQty, defectQtyBySku } from '../src/common/services/defectStock.js';
import {
  nextRawMaterialBarcode,
  claimRawMaterialBarcode,
} from '../src/common/services/rawMaterialBarcode.js';
import {
  hasWholeWarehouseAccess,
  canAccessLocation,
  locationScopeFilter,
} from '../src/common/services/warehouseAccess.js';
import {
  canViewOrder,
  canPackOrder,
  hasCarrierWaybill,
  canIssueQr,
  canConfirmOrder,
} from '../src/common/services/orderAccessService.js';
import {
  DEFAULT_GHN_REQUIRED_NOTE,
  requiredNoteLabel,
  shippingSender,
  carrierCodAmount,
} from '../src/common/services/shippingLabelData.js';
import {
  notFoundHandler,
  errorHandler,
} from '../src/common/middlewares/errorHandler.js';
import { authenticate } from '../src/common/middlewares/authenticate.js';
import { authorizeRole } from '../src/common/middlewares/authorizeRole.js';
import {
  permissionCode,
  CARRIER_VIEW,
  CARRIER_CREATE,
  basePermissionCodes,
  effectivePermissions,
  authorizePermission,
} from '../src/common/middlewares/authorizePermission.js';
import { ownerRouter } from '../src/common/middlewares/ownerRouter.js';

// ============================================================================
// TEST HELPERS
// ============================================================================

const oid = () => String(new mongoose.Types.ObjectId());

/** Returns YYYY-MM-DD shifted from local todayKey (matches contractWorkspace.validation.js). */
function dateFromToday(offsetDays = 0) {
  const [y, m, d] = new Date().toLocaleDateString('en-CA').split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

/** Synchronous Express middleware test harness capturing status, json, headers, and next(err). */
function runMiddleware(middleware, reqOverrides = {}) {
  const headers = {};
  const reqHeaders = Object.fromEntries(
    Object.entries(reqOverrides.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  const req = {
    body: {},
    query: {},
    params: {},
    path: '',
    originalUrl: '/api/test',
    ip: '127.0.0.1',
    get(name) {
      return reqHeaders[String(name || '').toLowerCase()];
    },
    ...reqOverrides,
  };
  let nextCalled = false;
  let nextError = null;
  let statusCode = null;
  let jsonBody = null;
  let sentBody = null;

  const res = {
    headersSent: Boolean(reqOverrides._headersSent),
    statusCode: reqOverrides._resStatusCode || 200,
    set(k, v) {
      headers[k] = v;
      return this;
    },
    status(code) {
      statusCode = code;
      this.statusCode = code;
      return this;
    },
    json(payload) {
      jsonBody = payload;
      return this;
    },
    send(payload) {
      sentBody = payload;
      return this;
    },
  };

  middleware(req, res, (err) => {
    if (err) nextError = err;
    else nextCalled = true;
  });

  return { req, res, headers, nextCalled, nextError, statusCode, jsonBody, sentBody };
}

/** Async Express middleware harness. */
async function runAsyncMiddleware(middleware, reqOverrides = {}) {
  const headers = {};
  const reqHeaders = Object.fromEntries(
    Object.entries(reqOverrides.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  const req = {
    body: {},
    query: {},
    params: {},
    originalUrl: '/api/test',
    get(name) {
      return reqHeaders[String(name || '').toLowerCase()];
    },
    ...reqOverrides,
  };
  let nextCalled = false;
  let nextError = null;
  let statusCode = null;
  let jsonBody = null;

  const res = {
    statusCode: 200,
    set(k, v) {
      headers[k] = v;
      return this;
    },
    status(code) {
      statusCode = code;
      this.statusCode = code;
      return this;
    },
    json(payload) {
      jsonBody = payload;
      return this;
    },
  };

  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      const out = origJson(payload);
      done();
      return out;
    };
    try {
      const maybePromise = middleware(req, res, (err) => {
        if (err) nextError = err;
        else nextCalled = true;
        done();
      });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch((err) => {
          nextError = err;
          done();
        });
      }
    } catch (err) {
      nextError = err;
      done();
    }
  });

  return { req, res, headers, nextCalled, nextError, statusCode, jsonBody };
}

/** Chainable mock for Mongoose queries (.select().session().populate().lean()). */
function makeQueryMock(result) {
  const query = {
    select() { return query; },
    session() { return query; },
    populate() { return query; },
    lean: async () => result,
    then(onFulfilled, onRejected) {
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
  };
  return query;
}

/** Temporarily patches object properties and guarantees restoration. */
async function withPatched(patches, fn) {
  const originals = patches.map(([obj, key]) => [obj, key, obj[key]]);
  try {
    for (const [obj, key, replacement] of patches) {
      obj[key] = replacement;
    }
    return await fn();
  } finally {
    for (const [obj, key, original] of originals) {
      obj[key] = original;
    }
  }
}

/** Helper to construct real in-memory ExcelJS workbook buffers for UC-035 tests. */
async function buildProductExcelBuffer({ includeSheet = true, headerOverrides = {}, colorHeader = null, rows = [] } = {}) {
  const workbook = new ExcelJS.Workbook();
  if (includeSheet) {
    const sheet = workbook.addWorksheet('Products');
    const baseHeaders = {
      1: 'STT',
      2: 'Mã sản phẩm',
      3: 'Tên sản phẩm',
      9: 'Danh mục',
      21: 'Giá bán',
      48: 'SIZE (Thuộc tính)',
      ...headerOverrides,
    };
    if (colorHeader) baseHeaders[10] = colorHeader;
    const hRow = sheet.getRow(1);
    for (const [col, val] of Object.entries(baseHeaders)) {
      hRow.getCell(Number(col)).value = val;
    }
    rows.forEach((rowMap, idx) => {
      const r = sheet.getRow(idx + 2);
      if (rowMap === null) return; // empty row
      for (const [col, val] of Object.entries(rowMap)) {
        r.getCell(Number(col)).value = val;
      }
    });
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// ============================================================================
// 1. SUPPLIER CONTRACTS — contractWorkspace.validation.js (TC01 - TC04)
// ============================================================================


test('[N/B] TC02 contractWorkspace: validateDraftContract accepts valid unit-price, roll-price, payment schedule & inbound batch plans', () => {
  const mat1 = oid();
  const mat2 = oid();
  const mat3 = oid();
  const dFrom = dateFromToday(1);
  const dMid = dateFromToday(10);
  const dEnd = dateFromToday(30);
  const dPast = dateFromToday(-5);

  // 1) Unit-price + payment schedule + inboundBatches (locked past batch, 0-qty skipped batch, itemIndex, positional, single-id fallback)
  const r1 = runMiddleware(validateDraftContract, {
    body: {
      contractCode: 'HDK-2026-001',
      contractTitle: 'Hợp đồng cung ứng vải cotton 2026',
      contractType: 'FRAMEWORK_AGREEMENT',
      supplierId: { _id: oid() },
      signingDate: new Date(dFrom),
      effectiveFrom: dFrom,
      effectiveTo: dEnd,
      contractedMaterials: [
        { rawMaterialId: { id: mat1 }, materialNameSnapshot: 'Vải A', unitSnapshot: 'METER', colorSpec: 'Trắng', widthCm: 150, gsm: 200, contractedQty: 100, unitPrice: 50000, vatRatePct: 8 },
        { rawMaterialId: mat2, materialNameSnapshot: 'Khuy áo', unitSnapshot: 'PIECE', widthCm: 0, gsm: 0, contractedQty: 50, unitPrice: 2000, vatRatePct: 10 },
        { rawMaterialId: mat3, materialNameSnapshot: 'Chỉ may', unitSnapshot: 'SPOOL', contractedQty: 40, unitPrice: 10000, vatRatePct: 0 },
      ],
      commercialTerms: {
        vatRatePct: 8,
        depositPercent: 30,
        depositAmount: 1000000,
        paymentMethod: 'BANK_TRANSFER',
        deliveryTerm: 'GIAO_TAI_KHO_BEN_A',
        paymentSchedule: [
          { paymentPercent: 40, dueDate: dMid },
          { paymentPercent: 30, dueDate: dEnd },
        ],
      },
      inboundBatches: [
        {
          batchNumber: 1,
          isLocked: true,
          scheduledDeliveryDate: dFrom,
          expectedItems: [
            { itemIndex: 0, rawMaterialId: mat1, plannedQty: 60 },
            { rawMaterialId: mat2, plannedQty: 50 },
          ],
        },
        {
          batchNumber: 2,
          scheduledDeliveryDate: dMid,
          expectedItems: [{ rawMaterialId: mat1, plannedQty: 0 }], // skipped 0-qty unlocked batch
        },
        {
          batchNumber: 3,
          scheduledDeliveryDate: dMid,
          expectedItems: [
            { itemIndex: 0, rawMaterialId: mat1, plannedQty: 40 },
            { rawMaterialId: mat3, plannedQty: 40 }, // matched via single rawMaterialId fallback
          ],
        },
      ],
      latePenaltyPercentPerDay: 0.5,
      maxPenaltyPercent: 10,
      breachPenaltyClause: 'Phạt 0.5%/ngày chậm giao hàng theo điều 8.',
      isNewVersion: true,
      amendmentReason: 'Điều chỉnh tiến độ giao hàng đợt 2',
    },
  });
  assert.equal(r1.nextCalled, true, r1.nextError?.message);

  // 2) Roll-details pricing + inboundPlan.batches + depositPercent 100% + locked past delivery date
  const r2 = runMiddleware(validateDraftContract, {
    body: {
      contractCode: 'HDK-2026-002',
      contractTitle: 'Hợp đồng nhập vải theo cây cuộn',
      contractType: 'FIXED_UNIT_PRICE',
      supplierId: new mongoose.Types.ObjectId(),
      effectiveFrom: dPast,
      effectiveTo: dEnd,
      contractedMaterials: [
        {
          rawMaterialId: mat1,
          unitSnapshot: 'METER',
          contractedQty: 120,
          rollDetails: [
            { rollCode: 'R-01', lengthMeters: 60, rollQty: 2, rollPrice: 3000000 },
          ],
        },
      ],
      commercialTerms: { depositPercent: 100, depositAmount: 5000000, paymentMethod: 'CASH', deliveryTerm: 'NHAN_TAI_KHO_NCC' },
      inboundPlan: {
        batches: [
          { status: 'RECEIVED', scheduledDeliveryDate: dPast, expectedItems: [{ rawMaterialId: mat1, plannedQty: 120 }] },
        ],
      },
      breachPenaltyClause: 'Bồi thường 100% giá trị hàng lỗi.',
    },
  });
  assert.equal(r2.nextCalled, true, r2.nextError?.message);
});

test('[A] TC03 contractWorkspace: validateDraftContract rejects all invalid dates, line specs, schedules, batches, penalties & version rules', () => {
  const mat1 = oid();
  const dPast = dateFromToday(-10);
  const dFrom = dateFromToday(5);
  const dEnd = dateFromToday(20);
  const dAfterEnd = dateFromToday(25);

  // Batch A: header (empty + invalid), empty materials, commercial terms without schedule, missing breach clause, short amendmentReason
  const rEmptyHeader = runMiddleware(validateDraftContract, {
    body: { contractCode: '', contractTitle: '', supplierId: 12345, signingDate: 'Dec 20, 2026' },
  });
  assert.equal(rEmptyHeader.statusCode, 400);
  assert.match(rEmptyHeader.nextError.message, /Số hợp đồng kinh tế/);
  assert.match(rEmptyHeader.nextError.message, /Tiêu đề hợp đồng là bắt buộc/);

  const rA = runMiddleware(validateDraftContract, {
    body: {
      contractCode: 'bad code!',
      contractTitle: 'abc',
      contractType: 'INVALID_TYPE',
      supplierId: '',
      signingDate: 'not-a-date',
      effectiveFrom: 'not-a-date',
      effectiveTo: 'not-a-date',
      contractedMaterials: [],
      commercialTerms: {
        depositAmount: -100,
        depositPercent: 120,
        paymentMethod: 'CRYPTO',
        deliveryTerm: 'MARS',
        paymentInstallmentsCount: 2,
      },
      latePenaltyPercentPerDay: 6,
      maxPenaltyPercent: 60,
      breachPenaltyClause: '   ',
      createVersion: true,
      amendmentReason: 'ngắn',
    },
  });
  assert.equal(rA.statusCode, 400);
  assert.match(rA.nextError.message, /Số hợp đồng/);
  assert.match(rA.nextError.message, /Tiêu đề hợp đồng/);
  assert.match(rA.nextError.message, /Loại hình hợp đồng/);
  assert.match(rA.nextError.message, /Nhà cung ứng/);
  assert.match(rA.nextError.message, /ít nhất 1 dòng/);
  assert.match(rA.nextError.message, /không được âm/);
  assert.match(rA.nextError.message, /0% đến 100%/);
  assert.match(rA.nextError.message, /Phương thức thanh toán/);
  assert.match(rA.nextError.message, /Điều kiện giao hàng/);
  assert.match(rA.nextError.message, /0% đến 5%/);
  assert.match(rA.nextError.message, /0% đến 50%/);
  assert.match(rA.nextError.message, /Điều khoản phạt/);
  assert.match(rA.nextError.message, /tối thiểu 5 ký tự/);

  // Batch B: date ordering, duplicate line spec, bad rollDetails, bad unitPrice/VAT/width/gsm, deposit > total, >12 payment installments & schedule date errors, >12 inbound batches & all-zero/negative/past/mismatch errors
  const tooManySchedule = Array.from({ length: 13 }, (_, i) => ({
    paymentPercent: i === 0 ? 0 : 10,
    paymentAmount: i === 0 ? 1000 : 0,
    dueDate: i === 1 ? 'bad-date' : i === 2 ? dPast : i === 3 ? dAfterEnd : i === 4 ? dFrom : dEnd,
  }));
  tooManySchedule[5] = { paymentPercent: -5, paymentAmount: 0, dueDate: dFrom };

  const tooManyBatches = Array.from({ length: 13 }, (_, i) => ({
    scheduledDeliveryDate: i === 0 ? 'bad-date' : i === 1 ? dPast : i === 2 ? dAfterEnd : dFrom,
    expectedItems: i === 0
      ? [{ rawMaterialId: mat1, plannedQty: -5 }, { rawMaterialId: mat1, plannedQty: 10 }]
      : [{ rawMaterialId: mat1, plannedQty: 1 }],
  }));

  const rB = runMiddleware(validateDraftContract, {
    body: {
      contractCode: 'HDK-ERR-01',
      contractTitle: 'Hợp đồng kiểm thử toàn bộ nhánh lỗi',
      supplierId: oid(),
      signingDate: dAfterEnd,
      effectiveFrom: dEnd,
      effectiveTo: dFrom,
      contractedMaterials: [
        { rawMaterialId: 'bad', unitSnapshot: '', contractedQty: 0, unitPrice: 0, vatRatePct: 99, widthCm: 5, gsm: 2000 },
        {
          rawMaterialId: mat1,
          unitSnapshot: 'METER',
          colorSpec: 'Đen',
          widthCm: 150,
          gsm: 200,
          contractedQty: 100,
          rollDetails: [
            { rollCode: 'DUP', lengthMeters: 0, rollQty: 0.5, rollPrice: -1 },
            { rollCode: 'dup', lengthMeters: 50, rollQty: 1, rollPrice: 1000000 },
          ],
        },
        {
          rawMaterialId: mat1,
          unitSnapshot: 'meter',
          colorSpec: 'đen',
          widthCm: 150,
          gsm: 200,
          contractedQty: 50,
          unitPrice: 10000,
        },
      ],
      commercialTerms: {
        depositPercent: 20,
        depositAmount: 999999999999,
        paymentSchedule: tooManySchedule,
      },
      inboundBatches: tooManyBatches,
      latePenaltyPercentPerDay: 3,
      maxPenaltyPercent: 2,
      breachPenaltyClause: 'Phạt vi phạm đầy đủ.',
    },
  });
  assert.equal(rB.statusCode, 400);
  assert.match(rB.nextError.message, /effectiveTo/);
  assert.match(rB.nextError.message, /signingDate/);
  assert.match(rB.nextError.message, /Trùng nguyên phụ liệu/);
  assert.match(rB.nextError.message, /Mã cuộn "DUP" bị trùng/);
  assert.match(rB.nextError.message, /Thuế suất VAT/);
  assert.match(rB.nextError.message, /Khổ vải hữu dụng/);
  assert.match(rB.nextError.message, /Định lượng vải/);
  assert.match(rB.nextError.message, /không được vượt quá tổng giá trị/);
  assert.match(rB.nextError.message, /vượt quá 12 lần/);
  assert.match(rB.nextError.message, /bằng đúng 100%/);
  assert.match(rB.nextError.message, /Số lượng giao dự kiến không được âm/);
  assert.match(rB.nextError.message, /vượt quá 12 đợt/);
  assert.match(rB.nextError.message, /chưa khớp với số lượng cam kết/);
  assert.match(rB.nextError.message, /không được nhỏ hơn mức phạt/);

  // Batch C: deposit > 0 when contract total is 0 + all-zero inboundBatches + paymentInstallmentsCount missing schedule + chronological batch date error
  const rC = runMiddleware(validateDraftContract, {
    body: {
      contractCode: 'HDK-ERR-02',
      contractTitle: 'Hợp đồng tổng 0đ và đợt giao 0',
      supplierId: oid(),
      effectiveFrom: dFrom,
      effectiveTo: dEnd,
      contractedMaterials: [{ rawMaterialId: mat1, unitSnapshot: 'M', contractedQty: 0, unitPrice: 0 }],
      commercialTerms: { depositPercent: 50, depositAmount: 500, paymentInstallmentsCount: 1 },
      inboundBatches: [{ scheduledDeliveryDate: dFrom, expectedItems: [{ rawMaterialId: mat1, plannedQty: 0 }] }],
      breachPenaltyClause: 'Phạt theo luật.',
    },
  });
  assert.equal(rC.statusCode, 400);
  assert.match(rC.nextError.message, /lớn hơn 0 đ mới có thể đặt cọc/);
  assert.match(rC.nextError.message, /thiết lập đầy đủ các lần thanh toán/);
  assert.match(rC.nextError.message, /ít nhất 1 đợt giao hàng có số lượng/);
});


// ============================================================================
// 2. MATERIAL COST BREAKDOWN SERVICE (TC05 - TC07)
// ============================================================================


test('[N/B] TC06 materialCostBreakdown: getMaterialCostBreakdowns aggregates rolls, lots, active contracts & fallback pricing', async () => {
  const emptyMap = await getMaterialCostBreakdowns(['invalid-id', null]);
  assert.equal(emptyMap.size, 0);

  const mat1 = oid();
  const mat2 = oid();
  const sup1 = oid();
  const sup2 = oid();
  const sup3 = oid();

  const breakdowns = await withPatched(
    [
      [
        FabricRoll,
        'find',
        () =>
          makeQueryMock([
            // Active rolls for mat1 from sup1 at two costs + unnamed supplier
            { rawMaterialId: mat1, supplierId: sup1, currentLengthMeters: 50, unitCostPerMeter: 40000, status: 'IN_STOCK', fifoInboundTimestamp: '2026-10-01T00:00:00Z' },
            { rawMaterialId: mat1, supplierId: sup1, currentLengthMeters: 50, unitCostPerMeter: 60000, status: 'REMNANT_RETURNED', fifoInboundTimestamp: '2026-10-10T00:00:00Z' },
            { rawMaterialId: mat1, supplierId: null, supplierNameSnapshot: '', currentLengthMeters: 10, unitCostPerMeter: 0, status: 'QC_PASSED', createdAt: '2026-10-02T00:00:00Z' },
            // Historical depleted rolls for mat1 from sup2 (newer has 0 cost, older has positive cost -> fallback lastInboundUnitCost)
            { rawMaterialId: mat1, supplierId: sup2, currentLengthMeters: 0, unitCostPerMeter: 0, status: 'DEPLETED', fifoInboundTimestamp: '2026-09-01T00:00:00Z' },
            { rawMaterialId: mat1, supplierId: sup2, currentLengthMeters: 0, unitCostPerMeter: 48000, status: 'DEPLETED', createdAt: '2026-08-01T00:00:00Z' },
          ]),
      ],
      [
        MaterialStockLot,
        'find',
        () =>
          makeQueryMock([
            // Active lot for mat1 from sup1
            { rawMaterialId: mat1, supplierId: sup1, currentQty: 20, unitCost: 60000, status: 'IN_STOCK', fifoInboundTimestamp: '2026-10-12T00:00:00Z' },
            // Inactive lots for mat2 from snapshot-only supplier (newer has 0 cost, older has 32000 -> fallback lastInboundUnitCost)
            { rawMaterialId: mat2, supplierId: null, supplierNameSnapshot: 'NCC Lịch Sử', currentQty: 0, unitCost: 0, status: 'DEPLETED', fifoInboundTimestamp: '2026-07-01T00:00:00Z' },
            { rawMaterialId: mat2, supplierId: null, supplierNameSnapshot: 'NCC Lịch Sử', currentQty: 0, unitCost: 32000, status: 'DEPLETED', createdAt: '2026-06-01T00:00:00Z' },
          ]),
      ],
      [
        SupplierContract,
        'find',
        () =>
          makeQueryMock([
            {
              contractCode: 'HD-01',
              supplierId: sup3,
              signedAt: '2026-10-15T00:00:00Z',
              contractedMaterials: [
                { rawMaterialId: mat1, unitPrice: 52000 },
                { rawMaterialId: oid(), unitPrice: 99999 }, // outside targetIdSet
              ],
            },
            {
              contractCode: 'HD-02',
              supplierId: sup2,
              signedAt: '2026-10-20T00:00:00Z',
              contractedMaterials: [
                {
                  rawMaterialId: mat2,
                  unitPrice: 0,
                  rollDetails: [{ lengthMeters: 100, rollQty: 1, rollPrice: 5000000 }],
                },
              ],
            },
          ]),
      ],
      [
        Supplier,
        'find',
        () =>
          makeQueryMock([
            { _id: sup1, supplierCode: 'S1', supplierName: 'NCC Alpha', phone: '0901111111' },
            { _id: sup2, supplierCode: 'S2', supplierName: 'NCC Beta', phone: '0902222222' },
            { _id: sup3, supplierCode: 'S3', supplierName: 'NCC Gamma', phone: '0903333333' },
          ]),
      ],
    ],
    () => getMaterialCostBreakdowns([{ _id: mat1 }, mat2])
  );

  const s1 = breakdowns.get(mat1);
  assert.ok(s1);
  assert.equal(s1.totalTrackedQty, 130); // 50 + 50 + 10 + 20
  assert.equal(s1.minUnitCost, 40000);
  assert.equal(s1.maxUnitCost, 60000);
  assert.equal(s1.activeSuppliers.length, 1); // unnamed roll excluded
  assert.deepEqual(
    s1.supplierPricing.map((p) => p.sourceType),
    ['IN_STOCK', 'CONTRACT', 'HISTORICAL']
  );
  assert.equal(s1.latestSupplier.supplierCode, 'S3'); // contract signed 2026-10-15 is latest

  // mat2 has 0 in-stock qty, so min/max fall back to contract (50000) & historical (32000)
  const s2 = breakdowns.get(mat2);
  assert.equal(s2.totalTrackedQty, 0);
  assert.equal(s2.weightedAvgUnitCost, null);
  assert.equal(s2.minUnitCost, 32000);
  assert.equal(s2.maxUnitCost, 50000);
});


// ============================================================================
// 3. PRODUCT EXCEL IMPORT & MEDIA STORAGE (TC08 - TC11)
// ============================================================================





// ============================================================================
// 4. INBOUND PLANNING & DEVIATION RESOLUTION (TC12 - TC13)
// ============================================================================

test('[N/A] TC12 inboundPlanning: validateScheduleInboundPlan, validatePlanIdParam & validatePlanStatusUpdate', () => {
  const mat1 = oid();
  // Valid multi-batch (skips 0-qty batch)
  const rMultiOk = runMiddleware(validateScheduleInboundPlan, {
    body: {
      contractId: oid(),
      physicalContractPhotos: ['https://cdn.example.com/p1.jpg'],
      batches: [
        { planCode: 'KH-NHAP/D1', scheduledDeliveryDate: '2026-12-20', expectedItems: [{ rawMaterialId: mat1, plannedQty: 50, selectedRolls: [{ lengthMeters: 50 }] }] },
        { scheduledDeliveryDate: '2026-12-22', expectedItems: [{ rawMaterialId: mat1, plannedQty: 0 }] },
        { planCode: 'KH-NHAP/D2', scheduledDeliveryDate: '2026-12-25', expectedItems: [{ rawMaterialId: mat1, plannedQty: 30 }] },
      ],
    },
  });
  assert.equal(rMultiOk.nextCalled, true);

  // Invalid multi-batch (negative qty, bad planCode, out-of-order dates, bad rawMaterialId, bad roll length, non-array photos)
  const rMultiBad = runMiddleware(validateScheduleInboundPlan, {
    body: {
      contractId: 'bad',
      physicalContractPhotos: 'not-array',
      batches: [
        { planCode: 'BAD CODE!', scheduledDeliveryDate: '2026-12-25', expectedItems: [{ rawMaterialId: 'bad', plannedQty: 10, selectedRolls: [{ lengthMeters: 0 }] }] },
        { scheduledDeliveryDate: '2026-12-20', expectedItems: [{ rawMaterialId: mat1, plannedQty: 5 }] },
        { scheduledDeliveryDate: 'bad-date', expectedItems: [{ rawMaterialId: mat1, plannedQty: -1 }, { rawMaterialId: mat1, plannedQty: 10 }] },
      ],
    },
  });
  assert.equal(rMultiBad.statusCode, 400);
  assert.match(rMultiBad.nextError.message, /contractId/);
  assert.match(rMultiBad.nextError.message, /không được âm/);
  assert.match(rMultiBad.nextError.message, /không hợp lệ/);
  assert.match(rMultiBad.nextError.message, /trước đợt/);
  assert.match(rMultiBad.nextError.message, /Chiều dài cuộn/);
  assert.match(rMultiBad.nextError.message, /physicalContractPhotos/);

  // All-zero batches
  const rZero = runMiddleware(validateScheduleInboundPlan, {
    body: { contractId: oid(), batches: [{ scheduledDeliveryDate: '2026-12-20', expectedItems: [{ rawMaterialId: mat1, plannedQty: 0 }] }] },
  });
  assert.equal(rZero.statusCode, 400);

  // Single-batch valid & invalid
  assert.equal(
    runMiddleware(validateScheduleInboundPlan, {
      body: { contractId: oid(), planCode: 'KH-01/D1', scheduledDeliveryDate: '2026-12-20', expectedItems: [{ rawMaterialId: mat1, plannedQty: 20 }] },
    }).nextCalled,
    true
  );
  const rSingleBad = runMiddleware(validateScheduleInboundPlan, {
    body: { contractId: oid(), planCode: '!!', scheduledDeliveryDate: 'invalid', expectedItems: [{ rawMaterialId: 'bad', plannedQty: 0 }] },
  });
  assert.equal(rSingleBad.statusCode, 400);
  assert.equal(
    runMiddleware(validateScheduleInboundPlan, {
      body: { contractId: oid(), scheduledDeliveryDate: '2026-12-20', expectedItems: [] },
    }).statusCode,
    400
  );

  // Plan ID param & status update
  assert.equal(runMiddleware(validatePlanIdParam, { params: { id: oid() } }).nextCalled, true);
  assert.equal(runMiddleware(validatePlanIdParam, { params: { id: 'bad' } }).statusCode, 400);

  assert.equal(runMiddleware(validatePlanStatusUpdate, { body: { status: 'SCHEDULED', scheduledDeliveryDate: '2026-12-20', physicalContractPhotos: [] } }).nextCalled, true);
  const rStatusBad = runMiddleware(validatePlanStatusUpdate, { body: { status: 'INVALID', scheduledDeliveryDate: 'bad', physicalContractPhotos: 'x' } });
  assert.equal(rStatusBad.statusCode, 400);
});


// ============================================================================
// 5. FINANCIAL INTELLIGENCE VALIDATORS (TC14 - TC17)
// ============================================================================





// ============================================================================
// 6. WAREHOUSE MANAGEMENT & STOCK LOOKUP VALIDATORS (TC18 - TC21)
// ============================================================================





// ============================================================================
// 7. GARMENT TECHNICAL VALIDATORS (TC22 - TC23)
// ============================================================================



// ============================================================================
// 8. SYSTEM ADMINISTRATION, USER MANAGEMENT, AUDITING & ANALYTICS (TC24 - TC26)
// ============================================================================




// ============================================================================
// 9. COMMON UTILS, CONSTANTS, SERVICES & MIDDLEWARES (TC27 - TC30)
// ============================================================================




