/*
 * File: directInboundPayment.service.js
 * Description: Nghiệp vụ Kế toán duyệt & lập phiếu chi cho các yêu cầu nhập kho NPL trực tiếp
 *              ngoài hợp đồng do Kỹ thuật viên (Garment) gửi lên, kèm ảnh hóa đơn & ảnh phiếu chi.
 */
import mongoose from 'mongoose';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import CashFlowVoucher from '../../../models/CashFlowVoucher.model.js';
import CounterSequence from '../../../models/CounterSequence.model.js';
import { notifyWorkflow, ROLE_PAGES } from '../../../common/services/workflowNotify.js';
import { publishRealtime } from '../../../common/services/realtime.js';

const ALLOWED_PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH'];
const MAX_PROOF_DATA_URL_LENGTH = 5 * 1024 * 1024; // 5MB base64 string

const normalizeProofImages = (images = []) => {
  if (!Array.isArray(images)) return [];
  const list = images.filter((img) => img && typeof img.url === 'string' && img.url.trim()).slice(0, 5);
  return list.map((img) => {
    const trimmedUrl = img.url.trim();
    const isDataImage = /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmedUrl);
    const isHttpUrl = /^https?:\/\//i.test(trimmedUrl);
    if (!isDataImage && !isHttpUrl) {
      throw Object.assign(new Error('Định dạng ảnh chứng từ phiếu chi không hợp lệ (chỉ chấp nhận ảnh JPG, PNG, WebP).'), {
        statusCode: 400,
      });
    }
    if (trimmedUrl.length > MAX_PROOF_DATA_URL_LENGTH) {
      throw Object.assign(new Error('Ảnh chứng từ phiếu chi quá lớn, vui lòng chọn ảnh nhỏ hơn.'), {
        statusCode: 400,
      });
    }
    return {
      url: trimmedUrl,
      fileName: String(img.fileName || img.name || 'phieu-chi-npl.jpg').trim().slice(0, 200),
      uploadedAt: img.uploadedAt ? new Date(img.uploadedAt) : new Date(),
    };
  });
};

/**
 * Danh sách yêu cầu chi mua NPL ngoài hợp đồng từ Garment
 */
export const listDirectInboundPaymentRequests = async ({ status = 'PENDING_ACCOUNTANT', search = '' } = {}) => {
  const filter = {
    receiptSource: 'DIRECT',
    $or: [{ directPaymentStatus: { $exists: true } }, { totalDirectAmount: { $gt: 0 } }],
    isDeleted: { $ne: true },
  };

  if (status && status !== 'ALL') {
    filter.directPaymentStatus = status;
  }

  if (search && String(search).trim()) {
    const regex = new RegExp(String(search).trim(), 'i');
    filter.$and = [
      {
        $or: [
          { ticketCode: regex },
          { purchaseSourceName: regex },
          { supplierDeliveryCode: regex },
          { receiptNote: regex },
        ],
      },
    ];
  }

  const tickets = await MaterialTicket.find(filter)
    .populate('supplierId', 'supplierCode supplierName phone address bankInfo')
    .populate('receiptLines.rawMaterialId', 'materialCode materialName materialType unit category color widthCm imageUrl images')
    .populate('createdByUserId', 'fullName username')
    .populate('paidByUserId', 'fullName username')
    .populate('paymentVoucherId', 'voucherCode amount status paymentMethod paidAt')
    .sort({ createdAt: -1 })
    .lean();

  return tickets;
};

/**
 * Kế toán xác nhận đã chi & tự động tạo Phiếu chi (CashFlowVoucher status PAID),
 * lưu ảnh chứng từ phiếu chi và gửi thông báo ngược lại cho Garment.
 */
export const approveDirectInboundPayment = async (
  ticketId,
  { paymentMethod = 'BANK_TRANSFER', transactionReference = '', note = '', paymentProofImages = [] } = {},
  accountant
) => {
  if (!mongoose.Types.ObjectId.isValid(ticketId)) {
    throw Object.assign(new Error('Mã phiếu nhập kho không hợp lệ.'), { statusCode: 400 });
  }
  if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) {
    throw Object.assign(new Error('Phương thức thanh toán chỉ chấp nhận Chuyển khoản hoặc Tiền mặt.'), {
      statusCode: 400,
    });
  }

  const ticket = await MaterialTicket.findOne({ _id: ticketId, isDeleted: { $ne: true } })
    .populate('supplierId', 'supplierCode supplierName phone address bankInfo')
    .populate('createdByUserId', 'fullName username roleCode');

  if (!ticket || ticket.receiptSource !== 'DIRECT') {
    throw Object.assign(new Error('Không tìm thấy phiếu nhập NPL trực tiếp ngoài hợp đồng.'), {
      statusCode: 404,
    });
  }
  if (ticket.directPaymentStatus === 'PAID' || ticket.paymentVoucherId) {
    throw Object.assign(new Error(`Phiếu ${ticket.ticketCode} đã được lập phiếu chi trước đó.`), {
      statusCode: 400,
    });
  }

  const amount = Math.round(Number(ticket.totalDirectAmount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('Tổng số tiền thanh toán của phiếu phải lớn hơn 0 đ.'), {
      statusCode: 400,
    });
  }

  const normalizedProofs = normalizeProofImages(paymentProofImages);
  const supplierName =
    ticket.supplierId?.supplierName ||
    ticket.purchaseSourceName ||
    ticket.receiptLines?.[0]?.supplierNameSnapshot ||
    'Nhà cung cấp ngoài hợp đồng';

  const voucherCode = await CounterSequence.getNextSequence('CASH_OUT_VOUCHER', 'PC', 5);
  const now = new Date();
  const paymentReason =
    String(note || '').trim() ||
    `Chi thanh toán mua NPL ngoài hợp đồng (${ticket.ticketCode}) - ${supplierName}`;

  const supportingDocuments = [
    ...normalizedProofs.map((img) => ({
      name: img.fileName || 'Phieu_chi_NPL.jpg',
      url: img.url,
      mimeType: 'image/jpeg',
      uploadedAt: img.uploadedAt || now,
    })),
    ...(ticket.invoiceImages || []).map((img) => ({
      name: img.fileName || 'Hoa_don_mua_NPL.jpg',
      url: img.url,
      mimeType: 'image/jpeg',
      uploadedAt: img.uploadedAt || now,
    })),
  ];

  const voucher = await CashFlowVoucher.create({
    voucherCode,
    flowType: 'CASH_OUT',
    category: 'SUPPLIER_PAYMENT',
    paymentReason,
    recipient: {
      name: supplierName,
      phone: ticket.supplierId?.phone || '',
      address: ticket.supplierId?.address || '',
      recipientType: 'SUPPLIER',
    },
    amount,
    paymentMethod,
    bankInfo: {
      bankName: ticket.supplierId?.bankInfo?.bankName || '',
      accountNo: ticket.supplierId?.bankInfo?.accountNo || '',
      accountHolder: ticket.supplierId?.bankInfo?.accountHolder || '',
      branchName: ticket.supplierId?.bankInfo?.branch || '',
    },
    status: 'PAID',
    supplierId: ticket.supplierId?._id || undefined,
    supportingDocuments,
    attachmentUrl: normalizedProofs[0]?.url || supportingDocuments[0]?.url || '',
    transactionReference: String(transactionReference || '').trim(),
    createdByAccountantId: accountant._id,
    confirmedByAccountantId: accountant._id,
    confirmedAt: now,
    paidByUserId: accountant._id,
    paidAt: now,
    voucherDate: now,
    notes: `Liên kết phiếu nhập trực tiếp ${ticket.ticketCode}${note ? ` · ${note}` : ''}`,
  });

  ticket.directPaymentStatus = 'PAID';
  ticket.paymentVoucherId = voucher._id;
  ticket.paymentVoucherCode = voucher.voucherCode;
  ticket.paymentMethod = paymentMethod;
  ticket.paymentTransactionReference = String(transactionReference || '').trim();
  ticket.paymentNote = String(note || '').trim();
  ticket.paymentProofImages = normalizedProofs;
  ticket.paidAt = now;
  ticket.paidByUserId = accountant._id;
  ticket.paymentRejectedReason = undefined;
  await ticket.save();

  publishRealtime('material-inbound-request:changed', {
    requestId: String(ticket._id),
    directPaymentStatus: 'PAID',
  });

  const targetUrl = `${ROLE_PAGES.GARMENT_TECHNICIAN.inboundVerification}?tab=REQUESTS&ticketId=${ticket._id}`;
  notifyWorkflow({
    actor: accountant,
    type: 'PAYMENT_DUE',
    priority: 'HIGH',
    roles: { GARMENT_TECHNICIAN: targetUrl },
    title: `Kế toán đã chi tiền cho phiếu ${ticket.ticketCode}`,
    message: `Phiếu chi ${voucher.voucherCode} (${amount.toLocaleString('vi-VN')} ₫) cho ${supplierName} đã được xác nhận chi${normalizedProofs.length > 0 ? ` kèm ${normalizedProofs.length} ảnh chứng từ` : ''}.`,
    metadata: {
      ticketId: String(ticket._id),
      ticketCode: ticket.ticketCode,
      voucherId: String(voucher._id),
      voucherCode: voucher.voucherCode,
      amount,
    },
  });

  return { ticket, voucher };
};

/**
 * Kế toán từ chối chi tiền phiếu nhập trực tiếp (kèm lý do) và báo ngược lại Garment
 */
export const rejectDirectInboundPayment = async (ticketId, { reason = '' } = {}, accountant) => {
  if (!mongoose.Types.ObjectId.isValid(ticketId)) {
    throw Object.assign(new Error('Mã phiếu nhập kho không hợp lệ.'), { statusCode: 400 });
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw Object.assign(new Error('Vui lòng nhập lý do từ chối tối thiểu 5 ký tự.'), { statusCode: 400 });
  }

  const ticket = await MaterialTicket.findOne({ _id: ticketId, isDeleted: { $ne: true } });
  if (!ticket || ticket.receiptSource !== 'DIRECT') {
    throw Object.assign(new Error('Không tìm thấy phiếu nhập NPL trực tiếp ngoài hợp đồng.'), {
      statusCode: 404,
    });
  }
  if (ticket.directPaymentStatus === 'PAID') {
    throw Object.assign(new Error(`Phiếu ${ticket.ticketCode} đã được chi tiền, không thể từ chối.`), {
      statusCode: 400,
    });
  }

  ticket.directPaymentStatus = 'REJECTED';
  ticket.paymentRejectedReason = cleanReason;
  ticket.paymentRejectedAt = new Date();
  ticket.paymentRejectedByUserId = accountant._id;
  await ticket.save();

  publishRealtime('material-inbound-request:changed', {
    requestId: String(ticket._id),
    directPaymentStatus: 'REJECTED',
  });

  const targetUrl = `${ROLE_PAGES.GARMENT_TECHNICIAN.inboundVerification}?tab=REQUESTS&ticketId=${ticket._id}`;
  notifyWorkflow({
    actor: accountant,
    type: 'PAYMENT_DUE',
    priority: 'HIGH',
    roles: { GARMENT_TECHNICIAN: targetUrl },
    title: `Kế toán từ chối chi tiền phiếu ${ticket.ticketCode}`,
    message: `Lý do: ${cleanReason}`,
    metadata: {
      ticketId: String(ticket._id),
      ticketCode: ticket.ticketCode,
      reason: cleanReason,
    },
  });

  return ticket;
};
