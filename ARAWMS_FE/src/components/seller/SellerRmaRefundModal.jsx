/*
 * File: SellerRmaRefundModal.jsx
 * Role: SELLER (Nhân viên bán hàng / CSKH)
 * Description:
 *   - Hiển thị trạng thái hoàn tiền 100% của phiếu trả hàng (RMA).
 *   - Khi Kế toán xác nhận thanh toán xong: hiển thị mã phiếu chi, thời gian thanh toán và hình ảnh chuyển khoản đính kèm.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Modal, Button, Badge, Alert, Spinner, Card } from 'react-bootstrap';
import { sellerService } from '../../services/sellerService';
import { Icon, formatVnd } from './SellerUi';

const REFUND_STATUS_BADGE = {
  NONE: { label: 'Chưa gửi Kế toán', bg: 'secondary' },
  PENDING_ACCOUNTANT: { label: 'Đã gửi Kế toán — Chờ chi hoàn tiền', bg: 'warning', text: 'dark' },
  APPROVED: { label: 'Kế toán đã xác nhận thanh toán', bg: 'success' },
  REJECTED: { label: 'Kế toán đã từ chối', bg: 'danger' },
};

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

const SellerRmaRefundModal = ({ isOpen, rmaId, onClose }) => {
  const [rma, setRma] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);
  const [error, setError] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);

  const loadRma = useCallback(async () => {
    if (!rmaId) return;
    try {
      setLoading(true);
      setHasFetched(false);
      setError('');
      const res = await sellerService.getRmaById(rmaId);
      setRma(res?.data || res || null);
    } catch (err) {
      setRma(null);
      setError(err?.message || 'Không thể tải thông tin phiếu trả hàng.');
    } finally {
      setLoading(false);
      setHasFetched(true);
    }
  }, [rmaId]);

  useEffect(() => {
    if (isOpen && rmaId) {
      loadRma();
    } else if (!isOpen) {
      setRma(null);
      setError('');
      setHasFetched(false);
      setPreviewDoc(null);
    }
  }, [isOpen, rmaId, loadRma]);

  if (!isOpen) return null;

  const isExchange = rma?.returnType === 'EXCHANGE_PRODUCT';
  const isWaitingFetch = loading || (!hasFetched && !error);
  const productValue = Number(rma?.financialAccounting?.returnedMerchandiseValue || 0);
  const exchangeDiff = Number(rma?.financialAccounting?.exchangePriceVarianceAmount || 0);
  const refundStatus = rma?.refundRequest?.status || 'NONE';
  const refundStatusMeta = isExchange && refundStatus === 'NONE'
    ? { label: 'Đơn đổi hàng — không hoàn tiền mặt', bg: 'info', text: 'dark' }
    : (REFUND_STATUS_BADGE[refundStatus] || REFUND_STATUS_BADGE.NONE);

  const proofDocs =
    (rma?.refundRequest?.supportingDocuments?.length > 0
      ? rma.refundRequest.supportingDocuments
      : rma?.refundRequest?.voucherId?.supportingDocuments) || [];

  return (
    <>
    <Modal show={isOpen} onHide={onClose} size="lg" centered scrollable>
      <Modal.Header closeButton style={{ backgroundColor: '#FFFFFF', borderBottom: '1px solid #C8B9A6' }}>
        <Modal.Title as="h6" className="fw-bold d-flex align-items-center gap-2">
          <Icon name="cash-coin" />
          Chi tiết Hoàn tiền Trả hàng {rma?.rmaCode ? `— ${rma.rmaCode}` : ''}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body style={{ backgroundColor: '#F3EDE4', padding: '1rem' }}>
        {isWaitingFetch ? (
          <div className="text-center py-5">
            <Spinner animation="border" size="sm" className="me-2" />
            Đang tải thông tin phiếu trả hàng...
          </div>
        ) : !rma ? (
          <Alert variant="warning" className="mb-0" data-no-toast="true">
            {error || 'Không tìm thấy dữ liệu phiếu trả hàng.'}
          </Alert>
        ) : (
          <div className="d-flex flex-column gap-3 small">
            {error && <Alert variant="danger" className="py-2 mb-0">{error}</Alert>}

            <Card body className="border shadow-sm bg-white">
              <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                <div>
                  <div className="fw-bold fs-6 font-monospace">{rma.rmaCode}</div>
                  <div className="text-muted">
                    Đơn gốc: <strong className="text-dark">{rma.originalOrderId?.orderCode || '—'}</strong> · Khách hàng:{' '}
                    <strong className="text-dark">{rma.customerId?.fullName || '—'}</strong> ({rma.customerId?.phone || '—'})
                  </div>
                </div>
                <Badge bg={refundStatusMeta.bg} text={refundStatusMeta.text}>
                  {refundStatusMeta.label}
                </Badge>
              </div>

              <div className="p-2 rounded bg-light border">
                {isExchange ? (
                  <>
                    <div className="fw-semibold text-dark mb-1">Thông tin đổi hàng:</div>
                    <div>
                      Giá trị hàng gửi về: <strong>{formatVnd(productValue)}</strong>
                      {exchangeDiff > 0 && (
                        <> · Chênh lệch khách trả thêm: <strong className="text-primary">{formatVnd(exchangeDiff)}</strong></>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="fw-semibold text-dark mb-1">Thông tin tài khoản nhận hoàn tiền:</div>
                    <div>
                      Ngân hàng: <strong>{rma.refundBanking?.bankName || '—'}</strong> · STK:{' '}
                      <strong className="font-monospace">{rma.refundBanking?.accountNumber || '—'}</strong> · Chủ TK:{' '}
                      <strong>{rma.refundBanking?.accountHolder || '—'}</strong>
                    </div>
                  </>
                )}
                {rma.reasonDescription && (
                  <div className="text-muted mt-1">Lý do hoàn trả: {rma.reasonDescription}</div>
                )}
              </div>

              {rma.warehouseInspection?.unboxingVideoUrl && (
                <div className="p-2 mt-2 rounded bg-light border d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <div className="text-truncate" style={{ maxWidth: '72%' }}>
                    <div className="fw-semibold text-dark d-flex align-items-center gap-1">
                      <Icon name="camera-video" className="text-primary" />
                      Video mở hàng kiểm định (KCS):
                    </div>
                    <a
                      href={rma.warehouseInspection.unboxingVideoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary text-break"
                    >
                      {rma.warehouseInspection.unboxingVideoUrl}
                    </a>
                    {rma.warehouseInspection.inspectedAt && (
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                        Kiểm định lúc: {formatDateTime(rma.warehouseInspection.inspectedAt)}
                      </div>
                    )}
                  </div>
                  <a
                    href={rma.warehouseInspection.unboxingVideoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-1"
                  >
                    <Icon name="play-circle" />
                    Xem video
                  </a>
                </div>
              )}
            </Card>

            {refundStatus === 'PENDING_ACCOUNTANT' && (
              <Card body className="border shadow-sm bg-white">
                <div className="d-flex justify-content-between fw-bold text-dark">
                  <span>Số tiền chờ Kế toán chi hoàn (100% giá trị sản phẩm):</span>
                  <span className="text-primary fs-6">
                    {formatVnd(rma.refundRequest?.requestedAmount || productValue)}
                  </span>
                </div>
                <div className="text-muted mt-1">
                  Gửi lúc: {formatDateTime(rma.refundRequest?.requestedAt || rma.createdAt)}
                </div>
              </Card>
            )}

            {refundStatus === 'REJECTED' && rma.refundRequest?.rejectReason && (
              <Alert variant="danger" className="mb-0">
                <strong>Kế toán đã từ chối:</strong> {rma.refundRequest.rejectReason}
              </Alert>
            )}

            {refundStatus === 'APPROVED' && (
              <Card body className="border shadow-sm bg-white">
                <div className="fw-bold text-success mb-2 d-flex align-items-center gap-1">
                  <Icon name="check-circle-fill" /> Kế toán đã xác nhận thanh toán hoàn tiền
                </div>
                <div className="d-flex justify-content-between text-muted">
                  <span>Mã phiếu chi:</span>
                  <strong className="font-monospace text-dark">
                    {rma.refundRequest?.voucherId?.voucherCode || '—'}
                  </strong>
                </div>
                <div className="d-flex justify-content-between text-muted">
                  <span>Số tiền đã chi hoàn (100%):</span>
                  <strong className="text-success fs-6">
                    {formatVnd(rma.refundRequest?.requestedAmount || rma.refundRequest?.voucherId?.amount || productValue)}
                  </strong>
                </div>
                <div className="d-flex justify-content-between text-muted">
                  <span>Thời gian xác nhận:</span>
                  <strong>{formatDateTime(rma.refundRequest?.reviewedAt)}</strong>
                </div>
                {rma.refundRequest?.voucherId?.transactionReference && (
                  <div className="d-flex justify-content-between text-muted">
                    <span>Mã giao dịch ngân hàng:</span>
                    <strong className="font-monospace">
                      {rma.refundRequest.voucherId.transactionReference}
                    </strong>
                  </div>
                )}

                <div className="mt-3 pt-2 border-top">
                  <div className="fw-semibold text-dark mb-2">
                    Hình ảnh chứng từ chuyển khoản đính kèm ({proofDocs.length})
                  </div>
                  {proofDocs.length > 0 ? (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
                        gap: 10,
                      }}
                    >
                      {proofDocs.map((doc, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewDoc({ url: doc.url, name: doc.name || `Chung_tu_chuyen_khoan_${idx + 1}.jpg` })}
                          className="border rounded overflow-hidden d-block bg-light p-0 text-start"
                          style={{ cursor: 'zoom-in', width: '100%' }}
                          title="Nhấn để xem ảnh phóng to"
                        >
                          <img
                            src={doc.url}
                            alt={doc.name || `Chứng từ chuyển khoản ${idx + 1}`}
                            style={{ width: '100%', height: 150, objectFit: 'cover', display: 'block' }}
                          />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="text-muted fst-italic">Kế toán chưa đính kèm hình ảnh chuyển khoản.</div>
                  )}
                </div>
              </Card>
            )}
          </div>
        )}
      </Modal.Body>

      <Modal.Footer style={{ backgroundColor: '#FFFFFF' }}>
        <Button variant="secondary" size="sm" onClick={onClose}>
          Đóng
        </Button>
      </Modal.Footer>
    </Modal>

    {/* Lightbox phóng to ảnh chứng từ chuyển khoản (hỗ trợ cả ảnh base64 data URL) */}
    <Modal
      show={Boolean(previewDoc)}
      onHide={() => setPreviewDoc(null)}
      size="lg"
      centered
      style={{ zIndex: 1080 }}
    >
      <Modal.Header closeButton style={{ backgroundColor: '#FFFFFF', borderBottom: '1px solid #C8B9A6' }}>
        <Modal.Title as="h6" className="fw-bold mb-0 text-truncate">
          {previewDoc?.name || 'Ảnh chứng từ chuyển khoản'}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body className="text-center p-3" style={{ backgroundColor: '#141210' }}>
        {previewDoc?.url && (
          <img
            src={previewDoc.url}
            alt={previewDoc.name || 'Chứng từ chuyển khoản'}
            style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain', borderRadius: 6 }}
          />
        )}
      </Modal.Body>
      <Modal.Footer style={{ backgroundColor: '#FFFFFF' }}>
        {previewDoc?.url && (
          <a
            href={previewDoc.url}
            download={previewDoc.name || 'chung-tu-chuyen-khoan.jpg'}
            className="btn btn-outline-primary btn-sm"
          >
            Tải ảnh xuống
          </a>
        )}
        <Button variant="secondary" size="sm" onClick={() => setPreviewDoc(null)}>
          Đóng
        </Button>
      </Modal.Footer>
    </Modal>
    </>
  );
};

export default SellerRmaRefundModal;
