/*
 * File: AccountantDirectInboundPaymentsPanel.jsx
 * Role: WAREHOUSE_ACCOUNTANT (Kế toán kho & Tài chính)
 * Description:
 *   - Tab "Yêu cầu chi mua NPL ngoài HĐ" trong trang Quản lý Phiếu Thu / Chi.
 *   - Khi Kế toán nhấn vào thông báo (/accountant/cash-flow-vouchers?tab=direct_inbound_payments&ticketId=...),
 *     tự động mở modal chi tiết của đúng phiếu nhập NPL trực tiếp đó.
 *   - Hiển thị đầy đủ Nhà cung cấp, danh sách NPL / cuộn vải, Tổng tiền cần chi, Ảnh hóa đơn Garment tải lên.
 *   - Cho phép đính kèm ảnh chứng từ phiếu chi / UNC (lưu Cloudinary ARASTORE/hoa-don-nhap-nguyen-phu-lieu)
 *     và bấm "Xác nhận đã chi & Lập phiếu chi" để gửi ngược lại cho Garment.
 */
import React, { useCallback, useEffect, useState } from 'react';
import MaterialImageThumb from '../common/MaterialImageThumb';
import {
  CheckCircle2,
  XCircle,
  UploadCloud,
  RefreshCw,
  Eye,
  X,
  AlertCircle,
  Image as ImageIcon,
  Package,
} from 'lucide-react';
import accountantProcurementApi from '../../services/accountantProcurementApi';
import { formatUnitVi } from '../../utils/garmentDisplayVi';

const formatVnd = (amount) => `${Math.round(Number(amount || 0)).toLocaleString('vi-VN')} ₫`;

const formatDateTime = (val) => {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const compressImage = (file, maxWidth = 1400, quality = 0.8) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const STATUS_BADGE = {
  PENDING_ACCOUNTANT: { label: 'Chờ Kế toán chi tiền', cls: 'wms-status-pending' },
  PAID: { label: 'Đã chi tiền', cls: 'wms-status-available' },
  REJECTED: { label: 'Đã từ chối', cls: 'wms-status-rejected' },
};

export default function AccountantDirectInboundPaymentsPanel({
  initialTicketId = '',
  onPaymentApproved,
  onPendingCountChange,
}) {
  const [statusFilter, setStatusFilter] = useState('PENDING_ACCOUNTANT');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Modal chi tiết & Xác nhận đã chi (kèm ảnh chứng từ gửi lại Garment)
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [transactionReference, setTransactionReference] = useState('');
  const [note, setNote] = useState('');
  const [paymentProofImages, setPaymentProofImages] = useState([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');
  const [previewImg, setPreviewImg] = useState(null);

  // Reject mode
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const fetchList = useCallback(
    async (targetStatus = statusFilter) => {
      try {
        setLoading(true);
        const list = await accountantProcurementApi.getDirectInboundPaymentRequests({
          status: targetStatus,
        });
        setItems(Array.isArray(list) ? list : []);
        if (targetStatus === 'PENDING_ACCOUNTANT' && onPendingCountChange) {
          onPendingCountChange(Array.isArray(list) ? list.length : 0);
        }
        return Array.isArray(list) ? list : [];
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err?.response?.data?.message || 'Không thể tải danh sách yêu cầu chi mua NPL ngoài hợp đồng.',
        });
        return [];
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, onPendingCountChange]
  );

  useEffect(() => {
    fetchList(statusFilter);
  }, [statusFilter, fetchList]);

  const openDetailModal = useCallback((ticket) => {
    setSelectedTicket(ticket);
    setPaymentMethod(ticket.paymentMethod || 'BANK_TRANSFER');
    setTransactionReference(ticket.paymentTransactionReference || '');
    setNote(ticket.paymentNote || '');
    setPaymentProofImages(Array.isArray(ticket.paymentProofImages) ? ticket.paymentProofImages : []);
    setModalError('');
    setRejecting(false);
    setRejectReason('');
  }, []);

  // Tự mở modal nếu điều hướng từ chuông thông báo
  useEffect(() => {
    if (!initialTicketId) return;
    accountantProcurementApi
      .getDirectInboundPaymentRequests({ status: 'ALL' })
      .then((all) => {
        const match = (all || []).find((t) => String(t._id) === String(initialTicketId));
        if (match) {
          if (match.directPaymentStatus && match.directPaymentStatus !== statusFilter) {
            setStatusFilter(match.directPaymentStatus);
          }
          openDetailModal(match);
        }
      })
      .catch(() => {});
  }, [initialTicketId, openDetailModal]);

  const handleUploadProof = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    if (paymentProofImages.length + files.length > 5) {
      setModalError('Tối đa chỉ được đính kèm 5 ảnh chứng từ phiếu chi.');
      return;
    }
    for (const f of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        setModalError(`Tệp "${f.name}" không hợp lệ. Chỉ chấp nhận ảnh JPG, PNG hoặc WebP.`);
        return;
      }
      if (f.size > 10 * 1024 * 1024) {
        setModalError(`Ảnh "${f.name}" vượt quá giới hạn 10MB.`);
        return;
      }
    }

    setModalError('');
    setUploadingPhotos(true);
    try {
      const encoded = [];
      for (const f of files) {
        const dataUrl = await compressImage(f);
        encoded.push({
          url: dataUrl,
          fileName: f.name || 'phieu-chi-npl.jpg',
          uploadedAt: new Date().toISOString(),
        });
      }
      setPaymentProofImages((prev) => [...prev, ...encoded]);
    } catch {
      setModalError('Lỗi khi xử lý ảnh chứng từ. Vui lòng thử ảnh khác.');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedTicket) return;
    setModalError('');
    setSubmitting(true);
    try {
      const res = await accountantProcurementApi.approveDirectInboundPayment(selectedTicket._id, {
        paymentMethod,
        transactionReference: transactionReference.trim(),
        note: note.trim(),
        paymentProofImages,
      });
      setFeedback({
        type: 'success',
        text: res?.message || `Đã xác nhận chi tiền cho phiếu ${selectedTicket.ticketCode}.`,
      });
      setSelectedTicket(null);
      await fetchList(statusFilter);
      onPaymentApproved?.();
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Không thể xác nhận chi tiền.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!selectedTicket) return;
    const clean = rejectReason.trim();
    if (clean.length < 5) {
      setModalError('Vui lòng nhập lý do từ chối tối thiểu 5 ký tự.');
      return;
    }
    setModalError('');
    setSubmitting(true);
    try {
      await accountantProcurementApi.rejectDirectInboundPayment(selectedTicket._id, clean);
      setFeedback({
        type: 'success',
        text: `Đã từ chối yêu cầu chi tiền cho phiếu ${selectedTicket.ticketCode} và thông báo cho Kỹ thuật viên.`,
      });
      setSelectedTicket(null);
      await fetchList(statusFilter);
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Không thể từ chối yêu cầu chi tiền.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="wms-card" style={{ padding: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#1F2937' }}>
            Yêu cầu chi mua Nguyên Phụ Liệu ngoài Hợp đồng (từ Kỹ thuật viên)
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#6B7280' }}>
            Kiểm tra hóa đơn Garment tải lên, lập phiếu chi và gửi lại ảnh chứng từ chuyển khoản / phiếu chi cho Garment.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {[
            { key: 'PENDING_ACCOUNTANT', label: 'Chờ chi tiền' },
            { key: 'PAID', label: 'Đã chi tiền' },
            { key: 'REJECTED', label: 'Đã từ chối' },
            { key: 'ALL', label: 'Tất cả' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`wms-btn wms-btn-sm ${statusFilter === tab.key ? 'wms-btn-primary' : 'wms-btn-outline'}`}
            >
              {tab.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => fetchList(statusFilter)}
            className="wms-btn wms-btn-outline wms-btn-sm"
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spinning' : ''} /> Làm mới
          </button>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            padding: '10px 14px',
            marginBottom: '14px',
            borderRadius: '8px',
            background: feedback.type === 'error' ? '#FEF2F2' : '#ECFDF5',
            border: `1px solid ${feedback.type === 'error' ? '#FECACA' : '#A7F3D0'}`,
            color: feedback.type === 'error' ? '#B91C1C' : '#047857',
            fontSize: '13px',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
            <X size={15} />
          </button>
        </div>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table className="wms-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr>
              <th>Mã phiếu nhập</th>
              <th>Nhà cung cấp</th>
              <th>Nguyên phụ liệu</th>
              <th>Ảnh hóa đơn</th>
              <th style={{ textAlign: 'right' }}>Tổng tiền đề nghị chi</th>
              <th>Trạng thái</th>
              <th>Ngày tạo</th>
              <th style={{ textAlign: 'right' }}>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '28px', color: '#6B7280' }}>
                  Đang tải danh sách yêu cầu chi mua NPL...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '28px', color: '#9CA3AF' }}>
                  Không có yêu cầu chi mua NPL ngoài hợp đồng nào trong trạng thái này.
                </td>
              </tr>
            ) : (
              items.map((ticket) => {
                const badge = STATUS_BADGE[ticket.directPaymentStatus] || STATUS_BADGE.PENDING_ACCOUNTANT;
                const supplierLabel =
                  ticket.supplierId?.supplierName ||
                  ticket.purchaseSourceName ||
                  ticket.receiptLines?.[0]?.supplierNameSnapshot ||
                  '—';
                const invCount = Array.isArray(ticket.invoiceImages) ? ticket.invoiceImages.length : 0;

                return (
                  <tr key={ticket._id}>
                    <td>
                      <strong style={{ fontFamily: 'monospace', color: '#8A6A46' }}>{ticket.ticketCode}</strong>
                      {ticket.paymentVoucherCode && (
                        <div style={{ fontSize: '11.5px', color: '#047857', fontWeight: 600 }}>
                          Phiếu chi: {ticket.paymentVoucherCode}
                        </div>
                      )}
                    </td>
                    <td>
                      <strong>{supplierLabel}</strong>
                      <div style={{ fontSize: '11.5px', color: '#6B7280' }}>
                        Người tạo: {ticket.createdByUserId?.fullName || 'Kỹ thuật viên'}
                      </div>
                    </td>
                    <td>
                      <div><strong>{(ticket.receiptLines || []).length}</strong> loại NPL</div>
                      <div style={{ fontSize: '11.5px', color: '#6B7280' }}>
                        {(ticket.receiptLines || [])
                          .slice(0, 2)
                          .map((l) => l.rawMaterialId?.materialName || 'NPL')
                          .join(', ')}
                        {(ticket.receiptLines || []).length > 2 ? '...' : ''}
                      </div>
                    </td>
                    <td>
                      {invCount > 0 ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0369A1', fontWeight: 600 }}>
                          <ImageIcon size={14} /> {invCount} ảnh
                        </span>
                      ) : (
                        <span style={{ color: '#9CA3AF' }}>Chưa đính kèm</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#047857' }}>
                      {formatVnd(ticket.totalDirectAmount)}
                    </td>
                    <td>
                      <span className={`wms-status-badge ${badge.cls}`}>{badge.label}</span>
                    </td>
                    <td>{formatDateTime(ticket.createdAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="wms-btn wms-btn-sm wms-btn-primary"
                        onClick={() => openDetailModal(ticket)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                      >
                        <Eye size={14} />
                        {ticket.directPaymentStatus === 'PENDING_ACCOUNTANT' ? 'Kiểm tra & Chi tiền' : 'Xem chi tiết'}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal chi tiết & Lập phiếu chi kèm đính kèm ảnh chứng từ */}
      {selectedTicket && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '820px',
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(0,0,0,0.25)',
            }}
          >
            {/* Header */}
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #E5E7EB', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#F9FAFB' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>
                  Chi tiết Yêu cầu Chi Mua NPL Ngoài HĐ · <span style={{ fontFamily: 'monospace', color: '#8A6A46' }}>{selectedTicket.ticketCode}</span>
                </h3>
                <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>
                  Tạo lúc {formatDateTime(selectedTicket.createdAt)} bởi {selectedTicket.createdByUserId?.fullName || 'Kỹ thuật viên'}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedTicket(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1 }}>
              {modalError && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '8px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: '13px', fontWeight: 600, marginBottom: '14px' }}>
                  <AlertCircle size={16} /> {modalError}
                </div>
              )}

              {/* Thông tin NCC & Tổng tiền */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', padding: '12px 14px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0', marginBottom: '14px', fontSize: '13px' }}>
                <div>
                  <div style={{ color: '#64748B', fontSize: '12px' }}>Nhà cung cấp</div>
                  <strong>{selectedTicket.supplierId?.supplierName || selectedTicket.purchaseSourceName || '—'}</strong>
                  {selectedTicket.supplierId?.bankInfo?.accountNo && (
                    <div style={{ fontSize: '12px', color: '#334155', marginTop: '3px' }}>
                      STK: <strong>{selectedTicket.supplierId.bankInfo.accountNo}</strong> · {selectedTicket.supplierId.bankInfo.bankName}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ color: '#64748B', fontSize: '12px' }}>Tổng số tiền thanh toán</div>
                  <div style={{ fontSize: '20px', fontWeight: 800, color: '#047857' }}>
                    {formatVnd(selectedTicket.totalDirectAmount)}
                  </div>
                </div>
              </div>

              {/* Chi tiết NPL */}
              <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden', marginBottom: '14px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr style={{ background: '#F1F5F9', textAlign: 'left', borderBottom: '1px solid #E2E8F0' }}>
                      <th style={{ padding: '8px 10px' }}>Nguyên phụ liệu</th>
                      <th style={{ padding: '8px 10px' }}>Chi tiết cuộn / Số lượng</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right' }}>Đơn giá</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right' }}>Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedTicket.receiptLines || []).map((line, idx) => {
                      const rolls = Array.isArray(line.rolls) ? line.rolls : [];
                      const isFabric = line.rawMaterialId?.materialType === 'FABRIC' || rolls.length > 0;
                      const lineTotal = isFabric && rolls.length > 0
                        ? Math.round(rolls.reduce((s, r) => s + Number(r.rollPrice || 0), 0))
                        : Math.round(Number(line.actualQty || 0) * Number(line.unitCost || 0));

                      return (
                        <tr key={idx} style={{ borderTop: '1px solid #F1F5F9' }}>
                          <td style={{ padding: '8px 10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <MaterialImageThumb material={line.rawMaterialId} size={34} />
                              <div>
                                <strong>{line.rawMaterialId?.materialName || 'NPL'}</strong>
                                <div style={{ fontSize: '11.5px', color: '#64748B' }}>{line.rawMaterialId?.materialCode || ''}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '8px 10px' }}>
                            {isFabric && rolls.length > 0 ? (
                              <div>
                                <span style={{ fontWeight: 700, color: '#0369A1' }}>
                                  <Package size={12} style={{ verticalAlign: 'middle' }} /> {rolls.length} cuộn
                                </span>{' '}
                                ({line.actualQty} {formatUnitVi(line.rawMaterialId?.unit)})
                                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                                  {rolls.map((r) => `${r.supplierRollCode || 'Cuộn'}: ${r.lengthMeters}m`).join(' · ')}
                                </div>
                              </div>
                            ) : (
                              <span><strong>{line.actualQty}</strong> {formatUnitVi(line.rawMaterialId?.unit)}</span>
                            )}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                            {isFabric && rolls.length > 0 && rolls[0]?.rollPrice > 0
                              ? `${formatVnd(rolls[0].rollPrice)}/cuộn`
                              : formatVnd(line.unitCost)}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#047857' }}>
                            {formatVnd(lineTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Ảnh hóa đơn từ Garment */}
              <div style={{ marginBottom: '16px', padding: '12px 14px', background: '#FAF8F5', borderRadius: '8px', border: '1px solid #E2D5C3' }}>
                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '8px', color: '#1F2937' }}>
                  Ảnh hóa đơn mua hàng do Kỹ thuật viên tải lên ({(selectedTicket.invoiceImages || []).length})
                </div>
                {Array.isArray(selectedTicket.invoiceImages) && selectedTicket.invoiceImages.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                    {selectedTicket.invoiceImages.map((img, i) => (
                      <img
                        key={`${img.url}-${i}`}
                        src={img.url}
                        alt={img.fileName || `Hóa đơn ${i + 1}`}
                        onClick={() => setPreviewImg(img.url)}
                        style={{ width: '92px', height: '92px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #CBD5E1', cursor: 'pointer' }}
                      />
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '12.5px', color: '#9CA3AF' }}>Kỹ thuật viên không đính kèm ảnh hóa đơn.</div>
                )}
              </div>

              {/* Form Kế toán xác nhận chi tiền & đính kèm ảnh phiếu chi */}
              {selectedTicket.directPaymentStatus === 'PENDING_ACCOUNTANT' ? (
                <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF' }}>
                  <div style={{ fontWeight: 700, fontSize: '14px', marginBottom: '10px', color: '#0F172A' }}>
                    Thông tin Lập Phiếu Chi &amp; Gửi Ảnh Chứng Từ Cho Garment
                  </div>

                  {!rejecting ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 600, marginBottom: '4px' }}>
                            Phương thức thanh toán
                          </label>
                          <select
                            className="wms-select"
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value)}
                            style={{ width: '100%' }}
                          >
                            <option value="BANK_TRANSFER">Chuyển khoản ngân hàng</option>
                            <option value="CASH">Tiền mặt tại quỹ</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 600, marginBottom: '4px' }}>
                            Mã tham chiếu / Số UNC (nếu có)
                          </label>
                          <input
                            type="text"
                            className="wms-input"
                            placeholder="VD: FT2612109981..."
                            value={transactionReference}
                            onChange={(e) => setTransactionReference(e.target.value)}
                            style={{ width: '100%' }}
                          />
                        </div>
                      </div>

                      <div style={{ marginBottom: '12px' }}>
                        <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 600, marginBottom: '4px' }}>
                          Ghi chú phiếu chi
                        </label>
                        <input
                          type="text"
                          className="wms-input"
                          placeholder="Nội dung chi tiền..."
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          style={{ width: '100%' }}
                        />
                      </div>

                      {/* Upload ảnh chứng từ phiếu chi gửi lại Garment */}
                      <div style={{ padding: '10px 12px', borderRadius: '6px', background: '#F0FDF4', border: '1px dashed #10B981' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#065F46' }}>
                              Đính kèm ảnh phiếu chi / UNC gửi lại Garment ({paymentProofImages.length}/5)
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#047857' }}>
                              Ảnh sẽ được gửi kèm thông báo để Kỹ thuật viên đối chiếu.
                            </div>
                          </div>
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '6px 12px',
                              borderRadius: '6px',
                              background: '#FFFFFF',
                              border: '1px solid #10B981',
                              color: '#047857',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: uploadingPhotos ? 'not-allowed' : 'pointer',
                            }}
                          >
                            {uploadingPhotos ? <RefreshCw size={14} className="spinning" /> : <UploadCloud size={14} />}
                            {uploadingPhotos ? 'Đang tải...' : 'Tải ảnh phiếu chi'}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              multiple
                              disabled={uploadingPhotos || paymentProofImages.length >= 5}
                              onChange={handleUploadProof}
                              style={{ display: 'none' }}
                            />
                          </label>
                        </div>

                        {paymentProofImages.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                            {paymentProofImages.map((img, i) => (
                              <div key={`${img.url}-${i}`} style={{ position: 'relative', width: '82px', height: '82px', borderRadius: '6px', overflow: 'hidden', border: '1px solid #10B981' }}>
                                <img
                                  src={img.url}
                                  alt={img.fileName || `Chứng từ ${i + 1}`}
                                  onClick={() => setPreviewImg(img.url)}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setPaymentProofImages((prev) => prev.filter((_, idx) => idx !== i))}
                                  style={{ position: 'absolute', top: '2px', right: '2px', width: '20px', height: '20px', borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.7)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                                >
                                  <X size={12} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div>
                      <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#B91C1C', marginBottom: '4px' }}>
                        Lý do từ chối chi tiền *
                      </label>
                      <textarea
                        rows={3}
                        className="wms-input"
                        placeholder="Nhập lý do từ chối (tối thiểu 5 ký tự)..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        style={{ width: '100%' }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ padding: '12px 14px', borderRadius: '8px', background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: '13px' }}>
                  {selectedTicket.directPaymentStatus === 'PAID' && (
                    <>
                      <div style={{ fontWeight: 700, color: '#047857', marginBottom: '6px' }}>
                        Đã lập phiếu chi {selectedTicket.paymentVoucherCode} lúc {formatDateTime(selectedTicket.paidAt)}
                      </div>
                      {selectedTicket.paymentTransactionReference && (
                        <div>Mã giao dịch: <strong>{selectedTicket.paymentTransactionReference}</strong></div>
                      )}
                      {selectedTicket.paymentNote && <div>Ghi chú: {selectedTicket.paymentNote}</div>}
                      {Array.isArray(selectedTicket.paymentProofImages) && selectedTicket.paymentProofImages.length > 0 && (
                        <div style={{ marginTop: '10px' }}>
                          <div style={{ fontWeight: 700, fontSize: '12px', color: '#047857', marginBottom: '6px' }}>
                            Ảnh chứng từ phiếu chi đã gửi Garment:
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            {selectedTicket.paymentProofImages.map((img, i) => (
                              <img
                                key={`${img.url}-${i}`}
                                src={img.url}
                                alt={img.fileName || `Phiếu chi ${i + 1}`}
                                onClick={() => setPreviewImg(img.url)}
                                style={{ width: '86px', height: '86px', objectFit: 'cover', borderRadius: '6px', border: '2px solid #10B981', cursor: 'pointer' }}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {selectedTicket.directPaymentStatus === 'REJECTED' && (
                    <div style={{ color: '#B91C1C' }}>
                      <strong>Đã từ chối:</strong> {selectedTicket.paymentRejectedReason}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div style={{ padding: '14px 20px', borderTop: '1px solid #E5E7EB', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#F9FAFB' }}>
              <button type="button" className="wms-btn wms-btn-outline" onClick={() => setSelectedTicket(null)} disabled={submitting}>
                Đóng
              </button>

              {selectedTicket.directPaymentStatus === 'PENDING_ACCOUNTANT' && (
                <div style={{ display: 'flex', gap: '8px' }}>
                  {!rejecting ? (
                    <>
                      <button
                        type="button"
                        className="wms-btn wms-btn-outline"
                        style={{ color: '#DC2626', borderColor: '#FCA5A5' }}
                        onClick={() => setRejecting(true)}
                        disabled={submitting || uploadingPhotos}
                      >
                        <XCircle size={15} /> Từ chối
                      </button>
                      <button
                        type="button"
                        className="wms-btn wms-btn-primary"
                        onClick={handleApprove}
                        disabled={submitting || uploadingPhotos}
                      >
                        <CheckCircle2 size={15} /> {submitting ? 'Đang xử lý...' : 'Xác nhận đã chi & Lập phiếu chi'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="wms-btn wms-btn-outline" onClick={() => setRejecting(false)} disabled={submitting}>
                        Quay lại
                      </button>
                      <button
                        type="button"
                        className="wms-btn"
                        style={{ background: '#DC2626', color: '#FFFFFF', border: 'none' }}
                        onClick={handleReject}
                        disabled={submitting}
                      >
                        {submitting ? 'Đang xử lý...' : 'Xác nhận từ chối'}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', zIndex: 10050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', cursor: 'zoom-out' }}
        >
          <img src={previewImg} alt="Xem phóng to" style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: '8px' }} />
        </div>
      )}
    </div>
  );
}
