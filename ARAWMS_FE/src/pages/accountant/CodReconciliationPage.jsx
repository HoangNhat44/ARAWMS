import React, { useEffect, useState, useMemo } from 'react';
import {
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  X,
  Sparkles,
  FileText,
  AlertCircle,
} from 'lucide-react';
import accountantProcurementApi from '../../services/accountantProcurementApi.js';
import './codReconciliation.css';

// Định dạng số tiền sang đơn vị ₫ theo chuẩn Việt Nam
const formatVnd = (val) => `${Number(val || 0).toLocaleString('vi-VN')} ₫`;

const RECON_STATUS_MAP = {
  UNRECONCILED: {
    label: 'Chưa đối soát',
    cls: 'wms-status-pending',
    icon: Clock,
  },
  MATCHED: {
    label: 'Khớp 100%',
    cls: 'wms-status-completed',
    icon: CheckCircle2,
  },
  RED_FLAG_DISCREPANCY: {
    label: 'Cờ đỏ sai lệch',
    cls: 'wms-status-rejected',
    icon: ShieldAlert,
  },
  DISPUTING: {
    label: 'Đang khiếu nại',
    cls: 'wms-status-processing',
    icon: AlertTriangle,
  },
  RESOLVED: {
    label: 'Đã giải quyết',
    cls: 'wms-status-available',
    icon: CheckCircle2,
  },
};

const CodReconciliationPage = () => {
  const [orders, setOrders] = useState([]);
  const [summary, setSummary] = useState({
    totalOrders: 0,
    totalExpectedCod: 0,
    reconciledCount: 0,
    unreconciledCount: 0,
    redFlagCount: 0,
  });

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [shippingStatusFilter, setShippingStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('NEWEST'); // 'NEWEST' | 'OLDEST' | 'AMOUNT_DESC'
  const [activeTab, setActiveTab] = useState('ORDERS_LIST'); // ORDERS_LIST | RED_FLAGS

  // Modal Xác nhận đã xử lý sai lệch (Custom Note)
  const [resolveModalItem, setResolveModalItem] = useState(null);
  const [resolveReason, setResolveReason] = useState('');
  const [resolvedFaultParty, setResolvedFaultParty] = useState('ARA_STORE'); // ARA_STORE | CARRIER_GHN
  const [submittingResolve, setSubmittingResolve] = useState(false);

  // Danh sách Red Flags
  const [redFlagsList, setRedFlagsList] = useState([]);

  // Danh sách đơn hàng sắp xếp theo thứ tự (mặc định Mới nhất -> Cũ nhất)
  const sortedOrders = useMemo(() => {
    return [...orders].sort((a, b) => {
      if (sortBy === 'OLDEST') {
        return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
      }
      if (sortBy === 'AMOUNT_DESC') {
        return Number(b.financialSummary?.expectedCodAmount || 0) - Number(a.financialSummary?.expectedCodAmount || 0);
      }
      // NEWEST: Mới nhất trước (Mới → Cũ)
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  }, [orders, sortBy]);

  // Danh sách cờ đỏ lệch COD sắp xếp theo thứ tự (mặc định Mới nhất -> Cũ nhất)
  const sortedRedFlags = useMemo(() => {
    return [...redFlagsList].sort((a, b) => {
      if (sortBy === 'OLDEST') {
        return new Date(a.discrepancyFlaggedAt || a.createdAt || 0) - new Date(b.discrepancyFlaggedAt || b.createdAt || 0);
      }
      if (sortBy === 'AMOUNT_DESC') {
        return Math.abs(Number(b.varianceAmount || b.discrepancyAmount || 0)) - Math.abs(Number(a.varianceAmount || a.discrepancyAmount || 0));
      }
      // NEWEST: Mới nhất trước (Mới → Cũ)
      return new Date(b.discrepancyFlaggedAt || b.createdAt || 0) - new Date(a.discrepancyFlaggedAt || a.createdAt || 0);
    });
  }, [redFlagsList, sortBy]);

  // [UC-115, UC-119] Tải danh sách đơn COD đối soát và danh sách cờ đỏ/tranh chấp hãng vận chuyển
  const loadData = async () => {
    try {
      setLoading(true);
      const res = await accountantProcurementApi.getCodOrders({
        status: statusFilter,
        shippingStatus: shippingStatusFilter,
        search: searchQuery,
      });

      if (res) {
        setOrders(res.orders || []);
        setSummary(res.summary || {});
      }

      const flags = await accountantProcurementApi.getCodRedFlags();
      setRedFlagsList(flags || []);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Không thể tải danh sách đơn hàng đối soát COD.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter, shippingStatusFilter]);

  // Debounced Search
  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Nút 1: Thực thi Đối soát Tự động qua API GHN
  // [UC-115] Execute Carrier COD Reconciliation - Nhấn nút thực thi đối soát COD tự động qua API GHN
  const handleSyncGhn = async () => {
    try {
      setSyncing(true);
      setFeedback(null);
      const res = await accountantProcurementApi.syncGhnCod({});
      setFeedback({
        type: 'success',
        text: res.message || 'Đối soát tự động qua API GHN thành công!',
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Lỗi khi đồng bộ đối soát với cổng GHN.',
      });
    } finally {
      setSyncing(false);
    }
  };

  // Nút 2: Khởi tạo 5 đơn hàng mẫu (4 đơn tiền mặt + 1 chuyển khoản) để kiểm chứng
  // [UC-115] Khởi tạo 5 đơn hàng mẫu (4 COD + 1 chuyển khoản) phục vụ kiểm thử luồng đối soát GHN
  const handleSeedSample = async () => {
    try {
      setSeeding(true);
      setFeedback(null);
      const res = await accountantProcurementApi.seedSampleCodOrders();
      setFeedback({
        type: 'success',
        text: res.message,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Không thể khởi tạo đơn mẫu.',
      });
    } finally {
      setSeeding(false);
    }
  };

  // Mở modal nhập lý do và chọn nguyên nhân sai lệch
  const handleOpenResolveModal = (item) => {
    setResolveModalItem(item);

    let initialParty = 'ARA_STORE';
    if (item.resolvedFaultParty && item.resolvedFaultParty !== 'NONE') {
      initialParty = item.resolvedFaultParty;
    }
    setResolvedFaultParty(initialParty);

    if (item.redFlagStatus === 'RESOLVED_ADJUSTED' && item.investigationNote) {
      setResolveReason(item.investigationNote);
    } else if (item.carrierProposedFaultParty === 'CARRIER_GHN') {
      setResolveReason(
        'Bưu cục GHN xác nhận bưu tá thu thiếu tiền của khách, GHN chấp thuận bồi hoàn chênh lệch vào kỳ thanh toán COD kế tiếp.'
      );
    } else if (item.carrierProposedFaultParty === 'ARA_STORE') {
      setResolveReason(
        'Shop xác nhận có thỏa thuận giảm giá/chiết khấu trực tiếp cho khách, hạch toán công nợ theo số tiền GHN thực thu.'
      );
    } else {
      setResolveReason('');
    }
  };

  // Xác nhận lưu lý do và phương án hạch toán công nợ
  // [UC-118] Gửi xác nhận chốt xử lý sai lệch COD (RESOLVED_ADJUSTED) lên backend và tải lại danh sách
  const handleConfirmResolveSubmit = async (e) => {
    e.preventDefault();
    if (!resolveModalItem) return;
    if (!resolvedFaultParty) {
      alert('Vui lòng chọn nguồn gốc sai lệch (Lệch do ARA Store hoặc do GHN).');
      return;
    }
    if (!resolveReason.trim()) {
      alert('Vui lòng nhập lý do / phương án xử lý chi tiết.');
      return;
    }

    try {
      setSubmittingResolve(true);
      await accountantProcurementApi.resolveCodDispute(resolveModalItem._id, {
        redFlagStatus: 'RESOLVED_ADJUSTED',
        resolvedFaultParty,
        investigationNote: resolveReason.trim(),
      });

      const partyLabel =
        resolvedFaultParty === 'ARA_STORE'
          ? 'Lệch do ARA Store (Công nợ tính theo GHN)'
          : 'Lệch do GHN (Công nợ tính theo ARA)';

      setFeedback({
        type: 'success',
        text: `Đã xử lý xong sai lệch cho đơn [${resolveModalItem.orderCode}] — ${partyLabel}!`,
      });
      setResolveModalItem(null);
      setResolveReason('');
      await loadData();
    } catch (err) {
      alert(err.response?.data?.message || 'Không thể cập nhật trạng thái.');
    } finally {
      setSubmittingResolve(false);
    }
  };

  return (
    <div className="ara-cod-page">
      {/* 1. PAGE HEADER ĐỒNG BỘ WMS */}
      <section className="wms-page-header">
        <div>
          <h1 className="wms-page-title">
            Đối soát COD Tự động qua API Vận chuyển
          </h1>
        </div>

        <div className="wms-row-actions ara-cod-header-actions">
          <button
            type="button"
            className="wms-btn wms-btn-default"
            onClick={handleSeedSample}
            disabled={seeding || syncing}
            title="Tạo nhanh 6 đơn mẫu (3 đơn giao thành công, 1 đơn hoàn hàng, 1 đơn chuyển khoản, 1 đơn đang giao) để kiểm chứng tự động hóa"
          >
            <Sparkles size={16} />
            {seeding ? 'Đang tạo mẫu...' : 'Tạo 6 đơn mẫu'}
          </button>

          <button
            type="button"
            className="wms-btn wms-btn-primary"
            onClick={handleSyncGhn}
            disabled={syncing || seeding}
          >
            <RefreshCw size={16} className={syncing ? 'wms-spin' : ''} />
            {syncing ? 'Đang gọi API GHN đối soát...' : 'Thực thi Đối soát Tự động (API GHN)'}
          </button>
        </div>
      </section>

      {/* 2. FEEDBACK BANNER ĐỒNG BỘ */}
      {feedback && (
        <div className={`wms-feedback-banner ${feedback.type}`} role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {feedback.type === 'error' ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            className="wms-btn wms-btn-default wms-btn-sm"
            onClick={() => setFeedback(null)}
          >
            Đóng
          </button>
        </div>
      )}

      {/* 3. KPI SUMMARY STRIP CHUẨN KẾ TOÁN */}
      <section className="ara-cod-kpi-grid" aria-label="Thống kê đối soát COD">
        <div className="wms-kpi-card">
          <span className="wms-kpi-label">Tổng tiền COD Dự kiến</span>
          <span className="wms-kpi-value">{formatVnd(summary.totalExpectedCod)}</span>
          <span className="wms-kpi-meta">Áp dụng cho {summary.totalOrders} đơn hàng tiền mặt</span>
        </div>

        <div className="wms-kpi-card">
          <span className="wms-kpi-label">Đơn Khớp tiền 100%</span>
          <span className="wms-kpi-value" style={{ color: 'var(--wms-success)' }}>
            {summary.reconciledCount} đơn
          </span>
          <span className="wms-kpi-meta">Số tiền thực thu khớp đúng từng đồng</span>
        </div>

        <div className="wms-kpi-card">
          <span className="wms-kpi-label">Cờ đỏ Sai lệch</span>
          <span className="wms-kpi-value" style={{ color: 'var(--wms-danger)' }}>
            {summary.redFlagCount} đơn
          </span>
          <span className="wms-kpi-meta">Lệch tiền thu hộ hoặc sự cố giao vận</span>
        </div>

        <div className="wms-kpi-card">
          <span className="wms-kpi-label">Chờ đối soát / Đang giao</span>
          <span className="wms-kpi-value" style={{ color: 'var(--wms-secondary)' }}>
            {summary.unreconciledCount} đơn
          </span>
          <span className="wms-kpi-meta">Đơn đang giao hoặc chưa chốt kỳ</span>
        </div>
      </section>

      {/* 4. TABS BAR CHUẨN WMS */}
      <div className="wms-tabs-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ORDERS_LIST'}
          className={`wms-tab-btn ${activeTab === 'ORDERS_LIST' ? 'active' : ''}`}
          onClick={() => setActiveTab('ORDERS_LIST')}
        >
          <FileText size={16} />
          <span>Đơn hàng Bàn giao Vận chuyển ({orders.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'RED_FLAGS'}
          className={`wms-tab-btn ${activeTab === 'RED_FLAGS' ? 'active' : ''}`}
          onClick={() => setActiveTab('RED_FLAGS')}
        >
          <ShieldAlert size={16} />
          <span>
            Cảnh báo Cờ đỏ lệch COD ({redFlagsList.length})
          </span>
        </button>
      </div>

      {/* 5. FILTER BAR KẾ TOÁN CHUẨN */}
      {activeTab === 'ORDERS_LIST' && (
        <section className="ara-cod-filter-bar" aria-label="Bộ lọc đối soát">
          <div className="ara-cod-filter-grid">
            <div className="wms-filter-field ara-cod-search-field">
              <label htmlFor="cod-search" className="wms-label">
                Tìm kiếm Đơn hàng / Mã vận đơn
              </label>
              <input
                id="cod-search"
                type="search"
                className="wms-input"
                placeholder="Nhập mã đơn hàng, mã vận đơn GHN, tên khách hàng, SĐT..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="wms-filter-field">
              <label htmlFor="cod-shipping-status-filter" className="wms-label">
                Trạng thái giao vận (GHN)
              </label>
              <select
                id="cod-shipping-status-filter"
                className="wms-select"
                value={shippingStatusFilter}
                onChange={(e) => setShippingStatusFilter(e.target.value)}
              >
                <option value="ALL">Tất cả trạng thái xuất kho</option>
                <option value="DELIVERED">Giao thành công (Sẵn sàng đối soát)</option>
                <option value="RETURNED">Đã chuyển hoàn (Kiểm tra hàng hoàn)</option>
                <option value="HANDED_OVER_CARRIER">Đang giao hàng (Chờ giao xong)</option>
              </select>
            </div>

            <div className="wms-filter-field">
              <label htmlFor="cod-status-filter" className="wms-label">
                Trạng thái đối soát COD
              </label>
              <select
                id="cod-status-filter"
                className="wms-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">Tất cả trạng thái đối soát</option>
                <option value="UNRECONCILED">Chưa đối soát</option>
                <option value="MATCHED">Khớp tiền 100%</option>
                <option value="RED_FLAG_DISCREPANCY">Cờ đỏ sai lệch</option>
                <option value="RESOLVED">Đã giải quyết</option>
              </select>
            </div>

            <div className="wms-filter-field">
              <label htmlFor="cod-sort-filter" className="wms-label">
                Thứ tự sắp xếp
              </label>
              <select
                id="cod-sort-filter"
                className="wms-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="NEWEST">Mới nhất trước (Mới → Cũ)</option>
                <option value="OLDEST">Cũ nhất trước (Cũ → Mới)</option>
                <option value="AMOUNT_DESC">Tiền COD giảm dần (Cao → Thấp)</option>
              </select>
            </div>

            <button
              type="button"
              className="wms-btn wms-btn-default ara-cod-reload-btn"
              onClick={loadData}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'wms-spin' : ''} />
              <span>Tải lại</span>
            </button>
          </div>
        </section>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: TẤT CẢ ĐƠN HÀNG TIỀN MẶT BÀN GIAO VẬN CHUYỂN                       */}
      {/* ========================================================================= */}
      {activeTab === 'ORDERS_LIST' && (
        <div className="wms-table-card">
          <div className="ara-cod-table-wrap">
            <table className="ara-cod-table">
              <colgroup>
                <col style={{ width: '13%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '31%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '14%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Mã đơn hàng</th>
                  <th>Mã vận đơn GHN</th>
                  <th>Người nhận & Địa chỉ giao hàng</th>
                  <th className="wms-td-number">Tiền COD Dự kiến</th>
                  <th style={{ textAlign: 'center' }}>Trạng thái giao</th>
                  <th style={{ textAlign: 'center' }}>Đối soát COD</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', padding: '36px' }}>
                      <RefreshCw size={24} className="wms-spin" style={{ margin: '0 auto 8px' }} />
                      <div>Đang tải dữ liệu đơn hàng tiền mặt...</div>
                    </td>
                  </tr>
                ) : sortedOrders.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', padding: '36px', color: 'var(--wms-secondary)' }}>
                      Không tìm thấy đơn hàng tiền mặt nào phù hợp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  sortedOrders.map((o) => {
                    const statusObj = RECON_STATUS_MAP[o.codReconciliationStatus] || RECON_STATUS_MAP.UNRECONCILED;
                    const StatusIcon = statusObj.icon;
                    const waybill = o.warehouseFulfillment?.waybillCode;

                    return (
                      <tr key={o._id}>
                        <td data-label="Mã đơn hàng">
                          <span className="wms-code-pill">{o.orderCode}</span>
                          <div className="wms-helper-text" style={{ marginTop: '2px' }}>
                            {new Date(o.createdAt).toLocaleDateString('vi-VN')}
                          </div>
                        </td>

                        <td data-label="Mã vận đơn GHN">
                          {waybill ? (
                            <span style={{ fontWeight: 700, color: 'var(--wms-accent-hover)' }}>{waybill}</span>
                          ) : (
                            <span style={{ color: 'var(--wms-secondary)' }}>Chưa cấp mã</span>
                          )}
                          <div className="wms-helper-text">Giao Hàng Nhanh</div>
                        </td>

                        <td data-label="Người nhận & Địa chỉ">
                          <div style={{ fontWeight: 600, color: 'var(--wms-text-primary)' }}>
                            {o.shippingRecipient?.name || 'Khách lẻ'}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--wms-secondary)', marginTop: '2px' }}>
                            {o.shippingRecipient?.phone} • {o.shippingRecipient?.address}
                          </div>
                        </td>

                        <td data-label="Tiền COD Dự kiến" className="wms-td-number" style={{ color: 'var(--wms-text-primary)', fontSize: '13.5px' }}>
                          {formatVnd(o.financialSummary?.expectedCodAmount)}
                        </td>

                        <td data-label="Trạng thái giao" style={{ textAlign: 'center' }}>
                          {o.status === 'DELIVERED' ? (
                            <div>
                              <span className="wms-status-badge wms-status-completed">Giao thành công</span>
                              <div className="wms-helper-text" style={{ fontSize: '11px', marginTop: '2px', color: 'var(--wms-success)' }}>
                                Đủ điều kiện đối soát
                              </div>
                            </div>
                          ) : ['RETURNED', 'RETURN_COMPLETED', 'CANCELLED'].includes(o.status) ? (
                            <div>
                              <span className="wms-status-badge wms-status-rejected">
                                {o.status === 'CANCELLED' ? 'Đã hủy đơn' : 'Đã chuyển hoàn'}
                              </span>
                              <div className="wms-helper-text" style={{ fontSize: '11px', marginTop: '2px', color: 'var(--wms-danger)' }}>
                                Kiểm tra hàng hoàn
                              </div>
                            </div>
                          ) : (
                            <div>
                              <span className="wms-status-badge wms-status-processing">
                                {({
                                  HANDED_OVER_CARRIER: 'Đang giao hàng',
                                  CARRIER_PICKED_UP: 'Đã lấy hàng',
                                  PACKED: 'Đã đóng gói',
                                  PICKING: 'Đang soạn hàng',
                                  CONFIRMED_RESERVED: 'Đã xác nhận',
                                  PENDING: 'Chờ xác nhận',
                                  COMPLETED: 'Hoàn tất',
                                  RETURN_REQUESTED: 'Yêu cầu trả hàng',
                                  EXCHANGE_REQUESTED: 'Đang đổi hàng',
                                  PARTIALLY_RETURNED: 'Hoàn một phần',
                                  RETURN_FAILED: 'Hoàn thất bại',
                                }[o.status] || 'Đang xử lý')}
                              </span>
                              <div className="wms-helper-text" style={{ fontSize: '11px', marginTop: '2px', color: 'var(--wms-secondary)' }}>
                                Chờ giao hoàn tất
                              </div>
                            </div>
                          )}
                        </td>

                        <td data-label="Đối soát COD" style={{ textAlign: 'center' }}>
                          {o.status === 'HANDED_OVER_CARRIER' && o.codReconciliationStatus === 'UNRECONCILED' ? (
                            <span className="wms-status-badge wms-status-pending">
                              <Clock size={12} />
                              Chờ giao xong
                            </span>
                          ) : (
                            <span className={`wms-status-badge ${statusObj.cls}`}>
                              <StatusIcon size={12} />
                              {statusObj.label}
                            </span>
                          )}
                        </td>


                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: CẢNH BÁO CỜ ĐỎ LỆCH COD (RED FLAGS DISCREPANCIES)                  */}
      {/* ========================================================================= */}
      {activeTab === 'RED_FLAGS' && (
        <div className="wms-table-card">
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--wms-border)', backgroundColor: 'var(--wms-danger-bg)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--wms-danger)', fontWeight: 700, fontSize: '15px' }}>
              <ShieldAlert size={18} />
              <span>Danh sách các đơn hàng phát hiện sai lệch tiền COD</span>
            </div>
          </div>

          <div className="ara-cod-table-wrap">
            <table className="ara-cod-table">
              <colgroup>
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '23%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '10%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Mã vận đơn</th>
                  <th className="wms-td-number">Tiền Dự kiến</th>
                  <th className="wms-td-number">GHN Báo thu</th>
                  <th className="wms-td-number">Chênh lệch</th>
                  <th>Lý do & Ghi chú sai lệch</th>
                  <th style={{ textAlign: 'center' }}>Trạng thái xử lý</th>
                  <th style={{ textAlign: 'center' }}>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {sortedRedFlags.length === 0 ? (
                  <tr>
                    <td colSpan="8" style={{ textAlign: 'center', padding: '36px', color: 'var(--wms-success)' }}>
                      <CheckCircle2 size={30} style={{ margin: '0 auto 8px', color: 'var(--wms-success)' }} />
                      <div style={{ fontWeight: 600 }}>Hiện tại không có đơn hàng nào bị cờ đỏ lệch COD!</div>
                    </td>
                  </tr>
                ) : (
                  sortedRedFlags.map((item) => {
                    const isResolved = item.redFlagStatus === 'RESOLVED_ADJUSTED';

                    return (
                      <tr key={item._id} style={item.varianceAmount !== 0 ? { backgroundColor: '#FFF5F5' } : {}}>
                        <td data-label="Mã đơn"><span className="wms-code-pill">{item.orderCode}</span></td>
                        <td data-label="Mã vận đơn"><span style={{ fontWeight: 700, color: 'var(--wms-accent-hover)' }}>{item.waybillCode}</span></td>
                        <td data-label="Tiền Dự kiến" className="wms-td-number">{formatVnd(item.systemExpectedCod)}</td>
                        <td data-label="GHN Báo thu" className="wms-td-number" style={{ color: 'var(--wms-success)' }}>{formatVnd(item.carrierReportedCod)}</td>
                        <td data-label="Chênh lệch" className="wms-td-number" style={{ color: 'var(--wms-danger)', fontWeight: 700 }}>
                          {item.varianceAmount > 0 ? `+${formatVnd(item.varianceAmount)}` : formatVnd(item.varianceAmount)}
                        </td>
                        <td data-label="Lý do & Ghi chú">
                          {isResolved ? (
                            <div>
                              {item.resolvedFaultParty && item.resolvedFaultParty !== 'NONE' && (
                                <div style={{ marginBottom: '3px' }}>
                                  <span
                                    style={{
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      padding: '2px 7px',
                                      borderRadius: '4px',
                                      backgroundColor: item.resolvedFaultParty === 'ARA_STORE' ? 'var(--wms-primary-subtle)' : 'var(--wms-danger-bg)',
                                      color: item.resolvedFaultParty === 'ARA_STORE' ? 'var(--wms-accent-hover)' : 'var(--wms-danger)',
                                      border: item.resolvedFaultParty === 'ARA_STORE' ? '1px solid var(--wms-border)' : '1px solid var(--wms-danger-border)',
                                    }}
                                  >
                                    {item.resolvedFaultParty === 'ARA_STORE' ? 'Lệch do ARA (Công nợ theo GHN)' : 'Lệch do GHN (Công nợ theo ARA)'}
                                  </span>
                                </div>
                              )}
                              <div style={{ color: 'var(--wms-text-primary)', fontWeight: 600, fontSize: '12px' }}>
                                {item.investigationNote || 'Đã ghi nhận phương án giải quyết'}
                              </div>
                            </div>
                          ) : (
                            <div style={{ color: 'var(--wms-secondary)', fontStyle: 'italic', fontWeight: 500, fontSize: '12px' }}>
                              Chưa ghi nhận lý do sai lệch
                            </div>
                          )}
                        </td>
                        <td data-label="Trạng thái xử lý" style={{ textAlign: 'center' }}>
                          {isResolved ? (
                            <span className="wms-status-badge wms-status-completed">Đã xử lý xong</span>
                          ) : (
                            <span className="wms-status-badge wms-status-rejected">Chờ xử lý</span>
                          )}
                        </td>
                        <td data-label="Hành động" style={{ textAlign: 'center' }}>
                          {!isResolved && (
                            <div className="wms-row-actions" style={{ justifyContent: 'center', gap: '6px' }}>
                              <button
                                type="button"
                                className="wms-btn wms-btn-primary wms-btn-sm"
                                onClick={() => handleOpenResolveModal(item)}
                                title="Xác định nguyên nhân sai lệch và chốt phương án tính công nợ"
                              >
                                Xử lý
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. MODAL XỬ LÝ SAI LỆCH COD & CHỌN BÊN CHỊU TRÁCH NHIỆM CÔNG NỢ */}
      {resolveModalItem && (
        <div className="wms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="wms-modal-dialog" style={{ maxWidth: '560px' }}>
            <div className="wms-modal-header">
              <h3 className="wms-modal-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={18} color="var(--wms-success)" />
                <span>Xử Lý Sai Lệch Tiền COD: {resolveModalItem.orderCode}</span>
              </h3>
              <button
                type="button"
                className="wms-btn wms-btn-default wms-btn-sm"
                onClick={() => setResolveModalItem(null)}
              >
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleConfirmResolveSubmit}>
              <div className="wms-modal-body">
                {/* Thông tin đối chiếu đơn */}
                <div style={{ backgroundColor: 'var(--wms-bg-subtle)', border: '1px solid var(--wms-border)', padding: '12px 14px', borderRadius: 'var(--wms-radius-md)', marginBottom: '14px', fontSize: '13px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--wms-secondary)' }}>Mã đơn hàng:</span>
                    <strong>{resolveModalItem.orderCode}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--wms-secondary)' }}>Mã vận đơn GHN:</span>
                    <strong style={{ color: 'var(--wms-accent-hover)' }}>{resolveModalItem.waybillCode}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--wms-secondary)' }}>Tiền COD dự kiến (Bên ARA):</span>
                    <strong>{formatVnd(resolveModalItem.systemExpectedCod)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--wms-secondary)' }}>Tiền GHN báo thu (Bên Vận chuyển):</span>
                    <strong style={{ color: 'var(--wms-success)' }}>{formatVnd(resolveModalItem.carrierReportedCod)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed var(--wms-border-strong)', paddingTop: '6px', marginTop: '6px' }}>
                    <span style={{ color: 'var(--wms-danger)', fontWeight: 600 }}>Chênh lệch sai lệch:</span>
                    <strong style={{ color: 'var(--wms-danger)', fontSize: '14px' }}>{formatVnd(Math.abs(resolveModalItem.varianceAmount))}</strong>
                  </div>
                </div>

                {/* 2 OPTIONS CHỌN BÊN CHỊU TRÁCH NHIỆM SAI LỆCH */}
                <div className="wms-field" style={{ marginBottom: '14px' }}>
                  <label className="wms-label" style={{ fontWeight: 700, marginBottom: '6px', display: 'block' }}>
                    Xác định nguyên nhân sai lệch & Cơ chế tính công nợ <span className="wms-required">*</span>
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    {/* Option 1: Lệch do ARA Store */}
                    <label
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        padding: '12px',
                        borderRadius: '8px',
                        border: resolvedFaultParty === 'ARA_STORE' ? '2px solid #0284C7' : '1px solid var(--wms-border)',
                        backgroundColor: resolvedFaultParty === 'ARA_STORE' ? '#F0F9FF' : '#FFFFFF',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease-in-out',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input
                          type="radio"
                          name="faultPartyOption"
                          value="ARA_STORE"
                          checked={resolvedFaultParty === 'ARA_STORE'}
                          onChange={() => setResolvedFaultParty('ARA_STORE')}
                        />
                        <strong style={{ fontSize: '13px', color: resolvedFaultParty === 'ARA_STORE' ? '#0284C7' : 'var(--wms-text-primary)' }}>
                          Lệch COD do ARA Store
                        </strong>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '6px', lineHeight: '1.4' }}>
                        👉 Tiền công nợ COD sẽ <strong>tính theo bên Vận chuyển (GHN)</strong> ({formatVnd(resolveModalItem.carrierReportedCod)}). Cửa hàng tự chịu khoản lệch.
                      </div>
                    </label>

                    {/* Option 2: Lệch do GHN */}
                    <label
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        padding: '12px',
                        borderRadius: '8px',
                        border: resolvedFaultParty === 'CARRIER_GHN' ? '2px solid #DC2626' : '1px solid var(--wms-border)',
                        backgroundColor: resolvedFaultParty === 'CARRIER_GHN' ? '#FEF2F2' : '#FFFFFF',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease-in-out',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input
                          type="radio"
                          name="faultPartyOption"
                          value="CARRIER_GHN"
                          checked={resolvedFaultParty === 'CARRIER_GHN'}
                          onChange={() => setResolvedFaultParty('CARRIER_GHN')}
                        />
                        <strong style={{ fontSize: '13px', color: resolvedFaultParty === 'CARRIER_GHN' ? '#DC2626' : 'var(--wms-text-primary)' }}>
                          Lệch COD do GHN
                        </strong>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '6px', lineHeight: '1.4' }}>
                        👉 Tiền công nợ COD sẽ <strong>tính theo bên ARA</strong> ({formatVnd(resolveModalItem.systemExpectedCod)}). GHN/bưu tá phải bồi hoàn đủ.
                      </div>
                    </label>
                  </div>

                  {/* Hộp Preview số tiền công nợ sau xử lý */}
                  <div
                    style={{
                      marginTop: '10px',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      background: resolvedFaultParty === 'ARA_STORE' ? '#F0F9FF' : '#FEF2F2',
                      border: resolvedFaultParty === 'ARA_STORE' ? '1px solid #BAE6FD' : '1px solid #FECACA',
                      fontSize: '12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span style={{ color: 'var(--wms-text-secondary)' }}>Tiền COD ghi nhận vào công nợ GHN:</span>
                    <strong style={{ color: resolvedFaultParty === 'ARA_STORE' ? '#0284C7' : '#DC2626', fontSize: '13.5px' }}>
                      {resolvedFaultParty === 'ARA_STORE'
                        ? formatVnd(resolveModalItem.carrierReportedCod)
                        : formatVnd(resolveModalItem.systemExpectedCod)}
                    </strong>
                  </div>
                </div>

                <div className="wms-field">
                  <label htmlFor="resolve-reason-input" className="wms-label">
                    Lý do & Ghi chú phương án giải quyết <span className="wms-required">*</span>
                  </label>
                  <textarea
                    id="resolve-reason-input"
                    className="wms-textarea"
                    rows="3"
                    value={resolveReason}
                    onChange={(e) => setResolveReason(e.target.value)}
                    required
                    placeholder={
                      resolvedFaultParty === 'ARA_STORE'
                        ? 'VD: Cửa hàng báo giá nhầm / Đồng ý chiết khấu cho khách / Gửi thiếu quà tặng nên bớt tiền...'
                        : 'VD: Bưu tá thu thiếu tiền tại nhà khách / Làm rách bọc hàng / GHN xác nhận bồi hoàn đủ...'
                    }
                  />
                  <span className="wms-helper-text" style={{ marginTop: '4px' }}>
                    Nội dung này sẽ được lưu vào lịch sử đối soát và hiển thị trực tiếp tại cột "Lý do & Ghi chú sai lệch".
                  </span>
                </div>
              </div>

              <div className="wms-modal-footer">
                <button
                  type="button"
                  className="wms-btn wms-btn-default"
                  onClick={() => setResolveModalItem(null)}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="wms-btn wms-btn-primary"
                  disabled={submittingResolve}
                >
                  <CheckCircle2 size={15} />
                  <span>{submittingResolve ? 'Đang lưu...' : 'Lưu & Hoàn tất xử lý'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default CodReconciliationPage;
