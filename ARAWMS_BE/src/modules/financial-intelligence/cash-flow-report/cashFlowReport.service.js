/*
 * File: cashFlowReport.service.js
 * Role: ACCOUNTANT & OWNER (Financial Intelligence - UC-111, UC-112)
 * Description: Real-time Cash Flow analytics + Periodic Cash Flow Reports submitted by Accountant to Owner
 *              (stored cleanly in ManagerReport collection with reportType = 'CASH_FLOW').
 */
import CashFlowVoucher from '../../../models/CashFlowVoucher.model.js';
import ManagerReport from '../../../models/ManagerReport.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import Notification from '../../../models/Notification.model.js';
import debtManagementService from '../debt-management/debtManagement.service.js';
import { httpError } from '../../../common/utils/httpError.js';
import { ownerAudit, ownerTransaction } from '../../../common/utils/ownerOperation.js';

const CATEGORY_LABELS = {
  SUPPLIER_PAYMENT: 'Chi trả Nhà cung cấp',
  SUPPLIER_DEPOSIT: 'Đặt cọc Hợp đồng NCC',
  SUPPLIER_INSTALLMENT: 'Thanh toán đợt HĐ NCC',
  CUSTOMER_REFUND: 'Hoàn tiền Khách hàng',
  CUSTOMER_RETURN_REFUND: 'Hoàn tiền Đơn trả hàng',
  SHIPPING_COST: 'Cước vận chuyển (GHN)',
  PRODUCTION_COST: 'Chi phí Gia công may',
  OPERATING_EXPENSE: 'Chi phí Vận hành & Vật tư',
  OTHER_EXPENSE: 'Chi phí Khác',
  CARRIER_COD_PAYOUT: 'Thu tiền COD từ GHN',
  SURCHARGE_REVENUE: 'Thu phụ phí đổi/trả',
  CARRIER_DISPUTE_COMPENSATION: 'Thu bồi thường vận chuyển',
};

const METHOD_LABELS = {
  BANK_TRANSFER: 'Chuyển khoản ngân hàng',
  CASH: 'Tiền mặt tại quỹ',
  COD_BALANCE_OFFSET: 'Bù trừ COD tự động',
};

const startOfDay = (d) => {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

const endOfDay = (d) => {
  const copy = new Date(d);
  copy.setHours(23, 59, 59, 999);
  return copy;
};

const formatShortDate = (d) => {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
};

const resolveDateRanges = (periodType = 'MONTH', fromDate = null, toDate = null) => {
  const now = new Date();
  let currStart;
  let currEnd;
  let prevStart;
  let prevEnd;
  let currLabel = '';
  let prevLabel = '';
  let granularity = 'DAY';

  if (periodType === 'WEEK') {
    const dayOfWeek = now.getDay();
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    currStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon));
    currEnd = endOfDay(new Date(currStart.getFullYear(), currStart.getMonth(), currStart.getDate() + 6));
    prevStart = startOfDay(new Date(currStart.getFullYear(), currStart.getMonth(), currStart.getDate() - 7));
    prevEnd = endOfDay(new Date(currStart.getFullYear(), currStart.getMonth(), currStart.getDate() - 1));
    currLabel = `Tuần này (${formatShortDate(currStart)} - ${formatShortDate(currEnd)})`;
    prevLabel = `Tuần trước (${formatShortDate(prevStart)} - ${formatShortDate(prevEnd)})`;
    granularity = 'DAY';
  } else if (periodType === 'QUARTER') {
    const q = Math.floor(now.getMonth() / 3);
    currStart = startOfDay(new Date(now.getFullYear(), q * 3, 1));
    currEnd = endOfDay(new Date(now.getFullYear(), q * 3 + 3, 0));
    prevStart = startOfDay(new Date(now.getFullYear(), q * 3 - 3, 1));
    prevEnd = endOfDay(new Date(now.getFullYear(), q * 3, 0));
    const prevQNum = q === 0 ? 4 : q;
    const prevYear = q === 0 ? now.getFullYear() - 1 : now.getFullYear();
    currLabel = `Quý ${q + 1}/${now.getFullYear()}`;
    prevLabel = `Quý ${prevQNum}/${prevYear}`;
    granularity = 'MONTH';
  } else if (periodType === 'YEAR') {
    currStart = startOfDay(new Date(now.getFullYear(), 0, 1));
    currEnd = endOfDay(new Date(now.getFullYear(), 11, 31));
    prevStart = startOfDay(new Date(now.getFullYear() - 1, 0, 1));
    prevEnd = endOfDay(new Date(now.getFullYear() - 1, 11, 31));
    currLabel = `Năm ${now.getFullYear()}`;
    prevLabel = `Năm ${now.getFullYear() - 1}`;
    granularity = 'MONTH';
  } else if (periodType === 'CUSTOM' && fromDate && toDate) {
    currStart = startOfDay(new Date(fromDate));
    currEnd = endOfDay(new Date(toDate));
    const durationMs = currEnd.getTime() - currStart.getTime() + 1;
    const durationDays = Math.max(1, Math.round(durationMs / (1000 * 60 * 60 * 24)));
    prevEnd = endOfDay(new Date(currStart.getTime() - 1));
    prevStart = startOfDay(new Date(prevEnd.getTime() - (durationDays - 1) * 24 * 60 * 60 * 1000));
    currLabel = `${formatShortDate(currStart)} - ${formatShortDate(currEnd)}`;
    prevLabel = `${formatShortDate(prevStart)} - ${formatShortDate(prevEnd)}`;
    granularity = durationDays > 60 ? 'MONTH' : 'DAY';
  } else {
    currStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
    currEnd = endOfDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    prevStart = startOfDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    prevEnd = endOfDay(new Date(now.getFullYear(), now.getMonth(), 0));
    currLabel = `Tháng ${now.getMonth() + 1}/${now.getFullYear()}`;
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    prevLabel = `Tháng ${prevDate.getMonth() + 1}/${prevDate.getFullYear()}`;
    granularity = 'DAY';
  }

  return {
    periodType,
    granularity,
    currentRange: { start: currStart, end: currEnd, label: currLabel },
    previousRange: { start: prevStart, end: prevEnd, label: prevLabel },
  };
};

const calcDelta = (current, previous) => {
  const c = Math.round(Number(current || 0));
  const p = Math.round(Number(previous || 0));
  const diff = c - p;
  let changePct = null;
  if (p !== 0) {
    changePct = Number(((diff / Math.abs(p)) * 100).toFixed(1));
  } else if (c !== 0) {
    changePct = 100;
  } else {
    changePct = 0;
  }
  return { current: c, previous: p, diff, changePct };
};

const aggregatePeriodCashFlow = (vouchers, granularity) => {
  let cashIn = 0;
  let cashOut = 0;
  let cashInCount = 0;
  let cashOutCount = 0;
  let pendingOutAmount = 0;
  let pendingOutCount = 0;

  const categoryOutMap = {};
  const categoryInMap = {};
  const methodMap = {};
  const bucketMap = {};

  vouchers.forEach((v) => {
    if (v.status === 'CANCELLED') return;
    const amt = Number(v.amount || 0);
    const isCashIn = v.flowType === 'CASH_IN';

    if (!isCashIn && (v.status === 'DRAFT' || v.status === 'CONFIRMED')) {
      pendingOutAmount += amt;
      pendingOutCount += 1;
    }

    // Chỉ tính dòng tiền thực tế trên các phiếu đã hoàn tất (PAID)
    if (v.status !== 'PAID') return;

    const dt = new Date(v.paidAt || v.voucherDate || v.createdAt);
    const bucketKey =
      granularity === 'MONTH'
        ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
        : `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const bucketLabel =
      granularity === 'MONTH'
        ? `T${dt.getMonth() + 1}/${dt.getFullYear()}`
        : `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;

    if (!bucketMap[bucketKey]) {
      bucketMap[bucketKey] = { key: bucketKey, label: bucketLabel, cashIn: 0, cashOut: 0, net: 0 };
    }

    const catKey = v.category || (isCashIn ? 'CARRIER_COD_PAYOUT' : 'OTHER_EXPENSE');
    const methodKey = v.paymentMethod || 'BANK_TRANSFER';
    if (!methodMap[methodKey]) {
      methodMap[methodKey] = {
        method: methodKey,
        label: METHOD_LABELS[methodKey] || methodKey,
        cashIn: 0,
        cashOut: 0,
        count: 0,
      };
    }
    methodMap[methodKey].count += 1;

    if (isCashIn) {
      cashIn += amt;
      cashInCount += 1;
      bucketMap[bucketKey].cashIn += amt;
      methodMap[methodKey].cashIn += amt;
      if (!categoryInMap[catKey]) {
        categoryInMap[catKey] = {
          category: catKey,
          label: CATEGORY_LABELS[catKey] || catKey,
          amount: 0,
          count: 0,
        };
      }
      categoryInMap[catKey].amount += amt;
      categoryInMap[catKey].count += 1;
    } else {
      cashOut += amt;
      cashOutCount += 1;
      bucketMap[bucketKey].cashOut += amt;
      methodMap[methodKey].cashOut += amt;
      if (!categoryOutMap[catKey]) {
        categoryOutMap[catKey] = {
          category: catKey,
          label: CATEGORY_LABELS[catKey] || catKey,
          amount: 0,
          count: 0,
        };
      }
      categoryOutMap[catKey].amount += amt;
      categoryOutMap[catKey].count += 1;
    }
    bucketMap[bucketKey].net = bucketMap[bucketKey].cashIn - bucketMap[bucketKey].cashOut;
  });

  const timeSeries = Object.values(bucketMap).sort((a, b) => a.key.localeCompare(b.key));

  const outBreakdown = Object.values(categoryOutMap)
    .sort((a, b) => b.amount - a.amount)
    .map((item) => ({
      ...item,
      sharePct: cashOut > 0 ? Number(((item.amount / cashOut) * 100).toFixed(1)) : 0,
    }));

  const inBreakdown = Object.values(categoryInMap)
    .sort((a, b) => b.amount - a.amount)
    .map((item) => ({
      ...item,
      sharePct: cashIn > 0 ? Number(((item.amount / cashIn) * 100).toFixed(1)) : 0,
    }));

  const methodBreakdown = Object.values(methodMap).sort(
    (a, b) => b.cashIn + b.cashOut - (a.cashIn + a.cashOut)
  );

  return {
    cashIn,
    cashOut,
    netCashFlow: cashIn - cashOut,
    cashInCount,
    cashOutCount,
    pendingOutAmount,
    pendingOutCount,
    timeSeries,
    outBreakdown,
    inBreakdown,
    methodBreakdown,
  };
};

/**
 * 1. Báo cáo Dòng tiền Real-time (Tab 1 cho Owner & Preview cho Kế toán)
 */
export const getRealtimeCashFlowReport = async (query = {}) => {
  const { periodType = 'MONTH', fromDate = null, toDate = null, flowType = 'ALL', paymentMethod = 'ALL' } = query;
  const ranges = resolveDateRanges(periodType, fromDate, toDate);
  const { currentRange, previousRange, granularity } = ranges;

  const baseFilter = {};
  if (flowType && flowType !== 'ALL') {
    baseFilter.flowType = flowType;
  }
  if (paymentMethod && paymentMethod !== 'ALL') {
    baseFilter.paymentMethod = paymentMethod;
  }

  const [currVouchers, prevVouchers, supplierDebt, carrierDebt] = await Promise.all([
    CashFlowVoucher.find({
      ...baseFilter,
      voucherDate: { $gte: currentRange.start, $lte: currentRange.end },
    })
      .populate('supplierId', 'supplierCode supplierName')
      .populate('carrierId', 'carrierCode carrierName')
      .populate('createdByAccountantId', 'fullName employeeCode')
      .sort({ voucherDate: -1, createdAt: -1 })
      .lean(),
    CashFlowVoucher.find({
      ...baseFilter,
      status: 'PAID',
      voucherDate: { $gte: previousRange.start, $lte: previousRange.end },
    })
      .select('flowType amount status voucherDate paidAt')
      .lean(),
    debtManagementService.getSupplierDebtOverview().catch(() => null),
    debtManagementService.getCarrierDebtOverview().catch(() => null),
  ]);

  const currAgg = aggregatePeriodCashFlow(currVouchers, granularity);
  const prevAgg = aggregatePeriodCashFlow(prevVouchers, granularity);

  const topOutflows = currVouchers
    .filter((v) => v.status === 'PAID' && v.flowType !== 'CASH_IN')
    .sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0))
    .slice(0, 5)
    .map((v) => ({
      _id: v._id,
      voucherCode: v.voucherCode,
      category: v.category,
      categoryLabel: CATEGORY_LABELS[v.category] || v.category,
      amount: Number(v.amount || 0),
      paymentMethod: v.paymentMethod,
      recipientName: v.supplierId?.supplierName || v.carrierId?.carrierName || v.recipient?.name || '—',
      paymentReason: v.paymentReason,
      voucherDate: v.voucherDate,
    }));

  const supplierKpis = supplierDebt?.kpis || {};
  const carrierMetrics = carrierDebt?.metrics || {};

  return {
    period: {
      periodType,
      granularity,
      current: currentRange,
      previous: previousRange,
    },
    kpis: {
      cashIn: calcDelta(currAgg.cashIn, prevAgg.cashIn),
      cashOut: calcDelta(currAgg.cashOut, prevAgg.cashOut),
      netCashFlow: calcDelta(currAgg.netCashFlow, prevAgg.netCashFlow),
      cashInCount: currAgg.cashInCount,
      cashOutCount: currAgg.cashOutCount,
      pendingOutAmount: Math.round(currAgg.pendingOutAmount),
      pendingOutCount: currAgg.pendingOutCount,
    },
    liquiditySnapshot: {
      supplierRemainingDebt: Math.round(Number(supplierKpis.totalSupplierDebt || 0)),
      supplierOverdueDebt: Math.round(Number(supplierKpis.totalOverdueDebt || 0)),
      carrierPendingCod: Math.round(Number(carrierMetrics.totalPendingCod || 0)),
      carrierUnpaidShippingFee: Math.round(Number(carrierMetrics.totalShippingFee || 0)),
    },
    charts: {
      timeSeries: currAgg.timeSeries,
      outBreakdown: currAgg.outBreakdown,
      inBreakdown: currAgg.inBreakdown,
      methodBreakdown: currAgg.methodBreakdown,
    },
    topOutflows,
    vouchers: currVouchers.map((v) => ({
      _id: v._id,
      voucherCode: v.voucherCode,
      flowType: v.flowType,
      category: v.category,
      categoryLabel: CATEGORY_LABELS[v.category] || v.category,
      amount: Number(v.amount || 0),
      paymentMethod: v.paymentMethod,
      methodLabel: METHOD_LABELS[v.paymentMethod] || v.paymentMethod,
      status: v.status,
      paymentReason: v.paymentReason,
      recipientName: v.supplierId?.supplierName || v.carrierId?.carrierName || v.recipient?.name || '—',
      transactionReference: v.transactionReference || '',
      voucherDate: v.voucherDate,
      paidAt: v.paidAt,
      supportingDocuments: v.supportingDocuments || [],
      createdBy: v.createdByAccountantId?.fullName || 'Kế toán kho',
    })),
  };
};

/**
 * 2. Kế toán lập & chốt Báo cáo Dòng tiền định kỳ gửi Owner (lưu vào manager_reports với reportType = 'CASH_FLOW')
 */
export const createCashFlowReport = async (payload, currentUserId) => {
  const {
    title,
    periodType = 'MONTH',
    fromDate = null,
    toDate = null,
    summary = '',
    accountantNote = '',
    status = 'SUBMITTED',
  } = payload;

  const realtimeSnapshot = await getRealtimeCashFlowReport({ periodType, fromDate, toDate });
  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const code = await CounterSequence.getNextSequence(`CASHFLOW_REPORT_${todayStr}`, `BC-DT-${todayStr}`, 3);

  const report = await ManagerReport.create({
    code,
    reportType: 'CASH_FLOW',
    title: title.trim(),
    periodStart: realtimeSnapshot.period.current.start,
    periodEnd: realtimeSnapshot.period.current.end,
    summary:
      summary.trim() ||
      `Thu: ${realtimeSnapshot.kpis.cashIn.current.toLocaleString('vi-VN')} ₫ | Chi: ${realtimeSnapshot.kpis.cashOut.current.toLocaleString('vi-VN')} ₫ | Thuần: ${realtimeSnapshot.kpis.netCashFlow.current.toLocaleString('vi-VN')} ₫`,
    content: {
      periodType,
      periodLabel: realtimeSnapshot.period.current.label,
      kpis: realtimeSnapshot.kpis,
      liquiditySnapshot: realtimeSnapshot.liquiditySnapshot,
      outBreakdown: realtimeSnapshot.charts.outBreakdown,
      inBreakdown: realtimeSnapshot.charts.inBreakdown,
      methodBreakdown: realtimeSnapshot.charts.methodBreakdown,
      topOutflows: realtimeSnapshot.topOutflows,
      totalVoucherCount: realtimeSnapshot.vouchers.length,
      accountantNote: accountantNote.trim(),
    },
    status,
    submittedBy: currentUserId,
    submittedAt: status === 'SUBMITTED' ? new Date() : null,
  });

  if (status === 'SUBMITTED') {
    await Notification.create({
      recipientRole: 'OWNER',
      type: 'CASH_FLOW_REPORT',
      title: `Báo cáo dòng tiền mới: ${report.code}`,
      message: `Kế toán vừa gửi báo cáo dòng tiền "${report.title}" (${realtimeSnapshot.period.current.label}).`,
      targetUrl: '/owner/cash-flow-report?tab=submitted',
      isRead: false,
    }).catch(() => {});
  }

  return ManagerReport.findById(report._id)
    .populate('submittedBy', 'fullName employeeCode')
    .populate('reviewedBy', 'fullName employeeCode')
    .lean();
};

/**
 * 3. Danh sách Báo cáo Dòng tiền định kỳ (Owner chỉ xem SUBMITTED & REVIEWED; Accountant xem cả DRAFT)
 */
export const listCashFlowReports = async (query = {}, currentUser) => {
  const roleCode = currentUser?.roleCode || currentUser?.roleId?.roleCode;
  const filter = {
    reportType: 'CASH_FLOW',
    isDeleted: { $ne: true },
  };

  if (roleCode === 'OWNER') {
    filter.status =
      query.status && ['SUBMITTED', 'REVIEWED'].includes(query.status)
        ? query.status
        : { $in: ['SUBMITTED', 'REVIEWED'] };
  } else if (query.status && ['DRAFT', 'SUBMITTED', 'REVIEWED'].includes(query.status)) {
    filter.status = query.status;
  }

  const items = await ManagerReport.find(filter)
    .populate('submittedBy', 'fullName employeeCode')
    .populate('reviewedBy', 'fullName employeeCode')
    .sort({ submittedAt: -1, createdAt: -1 })
    .lean();

  return items;
};

/**
 * 4. Xem chi tiết 1 Báo cáo Dòng tiền kỳ đã chốt
 */
export const getCashFlowReportById = async (id, currentUser) => {
  const roleCode = currentUser?.roleCode || currentUser?.roleId?.roleCode;
  const filter = { _id: id, reportType: 'CASH_FLOW', isDeleted: { $ne: true } };
  if (roleCode === 'OWNER') {
    filter.status = { $in: ['SUBMITTED', 'REVIEWED'] };
  }

  const report = await ManagerReport.findOne(filter)
    .populate('submittedBy', 'fullName employeeCode')
    .populate('reviewedBy', 'fullName employeeCode')
    .lean();

  if (!report) {
    throw httpError(404, 'Không tìm thấy báo cáo dòng tiền yêu cầu.');
  }
  return report;
};

/**
 * 5. Kế toán gửi bản nháp báo cáo lên Owner (DRAFT -> SUBMITTED)
 */
export const submitCashFlowReport = async (id, currentUserId) => {
  const report = await ManagerReport.findOne({ _id: id, reportType: 'CASH_FLOW', isDeleted: { $ne: true } });
  if (!report) {
    throw httpError(404, 'Không tìm thấy báo cáo dòng tiền.');
  }
  if (report.status !== 'DRAFT') {
    throw httpError(409, 'Báo cáo này đã được gửi lên Chủ cửa hàng trước đó.');
  }

  report.status = 'SUBMITTED';
  report.submittedBy = currentUserId;
  report.submittedAt = new Date();
  await report.save();

  await Notification.create({
    recipientRole: 'OWNER',
    type: 'CASH_FLOW_REPORT',
    title: `Báo cáo dòng tiền mới: ${report.code}`,
    message: `Kế toán vừa gửi báo cáo dòng tiền "${report.title}".`,
    targetUrl: '/owner/cash-flow-report?tab=submitted',
    isRead: false,
  }).catch(() => {});

  return ManagerReport.findById(report._id)
    .populate('submittedBy', 'fullName employeeCode')
    .populate('reviewedBy', 'fullName employeeCode')
    .lean();
};

/**
 * 6. Owner xác nhận đã xem & ghi chỉ đạo phản hồi (SUBMITTED -> REVIEWED)
 */
export const reviewCashFlowReport = async (req) => {
  const comment = (req.body?.comment || '').trim();
  return ownerTransaction(async (session) => {
    const report = await ManagerReport.findOne({
      _id: req.params.id,
      reportType: 'CASH_FLOW',
      isDeleted: { $ne: true },
    }).session(session);

    if (!report || report.status === 'DRAFT') {
      throw httpError(404, 'Không tìm thấy báo cáo dòng tiền đã gửi.');
    }
    if (report.status !== 'SUBMITTED') {
      throw httpError(409, 'Báo cáo dòng tiền này đã được xác nhận xem trước đó.');
    }

    report.status = 'REVIEWED';
    report.reviewedBy = req.user._id;
    report.reviewedAt = new Date();
    report.ownerComment = comment;
    await report.save({ session });

    await ownerAudit(
      req,
      session,
      'Financial Intelligence',
      'Cash Flow Reports',
      'REVIEW_CASH_FLOW_REPORT',
      { collection: 'manager_reports', id: report._id, code: report.code },
      { status: 'SUBMITTED' },
      { status: 'REVIEWED', comment }
    );

    await Notification.create({
      recipientRole: 'WAREHOUSE_ACCOUNTANT',
      type: 'CASH_FLOW_REPORT_REVIEWED',
      title: `Chủ cửa hàng đã duyệt báo cáo ${report.code}`,
      message: comment
        ? `Phản hồi từ Chủ cửa hàng cho "${report.title}": ${comment}`
        : `Chủ cửa hàng đã xác nhận xem báo cáo dòng tiền "${report.title}".`,
      targetUrl: '/accountant',
      isRead: false,
    }).catch(() => {});

    return ManagerReport.findById(report._id)
      .session(session)
      .populate('submittedBy', 'fullName employeeCode')
      .populate('reviewedBy', 'fullName employeeCode')
      .lean();
  });
};

export default {
  getRealtimeCashFlowReport,
  createCashFlowReport,
  listCashFlowReports,
  getCashFlowReportById,
  submitCashFlowReport,
  reviewCashFlowReport,
};
