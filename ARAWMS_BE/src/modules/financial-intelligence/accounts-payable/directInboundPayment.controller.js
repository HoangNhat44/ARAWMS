/*
 * File: directInboundPayment.controller.js
 * Description: HTTP handlers cho Kế toán duyệt chi & đính kèm ảnh phiếu chi (base64 data URL) cho phiếu nhập NPL ngoài hợp đồng.
 */
import * as directInboundPaymentService from './directInboundPayment.service.js';

export const listDirectInboundRequests = async (req, res) => {
  try {
    const data = await directInboundPaymentService.listDirectInboundPaymentRequests(req.query);
    return res.status(200).json({
      success: true,
      message: 'Lấy danh sách yêu cầu chi mua NPL ngoài hợp đồng thành công.',
      data,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Lỗi khi tải danh sách yêu cầu chi mua NPL.',
    });
  }
};

export const approveDirectInboundPayment = async (req, res) => {
  try {
    const result = await directInboundPaymentService.approveDirectInboundPayment(
      req.params.ticketId,
      req.body,
      req.user
    );
    return res.status(200).json({
      success: true,
      message: `Đã xác nhận chi tiền và lập phiếu chi ${result.voucher.voucherCode}.`,
      data: result,
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Lỗi khi duyệt chi tiền phiếu nhập NPL.',
    });
  }
};

export const rejectDirectInboundPayment = async (req, res) => {
  try {
    const data = await directInboundPaymentService.rejectDirectInboundPayment(
      req.params.ticketId,
      req.body,
      req.user
    );
    return res.status(200).json({
      success: true,
      message: 'Đã từ chối yêu cầu chi tiền phiếu nhập NPL.',
      data,
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Lỗi khi từ chối yêu cầu chi tiền.',
    });
  }
};
