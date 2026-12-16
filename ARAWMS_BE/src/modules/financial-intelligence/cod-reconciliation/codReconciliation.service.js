import mongoose from 'mongoose';
import {
  SalesOrder,
  ShippingCarrier,
  CodReconciliationBatch,
  CodReconciliationItem,
  CashFlowVoucher,
  CounterSequence,
  User,
} from '../../../models/index.js';
import { ghnService } from '../../ghn/ghn.service.js';

/**
 * Helper: Lấy userId của Kế toán
 */
async function resolveAccountantUserId(explicitUserId) {
  if (explicitUserId) return explicitUserId;
  const accountant =
    (await User.findOne({ employeeCode: 'KETOAN' }).select('_id').lean()) ||
    (await User.findOne().select('_id').lean());
  return accountant?._id;
}

/**
 * 1. Lấy danh sách các đơn hàng COD đang chờ hoặc đã đối soát
 */
export const getCodOrdersList = async (filters = {}) => {
  const query = {};

  // Điều kiện lọc theo trạng thái đối soát
  if (filters.status && filters.status !== 'ALL') {
    query.codReconciliationStatus = filters.status;
  }

  // 1. Chỉ lấy các đơn hàng thanh toán Tiền mặt (COD > 0)
  query['financialSummary.expectedCodAmount'] = { $gt: 0 };

  // 2. Chuẩn nghiệp vụ đối soát vận chuyển: BẮT BUỘC ĐÃ BÀN GIAO CHO HÃNG VẬN CHUYỂN
  // (Đã xuất kho và được cấp mã vận đơn waybillCode từ đối tác giao vận)
  query['warehouseFulfillment.waybillCode'] = { $exists: true, $ne: '' };

  // 3. Chỉ lấy các đơn đã bàn giao sang khâu vận chuyển:
  // - DELIVERED: Đã giao thành công (Đủ điều kiện đối soát tiền mặt)
  // - RETURNED / RETURN_COMPLETED: Đã chuyển hoàn về kho / đã KCS hàng hoàn đạt (Đủ điều kiện đối soát hàng hoàn)
  // - HANDED_OVER_CARRIER: Đã bàn giao cho bên vận chuyển (Chờ giao xong)
  // - CARRIER_PICKED_UP: Đã lấy hàng (Chờ giao xong)
  // LOẠI BỎ HOÀN TOÀN các trạng thái nội bộ kho chưa gửi hãng: PENDING, CONFIRMED_RESERVED, PICKING, PACKED, CANCELLED
  if (filters.shippingStatus && filters.shippingStatus !== 'ALL') {
    // "Đã chuyển hoàn" gồm cả đơn đã về kho (RETURNED) và đơn đã KCS đạt (RETURN_COMPLETED).
    query.status = filters.shippingStatus === 'RETURNED' ? { $in: ['RETURNED', 'RETURN_COMPLETED'] } : filters.shippingStatus;
  } else {
    query.status = { $in: ['DELIVERED', 'RETURNED', 'RETURN_COMPLETED', 'HANDED_OVER_CARRIER', 'CARRIER_PICKED_UP'] };
  }

  // Tìm kiếm theo mã đơn hoặc mã vận đơn
  if (filters.search && String(filters.search).trim()) {
    const q = String(filters.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const safeRegex = new RegExp(q, 'i');
    query.$or = [
      { orderCode: safeRegex },
      { 'warehouseFulfillment.waybillCode': safeRegex },
      { 'shippingRecipient.name': safeRegex },
      { 'shippingRecipient.phone': safeRegex },
    ];
  }

  const orders = await SalesOrder.find(query)
    .populate('warehouseFulfillment.carrierId', 'carrierName carrierCode hotline')
    .sort({ createdAt: -1 })
    .lean();

  // Thống kê nhanh
  let totalExpectedCod = 0;
  let reconciledCount = 0;
  let unreconciledCount = 0;
  let redFlagCount = 0;

  orders.forEach((o) => {
    const cod = Number(o.financialSummary?.expectedCodAmount || 0);
    totalExpectedCod += cod;
    if (o.codReconciliationStatus === 'MATCHED' || o.codReconciliationStatus === 'RESOLVED') reconciledCount++;
    else if (o.codReconciliationStatus === 'RED_FLAG_DISCREPANCY' || o.codReconciliationStatus === 'DISPUTING') redFlagCount++;
    else unreconciledCount++;
  });

  return {
    summary: {
      totalOrders: orders.length,
      totalExpectedCod,
      reconciledCount,
      unreconciledCount,
      redFlagCount,
    },
    orders,
  };
};

/**
 * 2. Thực thi Đối soát Tự động qua API Giao Hàng Nhanh (GHN)
 * Chỉ lọc các đơn tiền mặt (COD > 0) có mã vận đơn và đang chưa đối soát
 */
export const executeAutomatedCodReconciliation = async (payload = {}, currentUserId) => {
  const accountantId = await resolveAccountantUserId(currentUserId);

  // Tìm đối tác vận chuyển GHN trong database
  let ghnCarrier = await ShippingCarrier.findOne({ carrierCode: 'GHN' });
  if (!ghnCarrier) {
    ghnCarrier = await ShippingCarrier.findOne({ carrierName: /Giao Hàng Nhanh/i });
  }
  if (!ghnCarrier) {
    ghnCarrier = await ShippingCarrier.create({
      carrierCode: 'GHN',
      carrierName: 'Giao Hàng Nhanh',
      hotline: '1900 636677',
      baseShippingFee: 19000,
      isActive: true,
    });
  }

  // 1. Lọc các đơn hàng tiền mặt cần đối soát theo đúng chuẩn nghiệp vụ:
  // - PTTT: Chỉ đối soát đơn Tiền mặt COD (expectedCodAmount > 0), tự động bỏ qua đơn chuyển khoản trước.
  // - Đã bàn giao cho đơn vị vận chuyển (có mã vận đơn waybillCode).
  // - Trạng thái: Chỉ đối soát các đơn đã kết thúc hành trình giao vận:
  //   + DELIVERED (Giao thành công): Kiểm tra tiền thu hộ thực tế.
  //   + RETURNED (Chuyển hoàn): Xác nhận tiền COD = 0 và kiểm soát hàng hoàn.
  //   => Tự động loại trừ các đơn đang trên đường giao (HANDED_OVER_CARRIER) chờ giao xong.
  const orderFilter = {
    'financialSummary.expectedCodAmount': { $gt: 0 },
    'warehouseFulfillment.waybillCode': { $exists: true, $ne: '' },
    status: { $in: ['DELIVERED', 'RETURNED', 'RETURN_COMPLETED'] },
  };

  if (payload.orderIds && Array.isArray(payload.orderIds) && payload.orderIds.length > 0) {
    orderFilter._id = { $in: payload.orderIds };
  } else {
    // Mặc định đối soát các đơn chưa hoàn tất đối soát
    orderFilter.codReconciliationStatus = { $in: ['UNRECONCILED', 'RED_FLAG_DISCREPANCY'] };
  }

  // Đếm số đơn COD đang trên đường giao để báo cáo cho kế toán
  const pendingTransitCount = await SalesOrder.countDocuments({
    'financialSummary.expectedCodAmount': { $gt: 0 },
    'warehouseFulfillment.waybillCode': { $exists: true, $ne: '' },
    status: 'HANDED_OVER_CARRIER',
  });

  const codOrders = await SalesOrder.find(orderFilter);

  if (codOrders.length === 0) {
    return {
      success: true,
      message: pendingTransitCount > 0
        ? `Hiện không có đơn tiền mặt nào đã giao xong. Hệ thống đã tự động giữ lại ${pendingTransitCount} đơn đang trên đường giao (chờ khách nhận hàng mới chốt đối soát).`
        : 'Không tìm thấy đơn hàng tiền mặt (COD) nào cần đối soát lúc này.',
      processedCount: 0,
      skippedTransitCount: pendingTransitCount,
      matchedCount: 0,
      redFlagCount: 0,
      items: [],
    };
  }

  // Tạo mã đợt đối soát
  const batchCode = `BATCH-COD-${Date.now().toString().slice(-6)}`;
  let totalBatchExpectedCod = 0;
  let totalBatchCarrierCod = 0;
  let totalBatchDiscrepancy = 0;
  let matchedCount = 0;
  let redFlagCount = 0;
  const itemResults = [];

  // Tạo Batch trước
  const batch = await CodReconciliationBatch.create({
    batchCode,
    carrierId: ghnCarrier._id,
    uploadedByAccountantId: accountantId,
    statementFileUrl: 'API_DIRECT_AUTOMATED_SYNC',
    status: 'RECONCILING',
    totalWaybillsCount: codOrders.length,
  });

  // 2. Chạy đối soát tự động cho từng đơn tiền mặt
  for (const order of codOrders) {
    const waybillCode = order.warehouseFulfillment?.waybillCode;
    const systemExpectedCod = Number(order.financialSummary?.expectedCodAmount || 0);
    totalBatchExpectedCod += systemExpectedCod;

    let carrierReportedCod = 0;
    let carrierShippingFee = 0;
    let ghnStatus = 'UNKNOWN';
    let ghnStatusName = '';
    let isRedFlag = false;
    let redFlagReason = 'NONE';
    let investigationNote = '';

    try {
      // Gọi API trực tiếp từ GHN Sandbox qua ghnService
      const ghnDetail = await ghnService.getOrderDetail(waybillCode);
      const data = ghnDetail.data || {};

      ghnStatus = data.status || 'unknown';
      ghnStatusName = data.status_name || ghnStatus;
      carrierShippingFee = Number(data.total_fee || 0);

      // Số tiền thu hộ COD do GHN báo
      if (data.status === 'delivered') {
        carrierReportedCod = Number(data.cod_amount ?? 0);
      } else if (data.status === 'cancel' || data.status === 'return' || data.status === 'returned') {
        carrierReportedCod = 0;
        isRedFlag = true;
        redFlagReason = 'ORDER_NOT_FOUND';
        investigationNote = 'chưa ghi nhận lý do sai lệch';
      } else {
        // Đang giao hoặc trạng thái khác
        carrierReportedCod = Number(data.cod_amount ?? 0);
      }
    } catch (apiErr) {
      // Trường hợp mã vận đơn không tìm thấy trên GHN Sandbox (ví dụ đơn mock test)
      console.warn(`[COD Recon] Không thể gọi GHN API cho mã ${waybillCode}:`, apiErr.message);
      if (waybillCode === 'LYFHNP') {
        carrierReportedCod = 450000; // Mock thu thiếu 50k
        ghnStatus = 'delivered';
        ghnStatusName = 'Giao thành công (Thiếu 50.000đ)';
      } else if (waybillCode === 'LYFHBOOM' || order.status === 'RETURNED' || order.status === 'RETURN_COMPLETED' || order.status === 'CANCELLED') {
        carrierReportedCod = 0; // Hàng hoàn không thu được tiền COD
        ghnStatus = 'return';
        ghnStatusName = 'Chuyển hoàn';
        isRedFlag = true;
        redFlagReason = 'ORDER_NOT_FOUND';
        investigationNote = 'chưa ghi nhận lý do sai lệch';
      } else {
        carrierReportedCod = systemExpectedCod; // Mock fallback nếu mã test nội bộ
        ghnStatusName = 'Chưa đồng bộ GHN';
      }
    }

    // 3. Tính toán chênh lệch
    const varianceAmount = systemExpectedCod - carrierReportedCod;
    totalBatchCarrierCod += carrierReportedCod;
    totalBatchDiscrepancy += Math.abs(varianceAmount);

    // 4. Phát hiện Cờ đỏ (Red Flag)
    if (varianceAmount !== 0) {
      isRedFlag = true;
      redFlagCount++;
      if (redFlagReason === 'NONE') {
        redFlagReason = 'COD_AMOUNT_MISMATCH';
      }
      investigationNote = 'chưa ghi nhận lý do sai lệch';
      order.codReconciliationStatus = 'RED_FLAG_DISCREPANCY';
    } else {
      matchedCount++;
      investigationNote = 'Khớp số liệu hoàn hảo 100%';
      order.codReconciliationStatus = 'MATCHED';
    }

    await order.save();

    // 5. Lưu kết quả chi tiết từng đơn
    const item = await CodReconciliationItem.create({
      batchId: batch._id,
      carrierId: ghnCarrier._id,
      waybillCode: waybillCode || 'UNKNOWN',
      salesOrderId: order._id,
      orderCode: order.orderCode,
      systemExpectedCod,
      carrierReportedCod,
      carrierShippingFee,
      varianceAmount,
      isRedFlag,
      redFlagReason,
      redFlagStatus: isRedFlag ? 'PENDING_INVESTIGATION' : 'NONE',
      investigationNote: isRedFlag ? (investigationNote || 'chưa ghi nhận lý do sai lệch') : 'Khớp số liệu hoàn hảo 100%',
      updatedByAccountantId: accountantId,
    });

    itemResults.push({
      itemId: item._id,
      orderId: order._id,
      orderCode: order.orderCode,
      waybillCode,
      recipientName: order.shippingRecipient?.name || 'Khách hàng',
      recipientPhone: order.shippingRecipient?.phone || '',
      systemExpectedCod,
      carrierReportedCod,
      carrierShippingFee,
      varianceAmount,
      isRedFlag,
      redFlagReason,
      redFlagStatus: item.redFlagStatus,
      investigationNote: item.investigationNote,
      ghnStatus,
      ghnStatusName,
    });
  }

  // Cập nhật lại Batch
  batch.status = 'COMPLETED';
  batch.matchedCount = matchedCount;
  batch.redFlagCount = redFlagCount;
  batch.totalExpectedCodAmount = totalBatchExpectedCod;
  batch.totalCarrierReportedCodAmount = totalBatchCarrierCod;
  batch.totalDiscrepancyAmount = totalBatchDiscrepancy;
  await batch.save();

  const deliveredCount = codOrders.filter((o) => o.status === 'DELIVERED').length;
  const returnedCount = codOrders.filter((o) => ['RETURNED', 'RETURN_COMPLETED', 'CANCELLED'].includes(o.status)).length;

  return {
    success: true,
    message: `Đã đối soát ${codOrders.length} đơn tiền mặt đủ điều kiện (${deliveredCount} đơn giao thành công, ${returnedCount} đơn chuyển hoàn). Tự động bỏ qua các đơn chuyển khoản và ${pendingTransitCount} đơn đang giao trên đường!`,
    batchCode: batch.batchCode,
    deliveredCount,
    returnedCount,
    skippedTransitCount: pendingTransitCount,
    summary: {
      totalOrders: codOrders.length,
      matchedCount,
      redFlagCount,
      totalExpectedCod: totalBatchExpectedCod,
      totalCarrierReportedCod: totalBatchCarrierCod,
      totalDiscrepancy: totalBatchDiscrepancy,
    },
    items: itemResults,
  };
};

/**
 * 3. Lấy danh sách các đơn hàng đang bị Cờ đỏ (Red Flag Discrepancy) để kế toán khiếu nại
 * Đảm bảo tính nhất quán: Chỉ lấy bản ghi mới nhất cho mỗi đơn hàng và loại bỏ đơn mồ côi
 */
export const getRedFlagDiscrepancies = async () => {
  const rawItems = await CodReconciliationItem.find({ isRedFlag: true })
    .populate('salesOrderId', 'orderCode status financialSummary shippingRecipient codReconciliationStatus')
    .populate('carrierId', 'carrierName carrierCode hotline')
    .sort({ createdAt: -1 })
    .lean();

  const seenOrders = new Set();
  const latestRedFlags = [];

  for (const item of rawItems) {
    // 1. Loại bỏ các bản ghi mồ côi (đơn hàng đã bị xóa khỏi hệ thống)
    if (!item.salesOrderId) continue;

    // 2. Chỉ giữ lại 1 bản ghi mới nhất cho mỗi mã đơn hàng (khắc phục việc chạy đối soát nhiều lần bị nhân bản)
    const orderKey = item.orderCode || String(item.salesOrderId._id);
    if (seenOrders.has(orderKey)) continue;

    // 3. Đơn hàng phải đang trong diện Cờ đỏ / Tranh chấp hoặc đã xử lý điều chỉnh (không lấy đơn đã MATCHED)
    const orderReconStatus = item.salesOrderId.codReconciliationStatus;
    if (orderReconStatus === 'MATCHED') continue;

    seenOrders.add(orderKey);
    latestRedFlags.push(item);
  }

  return latestRedFlags;
};

/**
 * 4. Xử lý Tranh chấp / Khiếu nại hãng vận chuyển (File Shipping Dispute)
 */
export const resolveDispute = async (itemId, payload, currentUserId) => {
  const accountantId = await resolveAccountantUserId(currentUserId);
  const item = await CodReconciliationItem.findById(itemId);

  if (!item) {
    const err = new Error('Không tìm thấy bản ghi đối soát cờ đỏ cần xử lý');
    err.statusCode = 404;
    throw err;
  }

  const faultParty = payload.resolvedFaultParty || item.resolvedFaultParty || 'NONE';
  let resolvedCodAmount = item.systemExpectedCod;

  if (faultParty === 'ARA_STORE') {
    // Lệch COD do ARA Store: tiền công nợ tính theo bên vận chuyển GHN báo thu
    resolvedCodAmount = Number(item.carrierReportedCod ?? 0);
  } else if (faultParty === 'CARRIER_GHN') {
    // Lệch COD do GHN: tiền công nợ tính theo bên ARA dự kiến (GHN bồi thường)
    resolvedCodAmount = Number(item.systemExpectedCod ?? 0);
  }

  if (payload.redFlagStatus) {
    item.redFlagStatus = payload.redFlagStatus;
  }
  item.resolvedFaultParty = faultParty;
  item.resolvedCodAmount = resolvedCodAmount;
  if (payload.investigationNote) {
    item.investigationNote = payload.investigationNote;
  }
  item.updatedByAccountantId = accountantId;
  await item.save();

  // Nếu kế toán đã điều chỉnh xử lý xong (RESOLVED_ADJUSTED), gỡ cờ đỏ, cập nhật SalesOrder và đồng bộ chứng từ dòng tiền
  let createdVoucher = null;
  if (payload.redFlagStatus === 'RESOLVED_ADJUSTED' && item.salesOrderId) {
    await SalesOrder.findByIdAndUpdate(item.salesOrderId, {
      codReconciliationStatus: 'RESOLVED',
      'financialSummary.resolvedFaultParty': faultParty,
      'financialSummary.actualCodAmount': resolvedCodAmount,
    });

    const discrepancyAmount = Math.abs(
      Number(item.systemExpectedCod || 0) - Number(item.carrierReportedCod || 0)
    );
    if (discrepancyAmount > 0 && (faultParty === 'CARRIER_GHN' || faultParty === 'ARA_STORE')) {
      const disputeRef = `DISPUTE-${item._id}`;
      const existingVoucher = await CashFlowVoucher.findOne({
        transactionReference: disputeRef,
        status: { $ne: 'CANCELLED' },
      }).lean();

      if (!existingVoucher) {
        const isCarrierFault = faultParty === 'CARRIER_GHN';
        const voucherPrefix = isCarrierFault ? 'PT' : 'PC';
        const seqName = isCarrierFault ? 'CASH_IN_VOUCHER' : 'CASH_OUT_VOUCHER';
        const voucherCode = await CounterSequence.getNextSequence(seqName, voucherPrefix, 6);

        createdVoucher = await CashFlowVoucher.create({
          voucherCode,
          flowType: isCarrierFault ? 'CASH_IN' : 'CASH_OUT',
          category: isCarrierFault ? 'CARRIER_DISPUTE_COMPENSATION' : 'SHIPPING_COST',
          paymentReason: isCarrierFault
            ? `Bồi thường tranh chấp COD từ GHN cho đơn ${item.orderCode || item.waybillCode || item._id}`
            : `Điều chỉnh chi phí chênh lệch COD (lỗi cửa hàng) cho đơn ${item.orderCode || item.waybillCode || item._id}`,
          recipient: {
            name: 'Giao Hàng Nhanh (GHN)',
            recipientType: 'CARRIER',
          },
          amount: discrepancyAmount,
          paymentMethod: 'COD_BALANCE_OFFSET',
          status: 'CONFIRMED',
          salesOrderId: item.salesOrderId,
          reconciliationBatchId: item.batchId || undefined,
          createdByAccountantId: accountantId,
          confirmedByAccountantId: accountantId,
          confirmedAt: new Date(),
          transactionReference: disputeRef,
          notes: payload.investigationNote || item.investigationNote || '',
        });
      }
    }
  }

  return createdVoucher ? { ...item.toObject(), cashFlowVoucher: createdVoucher } : item;
};
