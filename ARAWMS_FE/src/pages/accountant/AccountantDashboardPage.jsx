import React, { useState, useEffect, useCallback } from 'react';
import { extractErrorMessage, toastError } from '../../utils/globalToast';
import { Link } from 'react-router-dom';
import {
  RefreshCw,
  Wallet,
  TrendingUp,
  Boxes,
  Truck,
  AlertTriangle,
  FilePlus2,
  FileSpreadsheet,
  ArrowRight,
  Calendar,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
  Send,
  X,
} from 'lucide-react';
import accountantProcurementApi from '../../services/accountantProcurementApi';
import {
  formatVnd,
  KpiDeltaBadge,
  CashFlowComparisonChart,
  ProfitCogsTrendChart,
  InventoryDonutChart,
  CodAndDebtComparisonCard,
} from '../../components/accountant/dashboard/AccountantCharts';
import './accountantDashboard.css';

const PERIOD_OPTIONS = [
  { key: 'WEEK', label: 'Tuần này' },
  { key: 'MONTH', label: 'Tháng này' },
  { key: 'QUARTER', label: 'Quý này' },
  { key: 'YEAR', label: 'Năm nay' },
  { key: 'CUSTOM', label: 'Tùy chọn' },
];

const PAYMENT_METHOD_LABEL = {
  BANK_TRANSFER: 'Chuyển khoản',
  CASH: 'Tiền mặt',
  COD_BALANCE_OFFSET: 'Bù trừ COD',
};

const AccountantDashboardPage = () => {
  const [periodType, setPeriodType] = useState('MONTH');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [filterError, setFilterError] = useState('');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');

  // State Báo cáo Dòng tiền gửi Owner (Phương án 3 - Hybrid)
  const [submittedReports, setSubmittedReports] = useState([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportForm, setReportForm] = useState({
    title: '',
    summary: '',
    accountantNote: '',
  });
  const [reportFormError, setReportFormError] = useState('');
  const [reportFeedback, setReportFeedback] = useState(null);
  const [submittingReport, setSubmittingReport] = useState(false);

  // [UC-111] Tải lịch sử các báo cáo dòng tiền Kế toán đã chốt / gửi lên Owner
  const fetchSubmittedReports = useCallback(async () => {
    try {
      setLoadingReports(true);
      const list = await accountantProcurementApi.getCashFlowReports();
      setSubmittedReports(Array.isArray(list) ? list : []);
    } catch (err) {
      toastError(extractErrorMessage(err, 'Không thể tải lịch sử báo cáo dòng tiền.'));
    } finally {
      setLoadingReports(false);
    }
  }, []);

  useEffect(() => {
    fetchSubmittedReports();
  }, [fetchSubmittedReports]);

  // [UC-111] Mở modal lập & gửi báo cáo dòng tiền kỳ hiện tại cho Owner
  const handleOpenReportModal = () => {
    setReportFormError('');
    setReportFeedback(null);
    const label = data?.period?.current?.label || 'Kỳ hiện tại';
    setReportForm({
      title: `Báo cáo Dòng tiền Thu Chi – ${label}`,
      summary: '',
      accountantNote: '',
    });
    setReportModalOpen(true);
  };

  // [UC-111] Lưu nháp hoặc chốt & gửi báo cáo dòng tiền lên Owner
  const handleSaveCashFlowReport = async (targetStatus = 'SUBMITTED') => {
    if (!reportForm.title || reportForm.title.trim().length < 5) {
      setReportFormError('Tiêu đề báo cáo là bắt buộc và phải có tối thiểu 5 ký tự.');
      return;
    }
    if (periodType === 'CUSTOM' && (!fromDate || !toDate)) {
      setReportFormError('Vui lòng chọn đầy đủ Từ ngày và Đến ngày trước khi chốt báo cáo.');
      return;
    }

    try {
      setSubmittingReport(true);
      setReportFormError('');
      const res = await accountantProcurementApi.createCashFlowReport({
        title: reportForm.title.trim(),
        periodType,
        fromDate: periodType === 'CUSTOM' ? fromDate : undefined,
        toDate: periodType === 'CUSTOM' ? toDate : undefined,
        summary: reportForm.summary.trim(),
        accountantNote: reportForm.accountantNote.trim(),
        status: targetStatus,
      });
      setReportFeedback({ type: 'success', text: res.message || 'Đã lưu báo cáo dòng tiền thành công.' });
      setReportModalOpen(false);
      await fetchSubmittedReports();
    } catch (err) {
      setReportFormError(err?.response?.data?.message || 'Không thể lưu báo cáo dòng tiền.');
    } finally {
      setSubmittingReport(false);
    }
  };

  // [UC-111] Gửi bản nháp báo cáo dòng tiền lên Owner
  const handleSubmitDraftReport = async (reportId) => {
    try {
      setSubmittingReport(true);
      const res = await accountantProcurementApi.submitCashFlowReport(reportId);
      setReportFeedback({ type: 'success', text: res.message || 'Đã gửi báo cáo lên Chủ cửa hàng.' });
      await fetchSubmittedReports();
    } catch (err) {
      setReportFeedback({ type: 'error', text: err?.response?.data?.message || 'Không thể gửi báo cáo.' });
    } finally {
      setSubmittingReport(false);
    }
  };

  // [UC-009, UC-111] View Dashboard & Report Cash Flow - Tải KPI tổng quan & biểu đồ phân tích dòng tiền theo kỳ
  const fetchDashboard = useCallback(async (type, start, end) => {
    setFilterError('');
    setApiError('');

    if (type === 'CUSTOM') {
      if (!start || !end) {
        setFilterError('Vui lòng chọn đầy đủ Ngày bắt đầu và Ngày kết thúc.');
        return;
      }
      const d1 = new Date(start);
      const d2 = new Date(end);
      if (d1 > d2) {
        setFilterError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        return;
      }
      const diffDays = Math.ceil((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      if (diffDays > 366) {
        setFilterError('Khoảng thời gian tùy chỉnh tối đa 366 ngày.');
        return;
      }
    }

    setLoading(true);
    try {
      const params = { periodType: type };
      if (type === 'CUSTOM') {
        params.fromDate = start;
        params.toDate = end;
      }
      const resData = await accountantProcurementApi.getDashboardSummary(params);
      setData(resData);
    } catch (err) {
      setApiError(
        err?.response?.data?.message || err?.message || 'Không thể tải dữ liệu Bảng điều khiển Kế toán.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (periodType !== 'CUSTOM') {
      fetchDashboard(periodType, '', '');
    }
  }, [periodType, fetchDashboard]);

  // [UC-111] Report Cash Flow - Áp dụng bộ lọc khoảng thời gian tùy chọn cho báo cáo dòng tiền
  const handleApplyCustom = (e) => {
    e.preventDefault();
    fetchDashboard('CUSTOM', fromDate, toDate);
  };

  const kpis = data?.kpis || {};
  const snapshot = data?.balanceSnapshot || {};
  const charts = data?.charts || {};
  const alerts = data?.actionAlerts || {};
  const periodInfo = data?.period || {};
  const currentLabel = periodInfo.current?.label || 'Kỳ hiện tại';
  const previousLabel = periodInfo.previous?.label || 'Kỳ trước';

  return (
    <div className="acc-dash-container">
      {/* TẦNG 1: THANH BỘ LỌC KỲ & THAO TÁC NHANH */}
      <div className="acc-dash-toolbar">
        <div className="acc-dash-period-group">
          <Calendar size={16} color="#64748B" />
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`acc-dash-period-btn ${periodType === opt.key ? 'active' : ''}`}
              onClick={() => {
                setFilterError('');
                setPeriodType(opt.key);
              }}
            >
              {opt.label}
            </button>
          ))}

          {periodType === 'CUSTOM' && (
            <form onSubmit={handleApplyCustom} className="acc-dash-custom-dates">
              <input
                type="date"
                className="acc-dash-date-input"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label="Từ ngày"
              />
              <span style={{ color: '#64748B', fontSize: 13 }}>đến</span>
              <input
                type="date"
                className="acc-dash-date-input"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                aria-label="Đến ngày"
              />
              <button type="submit" className="acc-dash-period-btn active">
                Áp dụng
              </button>
            </form>
          )}
        </div>

        <div className="acc-dash-quick-actions">
          <button
            type="button"
            className="acc-dash-action-btn"
            onClick={() => fetchDashboard(periodType, fromDate, toDate)}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spinning' : ''} />
            Làm mới
          </button>
          <button
            type="button"
            className="acc-dash-action-btn primary"
            onClick={handleOpenReportModal}
            disabled={loading}
          >
            <Send size={14} />
            Gửi báo cáo dòng tiền cho Chủ cửa hàng
          </button>
          <Link to="/accountant/cash-flow-vouchers" className="acc-dash-action-btn">
            <FilePlus2 size={14} />
            Lập phiếu thu/chi
          </Link>
          <Link to="/accountant/cod-reconciliation" className="acc-dash-action-btn">
            <FileSpreadsheet size={14} />
            Đối soát COD
          </Link>
        </div>
      </div>

      {filterError && (
        <div className="acc-alert-card danger">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#991B1B', fontSize: 13 }}>
            <AlertTriangle size={16} />
            <strong>Lỗi bộ lọc:</strong> {filterError}
          </div>
        </div>
      )}

      {apiError && (
        <div className="acc-alert-card danger">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#991B1B', fontSize: 13 }}>
            <AlertTriangle size={16} />
            <span>{apiError}</span>
          </div>
        </div>
      )}

      {data && (
        <div className="acc-dash-period-banner">
          <span>
            Đang đối chiếu: <strong>{currentLabel}</strong> so với kỳ trước{' '}
            <strong>{previousLabel}</strong>
          </span>
          <span>
            Đơn hàng trong kỳ: <strong>{kpis.orderCount?.current || 0}</strong> đơn (Kỳ trước:{' '}
            {kpis.orderCount?.previous || 0} đơn)
          </span>
        </div>
      )}

      {/* TẦNG 2: 3 THẺ KPI CHÍNH + SO SÁNH KỲ TRƯỚC */}
      <div className="acc-dash-kpi-grid">
        <div className="acc-dash-kpi-card">
          <div className="acc-dash-kpi-top">
            <span className="acc-dash-kpi-label">Dòng tiền ròng trong kỳ</span>
            <div className="acc-dash-kpi-icon" style={{ background: '#CCFBF1', color: '#0F766E' }}>
              <TrendingUp size={18} />
            </div>
          </div>
          <div className="acc-dash-kpi-value">{formatVnd(kpis.netCashFlow?.current)}</div>
          <div className="acc-dash-kpi-compare">
            <span>
              Thu: <strong style={{ color: '#0F766E' }}>{formatVnd(kpis.cashIn?.current)}</strong> · Chi:{' '}
              <strong style={{ color: '#DC2626' }}>{formatVnd(kpis.cashOut?.current)}</strong>
            </span>
            <KpiDeltaBadge delta={kpis.netCashFlow} />
          </div>
        </div>

        <div className="acc-dash-kpi-card">
          <div className="acc-dash-kpi-top">
            <span className="acc-dash-kpi-label">Tổng Giá trị Tài sản Kho</span>
            <div className="acc-dash-kpi-icon" style={{ background: '#FEF3C7', color: '#B45309' }}>
              <Boxes size={18} />
            </div>
          </div>
          <div className="acc-dash-kpi-value">{formatVnd(snapshot.totalInventoryAssetValue)}</div>
          <div className="acc-dash-kpi-compare">
            <span>
              NPL: <strong>{formatVnd((snapshot.rawMaterialValue || 0) + (snapshot.rawMaterialPendingValue || 0))}</strong>
            </span>
            <span>
              TP: <strong>{formatVnd(snapshot.finishedGoodsValue || 0)}</strong>
            </span>
          </div>
        </div>

        <div className="acc-dash-kpi-card">
          <div className="acc-dash-kpi-top">
            <span className="acc-dash-kpi-label">Công nợ NCC &amp; Phải thu GHN</span>
            <div className="acc-dash-kpi-icon" style={{ background: '#FEE2E2', color: '#B91C1C' }}>
              <Wallet size={18} />
            </div>
          </div>
          <div className="acc-dash-kpi-value" style={{ color: '#B91C1C' }}>
            {formatVnd(snapshot.supplierTotalRemainingDebt)}
          </div>
          <div className="acc-dash-kpi-compare">
            <span>
              Nợ {snapshot.supplierCountWithDebt || 0} NCC (Quá hạn:{' '}
              <strong>{formatVnd(snapshot.supplierOverdueDebt)}</strong>)
            </span>
            <span style={{ color: '#0369A1', fontWeight: 600 }}>
              Thu GHN: {formatVnd(snapshot.carrierNetAmount)}
            </span>
          </div>
        </div>
      </div>

      {/* TẦNG 3: CẢNH BÁO RỦI RO & VIỆC CẦN XỬ LÝ NGAY */}
      <div className="acc-dash-alerts-grid">
        <Link
          to="/accountant/cod-reconciliation"
          className={`acc-alert-card ${alerts.codRedFlagsCount > 0 ? 'danger' : 'ok'}`}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
              Cờ đỏ sai lệch COD
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0F172A', marginTop: 2 }}>
              {alerts.codRedFlagsCount || 0} đơn
            </div>
            <div style={{ fontSize: 12, color: '#475569' }}>
              Chênh lệch: {formatVnd(alerts.codRedFlagsAmount)}
            </div>
          </div>
          {alerts.codRedFlagsCount > 0 ? (
            <ShieldAlert size={24} color="#DC2626" />
          ) : (
            <CheckCircle2 size={24} color="#16A34A" />
          )}
        </Link>

        <Link
          to="/accountant/contract-deviations"
          className={`acc-alert-card ${alerts.openDeviationsCount > 0 ? 'warning' : 'ok'}`}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
              Sai lệch KCS hợp đồng
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0F172A', marginTop: 2 }}>
              {alerts.openDeviationsCount || 0} biên bản
            </div>
            <div style={{ fontSize: 12, color: '#475569' }}>Chờ xử lý / lập phụ lục</div>
          </div>
          <AlertTriangle size={24} color={alerts.openDeviationsCount > 0 ? '#D97706' : '#16A34A'} />
        </Link>

        <Link
          to="/accountant/supplier-debts"
          className={`acc-alert-card ${alerts.overdueSupplierDebt > 0 ? 'danger' : 'info'}`}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
              Nợ NCC quá hạn thanh toán
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0F172A', marginTop: 2 }}>
              {formatVnd(alerts.overdueSupplierDebt)}
            </div>
            <div style={{ fontSize: 12, color: '#475569' }}>
              Tranh chấp GHN mở: {alerts.openDisputesCount || 0}
            </div>
          </div>
          <Truck size={24} color={alerts.overdueSupplierDebt > 0 ? '#DC2626' : '#0284C7'} />
        </Link>

        <Link
          to="/accountant/cash-flow-vouchers"
          className={`acc-alert-card ${alerts.pendingRefundsCount > 0 ? 'warning' : 'ok'}`}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
              Hoàn tiền trả hàng chờ duyệt
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0F172A', marginTop: 2 }}>
              {alerts.pendingRefundsCount || 0} yêu cầu
            </div>
            <div style={{ fontSize: 12, color: '#475569' }}>
              Tổng tiền: {formatVnd(alerts.pendingRefundsAmount)}
            </div>
          </div>
          <RotateCcw size={24} color={alerts.pendingRefundsCount > 0 ? '#D97706' : '#16A34A'} />
        </Link>
      </div>

      {/* TẦNG 4: LƯỚI BIỂU ĐỒ TRỰC QUAN & SO SÁNH KỲ CŨ */}
      <div className="acc-dash-charts-grid">
        <CashFlowComparisonChart
          series={charts.cashFlowTimeSeries || []}
          currentLabel={currentLabel}
          previousLabel={previousLabel}
        />

        <ProfitCogsTrendChart
          series={charts.profitAndCogsSeries || []}
          currentLabel={currentLabel}
          previousLabel={previousLabel}
        />

        <InventoryDonutChart
          items={charts.inventoryBreakdown || []}
          totalValue={snapshot.totalInventoryAssetValue || 0}
        />

        <CodAndDebtComparisonCard
          codComparison={charts.codReconciliationComparison || {}}
          topDebtSuppliers={charts.topDebtSuppliers || []}
          currentLabel={currentLabel}
          previousLabel={previousLabel}
        />
      </div>

      {/* TẦNG 5: GIAO DỊCH THU / CHI GẦN ĐÂY */}
      <div className="acc-chart-card">
        <div className="acc-chart-header">
          <div>
            <h3 className="acc-chart-title">Phiếu Thu / Chi phát sinh gần nhất</h3>
            <p className="acc-chart-subtitle">
              Theo dõi các chứng từ dòng tiền mới nhất trong hệ thống
            </p>
          </div>
          <Link to="/accountant/cash-flow-vouchers" className="acc-dash-action-btn">
            Xem tất cả chứng từ <ArrowRight size={14} />
          </Link>
        </div>

        <div className="acc-table-wrap">
          <table className="acc-table">
            <thead>
              <tr>
                <th>Mã phiếu</th>
                <th>Loại</th>
                <th>Đối tượng</th>
                <th>Nội dung chi / thu</th>
                <th>Phương thức</th>
                <th>Ngày chứng từ</th>
                <th style={{ textAlign: 'right' }}>Số tiền</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentVouchers || []).length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: '#64748B', padding: 20 }}>
                    Chưa có phiếu thu / chi nào được ghi nhận.
                  </td>
                </tr>
              ) : (
                data.recentVouchers.map((v) => (
                  <tr key={v._id}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{v.voucherCode}</td>
                    <td>
                      <span className={`acc-pill ${v.flowType === 'CASH_IN' ? 'in' : 'out'}`}>
                        {v.flowType === 'CASH_IN' ? 'Phiếu Thu' : 'Phiếu Chi'}
                      </span>
                    </td>
                    <td>{v.recipient?.name || '—'}</td>
                    <td style={{ maxWidth: 280 }}>{v.paymentReason}</td>
                    <td>{PAYMENT_METHOD_LABEL[v.paymentMethod] || v.paymentMethod}</td>
                    <td>
                      {v.voucherDate ? new Date(v.voucherDate).toLocaleDateString('vi-VN') : '—'}
                    </td>
                    <td
                      style={{
                        textAlign: 'right',
                        fontWeight: 700,
                        color: v.flowType === 'CASH_IN' ? '#0F766E' : '#B91C1C',
                      }}
                    >
                      {v.flowType === 'CASH_IN' ? '+' : '-'}
                      {formatVnd(v.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TẦNG 5: LỊCH SỬ BÁO CÁO DÒNG TIỀN ĐÃ GỬI CHO CHỦ CỬA HÀNG (OWNER) */}
      <div className="acc-panel">
        <div className="acc-panel-header">
          <div>
            <h3>Báo cáo Dòng tiền đã chốt & gửi Chủ cửa hàng</h3>
            <p className="acc-panel-subtitle">
              Theo dõi trạng thái tiếp nhận và phản hồi chỉ đạo của Chủ cửa hàng theo từng kỳ báo cáo
            </p>
          </div>
          <button
            type="button"
            className="acc-dash-action-btn primary"
            onClick={handleOpenReportModal}
          >
            <Send size={14} />
            Chốt & Gửi báo cáo kỳ này
          </button>
        </div>

        {reportFeedback && (
          <div
            className={`acc-alert-card ${reportFeedback.type === 'error' ? 'danger' : 'success'}`}
            style={{
              marginBottom: 12,
              background: reportFeedback.type === 'error' ? '#FEF2F2' : '#ECFDF5',
              border: `1px solid ${reportFeedback.type === 'error' ? '#FECACA' : '#A7F3D0'}`,
              color: reportFeedback.type === 'error' ? '#B91C1C' : '#065F46',
              padding: '10px 14px',
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>{reportFeedback.text}</span>
            <button
              type="button"
              onClick={() => setReportFeedback(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        <div className="acc-table-wrap">
          <table className="acc-table">
            <thead>
              <tr>
                <th>Mã báo cáo</th>
                <th>Tiêu đề & Kỳ</th>
                <th>Tóm tắt dòng tiền</th>
                <th>Trạng thái</th>
                <th>Phản hồi của Chủ cửa hàng</th>
                <th style={{ textAlign: 'right' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loadingReports ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#64748B', padding: 20 }}>
                    Đang tải danh sách báo cáo dòng tiền...
                  </td>
                </tr>
              ) : submittedReports.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#64748B', padding: 20 }}>
                    Chưa có báo cáo dòng tiền kỳ nào được gửi lên Chủ cửa hàng.
                  </td>
                </tr>
              ) : (
                submittedReports.map((rep) => (
                  <tr key={rep._id}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{rep.code}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{rep.title}</div>
                      <small style={{ color: '#64748B' }}>{rep.content?.periodLabel || '—'}</small>
                    </td>
                    <td style={{ fontSize: 12.5, maxWidth: 280 }}>{rep.summary}</td>
                    <td>
                      <span
                        className={`acc-pill ${
                          rep.status === 'REVIEWED' ? 'in' : rep.status === 'SUBMITTED' ? 'out' : ''
                        }`}
                        style={
                          rep.status === 'DRAFT'
                            ? { background: '#F1F5F9', color: '#475569' }
                            : rep.status === 'SUBMITTED'
                            ? { background: '#FEF3C7', color: '#B45309' }
                            : undefined
                        }
                      >
                        {rep.status === 'REVIEWED'
                          ? 'Chủ cửa hàng đã xem'
                          : rep.status === 'SUBMITTED'
                          ? 'Đã gửi Chủ cửa hàng'
                          : 'Bản nháp'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12.5, color: '#334155', maxWidth: 260 }}>
                      {rep.status === 'REVIEWED'
                        ? rep.ownerComment || 'Chủ cửa hàng đã xác nhận xem (không kèm ghi chú).'
                        : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {rep.status === 'DRAFT' ? (
                        <button
                          type="button"
                          className="acc-dash-action-btn primary"
                          style={{ padding: '4px 10px', fontSize: 12 }}
                          onClick={() => handleSubmitDraftReport(rep._id)}
                          disabled={submittingReport}
                        >
                          <Send size={12} /> Gửi Chủ cửa hàng
                        </button>
                      ) : (
                        <span style={{ fontSize: 12, color: '#64748B' }}>
                          {rep.submittedAt ? new Date(rep.submittedAt).toLocaleDateString('vi-VN') : '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL CHỐT & GỬI BÁO CÁO DÒNG TIỀN CHO OWNER */}
      {reportModalOpen && (
        <div className="wms-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setReportModalOpen(false)}>
          <div className="wms-modal-dialog" style={{ maxWidth: 560, width: '94%' }} onClick={(e) => e.stopPropagation()}>
            <div className="wms-modal-header">
              <h3 className="wms-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Send size={18} color="var(--wms-accent, #8A6A46)" />
                <span>Chốt & Gửi Báo cáo Dòng tiền cho Chủ cửa hàng</span>
              </h3>
              <button type="button" className="wms-btn wms-btn-default wms-btn-sm" onClick={() => setReportModalOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="wms-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  background: 'var(--wms-bg-subtle, #F3EDE4)',
                  border: '1px solid var(--wms-border, #C8B9A6)',
                  borderRadius: 8,
                  padding: '12px 14px',
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  Kỳ báo cáo: {currentLabel}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Thực Thu</div>
                    <strong style={{ color: '#1E6B47' }}>+{formatVnd(kpis.cashIn?.current)}</strong>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Thực Chi</div>
                    <strong style={{ color: '#A62626' }}>-{formatVnd(kpis.cashOut?.current)}</strong>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Dòng tiền thuần</div>
                    <strong>{formatVnd(kpis.netCashFlow?.current)}</strong>
                  </div>
                </div>
              </div>

              {reportFormError && (
                <div style={{ color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', padding: '8px 12px', borderRadius: 6, fontSize: 12.5 }}>
                  {reportFormError}
                </div>
              )}

              <div className="wms-field">
                <label htmlFor="cfr-title" className="wms-label">
                  Tiêu đề báo cáo <span className="wms-required">*</span>
                </label>
                <input
                  id="cfr-title"
                  type="text"
                  className="wms-input"
                  value={reportForm.title}
                  onChange={(e) => setReportForm((p) => ({ ...p, title: e.target.value }))}
                  maxLength={200}
                  placeholder="VD: Báo cáo Dòng tiền Thu Chi Tháng 11/2026"
                />
              </div>

              <div className="wms-field">
                <label htmlFor="cfr-summary" className="wms-label">Tóm tắt ngắn (tùy chọn)</label>
                <input
                  id="cfr-summary"
                  type="text"
                  className="wms-input"
                  value={reportForm.summary}
                  onChange={(e) => setReportForm((p) => ({ ...p, summary: e.target.value }))}
                  maxLength={1000}
                  placeholder="Để trống để hệ thống tự điền tóm tắt Thu / Chi / Thuần"
                />
              </div>

              <div className="wms-field">
                <label htmlFor="cfr-note" className="wms-label">Nhận xét & Đề xuất dòng tiền gửi Chủ cửa hàng</label>
                <textarea
                  id="cfr-note"
                  className="wms-textarea"
                  rows={4}
                  value={reportForm.accountantNote}
                  onChange={(e) => setReportForm((p) => ({ ...p, accountantNote: e.target.value }))}
                  maxLength={2000}
                  placeholder="VD: Cần dự trù 80 triệu trả đợt 2 hợp đồng vải tuần tới; COD GHN kỳ này đã đối soát khớp 100%..."
                />
              </div>
            </div>
            <div className="wms-modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="wms-btn wms-btn-default"
                onClick={() => handleSaveCashFlowReport('DRAFT')}
                disabled={submittingReport}
              >
                Lưu bản nháp
              </button>
              <button
                type="button"
                className="wms-btn wms-btn-primary"
                onClick={() => handleSaveCashFlowReport('SUBMITTED')}
                disabled={submittingReport}
              >
                <Send size={14} />
                <span>{submittingReport ? 'Đang gửi...' : 'Chốt & Gửi ngay cho Chủ cửa hàng'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AccountantDashboardPage;

