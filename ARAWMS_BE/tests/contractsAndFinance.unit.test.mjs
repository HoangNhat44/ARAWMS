/*
 * File: contractsAndFinance.unit.test.mjs
 * Description: Comprehensive Service Unit Tests for the Supplier Contracts & Financial Intelligence
 *              module cluster (11 services):
 *              1. contractWorkspace.service.js
 *              2. inboundPlanning.service.js
 *              3. deviationResolution.service.js
 *              4. debtManagement.service.js
 *              5. accountsPayable.service.js
 *              6. directInboundPayment.service.js
 *              7. codReconciliation.service.js
 *              8. cashFlowReport.service.js
 *              9. accountantDashboard.service.js
 *              10. rawMaterialValuation.service.js
 *              11. productValuation.service.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import {
  Role,
  User,
  Supplier,
  SupplierContract,
  RawMaterial,
  MaterialInboundPlan,
  MaterialTicket,
  FabricRoll,
  MaterialStockLot,
  CashFlowVoucher,
  ShippingCarrier,
  SalesOrder,
  Customer,
  ReturnRequest,
  CodReconciliationBatch,
  CodReconciliationItem,
  Product,
  Sku,
  ProductUnit,
  SystemSetting,
  SystemLog,
  Notification,
} from '../src/models/index.js';
import ManagerReport from '../src/models/ManagerReport.model.js';
import { ghnService } from '../src/modules/ghn/ghn.service.js';

import contractWorkspaceService, {
  generateMaterialCodeFromName,
  normalizeContractMaterialsAndTotals,
} from '../src/modules/supplier-contracts/contract-workspace/contractWorkspace.service.js';
import inboundPlanningService from '../src/modules/supplier-contracts/inbound-planning/inboundPlanning.service.js';
import deviationResolutionService from '../src/modules/supplier-contracts/deviation-resolution/deviationResolution.service.js';
import debtManagementService from '../src/modules/financial-intelligence/debt-management/debtManagement.service.js';
import accountsPayableService from '../src/modules/financial-intelligence/accounts-payable/accountsPayable.service.js';
import * as directInboundPaymentService from '../src/modules/financial-intelligence/accounts-payable/directInboundPayment.service.js';
import * as codReconciliationService from '../src/modules/financial-intelligence/cod-reconciliation/codReconciliation.service.js';
import cashFlowReportService from '../src/modules/financial-intelligence/cash-flow-report/cashFlowReport.service.js';
import accountantDashboardService from '../src/modules/financial-intelligence/accountant-dashboard/accountantDashboard.service.js';
import * as rawMaterialValuationService from '../src/modules/financial-intelligence/raw-material-valuation/rawMaterialValuation.service.js';
import * as productValuationService from '../src/modules/financial-intelligence/product-inventory-valuation/productValuation.service.js';

let replSet;
const origGetOrderDetail = ghnService.getOrderDetail;

// ============================================================================
// TEST HELPERS & FACTORIES
// ============================================================================

const flushAsync = () => new Promise((r) => setTimeout(r, 30));

async function createUser(roleCode = 'WAREHOUSE_ACCOUNTANT', overrides = {}) {
  const role = await Role.findOneAndUpdate(
    { roleCode },
    { $setOnInsert: { roleName: roleCode, isActive: true } },
    { upsert: true, new: true }
  );
  const uid = randomUUID().slice(0, 8).toUpperCase();
  return User.create({
    employeeCode: overrides.employeeCode || `${roleCode.slice(0, 4)}-${uid}`,
    fullName: overrides.fullName || `User ${uid}`,
    email: overrides.email || `u-${uid.toLowerCase()}@test.local`,
    roleId: role._id,
    roleCode,
    status: 'ACTIVE',
    ...overrides,
  });
}

async function seedSupplier(overrides = {}) {
  const uid = randomUUID().slice(0, 6).toUpperCase();
  return Supplier.create({
    supplierCode: `SUP-${uid}`,
    supplierName: `Công ty Dệt May ${uid}`,
    taxCode: `010${Math.floor(1000000 + Math.random() * 8999999)}`,
    contactName: `Nguyễn Liên Hệ ${uid}`,
    phone: `09${Math.floor(10000000 + Math.random() * 89999999)}`,
    email: `sup-${uid.toLowerCase()}@test.local`,
    address: 'Hà Nội',
    supplyCategory: 'BOTH',
    paymentTermDays: 30,
    leadTimeDays: 7,
    bankInfo: {
      bankName: 'Vietcombank',
      accountNo: `${Math.floor(1000000000 + Math.random() * 8999999999)}`,
      accountHolder: `CONG TY ${uid}`,
      branchName: 'CN Hà Nội',
    },
    isActive: true,
    ...overrides,
  });
}

async function seedRawMaterial(overrides = {}) {
  const uid = randomUUID().slice(0, 6).toUpperCase();
  const materialType = overrides.materialType || 'FABRIC';
  return RawMaterial.create({
    materialCode: `RM-${uid}`,
    materialName: materialType === 'FABRIC' ? `Vải Cotton ${uid}` : `Cúc Áo ${uid}`,
    materialType,
    category: materialType === 'FABRIC' ? 'FABRIC_ROLL' : 'BUTTON',
    unit: materialType === 'FABRIC' ? 'METER' : 'PIECE',
    color: 'Trắng',
    gsm: materialType === 'FABRIC' ? 220 : 0,
    widthCm: materialType === 'FABRIC' ? 160 : 0,
    unitCost: 50000,
    onHandQty: 100,
    pendingPutawayQty: 10,
    reservedQty: 20,
    safetyStockThreshold: 30,
    isActive: true,
    ...overrides,
  });
}

async function seedCustomer(overrides = {}) {
  const uid = randomUUID().slice(0, 6).toUpperCase();
  return Customer.create({
    customerCode: `CUS-${uid}`,
    fullName: `Khách Hàng ${uid}`,
    phone: `098${Math.floor(1000000 + Math.random() * 8999999)}`,
    ...overrides,
  });
}

async function seedProductAndSku(productOverrides = {}, skuOverrides = {}) {
  const uid = randomUUID().slice(0, 6).toUpperCase();
  const product = await Product.create({
    productCode: `PRD-${uid}`,
    productName: `Áo Sơ Mi ${uid}`,
    category: 'Áo sơ mi',
    basePrice: 350000,
    isActive: true,
    ...productOverrides,
  });
  const sku = await Sku.create({
    skuCode: `SKU-${uid}-M`,
    skuBarcode: `BAR-${uid}`,
    productId: product._id,
    styleName: product.productName,
    color: 'Trắng',
    size: 'M',
    retailPrice: 350000,
    unitCogs: 150000,
    onHandQty: 40,
    reservedQty: 5,
    safetyStockThreshold: 10,
    isActive: true,
    ...skuOverrides,
  });
  return { product, sku };
}

async function seedSalesOrder({ seller, customer, sku, carrier, overrides = {} }) {
  const uid = randomUUID().slice(0, 6).toUpperCase();
  const expectedCod = overrides.financialSummary?.expectedCodAmount ?? 500000;
  return SalesOrder.create({
    orderCode: `ORD-${uid}`,
    customerId: customer._id,
    sellerId: seller._id,
    orderType: 'DIRECT_SALES',
    status: 'DELIVERED',
    paymentMethod: 'COD',
    shippingRecipient: {
      name: customer.fullName,
      phone: customer.phone,
      address: '123 Cầu Giấy, Hà Nội',
    },
    items: [
      {
        skuId: sku._id,
        skuCode: sku.skuCode,
        skuBarcode: sku.skuBarcode,
        productName: sku.styleName,
        color: sku.color,
        size: sku.size,
        orderedQty: 2,
        unitSalePrice: 250000,
        unitCogsSnapshot: 120000,
      },
    ],
    financialSummary: {
      itemsSubtotal: 500000,
      shippingFee: 19000,
      discountAmount: 0,
      totalOrderAmount: 500000,
      expectedCodAmount: expectedCod,
      ...(overrides.financialSummary || {}),
    },
    warehouseFulfillment: {
      carrierId: carrier?._id,
      carrierName: carrier?.carrierName || 'GHN',
      waybillCode: `GHN${uid}`,
      ...(overrides.warehouseFulfillment || {}),
    },
    codReconciliationStatus: 'UNRECONCILED',
    ...overrides,
    financialSummary: {
      itemsSubtotal: 500000,
      shippingFee: 19000,
      discountAmount: 0,
      totalOrderAmount: 500000,
      expectedCodAmount: expectedCod,
      ...(overrides.financialSummary || {}),
    },
    warehouseFulfillment: {
      carrierId: carrier?._id,
      carrierName: carrier?.carrierName || 'GHN',
      waybillCode: `GHN${uid}`,
      ...(overrides.warehouseFulfillment || {}),
    },
  });
}

// ============================================================================
// LIFECYCLE HOOKS
// ============================================================================

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('arawms_contracts_finance_unit'));
  // Ensure transaction collections exist upfront for ownerTransaction tests
  await Promise.all([
    ManagerReport.createCollection().catch(() => {}),
    SystemLog.createCollection().catch(() => {}),
    Notification.createCollection().catch(() => {}),
  ]);
});

test.beforeEach(async () => {
  ghnService.getOrderDetail = async (waybillCode) => ({
    data: { status: 'delivered', status_name: 'Đã giao hàng', cod_amount: 500000, total_fee: 19000, order_code: waybillCode },
  });
  for (const col of Object.values(mongoose.connection.collections)) {
    await col.deleteMany({});
  }
});

test.after(async () => {
  ghnService.getOrderDetail = origGetOrderDetail;
  await flushAsync();
  await mongoose.disconnect();
  await replSet?.stop();
});

// ============================================================================
// 1. SUPPLIER CONTRACTS — CONTRACT WORKSPACE SERVICE (Tests 1 - 5)
// ============================================================================

test('[N][A][B] contractWorkspace: supplier CRUD, phone normalization, 6-field uniqueness validation, catalog & code generator', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });

  // 1. Auto-generated code + +84 phone normalization
  const sup1 = await contractWorkspaceService.createSupplier({
    supplierName: '  Công ty   Vải Sợi   Bắc Ninh  ',
    taxCode: '2300112233',
    phone: '+84 912.345.678',
    email: 'SALES@VAISOI.VN',
    contactName: 'Trần Văn A',
    supplyCategory: 'FABRIC',
    paymentTermDays: 45,
    leadTimeDays: 10,
    bankInfo: { bankName: 'MB Bank', accountNo: '0912 345 678', accountHolder: 'cong ty vai soi', branchName: 'HN' },
  });
  assert.equal(sup1.supplierCode, 'SUP-001');
  assert.equal(sup1.supplierName, 'Công ty Vải Sợi Bắc Ninh');
  assert.equal(sup1.phone, '0912345678');
  assert.equal(sup1.email, 'sales@vaisoi.vn');
  assert.equal(sup1.bankInfo.accountNo, '0912345678');
  assert.equal(sup1.bankInfo.accountHolder, 'CONG TY VAI SOI');

  // 2. Explicit code + 84-prefix 11-digit phone normalization
  const sup2 = await contractWorkspaceService.createSupplier({
    supplierCode: 'ncc-phulieu',
    supplierName: 'Công ty Phụ Liệu Sài Gòn',
    taxCode: '0300998877',
    phone: '84988776655',
    email: 'pl@sg.vn',
    supplyCategory: 'AUXILIARY',
    isActive: false,
  });
  assert.equal(sup2.supplierCode, 'NCC-PHULIEU');
  assert.equal(sup2.phone, '0988776655');
  assert.equal(sup2.isActive, false);

  // 3. Abnormal: 6-field uniqueness conflicts (code, tax, name, phone, email, bank account)
  await assert.rejects(
    () =>
      contractWorkspaceService.createSupplier({
        supplierCode: 'SUP-001',
        supplierName: 'Công ty Vải Sợi Bắc Ninh',
        taxCode: '2300112233',
        phone: '0912345678',
        email: 'sales@vaisoi.vn',
        bankInfo: { accountNo: '0912345678' },
      }),
    (err) => err.statusCode === 409 && /Mã nhà cung ứng/.test(err.message) && /Mã số thuế/.test(err.message) && /Số tài khoản/.test(err.message)
  );

  // 4. Update supplier + 404 on unknown ID
  const updatedSup1 = await contractWorkspaceService.updateSupplier(sup1._id, {
    supplierName: 'Công ty Vải Sợi Bắc Ninh Mới',
    phone: '+84 912 345 999',
    email: 'NEW@VAISOI.VN',
    notes: '  Ưu tiên giao nhanh  ',
    paymentTermDays: 60,
    bankInfo: { branchName: 'CN Bắc Ninh' },
  });
  assert.equal(updatedSup1.phone, '0912345999');
  assert.equal(updatedSup1.email, 'new@vaisoi.vn');
  assert.equal(updatedSup1.bankInfo.branchName, 'CN Bắc Ninh');
  assert.equal(updatedSup1.bankInfo.accountNo, '0912345678');

  await assert.rejects(
    () => contractWorkspaceService.updateSupplier(new mongoose.Types.ObjectId(), { notes: 'x' }),
    (err) => err.statusCode === 404
  );

  // 5. Real debt synchronization in listSuppliers (ACTIVE contract - PAID CASH_OUT voucher)
  const mat = await seedRawMaterial({ materialCode: 'CV-001', isActive: true });
  await seedRawMaterial({ materialCode: 'CV-INACTIVE', isActive: false });

  await SupplierContract.create({
    contractCode: 'HDK-DEBT-01',
    supplierId: sup1._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    contractedMaterials: [{ rawMaterialId: mat._id, contractedQty: 100, unitPrice: 100000 }],
  });
  await CashFlowVoucher.create({
    voucherCode: 'PC-DEBT-01',
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_PAYMENT',
    paymentReason: 'Thanh toán đợt 1',
    recipient: { name: sup1.supplierName, recipientType: 'SUPPLIER' },
    amount: 3500000,
    paymentMethod: 'BANK_TRANSFER',
    status: 'PAID',
    supplierId: sup1._id,
    createdByAccountantId: accountant._id,
  });

  const activeFabricSups = await contractWorkspaceService.listSuppliers({
    isActive: 'true',
    supplyCategory: 'FABRIC',
    search: 'Bắc Ninh',
  });
  assert.equal(activeFabricSups.length, 1);
  assert.equal(activeFabricSups[0].totalContractedAmount, 10000000);
  assert.equal(activeFabricSups[0].totalPaidAmount, 3500000);
  assert.equal(activeFabricSups[0].totalPayableDebt, 6500000);
  assert.equal(activeFabricSups[0].activeContractsCount, 1);

  // 6. listRawMaterialsCatalog & generateMaterialCodeFromName
  const catalog = await contractWorkspaceService.listRawMaterialsCatalog();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].materialCode, 'CV-001');

  assert.equal(generateMaterialCodeFromName('Vải Đũi Xước Hàn Quốc', 'FABRIC'), 'CV-VDXHQ-001');
  assert.equal(generateMaterialCodeFromName('Khóa', 'AUXILIARY'), 'PL-KH-001');
  assert.equal(generateMaterialCodeFromName('', 'FABRIC'), 'CV-NL-001');
});

test('[N][A][B] contractWorkspace: normalizeContractMaterialsAndTotals & draftContractFramework (roll pricing, deposit modes, batches, ACTIVE & guards)', async () => {
  await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const sup = await seedSupplier();
  const inactiveSup = await seedSupplier({ isActive: false });
  const fabric = await seedRawMaterial({ materialType: 'FABRIC', unit: 'METER', materialCode: 'VAI-COTTON' });
  const aux = await seedRawMaterial({ materialType: 'AUXILIARY', unit: 'PIECE', materialCode: 'PL-CUC' });
  const inactiveMat = await seedRawMaterial({ isActive: false });

  // 1. normalizeContractMaterialsAndTotals: roll-based pricing + explicit depositAmount + paymentSchedule bidirectional calc
  const norm = await normalizeContractMaterialsAndTotals({
    commercialTerms: {
      vatRatePct: 10,
      depositAmount: 1100000,
      paymentSchedule: [
        { dueDate: '2026-12-20', paymentAmount: 1100000 },
        { dueDate: '2027-01-20', paymentPercent: 50 },
      ],
    },
    contractedMaterials: [
      {
        rawMaterialId: fabric._id,
        contractedQty: 1,
        rollDetails: [
          { rollIndex: 1, rollCode: 'C-01', rollQty: 2, lengthMeters: 50, rollPrice: 1000000, weightKg: 20 },
        ],
      },
      {
        rawMaterialId: aux._id,
        contractedQty: 100,
        unitPrice: 2000,
      },
    ],
  });
  // Line 1: 2 rolls * 1,000,000 = 2,000,000 (100m, unitPrice = 20,000); Line 2: 200,000 -> subtotal = 2,200,000, VAT 10% = 220,000, total = 2,420,000
  assert.equal(norm.subtotalAmount, 2200000);
  assert.equal(norm.vatAmount, 220000);
  assert.equal(norm.totalContractAmount, 2420000);
  assert.equal(norm.normalizedMaterials[0].contractedQty, 100);
  assert.equal(norm.normalizedMaterials[0].rollCount, 2);
  assert.equal(norm.depositAmount, 1100000);
  assert.ok(norm.paymentSchedule[0].paymentPercent > 0);
  assert.equal(norm.paymentSchedule[1].paymentAmount, 1210000);

  // Boundary: 100% depositPercent -> paymentInstallmentsCount === 0
  const fullDep = await normalizeContractMaterialsAndTotals({
    commercialTerms: { vatRatePct: 0, depositPercent: 100 },
    contractedMaterials: [{ rawMaterialId: aux._id, contractedQty: 10, unitPrice: 10000 }],
  });
  assert.equal(fullDep.paymentInstallmentsCount, 0);
  assert.equal(fullDep.depositAmount, 100000);

  // Abnormal: depositAmount > totalContractAmount, missing material, inactive material
  await assert.rejects(
    () =>
      normalizeContractMaterialsAndTotals({
        commercialTerms: { depositAmount: 999999999 },
        contractedMaterials: [{ rawMaterialId: aux._id, contractedQty: 10, unitPrice: 1000 }],
      }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => normalizeContractMaterialsAndTotals({ contractedMaterials: [{ rawMaterialId: new mongoose.Types.ObjectId(), contractedQty: 10, unitPrice: 1000 }] }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => normalizeContractMaterialsAndTotals({ contractedMaterials: [{ rawMaterialId: inactiveMat._id, contractedQty: 10, unitPrice: 1000 }] }),
    (err) => err.statusCode === 400
  );

  // 2. draftContractFramework with default 2-batch 50/50 split & fallback accountant resolution
  const draft = await contractWorkspaceService.draftContractFramework({
    supplierId: sup._id,
    contractCode: 'HDK-2026-101',
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 101, unitPrice: 50000 }],
    commercialTerms: { vatRatePct: 8, depositPercent: 30 },
  });
  assert.equal(draft.status, 'DRAFT_FRAMEWORK');
  assert.equal(draft.inboundPlansCount, 1);
  assert.equal(draft.latestInboundPlan.batches.length, 2);
  assert.equal(draft.latestInboundPlan.batches[0].expectedItems[0].plannedQty, 51);
  assert.equal(draft.latestInboundPlan.batches[1].expectedItems[0].plannedQty, 50);

  // 3. draftContractFramework with status ACTIVE + custom inboundBatches containing a 0-qty batch (pruned & renumbered)
  const activeContract = await contractWorkspaceService.draftContractFramework({
    supplierId: sup._id,
    status: 'ACTIVE',
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 80, unitPrice: 60000 }],
    inboundBatches: [
      {
        batchTitle: 'Đợt 1/2: Giao trước',
        scheduledDeliveryDate: new Date(Date.now() + 5 * 86400000),
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 80, rollDetails: [{ lengthMeters: 40, rollQty: 2 }] }],
      },
      {
        batchTitle: 'Đợt 2/2: Trống',
        scheduledDeliveryDate: new Date(Date.now() + 10 * 86400000),
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 0 }],
      },
    ],
  });
  assert.equal(activeContract.status, 'ACTIVE');
  assert.ok(activeContract.finalizedAt);
  assert.equal(activeContract.latestInboundPlan.batches.length, 1);
  assert.equal(activeContract.latestInboundPlan.batches[0].batchPercentage, 100);
  const refreshedSup = await Supplier.findById(sup._id);
  assert.ok(refreshedSup.totalPayableDebt > 0);

  // 4. Abnormal guards: unknown supplier (404), inactive supplier (400), dup code (409), total <= 0 (400)
  await assert.rejects(
    () => contractWorkspaceService.draftContractFramework({ supplierId: new mongoose.Types.ObjectId(), contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: 1000 }] }),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => contractWorkspaceService.draftContractFramework({ supplierId: inactiveSup._id, contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: 1000 }] }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => contractWorkspaceService.draftContractFramework({ supplierId: sup._id, contractCode: 'HDK-2026-101', contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: 1000 }] }),
    (err) => err.statusCode === 409
  );
  await assert.rejects(
    () => contractWorkspaceService.draftContractFramework({ supplierId: sup._id, contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: 0 }] }),
    (err) => err.statusCode === 400
  );
});

test('[N][A] contractWorkspace: listContracts, getContractById, updateContractFramework, updateContractStatus & auto-termination of expired contracts', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();

  const c1 = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      contractCode: 'HDK-EDIT-01',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 50, unitPrice: 100000 }],
    },
    accountant._id
  );
  const c2 = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      contractCode: 'HDK-EDIT-02',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 20, unitPrice: 100000 }],
    },
    accountant._id
  );

  // 1. Update draft: code, materials, commercialTerms, directFields, buyerInfo, qualityStandards
  const updated1 = await contractWorkspaceService.updateContractFramework(
    c1._id,
    {
      contractCode: 'HDK-EDIT-01A',
      contractTitle: 'Hợp đồng cập nhật',
      notes: 'Ghi chú mới',
      buyerInfo: { representativeName: 'Nguyễn Giám Đốc' },
      qualityStandards: { returnExchangeWarrantyDays: 30 },
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 60, unitPrice: 100000 }],
      commercialTerms: { vatRatePct: 10, depositPercent: 20 },
    },
    accountant._id
  );
  assert.equal(updated1.contractCode, 'HDK-EDIT-01A');
  assert.equal(updated1.totalContractAmount, 6600000);
  assert.equal(updated1.buyerInfo.representativeName, 'Nguyễn Giám Đốc');
  assert.equal(updated1.qualityStandards.returnExchangeWarrantyDays, 30);

  // Update commercialTerms only (no contractedMaterials)
  const updated2 = await contractWorkspaceService.updateContractFramework(
    c1._id,
    { commercialTerms: { deliveryTerm: 'GIAO_TAI_XUONG_MAY' } },
    accountant._id
  );
  assert.equal(updated2.commercialTerms.deliveryTerm, 'GIAO_TAI_XUONG_MAY');

  // Abnormal: duplicate code on draft update (409), not found (404)
  await assert.rejects(
    () => contractWorkspaceService.updateContractFramework(c1._id, { contractCode: 'HDK-EDIT-02' }, accountant._id),
    (err) => err.statusCode === 409
  );
  await assert.rejects(
    () => contractWorkspaceService.updateContractFramework(new mongoose.Types.ObjectId(), { notes: 'x' }, accountant._id),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => contractWorkspaceService.getContractById(new mongoose.Types.ObjectId()),
    (err) => err.statusCode === 404
  );

  // 2. Finalize DRAFT -> ACTIVE, verify direct edit blocked without createVersion
  const activated = await contractWorkspaceService.updateContractStatus(
    c1._id,
    { status: 'ACTIVE', signedContractDocumentUrl: 'https://cdn.test/signed.pdf' },
    accountant._id
  );
  assert.equal(activated.status, 'ACTIVE');
  assert.equal(activated.signedContractDocumentUrl, 'https://cdn.test/signed.pdf');

  await assert.rejects(
    () => contractWorkspaceService.updateContractFramework(c1._id, { notes: 'illegal overwrite' }, accountant._id),
    (err) => err.statusCode === 400
  );

  // 3. Cancel c2 -> cancels its inbound plan, blocks further status transition (409)
  const cancelled = await contractWorkspaceService.updateContractStatus(c2._id, { status: 'CANCELLED' }, accountant._id);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.latestInboundPlan.status, 'CANCELLED');

  // 3b. Draft amendment with parentSupersededContractId -> activating supersedes parent c1
  const c1Child = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      contractCode: 'HDK-EDIT-01A-CHILD',
      parentSupersededContractId: c1._id,
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 60, unitPrice: 100000 }],
    },
    accountant._id
  );
  await contractWorkspaceService.updateContractStatus(c1Child._id, { status: 'ACTIVE' }, accountant._id);
  assert.equal((await SupplierContract.findById(c1._id)).status, 'SUPERSEDED');

  await assert.rejects(
    () => contractWorkspaceService.updateContractStatus(c2._id, { status: 'ACTIVE' }, accountant._id),
    (err) => err.statusCode === 409
  );
  await assert.rejects(
    () => contractWorkspaceService.updateContractStatus(new mongoose.Types.ObjectId(), { status: 'ACTIVE' }, accountant._id),
    (err) => err.statusCode === 404
  );

  // 4. Auto-termination of expired ACTIVE contracts via listContracts
  const expiredContract = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      status: 'ACTIVE',
      contractCode: 'HDK-EXPIRED-01',
      effectiveFrom: new Date(Date.now() - 40 * 86400000),
      effectiveTo: new Date(Date.now() - 2 * 86400000),
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 30, unitPrice: 50000 }],
    },
    accountant._id
  );

  const terminatedList = await contractWorkspaceService.listContracts({
    supplierId: sup._id,
    status: 'TERMINATED',
    search: 'HDK-EXPIRED',
  });
  assert.equal(terminatedList.length, 1);
  assert.equal(terminatedList[0].isAutoTerminated, true);
  assert.equal(terminatedList[0].latestInboundPlan.status, 'CANCELLED');
  assert.equal(String(terminatedList[0]._id), String(expiredContract._id));
});

test('[N][A] contractWorkspace: amendContractVersion & getContractVersions (locked batch preservation, code collisions & guards)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();

  const v1 = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      status: 'ACTIVE',
      contractCode: 'HDK-VER-01',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 100000 }],
    },
    accountant._id
  );

  // Mark batch 1 as VERIFIED_MATCHED (locked)
  const planV1 = await MaterialInboundPlan.findById(v1.latestInboundPlan._id);
  planV1.batches[0].status = 'VERIFIED_MATCHED';
  planV1.batches[0].deliveryComplianceStatus = 'MATCHED';
  await planV1.save();

  // Create v2 via updateContractFramework({ createVersion: true }), preserving locked batch 1 and pruning a 0-qty batch 3
  const v2 = await contractWorkspaceService.updateContractFramework(
    v1._id,
    {
      createVersion: true,
      amendmentReason: 'Tăng số lượng đợt 2 và loại bỏ đợt 3 trống',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 120, unitPrice: 100000 }],
      inboundBatches: [
        { batchNumber: 1, scheduledDeliveryDate: new Date(), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
        {
          batchNumber: 2,
          batchTitle: 'Đợt 2/3: Giao bổ sung',
          scheduledDeliveryDate: new Date(Date.now() + 15 * 86400000),
          expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 70, rollDetails: [{ lengthMeters: 35, rollQty: 2 }] }],
        },
        { batchNumber: 3, scheduledDeliveryDate: new Date(Date.now() + 30 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 0 }] },
      ],
    },
    accountant._id
  );
  assert.equal(v2.versionNumber, 2);
  assert.equal(v2.contractCode, 'HDK-VER-01-V2');
  assert.equal(v2.status, 'ACTIVE');
  assert.equal((await SupplierContract.findById(v1._id)).status, 'SUPERSEDED');
  assert.equal(v2.latestInboundPlan.batches.length, 2);
  assert.equal(v2.latestInboundPlan.batches[0].status, 'VERIFIED_MATCHED');
  assert.equal(v2.latestInboundPlan.batches[1].status, 'SCHEDULED');

  // Create v3 inheriting materials & batches from v2 (also passing same contractCode triggers auto -V3 normalization)
  const v3 = await contractWorkspaceService.amendContractVersion(
    v2._id,
    { contractCode: 'HDK-VER-01-V2', amendmentReason: 'Gia hạn tiến độ' },
    accountant._id
  );
  assert.equal(v3.versionNumber, 3);
  assert.equal(v3.contractCode, 'HDK-VER-01-V3');

  // getContractVersions returns v3, v2, v1
  const versions = await contractWorkspaceService.getContractVersions(v3._id);
  assert.equal(versions.length, 3);
  assert.deepEqual(
    versions.map((v) => v.versionNumber),
    [3, 2, 1]
  );

  // Abnormal: attempting to delete locked batch 1 in amendment fails with 400 (tested on fresh active contract)
  const vLocked = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      status: 'ACTIVE',
      contractCode: 'HDK-LOCK-01',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 100000 }],
    },
    accountant._id
  );
  const lockedPlan = await MaterialInboundPlan.findById(vLocked.latestInboundPlan._id);
  lockedPlan.batches[0].status = 'VERIFIED_MATCHED';
  lockedPlan.batches[0].deliveryComplianceStatus = 'MATCHED';
  await lockedPlan.save();
  await assert.rejects(
    () =>
      contractWorkspaceService.amendContractVersion(
        vLocked._id,
        {
          amendmentReason: 'Xóa đợt đã nghiệm thu',
          inboundBatches: [
            { batchNumber: 2, scheduledDeliveryDate: new Date(Date.now() + 20 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
          ],
        },
        accountant._id
      ),
    (err) => err.statusCode === 400 && /nghiệm thu khớp/.test(err.message)
  );

  // Abnormal: amend SUPERSEDED contract (409), explicit duplicate code (409), inactive supplier (400), 404s
  await assert.rejects(
    () => contractWorkspaceService.amendContractVersion(v1._id, {}, accountant._id),
    (err) => err.statusCode === 409
  );
  await assert.rejects(
    () => contractWorkspaceService.amendContractVersion(v3._id, { contractCode: 'HDK-VER-01-V2' }, accountant._id),
    (err) => err.statusCode === 409
  );
  await Supplier.findByIdAndUpdate(sup._id, { isActive: false });
  await assert.rejects(
    () => contractWorkspaceService.amendContractVersion(v3._id, {}, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => contractWorkspaceService.amendContractVersion(new mongoose.Types.ObjectId(), {}, accountant._id),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => contractWorkspaceService.getContractVersions(new mongoose.Types.ObjectId()),
    (err) => err.statusCode === 404
  );
});

test('[N][A] contractWorkspace: terminateContract & contractDetail (Owner raw-collection detail view & termination guards)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();

  const c1 = await contractWorkspaceService.draftContractFramework(
    {
      supplierId: sup._id,
      status: 'ACTIVE',
      contractCode: 'HDK-TERM-01',
      signedContractDocumentUrl: 'https://files.test/doc.pdf',
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 40, unitPrice: 100000 }],
    },
    accountant._id
  );
  await CashFlowVoucher.create({
    voucherCode: 'PC-TERM-01',
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_PAYMENT',
    paymentReason: 'Tạm ứng cọc',
    recipient: { name: sup.supplierName, recipientType: 'SUPPLIER' },
    amount: 1000000,
    paymentMethod: 'BANK_TRANSFER',
    status: 'PAID',
    supplierId: sup._id,
    contractId: c1._id,
    createdByAccountantId: accountant._id,
  });

  // 1. contractDetail (Owner view)
  const detail = await contractWorkspaceService.contractDetail(String(c1._id));
  assert.equal(detail.code, 'HDK-TERM-01');
  assert.equal(detail.supplier.code, sup.supplierCode);
  assert.equal(detail.items.length, 1);
  assert.equal(detail.plans.length, 1);
  assert.equal(detail.payments.length, 1);
  assert.equal(detail.signedContractDocumentUrl, 'https://files.test/doc.pdf');

  await assert.rejects(() => contractWorkspaceService.contractDetail('not-an-object-id'), (err) => err.statusCode === 400);
  await assert.rejects(() => contractWorkspaceService.contractDetail(String(new mongoose.Types.ObjectId())), (err) => err.statusCode === 404);

  // 2. terminateContract validation guards
  await assert.rejects(
    () => contractWorkspaceService.terminateContract(new mongoose.Types.ObjectId(), { terminationReason: 'Hủy vì trễ hạn' }, accountant._id),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => contractWorkspaceService.terminateContract(c1._id, { terminationReason: 'abc' }, accountant._id),
    (err) => err.statusCode === 400
  );

  // Happy path termination
  const terminated = await contractWorkspaceService.terminateContract(
    c1._id,
    { terminationReason: 'Nhà cung cấp vi phạm tiến độ giao hàng nghiêm trọng' },
    accountant._id
  );
  assert.equal(terminated.status, 'TERMINATED');
  assert.equal(terminated.isAutoTerminated, false);
  assert.equal(terminated.latestInboundPlan.status, 'CANCELLED');
  assert.equal((await Supplier.findById(sup._id)).totalPayableDebt, 0);

  // Already TERMINATED -> 400
  await assert.rejects(
    () => contractWorkspaceService.terminateContract(c1._id, { terminationReason: 'Chấm dứt lại' }, accountant._id),
    (err) => err.statusCode === 400
  );

  // SUPERSEDED contract -> 400
  const supC = await SupplierContract.create({
    contractCode: 'HDK-SUPER-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'SUPERSEDED',
    versionNumber: 1,
    totalContractAmount: 1000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: 100000 }],
  });
  await assert.rejects(
    () => contractWorkspaceService.terminateContract(supC._id, { terminationReason: 'Thử hủy bản cũ' }, accountant._id),
    (err) => err.statusCode === 400
  );
});

// ============================================================================
// 2. SUPPLIER CONTRACTS — INBOUND PLANNING SERVICE (Tests 6 - 8)
// ============================================================================

test('[N][A][B] inboundPlanning: scheduleInboundPlan, listInboundPlans, getInboundPlanById & getContractInboundSummary', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();
  const otherMat = await seedRawMaterial();

  const activeContract = await SupplierContract.create({
    contractCode: 'HDK-PLAN-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, materialCodeSnapshot: fabric.materialCode, materialNameSnapshot: fabric.materialName, unitSnapshot: 'METER', contractedQty: 100, unitPrice: 100000 }],
  });
  const draftContract = await SupplierContract.create({
    contractCode: 'HDK-PLAN-DRAFT',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'DRAFT_FRAMEWORK',
    totalContractAmount: 5000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 50, unitPrice: 100000 }],
  });

  // Abnormal guards
  await assert.rejects(
    () => inboundPlanningService.scheduleInboundPlan({ contractId: new mongoose.Types.ObjectId() }, accountant._id),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => inboundPlanningService.scheduleInboundPlan({ contractId: draftContract._id }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () =>
      inboundPlanningService.scheduleInboundPlan(
        { contractId: activeContract._id, expectedItems: [{ rawMaterialId: otherMat._id, plannedQty: 10 }] },
        accountant._id
      ),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () =>
      inboundPlanningService.scheduleInboundPlan(
        { contractId: activeContract._id, expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 150 }] },
        accountant._id
      ),
    (err) => err.statusCode === 400
  );

  // Happy path: multi-batch with a 0-qty batch pruned + rollDetails merged across 2 active batches
  const plan = await inboundPlanningService.scheduleInboundPlan({
    contractId: activeContract._id,
    planCode: 'KH-CUSTOM-001',
    batches: [
      {
        batchTitle: 'Đợt 1/3: Giao vải',
        scheduledDeliveryDate: new Date(Date.now() + 3 * 86400000),
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 40, rollDetails: [{ rollCode: 'R1', lengthMeters: 40 }] }],
      },
      {
        batchTitle: 'Đợt 2/3: Giao vải tiếp',
        scheduledDeliveryDate: new Date(Date.now() + 7 * 86400000),
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 40, selectedRolls: [{ rollCode: 'R2', lengthMeters: 40 }] }],
      },
      {
        batchTitle: 'Đợt 3/3: Trống',
        scheduledDeliveryDate: new Date(Date.now() + 12 * 86400000),
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 0 }],
      },
    ],
  });
  assert.equal(plan.planCode, 'KH-CUSTOM-001');
  assert.equal(plan.batches.length, 2);
  assert.equal(plan.expectedItems[0].plannedQty, 80);
  assert.equal(plan.expectedItems[0].rollDetails.length, 2);

  // Rule: 1 active plan per contract
  await assert.rejects(
    () => inboundPlanningService.scheduleInboundPlan({ contractId: activeContract._id, expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 20 }] }, accountant._id),
    (err) => err.statusCode === 400
  );

  // Schedule a root-expectedItems-only plan on a second contract + test duplicate planCode (409)
  const activeContract2 = await SupplierContract.create({
    contractCode: 'HDK-PLAN-02',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 5000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 50, unitPrice: 100000 }],
  });
  await assert.rejects(
    () =>
      inboundPlanningService.scheduleInboundPlan(
        { contractId: activeContract2._id, planCode: 'KH-CUSTOM-001', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
        accountant._id
      ),
    (err) => err.statusCode === 409
  );
  const plan2 = await inboundPlanningService.scheduleInboundPlan(
    { contractId: activeContract2._id, expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
    accountant._id
  );
  assert.equal(plan2.totalBatches, 1);

  // listInboundPlans, getInboundPlanById, getContractInboundSummary
  const filtered = await inboundPlanningService.listInboundPlans({
    contractId: activeContract._id,
    supplierId: sup._id,
    status: 'SCHEDULED',
    search: 'KH-CUSTOM',
  });
  assert.equal(filtered.length, 1);
  const fetched = await inboundPlanningService.getInboundPlanById(plan._id);
  assert.equal(fetched.planCode, 'KH-CUSTOM-001');

  const summary = await inboundPlanningService.getContractInboundSummary(activeContract._id);
  assert.equal(summary.materialSummaries[0].totalScheduledQty, 80);
  assert.equal(summary.materialSummaries[0].remainingQty, 20);
  assert.equal(summary.materialSummaries[0].scheduledPercentage, 80);

  await assert.rejects(() => inboundPlanningService.getInboundPlanById(new mongoose.Types.ObjectId()), (err) => err.statusCode === 404);
  await assert.rejects(() => inboundPlanningService.getContractInboundSummary(new mongoose.Types.ObjectId()), (err) => err.statusCode === 404);
});

test('[N][A] inboundPlanning: updateInboundPlanStatus, amendInboundPlanVersion & getInboundPlanVersions', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();
  const otherMat = await seedRawMaterial();

  const contract = await SupplierContract.create({
    contractCode: 'HDK-AMEND-P1',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 100000 }],
  });

  const v1 = await inboundPlanningService.scheduleInboundPlan(
    { contractId: contract._id, planCode: 'KH-AMEND-01', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 100 }] },
    accountant._id
  );

  // 1. updateInboundPlanStatus
  const updated = await inboundPlanningService.updateInboundPlanStatus(v1._id, {
    status: 'SCHEDULED',
    scheduledDeliveryDate: new Date(Date.now() + 5 * 86400000),
    physicalContractPhotos: ['https://cdn.test/photo1.jpg'],
    notes: 'Đã xác nhận lại ngày giao',
  });
  assert.equal(updated.notes, 'Đã xác nhận lại ngày giao');
  assert.equal(updated.physicalContractPhotos.length, 1);

  // 2. amendInboundPlanVersion to v2 (with multi-batch + pruning) and v3 (expectedItems-only)
  const v2 = await inboundPlanningService.amendInboundPlanVersion(
    v1._id,
    {
      amendmentReason: 'Chia lại 2 đợt giao',
      batches: [
        { batchTitle: 'Đợt 1/3: Giao sớm', scheduledDeliveryDate: new Date(Date.now() + 4 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 60, rollDetails: [{ rollCode: 'R1', lengthMeters: 60 }] }] },
        { batchTitle: 'Đợt 2/3: Giao sau', scheduledDeliveryDate: new Date(Date.now() + 8 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 40, selectedRolls: [{ rollCode: 'R2', lengthMeters: 40 }] }] },
        { batchTitle: 'Đợt 3/3: Rỗng', scheduledDeliveryDate: new Date(Date.now() + 10 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 0 }] },
      ],
    },
    accountant._id
  );
  assert.equal(v2.versionNumber, 2);
  assert.equal(v2.planCode, 'KH-AMEND-01-V2');
  assert.equal(v2.batches.length, 2);
  assert.equal((await MaterialInboundPlan.findById(v1._id)).status, 'RESOLVED_SUPERSEDED');

  const v3 = await inboundPlanningService.amendInboundPlanVersion(
    v2._id,
    {
      amendmentReason: 'Gộp lại 1 đợt duy nhất',
      expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 90 }],
    },
    accountant._id
  );
  assert.equal(v3.versionNumber, 3);
  assert.equal(v3.planCode, 'KH-AMEND-01-V3');

  // 3. getInboundPlanVersions on active v3 succeeds; on superseded v1 throws 409
  const history = await inboundPlanningService.getInboundPlanVersions(v3._id);
  assert.equal(history.length, 3);
  await assert.rejects(() => inboundPlanningService.getInboundPlanVersions(v1._id), (err) => err.statusCode === 409);
  await assert.rejects(() => inboundPlanningService.getInboundPlanVersions(new mongoose.Types.ObjectId()), (err) => err.statusCode === 404);

  // 4. Guards on updateInboundPlanStatus & amendInboundPlanVersion
  await assert.rejects(() => inboundPlanningService.updateInboundPlanStatus(v1._id, { notes: 'x' }), (err) => err.statusCode === 409);
  await assert.rejects(() => inboundPlanningService.updateInboundPlanStatus(new mongoose.Types.ObjectId(), { notes: 'x' }), (err) => err.statusCode === 404);
  await assert.rejects(() => inboundPlanningService.amendInboundPlanVersion(new mongoose.Types.ObjectId(), {}, accountant._id), (err) => err.statusCode === 404);
  await assert.rejects(
    () => inboundPlanningService.amendInboundPlanVersion(v3._id, { expectedItems: [{ rawMaterialId: otherMat._id, plannedQty: 10 }] }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => inboundPlanningService.amendInboundPlanVersion(v3._id, { expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 200 }] }, accountant._id),
    (err) => err.statusCode === 400
  );
  await SupplierContract.findByIdAndUpdate(contract._id, { status: 'TERMINATED' });
  await assert.rejects(
    () => inboundPlanningService.amendInboundPlanVersion(v3._id, { expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] }, accountant._id),
    (err) => err.statusCode === 400
  );
});

test('[N][A] inboundPlanning: recordTechnicianVerification & reportDeviationToOwner', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const tech = await createUser('GARMENT_TECHNICIAN');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();

  const contract = await SupplierContract.create({
    contractCode: 'HDK-TECH-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 5000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 50000 }],
  });

  const plan = await inboundPlanningService.scheduleInboundPlan(
    {
      contractId: contract._id,
      batches: [
        { batchTitle: 'Đợt 1', scheduledDeliveryDate: new Date(), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
        { batchTitle: 'Đợt 2', scheduledDeliveryDate: new Date(Date.now() + 5 * 86400000), expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 50 }] },
      ],
    },
    accountant._id
  );

  // 1. Batch 1 verified MATCHED (with fallback user lookup)
  const matched = await inboundPlanningService.recordTechnicianVerification(plan._id, {
    batchNumber: 1,
    isMatchedWithPlan: true,
    evidenceImages: ['https://cdn.test/ok.jpg'],
  });
  assert.equal(matched.status, 'VERIFIED_MATCHED');
  assert.equal(matched.batches[0].deliveryComplianceStatus, 'MATCHED');
  assert.equal(matched.deviationResolution.status, 'NONE');

  // 2. Batch 2 verified MISMATCHED -> DEVIATION_REPORTED + UNRESOLVED
  const mismatched = await inboundPlanningService.recordTechnicianVerification(
    plan._id,
    {
      batchNumber: 2,
      isMatchedWithPlan: false,
      deviationSummary: 'Thiếu 15 mét vải và lệch màu nhuộm',
      evidenceImages: ['https://cdn.test/err.jpg'],
    },
    tech._id
  );
  assert.equal(mismatched.status, 'DEVIATION_REPORTED');
  assert.equal(mismatched.batches[1].deliveryComplianceStatus, 'MISMATCHED');
  assert.equal(mismatched.deviationResolution.status, 'UNRESOLVED');

  // 3. reportDeviationToOwner -> sets reportedToOwner + creates OWNER notification
  const reported = await inboundPlanningService.reportDeviationToOwner(plan._id, accountant._id, 'Đề nghị chủ cửa hàng phê duyệt hướng phạt');
  assert.equal(reported.reportedToOwner.isReported, true);
  assert.equal(reported.reportedToOwner.reportNotes, 'Đề nghị chủ cửa hàng phê duyệt hướng phạt');
  const notifCount = await Notification.countDocuments({ type: 'CONTRACT_DEVIATION', recipientRole: 'OWNER' });
  assert.equal(notifCount, 1);

  // 4. Guards: 404 & 409 on CANCELLED plan
  await MaterialInboundPlan.findByIdAndUpdate(plan._id, { status: 'CANCELLED' });
  await assert.rejects(() => inboundPlanningService.recordTechnicianVerification(plan._id, { isMatchedWithPlan: true }, tech._id), (err) => err.statusCode === 409);
  await assert.rejects(() => inboundPlanningService.reportDeviationToOwner(plan._id, accountant._id, 'note'), (err) => err.statusCode === 409);
  await assert.rejects(() => inboundPlanningService.recordTechnicianVerification(new mongoose.Types.ObjectId(), { isMatchedWithPlan: true }, tech._id), (err) => err.statusCode === 404);
  await assert.rejects(() => inboundPlanningService.reportDeviationToOwner(new mongoose.Types.ObjectId(), accountant._id, 'note'), (err) => err.statusCode === 404);
});

// ============================================================================
// 3. SUPPLIER CONTRACTS — DEVIATION RESOLUTION SERVICE (Tests 9 - 10)
// ============================================================================

test('[N][A] deviationResolution: listContractDeviations (ALL/UNRESOLVED/RESOLVED) & standard resolveContractDeviation with guards', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();
  const contract = await SupplierContract.create({
    contractCode: 'HDK-DEV-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 6000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 60, unitPrice: 100000 }],
  });

  const plan = await MaterialInboundPlan.create({
    planCode: 'KH-DEV-01',
    contractId: contract._id,
    supplierId: sup._id,
    scheduledDeliveryDate: new Date(),
    status: 'DEVIATION_REPORTED',
    deliveryComplianceStatus: 'MISMATCHED',
    createdByAccountantId: accountant._id,
    batches: [
      {
        batchNumber: 1,
        batchTitle: 'Đợt 1',
        scheduledDeliveryDate: new Date(),
        status: 'DEVIATION_REPORTED',
        deliveryComplianceStatus: 'MISMATCHED',
        expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 60 }],
      },
    ],
    deviationResolution: { status: 'UNRESOLVED' },
  });

  assert.equal((await deviationResolutionService.listContractDeviations({ status: 'ALL' })).length, 1);
  assert.equal((await deviationResolutionService.listContractDeviations({ status: 'UNRESOLVED' })).length, 1);
  assert.equal((await deviationResolutionService.listContractDeviations({ status: 'RESOLVED' })).length, 0);

  // Abnormal: 404 & empty notes (400)
  await assert.rejects(
    () => deviationResolutionService.resolveContractDeviation(new mongoose.Types.ObjectId(), { resolutionNotes: 'ok' }, accountant._id),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => deviationResolutionService.resolveContractDeviation(plan._id, { resolutionNotes: '   ' }, accountant._id),
    (err) => err.statusCode === 400
  );

  // Standard resolution with batchNumber (uses fallback accountant resolver when omitted)
  const resolved = await deviationResolutionService.resolveContractDeviation(plan._id, {
    batchNumber: 1,
    actionTaken: 'SUPPLIER_RE_DELIVERY',
    resolutionNotes: 'NCC cam kết giao bù 10m vải lỗi trong 3 ngày',
  });
  assert.equal(resolved.deviationResolution.status, 'RESOLVED');
  assert.equal(resolved.batches[0].deviationResolution.status, 'RESOLVED');

  assert.equal((await deviationResolutionService.listContractDeviations({ status: 'RESOLVED' })).length, 1);
  assert.equal((await deviationResolutionService.listContractDeviations({ status: 'UNRESOLVED' })).length, 0);

  // Duplicate resolution -> 409
  await assert.rejects(
    () => deviationResolutionService.resolveContractDeviation(plan._id, { resolutionNotes: 'Xử lý lại' }, accountant._id),
    (err) => err.statusCode === 409
  );
});

test('[N] deviationResolution: resolveContractDeviation with TERMINATE_CONTRACT terminates contract, cancels batches & recomputes debt', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier({ totalPayableDebt: 15000000 });
  const fabric = await seedRawMaterial();

  const contract1 = await SupplierContract.create({
    contractCode: 'HDK-DEV-TERM-1',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 100000 }],
  });
  await SupplierContract.create({
    contractCode: 'HDK-DEV-KEEP-2',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 5000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 50, unitPrice: 100000 }],
  });

  const plan = await MaterialInboundPlan.create({
    planCode: 'KH-DEV-TERM-01',
    contractId: contract1._id,
    supplierId: sup._id,
    scheduledDeliveryDate: new Date(),
    status: 'DEVIATION_REPORTED',
    deliveryComplianceStatus: 'MISMATCHED',
    createdByAccountantId: accountant._id,
    batches: [
      { batchNumber: 1, scheduledDeliveryDate: new Date(), status: 'DEVIATION_REPORTED', expectedItems: [{ rawMaterialId: fabric._id, plannedQty: 100 }] },
    ],
    deviationResolution: { status: 'UNRESOLVED' },
  });

  const result = await deviationResolutionService.resolveContractDeviation(
    plan._id,
    {
      action: 'TERMINATE_CONTRACT',
      resolutionNotes: 'Chấm dứt hợp đồng do vải lỗi không đạt chuẩn ASTM 4 điểm',
    },
    accountant._id
  );

  assert.equal(result.status, 'CANCELLED');
  assert.equal(result.deviationResolution.actionTaken, 'TERMINATE_CONTRACT');
  assert.equal(result.batches[0].status, 'CANCELLED');
  assert.equal((await SupplierContract.findById(contract1._id)).status, 'TERMINATED');
  assert.equal((await Supplier.findById(sup._id)).totalPayableDebt, 5000000);
});

// ============================================================================
// 4. FINANCIAL INTELLIGENCE — DEBT MANAGEMENT SERVICE (Tests 11 - 13)
// ============================================================================

test('[N][A][B] debtManagement: getSupplierDebtOverview (all 6 aging buckets) & getSupplierDebtLedger', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const fabric = await seedRawMaterial();
  const dayMs = 86400000;
  const now = Date.now();

  const supSettled = await seedSupplier({ supplierCode: 'SUP-SET' });
  const supInTerm = await seedSupplier({ supplierCode: 'SUP-INT' });
  const supDueSoon = await seedSupplier({ supplierCode: 'SUP-SOON' });
  const supOver15 = await seedSupplier({ supplierCode: 'SUP-OV15' });
  const supOver45 = await seedSupplier({ supplierCode: 'SUP-OV45' });
  const supOver75 = await seedSupplier({ supplierCode: 'SUP-OV75' });

  const mkContract = (code, sup, amount, opts = {}) =>
    SupplierContract.create({
      contractCode: code,
      supplierId: sup._id,
      draftedByAccountantId: accountant._id,
      status: 'ACTIVE',
      totalContractAmount: amount,
      contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 10, unitPrice: amount / 10 }],
      ...opts,
    });

  // Settled: 5M contract - 5M paid
  await mkContract('HD-SET', supSettled, 5000000);
  await CashFlowVoucher.create({
    voucherCode: 'PC-SET-1',
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_DEPOSIT',
    paymentReason: 'Đặt cọc 100%',
    recipient: { name: supSettled.supplierName, recipientType: 'SUPPLIER' },
    amount: 5000000,
    status: 'PAID',
    supplierId: supSettled._id,
    createdByAccountantId: accountant._id,
  });

  // In term (due in +20 days via effectiveFrom + creditDays)
  await mkContract('HD-INT', supInTerm, 4000000, {
    effectiveFrom: new Date(now - 10 * dayMs),
    commercialTerms: { paymentCreditDays: 30 },
  });
  // Due soon (due in +3 days via paymentSchedule)
  await mkContract('HD-SOON', supDueSoon, 3000000, {
    commercialTerms: { paymentSchedule: [{ installmentNumber: 1, dueDate: new Date(now + 3 * dayMs), paymentPercent: 100, paymentAmount: 3000000 }] },
  });
  // Overdue 1-30 (15 days overdue)
  await mkContract('HD-OV15', supOver15, 6000000, {
    commercialTerms: { paymentSchedule: [{ installmentNumber: 1, dueDate: new Date(now - 15 * dayMs), paymentPercent: 100, paymentAmount: 6000000 }] },
  });
  await CashFlowVoucher.create({
    voucherCode: 'PC-OV15-1',
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_PAYMENT',
    paymentReason: 'Trả 1 phần',
    recipient: { name: supOver15.supplierName, recipientType: 'SUPPLIER' },
    amount: 1000000,
    status: 'PAID',
    supplierId: supOver15._id,
    createdByAccountantId: accountant._id,
  });
  // Overdue 31-60 (45 days overdue)
  await mkContract('HD-OV45', supOver45, 7000000, {
    commercialTerms: { paymentSchedule: [{ installmentNumber: 1, dueDate: new Date(now - 45 * dayMs), paymentPercent: 100, paymentAmount: 7000000 }] },
  });
  // Overdue > 60 (75 days overdue)
  await mkContract('HD-OV75', supOver75, 2000000, {
    commercialTerms: { paymentSchedule: [{ installmentNumber: 1, dueDate: new Date(now - 75 * dayMs), paymentPercent: 100, paymentAmount: 2000000 }] },
  });

  const overview = await debtManagementService.getSupplierDebtOverview();
  assert.equal(overview.kpis.totalSuppliersCount, 6);
  assert.equal(overview.kpis.suppliersWithDebtCount, 5);
  assert.equal(overview.kpis.totalOverdueDebt, 5000000 + 7000000 + 2000000);
  assert.equal(overview.kpis.totalDueSoonDebt, 3000000);
  assert.equal(overview.kpis.totalInTermDebt, 4000000);

  const byCode = new Map(overview.suppliers.map((s) => [s.supplierCode, s]));
  assert.equal(byCode.get('SUP-SET').agingCategory, 'SETTLED');
  assert.equal(byCode.get('SUP-INT').agingCategory, 'IN_TERM');
  assert.equal(byCode.get('SUP-SOON').agingCategory, 'DUE_SOON');
  assert.equal(byCode.get('SUP-OV15').agingCategory, 'OVERDUE_1_30');
  assert.equal(byCode.get('SUP-OV45').agingCategory, 'OVERDUE_31_60');
  assert.equal(byCode.get('SUP-OV75').agingCategory, 'OVERDUE_OVER_60');
  // Overdue sorted first, largest overdue debt first
  assert.equal(overview.suppliers[0].supplierCode, 'SUP-OV45');

  // Ledger test
  const ledger = await debtManagementService.getSupplierDebtLedger(supOver15._id);
  assert.equal(ledger.summary.totalContractedAmount, 6000000);
  assert.equal(ledger.summary.totalPaidAmount, 1000000);
  assert.equal(ledger.summary.closingBalance, 5000000);
  assert.equal(ledger.ledgerEntries.length, 2);

  await assert.rejects(() => debtManagementService.getSupplierDebtLedger(new mongoose.Types.ObjectId()), (err) => err.statusCode === 404);
});

test('[N][A] debtManagement: getCarrierDebtOverview & updateCarrierConfig (COD netting, ARA_STORE fault, exchange order & return fee)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const seller = await createUser('SELLER');
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku();

  const carrier = await ShippingCarrier.create({ carrierCode: 'GHN', carrierName: 'Giao Hàng Nhanh', baseShippingFee: 20000 });
  await SystemSetting.create({ settingKey: 'GLOBAL_CONFIG', returnInboundShippingFee: 20000 });

  // Delivered normal COD (500k)
  const ordDelivered = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { status: 'DELIVERED', financialSummary: { expectedCodAmount: 500000 } } });
  // Delivered with ARA_STORE fault -> uses actualCodAmount (420k)
  await seedSalesOrder({
    seller,
    customer,
    sku,
    carrier,
    overrides: {
      status: 'DELIVERED',
      codReconciliationStatus: 'RESOLVED',
      financialSummary: { expectedCodAmount: 500000, actualCodAmount: 420000, resolvedFaultParty: 'ARA_STORE' },
    },
  });
  // Delivered EXCHANGE_ORDER -> customer pays outbound shipping, excluded from shop shipping fee
  await seedSalesOrder({
    seller,
    customer,
    sku,
    carrier,
    overrides: { orderType: 'EXCHANGE_ORDER', status: 'DELIVERED', financialSummary: { expectedCodAmount: 100000 } },
  });
  // Returned order -> adds shipping fee, no COD collected
  await seedSalesOrder({
    seller,
    customer,
    sku,
    carrier,
    overrides: { status: 'RETURNED', codReconciliationStatus: 'RED_FLAG_DISCREPANCY', financialSummary: { expectedCodAmount: 300000 } },
  });
  // In-transit order -> adds pendingCod & shippingFee
  await seedSalesOrder({
    seller,
    customer,
    sku,
    carrier,
    overrides: { status: 'HANDED_OVER_CARRIER', financialSummary: { expectedCodAmount: 250000 } },
  });
  // Other status (PENDING)
  await seedSalesOrder({ seller, customer, sku, carrier, overrides: { status: 'PENDING', financialSummary: { expectedCodAmount: 150000 } } });

  // ReturnRequest adds 1 * 20,000 returnInboundShippingFee
  await ReturnRequest.create({
    rmaCode: 'RMA-001',
    originalOrderId: ordDelivered._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    status: 'REQUESTED',
  });

  // Reconciliation batch + item
  const batch = await CodReconciliationBatch.create({
    batchCode: 'BATCH-DEBT-01',
    carrierId: carrier._id,
    uploadedByAccountantId: accountant._id,
    statementFileUrl: 'API',
    status: 'COMPLETED',
    totalWaybillsCount: 1,
    matchedCount: 1,
  });
  await CodReconciliationItem.create({
    batchId: batch._id,
    carrierId: carrier._id,
    waybillCode: ordDelivered.warehouseFulfillment.waybillCode,
    salesOrderId: ordDelivered._id,
    orderCode: ordDelivered.orderCode,
    systemExpectedCod: 500000,
    carrierReportedCod: 500000,
    varianceAmount: 0,
    isRedFlag: false,
    redFlagReason: 'NONE',
  });

  // Settled voucher & order for settlementHistory
  const settledVoucher = await CashFlowVoucher.create({
    voucherCode: 'PT-COD-HIST-1',
    flowType: 'CASH_IN',
    category: 'CARRIER_COD_PAYOUT',
    paymentReason: 'Tất toán kỳ trước',
    recipient: { name: 'GHN', recipientType: 'CARRIER' },
    amount: 300000,
    status: 'PAID',
    createdByAccountantId: accountant._id,
  });
  await seedSalesOrder({
    seller,
    customer,
    sku,
    carrier,
    overrides: {
      status: 'DELIVERED',
      isCodSettled: true,
      isShippingFeeSettled: true,
      codSettlementVoucherId: settledVoucher._id,
      financialSummary: { expectedCodAmount: 300000 },
    },
  });

  const overview = await debtManagementService.getCarrierDebtOverview();
  // Unsettled DELIVERED COD = 500k + 420k + 100k = 1,020,000
  assert.equal(overview.metrics.totalCodCollected, 1020000);
  assert.equal(overview.metrics.totalPendingCod, 250000);
  // Shipping fee: 1 return (20k) + ordDelivered (20k) + araStoreOrder (20k) + returned (20k) + inTransit (20k) = 100,000
  assert.equal(overview.metrics.totalShippingFee, 100000);
  assert.equal(overview.metrics.carrierDebtToShop, 920000);
  assert.equal(overview.metrics.redFlagDiscrepancyCount, 1);
  assert.equal(overview.recentBatches[0].items.length, 1);
  assert.equal(overview.settlementHistory[0].settledOrdersCount, 1);

  // updateCarrierConfig: negative -> 400; valid + updateExistingOrders -> updates carrier and orders
  await assert.rejects(() => debtManagementService.updateCarrierConfig({ baseShippingFee: -100 }), (err) => err.statusCode === 400);
  const updatedCarrier = await debtManagementService.updateCarrierConfig({ baseShippingFee: 22000, updateExistingOrders: true });
  assert.equal(updatedCarrier.baseShippingFee, 22000);
  const refreshedOrd = await SalesOrder.findById(ordDelivered._id);
  assert.equal(refreshedOrd.financialSummary.shippingFee, 22000);
});

test('[N][A] debtManagement: settleCarrierCodPayment & settleCarrierShippingFeePayment (validation & happy paths)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const seller = await createUser('SELLER');
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku();
  const carrier = await ShippingCarrier.create({ carrierCode: 'GHN', carrierName: 'Giao Hàng Nhanh' });

  const o1 = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { status: 'DELIVERED', financialSummary: { expectedCodAmount: 400000 } } });
  const o2 = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { status: 'RETURNED', financialSummary: { expectedCodAmount: 200000 } } });

  // Validation errors for settleCarrierCodPayment
  await assert.rejects(() => debtManagementService.settleCarrierCodPayment({ amount: 0, transactionReference: 'TX1' }, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(() => debtManagementService.settleCarrierCodPayment({ amount: 100000, transactionReference: '' }, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(
    () => debtManagementService.settleCarrierCodPayment({ amount: 100000, transactionReference: 'TX1', paymentMethod: 'BANK_TRANSFER', bankInfo: {} }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => debtManagementService.settleCarrierCodPayment({ amount: 100000, transactionReference: 'TX1', paymentMethod: 'BANK_TRANSFER', bankInfo: { bankName: 'MB', accountNo: 'ABC' } }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => debtManagementService.settleCarrierCodPayment({ amount: 100000, transactionReference: 'TX1', paymentMethod: 'CASH', bankInfo: { accountNo: '000000' } }, accountant._id),
    (err) => err.statusCode === 400
  );

  // Happy path settleCarrierCodPayment
  const codSettled = await debtManagementService.settleCarrierCodPayment(
    {
      amount: 381000,
      paymentMethod: 'BANK_TRANSFER',
      bankInfo: { bankName: 'MB Bank', accountNo: '0987654321', accountHolder: 'ARA STORE' },
      transactionReference: 'FT2612130001',
      notes: 'Tất toán COD tuần 1',
    },
    accountant._id
  );
  assert.equal(codSettled.voucher.flowType, 'CASH_IN');
  assert.equal(codSettled.settledOrdersCount, 1);
  assert.equal((await SalesOrder.findById(o1._id)).isCodSettled, true);

  // Validation errors for settleCarrierShippingFeePayment
  await assert.rejects(() => debtManagementService.settleCarrierShippingFeePayment({ amount: -1, transactionReference: 'TX2' }, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(() => debtManagementService.settleCarrierShippingFeePayment({ amount: 50000 }, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(
    () => debtManagementService.settleCarrierShippingFeePayment({ amount: 50000, transactionReference: 'TX2', paymentMethod: 'BANK_TRANSFER', bankInfo: {} }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => debtManagementService.settleCarrierShippingFeePayment({ amount: 50000, transactionReference: 'TX2', paymentMethod: 'BANK_TRANSFER', bankInfo: { bankName: 'VPBank', accountNo: '123' } }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => debtManagementService.settleCarrierShippingFeePayment({ amount: 50000, transactionReference: 'TX2', paymentMethod: 'BANK_TRANSFER', bankInfo: { bankName: 'VPBank', accountNo: '1234567890' } }, accountant._id),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => debtManagementService.settleCarrierShippingFeePayment({ amount: 50000, transactionReference: 'TX2', paymentMethod: 'CASH', bankInfo: { accountNo: 'ABC' } }, accountant._id),
    (err) => err.statusCode === 400
  );

  // Happy path settleCarrierShippingFeePayment
  const shipSettled = await debtManagementService.settleCarrierShippingFeePayment(
    {
      amount: 19000,
      paymentMethod: 'BANK_TRANSFER',
      bankInfo: { bankName: 'VPBank', accountNo: '1234567890', accountHolder: 'GHN JSC' },
      transactionReference: 'FT2612130002',
    },
    accountant._id
  );
  assert.equal(shipSettled.voucher.flowType, 'CASH_OUT');
  assert.equal(shipSettled.settledOrdersCount, 1);
  assert.equal((await SalesOrder.findById(o2._id)).isShippingFeeSettled, true);
});

// ============================================================================
// 5. FINANCIAL INTELLIGENCE — ACCOUNTS PAYABLE SERVICE (Tests 14 - 15)
// ============================================================================

test('[N][A][B] accountsPayable: getExpenseCategories, createPaymentVoucher (supplier/refund/CASH_IN + guards), listPaymentVouchers & getPaymentVoucherById', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const seller = await createUser('SELLER');
  const sup = await seedSupplier({ totalPayableDebt: 10000000 });
  const supOther = await seedSupplier();
  const fabric = await seedRawMaterial();
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku();
  const order = await seedSalesOrder({ seller, customer, sku });

  const categories = await accountsPayableService.getExpenseCategories();
  assert.ok(categories.length >= 8);

  const contract = await SupplierContract.create({
    contractCode: 'HDK-AP-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 10000000,
    totalPaidAmount: 0,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 100, unitPrice: 100000 }],
  });
  const terminatedContract = await SupplierContract.create({
    contractCode: 'HDK-AP-TERM',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'TERMINATED',
    totalContractAmount: 5000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 50, unitPrice: 100000 }],
  });

  // 1. Supplier validation guards
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'SUPPLIER_PAYMENT', supplierId: new mongoose.Types.ObjectId(), amount: 100000, paymentReason: 'Test', recipient: { name: 'A' } }),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'SUPPLIER_PAYMENT', supplierId: sup._id, contractId: new mongoose.Types.ObjectId(), amount: 100000, paymentReason: 'Test', recipient: { name: 'A' } }),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'SUPPLIER_PAYMENT', supplierId: supOther._id, contractId: contract._id, amount: 100000, paymentReason: 'Test', recipient: { name: 'A' } }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'SUPPLIER_PAYMENT', supplierId: sup._id, contractId: terminatedContract._id, amount: 100000, paymentReason: 'Test', recipient: { name: 'A' } }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'SUPPLIER_PAYMENT', supplierId: sup._id, contractId: contract._id, amount: 15000000, paymentReason: 'Over debt', recipient: { name: 'A' } }),
    (err) => err.statusCode === 400
  );

  // 2. Direct PAID supplier voucher -> immediate sync on contract.totalPaidAmount & supplier.totalPayableDebt
  const paidVoucher = await accountsPayableService.createPaymentVoucher(
    {
      category: 'SUPPLIER_PAYMENT',
      supplierId: sup._id,
      contractId: contract._id,
      installmentNumber: 1,
      installmentLabel: 'Đợt 1 (40%)',
      amount: 4000000,
      paymentMethod: 'BANK_TRANSFER',
      bankInfo: { bankName: 'VCB', accountNo: '12345678', accountHolder: 'SUP' },
      paymentReason: 'Thanh toán đợt 1 HĐ AP',
      recipient: { name: sup.supplierName, recipientType: 'SUPPLIER' },
      supportingDocuments: [{ name: 'UNC.pdf', url: 'https://cdn.test/unc.pdf', fileSize: 1024, mimeType: 'application/pdf' }],
      status: 'PAID',
    },
    accountant._id
  );
  assert.equal(paidVoucher.status, 'PAID');
  assert.ok(paidVoucher.voucherCode.startsWith('PC-'));
  assert.equal((await SupplierContract.findById(contract._id)).totalPaidAmount, 4000000);
  assert.equal((await Supplier.findById(sup._id)).totalPayableDebt, 6000000);

  // Duplicate installment guard
  await assert.rejects(
    () =>
      accountsPayableService.createPaymentVoucher(
        {
          category: 'SUPPLIER_PAYMENT',
          supplierId: sup._id,
          contractId: contract._id,
          installmentNumbers: [1, 2],
          amount: 2000000,
          paymentReason: 'Trùng đợt 1',
          recipient: { name: sup.supplierName },
        },
        accountant._id
      ),
    (err) => err.statusCode === 400
  );

  // 3. Customer refund anti-over-refund & guards
  const rmaZero = await ReturnRequest.create({
    rmaCode: 'RMA-ZERO',
    originalOrderId: order._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    financialAccounting: { finalNetRefundOrCollect: 0 },
  });
  const rmaValid = await ReturnRequest.create({
    rmaCode: 'RMA-OK',
    originalOrderId: order._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    financialAccounting: { finalNetRefundOrCollect: 250000 },
  });

  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'CUSTOMER_REFUND', returnRequestId: new mongoose.Types.ObjectId(), amount: 100000, paymentReason: 'Hoàn', recipient: { name: 'KH' } }),
    (err) => err.statusCode === 404
  );
  await assert.rejects(
    () => accountsPayableService.createPaymentVoucher({ category: 'CUSTOMER_REFUND', returnRequestId: rmaZero._id, amount: 100000, paymentReason: 'Hoàn', recipient: { name: 'KH' } }),
    (err) => err.statusCode === 400
  );
  const refundVoucher = await accountsPayableService.createPaymentVoucher({
    category: 'CUSTOMER_REFUND',
    returnRequestId: rmaValid._id,
    amount: 200000,
    paymentMethod: 'CASH',
    paymentReason: 'Hoàn tiền đợt 1 cho khách',
    recipient: { name: customer.fullName, recipientType: 'CUSTOMER' },
  });
  assert.equal(refundVoucher.status, 'CONFIRMED');
  // Over-refund guard (200k + 100k > 250k)
  await assert.rejects(
    () =>
      accountsPayableService.createPaymentVoucher({
        category: 'CUSTOMER_REFUND',
        returnRequestId: rmaValid._id,
        amount: 100000,
        paymentReason: 'Hoàn vượt mức',
        recipient: { name: customer.fullName },
      }),
    (err) => err.statusCode === 400
  );

  // 4. CASH_IN receipt (SURCHARGE_REVENUE -> PT-...)
  const receipt = await accountsPayableService.createPaymentVoucher({
    category: 'SURCHARGE_REVENUE',
    amount: 50000,
    paymentMethod: 'CASH',
    paymentReason: 'Thu phụ phí đổi hàng 10%',
    recipient: { name: customer.fullName },
  });
  assert.equal(receipt.flowType, 'CASH_IN');
  assert.ok(receipt.voucherCode.startsWith('PT-'));

  // 5. listPaymentVouchers filters & getPaymentVoucherById 404
  const todayIso = new Date().toISOString().slice(0, 10);
  const filtered = await accountsPayableService.listPaymentVouchers({
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_PAYMENT',
    status: 'PAID',
    paymentMethod: 'BANK_TRANSFER',
    supplierId: sup._id,
    startDate: todayIso,
    endDate: todayIso,
    search: 'đợt 1',
  });
  assert.equal(filtered.length, 1);
  await assert.rejects(() => accountsPayableService.getPaymentVoucherById(new mongoose.Types.ObjectId()), (err) => err.statusCode === 404);
});

test('[N][A] accountsPayable: updatePaymentVoucher, confirmPaymentVoucher, executePayment & cancelPaymentVoucher lifecycle', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier({ totalPayableDebt: 8000000 });
  const fabric = await seedRawMaterial();
  const contract = await SupplierContract.create({
    contractCode: 'HDK-LIFE-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 8000000,
    totalPaidAmount: 0,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 80, unitPrice: 100000 }],
  });

  // 1. Create DRAFT -> updatePaymentVoucher -> confirmPaymentVoucher -> executePayment
  const draft = await accountsPayableService.createPaymentVoucher(
    {
      category: 'SUPPLIER_PAYMENT',
      supplierId: sup._id,
      contractId: contract._id,
      amount: 2000000,
      paymentMethod: 'CASH',
      paymentReason: 'Nháp chi đợt 1',
      recipient: { name: sup.supplierName },
      status: 'DRAFT',
    },
    accountant._id
  );

  const edited = await accountsPayableService.updatePaymentVoucher(
    draft._id,
    {
      amount: 3000000,
      paymentMethod: 'BANK_TRANSFER',
      paymentReason: 'Chi đợt 1 sau điều chỉnh',
      recipient: { name: sup.supplierName, phone: '0909000111' },
      bankInfo: { bankName: 'ACB', accountNo: '99887766', accountHolder: 'NCC' },
      installmentNumber: 1,
      installmentNumbers: [1],
      installmentLabel: 'Đợt 1',
      supportingDocuments: [{ name: 'hd.pdf', url: 'https://cdn.test/hd.pdf' }],
      notes: 'Đã kiểm tra chứng từ',
    },
    accountant._id
  );
  assert.equal(edited.amount, 3000000);
  assert.equal(edited.bankInfo.bankName, 'ACB');

  const confirmed = await accountsPayableService.confirmPaymentVoucher(draft._id, accountant._id);
  assert.equal(confirmed.status, 'CONFIRMED');

  // Cannot update or re-confirm CONFIRMED voucher
  await assert.rejects(() => accountsPayableService.updatePaymentVoucher(draft._id, { amount: 1 }, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(() => accountsPayableService.confirmPaymentVoucher(draft._id, accountant._id), (err) => err.statusCode === 400);

  // Execute payment -> PAID + sync contract & supplier debt
  const paid = await accountsPayableService.executePayment(draft._id, { transactionReference: 'REF-LIFE-01' }, accountant._id);
  assert.equal(paid.status, 'PAID');
  assert.equal(paid.transactionReference, 'REF-LIFE-01');
  assert.equal((await SupplierContract.findById(contract._id)).totalPaidAmount, 3000000);
  assert.equal((await Supplier.findById(sup._id)).totalPayableDebt, 5000000);

  // Cannot re-pay or cancel PAID voucher
  await assert.rejects(() => accountsPayableService.executePayment(draft._id, {}, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(() => accountsPayableService.cancelPaymentVoucher(draft._id, {}, accountant._id), (err) => err.statusCode === 400);

  // 2. Cancel workflow + guards on CANCELLED voucher + 404s
  const draft2 = await accountsPayableService.createPaymentVoucher(
    { category: 'OPERATING_EXPENSE', amount: 500000, paymentReason: 'Mua băng dính', recipient: { name: 'VPP A' }, status: 'DRAFT' },
    accountant._id
  );
  const cancelled = await accountsPayableService.cancelPaymentVoucher(draft2._id, { cancellationReason: 'Nhập sai số tiền' }, accountant._id);
  assert.equal(cancelled.status, 'CANCELLED');
  await assert.rejects(() => accountsPayableService.cancelPaymentVoucher(draft2._id, {}, accountant._id), (err) => err.statusCode === 400);
  await assert.rejects(() => accountsPayableService.executePayment(draft2._id, {}, accountant._id), (err) => err.statusCode === 400);

  const missingId = new mongoose.Types.ObjectId();
  await assert.rejects(() => accountsPayableService.updatePaymentVoucher(missingId, {}, accountant._id), (err) => err.statusCode === 404);
  await assert.rejects(() => accountsPayableService.confirmPaymentVoucher(missingId, accountant._id), (err) => err.statusCode === 404);
  await assert.rejects(() => accountsPayableService.executePayment(missingId, {}, accountant._id), (err) => err.statusCode === 404);
  await assert.rejects(() => accountsPayableService.cancelPaymentVoucher(missingId, {}, accountant._id), (err) => err.statusCode === 404);
});

// ============================================================================
// 6. FINANCIAL INTELLIGENCE — DIRECT INBOUND PAYMENT SERVICE (Tests 16 - 17)
// ============================================================================

test('[N][A][B] directInboundPayment: listDirectInboundPaymentRequests & approveDirectInboundPayment with guards', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const manager = await createUser('WAREHOUSE_MANAGER');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial();

  const directTicket = await MaterialTicket.create({
    ticketCode: 'PN-DIR-001',
    ticketType: 'INBOUND_FROM_SUPPLIER',
    receiptSource: 'DIRECT',
    purchaseSourceName: 'Chợ Ninh Hiệp',
    supplierId: sup._id,
    createdByManagerId: manager._id,
    createdByUserId: manager._id,
    totalDirectAmount: 1850000,
    directPaymentStatus: 'PENDING_ACCOUNTANT',
    invoiceImages: [{ url: 'https://cdn.test/inv1.jpg', fileName: 'hoa-don.jpg' }],
    receiptLines: [{ rawMaterialId: fabric._id, actualQty: 20, acceptedQty: 20, unitCost: 92500 }],
  });
  const planTicket = await MaterialTicket.create({
    ticketCode: 'PN-PLAN-001',
    ticketType: 'INBOUND_FROM_PLAN',
    receiptSource: 'PLAN',
    createdByManagerId: manager._id,
  });
  const zeroTicket = await MaterialTicket.create({
    ticketCode: 'PN-ZERO-001',
    ticketType: 'INBOUND_FROM_SUPPLIER',
    receiptSource: 'DIRECT',
    createdByManagerId: manager._id,
    totalDirectAmount: 0,
    directPaymentStatus: 'PENDING_ACCOUNTANT',
  });

  // List with filters
  const listed = await directInboundPaymentService.listDirectInboundPaymentRequests({ status: 'PENDING_ACCOUNTANT', search: 'Ninh Hiệp' });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].ticketCode, 'PN-DIR-001');

  // Validation guards
  await assert.rejects(() => directInboundPaymentService.approveDirectInboundPayment('bad-id', {}, accountant), (err) => err.statusCode === 400);
  await assert.rejects(() => directInboundPaymentService.approveDirectInboundPayment(directTicket._id, { paymentMethod: 'CRYPTO' }, accountant), (err) => err.statusCode === 400);
  await assert.rejects(() => directInboundPaymentService.approveDirectInboundPayment(planTicket._id, {}, accountant), (err) => err.statusCode === 404);
  await assert.rejects(() => directInboundPaymentService.approveDirectInboundPayment(zeroTicket._id, {}, accountant), (err) => err.statusCode === 400);
  await assert.rejects(
    () =>
      directInboundPaymentService.approveDirectInboundPayment(
        directTicket._id,
        { paymentProofImages: [{ url: 'ftp://invalid.url/img.jpg' }] },
        accountant
      ),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () =>
      directInboundPaymentService.approveDirectInboundPayment(
        directTicket._id,
        { paymentProofImages: [{ url: `data:image/png;base64,${'A'.repeat(5 * 1024 * 1024 + 10)}` }] },
        accountant
      ),
    (err) => err.statusCode === 400
  );

  // Happy path approval
  const { ticket, voucher } = await directInboundPaymentService.approveDirectInboundPayment(
    directTicket._id,
    {
      paymentMethod: 'BANK_TRANSFER',
      transactionReference: 'FT-DIR-01',
      note: 'Đã chi mua vải mẫu gấp',
      paymentProofImages: [
        { url: 'https://cdn.test/proof1.jpg', fileName: 'unc.jpg' },
        { url: 'data:image/png;base64,iVBORw0KGgo=', fileName: 'bien-lai.png' },
      ],
    },
    accountant
  );
  await flushAsync();

  assert.equal(ticket.directPaymentStatus, 'PAID');
  assert.equal(voucher.status, 'PAID');
  assert.equal(voucher.amount, 1850000);
  assert.equal(voucher.supportingDocuments.length, 3); // 2 proofs + 1 invoice

  // Re-approving PAID ticket -> 400
  await assert.rejects(() => directInboundPaymentService.approveDirectInboundPayment(directTicket._id, {}, accountant), (err) => err.statusCode === 400);
});

test('[N][A] directInboundPayment: rejectDirectInboundPayment happy path & guards', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const manager = await createUser('WAREHOUSE_MANAGER');

  const pendingTicket = await MaterialTicket.create({
    ticketCode: 'PN-REJ-001',
    ticketType: 'INBOUND_FROM_SUPPLIER',
    receiptSource: 'DIRECT',
    createdByManagerId: manager._id,
    totalDirectAmount: 750000,
    directPaymentStatus: 'PENDING_ACCOUNTANT',
  });
  const paidTicket = await MaterialTicket.create({
    ticketCode: 'PN-PAID-001',
    ticketType: 'INBOUND_FROM_SUPPLIER',
    receiptSource: 'DIRECT',
    createdByManagerId: manager._id,
    totalDirectAmount: 500000,
    directPaymentStatus: 'PAID',
  });

  await assert.rejects(() => directInboundPaymentService.rejectDirectInboundPayment('invalid', { reason: 'Lý do dài đủ' }, accountant), (err) => err.statusCode === 400);
  await assert.rejects(() => directInboundPaymentService.rejectDirectInboundPayment(pendingTicket._id, { reason: 'ngắn' }, accountant), (err) => err.statusCode === 400);
  await assert.rejects(() => directInboundPaymentService.rejectDirectInboundPayment(new mongoose.Types.ObjectId(), { reason: 'Không tìm thấy phiếu' }, accountant), (err) => err.statusCode === 404);
  await assert.rejects(() => directInboundPaymentService.rejectDirectInboundPayment(paidTicket._id, { reason: 'Đã chi không thể từ chối' }, accountant), (err) => err.statusCode === 400);

  const rejected = await directInboundPaymentService.rejectDirectInboundPayment(
    pendingTicket._id,
    { reason: 'Hóa đơn mờ không rõ số tiền và con dấu cửa hàng' },
    accountant
  );
  await flushAsync();

  assert.equal(rejected.directPaymentStatus, 'REJECTED');
  assert.equal(rejected.paymentRejectedReason, 'Hóa đơn mờ không rõ số tiền và con dấu cửa hàng');
});

// ============================================================================
// 7. FINANCIAL INTELLIGENCE — COD RECONCILIATION SERVICE (Tests 18 - 19)
// ============================================================================

test('[N][A][B] codReconciliation: getCodOrdersList & executeAutomatedCodReconciliation (mocked GHN statuses & API fallbacks)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT', { employeeCode: 'KETOAN' });
  const seller = await createUser('SELLER');
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku();

  // 1. Only an in-transit order -> empty reconciliation returns skippedTransitCount = 1 & auto-creates GHN carrier
  await seedSalesOrder({
    seller,
    customer,
    sku,
    overrides: { status: 'HANDED_OVER_CARRIER', warehouseFulfillment: { waybillCode: 'GHN-TRANSIT' }, financialSummary: { expectedCodAmount: 300000 } },
  });
  const emptyRes = await codReconciliationService.executeAutomatedCodReconciliation({}, accountant._id);
  assert.equal(emptyRes.processedCount, 0);
  assert.equal(emptyRes.skippedTransitCount, 1);
  assert.ok(await ShippingCarrier.findOne({ carrierCode: 'GHN' }));

  // 2. Seed orders covering every GHN API response & catch-fallback path
  const oMatch = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'DELIVERED', warehouseFulfillment: { waybillCode: 'WB-MATCH' }, financialSummary: { expectedCodAmount: 500000 } } });
  const oShort = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'DELIVERED', warehouseFulfillment: { waybillCode: 'WB-SHORT' }, financialSummary: { expectedCodAmount: 500000 } } });
  const oRetApi = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'RETURNED', warehouseFulfillment: { waybillCode: 'WB-RET' }, financialSummary: { expectedCodAmount: 400000 } } });
  const oOtherApi = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'DELIVERED', warehouseFulfillment: { waybillCode: 'WB-OTHER' }, financialSummary: { expectedCodAmount: 350000 } } });
  const oErrShort = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'DELIVERED', warehouseFulfillment: { waybillCode: 'LYFHNP' }, financialSummary: { expectedCodAmount: 500000 } } });
  const oErrBoom = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'RETURN_COMPLETED', warehouseFulfillment: { waybillCode: 'LYFHBOOM' }, financialSummary: { expectedCodAmount: 250000 } } });
  const oErrGeneric = await seedSalesOrder({ seller, customer, sku, overrides: { status: 'DELIVERED', warehouseFulfillment: { waybillCode: 'WB-LOCAL' }, financialSummary: { expectedCodAmount: 200000 } } });

  ghnService.getOrderDetail = async (wb) => {
    if (wb === 'WB-MATCH') return { data: { status: 'delivered', status_name: 'Đã giao', cod_amount: 500000, total_fee: 19000 } };
    if (wb === 'WB-SHORT') return { data: { status: 'delivered', status_name: 'Đã giao', cod_amount: 450000, total_fee: 19000 } };
    if (wb === 'WB-RET') return { data: { status: 'returned', status_name: 'Hoàn', cod_amount: 0, total_fee: 19000 } };
    if (wb === 'WB-OTHER') return { data: { status: 'delivering', status_name: 'Đang giao', cod_amount: 350000, total_fee: 19000 } };
    throw new Error('GHN sandbox 404');
  };

  const recon = await codReconciliationService.executeAutomatedCodReconciliation({});
  assert.equal(recon.summary.totalOrders, 7);
  // Matched: WB-MATCH, WB-OTHER, WB-LOCAL = 3; Red flags: WB-SHORT, WB-RET, LYFHNP, LYFHBOOM = 4
  assert.equal(recon.summary.matchedCount, 3);
  assert.equal(recon.summary.redFlagCount, 4);
  assert.equal((await SalesOrder.findById(oMatch._id)).codReconciliationStatus, 'MATCHED');
  assert.equal((await SalesOrder.findById(oShort._id)).codReconciliationStatus, 'RED_FLAG_DISCREPANCY');
  assert.equal((await SalesOrder.findById(oErrShort._id)).codReconciliationStatus, 'RED_FLAG_DISCREPANCY');
  assert.equal((await SalesOrder.findById(oErrBoom._id)).codReconciliationStatus, 'RED_FLAG_DISCREPANCY');
  assert.equal((await SalesOrder.findById(oErrGeneric._id)).codReconciliationStatus, 'MATCHED');
  assert.equal((await SalesOrder.findById(oOtherApi._id)).codReconciliationStatus, 'MATCHED');
  assert.equal((await SalesOrder.findById(oRetApi._id)).codReconciliationStatus, 'RED_FLAG_DISCREPANCY');

  // Re-run with explicit orderIds targeting 1 order
  const targeted = await codReconciliationService.executeAutomatedCodReconciliation({ orderIds: [oMatch._id] }, accountant._id);
  assert.equal(targeted.summary.totalOrders, 1);

  // getCodOrdersList filters (ALL, status, shippingStatus='RETURNED' expanding to RETURNED + RETURN_COMPLETED, search)
  const allList = await codReconciliationService.getCodOrdersList({});
  assert.equal(allList.summary.totalOrders, 8);
  assert.equal(allList.summary.reconciledCount, 3);
  assert.equal(allList.summary.redFlagCount, 4);
  assert.equal(allList.summary.unreconciledCount, 1);

  const retList = await codReconciliationService.getCodOrdersList({ shippingStatus: 'RETURNED', status: 'RED_FLAG_DISCREPANCY' });
  assert.equal(retList.summary.totalOrders, 2);

  const searchList = await codReconciliationService.getCodOrdersList({ search: 'WB-SHORT', shippingStatus: 'DELIVERED' });
  assert.equal(searchList.summary.totalOrders, 1);
});

test('[N][A] codReconciliation: getRedFlagDiscrepancies deduplication & resolveDispute (CARRIER_GHN vs ARA_STORE + idempotency)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const seller = await createUser('SELLER');
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku();
  const carrier = await ShippingCarrier.create({ carrierCode: 'GHN', carrierName: 'Giao Hàng Nhanh' });
  const batch = await CodReconciliationBatch.create({
    batchCode: 'BATCH-RF-01',
    carrierId: carrier._id,
    uploadedByAccountantId: accountant._id,
    statementFileUrl: 'API',
    status: 'COMPLETED',
  });

  const oGhnFault = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'RED_FLAG_DISCREPANCY', financialSummary: { expectedCodAmount: 500000 } } });
  const oStoreFault = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'RED_FLAG_DISCREPANCY', financialSummary: { expectedCodAmount: 400000 } } });
  const oMatched = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'MATCHED', financialSummary: { expectedCodAmount: 300000 } } });

  // Older & newer item for oGhnFault (dedup check), matched order item (skipped), orphan item (skipped)
  await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-1', salesOrderId: oGhnFault._id, orderCode: oGhnFault.orderCode,
    systemExpectedCod: 500000, carrierReportedCod: 450000, varianceAmount: 50000, isRedFlag: true, redFlagReason: 'COD_AMOUNT_MISMATCH', redFlagStatus: 'PENDING_INVESTIGATION',
    createdAt: new Date(Date.now() - 60000),
  });
  const latestGhnItem = await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-1', salesOrderId: oGhnFault._id, orderCode: oGhnFault.orderCode,
    systemExpectedCod: 500000, carrierReportedCod: 450000, varianceAmount: 50000, isRedFlag: true, redFlagReason: 'COD_AMOUNT_MISMATCH', redFlagStatus: 'PENDING_INVESTIGATION',
  });
  const storeItem = await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-2', salesOrderId: oStoreFault._id, orderCode: oStoreFault.orderCode,
    systemExpectedCod: 400000, carrierReportedCod: 350000, varianceAmount: 50000, isRedFlag: true, redFlagReason: 'COD_AMOUNT_MISMATCH', redFlagStatus: 'PENDING_INVESTIGATION',
  });
  await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-3', salesOrderId: oMatched._id, orderCode: oMatched.orderCode,
    systemExpectedCod: 300000, carrierReportedCod: 250000, varianceAmount: 50000, isRedFlag: true, redFlagReason: 'COD_AMOUNT_MISMATCH', redFlagStatus: 'PENDING_INVESTIGATION',
  });
  await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-ORPHAN', salesOrderId: new mongoose.Types.ObjectId(), orderCode: 'ORD-ORPHAN',
    systemExpectedCod: 100000, carrierReportedCod: 0, varianceAmount: 100000, isRedFlag: true, redFlagReason: 'ORDER_NOT_FOUND', redFlagStatus: 'PENDING_INVESTIGATION',
  });

  const redFlags = await codReconciliationService.getRedFlagDiscrepancies();
  assert.equal(redFlags.length, 2);

  // 1. Escalate first, then resolve CARRIER_GHN fault -> creates CASH_IN compensation voucher
  const escalated = await codReconciliationService.resolveDispute(
    latestGhnItem._id,
    { redFlagStatus: 'ESCALATED_TO_DISPUTE', investigationNote: 'Đang khiếu nại GHN' },
    accountant._id
  );
  assert.equal(escalated.redFlagStatus, 'ESCALATED_TO_DISPUTE');

  const resolvedGhn = await codReconciliationService.resolveDispute(
    latestGhnItem._id,
    { redFlagStatus: 'RESOLVED_ADJUSTED', resolvedFaultParty: 'CARRIER_GHN', investigationNote: 'GHN đồng ý bồi thường 50k' },
    accountant._id
  );
  assert.equal(resolvedGhn.resolvedCodAmount, 500000);
  assert.equal(resolvedGhn.cashFlowVoucher.flowType, 'CASH_IN');
  assert.equal(resolvedGhn.cashFlowVoucher.category, 'CARRIER_DISPUTE_COMPENSATION');
  assert.equal(resolvedGhn.cashFlowVoucher.amount, 50000);
  assert.equal((await SalesOrder.findById(oGhnFault._id)).codReconciliationStatus, 'RESOLVED');

  // Re-calling resolveDispute does not duplicate voucher (idempotency)
  const repeatGhn = await codReconciliationService.resolveDispute(
    latestGhnItem._id,
    { redFlagStatus: 'RESOLVED_ADJUSTED', resolvedFaultParty: 'CARRIER_GHN' },
    accountant._id
  );
  assert.equal(repeatGhn.cashFlowVoucher, undefined);

  // 2. Resolve ARA_STORE fault -> sets actualCodAmount=carrierReportedCod & creates CASH_OUT voucher
  const resolvedStore = await codReconciliationService.resolveDispute(
    storeItem._id,
    { redFlagStatus: 'RESOLVED_ADJUSTED', resolvedFaultParty: 'ARA_STORE', investigationNote: 'Shop nhập nhầm COD' },
    accountant._id
  );
  assert.equal(resolvedStore.resolvedCodAmount, 350000);
  assert.equal(resolvedStore.cashFlowVoucher.flowType, 'CASH_OUT');
  assert.equal(resolvedStore.cashFlowVoucher.category, 'SHIPPING_COST');
  assert.equal((await SalesOrder.findById(oStoreFault._id)).financialSummary.actualCodAmount, 350000);

  // 404 guard
  await assert.rejects(() => codReconciliationService.resolveDispute(new mongoose.Types.ObjectId(), {}, accountant._id), (err) => err.statusCode === 404);
});

// ============================================================================
// 8. FINANCIAL INTELLIGENCE — CASH FLOW REPORT SERVICE (Tests 20 - 21)
// ============================================================================

test('[N][B] cashFlowReport: getRealtimeCashFlowReport across all period types (MONTH, WEEK, QUARTER, YEAR, CUSTOM day/month) & filters', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const sup = await seedSupplier();
  const now = new Date();
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);

  await CashFlowVoucher.create([
    {
      voucherCode: 'PT-CF-CURR-1',
      flowType: 'CASH_IN',
      category: 'CARRIER_COD_PAYOUT',
      paymentReason: 'Thu COD tuần này',
      recipient: { name: 'GHN', recipientType: 'CARRIER' },
      amount: 10000000,
      paymentMethod: 'BANK_TRANSFER',
      status: 'PAID',
      voucherDate: now,
      paidAt: now,
      createdByAccountantId: accountant._id,
    },
    {
      voucherCode: 'PC-CF-CURR-1',
      flowType: 'CASH_OUT',
      category: 'SUPPLIER_PAYMENT',
      paymentReason: 'Trả NCC vải',
      recipient: { name: sup.supplierName, recipientType: 'SUPPLIER' },
      supplierId: sup._id,
      amount: 4000000,
      paymentMethod: 'BANK_TRANSFER',
      status: 'PAID',
      voucherDate: now,
      paidAt: now,
      createdByAccountantId: accountant._id,
    },
    {
      voucherCode: 'PC-CF-PENDING',
      flowType: 'CASH_OUT',
      category: 'OPERATING_EXPENSE',
      paymentReason: 'Tiền điện chờ chi',
      recipient: { name: 'EVN', recipientType: 'OTHER' },
      amount: 1200000,
      paymentMethod: 'CASH',
      status: 'CONFIRMED',
      voucherDate: now,
      createdByAccountantId: accountant._id,
    },
    {
      voucherCode: 'PC-CF-CANCEL',
      flowType: 'CASH_OUT',
      category: 'OTHER_EXPENSE',
      paymentReason: 'Phiếu hủy',
      recipient: { name: 'X', recipientType: 'OTHER' },
      amount: 999999,
      paymentMethod: 'CASH',
      status: 'CANCELLED',
      voucherDate: now,
      createdByAccountantId: accountant._id,
    },
    {
      voucherCode: 'PT-CF-PREV-1',
      flowType: 'CASH_IN',
      category: 'CARRIER_COD_PAYOUT',
      paymentReason: 'Thu COD tháng trước',
      recipient: { name: 'GHN', recipientType: 'CARRIER' },
      amount: 5000000,
      paymentMethod: 'BANK_TRANSFER',
      status: 'PAID',
      voucherDate: prevMonthDate,
      paidAt: prevMonthDate,
      createdByAccountantId: accountant._id,
    },
  ]);

  // MONTH report
  const monthRep = await cashFlowReportService.getRealtimeCashFlowReport({ periodType: 'MONTH' });
  assert.equal(monthRep.kpis.cashIn.current, 10000000);
  assert.equal(monthRep.kpis.cashIn.previous, 5000000);
  assert.equal(monthRep.kpis.cashIn.changePct, 100);
  assert.equal(monthRep.kpis.cashOut.current, 4000000);
  assert.equal(monthRep.kpis.netCashFlow.current, 6000000);
  assert.equal(monthRep.kpis.pendingOutAmount, 1200000);
  assert.equal(monthRep.kpis.pendingOutCount, 1);
  assert.equal(monthRep.topOutflows.length, 1);
  assert.equal(monthRep.charts.inBreakdown[0].sharePct, 100);
  assert.equal(monthRep.charts.outBreakdown[0].sharePct, 100);

  // WEEK, QUARTER, YEAR, CUSTOM short (DAY) & CUSTOM long (MONTH) + flowType/paymentMethod filters
  const weekRep = await cashFlowReportService.getRealtimeCashFlowReport({ periodType: 'WEEK', flowType: 'CASH_OUT', paymentMethod: 'BANK_TRANSFER' });
  assert.equal(weekRep.period.granularity, 'DAY');
  assert.equal(weekRep.kpis.cashIn.current, 0);

  const quarterRep = await cashFlowReportService.getRealtimeCashFlowReport({ periodType: 'QUARTER' });
  assert.equal(quarterRep.period.granularity, 'MONTH');

  const yearRep = await cashFlowReportService.getRealtimeCashFlowReport({ periodType: 'YEAR' });
  assert.equal(yearRep.period.granularity, 'MONTH');

  const customShort = await cashFlowReportService.getRealtimeCashFlowReport({
    periodType: 'CUSTOM',
    fromDate: new Date(now.getTime() - 10 * 86400000).toISOString(),
    toDate: now.toISOString(),
  });
  assert.equal(customShort.period.granularity, 'DAY');

  const customLong = await cashFlowReportService.getRealtimeCashFlowReport({
    periodType: 'CUSTOM',
    fromDate: new Date(now.getTime() - 90 * 86400000).toISOString(),
    toDate: now.toISOString(),
  });
  assert.equal(customLong.period.granularity, 'MONTH');
});

test('[N][A] cashFlowReport: createCashFlowReport, listCashFlowReports, getCashFlowReportById, submitCashFlowReport & reviewCashFlowReport (with transaction + audit)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const owner = await createUser('OWNER');

  // 1. Create DRAFT & SUBMITTED reports
  const draftRep = await cashFlowReportService.createCashFlowReport(
    { title: 'Báo cáo dòng tiền nháp', periodType: 'MONTH', status: 'DRAFT', accountantNote: 'Đang rà soát' },
    accountant._id
  );
  assert.equal(draftRep.status, 'DRAFT');
  assert.equal(draftRep.submittedAt, null);

  const subRep = await cashFlowReportService.createCashFlowReport(
    { title: 'Báo cáo dòng tiền tháng hiện tại', periodType: 'MONTH', status: 'SUBMITTED' },
    accountant._id
  );
  assert.equal(subRep.status, 'SUBMITTED');
  assert.ok(subRep.submittedAt);

  // 2. Role-based listing & detail access
  const accListAll = await cashFlowReportService.listCashFlowReports({}, { roleCode: 'WAREHOUSE_ACCOUNTANT' });
  assert.equal(accListAll.length, 2);
  const accDraftOnly = await cashFlowReportService.listCashFlowReports({ status: 'DRAFT' }, { roleCode: 'WAREHOUSE_ACCOUNTANT' });
  assert.equal(accDraftOnly.length, 1);

  const ownerList = await cashFlowReportService.listCashFlowReports({}, { roleCode: 'OWNER' });
  assert.equal(ownerList.length, 1);
  assert.equal(ownerList[0].status, 'SUBMITTED');

  // Owner cannot view DRAFT report (404); Accountant can
  await assert.rejects(() => cashFlowReportService.getCashFlowReportById(draftRep._id, { roleCode: 'OWNER' }), (err) => err.statusCode === 404);
  const accDetail = await cashFlowReportService.getCashFlowReportById(draftRep._id, { roleCode: 'WAREHOUSE_ACCOUNTANT' });
  assert.equal(accDetail.title, 'Báo cáo dòng tiền nháp');

  // 3. submitCashFlowReport (DRAFT -> SUBMITTED) + 404 & 409 guards
  const submittedDraft = await cashFlowReportService.submitCashFlowReport(draftRep._id, accountant._id);
  assert.equal(submittedDraft.status, 'SUBMITTED');
  await assert.rejects(() => cashFlowReportService.submitCashFlowReport(draftRep._id, accountant._id), (err) => err.statusCode === 409);
  await assert.rejects(() => cashFlowReportService.submitCashFlowReport(new mongoose.Types.ObjectId(), accountant._id), (err) => err.statusCode === 404);

  // 4. reviewCashFlowReport inside MongoDB ReplicaSet transaction + SystemLog audit
  const mkOwnerReq = (id, comment = '') => ({
    params: { id },
    body: { comment },
    user: { _id: owner._id, roleCode: 'OWNER' },
    ip: '127.0.0.1',
    get: () => 'node-test-agent',
  });

  const reviewed = await cashFlowReportService.reviewCashFlowReport(mkOwnerReq(subRep._id, 'Dòng tiền tốt, tiếp tục kiểm soát chi phí vải'));
  assert.equal(reviewed.status, 'REVIEWED');
  assert.equal(reviewed.ownerComment, 'Dòng tiền tốt, tiếp tục kiểm soát chi phí vải');
  assert.equal(await SystemLog.countDocuments({ action: 'REVIEW_CASH_FLOW_REPORT', targetId: subRep._id }), 1);

  // Owner filter status=REVIEWED
  const ownerReviewed = await cashFlowReportService.listCashFlowReports({ status: 'REVIEWED' }, { roleCode: 'OWNER' });
  assert.equal(ownerReviewed.length, 1);

  // Guards: re-review (409), review DRAFT or non-existent (404)
  await assert.rejects(() => cashFlowReportService.reviewCashFlowReport(mkOwnerReq(subRep._id, 'again')), (err) => err.statusCode === 409);
  const draftRep2 = await cashFlowReportService.createCashFlowReport({ title: 'Nháp 2', status: 'DRAFT' }, accountant._id);
  await assert.rejects(() => cashFlowReportService.reviewCashFlowReport(mkOwnerReq(draftRep2._id)), (err) => err.statusCode === 404);
  await assert.rejects(() => cashFlowReportService.reviewCashFlowReport(mkOwnerReq(new mongoose.Types.ObjectId())), (err) => err.statusCode === 404);
});

// ============================================================================
// 9. FINANCIAL INTELLIGENCE — ACCOUNTANT DASHBOARD SERVICE (Tests 22 - 23)
// ============================================================================

test('[N] accountantDashboard: getDashboardSummary (MONTH & WEEK) aggregates cash flow, COGS/revenue, valuation, debt & action alerts', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const seller = await createUser('SELLER');
  const sup = await seedSupplier();
  const fabric = await seedRawMaterial({ onHandQty: 100, pendingPutawayQty: 10, unitCost: 50000 });
  const customer = await seedCustomer();
  const { sku } = await seedProductAndSku({}, { onHandQty: 30, unitCogs: 100000, retailPrice: 250000 });
  const carrier = await ShippingCarrier.create({ carrierCode: 'GHN', carrierName: 'Giao Hàng Nhanh' });

  const now = new Date();
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10);

  // Cash flow vouchers (current & previous, across CASH, BANK_TRANSFER, COD_BALANCE_OFFSET -> OTHER)
  await CashFlowVoucher.create([
    { voucherCode: 'PT-D1', flowType: 'CASH_IN', category: 'CARRIER_COD_PAYOUT', paymentReason: 'Thu COD', recipient: { name: 'GHN' }, amount: 8000000, paymentMethod: 'BANK_TRANSFER', status: 'PAID', voucherDate: now, createdByAccountantId: accountant._id },
    { voucherCode: 'PC-D1', flowType: 'CASH_OUT', category: 'SUPPLIER_PAYMENT', paymentReason: 'Chi vải', recipient: { name: sup.supplierName }, amount: 3000000, paymentMethod: 'CASH', status: 'PAID', voucherDate: now, createdByAccountantId: accountant._id },
    { voucherCode: 'PC-D2', flowType: 'CASH_OUT', category: 'SHIPPING_COST', paymentReason: 'Bù trừ', recipient: { name: 'GHN' }, amount: 200000, paymentMethod: 'COD_BALANCE_OFFSET', status: 'CONFIRMED', voucherDate: now, createdByAccountantId: accountant._id },
    { voucherCode: 'PT-D-PREV', flowType: 'CASH_IN', category: 'CARRIER_COD_PAYOUT', paymentReason: 'Thu kỳ trước', recipient: { name: 'GHN' }, amount: 4000000, paymentMethod: 'BANK_TRANSFER', status: 'PAID', voucherDate: prevMonth, createdByAccountantId: accountant._id },
  ]);

  // Orders across MATCHED, RED_FLAG_DISCREPANCY, UNRECONCILED
  const o1 = await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'MATCHED', financialSummary: { totalOrderAmount: 500000, expectedCodAmount: 500000 } } });
  await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'RED_FLAG_DISCREPANCY', financialSummary: { totalOrderAmount: 600000, expectedCodAmount: 600000 } } });
  await seedSalesOrder({ seller, customer, sku, carrier, overrides: { codReconciliationStatus: 'UNRECONCILED', financialSummary: { totalOrderAmount: 400000, expectedCodAmount: 400000 } } });

  // Active supplier contract -> debt
  const contract = await SupplierContract.create({
    contractCode: 'HDK-DASH-01',
    supplierId: sup._id,
    draftedByAccountantId: accountant._id,
    status: 'ACTIVE',
    totalContractAmount: 9000000,
    contractedMaterials: [{ rawMaterialId: fabric._id, contractedQty: 90, unitPrice: 100000 }],
  });
  // Open deviation inbound plan
  await MaterialInboundPlan.create({
    planCode: 'KH-DASH-DEV',
    contractId: contract._id,
    supplierId: sup._id,
    scheduledDeliveryDate: now,
    status: 'DEVIATION_REPORTED',
    createdByAccountantId: accountant._id,
    deviationResolution: { status: 'UNRESOLVED' },
  });
  // Pending red flag & escalated dispute
  const batch = await CodReconciliationBatch.create({ batchCode: 'B-DASH', carrierId: carrier._id, uploadedByAccountantId: accountant._id, statementFileUrl: 'API', status: 'COMPLETED' });
  await CodReconciliationItem.create({
    batchId: batch._id, carrierId: carrier._id, waybillCode: 'WB-D1', salesOrderId: o1._id, orderCode: o1.orderCode,
    systemExpectedCod: 500000, carrierReportedCod: 420000, varianceAmount: 80000, isRedFlag: true, redFlagReason: 'COD_AMOUNT_MISMATCH', redFlagStatus: 'ESCALATED_TO_DISPUTE',
  });
  // Pending refund
  await ReturnRequest.create({
    rmaCode: 'RMA-DASH-1',
    originalOrderId: o1._id,
    customerId: customer._id,
    createdBySellerId: seller._id,
    returnType: 'RETURN_FOR_REFUND',
    refundRequest: { status: 'PENDING_ACCOUNTANT', requestedAmount: 250000 },
  });

  const monthDash = await accountantDashboardService.getDashboardSummary({ periodType: 'MONTH' });
  assert.equal(monthDash.kpis.cashIn.current, 8000000);
  assert.equal(monthDash.kpis.cashIn.deltaPct, 100);
  assert.equal(monthDash.kpis.cashOut.current, 3200000);
  assert.equal(monthDash.kpis.cashOut.isNew, true);
  assert.equal(monthDash.kpis.orderCount.current, 3);
  assert.equal(monthDash.charts.codReconciliationComparison.current.matchedCount, 1);
  assert.equal(monthDash.charts.codReconciliationComparison.current.redFlagCount, 1);
  assert.equal(monthDash.charts.codReconciliationComparison.current.pendingCount, 1);
  assert.equal(monthDash.balanceSnapshot.finishedGoodsValue, 3000000);
  assert.equal(monthDash.balanceSnapshot.rawMaterialValue, 5000000);
  assert.equal(monthDash.balanceSnapshot.rawMaterialPendingValue, 500000);
  assert.equal(monthDash.balanceSnapshot.supplierTotalRemainingDebt, 9000000);
  assert.equal(monthDash.charts.topDebtSuppliers.length, 1);
  assert.equal(monthDash.actionAlerts.codRedFlagsCount, 1);
  assert.equal(monthDash.actionAlerts.openDisputesCount, 1);
  assert.equal(monthDash.actionAlerts.openDeviationsCount, 1);
  assert.equal(monthDash.actionAlerts.pendingRefundsCount, 1);
  assert.equal(monthDash.actionAlerts.pendingRefundsAmount, 250000);
  assert.ok(monthDash.recentVouchers.length >= 3);

  const weekDash = await accountantDashboardService.getDashboardSummary({ periodType: 'WEEK' });
  assert.equal(weekDash.period.granularity, 'DAY');
  assert.ok(weekDash.charts.cashFlowTimeSeries.length >= 6);
});

test('[N][B] accountantDashboard: getDashboardSummary (QUARTER, YEAR, CUSTOM day/month & negative/zero delta boundaries)', async () => {
  const accountant = await createUser('WAREHOUSE_ACCOUNTANT');
  const now = new Date();

  // Only a CASH_OUT voucher -> negative netCashFlow when prev = 0 (covers deltaPct = -100 branch)
  await CashFlowVoucher.create({
    voucherCode: 'PC-NEG-1',
    flowType: 'CASH_OUT',
    category: 'OPERATING_EXPENSE',
    paymentReason: 'Chi phí thuê kho',
    recipient: { name: 'Chủ kho' },
    amount: 5000000,
    paymentMethod: 'BANK_TRANSFER',
    status: 'PAID',
    voucherDate: now,
    createdByAccountantId: accountant._id,
  });

  const quarterDash = await accountantDashboardService.getDashboardSummary({ periodType: 'QUARTER' });
  assert.equal(quarterDash.period.granularity, 'MONTH');
  assert.equal(quarterDash.charts.cashFlowTimeSeries.length, 3);
  assert.equal(quarterDash.kpis.netCashFlow.current, -5000000);
  assert.equal(quarterDash.kpis.netCashFlow.deltaPct, -100);
  assert.equal(quarterDash.kpis.cashIn.deltaPct, 0);

  const yearDash = await accountantDashboardService.getDashboardSummary({ periodType: 'YEAR' });
  assert.equal(yearDash.period.granularity, 'MONTH');
  assert.equal(yearDash.charts.cashFlowTimeSeries.length, 12);

  const customLong = await accountantDashboardService.getDashboardSummary({
    periodType: 'CUSTOM',
    fromDate: new Date(now.getTime() - 75 * 86400000).toISOString(),
    toDate: now.toISOString(),
  });
  assert.equal(customLong.period.granularity, 'MONTH');

  const customShort = await accountantDashboardService.getDashboardSummary({
    periodType: 'CUSTOM',
    fromDate: new Date(now.getTime() - 5 * 86400000).toISOString(),
    toDate: now.toISOString(),
  });
  assert.equal(customShort.period.granularity, 'DAY');
});

// ============================================================================
// 10. FINANCIAL INTELLIGENCE — RAW MATERIAL VALUATION SERVICE (Test 24)
// ============================================================================

test('[N][B] rawMaterialValuation: getRawMaterialValuationSummary, getRawMaterialValuationList (FIFO cost breakdown, filters, 7 sorts) & getFilterMetadata', async () => {
  // Empty DB baseline
  const emptySummary = await rawMaterialValuationService.getRawMaterialValuationSummary();
  assert.equal(emptySummary.summary.totalAssetValue, 0);

  const manager = await createUser('WAREHOUSE_MANAGER');
  const sup = await seedSupplier();
  const fabricNormal = await seedRawMaterial({
    materialCode: 'VAI-NORM',
    materialName: 'Vải Kaki Cao Cấp',
    materialType: 'FABRIC',
    category: 'FABRIC_ROLL',
    unit: 'METER',
    color: 'Be',
    unitCost: 80000,
    onHandQty: 100,
    pendingPutawayQty: 20,
    reservedQty: 10,
    safetyStockThreshold: 30,
    supplierId: sup._id,
  });
  const auxLow = await seedRawMaterial({
    materialCode: 'PL-LOW',
    materialName: 'Chỉ May Trắng',
    materialType: 'AUXILIARY',
    category: 'THREAD',
    unit: 'SPOOL',
    color: 'Trắng',
    unitCost: 15000,
    onHandQty: 10,
    pendingPutawayQty: 0,
    reservedQty: 0,
    safetyStockThreshold: 20,
    supplierId: sup._id,
  });
  await seedRawMaterial({
    materialCode: 'PL-OOS',
    materialName: 'Khóa Kéo Đồng',
    materialType: 'AUXILIARY',
    category: 'ZIPPER',
    unit: 'PIECE',
    unitCost: 5000,
    onHandQty: 0,
    pendingPutawayQty: 0,
    safetyStockThreshold: 10,
  });

  // Seed physical FabricRoll & MaterialStockLot to exercise getMaterialCostBreakdowns tracked cost override
  await FabricRoll.create({
    rollBarcode: 'ROLL-VAL-01',
    rawMaterialId: fabricNormal._id,
    supplierId: sup._id,
    initialLengthMeters: 100,
    currentLengthMeters: 100,
    unitCostPerMeter: 85000,
    fifoInboundTimestamp: new Date(),
    status: 'IN_STOCK',
  });
  const ticket = await MaterialTicket.create({
    ticketCode: 'PN-LOT-VAL-1',
    ticketType: 'INBOUND_FROM_SUPPLIER',
    createdByManagerId: manager._id,
  });
  await MaterialStockLot.create({
    lotBarcode: 'LOT-VAL-01',
    rawMaterialId: auxLow._id,
    supplierId: sup._id,
    inboundTicketId: ticket._id,
    clientLineId: 'L1',
    initialQty: 10,
    currentQty: 10,
    unitCost: 16000,
    quality: 'ACCEPTED',
    status: 'IN_STOCK',
    fifoInboundTimestamp: new Date(),
  });

  const summary = await rawMaterialValuationService.getRawMaterialValuationSummary();
  assert.equal(summary.summary.totalMaterialCount, 3);
  assert.equal(summary.summary.fabricCount, 1);
  assert.equal(summary.summary.auxiliaryCount, 2);
  assert.equal(summary.summary.lowStockCount, 1);
  assert.equal(summary.summary.outOfStockCount, 1);
  assert.equal(summary.summary.totalOnHandValue, 100 * 80000 + 10 * 15000);
  assert.equal(summary.summary.totalPendingValue, 20 * 80000);
  assert.equal(summary.typeBreakdown.length, 2);

  // List filters
  const inStock = await rawMaterialValuationService.getRawMaterialValuationList({
    materialType: 'FABRIC',
    category: 'FABRIC_ROLL',
    stockStatus: 'IN_STOCK',
    supplierId: String(sup._id),
    search: 'Kaki',
    page: 1,
    limit: 10,
  });
  assert.equal(inStock.items.length, 1);
  assert.equal(inStock.items[0].weightedAvgUnitCost, 85000);
  assert.equal(inStock.items[0].totalAssetValue, 8500000);

  const lowList = await rawMaterialValuationService.getRawMaterialValuationList({ stockStatus: 'LOW_STOCK' });
  assert.equal(lowList.items.length, 1);
  assert.equal(lowList.items[0].materialCode, 'PL-LOW');

  const oosList = await rawMaterialValuationService.getRawMaterialValuationList({ stockStatus: 'OUT_OF_STOCK' });
  assert.equal(oosList.items.length, 1);
  assert.equal(oosList.items[0].materialCode, 'PL-OOS');

  // Exercise all 7 sort options
  for (const sortBy of ['TOTAL_VALUE_DESC', 'TOTAL_VALUE_ASC', 'ON_HAND_DESC', 'ON_HAND_ASC', 'COST_DESC', 'COST_ASC', 'NAME_ASC']) {
    const res = await rawMaterialValuationService.getRawMaterialValuationList({ sortBy });
    assert.equal(res.pagination.total, 3);
  }

  const meta = await rawMaterialValuationService.getFilterMetadata();
  assert.equal(meta.categories.length, 3);
  assert.equal(meta.suppliers.length, 1);
});

// ============================================================================
// 11. FINANCIAL INTELLIGENCE — PRODUCT INVENTORY VALUATION SERVICE (Test 25)
// ============================================================================

test('[N][B] productValuation: getValuationSummary, getValuationList (quarantine ProductUnits, filters, 7 sorts) & getProductCategories', async () => {
  // Empty DB baseline
  const emptySummary = await productValuationService.getValuationSummary();
  assert.equal(emptySummary.summary.totalAssetValue, 0);
  assert.equal(emptySummary.summary.overallMarginPercent, 0);

  const warehouseId = new mongoose.Types.ObjectId();
  const { sku: skuNormal } = await seedProductAndSku(
    { productName: 'Áo Polo Nam', category: 'Áo Polo' },
    { skuCode: 'POLO-M', size: 'M', onHandQty: 50, reservedQty: 10, unitCogs: 100000, retailPrice: 250000, safetyStockThreshold: 15 }
  );
  await seedProductAndSku(
    { productName: 'Quần Jean Nữ', category: 'Quần' },
    { skuCode: 'JEAN-S', size: 'S', onHandQty: 5, reservedQty: 0, unitCogs: 200000, retailPrice: 400000, safetyStockThreshold: 10 }
  );
  await seedProductAndSku(
    { productName: 'Váy Lụa', category: 'Váy' },
    { skuCode: 'VAY-L', size: 'L', onHandQty: 0, reservedQty: 0, unitCogs: 150000, retailPrice: 0, safetyStockThreshold: 5 }
  );

  // Add 2 defective ProductUnits (DEFECT_PENDING & DEFECTIVE) to skuNormal to test quarantine valuation
  await ProductUnit.create([
    { barcode: 'PU-DEF-01', barcodeFormat: 'CODE_128', skuId: skuNormal._id, warehouseId, inventoryStatus: 'DEFECTIVE' },
    { barcode: 'PU-DEF-02', barcodeFormat: 'CODE_128', skuId: skuNormal._id, warehouseId, inventoryStatus: 'DEFECT_PENDING' },
    { barcode: 'PU-OK-03', barcodeFormat: 'CODE_128', skuId: skuNormal._id, warehouseId, inventoryStatus: 'AVAILABLE' },
  ]);

  const summary = await productValuationService.getValuationSummary();
  assert.equal(summary.summary.totalSkuCount, 3);
  assert.equal(summary.summary.lowStockCount, 1);
  assert.equal(summary.summary.outOfStockCount, 1);
  assert.equal(summary.summary.totalQuarantineQty, 2);
  assert.equal(summary.summary.quarantineItemCount, 1);
  assert.equal(summary.summary.totalOnHandValue, 50 * 100000 + 5 * 200000);
  assert.equal(summary.summary.totalQuarantineValue, 2 * 100000);
  assert.equal(summary.summary.totalAssetValue, 6200000);
  assert.equal(summary.categoryBreakdown.length, 3);

  // List filters: IN_STOCK, LOW_STOCK, OUT_OF_STOCK, QUARANTINE + size + category + search
  const quarantine = await productValuationService.getValuationList({
    stockStatus: 'QUARANTINE',
    size: 'M',
    category: 'Áo Polo',
    search: 'Polo',
  });
  assert.equal(quarantine.items.length, 1);
  assert.equal(quarantine.items[0].defectQty, 2);
  assert.equal(quarantine.items[0].quarantineValue, 200000);

  assert.equal((await productValuationService.getValuationList({ stockStatus: 'IN_STOCK' })).pagination.total, 2);
  assert.equal((await productValuationService.getValuationList({ stockStatus: 'LOW_STOCK' })).pagination.total, 1);
  assert.equal((await productValuationService.getValuationList({ stockStatus: 'OUT_OF_STOCK' })).pagination.total, 1);

  // All 7 sort options
  for (const sortBy of ['TOTAL_VALUE_DESC', 'TOTAL_VALUE_ASC', 'ON_HAND_DESC', 'ON_HAND_ASC', 'COGS_DESC', 'COGS_ASC', 'NAME_ASC']) {
    const res = await productValuationService.getValuationList({ sortBy });
    assert.equal(res.pagination.total, 3);
  }

  const categories = await productValuationService.getProductCategories();
  assert.equal(categories.length, 3);
});
