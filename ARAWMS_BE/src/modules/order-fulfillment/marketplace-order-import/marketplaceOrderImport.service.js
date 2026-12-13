/**
 * ============================================================================
 * @title        : Marketplace Order Import Service (Mentor Feedback 4.3.3)
 * @author       : AraStore Backend Team
 * @createdDate  : 2026-11-02
 * @description  : Xử lý quy trình:
 *                 1. Quản lý cấu hình Đa Kênh (Nhiều Facebook Page, Nhiều TikTok Shop, Shopee Store).
 *                 2. Đọc và phân tích cú pháp File Excel từ Shopee, TikTok Shop hoặc File mẫu ARA.
 *                 3. Khái niệm "Xử lý đơn" (Marketplace Order Processing): Xác thực SKU, tồn kho,
 *                    tạo đơn hàng với nguồn gốc rõ ràng (sourceDetails).
 *                 4. Quy trình duyệt kho (Warehouse Approval): Kho kiểm tra và duyệt lại trước khi xuất kho.
 * ============================================================================
 */

import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { toColorCode } from '../../../common/utils/productCode.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import Sku from '../../../models/Sku.model.js';
import Product from '../../../models/Product.model.js';
import Customer from '../../../models/Customer.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import SystemLog from '../../../models/SystemLog.model.js';
import { emitMarketplaceOrdersImported } from '../../../config/socket.js';
import { evaluateStockForItems } from '../order-management/orderManagement.service.js';

/**
 * Hàm chuẩn hoá chuỗi tiêu đề cột (bỏ dấu tiếng Việt, ký tự đặc biệt, đưa về chữ thường)
 */
const normalizeHeader = (str) => {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // bỏ dấu
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
};


const matchesAny = (normalizedText, keywords) => {
  return keywords.some((kw) => normalizedText === kw || normalizedText.includes(kw));
};

/**
 * Phân tách các sản phẩm trong trường hợp ô "Tên sản phẩm" chứa nhiều món
 * Ví dụ: "SET AL186+AK001 HỒNG S HỒNG S x 1, AL182 ÁO LEN VÂN MÂY VIỀN ĐEN - KEM SIZE: S x 1"
 */
export const splitOrderItemsFromCell = (rawCellText, defaultQty = 1, defaultPrice = 0) => {
  if (!rawCellText || typeof rawCellText !== 'string') return [];
  const text = rawCellText.trim();
  if (!text) return [];

  let itemStrings = [];
  if (text.includes('\n')) {
    itemStrings = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } else {
    // Tách theo dấu phẩy sau cụm "x <số lượng>" bằng duyệt tuyến tính O(n) (tránh backtracking S8786)
    const parts = text.split(',');
    const merged = [];
    for (const part of parts) {
      if (merged.length > 0 && /x\s*\d+$/i.test(merged[merged.length - 1])) {
        merged.push(part.trim());
      } else if (merged.length > 0) {
        merged[merged.length - 1] = `${merged[merged.length - 1]},${part}`;
      } else {
        merged.push(part.trim());
      }
    }
    itemStrings = merged.map((s) => s.trim()).filter(Boolean);
  }

  return itemStrings.map((subStr) => {
    const qtyMatch = subStr.match(/x\s*(\d+)\s*$/i);
    const itemQty = qtyMatch ? Number.parseInt(qtyMatch[1], 10) : (itemStrings.length === 1 ? defaultQty : 1);
    return {
      rawSkuOrName: subStr,
      quantity: Math.max(1, itemQty || 1),
      unitPrice: defaultPrice > 0 && itemStrings.length === 1 ? defaultPrice : 0,
    };
  });
};

/** Chỉ ghép với SKU đang bán: màu đã ngừng bán không được nhận đơn mới. */
const SELLABLE_SKU = { isActive: true, isDeleted: { $ne: true } };

/**
 * Tìm SKU kho cho một dòng hàng sàn. Chỉ khớp CHÍNH XÁC, không đoán:
 *   1. Cả chuỗi là mã SKU hoặc mã vạch (ví dụ "AL186-KEM-M").
 *   2. Một cụm trong tên là mã SKU (ví dụ "AL186-KEM-M Áo len x 1").
 *   3. Một cụm trong tên là mã sản phẩm (ví dụ "AL186"), rồi chọn SKU theo mã màu + size
 *      bóc từ tên, chỉ nhận khi ra đúng MỘT SKU.
 * Không chắc chắn thì trả về null để seller ghép tay, thay vì gán nhầm màu/size (trừ sai tồn).
 * Hỗ trợ các chuỗi tên từ Shopee/TikTok như:
 * "CV68 CHÂN VÁY XẾP LY BÊN ĐÍNH PHA LÊ CAO CẤP - KEM size: M x 1"
 * "V178 VÁY XÒE 2 DÂY VIỀN REN XẾP LY CHÂN (KÈM ĐAI) - HỒNG SIZE: S x 1"
 */
export const findMatchingSku = async (rawInput) => {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const cleaned = rawInput.trim();
  if (!cleaned) return null;

  // 1. Khớp chính xác skuCode (không phân biệt hoa thường) hoặc skuBarcode
  let sku = await Sku.findOne({
    ...SELLABLE_SKU,
    $or: [
      { skuCode: cleaned.toUpperCase() },
      { skuBarcode: cleaned },
    ],
  }).populate('productId').lean();
  if (sku) return sku;

  // 2. Bóc tách các thuộc tính nhận diện từ tên sản phẩm
  // Size: size: M, size M, Size: L, hoặc các size chuẩn
  const sizeMatch = cleaned.match(/size\s*[:=\-\s]\s*([A-Za-z0-9]+)/i)
    || cleaned.match(/\b(XS|S|M|L|XL|XXL|FREESIZE)\b/i);
  const extractedSize = sizeMatch ? sizeMatch[1].toUpperCase() : null;

  // Màu sắc (ví dụ: "- KEM", "- ĐEN", "- TRẮNG", hoặc từ khóa màu)
  const colorMatch = cleaned.match(/-\s*([^:;\-\n]+?)(?:\s+size|\s+x\d+|$)/i)
    || cleaned.match(/màu\s*[:=\-\s]\s*([^\s:;,]+)/i)
    || cleaned.match(/\b(KEM|HỒNG|TRẮNG|TRANG|ĐEN|DEN|BE|NÂU|NAU|ĐỎ|DO|XANH|GHI)\b/i);
  const extractedColor = colorMatch ? colorMatch[1].trim() : null;

  // Tìm tất cả ứng viên mã sản phẩm trong chuỗi (chữ kèm số như AL186, AK001, V178, CV68, Q22...)
  const codeTokens = cleaned.match(/\b[A-Za-z]+[0-9]+[A-Za-z0-9_-]*\b/g) || [];
  if (codeTokens.length === 0) {
    const firstWord = cleaned.match(/^([A-Za-z0-9_-]{2,30})/);
    if (firstWord && !['SET', 'BO', 'COMBO', 'AO', 'VAY', 'QUAN', 'DAM'].includes(normalizeHeader(firstWord[1]))) {
      codeTokens.push(firstWord[1]);
    }
  }

  const colorCode = extractedColor ? toColorCode(extractedColor) : '';

  for (const token of codeTokens) {
    const upper = token.toUpperCase();

    // 2. Cụm này chính là mã SKU nằm trong tên dài
    sku = await Sku.findOne({ ...SELLABLE_SKU, skuCode: upper }).populate('productId').lean();
    if (sku) return sku;

    // 3. Cụm này là mã sản phẩm: khớp CHÍNH XÁC (không so tiền tố, để "AL18" không ăn nhầm "AL186").
    // Thử nguyên cụm trước (mã cũ có dấu gạch), sau đó phần trước dấu gạch đầu tiên ("AL186-KEM" -> "AL186").
    let product = null;
    for (const code of [...new Set([upper, upper.split('-')[0]])]) {
      // sampleCode only finds legacy products before the migration. TODO(xóa sampleCode): productCode only.
      product = await Product.findOne({ isDeleted: { $ne: true }, $or: [{ productCode: code }, { sampleCode: code }] }).lean();
      if (product) break;
    }
    if (!product) continue;
    const candidates = (await Sku.find({ productId: product._id, ...SELLABLE_SKU }).populate('productId').lean())
      .filter((item) => (!extractedSize || item.size === extractedSize)
        && (!colorCode || toColorCode(item.color) === colorCode));
    // Chỉ nhận khi xác định được đúng một biến thể; còn lại để seller ghép tay.
    if (candidates.length === 1) return candidates[0];
  }

  return null;
};

/**
 * Danh sách cấu hình các kênh / gian hàng bán hàng
 */
export const CONFIGURED_SALES_CHANNELS = [
  {
    channel: 'FACEBOOK',
    sourceType: 'FANPAGE',
    sourceId: '1450121658175891',
    sourceName: 'Fanpage - AraStore (Chính)',
    isActive: true,
  },
  {
    channel: 'FACEBOOK',
    sourceType: 'FANPAGE',
    sourceId: '1162149123628872',
    sourceName: 'Fanpage - Learnmate (Đầm Thiết Kế)',
    isActive: true,
  },
  {
    channel: 'TIKTOK',
    sourceType: 'TIKTOK_SHOP',
    sourceId: 'tiktok_shop_01',
    sourceName: 'TikTok Shop - ARA Official Store',
    isActive: true,
  },
  {
    channel: 'TIKTOK',
    sourceType: 'TIKTOK_SHOP',
    sourceId: 'tiktok_shop_02',
    sourceName: 'TikTok Shop - ARA Studio Outlet',
    isActive: true,
  },
  {
    channel: 'SHOPEE',
    sourceType: 'SHOPEE_STORE',
    sourceId: 'shopee_mall_01',
    sourceName: 'Shopee Mall - ARA Flagship Store',
    isActive: true,
  },
  {
    channel: 'EXCEL_IMPORT',
    sourceType: 'EXCEL_CUSTOM',
    sourceId: 'excel_general',
    sourceName: 'File Excel Tổng Hợp Nội Bộ',
    isActive: true,
  },
];

/**
 * Lấy danh sách các kênh / nguồn bán hàng có sẵn
 */
export const getSalesChannels = () => {
  return CONFIGURED_SALES_CHANNELS;
};

/**
 * Phân tích file Excel tải lên từ Seller (Shopee / TikTok / ARA Template / Vận chuyển)
 * Hỗ trợ nhận diện cột tự động linh hoạt (Header Auto-Detection)
 */
export const parseExcelFile = async (fileBuffer, channel, sourceId) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(fileBuffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('File Excel rỗng hoặc không có bảng tính hợp lệ');
  }

  // 1. Quét tìm dòng tiêu đề trong 5 dòng đầu tiên
  let headerRowNumber = -1;
  const colMapping = {};

  for (let r = 1; r <= Math.min(5, worksheet.rowCount); r++) {
    const row = worksheet.getRow(r);
    let matchedKeywordsCount = 0;

    row.eachCell({ includeEmpty: false }, (cell) => {
      const textNorm = normalizeHeader(cell.text || cell.value);
      if (matchesAny(textNorm, [
        'ma don hang rieng', 'ma don hang', 'ma don san', 'ma don', 'external order code', 'order id',
        'ten san pham', 'ten hang hoa', 'ten hang', 'san pham',
        'ma sku', 'sku', 'so luong', 'sl', 'tien thu ho', 'don gia',
        'ten khach hang', 'khach hang', 'so dien thoai', 'sdt', 'dia chi', 'stt'
      ])) {
        matchedKeywordsCount++;
      }
    });

    if (matchedKeywordsCount >= 2) {
      headerRowNumber = r;
      break;
    }
  }

  // Nếu tìm thấy dòng tiêu đề, tiến hành ánh xạ cột
  if (headerRowNumber !== -1) {
    const headerRow = worksheet.getRow(headerRowNumber);
    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const textNorm = normalizeHeader(cell.text || cell.value);
      if (!textNorm) return;

      if (matchesAny(textNorm, ['ma don hang rieng', 'ma don hang', 'ma don san', 'ma don', 'external order code', 'order id', 'order code'])) {
        if (!colMapping.externalOrderCode) colMapping.externalOrderCode = colNumber;
      } else if (matchesAny(textNorm, ['ma sku barcode', 'ma sku', 'sku code', 'sku', 'ma barcode', 'barcode', 'ma vach', 'ma sku nguoi ban', 'seller sku'])) {
        if (!colMapping.skuCode) colMapping.skuCode = colNumber;
      } else if (matchesAny(textNorm, ['ten san pham', 'ten hang hoa', 'ten hang', 'san pham', 'product name', 'ten mat hang'])) {
        if (!colMapping.productName) colMapping.productName = colNumber;
      } else if (matchesAny(textNorm, ['ten bien the', 'bien the', 'variation', 'phan loai hang', 'thuoc tinh', 'phan loai'])) {
        if (!colMapping.variation) colMapping.variation = colNumber;
      } else if (textNorm === 'sl' || textNorm.split(' ').includes('sl') || textNorm.includes('so luong') || textNorm.includes('quantity') || textNorm.includes('qty')) {
        if (!colMapping.quantity) colMapping.quantity = colNumber;
      } else if (matchesAny(textNorm, ['tien thu ho', 'tien cod', 'cod', 'don gia vnd', 'don gia', 'gia ban', 'thanh tien', 'tong tien', 'price', 'amount', 'gia', 'tong so tien thanh toan', 'gia goc'])) {
        if (!colMapping.unitPrice) colMapping.unitPrice = colNumber;
      } else if (matchesAny(textNorm, ['ten khach hang', 'ten nguoi nhan', 'nguoi nhan', 'khach hang', 'customer name', 'ho va ten', 'ho ten', 'buyer', 'recipient name'])) {
        if (!colMapping.customerName) colMapping.customerName = colNumber;
      } else if (matchesAny(textNorm, ['so dien thoai', 'so dt', 'sdt', 'dien thoai', 'phone', 'tel', 'mobile', 'so dien thoai nguoi nhan'])) {
        if (!colMapping.phone) colMapping.phone = colNumber;
      } else if (matchesAny(textNorm, ['so nha ngo ngach hem', 'so nha', 'dia chi chi tiet', 'dia chi 1', 'detailed address'])) {
        if (!colMapping.addressDetail) colMapping.addressDetail = colNumber;
      } else if (matchesAny(textNorm, ['duong pho phuong xa quan huyen tinh thanh pho', 'duong pho', 'phuong xa', 'quan huyen', 'tinh thanh', 'tinh thanh pho', 'dia chi 2'])) {
        if (!colMapping.addressArea) colMapping.addressArea = colNumber;
      } else if (matchesAny(textNorm, ['dia chi giao hang', 'dia chi nhan hang', 'dia chi', 'address', 'full address'])) {
        if (!colMapping.fullAddress) colMapping.fullAddress = colNumber;
      } else if (matchesAny(textNorm, ['ma van don san tracking', 'ma van don san', 'ma van don', 'ma tracking', 'tracking code', 'tracking', 'waybill', 'tracking id', 'tracking number'])) {
        if (!colMapping.trackingCode) colMapping.trackingCode = colNumber;
      } else if (matchesAny(textNorm, ['ghi chu them', 'ghi chu don', 'ghi chu', 'note', 'notes', 'ghi chu cua nguoi mua', 'buyer message'])) {
        if (!colMapping.notes) colMapping.notes = colNumber;
      } else if (matchesAny(textNorm, ['kl kg', 'khoi luong', 'trong luong', 'weight'])) {
        if (!colMapping.weight) colMapping.weight = colNumber;
      } else if (matchesAny(textNorm, ['hoa toc 0 1', 'hoa toc', 'giao hoa toc', 'express'])) {
        if (!colMapping.isExpress) colMapping.isExpress = colNumber;
      } else if (matchesAny(textNorm, ['giao toi'])) {
        if (!colMapping.eveningDelivery) colMapping.eveningDelivery = colNumber;
      } else if (matchesAny(textNorm, ['shop tra ship', 'shop tra cuoc', 'shop tra phi'])) {
        if (!colMapping.shopPaysShip) colMapping.shopPaysShip = colNumber;
      }
    });
  } else {
    // Fallback nếu không xác định được dòng tiêu đề: Giả định layout mặc định 9 cột cũ
    headerRowNumber = 1;
    colMapping.externalOrderCode = 1;
    colMapping.customerName = 2;
    colMapping.phone = 3;
    colMapping.fullAddress = 4;
    colMapping.skuCode = 5;
    colMapping.quantity = 6;
    colMapping.unitPrice = 7;
    colMapping.trackingCode = 8;
    colMapping.notes = 9;
  }

  const rows = [];
  const startRow = headerRowNumber + 1;

  for (let r = startRow; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    if (!row.hasValues) continue;

    const getVal = (col) => {
      if (!col) return '';
      const cell = row.getCell(col);
      return String(cell.text || cell.value || '').trim();
    };

    const externalOrderCode = getVal(colMapping.externalOrderCode);
    if (!externalOrderCode) continue;

    const rawSku = getVal(colMapping.skuCode);
    const rawProd = getVal(colMapping.productName);
    const rawVariation = getVal(colMapping.variation);
    const combinedProd = rawVariation ? `${rawProd} - ${rawVariation}` : rawProd;
    const rawSkuOrName = rawSku || combinedProd;

    const rawQty = getVal(colMapping.quantity);
    const quantity = Math.max(1, Number.parseInt(rawQty, 10) || 1);

    const rawPrice = getVal(colMapping.unitPrice);
    const unitPrice = Number(String(rawPrice || 0).replace(/[^0-9]/g, '')) || 0;

    const customerName = getVal(colMapping.customerName) || 'Khách Sàn TMĐT';
    const rawPhone = getVal(colMapping.phone);
    const phone = rawPhone || '0900000000';

    const fullAddr = getVal(colMapping.fullAddress);
    const addrDetail = getVal(colMapping.addressDetail);
    const addrArea = getVal(colMapping.addressArea);
    const address = fullAddr || [addrDetail, addrArea].filter(Boolean).join(', ') || 'Địa chỉ sàn TMĐT';

    const trackingCode = getVal(colMapping.trackingCode);
    const rawNotes = getVal(colMapping.notes);
    const weight = getVal(colMapping.weight);
    const isExpress = getVal(colMapping.isExpress);
    const eveningDelivery = getVal(colMapping.eveningDelivery);
    const shopPaysShip = getVal(colMapping.shopPaysShip);

    const noteParts = [];
    if (rawNotes) noteParts.push(rawNotes);
    if (isExpress === '1' || String(isExpress).toLowerCase().includes('hỏa tốc')) {
      noteParts.push('Giao hỏa tốc');
    }
    if (eveningDelivery === '1' || String(eveningDelivery).toLowerCase().includes('tối')) {
      noteParts.push('Giao tối');
    }
    if (shopPaysShip === '1') {
      noteParts.push('Shop trả ship');
    }
    if (weight) {
      noteParts.push(`KL: ${weight}kg`);
    }

    const parsedItems = splitOrderItemsFromCell(rawSkuOrName, quantity, unitPrice);

    rows.push({
      rowNumber: r,
      externalOrderCode,
      customerName,
      phone,
      address,
      items: parsedItems,
      totalCodAmount: unitPrice,
      trackingCode,
      notes: noteParts.join(' | '),
    });
  }

  if (rows.length === 0) {
    throw new Error('Không tìm thấy dữ liệu đơn hàng trong file Excel. Vui lòng kiểm tra lại cấu trúc file.');
  }

  // Nhóm theo mã đơn hàng ngoài sàn (externalOrderCode)
  const groupedOrdersMap = new Map();
  for (const r of rows) {
    if (!r.externalOrderCode) continue;

    if (!groupedOrdersMap.has(r.externalOrderCode)) {
      groupedOrdersMap.set(r.externalOrderCode, {
        externalOrderCode: r.externalOrderCode,
        customerName: r.customerName,
        phone: r.phone,
        address: r.address,
        trackingCode: r.trackingCode || '',
        notes: r.notes || '',
        totalCodAmount: r.totalCodAmount || 0,
        items: [],
      });
    }

    groupedOrdersMap.get(r.externalOrderCode).items.push(...r.items);
  }

  const parsedOrders = Array.from(groupedOrdersMap.values());
  const validatedOrders = [];

  // Xác thực từng đơn hàng và tìm kiếm SKU tương ứng trong kho
  for (const ord of parsedOrders) {
    let warningMessage = '';
    const validatedItems = [];
    let itemsTotal = 0;

    // Kiểm tra đơn trùng lặp trong hệ thống
    const existingOrder = await SalesOrder.findOne({
      'sourceDetails.externalOrderCode': ord.externalOrderCode,
    }).lean();

    if (existingOrder) {
      warningMessage = `Mã đơn sàn ${ord.externalOrderCode} đã được import trước đó (${existingOrder.orderCode})`;
    }

    for (const item of ord.items) {
      const skuDoc = await findMatchingSku(item.rawSkuOrName);

      if (!skuDoc) {
        const missingWarn = `Chưa khớp được SKU kho cho sản phẩm: "${item.rawSkuOrName}"`;
        warningMessage = warningMessage ? `${warningMessage}; ${missingWarn}` : missingWarn;

        validatedItems.push({
          skuCode: item.rawSkuOrName || 'CHƯA_GÁN_SKU',
          rawProductName: item.rawSkuOrName,
          skuId: null,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          availableQty: 0,
          isValidSku: false,
          isStockSufficient: false,
        });
      } else {
        const available = Math.max(0, (skuDoc.onHandQty || 0) - (skuDoc.reservedQty || 0));
        const finalPrice = item.unitPrice > 0 ? item.unitPrice : (skuDoc.retailPrice || 0);
        itemsTotal += item.quantity * finalPrice;
        const sufficient = available >= item.quantity;

        validatedItems.push({
          skuCode: skuDoc.skuCode,
          skuId: skuDoc._id,
          skuBarcode: skuDoc.skuBarcode,
          productName: skuDoc.styleName || skuDoc.skuCode,
          color: skuDoc.color,
          size: skuDoc.size,
          rawProductName: item.rawSkuOrName,
          quantity: item.quantity,
          unitPrice: finalPrice,
          availableQty: available,
          isValidSku: true,
          isStockSufficient: sufficient,
        });

        if (!sufficient) {
          const stockWarn = `SKU [${skuDoc.skuCode}] tồn khả dụng thấp (còn ${available}, cần ${item.quantity})`;
          warningMessage = warningMessage ? `${warningMessage}; ${stockWarn}` : stockWarn;
        }
      }
    }

    // Đơn hợp lệ để import khi không bị trùng và tất cả sản phẩm đều đã được xác định SKU trong hệ thống
    const allItemsHaveValidSku = validatedItems.length > 0 && validatedItems.every((it) => it.isValidSku);
    const isOrderImportable = !existingOrder && allItemsHaveValidSku;

    validatedOrders.push({
      ...ord,
      items: validatedItems,
      totalAmount: itemsTotal > 0 ? itemsTotal : (ord.totalCodAmount || 0),
      isValid: isOrderImportable,
      warningMessage,
    });
  }

  return {
    channel,
    sourceId,
    totalParsedOrders: validatedOrders.length,
    validOrdersCount: validatedOrders.filter((o) => o.isValid).length,
    invalidOrdersCount: validatedOrders.filter((o) => !o.isValid).length,
    orders: validatedOrders,
  };
};

/**
 * ====================================================================================================================================
 * [BẢNG TRA CỨU NGUỒN GỐC SỐ LIỆU & CÔNG THỨC - BE: IMPORT ĐƠN SÀN TMĐT (processImportOrders)]
 * ====================================================================================================================================
 * | STT | Trường trả về / Nghiệp vụ    | Màn hình FE hiển thị                     | Nguồn DB (Collection.field)                       | Nghiệp vụ / Công thức / BR                        |
 * |-----|------------------------------|------------------------------------------|---------------------------------------------------|---------------------------------------------------|
 * | 1   | validOrders / invalidOrders  | MarketplaceOrderImportModal.jsx          | skus.{skuCode,isActive,onHandQty,reservedQty}     | [BR: GBR-06] Khớp duy nhất SKU đang hoạt động     |
 * | 2   | itemsSubtotal, totalAmount   | Bảng xem trước & đơn lưu vào SellerOrders| sales_orders.financialSummary                     | sub=Σ(unitPrice*qty); total=ord.total hoặc sub    |
 * | 3   | status = CONFIRMED_RESERVED  | SellerOrdersPage.jsx                     | sales_orders.status & skus.reservedQty            | [BR: GBR-10] Tự giữ chỗ (+reservedQty) khi import |
 * ====================================================================================================================================
 *
 * @businessRule GBR-06 Khớp duy nhất mã SKU đang hoạt động trong hệ thống
 * @businessRule GBR-10 Tự động giữ chỗ tồn kho (+reservedQty) khi đơn import được chốt (CONFIRMED_RESERVED)
 */
export const processImportOrders = async (ordersData, sourceInfo, user, req) => {
  const { channel, sourceId, sourceName, orders } = ordersData;

  if (!Array.isArray(orders) || orders.length === 0) {
    throw new Error('Không có đơn hàng hợp lệ nào được chọn để xử lý');
  }

  const batchCode = await CounterSequence.getNextSequence('IMPORT_BATCH', 'BATCH', 4);
  const createdOrders = [];
  const rejectedOrders = [];
  let autoApprovedCount = 0;
  let pendingApprovalCount = 0;

  for (const ord of orders) {
    // 0. Mọi dòng hàng phải khớp một SKU đang bán. Không tạo đơn thiếu dòng: có dòng chưa khớp
    // (hoặc SKU đã ngừng bán) thì bỏ qua cả đơn và báo lại lý do cho seller.
    const items = Array.isArray(ord.items) ? ord.items : [];
    const skuDocs = [];
    let rejectReason = items.length ? '' : 'Đơn không có sản phẩm';
    for (const item of items) {
      const skuDoc = item?.skuId && mongoose.isValidObjectId(item.skuId)
        ? await Sku.findOne({ _id: item.skuId, isDeleted: { $ne: true } })
            .populate('productId', 'isActive productCode productName')
        : null;
      const label = item?.rawProductName || item?.skuCode || 'không rõ tên';
      if (!skuDoc) { rejectReason = `Sản phẩm "${label}" chưa khớp SKU trong kho`; break; }
      if (!skuDoc.isActive) { rejectReason = `SKU ${skuDoc.skuCode} đã ngừng bán`; break; }
      if (skuDoc.productId && skuDoc.productId.isActive === false) {
        rejectReason = `Sản phẩm "${skuDoc.productId.productName || skuDoc.skuCode}" đã ngừng bán`;
        break;
      }
      const reqQty = Number(item.quantity) || 1;
      const availQty = Math.max(0, Number(skuDoc.onHandQty || 0) - Number(skuDoc.reservedQty || 0));
      if (availQty < reqQty) {
        rejectReason = `SKU ${skuDoc.skuCode} không đủ tồn khả dụng (còn ${availQty}, yêu cầu ${reqQty})`;
        break;
      }
      skuDocs.push(skuDoc);
    }
    if (rejectReason) {
      rejectedOrders.push({ externalOrderCode: ord.externalOrderCode, reason: rejectReason });
      continue;
    }

    // 1. Lý do nghiệp vụ & ngoại lệ dữ liệu sàn TMĐT (Shopee/TikTok):
    //    Nhiều đơn sàn bị che số điện thoại dạng "09*****12" (isMaskedPhone); tuyệt đối không gộp theo SĐT bị che
    //    để tránh trộn nhiều khách khác nhau vào cùng 1 hồ sơ CRM. Chỉ đối chiếu tìm khách cũ khi SĐT đầy đủ (>=9 số, không có '*').
    let customerDoc = null;
    const isMaskedPhone = ord.phone && ord.phone.includes('*');

    if (ord.phone && !isMaskedPhone && ord.phone.length >= 9) {
      customerDoc = await Customer.findOne({ phone: ord.phone });
    }

    if (!customerDoc) {
      const customerCode = await CounterSequence.getNextSequence('CUSTOMER_CODE', 'CUST', 5);
      customerDoc = await Customer.create({
        customerCode,
        fullName: ord.customerName || 'Khách hàng Sàn TMĐT',
        phone: ord.phone || '0900000000',
        addresses: [
          {
            recipientName: ord.customerName,
            phone: ord.phone,
            fullAddress: ord.address,
            isDefault: true,
          },
        ],
      });
    }

    // 2. Chuẩn bị danh sách sản phẩm
    const processedItems = [];
    let itemsSubtotal = 0;

    for (const [index, item] of items.entries()) {
      const skuDoc = skuDocs[index];
      const price = Number(item.unitPrice) || skuDoc.retailPrice || 0;
      const qty = Number(item.quantity) || 1;
      itemsSubtotal += price * qty;

      processedItems.push({
        skuId: skuDoc._id,
        skuCode: skuDoc.skuCode,
        skuBarcode: skuDoc.skuBarcode,
        productName: skuDoc.styleName || skuDoc.skuCode,
        color: skuDoc.color || item.color,
        size: skuDoc.size || item.size,
        orderedQty: qty,
        unitSalePrice: price,
        unitCogsSnapshot: skuDoc.unitCogs || 0,
        fifoPickList: [],
        packedScannedQty: 0,
      });
    }

    // Bỏ chờ kho duyệt: Tất cả đơn import hợp lệ đều được duyệt tự động và giữ chỗ tồn kho ngay
    const orderCode = await CounterSequence.getNextSequence('ORDER_CODE', 'ARA', 6);
    const totalOrderAmount = ord.totalAmount > 0 ? ord.totalAmount : itemsSubtotal;

    const newSalesOrder = await SalesOrder.create({
      orderCode,
      customerId: customerDoc._id,
      sellerId: user._id,
      orderType: 'DIRECT_SALES',
      channel: channel || 'SHOPEE',
      sourceDetails: {
        sourceType: sourceInfo?.sourceType || 'SHOPEE_STORE',
        sourceId: sourceId || sourceInfo?.sourceId || 'shopee_default',
        sourceName: sourceName || sourceInfo?.sourceName || 'Kênh TMĐT',
        externalOrderCode: ord.externalOrderCode,
        externalTrackingCode: ord.trackingCode || '',
        importBatchCode: batchCode,
      },
      status: 'CONFIRMED_RESERVED',
      importStatus: 'APPROVED',
      importApprovalReason: 'Hệ thống tự động duyệt, giữ chỗ tồn kho (không cần chờ kho duyệt)',
      importAutoApproved: true,
      importedBySellerId: user._id,
      importedAt: new Date(),
      approvedAt: new Date(),
      confirmedAt: new Date(),
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      notes: ord.notes ? `[Import Sàn]: ${ord.notes}` : `[Import Sàn ${channel}]`,
      shippingRecipient: {
        name: ord.customerName,
        phone: ord.phone,
        address: ord.address,
      },
      warehouseFulfillment: {
        waybillCode: ord.trackingCode || '',
        stockReservedAt: new Date(),
      },
      items: processedItems,
      financialSummary: {
        itemsSubtotal,
        shippingFee: 0,
        discountAmount: 0,
        totalOrderAmount,
        expectedCodAmount: totalOrderAmount,
      },
    });

    // Giữ chỗ tồn kho ngay lập tức
    for (const it of processedItems) {
      await Sku.findByIdAndUpdate(it.skuId, { $inc: { reservedQty: it.orderedQty } });
    }

    // Cập nhật thống kê khách hàng đồng bộ với trang Quản Lý Khách Hàng (Tổng đơn & Tổng chi tiêu)
    await Customer.findByIdAndUpdate(customerDoc._id, {
      $inc: { totalOrders: 1, totalSpent: totalOrderAmount },
    });

    autoApprovedCount += 1;

    createdOrders.push(newSalesOrder);
  }

  // Không cần chờ kho duyệt: báo thông tin tổng số đơn đã import
  emitMarketplaceOrdersImported({
    batchCode,
    channel,
    sourceName: sourceName || channel,
    orderCount: createdOrders.length,
    importedBy: user.fullName || user.username,
    message: `Lô ${batchCode} (${sourceName || channel}): ${createdOrders.length} đơn đã được import và tự động giữ chỗ kho thành công.`,
    createdAt: new Date(),
  });

  // Ghi SystemLog kiểm toán
  try {
    await SystemLog.create({
      actorId: user._id,
      actorRole: user.roleCode || 'SELLER',
      majorFeature: 'Order Fulfillment',
      subFeature: 'Marketplace Order Import',
      action: 'IMPORT_MARKETPLACE_ORDERS',
      targetCollection: 'SalesOrder',
      targetCode: batchCode,
      afterSnapshot: {
        batchCode,
        channel,
        sourceId,
        sourceName,
        ordersCount: createdOrders.length,
      },
      ipAddress: req?.ip || '127.0.0.1',
    });
  } catch (err) {
    console.error('Lỗi ghi SystemLog import:', err.message);
  }

  return {
    batchCode,
    totalCreated: createdOrders.length,
    autoApprovedCount,
    pendingApprovalCount,
    orders: createdOrders,
    rejectedOrders,
  };
};

/**
 * Kho (Warehouse) thực hiện duyệt đơn hàng import từ Seller (GBR-10: Kích hoạt giữ chỗ tồn kho)
 */
export const approveImportedOrder = async (orderId, warehouseUser) => {
  const order = await SalesOrder.findById(orderId);
  if (!order) {
    throw new Error('Đơn hàng không tồn tại');
  }

  if (order.importStatus === 'APPROVED' || order.status === 'CONFIRMED_RESERVED') {
    return order;
  }

  // Kiểm tra tồn kho khả dụng và giữ chỗ (Reserve)
  for (const item of order.items) {
    const sku = await Sku.findById(item.skuId);
    if (!sku) {
      throw new Error(`Sản phẩm SKU ${item.skuCode} không tồn tại`);
    }

    const available = (sku.onHandQty || 0) - (sku.reservedQty || 0);
    if (available < item.orderedQty) {
      throw new Error(
        `Không thể duyệt đơn ${order.orderCode}: SKU ${sku.skuCode} không đủ tồn kho khả dụng (còn ${available}, cần ${item.orderedQty}). ` +
        'Hướng dẫn: nhập thêm hàng cho SKU này, hoặc báo Seller giảm số lượng / hủy đơn rồi duyệt lại.'
      );
    }

    // Tăng số lượng giữ chỗ
    sku.reservedQty = (sku.reservedQty || 0) + item.orderedQty;
    await sku.save();
  }

  order.importStatus = 'APPROVED';
  order.status = 'CONFIRMED_RESERVED';
  order.warehouseFulfillment = {
    ...order.warehouseFulfillment,
    stockReservedAt: new Date(),
  };
  order.approvedByWarehouseStaffId = warehouseUser._id;
  order.approvedAt = new Date();

  await order.save();

  return order;
};

/**
 * Kho (Warehouse) duyệt hàng loạt đơn hàng import
 */
export const approveImportedOrdersBulk = async (orderIds, warehouseUser) => {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    throw new Error('Vui lòng chọn ít nhất một đơn hàng để duyệt');
  }

  const results = {
    successIds: [],
    failedList: [],
  };

  for (const id of orderIds) {
    try {
      await approveImportedOrder(id, warehouseUser);
      results.successIds.push(id);
    } catch (err) {
      results.failedList.push({ id, error: err.message });
    }
  }

  return results;
};

/**
 * Tạo file Excel mẫu chuẩn (Template) cho Shopee, TikTok Shop hoặc Excel nội bộ
 * Trả về Node Buffer hợp lệ để client mở không bị lỗi định dạng
 */
export const generateExcelTemplate = async (channelType = 'SHOPEE') => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('DANH_SACH_DON_HANG');

  const isMarketplaceShipping = channelType === 'SHOPEE' || channelType === 'TIKTOK' || channelType === 'MARKETPLACE_SHIPPING';

  if (isMarketplaceShipping) {
    // 14 cột theo định dạng file xuất đơn vận chuyển Shopee / TikTok thực tế
    sheet.columns = [
      { header: 'STT', key: 'stt', width: 8 },
      { header: 'Mã đơn hàng riêng', key: 'externalCode', width: 26 },
      { header: 'Tên sản phầm', key: 'productName', width: 50 },
      { header: 'SL', key: 'qty', width: 10 },
      { header: 'Khối lượng', key: 'weight', width: 12 },
      { header: 'Hoả tốc (0/1)', key: 'express', width: 15 },
      { header: 'Tiền thu hộ', key: 'cod', width: 16 },
      { header: 'Ghi chú thêm', key: 'notes', width: 30 },
      { header: 'Tên khách hàng', key: 'custName', width: 22 },
      { header: 'Số điện thoại', key: 'phone', width: 18 },
      { header: 'Đường/phố, phường/xã, quận/huyện, tỉnh/thành phố', key: 'addressArea', width: 44 },
      { header: 'Số nhà, ngõ/ngách, hẻm', key: 'addressDetail', width: 40 },
      { header: 'Giao tối', key: 'eveningDelivery', width: 12 },
      { header: 'Shop trả ship', key: 'shopPaysShip', width: 15 },
    ];

    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: channelType === 'SHOPEE' ? 'FFEE4D2D' : 'FF000000' },
    };

    // Dữ liệu mẫu thực tế
    sheet.addRow({
      stt: 1,
      externalCode: channelType === 'TIKTOK' ? '578912345678901234' : '2611015VRW3EUQ',
      productName: 'CV68 CHÂN VÁY XẾP LY BÊN ĐÍNH PHA LÊ CAO CẤP - KEM size: M x 1',
      qty: 1,
      weight: 1,
      express: 0,
      cod: 386818,
      notes: channelType === 'TIKTOK' ? 'Đồng kiểm TikTok Shop' : 'Cho khách xem hàng trước khi nhận',
      custName: 'Đặng Mai Chi',
      phone: '0987654321',
      addressArea: 'Phường Vĩnh Phúc, Thành phố Vĩnh Yên, Phú Thọ',
      addressDetail: 'Số 18 Định Trung',
      eveningDelivery: 0,
      shopPaysShip: 1,
    });

    sheet.addRow({
      stt: 2,
      externalCode: channelType === 'TIKTOK' ? '578912345678901235' : '2611015XYZ89AB',
      productName: 'DAM-DA-HOI-DO-M Đầm dạ hội lụa dáng dài xẻ tà - ĐỎ size: M x 1',
      qty: 2,
      weight: 1.5,
      express: 1,
      cod: 1250000,
      notes: 'Giao giờ hành chính, gọi trước khi đến',
      custName: 'Trần Minh Anh',
      phone: '0912345678',
      addressArea: 'Phường Thảo Điền, Thành phố Thủ Đức, TP. Hồ Chí Minh',
      addressDetail: 'Chung cư Masteri Thảo Điền, Tháp T2',
      eveningDelivery: 0,
      shopPaysShip: 0,
    });
  } else {
    // 9 cột chuẩn ARA Tiêu chuẩn
    sheet.columns = [
      { header: 'Mã Đơn Sàn', key: 'externalCode', width: 28 },
      { header: 'Tên Khách Hàng', key: 'custName', width: 22 },
      { header: 'Số Điện Thoại', key: 'phone', width: 16 },
      { header: 'Địa Chỉ Giao Hàng', key: 'address', width: 35 },
      { header: 'Mã SKU / Mã vạch', key: 'skuCode', width: 20 },
      { header: 'Số Lượng', key: 'qty', width: 12 },
      { header: 'Đơn Giá', key: 'price', width: 16 },
      { header: 'Mã Vận Đơn Sàn', key: 'tracking', width: 24 },
      { header: 'Ghi Chú Đơn', key: 'notes', width: 25 },
    ];

    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF8A6A46' },
    };

    sheet.addRow({
      externalCode: 'FB-202611-001',
      custName: 'Nguyễn Thị Thu Hà',
      phone: '0987654321',
      address: 'Số 18 Hoàng Cầu, Đống Đa, Hà Nội',
      skuCode: 'DAM-DA-HOI-DO-M',
      qty: 1,
      price: 650000,
      tracking: 'SPXVN029381726',
      notes: 'Giao giờ hành chính',
    });

    sheet.addRow({
      externalCode: 'FB-202611-002',
      custName: 'Trần Minh Anh',
      phone: '0912345678',
      address: 'Chung cư Masteri Thảo Điền, Quận 2, TP.HCM',
      skuCode: 'AO-SO-MI-LUA-L',
      qty: 2,
      price: 450000,
      tracking: 'SPXVN029381727',
      notes: 'Gọi trước khi giao',
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
};
