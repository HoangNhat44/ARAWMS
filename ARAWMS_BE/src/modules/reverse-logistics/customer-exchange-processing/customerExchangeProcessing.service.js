/**
 * ============================================================================
 * @title        : Customer Exchange Processing Service
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-10-27
 * @description  : Xử lý quy trình tạo đơn hàng đổi mới cho khách hàng (UC-83) của Seller,
 *                 liên kết phiếu RMA, tính chênh lệch giá và kích hoạt giữ chỗ kho (GBR-10).
 * @module       : Reverse Logistics / Customer Exchange Processing
 * @layer        : Service
 * ============================================================================
 */

import ReturnRequest from '../../../models/ReturnRequest.model.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import Sku from '../../../models/Sku.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import SystemLog from '../../../models/SystemLog.model.js';
import { ghnService } from '../../ghn/ghn.service.js';
import { assertWarehouseUnlockedForStocktake } from '../../../common/services/stocktakeLockGuard.js';

/**
 * Ghi SystemLog kiểm toán nội bộ cho thao tác tạo đơn đổi sản phẩm mới.
 */
const recordSystemLog = async ({ actor, majorFeature, subFeature, action, targetCollection, targetId, targetCode, beforeSnapshot, afterSnapshot, req }) => {
  try {
    await SystemLog.create({
      actorId: actor?._id,
      actorRole: actor?.roleCode || 'SELLER',
      majorFeature: majorFeature || 'Reverse Logistics',
      subFeature: subFeature || 'Customer Exchange Processing',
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
    console.error('❌ Lỗi ghi SystemLog Customer Exchange:', err.message);
  }
};

/**
 * ====================================================================================================================================
 * [BẢNG TRA CỨU NGUỒN GỐC SỐ LIỆU & CÔNG THỨC - BE: TẠO ĐƠN ĐỔI HÀNG MỚI (UC-83)]
 * ====================================================================================================================================
 * | STT | Trường tính toán             | Màn hình FE hiển thị                     | Nguồn DB (Collection.field)                       | Nghiệp vụ / Công thức / BR                        |
 * |-----|------------------------------|------------------------------------------|---------------------------------------------------|---------------------------------------------------|
 * | 1   | available (kiểm tồn đổi mới) | CreateRmaModal.jsx                       | skus.{onHandQty, reservedQty}                     | [BR: GBR-10] onHandQty - reservedQty >= orderedQty|
 * | 2   | itemsSubtotal, totalAmount   | CreateRmaModal.jsx & SellerOrdersPage    | sales_orders.financialSummary                     | sub=Σ(qty*price); total=sub+shippingFee           |
 * | 3   | varianceAmount & expectedCod | Chênh lệch bù / hoàn (CreateRmaModal)    | return_requests.financialAccounting.returnedValue | variance=total-returnedVal; COD=max(0, variance)  |
 * | 4   | Giữ chỗ & Vận đơn GHN mới    | Đơn đổi CONFIRMED_RESERVED               | skus.reservedQty (+=qty), warehouseFulfillment    | [BR: GBR-10] giữ kho; [BR: GBR-13] mã GHN riêng   |
 * ====================================================================================================================================
 *
 * @businessRule GBR-10 Giữ chỗ tồn kho ngay cho đơn đổi mới (CONFIRMED_RESERVED)
 * @businessRule GBR-13 Tạo mã vận đơn GHN mới độc lập cho kiện hàng đổi
 */
export const createExchangeOrder = async (rmaId, exchangeData, user, req) => {
  await assertWarehouseUnlockedForStocktake('FINISHED_GOODS', 'tạo đơn đổi hàng');
  const { newItems, shippingRecipient } = exchangeData;

  const rma = await ReturnRequest.findById(rmaId);
  if (!rma) {
    throw new Error('Phiếu RMA không tồn tại');
  }

  if (['REJECTED', 'COMPLETED', 'CANCELLED'].includes(rma.status)) {
    throw new Error(`Không thể tạo đơn đổi hàng cho phiếu RMA đang ở trạng thái "${rma.status}".`);
  }

  if (rma.returnType !== 'EXCHANGE_PRODUCT') {
    throw new Error('Không thể tạo đơn hàng đổi mới vì phiếu yêu cầu này được đăng ký là Trả hàng hoàn tiền. Chức năng tạo đơn đổi mới chỉ có thể thực hiện khi khách hàng có nhu cầu đổi sản phẩm khác.');
  }

  if (rma.financialAccounting?.exchangeOrderId) {
    throw new Error('Phiếu RMA này đã được tạo đơn hàng đổi mới trước đó');
  }

  if (!Array.isArray(newItems) || newItems.length === 0) {
    throw new Error('Đơn hàng đổi mới phải có ít nhất một sản phẩm thay thế');
  }

  const originalOrder = await SalesOrder.findById(rma.originalOrderId);
  if (!originalOrder) {
    throw new Error('Không tìm thấy đơn hàng gốc liên kết với phiếu đổi hàng');
  }

  // Mở rộng danh sách đơn giá từng sản phẩm hoàn trả (từ đơn gốc) để đối chiếu 1-1
  const originalPriceBySku = new Map(
    (originalOrder.items || []).map((it) => [String(it.skuId), Number(it.unitSalePrice) || 0])
  );
  const returnedUnitPrices = [];
  for (const retItem of rma.warehouseInspection?.items || []) {
    const qty = Math.max(0, Number(retItem.returnedQty) || 0);
    const unitPrice = originalPriceBySku.get(String(retItem.skuId)) ?? 0;
    for (let i = 0; i < qty; i++) returnedUnitPrices.push(unitPrice);
  }
  returnedUnitPrices.sort((a, b) => a - b);

  let itemsSubtotal = 0;
  const processedItems = [];
  const newUnitPrices = [];

  for (const item of newItems) {
    const sku = await Sku.findOne({ _id: item.skuId, isDeleted: { $ne: true } })
      .populate('productId', 'isActive productCode productName');
    if (!sku || !sku.isActive || (sku.productId && sku.productId.isActive === false)) {
      throw new Error(`Sản phẩm SKU ${sku?.skuCode || item.skuId} không tồn tại hoặc đã ngừng kinh doanh`);
    }

    const available = (sku.onHandQty || 0) - (sku.reservedQty || 0);
    const qty = Number(item.orderedQty);
    if (!Number.isInteger(qty) || qty < 1) {
      throw new Error(`Số lượng sản phẩm đổi ${sku.skuCode} phải là số nguyên lớn hơn 0`);
    }

    if (available < qty) {
      throw new Error(`Sản phẩm ${sku.skuCode} không đủ tồn khả dụng (Còn ${available}, yêu cầu ${qty})`);
    }

    // Luôn dùng giá niêm yết thực tế từ DB để kiểm tra quy tắc đổi hàng (không tin giá client gửi lên)
    const liveRetailPrice = Number(sku.retailPrice) || 0;
    const salePrice = liveRetailPrice;
    itemsSubtotal += qty * salePrice;
    for (let i = 0; i < qty; i++) newUnitPrices.push(liveRetailPrice);

    processedItems.push({
      skuId: sku._id,
      skuCode: sku.skuCode,
      skuBarcode: sku.skuBarcode,
      orderedQty: qty,
      unitSalePrice: salePrice,
      unitCogsSnapshot: sku.unitCogs || 0,
      fifoPickList: [],
      packedScannedQty: 0,
    });
  }

  // Ràng buộc nghiệp vụ đổi hàng: đổi từng sản phẩm 1-1, mỗi sản phẩm mới phải có đơn giá >= sản phẩm trả tương ứng
  newUnitPrices.sort((a, b) => a - b);
  if (returnedUnitPrices.length > 0) {
    if (newUnitPrices.length !== returnedUnitPrices.length) {
      throw new Error(
        `Số lượng sản phẩm đổi mới (${newUnitPrices.length} chiếc) phải bằng đúng số lượng sản phẩm hoàn trả (${returnedUnitPrices.length} chiếc).`
      );
    }
    for (let i = 0; i < returnedUnitPrices.length; i++) {
      if (newUnitPrices[i] < returnedUnitPrices[i]) {
        throw new Error(
          `Không thể đổi sang sản phẩm giá thấp hơn: sản phẩm đổi mới (${newUnitPrices[i].toLocaleString('vi-VN')} ₫) nhỏ hơn sản phẩm trả lại (${returnedUnitPrices[i].toLocaleString('vi-VN')} ₫). Chỉ được đổi từng sản phẩm sang sản phẩm có giá trị lớn hơn hoặc bằng.`
        );
      }
    }
  }

  const DEFAULT_EXCHANGE_SHIPPING_FEE = 30000;
  const parsedShippingFee = Number(exchangeData.shippingFee);
  const shippingFee =
    Number.isFinite(parsedShippingFee) && parsedShippingFee > 0
      ? Math.round(parsedShippingFee)
      : DEFAULT_EXCHANGE_SHIPPING_FEE;
  const surchargeAmount = Math.max(
    0,
    Math.round(
      Number(
        exchangeData.surchargeAmount !== undefined
          ? exchangeData.surchargeAmount
          : rma.financialAccounting?.surcharge10PercentAmount || 0
      ) || 0
    )
  );

  const returnedValue = rma.financialAccounting?.returnedMerchandiseValue || 0;
  if (itemsSubtotal < returnedValue) {
    throw new Error(
      `Tổng giá trị sản phẩm đổi mới (${itemsSubtotal.toLocaleString('vi-VN')} ₫) phải lớn hơn hoặc bằng giá trị sản phẩm hoàn trả (${returnedValue.toLocaleString('vi-VN')} ₫).`
    );
  }
  // Tiền thu COD đơn đổi hàng = Tiền chênh lệch hàng (mới - cũ) + Phụ phí đổi (nếu có) + 30.000đ ship
  const varianceAmount = itemsSubtotal - returnedValue + surchargeAmount + shippingFee;
  const expectedCodAmount = Math.max(0, varianceAmount);
  const totalOrderAmount = expectedCodAmount;

  const originalWaybill = originalOrder?.warehouseFulfillment?.waybillCode || 'Không có';
  const originalOrderSnapshot = originalOrder
    ? {
        orderCode: originalOrder.orderCode,
        waybillCode: originalWaybill,
        status: originalOrder.status,
        deliveredAt: originalOrder.warehouseFulfillment?.deliveredAt || originalOrder.updatedAt,
        items: (originalOrder.items || []).map((it) => ({
          skuId: it.skuId,
          skuCode: it.skuCode,
          productName: it.productName,
          orderedQty: it.orderedQty,
          unitSalePrice: it.unitSalePrice,
        })),
        totalOrderAmount: originalOrder.financialSummary?.totalOrderAmount || 0,
      }
    : null;

  const orderCode = await CounterSequence.getNextSequence('ORDER_CODE', 'ORD', 5);

  const exchangeOrder = await SalesOrder.create({
    orderCode,
    customerId: rma.customerId,
    sellerId: user._id,
    orderType: 'EXCHANGE_ORDER',
    linkedReturnRequestId: rma._id,
    originalOrderId: rma.originalOrderId,
    originalOrderSnapshot,
    status: 'CONFIRMED_RESERVED',
    confirmedAt: new Date(),
    notes: `Đơn đổi hàng từ đơn gốc #${originalOrder?.orderCode || ''} - Mã vận đơn trước: ${originalWaybill}. Lý do: ${rma.reasonDescription || 'Đổi sản phẩm'}`,
    statusHistory: [
      {
        from: 'ORIGINAL_ORDER',
        to: 'CONFIRMED_RESERVED',
        by: user._id,
        at: new Date(),
        note: `Khởi tạo đơn đổi mới từ đơn gốc #${originalOrder?.orderCode || ''}`,
      },
    ],
    shippingRecipient: {
      name: (shippingRecipient?.name || originalOrder?.shippingRecipient?.name || '').toUpperCase().trim(),
      phone: shippingRecipient?.phone || originalOrder?.shippingRecipient?.phone || '',
      address: shippingRecipient?.address || originalOrder?.shippingRecipient?.address || '',
    },
    items: processedItems,
    financialSummary: {
      itemsSubtotal,
      shippingFee,
      discountAmount: returnedValue,
      totalOrderAmount,
      expectedCodAmount,
    },
    warehouseFulfillment: {
      carrierName: 'GHN',
      stockReservedAt: new Date(),
    },
    codReconciliationStatus: 'UNRECONCILED',
  });

  // [BR: GBR-10] Tự động giữ chỗ tồn kho cho sản phẩm trong đơn đổi mới
  for (const it of processedItems) {
    await Sku.findByIdAndUpdate(it.skuId, { $inc: { reservedQty: it.orderedQty } });
  }

  // [BR: GBR-13] Tự động tạo mã vận đơn GHN mới độc lập cho đơn đổi mới
  try {
    const ghnRes = await ghnService.createShippingOrderFromSalesOrder(exchangeOrder);
    if (ghnRes?.waybillCode) {
      exchangeOrder.warehouseFulfillment = {
        carrierName: 'GHN',
        waybillCode: ghnRes.waybillCode,
        ghnStatus: ghnRes.ghnStatus || 'ready_to_pick',
        ghnStatusName: ghnRes.ghnStatusName || 'Chờ lấy hàng',
        ghnUpdatedAt: new Date(),
        stockReservedAt: new Date(),
      };
      await exchangeOrder.save();
    }
  } catch (ghnErr) {
    console.warn('⚠️ [GHN Exchange Waybill]:', ghnErr.message);
  }

  // Cập nhật liên kết 2 chiều trong đơn gốc
  if (originalOrder) {
    originalOrder.exchangeOrderIds = [...(originalOrder.exchangeOrderIds || []), exchangeOrder._id];
    originalOrder.status = 'EXCHANGE_REQUESTED';
    originalOrder.statusHistory = [
      ...(originalOrder.statusHistory || []),
      {
        from: originalOrder.status,
        to: 'EXCHANGE_REQUESTED',
        by: user._id,
        at: new Date(),
        note: `Đã sinh đơn đổi mới #${exchangeOrder.orderCode} - Vận đơn mới: ${exchangeOrder.warehouseFulfillment?.waybillCode || 'Đang tạo'}`,
      },
    ];
    await originalOrder.save();
  }

  rma.financialAccounting = {
    ...rma.financialAccounting,
    exchangeOrderId: exchangeOrder._id,
    exchangePriceVarianceAmount: varianceAmount,
  };
  await rma.save();

  await recordSystemLog({
    actor: user,
    majorFeature: 'Reverse Logistics',
    subFeature: 'Customer Exchange Processing',
    action: 'CREATE_EXCHANGE_ORDER',
    targetCollection: 'SalesOrder',
    targetId: exchangeOrder._id,
    targetCode: exchangeOrder.orderCode,
    afterSnapshot: { exchangeOrder: exchangeOrder.toObject(), linkedRmaCode: rma.rmaCode },
    req,
  });

  return {
    exchangeOrder,
    rma,
    varianceAmount,
  };
};

export default {
  createExchangeOrder,
};
