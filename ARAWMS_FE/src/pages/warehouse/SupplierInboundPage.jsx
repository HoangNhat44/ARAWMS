/*
 * File: SupplierInboundPage.jsx
 * Mô tả: UC-063, UC-062, UC-061, UC-057, UC-051 - Trang nhập nguyên phụ liệu của Quản lý kho: xem yêu cầu nhập của kỹ thuật,
 * lập / xác nhận phiếu nhập, phân bổ kệ, in tem và xem yêu cầu trả vải thừa (giao diện theo ARA ATELIER Design System).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Package, RefreshCw, Plus, FileText, AlertCircle,
  CheckCircle2, Clock, XCircle, Search, Filter,
  Calendar, User, Box, TrendingUp, Archive
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { materialInboundService as api } from '../../services/materialInboundService';
import DirectMaterialReceiptModal from '../../components/warehouse/DirectMaterialReceiptModal';
import LegacyMaterialReceiptForm from '../../components/warehouse/LegacyMaterialReceiptForm';
import RemnantReturnReview from '../../components/warehouse/RemnantReturnReview';
import '../../styles/supplierInbound.css';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';
import { materialUnitLabel } from '../../utils/materialUnits';
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';

const statusConfig = {
  WAITING_RECEIPT: { label: 'Chờ nhập', color: '#9A5B06', bg: '#FEF0C7', border: '#F5B95F', icon: Clock },
  PARTIALLY_RECEIVED: { label: 'Đã nhập một phần', color: '#9A5B06', bg: '#FEF0C7', border: '#F5B95F', icon: Clock },
  DRAFT: { label: 'Bản nháp', color: '#6E5233', bg: '#EFE6DA', border: '#C8B9A6', icon: FileText },
  WAITING_QC: { label: 'Chờ kiểm tra', color: '#9A5B06', bg: '#FEF0C7', border: '#F5B95F', icon: AlertCircle },
  READY_TO_CONFIRM: { label: 'Chờ xác nhận', color: '#9A5B06', bg: '#FEF0C7', border: '#F5B95F', icon: Clock },
  COMPLETED: { label: 'Đã hoàn thiện', color: '#1E6B47', bg: '#E3F5EC', border: '#86CFA8', icon: CheckCircle2 },
  CANCELLED: { label: 'Đã hủy', color: '#A62626', bg: '#FCE4E4', border: '#EDA1A1', icon: XCircle }
};

// Định dạng số lượng theo kiểu Việt Nam
const amount = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });

// Nhãn màu hiển thị trạng thái yêu cầu / phiếu nhập
function StatusBadge({ status }) {
  const config = statusConfig[status] || statusConfig.DRAFT;
  const Icon = config.icon;
  return (
    <span
      className="wms-badge"
      style={{
        background: config.bg,
        color: config.color,
        border: `1px solid ${config.border}`,
        padding: '6px 10px',
        borderRadius: '6px',
        fontSize: '12px',
        fontWeight: '600',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px'
      }}
    >
      <Icon size={13} />
      {config.label}
    </span>
  );
}

/** Trang nhập nguyên phụ liệu của Quản lý kho. */
export default function SupplierInboundPage() {
  const [searchParams] = useSearchParams();
  const requestedId = searchParams.get('request');
  const openedRequestId = useRef('');
  const { user } = useAuth();
  const optionCacheKey = `arawms-material-receipt-options:${user.id}`;

  const [options, setOptions] = useState({ suppliers: [], materials: [], locations: [] });
  const [requests, setRequests] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [target, setTarget] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [expandedRequest, setExpandedRequest] = useState(null);

  // Tải dữ liệu chọn lựa
  useEffect(() => {
    api.options().then((result) => {
      setOptions(result.data);
      localStorage.setItem(optionCacheKey, JSON.stringify(result.data));
    }).catch((failure) => {
      try {
        const cached = JSON.parse(localStorage.getItem(optionCacheKey) || 'null');
        if (cached) setOptions(cached);
        else setError(failure.message);
      } catch { setError(failure.message); }
    });
  }, [optionCacheKey]);

  // Tải dữ liệu yêu cầu nhập và phiếu nhập
  // Tự tải lại khi role khác thay đổi dữ liệu liên quan (không cần reload trang)
  useRealtimeRefresh(['arawms-inbound-plan-realtime', 'arawms-material-inbound-realtime', 'arawms-remnant-return-realtime'], () => loadData());
  // UC-063 - Tải yêu cầu nhập của kỹ thuật và danh sách phiếu nhập
  const loadData = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [requestResult, receiptPages] = await Promise.all([
        api.technicianRequests(),
        (async () => {
          const all = [];
          for (let page = 1; ; page++) {
            const batch = (await api.receipts({ page })).data.receipts;
            all.push(...batch);
            if (batch.length < 100) break;
          }
          return all;
        })()
      ]);
      setRequests(requestResult.data.requests);
      setReceipts(receiptPages);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshKey]);

  // Tải lại khi kỹ thuật gửi hoặc cập nhật yêu cầu nhập.
  useEffect(() => {
    window.addEventListener('arawms-material-request-realtime', loadData);
    return () => window.removeEventListener('arawms-material-request-realtime', loadData);
  }, [loadData]);

  // Mở đúng luồng nhập nguyên phụ liệu được yêu cầu khi đi từ hàng đợi kỹ thuật dùng chung.
  useEffect(() => {
    if (!requestedId || openedRequestId.current === requestedId) return;
    const request = requests.find((item) => String(item._id) === requestedId);
    if (!request) return;
    openedRequestId.current = requestedId;
    if (['WAITING_RECEIPT', 'PARTIALLY_RECEIVED', 'DRAFT', 'WAITING_QC',
      'READY_TO_CONFIRM'].includes(request.status)) {
      setTarget({ kind: 'request', id: request._id, request });
    } else if (request.legacyCompleted) {
      setTarget({ kind: 'legacy', id: request._id });
    } else {
      const linked = receipts.filter((receipt) => String(receipt.inboundRequestId || '') === requestedId);
      if (linked.length === 1) setTarget({ kind: 'receipt', id: linked[0]._id });
      else setExpandedRequest(requestedId);
    }
  }, [requestedId, requests, receipts]);

  // Tính các chỉ số KPI
  const kpis = {
    totalRequests: requests.length,
    waitingReceipt: requests.filter(r => ['WAITING_RECEIPT', 'PARTIALLY_RECEIVED', 'DRAFT', 'WAITING_QC',
      'READY_TO_CONFIRM'].includes(r.status)).length,
    completed: requests.filter(r => r.status === 'COMPLETED').length,
    totalReceipts: receipts.length,
    pendingConfirm: receipts.filter(r => ['DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'].includes(r.status)).length
  };

  // Lọc danh sách yêu cầu
  const filteredRequests = requests.filter(request => {
    if (filterStatus && request.status !== filterStatus) return false;
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      return (
        request.ticketCode?.toLowerCase().includes(query) ||
        request.requestedByTechnicianId?.fullName?.toLowerCase().includes(query) ||
        request.requestLines?.some(line =>
          line.rawMaterialId?.materialName?.toLowerCase().includes(query)
        )
      );
    }
    return true;
  });

  return (
    <main className="supplier-inbound-page" style={PAGE_CONTAINER_STYLE}>
      {/* Đường dẫn điều hướng (breadcrumb) */}
      <nav className="product-breadcrumb" aria-label="Đường dẫn" style={{ marginBottom: '1rem' }}>
        <Link to="/">Trang chủ</Link>
        <span>/</span>
        <Link to="/warehouse/dashboard">Quản lý kho</Link>
        <span>/</span>
        <strong>Nhập kho nguyên phụ liệu</strong>
      </nav>

      <div className="wms-container">

        {/* TIÊU ĐỀ TRANG */}
        <section className="wms-page-header">
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                color: 'var(--ara-gold)',
                fontSize: '0.8rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                marginBottom: '0.25rem',
              }}
            >
              <Package size={15} /> KHO NGUYÊN PHỤ LIỆU / TIẾP NHẬN TỪ NCC
            </div>
            <h1 className="wms-page-title">Nhập kho Nguyên Phụ Liệu</h1>
            <p className="wms-page-subtitle">
              Quản lý yêu cầu nhập hàng từ kỹ thuật viên may và tiếp nhận nguyên phụ liệu từ nhà cung cấp
            </p>
          </div>
          <div className="wms-header-actions">
            <button
              className="wms-btn wms-btn-secondary"
              onClick={() => { loadData(); setRefreshKey(k => k + 1); }}
              disabled={busy}
            >
              <RefreshCw size={15} />
              {busy ? 'Đang tải...' : 'Làm mới'}
            </button>
          </div>
        </section>

        {/* DẢI CHỈ SỐ KPI */}
        <div className="wms-kpi-strip">
          <div className="wms-kpi-card">
            <div className="wms-kpi-icon" style={{ background: '#EFE6DA', color: '#8A6A46' }}>
              <FileText size={20} />
            </div>
            <div className="wms-kpi-info">
              <span className="wms-kpi-label">Tổng Yêu Cầu</span>
              <span className="wms-kpi-value">{kpis.totalRequests}</span>
            </div>
          </div>

          <div className="wms-kpi-card">
            <div className="wms-kpi-icon" style={{ background: '#FEF0C7', color: '#9A5B06' }}>
              <Clock size={20} />
            </div>
            <div className="wms-kpi-info">
              <span className="wms-kpi-label">Chờ Nhập Hàng</span>
              <span className="wms-kpi-value" style={{ color: '#9A5B06' }}>{kpis.waitingReceipt}</span>
            </div>
          </div>

          <div className="wms-kpi-card">
            <div className="wms-kpi-icon" style={{ background: '#E3F5EC', color: '#1E6B47' }}>
              <CheckCircle2 size={20} />
            </div>
            <div className="wms-kpi-info">
              <span className="wms-kpi-label">Đã Hoàn Thiện</span>
              <span className="wms-kpi-value" style={{ color: '#1E6B47' }}>{kpis.completed}</span>
            </div>
          </div>

          <div className="wms-kpi-card">
            <div className="wms-kpi-icon" style={{ background: '#EFE6DA', color: '#8A6A46' }}>
              <Package size={20} />
            </div>
            <div className="wms-kpi-info">
              <span className="wms-kpi-label">Tổng Phiếu Nhập</span>
              <span className="wms-kpi-value">{kpis.totalReceipts}</span>
            </div>
          </div>

          <div className="wms-kpi-card">
            <div className="wms-kpi-icon" style={{ background: '#FEF0C7', color: '#9A5B06' }}>
              <TrendingUp size={20} />
            </div>
            <div className="wms-kpi-info">
              <span className="wms-kpi-label">Chờ Xác Nhận</span>
              <span className="wms-kpi-value" style={{ color: '#9A5B06' }}>{kpis.pendingConfirm}</span>
            </div>
          </div>
        </div>

        {/* BỘ LỌC & TÌM KIẾM */}
        <div className="wms-toolbar">
          <div className="wms-search-box">
            <Search size={16} />
            <input
              type="text"
              placeholder="Tìm theo mã yêu cầu, kỹ thuật viên, nguyên phụ liệu..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="wms-search-input"
            />
          </div>

          <select
            className="wms-filter-select"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="READY_TO_CONFIRM">Chờ xác nhận</option>
            <option value="WAITING_RECEIPT">Chờ nhập</option>
            <option value="PARTIALLY_RECEIVED">Đã nhập một phần</option>
            <option value="COMPLETED">Đã hoàn thiện</option>
            <option value="CANCELLED">Đã hủy</option>
          </select>
        </div>

        {/* THÔNG BÁO LỖI */}
        {error && (
          <div className="wms-alert wms-alert-error" role="alert">
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        {/* BẢNG YÊU CẦU NHẬP (UC-063) */}
        <div className="wms-card wms-table-card">
          <div className="wms-card-header">
            <h2 className="wms-card-title">Danh Sách Yêu Cầu Nhập Kho</h2>
          </div>

          <div className="wms-table-scroll no-horizontal-scroll" style={{ width: '100%', maxWidth: '100%', overflowX: 'auto' }}>
            <table className="wms-table wms-table-responsive-fit" style={{ width: '100%', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: '12%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '32%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '20%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Mã Yêu Cầu</th>
                  <th>Kỹ Thuật Viên</th>
                  <th>Nguyên Phụ Liệu Cần Nhận</th>
                  <th>Trạng Thái</th>
                  <th>Nguồn</th>
                  <th style={{ textAlign: 'center' }}>Thao Tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((request) => {
                  const linkedReceipts = receipts.filter(r =>
                    String(r.inboundRequestId || '') === String(request._id)
                  );
                  const isExpanded = expandedRequest === request._id;

                  return (
                    <tr key={request._id}>
                      <td style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontWeight: '700', color: '#141210', whiteSpace: 'nowrap' }}>
                        {request.ticketCode}
                        {request.legacyCompleted && (
                          <div style={{ fontSize: '11px', color: '#786E63', marginTop: '4px' }}>
                            Phiếu lịch sử
                          </div>
                        )}
                      </td>
                      <td style={{ wordWrap: 'break-word', overflowWrap: 'break-word' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '50%',
                            background: '#EFE6DA',
                            color: '#8A6A46',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '12px',
                            fontWeight: '700'
                          }}>
                            <User size={14} />
                          </div>
                          <span style={{ fontSize: '13px', color: '#26221E' }}>
                            {request.requestedByTechnicianId?.fullName || '—'}
                          </span>
                        </div>
                      </td>
                      <td style={{ wordWrap: 'break-word', overflowWrap: 'break-word', whiteSpace: 'normal' }}>
                        {request.requestLines.map((line, idx) => (
                          <div key={idx} style={{ marginBottom: '6px', fontSize: '12.5px', lineHeight: '1.4' }}>
                            <strong style={{ color: '#141210' }}>
                              {line.rawMaterialId?.materialName || 'Vật tư không còn'}
                            </strong>
                            <span style={{ color: '#574F46', marginLeft: '6px' }}>
                              {amount(line.receivedQty)} / {amount(line.requestedQty)} {materialUnitLabel(line.rawMaterialId?.unit)}
                            </span>
                          </div>
                        ))}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <StatusBadge status={request.status} />
                      </td>
                      <td style={{ fontSize: '12px', color: '#574F46', whiteSpace: 'nowrap' }}>
                        {request.ticketType === 'INBOUND_FROM_PLAN' ? 'Kế hoạch' :
                         request.ticketType === 'INBOUND_FROM_REMNANT' ? 'Tồn vải' : 'Trực tiếp'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                          {/* Phiếu nhập cũ chưa có phiếu xác nhận có thể được xử lý bằng một phiếu nhập mới liên kết. */}
                          {['WAITING_RECEIPT', 'PARTIALLY_RECEIVED', 'DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'].includes(request.status) && (
                            <button
                              className="wms-btn wms-btn-sm wms-btn-primary"
                              onClick={() => setTarget({ kind: 'request', id: request._id, request })}
                            >
                              <Plus size={13} />
                              Nhập hàng
                            </button>
                          )}

                          {/* Phiếu đã hoàn tất hoặc đã hủy vẫn được mở để xem lại. */}
                          {['COMPLETED', 'CANCELLED'].includes(request.status) && (
                            <button
                              className="wms-btn wms-btn-sm wms-btn-secondary"
                              onClick={() => {
                                if (request.legacyCompleted) {
                                  // Phiếu cũ: mở form phiếu cũ
                                  setTarget({ kind: 'legacy', id: request._id });
                                } else if (linkedReceipts.length === 1) {
                                  // Chỉ có một phiếu nhập: mở trực tiếp
                                  setTarget({ kind: 'receipt', id: linkedReceipts[0]._id });
                                } else if (linkedReceipts.length > 1) {
                                  // Nhiều phiếu nhập: mở / thu gọn danh sách
                                  setExpandedRequest(isExpanded ? null : request._id);
                                }
                              }}
                            >
                              <FileText size={13} />
                              Xem phiếu
                            </button>
                          )}

                          {/* Hiển thị số lượng phiếu nhập khi có nhiều phiếu */}
                          {linkedReceipts.length > 1 && !isExpanded && (
                            <span style={{
                              fontSize: '11px',
                              color: '#8A6A46',
                              background: '#EFE6DA',
                              padding: '4px 8px',
                              borderRadius: '4px',
                              fontWeight: '600'
                            }}>
                              {linkedReceipts.length} phiếu
                            </span>
                          )}
                        </div>

                        {/* Danh sách phiếu nhập được mở rộng */}
                        {isExpanded && linkedReceipts.length > 0 && (
                          <div style={{
                            marginTop: '10px',
                            padding: '10px',
                            background: '#FAF7F2',
                            borderRadius: '6px',
                            border: '1px solid #E3D9CD'
                          }}>
                            <div style={{
                              fontSize: '11px',
                              color: '#786E63',
                              marginBottom: '8px',
                              fontWeight: '600'
                            }}>
                              Các phiếu nhập liên quan:
                            </div>
                            {linkedReceipts.map(receipt => (
                              <button
                                key={receipt._id}
                                className="wms-btn wms-btn-xs"
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  width: '100%',
                                  marginBottom: '4px',
                                  padding: '6px 8px',
                                  textAlign: 'left',
                                  background: '#FFFFFF',
                                  border: '1px solid #E3D9CD'
                                }}
                                onClick={() => setTarget({ kind: 'receipt', id: receipt._id })}
                              >
                                <span style={{
                                  fontFamily: 'ui-monospace, Consolas, monospace',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                  color: '#141210'
                                }}>
                                  {receipt.ticketCode}
                                </span>
                                <StatusBadge status={receipt.status} />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {!busy && filteredRequests.length === 0 && (
            <div className="wms-empty-state">
              <Archive size={48} style={{ color: '#C8B9A6' }} />
              <p>Chưa có yêu cầu nhập kho nào.</p>
            </div>
          )}
        </div>

        {/* BẢNG PHIẾU NHẬP (UC-062, UC-063) */}
        <div className="wms-card wms-table-card">
          <div className="wms-card-header">
            <h2 className="wms-card-title">Phiếu Nhập Nguyên Phụ Liệu</h2>
          </div>

          <div className="wms-table-scroll no-horizontal-scroll" style={{ width: '100%', maxWidth: '100%', overflowX: 'auto' }}>
            <table className="wms-table wms-table-responsive-fit" style={{ width: '100%', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: '15%' }} />
                <col style={{ width: '40%' }} />
                <col style={{ width: '15%' }} />
                <col style={{ width: '15%' }} />
                <col style={{ width: '15%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Mã Phiếu</th>
                  <th>Nguyên Phụ Liệu</th>
                  <th>Trạng Thái</th>
                  <th>Ngày Tạo</th>
                  <th style={{ textAlign: 'center' }}>Thao Tác</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((receipt) => (
                  <tr key={receipt._id}>
                    <td style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontWeight: '700', color: '#141210', whiteSpace: 'nowrap' }}>
                      {receipt.ticketCode}
                    </td>
                    <td style={{ wordWrap: 'break-word', overflowWrap: 'break-word', whiteSpace: 'normal' }}>
                      {receipt.receiptLines?.map((line, idx) => (
                        <div key={idx} style={{ marginBottom: '6px', fontSize: '12.5px', lineHeight: '1.4' }}>
                          <strong style={{ color: '#141210' }}>
                            {line.rawMaterialId?.materialName || 'Vật tư không còn'}
                          </strong>
                          <span style={{ color: '#574F46', marginLeft: '6px' }}>
                            {amount(line.acceptedQty)} {materialUnitLabel(line.rawMaterialId?.unit)}
                          </span>
                        </div>
                      ))}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <StatusBadge status={receipt.status} />
                    </td>
                    <td style={{ fontSize: '12.5px', color: '#574F46', whiteSpace: 'nowrap' }}>
                      {receipt.createdAt ? new Date(receipt.createdAt).toLocaleDateString('vi-VN') : '—'}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        className="wms-btn wms-btn-sm wms-btn-secondary"
                        onClick={() => setTarget({ kind: 'receipt', id: receipt._id })}
                      >
                        <FileText size={13} />
                        {['COMPLETED', 'CANCELLED'].includes(receipt.status) ? 'Xem' : 'Tiếp tục'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!busy && receipts.length === 0 && (
            <div className="wms-empty-state">
              <Package size={48} style={{ color: '#C8B9A6' }} />
              <p>Chưa có phiếu nhập nào.</p>
            </div>
          )}
        </div>

        {/* YÊU CẦU TRẢ VẢI THỪA (UC-051) */}
        <RemnantReturnReview locations={options.locations} />

      </div>

      {/* CÁC HỘP THOẠI */}
      {target?.kind === 'legacy' && (
        <LegacyMaterialReceiptForm
          key={target.id}
          id={target.id}
          options={options}
          onClose={() => setTarget(null)}
          onChanged={() => setRefreshKey(k => k + 1)}
        />
      )}

      {target && target.kind !== 'legacy' && (
        <DirectMaterialReceiptModal
          key={`${target.kind}:${target.id}`}
          target={target}
          options={options}
          user={user}
          onClose={() => setTarget(null)}
          onChanged={() => setRefreshKey(k => k + 1)}
          onMaterialCreated={(material) =>
            setOptions(current => ({
              ...current,
              materials: [...current.materials, { ...material, _id: material._id || material.id }]
            }))
          }
        />
      )}
    </main>
  );
}
