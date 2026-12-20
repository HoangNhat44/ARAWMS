/*
 * File: AccountantRefundRequestsPanel.jsx
 * Role: ACCOUNTANT (Kế toán kho & Tài chính)
 * Description:
 *   - Tab "Yêu cầu hoàn tiền từ Seller" trong trang Quản lý Phiếu Thu / Chi.
 *   - Khi Kế toán nhấn vào thông báo (/accountant/cash-flow-vouchers?tab=refund_requests&rmaId=...),
 *     tự động mở modal chi tiết yêu cầu hoàn tiền của đúng đơn đó.
 *   - Hiển thị đầy đủ STK, Ngân hàng, Chủ TK, Giá trị hàng trả, Phụ phí Seller đã chọn, Số tiền thực chi.
 *   - Cho phép đính kèm hình ảnh chuyển khoản (UNC / biên lai) và bấm "Xác nhận đã chi".
 */
import React, { useCallback, useEffect, useState } from 'react';
import { notifyFeedback } from '../../utils/globalToast';
import {
  CheckCircle2,
  XCircle,
  UploadCloud,
  Trash2,
  RefreshCw,
  Eye,
  X,
  AlertCircle,
  Image as ImageIcon,
} from 'lucide-react';
import accountantProcurementApi from '../../services/accountantProcurementApi';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';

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
  APPROVED: { label: 'Đã chi hoàn tiền', cls: 'wms-status-available' },
  REJECTED: { label: 'Đã từ chối', cls: 'wms-status-rejected' },
};

export default function AccountantRefundRequestsPanel({
  initialRmaId = '',
  onRefundApproved,
  onPendingCountChange,
}) {
  const [statusFilter, setStatusFilter] = useState('PENDING_ACCOUNTANT');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const setFeedback = notifyFeedback;

  // Modal chi tiết & Xác nhận đã chi (kèm đính kèm ảnh chuyển khoản)
  const [selectedRma, setSelectedRma] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [transactionReference, setTransactionReference] = useState('');
  const [note, setNote] = useState('');
  const [supportingDocuments, setSupportingDocuments] = useState([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);

  // Reject mode inside modal
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const fetchList = useCallback(
    async (targetStatus = statusFilter) => {
      try {
        setLoading(true);
        const list = await accountantProcurementApi.getRmaRefundRequests({ status: targetStatus });
        setItems(list);
        if (targetStatus === 'PENDING_ACCOUNTANT' && onPendingCountChange) {
          onPendingCountChange(list.length);
        }
        return list;
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err?.response?.data?.message || 'Không thể tải danh sách yêu cầu hoàn tiền.',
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

  // Tự động làm mới danh sách & số lượng chờ duyệt khi Seller tạo hoặc hủy yêu cầu trả hàng
  useRealtimeRefresh(['arawms-refund-request-realtime'], () => {
    fetchList(statusFilter);
    if (statusFilter !== 'PENDING_ACCOUNTANT' && onPendingCountChange) {
      accountantProcurementApi
        .getRmaRefundRequests({ status: 'PENDING_ACCOUNTANT' })
        .then((pending) => onPendingCountChange(pending.length))
        .catch(() => {});
    }
  });

  // Nếu Kế toán đang mở đúng modal của phiếu vừa bị hủy -> cảnh báo ngay
  useEffect(() => {
    const onRefundRealtime = (event) => {
      const payload = event?.detail;
      if (!payload || !selectedRma) return;
      if (String(payload.rmaId) === String(selectedRma._id) && payload.cancelled) {
        setSelectedRma((prev) =>
          prev
            ? {
                ...prev,
                status: 'REJECTED',
                refundRequest: { ...(prev.refundRequest || {}), status: 'REJECTED', rejectionReason: payload.reason || '' },
              }
            : prev
        );
        setModalError(
          `Yêu cầu trả hàng ${payload.rmaCode || selectedRma.rmaCode} vừa bị hủy${payload.reason ? `: ${payload.reason}` : ''}. Không thể duyệt chi hoàn tiền.`
        );
      }
    };
    window.addEventListener('arawms-refund-request-realtime', onRefundRealtime);
    return () => window.removeEventListener('arawms-refund-request-realtime', onRefundRealtime);
  }, [selectedRma]);

  // Khi Kế toán nhấn thông báo có ?rmaId=... -> tự động tìm & mở modal đúng đơn đó
  useEffect(() => {
    if (!initialRmaId) return;
    let cancelled = false;
    const openByRmaId = async () => {
      const allList = await accountantProcurementApi.getRmaRefundRequests({ status: 'ALL' }).catch(() => []);
      if (cancelled) return;
      const found = allList.find((r) => String(r._id) === String(initialRmaId));
      if (found) {
        if (found.refundRequest?.status && found.refundRequest.status !== statusFilter) {
          setStatusFilter(found.refundRequest.status);
        }
        openDetailModal(found);
      }
    };
    openByRmaId();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRmaId]);

  const openDetailModal = (rma) => {
    setSelectedRma(rma);
    setPaymentMethod('BANK_TRANSFER');
    setTransactionReference('');
    setNote('');
    setSupportingDocuments([]);
    setModalError('');
    setRejecting(false);
    setRejectReason('');
  };

  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const valid = [];
    const errs = [];
    files.forEach((f) => {
      if (!f.type.startsWith('image/')) {
        errs.push(`Tệp "${f.name}" không phải hình ảnh hợp lệ.`);
      } else if (f.size > 10 * 1024 * 1024) {
        errs.push(`Tệp "${f.name}" vượt quá 10MB.`);
      } else {
        valid.push(f);
      }
    });
    if (errs.length) setModalError(errs.join(' '));
    if (!valid.length) return;

    try {
      setUploadingPhotos(true);
      const ready = await Promise.all(
        valid.map(async (f) => {
          const dataUrl = await compressImage(f);
          return {
            name: f.name,
            url: dataUrl,
            fileSize: f.size,
            mimeType: 'image/jpeg',
          };
        })
      );
      setSupportingDocuments((prev) => [...prev, ...ready]);
      setModalError('');
    } catch {
      setModalError('Không thể xử lý hình ảnh tải lên.');
    } finally {
      setUploadingPhotos(false);
      e.target.value = '';
    }
  };

  const handleConfirmPaid = async () => {
    if (!selectedRma) return;
    if (paymentMethod === 'BANK_TRANSFER' && supportingDocuments.length === 0) {
      setModalError('Vui lòng đính kèm ít nhất 1 hình ảnh chứng từ chuyển khoản để gửi về cho Nhân viên bán hàng.');
      return;
    }
    try {
      setSubmitting(true);
      setModalError('');
      const res = await accountantProcurementApi.approveRmaRefundRequest(selectedRma._id, {
        paymentMethod,
        transactionReference: transactionReference.trim(),
        note: note.trim(),
        supportingDocuments,
      });
      setFeedback({
        type: 'success',
        text:
          res?.message ||
          `Đã xác nhận chi hoàn tiền cho ${selectedRma.rmaCode} và gửi chứng từ chuyển khoản về cho Nhân viên bán hàng.`,
      });
      setSelectedRma(null);
      await fetchList(statusFilter);
      if (onRefundApproved) onRefundApproved();
    } catch (err) {
      setModalError(err?.response?.data?.message || err?.message || 'Không thể xác nhận chi hoàn tiền.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!selectedRma) return;
    if (!rejectReason.trim() || rejectReason.trim().length < 5) {
      setModalError('Vui lòng nhập lý do từ chối tối thiểu 5 ký tự.');
      return;
    }
    try {
      setSubmitting(true);
      setModalError('');
      await accountantProcurementApi.rejectRmaRefundRequest(selectedRma._id, rejectReason.trim());
      setFeedback({
        type: 'success',
        text: `Đã từ chối yêu cầu hoàn tiền ${selectedRma.rmaCode}.`,
      });
      setSelectedRma(null);
      await fetchList(statusFilter);
    } catch (err) {
      setModalError(err?.response?.data?.message || 'Không thể từ chối yêu cầu hoàn tiền.');
    } finally {
      setSubmitting(false);
    }
  };

  const existingProofs =
    selectedRma?.refundRequest?.supportingDocuments?.length > 0
      ? selectedRma.refundRequest.supportingDocuments
      : selectedRma?.refundRequest?.voucherId?.supportingDocuments || [];

  return (
    <div>
      <div className="wms-filter-bar" style={{ marginBottom: 14 }}>
        <div className="wms-filter-group" style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div className="wms-filter-field" style={{ minWidth: 220 }}>
            <label className="wms-label">Trạng thái yêu cầu hoàn tiền</label>
            <select
              className="wms-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="PENDING_ACCOUNTANT">Chờ Kế toán chi tiền</option>
              <option value="APPROVED">Đã xác nhận chi tiền</option>
              <option value="REJECTED">Đã từ chối</option>
              <option value="ALL">Tất cả trạng thái</option>
            </select>
          </div>
          <button
            type="button"
            className="wms-btn wms-btn-default"
            onClick={() => fetchList(statusFilter)}
            disabled={loading}
          >
            <RefreshCw size={15} />
            Làm mới
          </button>
        </div>
      </div>

      <section className="wms-table-card">
        <div className="wms-table-scroll">
          <table className="wms-table">
            <thead>
              <tr>
                <th>Mã RMA & Đơn hàng</th>
                <th>Khách hàng & Nhân viên bán hàng gửi</th>
                <th>Thông tin Tài khoản nhận hoàn</th>
                <th className="wms-td-number">Số tiền chi hoàn (100%)</th>
                <th style={{ textAlign: 'center' }}>Trạng thái</th>
                <th style={{ textAlign: 'right' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6}>Đang tải danh sách yêu cầu hoàn tiền...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6}>Không có yêu cầu hoàn tiền nào ở trạng thái này.</td>
                </tr>
              ) : (
                items.map((rma) => {
                  const rfStatus = rma.refundRequest?.status || 'PENDING_ACCOUNTANT';
                  const badge = STATUS_BADGE[rfStatus] || STATUS_BADGE.PENDING_ACCOUNTANT;
                  const netAmt = Number(rma.refundRequest?.requestedAmount || rma.financialAccounting?.returnedMerchandiseValue || 0);
                  return (
                    <tr key={rma._id}>
                      <td>
                        <span className="wms-code-pill">{rma.rmaCode}</span>
                        <div className="wms-helper-text">
                          Đơn: <strong>{rma.originalOrderId?.orderCode || '—'}</strong>
                        </div>
                        <div className="wms-helper-text">{formatDateTime(rma.refundRequest?.requestedAt)}</div>
                      </td>
                      <td>
                        <div><strong>{rma.customerId?.fullName || 'Khách hàng'}</strong></div>
                        <div className="wms-helper-text">SĐT: {rma.customerId?.phone || '—'}</div>
                        <div className="wms-helper-text">
                          NV bán hàng: {rma.refundRequest?.requestedByUserId?.fullName || rma.createdBySellerId?.fullName || '—'}
                        </div>
                      </td>
                      <td>
                        <div><strong>{rma.refundBanking?.bankName || '—'}</strong></div>
                        <div className="wms-helper-text" style={{ fontFamily: 'monospace', fontWeight: 700, color: '#141210' }}>
                          STK: {rma.refundBanking?.accountNumber || '—'}
                        </div>
                        <div className="wms-helper-text">
                          Chủ TK: <strong>{rma.refundBanking?.accountHolder || '—'}</strong>
                        </div>
                      </td>
                      <td className="wms-td-number">
                        <div style={{ fontWeight: 700, color: '#B91C1C', fontSize: 14 }}>
                          {formatVnd(netAmt)}
                        </div>
                        <div className="wms-helper-text">Hoàn 100% giá trị SP</div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span className={`wms-status-badge ${badge.cls}`}>{badge.label}</span>
                        {rma.refundRequest?.voucherId?.voucherCode && (
                          <div className="wms-helper-text" style={{ marginTop: 4 }}>
                            PC: <strong>{rma.refundRequest.voucherId.voucherCode}</strong>
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className={`wms-btn wms-btn-sm ${rfStatus === 'PENDING_ACCOUNTANT' ? 'wms-btn-primary' : 'wms-btn-default'}`}
                          onClick={() => openDetailModal(rma)}
                        >
                          <Eye size={14} />
                          <span>{rfStatus === 'PENDING_ACCOUNTANT' ? 'Chi tiền & Đính kèm ảnh' : 'Xem chi tiết'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal Kế toán kiểm tra STK, đính kèm hình ảnh chuyển khoản & Xác nhận đã chi */}
      {selectedRma && (
        <div className="wms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="wms-modal-dialog wide" style={{ maxWidth: 720 }}>
            <div className="wms-modal-header">
              <h2 className="wms-modal-title">
                Xử lý Phiếu chi Hoàn tiền — {selectedRma.rmaCode}
              </h2>
              <button
                type="button"
                className="wms-btn wms-btn-default wms-btn-sm"
                onClick={() => setSelectedRma(null)}
              >
                <X size={16} />
                Đóng
              </button>
            </div>

            <div className="wms-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {modalError && (
                <div className="wms-feedback-banner error" role="alert">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={15} /> {modalError}
                  </span>
                </div>
              )}

              {/* Thông tin tài khoản & số tiền Seller đã gửi */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 8,
                  background: '#FAF7F2',
                  border: '1px solid #C8B9A6',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#8A6A46', marginBottom: 6 }}>
                    THÔNG TIN TÀI KHOẢN NHÂN VIÊN BÁN HÀNG ĐÃ NHẬP
                  </div>
                  <div style={{ fontSize: 13 }}>
                    Ngân hàng: <strong>{selectedRma.refundBanking?.bankName || '—'}</strong>
                  </div>
                  <div style={{ fontSize: 15, fontFamily: 'monospace', fontWeight: 700, color: '#141210', margin: '4px 0' }}>
                    STK: {selectedRma.refundBanking?.accountNumber || '—'}
                  </div>
                  <div style={{ fontSize: 13 }}>
                    Chủ TK: <strong>{selectedRma.refundBanking?.accountHolder || '—'}</strong>
                  </div>
                  <div style={{ fontSize: 12, color: '#574F46', marginTop: 4 }}>
                    Khách hàng: {selectedRma.customerId?.fullName || '—'} ({selectedRma.customerId?.phone || '—'})
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#8A6A46', marginBottom: 6 }}>
                    CHI TIẾT SỐ TIỀN CHI HOÀN
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span>Tổng giá trị hàng trả (100%):</span>
                    <strong>{formatVnd(selectedRma.financialAccounting?.returnedMerchandiseValue)}</strong>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 15,
                      fontWeight: 700,
                      color: '#B91C1C',
                      borderTop: '1px solid #C8B9A6',
                      marginTop: 6,
                      paddingTop: 6,
                    }}
                  >
                    <span>Số tiền cần chi hoàn:</span>
                    <span>{formatVnd(selectedRma.refundRequest?.requestedAmount)}</span>
                  </div>
                  {selectedRma.refundRequest?.requestNote && (
                    <div style={{ fontSize: 12, color: '#574F46', marginTop: 6 }}>
                      Ghi chú NV bán hàng: <em>{selectedRma.refundRequest.requestNote}</em>
                    </div>
                  )}
                </div>
              </div>

              {selectedRma.refundRequest?.status === 'PENDING_ACCOUNTANT' ? (
                <>
                  {!rejecting ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                        <div className="wms-field">
                          <label className="wms-label">Phương thức chi tiền</label>
                          <select
                            className="wms-select"
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value)}
                          >
                            <option value="BANK_TRANSFER">Chuyển khoản ngân hàng (UNC)</option>
                            <option value="CASH">Tiền mặt tại quỹ</option>
                          </select>
                        </div>
                        <div className="wms-field">
                          <label className="wms-label">Mã giao dịch / Số UNC (tùy chọn)</label>
                          <input
                            type="text"
                            className="wms-input"
                            placeholder="VD: FT26112988991..."
                            value={transactionReference}
                            onChange={(e) => setTransactionReference(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="wms-field">
                        <label className="wms-label">Ghi chú phiếu chi (tùy chọn)</label>
                        <input
                          type="text"
                          className="wms-input"
                          placeholder="VD: Đã chuyển khoản hoàn tiền khách hàng theo yêu cầu nhân viên bán hàng..."
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                        />
                      </div>

                      {/* File đính kèm hình ảnh chuyển khoản */}
                      <div className="wms-field">
                        <label className="wms-label">
                          Tệp đính kèm hình ảnh chuyển khoản (UNC / Biên lai){' '}
                          {paymentMethod === 'BANK_TRANSFER' && <span className="wms-required">*</span>}
                        </label>
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            padding: '14px 16px',
                            border: '2px dashed #C8B9A6',
                            borderRadius: 8,
                            background: '#FAF7F2',
                            cursor: 'pointer',
                            color: '#574F46',
                            fontWeight: 600,
                            fontSize: 13,
                          }}
                        >
                          <UploadCloud size={18} color="#8A6A46" />
                          <span>
                            {uploadingPhotos
                              ? 'Đang xử lý ảnh...'
                              : 'Chọn hình ảnh biên lai chuyển khoản (PNG, JPG - tối đa 10MB)'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            style={{ display: 'none' }}
                            onChange={handlePhotoUpload}
                            disabled={uploadingPhotos}
                          />
                        </label>

                        {supportingDocuments.length > 0 && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
                              gap: 10,
                              marginTop: 10,
                            }}
                          >
                            {supportingDocuments.map((doc, idx) => (
                              <div
                                key={idx}
                                style={{
                                  position: 'relative',
                                  border: '1px solid #C8B9A6',
                                  borderRadius: 6,
                                  overflow: 'hidden',
                                  background: '#FFFFFF',
                                }}
                              >
                                <img
                                  src={doc.url}
                                  alt={doc.name}
                                  style={{ width: '100%', height: 96, objectFit: 'cover', display: 'block' }}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSupportingDocuments((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  style={{
                                    position: 'absolute',
                                    top: 4,
                                    right: 4,
                                    background: 'rgba(185, 28, 28, 0.9)',
                                    color: '#fff',
                                    border: 'none',
                                    borderRadius: 4,
                                    padding: '3px 5px',
                                    cursor: 'pointer',
                                  }}
                                  title="Xóa ảnh"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="wms-field">
                      <label className="wms-label">
                        Lý do từ chối yêu cầu hoàn tiền <span className="wms-required">*</span>
                      </label>
                      <textarea
                        rows={3}
                        className="wms-input"
                        style={{ height: 'auto', padding: 10 }}
                        placeholder="VD: Số tài khoản không khớp tên chủ tài khoản, đề nghị nhân viên bán hàng xác minh lại với khách..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ImageIcon size={15} /> Chứng từ chuyển khoản đã đính kèm ({existingProofs.length})
                  </div>
                  {existingProofs.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                      {existingProofs.map((doc, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewDoc({ url: doc.url, name: doc.name || `Chung_tu_${idx + 1}.jpg` })}
                          style={{
                            border: '1px solid #C8B9A6',
                            borderRadius: 6,
                            overflow: 'hidden',
                            display: 'block',
                            padding: 0,
                            background: '#FFFFFF',
                            cursor: 'zoom-in',
                            width: '100%',
                          }}
                          title="Nhấn để xem ảnh phóng to"
                        >
                          <img
                            src={doc.url}
                            alt={doc.name || `Chứng từ ${idx + 1}`}
                            style={{ width: '100%', height: 130, objectFit: 'cover', display: 'block' }}
                          />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="wms-helper-text">Không có hình ảnh chứng từ đính kèm.</div>
                  )}
                </div>
              )}
            </div>

            <div className="wms-modal-footer">
              {selectedRma.refundRequest?.status === 'PENDING_ACCOUNTANT' ? (
                !rejecting ? (
                  <>
                    <button
                      type="button"
                      className="wms-btn wms-btn-danger"
                      onClick={() => {
                        setRejecting(true);
                        setModalError('');
                      }}
                      disabled={submitting}
                    >
                      <XCircle size={15} />
                      Từ chối
                    </button>
                    <button
                      type="button"
                      className="wms-btn wms-btn-primary"
                      onClick={handleConfirmPaid}
                      disabled={submitting || uploadingPhotos}
                    >
                      <CheckCircle2 size={15} />
                      {submitting ? 'Đang xác nhận...' : 'Xác nhận đã chi & Gửi NV bán hàng'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="wms-btn wms-btn-default"
                      onClick={() => {
                        setRejecting(false);
                        setModalError('');
                      }}
                      disabled={submitting}
                    >
                      Quay lại
                    </button>
                    <button
                      type="button"
                      className="wms-btn wms-btn-danger"
                      onClick={handleReject}
                      disabled={submitting}
                    >
                      {submitting ? 'Đang gửi...' : 'Xác nhận từ chối'}
                    </button>
                  </>
                )
              ) : (
                <button
                  type="button"
                  className="wms-btn wms-btn-default"
                  onClick={() => setSelectedRma(null)}
                >
                  Đóng
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {previewDoc && (
        <div
          className="wms-modal-backdrop"
          role="dialog"
          aria-modal="true"
          style={{ zIndex: 1100 }}
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="wms-modal-dialog wide"
            style={{ maxWidth: 780 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wms-modal-header">
              <h2 className="wms-modal-title" style={{ fontSize: 15 }}>
                {previewDoc.name || 'Ảnh chứng từ chuyển khoản'}
              </h2>
              <button
                type="button"
                className="wms-btn wms-btn-default wms-btn-sm"
                onClick={() => setPreviewDoc(null)}
              >
                <X size={16} />
                Đóng
              </button>
            </div>
            <div
              className="wms-modal-body"
              style={{ background: '#141210', textAlign: 'center', padding: 16 }}
            >
              <img
                src={previewDoc.url}
                alt={previewDoc.name || 'Chứng từ chuyển khoản'}
                style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain', borderRadius: 6 }}
              />
            </div>
            <div className="wms-modal-footer">
              <a
                href={previewDoc.url}
                download={previewDoc.name || 'chung-tu-chuyen-khoan.jpg'}
                className="wms-btn wms-btn-default wms-btn-sm"
              >
                Tải ảnh xuống
              </a>
              <button
                type="button"
                className="wms-btn wms-btn-primary wms-btn-sm"
                onClick={() => setPreviewDoc(null)}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
