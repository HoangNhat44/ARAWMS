/**
 * ============================================================================
 * @title        : Return Merchandise Authorization (RMA) Service
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-06
 * @description  : Xử lý quy trình tiếp nhận yêu cầu đổi/trả hàng từ khách hàng (UC-82)
 *                 của Seller. Áp dụng chính xác các Business Rules chuẩn trong BR.md:
 *                 - GBR-11: Phụ phí 10% đối với đổi/trả do lỗi khách hàng
 *                 - GBR-12: Miễn 100% phụ phí và phí ship đối với lỗi cửa hàng/xưởng
 *                 - GBR-13: Cách ly hàng lỗi vào khu vực DEFECT_QUARANTINE
 *                 - GBR-14: Phiếu chi hoàn tiền (CashFlowVoucher) bắt buộc do Kế toán lập
 *                           kèm tham chiếu chứng từ gốc (salesOrderId, returnRequestId)
 *                 - GBR-23: Đối chiếu mã vận đơn hoàn & video mở hộp kiểm hàng
 * @module       : Reverse Logistics / Return Merchandise Authorization
 * @layer        : Service
 * ============================================================================
 */

import ReturnRequest from '../../../models/ReturnRequest.model.js';
import CashFlowVoucher from '../../../models/CashFlowVoucher.model.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import SystemLog from '../../../models/SystemLog.model.js';
import SystemSetting from '../../../models/SystemSetting.model.js';
import { emitRmaAlert } from '../../../config/socket.js';
import { notifyWorkflow } from '../../../common/services/workflowNotify.js';
import { publishRealtime } from '../../../common/services/realtime.js';
import {
  RMA_BUSINESS_RULES,
  RMA_ELIGIBLE_ORDER_STATUSES,
  RMA_ACTIVE_STATUSES,
  classifyReturnFaultByBR,
  calculateRefundFinancialsByBR,
} from './returnMerchandiseAuthorization.rules.js';

/**
 * Ghi SystemLog kiểm toán
 */
const recordSystemLog = async ({ actor, majorFeature, subFeature, action, targetCollection, targetId, targetCode, beforeSnapshot, afterSnapshot, req }) => {
  try {
    await SystemLog.create({
      actorId: actor?._id,
      actorRole: actor?.roleCode || 'SELLER',
      majorFeature: majorFeature || 'Reverse Logistics',
      subFeature: subFeature || 'Return Merchandise Authorization',
      action,
      targetCollection,
      targetId,
      targetCode,
      beforeSnapshot,
      afterSnapshot,
      ipAddress: req?.ip || '127.0.0.1',
      userAgent: req?.headers?.['user-agent'] || 'System',
    });
  } catch (err) {
    console.error('❌ Lỗi ghi SystemLog RMA:', err.message);
  }
};

/**
 * UC-82: Tiếp nhận phản hồi và tạo yêu cầu đổi/trả hàng (Create Merchandise Return Request - RMA)
 * Áp dụng chuẩn GBR-11, GBR-12, GBR-13, GBR-14, GBR-23 từ BR.md
 */
export const createReturnRequest = async (rmaData, user, req) => {
  const {
    originalOrderId,
    returnType,
    returnWaybillCode,
    returnItems,
    reasonDescription,
    faultType,
    surchargeMode = 'NONE',
    surchargeAmount = 0,
    shippingFeeDeduction = 0,
    refundBanking,
  } = rmaData;

  const originalOrder = await SalesOrder.findById(originalOrderId);
  if (!originalOrder) {
    throw new Error('Không tìm thấy đơn hàng gốc. Hướng dẫn: tải lại danh sách đơn (F5) rồi chọn lại đơn cần đổi/trả.');
  }

  if (!Array.isArray(returnItems) || returnItems.length === 0) {
    throw new Error('Yêu cầu đổi/trả phải có ít nhất một sản phẩm. Hướng dẫn: tick chọn sản phẩm và nhập số lượng trả.');
  }

  // Chỉ đơn hàng đã giao thành công mới được tạo yêu cầu đổi/trả
  if (!RMA_ELIGIBLE_ORDER_STATUSES.includes(originalOrder.status)) {
    throw new Error(`Không thể tạo yêu cầu đổi trả vì đơn hàng ${originalOrder.orderCode} chưa giao thành công. Chức năng đổi hoặc trả hàng chỉ có thể thực hiện khi khách hàng đã nhận được sản phẩm thành công nhằm đảm bảo có sản phẩm thực tế để kiểm tra và đối chiếu.`);
  }

  // Bắt buộc có lý do
  if (!reasonDescription || reasonDescription.trim().length < RMA_BUSINESS_RULES.REASON_MIN_LENGTH) {
    throw new Error('Vui lòng nhập lý do đổi hoặc trả hàng rõ ràng.');
  }

  // Kiểm tra thời hạn đổi/trả theo chính sách hệ thống (SystemSetting.returnWindowDays)
  const globalSetting = await SystemSetting.findOne({ settingKey: 'GLOBAL_CONFIG' })
    .select('returnWindowDays')
    .lean();
  const returnWindowDays = Number(globalSetting?.returnWindowDays ?? 7);
  if (Number.isFinite(returnWindowDays) && returnWindowDays > 0) {
    const deliveredRef = originalOrder.deliveredAt || originalOrder.updatedAt || originalOrder.createdAt;
    if (deliveredRef) {
      const elapsedDays = (Date.now() - new Date(deliveredRef).getTime()) / (1000 * 60 * 60 * 24);
      if (elapsedDays > returnWindowDays) {
        const err = new Error(
          `Đơn hàng ${originalOrder.orderCode} đã quá thời hạn đổi/trả (${Math.floor(elapsedDays)} ngày > ${returnWindowDays} ngày theo chính sách cửa hàng).`
        );
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // Chuẩn hóa thông tin tài khoản nhận hoàn tiền (Chủ tài khoản luôn viết IN HOA)
  const normalizedRefundBanking = refundBanking
    ? {
        bankName: (refundBanking.bankName || '').trim(),
        accountNumber: (refundBanking.accountNumber || '').trim(),
        accountHolder: (refundBanking.accountHolder || '').toUpperCase().trim(),
      }
    : {};

  // Trả hàng hoàn tiền cần thông tin tài khoản để Kế toán lập phiếu chi
  if (returnType === 'RETURN_FOR_REFUND') {
    if (!normalizedRefundBanking.bankName || !normalizedRefundBanking.accountNumber || !normalizedRefundBanking.accountHolder) {
      throw new Error('Thiếu thông tin tài khoản nhận hoàn tiền. Vui lòng nhập đầy đủ Ngân hàng, Số tài khoản và Tên chủ tài khoản.');
    }
  }

  // Ngoại lệ chống tạo phiếu trùng: Một đơn chỉ được có tối đa 1 phiếu RMA đang xử lý cùng lúc
  // để tránh kho nhập hoàn 2 lần hoặc kế toán lập trùng phiếu chi hoàn tiền cho cùng 1 sản phẩm.
  let activeRma = await ReturnRequest.findOne({
    originalOrderId: originalOrder._id,
    status: { $in: RMA_ACTIVE_STATUSES },
  });
  if (activeRma && activeRma.returnType === 'EXCHANGE_PRODUCT' && activeRma.status === 'REQUESTED') {
    const linkedExOrders = await SalesOrder.find({
      linkedReturnRequestId: activeRma._id,
      orderType: 'EXCHANGE_ORDER',
    })
      .select('status orderCode')
      .lean();
    if (linkedExOrders.length > 0 && linkedExOrders.every((ex) => ex.status === 'CANCELLED')) {
      activeRma.status = 'REJECTED';
      const note = `Tự động đóng RMA đổi hàng do toàn bộ đơn đổi (${linkedExOrders.map((e) => e.orderCode).join(', ')}) đã hủy`;
      activeRma.notes = activeRma.notes ? `${activeRma.notes}\n${note}` : note;
      await activeRma.save();
      activeRma = null;
    }
  }
  if (activeRma) {
    throw new Error(`Đơn ${originalOrder.orderCode} đã có phiếu ${activeRma.rmaCode} đang xử lý. Hướng dẫn: hoàn tất hoặc từ chối phiếu đó trước khi tạo phiếu mới.`);
  }

  // Lý do nghiệp vụ: Hỗ trợ trả hàng nhiều đợt (partial return) nhưng vẫn kiểm soát tổng số lượng đã trả ở các phiếu trước
  // (bỏ qua phiếu đã REJECTED) để khách không thể trả vượt quá số lượng đã mua ban đầu.
  const previousRmas = await ReturnRequest.find({
    originalOrderId: originalOrder._id,
    status: { $ne: 'REJECTED' },
  }).select('warehouseInspection.items').lean();
  const alreadyReturnedBySku = {};
  for (const prev of previousRmas) {
    for (const it of prev.warehouseInspection?.items || []) {
      const key = String(it.skuId);
      alreadyReturnedBySku[key] = (alreadyReturnedBySku[key] || 0) + (Number(it.returnedQty) || 0);
    }
  }

  // Phân loại lỗi theo GBR-11 (Lỗi khách hàng) vs GBR-12 (Lỗi cửa hàng/xưởng)
  const faultClassification = classifyReturnFaultByBR(reasonDescription, faultType);

  const inspectedItems = [];
  let calculatedReturnedValue = 0;
  let totalOrderQty = 0;
  let totalReturnedQty = 0;

  for (const item of originalOrder.items || []) {
    totalOrderQty += Number(item.orderedQty) || 0;
  }

  for (const rItem of returnItems) {
    const orderItem = originalOrder.items.find((item) => String(item.skuId) === String(rItem.skuId));
    if (!orderItem) {
      throw new Error(`Sản phẩm (SKU ${rItem.skuId}) không thuộc đơn ${originalOrder.orderCode}. Hướng dẫn: chỉ chọn các sản phẩm có trong đơn gốc.`);
    }

    const retQty = Number(rItem.returnedQty) || 1;
    const alreadyReturned = alreadyReturnedBySku[String(orderItem.skuId)] || 0;
    const remaining = orderItem.orderedQty - alreadyReturned;
    if (retQty > remaining) {
      throw new Error(
        `Sản phẩm ${orderItem.skuCode}: số lượng yêu cầu trả là ${retQty}, vượt quá số lượng còn được phép trả là ${Math.max(remaining, 0)} trong tổng số ${orderItem.orderedQty} sản phẩm đã mua, số lượng đã trả trước đó là ${alreadyReturned}. ` +
        'Hướng dẫn: giảm số lượng trả xuống bằng hoặc thấp hơn số còn lại.'
      );
    }

    calculatedReturnedValue += retQty * orderItem.unitSalePrice;
    totalReturnedQty += retQty;

    // [GBR-13] Defective Garment Quarantine Isolation:
    // Nếu hàng lỗi xưởng hoặc tình trạng bẩn/hư hỏng -> tự động định tuyến vào QUARANTINE_DEFECT
    const itemCondition = rItem.condition || (faultClassification.isStoreFault ? 'DIRTY_OR_DAMAGED' : 'GOOD_INTACT');
    const itemDisposition =
      itemCondition === 'DIRTY_OR_DAMAGED' || faultClassification.isStoreFault
        ? 'QUARANTINE_DEFECT'
        : (rItem.disposition || 'RESTOCK_SALEABLE');

    inspectedItems.push({
      skuId: orderItem.skuId,
      skuBarcode: orderItem.skuBarcode,
      returnedQty: retQty,
      condition: itemCondition,
      disposition: itemDisposition,
    });
  }

  const resolvedReturnType = returnType || 'RETURN_FOR_REFUND';
  const isExchange = resolvedReturnType === 'EXCHANGE_PRODUCT';

  // Đơn Trả hàng hoàn tiền: luôn hoàn 100% giá trị sản phẩm (không có phụ phí).
  // Đơn Đổi hàng: cho phép Seller thêm phụ phí đổi hàng (0đ, 10%, hoặc số tiền tùy chỉnh).
  let resolvedSurchargeMode = 'NONE';
  let resolvedSurchargeAmount = 0;
  if (isExchange) {
    const allowedModes = ['NONE', 'PERCENT_10', 'CUSTOM'];
    resolvedSurchargeMode = allowedModes.includes(surchargeMode) ? surchargeMode : 'NONE';
    if (resolvedSurchargeMode === 'PERCENT_10') {
      resolvedSurchargeAmount = Math.round(calculatedReturnedValue * 0.1);
    } else if (resolvedSurchargeMode === 'CUSTOM') {
      const parsed = Number(surchargeAmount);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error('Số tiền phụ phí đổi hàng không được nhỏ hơn 0.');
      }
      resolvedSurchargeAmount = Math.round(parsed);
    }
  }

  const netRefundAmount = isExchange
    ? calculatedReturnedValue
    : Math.max(0, calculatedReturnedValue - Math.max(0, Number(shippingFeeDeduction) || 0));

  const rmaCode = await CounterSequence.getNextSequence('RMA_CODE', 'RMA', 5);
  const now = new Date();

  const newRma = await ReturnRequest.create({
    rmaCode,
    originalOrderId: originalOrder._id,
    customerId: originalOrder.customerId,
    createdBySellerId: user._id,
    returnType: resolvedReturnType,
    returnWaybillCode: (returnWaybillCode || '').toUpperCase().trim(),
    reasonDescription: reasonDescription || '',
    refundBanking: normalizedRefundBanking,
    status: 'REQUESTED',
    refundRequest:
      !isExchange && netRefundAmount > 0
        ? {
            status: 'PENDING_ACCOUNTANT',
            requestedByUserId: user._id,
            requestedAt: now,
            requestedAmount: netRefundAmount,
            requestNote: (reasonDescription || '').trim(),
            supportingDocuments: [],
          }
        : { status: 'NONE' },
    warehouseInspection: {
      items: inspectedItems,
    },
    financialAccounting: {
      returnedMerchandiseValue: calculatedReturnedValue,
      surchargeMode: resolvedSurchargeMode,
      apply10PercentSurcharge: isExchange && resolvedSurchargeMode === 'PERCENT_10',
      surcharge10PercentAmount: resolvedSurchargeAmount,
      exchangePriceVarianceAmount: 0,
      shippingFeeDeduction: Math.max(0, Number(shippingFeeDeduction) || 0),
      finalNetRefundOrCollect: netRefundAmount,
    },
  });

  // Thống nhất trạng thái đơn hàng gốc sau khi đổi/trả
  if (isExchange) {
    originalOrder.status = 'EXCHANGE_REQUESTED';
  } else {
    originalOrder.status = 'RETURN_REQUESTED';
  }
  originalOrder.linkedReturnRequestId = newRma._id;
  await originalOrder.save();

  // Phát thông báo Realtime tự động gửi đến Kho (Warehouse) qua Socket.io
  emitRmaAlert({
    rmaCode: newRma.rmaCode,
    originalOrderCode: originalOrder.orderCode,
    returnType: newRma.returnType,
    itemsCount: inspectedItems.length,
    reasonDescription: reasonDescription || 'Không có ghi chú',
    message: `Đơn ${originalOrder.orderCode} vừa tạo phiếu ${isExchange ? 'đổi hàng' : 'trả hàng'}: ${newRma.rmaCode}`,
    createdAt: now,
  });

  // Với đơn Trả hàng hoàn tiền: thông báo NGAY cho Kế toán để tạo phiếu chi hoàn 100% giá trị sản phẩm
  if (!isExchange && netRefundAmount > 0) {
    publishRealtime('refund-request:changed', {
      rmaId: String(newRma._id),
      rmaCode: newRma.rmaCode,
      orderCode: originalOrder.orderCode,
      status: 'PENDING_ACCOUNTANT',
    });
    notifyWorkflow({
      roles: {
        WAREHOUSE_ACCOUNTANT: `/accountant/cash-flow-vouchers?tab=refund_requests&rmaId=${newRma._id}`,
      },
      title: `Yêu cầu tạo phiếu chi hoàn tiền: ${newRma.rmaCode}`,
      message: `Seller vừa tạo đơn trả hàng ${newRma.rmaCode} (Đơn ${originalOrder.orderCode}) — Cần chi hoàn 100%: ${netRefundAmount.toLocaleString('vi-VN')} ₫ · STK: ${normalizedRefundBanking.bankName || ''} ${normalizedRefundBanking.accountNumber || ''} (${normalizedRefundBanking.accountHolder || ''}).`,
      type: 'CUSTOMER_REFUND_DUE',
      priority: 'HIGH',
      metadata: {
        rmaId: String(newRma._id),
        rmaCode: newRma.rmaCode,
        orderCode: originalOrder.orderCode,
        amount: netRefundAmount,
      },
      actor: user,
    });
  }

  await recordSystemLog({
    actor: user,
    majorFeature: 'Reverse Logistics',
    subFeature: 'Return Merchandise Authorization',
    action: 'CREATE_RMA_REQUEST',
    targetCollection: 'ReturnRequest',
    targetId: newRma._id,
    targetCode: newRma.rmaCode,
    afterSnapshot: { ...newRma.toObject(), reasonDescription },
    req,
  });

  return newRma;
};

/**
 * Lấy danh sách RMA
 */
export const getRmaList = async (filters, user) => {
  const { status, returnType, search, page = 1, limit = 20 } = filters;
  const query = {};

  if (user.roleCode === 'SELLER') {
    if (filters.viewAll !== 'true') {
      query.createdBySellerId = user._id;
    }
  }

  if (status) query.status = status;
  if (returnType) query.returnType = returnType;
  if (filters.customerId) query.customerId = filters.customerId;

  if (search && search.trim()) {
    const s = search.trim();
    query.$or = [
      { rmaCode: new RegExp(s, 'i') },
      { returnWaybillCode: new RegExp(s, 'i') },
    ];
  }

  const skip = (Math.max(1, Number(page)) - 1) * Number(limit);

  const rmas = await ReturnRequest.find(query)
    .populate('customerId', 'customerCode fullName phone')
    .populate('createdBySellerId', 'employeeCode fullName email')
    .populate('originalOrderId', 'orderCode totalOrderAmount status')
    .populate('financialAccounting.exchangeOrderId', 'orderCode totalOrderAmount status')
    .populate('refundRequest.voucherId', 'voucherCode status amount paidAt supportingDocuments transactionReference')
    .populate('refundRequest.reviewedByAccountantId', 'employeeCode fullName')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit))
    .lean();

  const total = await ReturnRequest.countDocuments(query);

  return {
    items: rmas,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

/**
 * Lấy chi tiết RMA theo ID
 */
export const getRmaById = async (rmaId) => {
  const rma = await ReturnRequest.findById(rmaId)
    .populate('customerId')
    .populate('createdBySellerId', 'employeeCode fullName email')
    .populate('originalOrderId')
    .populate('financialAccounting.exchangeOrderId')
    .populate('warehouseInspection.items.skuId')
    .populate('refundRequest.voucherId', 'voucherCode status amount paidAt supportingDocuments transactionReference')
    .populate('refundRequest.reviewedByAccountantId', 'employeeCode fullName')
    .lean();

  if (!rma) {
    throw new Error('Phiếu RMA không tồn tại');
  }

  return rma;
};

/**
 * Kế toán: danh sách yêu cầu hoàn tiền (hỗ trợ lọc status = PENDING_ACCOUNTANT | APPROVED | REJECTED | ALL).
 */
export const getRefundRequests = async (filters = {}) => {
  const status = filters.status || 'PENDING_ACCOUNTANT';
  const query =
    status === 'ALL'
      ? { 'refundRequest.status': { $in: ['PENDING_ACCOUNTANT', 'APPROVED', 'REJECTED'] } }
      : { 'refundRequest.status': status };

  const items = await ReturnRequest.find(query)
    .populate('customerId', 'customerCode fullName phone')
    .populate('originalOrderId', 'orderCode status')
    .populate('createdBySellerId', 'employeeCode fullName')
    .populate('refundRequest.requestedByUserId', 'employeeCode fullName')
    .populate('refundRequest.reviewedByAccountantId', 'employeeCode fullName')
    .populate('refundRequest.voucherId', 'voucherCode status amount paidAt supportingDocuments transactionReference')
    .sort({ 'refundRequest.requestedAt': -1, updatedAt: -1 })
    .lean();
  return { items, total: items.length };
};

/**
 * [GBR-14] Kế toán XÁC NHẬN ĐÃ CHI hoàn tiền (kèm hình ảnh chuyển khoản) -> tạo phiếu chi PAID & thông báo cho Seller.
 */
export const approveRefundRequest = async (
  rmaId,
  { paymentMethod = 'BANK_TRANSFER', note, transactionReference = '', supportingDocuments = [] } = {},
  accountant,
  req
) => {
  const ALLOWED_PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'COD_BALANCE_OFFSET'];
  if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new Error('Phương thức thanh toán không hợp lệ (chỉ chấp nhận BANK_TRANSFER, CASH hoặc COD_BALANCE_OFFSET).');
  }

  const normalizedDocs = Array.isArray(supportingDocuments)
    ? supportingDocuments
        .filter((d) => d && typeof d.url === 'string' && d.url.trim())
        .map((d) => ({
          name: String(d.name || 'Chung_tu_chuyen_khoan.jpg').trim(),
          url: d.url.trim(),
          fileSize: Number(d.fileSize) || 0,
          mimeType: String(d.mimeType || 'image/jpeg'),
          uploadedAt: new Date(),
        }))
    : [];

  const rma = await ReturnRequest.findById(rmaId)
    .populate('customerId', 'fullName phone')
    .populate('originalOrderId', 'orderCode shippingRecipient');
  if (!rma) throw new Error('Không tìm thấy phiếu RMA. Hướng dẫn: tải lại danh sách yêu cầu hoàn tiền.');

  if (rma.status === 'REJECTED') {
    throw new Error(`Phiếu ${rma.rmaCode} đã bị hủy hoặc từ chối (REJECTED), không thể duyệt chi hoàn tiền.`);
  }

  if (rma.refundRequest?.status !== 'PENDING_ACCOUNTANT') {
    throw new Error(`Phiếu ${rma.rmaCode} không ở trạng thái chờ Kế toán duyệt (hiện tại: ${rma.refundRequest?.status || 'NONE'}).`);
  }

  const salesOrderId = rma.originalOrderId?._id || rma.originalOrderId;
  if (!salesOrderId || !rma._id) {
    throw new Error('Không thể lập phiếu chi hoàn tiền do thiếu chứng từ gốc tham chiếu.');
  }

  const amount = Number(rma.refundRequest.requestedAmount) || 0;
  if (amount <= 0) {
    throw new Error(`Số tiền hoàn của phiếu ${rma.rmaCode} phải lớn hơn 0.`);
  }

  const bankHolder = (rma.refundBanking?.accountHolder || '').toUpperCase().trim();
  const recipientName =
    rma.customerId?.fullName?.trim() ||
    rma.originalOrderId?.shippingRecipient?.name?.trim() ||
    bankHolder ||
    'Khách hàng';
  const orderCodeLabel = rma.originalOrderId?.orderCode ? ` (Đơn ${rma.originalOrderId.orderCode})` : '';
  const paymentReason =
    note?.trim() ||
    `Hoàn tiền khách theo phiếu ${rma.rmaCode}${orderCodeLabel} - ${rma.refundBanking?.bankName || ''} ${rma.refundBanking?.accountNumber || ''} ${bankHolder}`.trim();

  const voucherCode = await CounterSequence.getNextSequence('CASH_OUT_VOUCHER', 'PC', 5);
  const now = new Date();
  const voucher = await CashFlowVoucher.create({
    voucherCode,
    flowType: 'CASH_OUT',
    category: 'CUSTOMER_RETURN_REFUND',
    paymentReason,
    recipient: {
      name: recipientName,
      phone: rma.customerId?.phone || rma.originalOrderId?.shippingRecipient?.phone || '',
      address: rma.originalOrderId?.shippingRecipient?.address || '',
      recipientType: 'CUSTOMER',
    },
    amount,
    paymentMethod,
    bankInfo: {
      bankName: rma.refundBanking?.bankName || '',
      accountNo: rma.refundBanking?.accountNumber || '',
      accountHolder: bankHolder,
    },
    status: 'PAID',
    salesOrderId,
    returnRequestId: rma._id,
    supportingDocuments: normalizedDocs,
    transactionReference: String(transactionReference || '').trim(),
    createdByAccountantId: accountant._id,
    confirmedByAccountantId: accountant._id,
    confirmedAt: now,
    paidByUserId: accountant._id,
    paidAt: now,
    notes: paymentReason,
  });

  rma.refundRequest.status = 'APPROVED';
  rma.refundRequest.reviewedByAccountantId = accountant._id;
  rma.refundRequest.reviewedAt = now;
  rma.refundRequest.voucherId = voucher._id;
  rma.refundRequest.supportingDocuments = normalizedDocs;
  rma.status = 'ACCOUNTANT_APPROVED';
  rma.financialAccounting.approvedByAccountantId = accountant._id;
  rma.financialAccounting.approvedAt = now;
  await rma.save();

  // Đồng bộ trạng thái thanh toán của đơn hàng gốc sang REFUNDED
  await SalesOrder.updateOne({ _id: salesOrderId }, { $set: { paymentStatus: 'REFUNDED' } });

  publishRealtime('refund-request:changed', {
    rmaId: String(rma._id),
    rmaCode: rma.rmaCode,
    orderCode: rma.originalOrderId?.orderCode || '',
    status: 'APPROVED',
  });

  // Gửi thông báo realtime + chuông kèm chứng từ ảnh chuyển khoản về cho Seller
  const sellerTargetUrl = `/seller/orders?tab=rma_returns&rmaId=${rma._id}`;
  notifyWorkflow({
    roles: {
      SELLER: sellerTargetUrl,
    },
    title: `Kế toán đã chi hoàn tiền: ${rma.rmaCode}`,
    message: `Phiếu chi ${voucher.voucherCode} (${amount.toLocaleString('vi-VN')} ₫) cho đơn ${rma.originalOrderId?.orderCode || ''} đã được thanh toán${normalizedDocs.length > 0 ? ` kèm ${normalizedDocs.length} ảnh chứng từ chuyển khoản` : ''}. Bấm để xem chi tiết & hình ảnh đính kèm.`,
    type: 'CUSTOMER_REFUND_DUE',
    priority: 'HIGH',
    metadata: {
      rmaId: String(rma._id),
      rmaCode: rma.rmaCode,
      voucherCode: voucher.voucherCode,
      amount,
      hasProofImages: normalizedDocs.length > 0,
    },
    actor: accountant,
  });

  await recordSystemLog({
    actor: accountant,
    subFeature: 'Refund Approval',
    action: 'APPROVE_REFUND_CREATE_VOUCHER',
    targetCollection: 'CashFlowVoucher',
    targetId: voucher._id,
    targetCode: voucher.voucherCode,
    afterSnapshot: voucher.toObject(),
    req,
  });

  return { rma, voucher };
};

/**
 * Kế toán TỪ CHỐI yêu cầu hoàn tiền (bắt buộc ghi lý do để Seller xử lý lại).
 */
export const rejectRefundRequest = async (rmaId, { reason } = {}, accountant, req) => {
  const rma = await ReturnRequest.findById(rmaId);
  if (!rma) throw new Error('Không tìm thấy phiếu RMA. Hướng dẫn: tải lại danh sách yêu cầu hoàn tiền.');
  if (rma.status === 'REJECTED') {
    throw new Error(`Phiếu ${rma.rmaCode} đã bị hủy hoặc từ chối (REJECTED), không thể duyệt chi hoàn tiền.`);
  }

  if (rma.refundRequest?.status !== 'PENDING_ACCOUNTANT') {
    throw new Error(`Phiếu ${rma.rmaCode} không ở trạng thái chờ Kế toán duyệt nên không thể từ chối.`);
  }
  if (!reason || !reason.trim()) {
    throw new Error('Bắt buộc nhập lý do từ chối. Hướng dẫn: ghi rõ lý do (ví dụ: sai số tài khoản, hàng trả chưa về kho) để Seller chỉnh sửa và gửi lại.');
  }

  rma.refundRequest.status = 'REJECTED';
  rma.refundRequest.rejectReason = reason.trim();
  rma.refundRequest.reviewedByAccountantId = accountant._id;
  rma.refundRequest.reviewedAt = new Date();
  await rma.save();

  await recordSystemLog({
    actor: accountant,
    subFeature: 'Refund Approval',
    action: 'REJECT_REFUND_REQUEST',
    targetCollection: 'ReturnRequest',
    targetId: rma._id,
    targetCode: rma.rmaCode,
    afterSnapshot: { rejectReason: reason.trim() },
    req,
  });

  return rma;
};

export default {
  createReturnRequest,
  getRmaList,
  getRmaById,
  getRefundRequests,
  approveRefundRequest,
  rejectRefundRequest,
};
