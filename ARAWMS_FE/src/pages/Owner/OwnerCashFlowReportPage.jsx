/*
 * File: OwnerCashFlowReportPage.jsx
 * Report 3 — UC-111, UC-112. Chủ cửa hàng xem dòng tiền và lịch sử phiếu thu chi.
 * UC: Báo cáo Dòng tiền Thu Chi (Hybrid: Tab 1 Real-time + Tab 2 Báo cáo định kỳ Kế toán gửi)
 */
import { ownerStatusLabel } from './OwnerUI';
import { toastError, toastSuccess } from '../../utils/globalToast';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Select,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import ExcelJS from 'exceljs';
import accountantProcurementApi from '../../services/accountantProcurementApi';

const { TextArea } = Input;

const PERIOD_OPTIONS = [
  { value: 'WEEK', label: 'Tuần này' },
  { value: 'MONTH', label: 'Tháng này' },
  { value: 'QUARTER', label: 'Quý này' },
  { value: 'YEAR', label: 'Năm nay' },
  { value: 'CUSTOM', label: 'Tùy chọn khoảng ngày' },
];

const FLOW_OPTIONS = [
  { value: 'ALL', label: 'Tất cả Thu & Chi' },
  { value: 'CASH_IN', label: 'Chỉ Phiếu Thu' },
  { value: 'CASH_OUT', label: 'Chỉ Phiếu Chi' },
];

const METHOD_OPTIONS = [
  { value: 'ALL', label: 'Tất cả phương thức' },
  { value: 'BANK_TRANSFER', label: 'Chuyển khoản ngân hàng' },
  { value: 'CASH', label: 'Tiền mặt tại quỹ' },
  { value: 'COD_BALANCE_OFFSET', label: 'Bù trừ tiền thu hộ tự động' },
];

const REPORT_STATUS_OPTIONS = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'SUBMITTED', label: 'Chờ Chủ cửa hàng xem' },
  { value: 'REVIEWED', label: 'Đã xác nhận xem' },
];

const VOUCHER_STATUS_META = {
  PAID: { label: 'Đã hoàn tất', color: 'green' },
  CONFIRMED: { label: 'Chờ chi', color: 'gold' },
  DRAFT: { label: 'Bản nháp', color: 'default' },
  CANCELLED: { label: 'Đã hủy', color: 'red' },
};

const formatVND = (val) => `${Math.round(Number(val || 0)).toLocaleString('vi-VN')} ₫`;

const formatDate = (val) => {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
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

const renderDeltaBadge = (deltaObj, inverseColor = false) => {
  if (!deltaObj || deltaObj.changePct === null || deltaObj.changePct === undefined) return null;
  const pct = Number(deltaObj.changePct);
  const isUp = pct >= 0;
  const positive = inverseColor ? !isUp : isUp;
  const color = pct === 0 ? '#574F46' : positive ? '#15803D' : '#B91C1C';
  const Icon = isUp ? TrendingUp : TrendingDown;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 12,
        fontWeight: 600,
        color,
      }}
    >
      <Icon size={13} />
      {pct > 0 ? `+${pct}%` : `${pct}%`} so với kỳ trước
    </span>
  );
};

export default function OwnerCashFlowReportPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'submitted' ? 'submitted' : 'realtime';
  const [activeTab, setActiveTab] = useState(initialTab);

  // Tab 1: Real-time filters & state
  const [periodType, setPeriodType] = useState('MONTH');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [flowType, setFlowType] = useState('ALL');
  const [paymentMethod, setPaymentMethod] = useState('ALL');
  const [filterError, setFilterError] = useState('');

  const [realtimeData, setRealtimeData] = useState(null);
  const [realtimeLoading, setRealtimeLoading] = useState(false);
  const [realtimeError, setRealtimeError] = useState('');
  const [exportingExcel, setExportingExcel] = useState(false);

  // Supporting document preview modal
  const [docModalVoucher, setDocModalVoucher] = useState(null);
  const [failedDocUrls, setFailedDocUrls] = useState({});

  const closeDocModal = () => {
    setDocModalVoucher(null);
    setFailedDocUrls({});
  };

  // Tab 2: Periodic reports submitted by Accountant
  const [reportStatusFilter, setReportStatusFilter] = useState('ALL');
  const [reports, setReports] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState('');

  // Report detail & Owner review modal
  const [selectedReport, setSelectedReport] = useState(null);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'submitted') setActiveTab('submitted');
    else if (tabParam === 'realtime') setActiveTab('realtime');
  }, [searchParams]);

  const validateCustomRange = useCallback((pType, fDate, tDate) => {
    if (pType !== 'CUSTOM') {
      setFilterError('');
      return true;
    }
    if (!fDate || !tDate) {
      setFilterError('Vui lòng chọn đầy đủ Từ ngày và Đến ngày.');
      return false;
    }
    const start = new Date(fDate);
    const end = new Date(tDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setFilterError('Định dạng ngày không hợp lệ.');
      return false;
    }
    if (start > end) {
      setFilterError('Từ ngày không được lớn hơn Đến ngày.');
      return false;
    }
    const diffDays = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1;
    if (diffDays > 366) {
      setFilterError('Khoảng thời gian tùy chọn tối đa 366 ngày.');
      return false;
    }
    setFilterError('');
    return true;
  }, []);

  const fetchRealtime = useCallback(async () => {
    if (!validateCustomRange(periodType, fromDate, toDate)) return;
    setRealtimeLoading(true);
    setRealtimeError('');
    try {
      const params = {
        periodType,
        flowType,
        paymentMethod,
      };
      if (periodType === 'CUSTOM') {
        params.fromDate = fromDate;
        params.toDate = toDate;
      }
      const data = await accountantProcurementApi.getRealtimeCashFlowReport(params);
      setRealtimeData(data || null);
    } catch (err) {
      setRealtimeError(err?.response?.data?.message || err?.message || 'Không thể tải dữ liệu dòng tiền.');
    } finally {
      setRealtimeLoading(false);
    }
  }, [periodType, fromDate, toDate, flowType, paymentMethod, validateCustomRange]);

  const fetchSubmittedReports = useCallback(async () => {
    setReportsLoading(true);
    setReportsError('');
    try {
      const params = reportStatusFilter !== 'ALL' ? { status: reportStatusFilter } : {};
      const list = await accountantProcurementApi.getCashFlowReports(params);
      setReports(Array.isArray(list) ? list : []);
    } catch (err) {
      setReportsError(err?.response?.data?.message || err?.message || 'Không thể tải danh sách báo cáo định kỳ.');
    } finally {
      setReportsLoading(false);
    }
  }, [reportStatusFilter]);

  useEffect(() => {
    fetchRealtime();
  }, [fetchRealtime]);

  useEffect(() => {
    fetchSubmittedReports();
  }, [fetchSubmittedReports]);

  const pendingReviewCount = useMemo(
    () => reports.filter((r) => r.status === 'SUBMITTED').length,
    [reports]
  );

  const handleTabChange = (key) => {
    setActiveTab(key);
    setSearchParams(key === 'submitted' ? { tab: 'submitted' } : {}, { replace: true });
  };

  const handleExportExcel = async () => {
    if (!realtimeData) return;
    setExportingExcel(true);
    try {
      const wb = new ExcelJS.Workbook();
      const summarySheet = wb.addWorksheet('Tổng quan Dòng tiền');
      summarySheet.columns = [
        { header: 'Chỉ tiêu', key: 'metric', width: 34 },
        { header: 'Giá trị (VND)', key: 'value', width: 24 },
        { header: 'So với kỳ trước', key: 'delta', width: 22 },
      ];
      summarySheet.addRow({
        metric: `Kỳ báo cáo: ${realtimeData.period?.current?.label || ''}`,
        value: '',
        delta: `Kỳ trước: ${realtimeData.period?.previous?.label || ''}`,
      });
      summarySheet.addRow({
        metric: 'Tổng Thực Thu (PAID)',
        value: realtimeData.kpis?.cashIn?.current || 0,
        delta: `${realtimeData.kpis?.cashIn?.changePct ?? 0}%`,
      });
      summarySheet.addRow({
        metric: 'Tổng Thực Chi (PAID)',
        value: realtimeData.kpis?.cashOut?.current || 0,
        delta: `${realtimeData.kpis?.cashOut?.changePct ?? 0}%`,
      });
      summarySheet.addRow({
        metric: 'Dòng tiền thuần',
        value: realtimeData.kpis?.netCashFlow?.current || 0,
        delta: `${realtimeData.kpis?.netCashFlow?.changePct ?? 0}%`,
      });
      summarySheet.addRow({
        metric: 'Phiếu chi đang chờ giải ngân',
        value: realtimeData.kpis?.pendingOutAmount || 0,
        delta: `${realtimeData.kpis?.pendingOutCount || 0} phiếu`,
      });
      summarySheet.addRow({
        metric: 'Công nợ NCC còn lại',
        value: realtimeData.liquiditySnapshot?.supplierRemainingDebt || 0,
        delta: `Quá hạn: ${formatVND(realtimeData.liquiditySnapshot?.supplierOverdueDebt || 0)}`,
      });

      const ledgerSheet = wb.addWorksheet('Sổ Dòng tiền Chi tiết');
      ledgerSheet.columns = [
        { header: 'Mã phiếu', key: 'voucherCode', width: 20 },
        { header: 'Ngày chứng từ', key: 'voucherDate', width: 16 },
        { header: 'Loại', key: 'flowType', width: 14 },
        { header: 'Hạng mục', key: 'categoryLabel', width: 28 },
        { header: 'Đối tượng', key: 'recipientName', width: 26 },
        { header: 'Phương thức', key: 'methodLabel', width: 22 },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Số tiền (VND)', key: 'amount', width: 20 },
        { header: 'Nội dung', key: 'paymentReason', width: 40 },
      ];
      (realtimeData.vouchers || []).forEach((v) => {
        ledgerSheet.addRow({
          voucherCode: v.voucherCode,
          voucherDate: formatDate(v.voucherDate),
          flowType: v.flowType === 'CASH_IN' ? 'Phiếu Thu' : 'Phiếu Chi',
          categoryLabel: v.categoryLabel,
          recipientName: v.recipientName,
          methodLabel: v.methodLabel,
          status: VOUCHER_STATUS_META[v.status]?.label || ownerStatusLabel(v.status),
          amount: v.flowType === 'CASH_IN' ? v.amount : -v.amount,
          paymentReason: v.paymentReason || '',
        });
      });

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Bao_Cao_Dong_Tien_${new Date().toISOString().slice(0, 10)}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
      toastSuccess('Đã xuất tệp Excel báo cáo dòng tiền.');
    } catch (err) {
      toastError(err?.message || 'Xuất Excel thất bại.');
    } finally {
      setExportingExcel(false);
    }
  };

  const openReportDetail = (report) => {
    setSelectedReport(report);
    setReviewComment(report.ownerComment || '');
    setReviewError('');
  };

  const handleReviewReport = async () => {
    if (!selectedReport) return;
    if (reviewComment.trim().length > 1000) {
      setReviewError('Ý kiến chỉ đạo tối đa 1.000 ký tự.');
      return;
    }
    setReviewError('');
    setReviewSubmitting(true);
    try {
      const res = await accountantProcurementApi.reviewCashFlowReport(
        selectedReport._id,
        reviewComment.trim()
      );
      const updated = res?.data;
      toastSuccess(`Đã xác nhận xem báo cáo ${selectedReport.code}.`);
      setSelectedReport(updated || null);
      fetchSubmittedReports();
    } catch (err) {
      setReviewError(err?.response?.data?.message || err?.message || 'Không thể xác nhận báo cáo.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const timeSeriesMax = useMemo(() => {
    const series = realtimeData?.charts?.timeSeries || [];
    return Math.max(1, ...series.map((s) => Math.max(Number(s.cashIn || 0), Number(s.cashOut || 0))));
  }, [realtimeData]);

  const voucherColumns = [
    {
      title: 'Mã phiếu',
      dataIndex: 'voucherCode',
      key: 'voucherCode',
      render: (code, r) => (
        <div>
          <strong style={{ color: '#141210' }}>{code}</strong>
          <small>{formatDate(r.voucherDate)}</small>
        </div>
      ),
    },
    {
      title: 'Loại',
      dataIndex: 'flowType',
      key: 'flowType',
      render: (ft) =>
        ft === 'CASH_IN' ? (
          <Tag color="green" style={{ margin: 0 }}>
            Thu
          </Tag>
        ) : (
          <Tag color="volcano" style={{ margin: 0 }}>
            Chi
          </Tag>
        ),
    },
    {
      title: 'Hạng mục & Nội dung',
      dataIndex: 'categoryLabel',
      key: 'categoryLabel',
      render: (cat, r) => (
        <div>
          <strong style={{ fontWeight: 600 }}>{cat}</strong>
          <small>{r.paymentReason || '—'}</small>
        </div>
      ),
    },
    {
      title: 'Đối tượng',
      dataIndex: 'recipientName',
      key: 'recipientName',
      render: (name, r) => (
        <div>
          <span>{name}</span>
          {r.transactionReference && <small>Mã tham chiếu: {r.transactionReference}</small>}
        </div>
      ),
    },
    {
      title: 'Phương thức',
      dataIndex: 'methodLabel',
      key: 'methodLabel',
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st) => {
        const meta = VOUCHER_STATUS_META[st] || { label: ownerStatusLabel(st), color: 'default' };
        return (
          <Tag color={meta.color} style={{ margin: 0 }}>
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Số tiền',
      dataIndex: 'amount',
      key: 'amount',
      align: 'right',
      render: (amt, r) => (
        <span
          className="owner-numeric"
          style={{
            fontWeight: 700,
            color: r.flowType === 'CASH_IN' ? '#15803D' : '#B91C1C',
          }}
        >
          {r.flowType === 'CASH_IN' ? '+' : '-'}
          {formatVND(amt)}
        </span>
      ),
    },
    {
      title: 'Chứng từ',
      key: 'docs',
      align: 'center',
      render: (_, r) =>
        r.supportingDocuments?.length > 0 ? (
          <Button
            size="small"
            icon={<ImageIcon size={14} />}
            onClick={() => setDocModalVoucher(r)}
          >
            {r.supportingDocuments.length} ảnh
          </Button>
        ) : (
          <span style={{ color: '#8A8177', fontSize: 12 }}>—</span>
        ),
    },
  ];

  const reportColumns = [
    {
      title: 'Mã báo cáo',
      dataIndex: 'code',
      key: 'code',
      render: (code, r) => (
        <div>
          <strong style={{ color: '#141210' }}>{code}</strong>
          <small>{r.content?.periodLabel || `${formatDate(r.periodStart)} - ${formatDate(r.periodEnd)}`}</small>
        </div>
      ),
    },
    {
      title: 'Tiêu đề & Ghi chú Kế toán',
      dataIndex: 'title',
      key: 'title',
      render: (title, r) => (
        <div>
          <strong>{title}</strong>
          {r.content?.accountantNote && <small>{r.content.accountantNote}</small>}
        </div>
      ),
    },
    {
      title: 'Thu / Chi / Thuần',
      key: 'kpis',
      render: (_, r) => {
        const k = r.content?.kpis || {};
        const net = Number(k.netCashFlow?.current || 0);
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12 }}>
            <span style={{ color: '#15803D', fontWeight: 600 }}>
              Thu: {formatVND(k.cashIn?.current || 0)}
            </span>
            <span style={{ color: '#B91C1C', fontWeight: 600 }}>
              Chi: {formatVND(k.cashOut?.current || 0)}
            </span>
            <span style={{ color: net >= 0 ? '#141210' : '#B91C1C', fontWeight: 700 }}>
              Thuần: {net >= 0 ? '+' : ''}
              {formatVND(net)}
            </span>
          </div>
        );
      },
    },
    {
      title: 'Kế toán gửi',
      key: 'submittedBy',
      render: (_, r) => (
        <div>
          <span>{r.submittedBy?.fullName || 'Kế toán kho'}</span>
          <small>{formatDateTime(r.submittedAt || r.createdAt)}</small>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (st, r) =>
        st === 'REVIEWED' ? (
          <div>
            <Tag color="green" style={{ margin: 0 }}>
              Đã xác nhận xem
            </Tag>
            {r.reviewedAt && <small>{formatDateTime(r.reviewedAt)}</small>}
          </div>
        ) : (
          <Tag color="gold" style={{ margin: 0 }}>
            Chờ duyệt xem
          </Tag>
        ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'right',
      render: (_, r) => (
        <Button
          type={r.status === 'SUBMITTED' ? 'primary' : 'default'}
          size="small"
          icon={<Eye size={14} />}
          onClick={() => openReportDetail(r)}
        >
          {r.status === 'SUBMITTED' ? 'Xem & Xác nhận' : 'Xem chi tiết'}
        </Button>
      ),
    },
  ];

  const kpis = realtimeData?.kpis;
  const liquidity = realtimeData?.liquiditySnapshot;
  const netVal = Number(kpis?.netCashFlow?.current || 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="owner-page-heading">
        <div>
          <h1>Báo cáo Dòng tiền Thu Chi</h1>
        </div>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        items={[
          {
            key: 'realtime',
            label: (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Wallet size={15} />
                Dòng tiền Thực tế (Real-time)
              </span>
            ),
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                {/* Sticky Filter Bar */}
                <div className="owner-filters">
                  <div className="wms-form-item" style={{ margin: 0 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                      Kỳ báo cáo
                    </label>
                    <Select
                      value={periodType}
                      onChange={setPeriodType}
                      options={PERIOD_OPTIONS}
                      style={{ width: '100%' }}
                      popupClassName="owner-select-popup"
                    />
                  </div>

                  {periodType === 'CUSTOM' && (
                    <>
                      <div className="wms-form-item" style={{ margin: 0 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                          Từ ngày
                        </label>
                        <Input
                          type="date"
                          value={fromDate}
                          onChange={(e) => setFromDate(e.target.value)}
                        />
                      </div>
                      <div className="wms-form-item" style={{ margin: 0 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                          Đến ngày
                        </label>
                        <Input
                          type="date"
                          value={toDate}
                          onChange={(e) => setToDate(e.target.value)}
                        />
                      </div>
                    </>
                  )}

                  <div className="wms-form-item" style={{ margin: 0 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                      Loại phiếu
                    </label>
                    <Select
                      value={flowType}
                      onChange={setFlowType}
                      options={FLOW_OPTIONS}
                      style={{ width: '100%' }}
                      popupClassName="owner-select-popup"
                    />
                  </div>

                  <div className="wms-form-item" style={{ margin: 0 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                      Phương thức
                    </label>
                    <Select
                      value={paymentMethod}
                      onChange={setPaymentMethod}
                      options={METHOD_OPTIONS}
                      style={{ width: '100%' }}
                      popupClassName="owner-select-popup"
                    />
                  </div>

                  <Button
                    icon={<RefreshCw size={14} />}
                    onClick={fetchRealtime}
                    loading={realtimeLoading}
                  >
                    Làm mới
                  </Button>
                  <Button
                    type="primary"
                    icon={<FileSpreadsheet size={14} />}
                    onClick={handleExportExcel}
                    loading={exportingExcel}
                    disabled={!realtimeData}
                  >
                    Xuất Excel
                  </Button>

                  {filterError && (
                    <Alert type="error" showIcon message={filterError} style={{ width: '100%' }} />
                  )}
                </div>

                {realtimeError && <Alert type="error" showIcon message={realtimeError} />}

                <Spin spinning={realtimeLoading}>
                  {realtimeData ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                      {/* 4 KPI Cards */}
                      <div className="owner-metrics">
                        <Card className="owner-metric">
                          <Statistic
                            title={
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <ArrowDownLeft size={15} color="#15803D" />
                                Tổng Thực Thu ({realtimeData.period?.current?.label})
                              </span>
                            }
                            value={formatVND(kpis?.cashIn?.current)}
                            valueStyle={{ color: '#15803D' }}
                          />
                          <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                            {renderDeltaBadge(kpis?.cashIn)}
                            <small style={{ color: '#574F46' }}>{kpis?.cashInCount || 0} phiếu đã thu</small>
                          </div>
                        </Card>

                        <Card className="owner-metric">
                          <Statistic
                            title={
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <ArrowUpRight size={15} color="#B91C1C" />
                                Tổng Thực Chi ({realtimeData.period?.current?.label})
                              </span>
                            }
                            value={formatVND(kpis?.cashOut?.current)}
                            valueStyle={{ color: '#B91C1C' }}
                          />
                          <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                            {renderDeltaBadge(kpis?.cashOut, true)}
                            <small style={{ color: '#574F46' }}>{kpis?.cashOutCount || 0} phiếu đã chi</small>
                          </div>
                        </Card>

                        <Card className="owner-metric">
                          <Statistic
                            title="Dòng tiền thuần"
                            value={`${netVal >= 0 ? '+' : ''}${formatVND(netVal)}`}
                            valueStyle={{ color: netVal >= 0 ? '#15803D' : '#B91C1C' }}
                          />
                          <div style={{ marginTop: 8 }}>
                            {renderDeltaBadge(kpis?.netCashFlow)}
                          </div>
                        </Card>

                        <Card className="owner-metric">
                          <Statistic
                            title={
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <Clock size={15} color="#8A6A46" />
                                Chờ giải ngân & Nợ NCC quá hạn
                              </span>
                            }
                            value={formatVND(kpis?.pendingOutAmount)}
                            valueStyle={{ color: '#8A6A46' }}
                          />
                          <div style={{ marginTop: 8, fontSize: 12, color: '#574F46', display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span>{kpis?.pendingOutCount || 0} phiếu chi chờ giải ngân</span>
                            <span>
                              Nợ NCC quá hạn:{' '}
                              <strong style={{ color: (liquidity?.supplierOverdueDebt || 0) > 0 ? '#B91C1C' : '#15803D' }}>
                                {formatVND(liquidity?.supplierOverdueDebt)}
                              </strong>
                            </span>
                          </div>
                        </Card>
                      </div>

                      {/* Charts & Breakdowns */}
                      <div className="owner-report-chart-grid">
                        {/* Trend Panel */}
                        <div className="owner-content-panel">
                          <h2 style={{ marginBottom: 16 }}>Biến động Thu - Chi theo thời gian</h2>
                          {(realtimeData.charts?.timeSeries || []).length === 0 ? (
                            <Empty description="Chưa có giao dịch đã hoàn tất trong kỳ này." />
                          ) : (
                            <>
                              <div style={{ display: 'flex', gap: 16, marginBottom: 12, fontSize: 12 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ width: 10, height: 10, borderRadius: 2, background: '#15803D' }} />
                                  Thực Thu
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ width: 10, height: 10, borderRadius: 2, background: '#8A6A46' }} />
                                  Thực Chi
                                </span>
                              </div>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-end',
                                  gap: 12,
                                  overflowX: 'auto',
                                  padding: '16px 8px 8px',
                                  minHeight: 220,
                                  borderBottom: '1px solid #E5DDD2',
                                }}
                              >
                                {realtimeData.charts.timeSeries.map((pt) => {
                                  const inH = Math.max(4, Math.round((pt.cashIn / timeSeriesMax) * 160));
                                  const outH = Math.max(4, Math.round((pt.cashOut / timeSeriesMax) * 160));
                                  return (
                                    <Tooltip
                                      key={pt.key}
                                      rootClassName="owner-tooltip"
                                      title={
                                        <div>
                                          <div><strong>{pt.label}</strong></div>
                                          <div>Thu: {formatVND(pt.cashIn)}</div>
                                          <div>Chi: {formatVND(pt.cashOut)}</div>
                                          <div>Thuần: {pt.net >= 0 ? '+' : ''}{formatVND(pt.net)}</div>
                                        </div>
                                      }
                                    >
                                      <div
                                        style={{
                                          flex: '1 0 46px',
                                          maxWidth: 72,
                                          display: 'flex',
                                          flexDirection: 'column',
                                          alignItems: 'center',
                                          gap: 6,
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 164 }}>
                                          <div
                                            style={{
                                              width: 14,
                                              height: pt.cashIn > 0 ? inH : 2,
                                              background: '#15803D',
                                              borderRadius: '3px 3px 0 0',
                                            }}
                                          />
                                          <div
                                            style={{
                                              width: 14,
                                              height: pt.cashOut > 0 ? outH : 2,
                                              background: '#8A6A46',
                                              borderRadius: '3px 3px 0 0',
                                            }}
                                          />
                                        </div>
                                        <span style={{ fontSize: 11, color: '#574F46', whiteSpace: 'nowrap' }}>
                                          {pt.label}
                                        </span>
                                      </div>
                                    </Tooltip>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </div>

                        {/* Breakdown Panel */}
                        <div className="owner-content-panel" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                          <div>
                            <h2 style={{ marginBottom: 14 }}>Cơ cấu Khoản Chi theo Hạng mục</h2>
                            {(realtimeData.charts?.outBreakdown || []).length === 0 ? (
                              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có khoản chi trong kỳ." />
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                {realtimeData.charts.outBreakdown.map((item) => (
                                  <div key={item.category} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                                      <span style={{ fontWeight: 600, color: '#141210' }}>
                                        {item.label} <small style={{ color: '#574F46' }}>({item.count} phiếu)</small>
                                      </span>
                                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                                        {formatVND(item.amount)} ({item.sharePct}%)
                                      </strong>
                                    </div>
                                    <div style={{ height: 8, background: '#F3EDE4', borderRadius: 4, overflow: 'hidden' }}>
                                      <div
                                        style={{
                                          width: `${Math.min(100, Math.max(2, item.sharePct))}%`,
                                          height: '100%',
                                          background: '#8A6A46',
                                        }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div style={{ borderTop: '1px solid #E5DDD2', paddingTop: 16 }}>
                            <h3 style={{ marginBottom: 10 }}>Cơ cấu theo Phương thức thanh toán</h3>
                            {(realtimeData.charts?.methodBreakdown || []).length === 0 ? (
                              <span style={{ fontSize: 13, color: '#574F46' }}>Chưa có dữ liệu.</span>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {realtimeData.charts.methodBreakdown.map((m) => (
                                  <div
                                    key={m.method}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      padding: '8px 12px',
                                      background: '#FAF7F2',
                                      borderRadius: 6,
                                      fontSize: 13,
                                    }}
                                  >
                                    <strong>{m.label}</strong>
                                    <div style={{ display: 'flex', gap: 14, fontVariantNumeric: 'tabular-nums' }}>
                                      <span style={{ color: '#15803D' }}>Thu: {formatVND(m.cashIn)}</span>
                                      <span style={{ color: '#B91C1C' }}>Chi: {formatVND(m.cashOut)}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Top 5 Outflows */}
                      {(realtimeData.topOutflows || []).length > 0 && (
                        <div className="owner-content-panel">
                          <h2 style={{ marginBottom: 12 }}>Top 5 khoản chi lớn nhất trong kỳ</h2>
                          <div className="owner-table-region">
                            <Table
                              className="owner-table"
                              rowKey="_id"
                              size="small"
                              pagination={false}
                              dataSource={realtimeData.topOutflows}
                              columns={[
                                { title: 'Mã phiếu', dataIndex: 'voucherCode', key: 'voucherCode' },
                                { title: 'Hạng mục', dataIndex: 'categoryLabel', key: 'categoryLabel' },
                                { title: 'Đối tượng nhận', dataIndex: 'recipientName', key: 'recipientName' },
                                { title: 'Lý do chi', dataIndex: 'paymentReason', key: 'paymentReason' },
                                {
                                  title: 'Ngày chi',
                                  dataIndex: 'voucherDate',
                                  key: 'voucherDate',
                                  render: formatDate,
                                },
                                {
                                  title: 'Số tiền',
                                  dataIndex: 'amount',
                                  key: 'amount',
                                  align: 'right',
                                  render: (val) => (
                                    <strong style={{ color: '#B91C1C' }}>{formatVND(val)}</strong>
                                  ),
                                },
                              ]}
                            />
                          </div>
                        </div>
                      )}

                      {/* Read-only Cash Flow Voucher Ledger */}
                      <div className="owner-content-panel">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                          <h2 style={{ margin: 0 }}>
                            Sổ dòng tiền chi tiết ({(realtimeData.vouchers || []).length} chứng từ)
                          </h2>
                        </div>
                        <div className="owner-table-region">
                          <Table
                            className="owner-table"
                            rowKey="_id"
                            dataSource={realtimeData.vouchers || []}
                            columns={voucherColumns}
                            scroll={{ x: 900 }}
                            pagination={{ pageSize: 10, showSizeChanger: false }}
                            locale={{ emptyText: 'Không có phiếu thu chi nào trong kỳ lọc.' }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    !realtimeLoading && <Empty description="Chưa có dữ liệu dòng tiền." />
                  )}
                </Spin>
              </div>
            ),
          },
          {
            key: 'submitted',
            label: (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <FileText size={15} />
                Báo cáo Kỳ Kế toán gửi
                {pendingReviewCount > 0 && (
                  <Badge count={pendingReviewCount} style={{ backgroundColor: '#8A6A46' }} />
                )}
              </span>
            ),
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className="owner-filters">
                  <div className="wms-form-item" style={{ margin: 0 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6, color: '#574F46' }}>
                      Trạng thái duyệt
                    </label>
                    <Select
                      value={reportStatusFilter}
                      onChange={setReportStatusFilter}
                      options={REPORT_STATUS_OPTIONS}
                      style={{ width: '100%' }}
                      popupClassName="owner-select-popup"
                    />
                  </div>
                  <Button
                    icon={<RefreshCw size={14} />}
                    onClick={fetchSubmittedReports}
                    loading={reportsLoading}
                  >
                    Làm mới
                  </Button>
                </div>

                {reportsError && <Alert type="error" showIcon message={reportsError} />}

                <div className="owner-content-panel">
                  <h2 style={{ marginBottom: 14 }}>Danh sách Báo cáo Dòng tiền định kỳ</h2>
                  <div className="owner-table-region">
                    <Table
                      className="owner-table"
                      rowKey="_id"
                      loading={reportsLoading}
                      dataSource={reports}
                      columns={reportColumns}
                      scroll={{ x: 860 }}
                      pagination={{ pageSize: 10, showSizeChanger: false }}
                      locale={{ emptyText: 'Chưa có báo cáo dòng tiền nào được Kế toán gửi lên.' }}
                    />
                  </div>
                </div>
              </div>
            ),
          },
        ]}
      />

      {/* Modal: Supporting Document Images */}
      <Modal
        open={Boolean(docModalVoucher)}
        onCancel={closeDocModal}
        footer={[
          <Button key="close" onClick={closeDocModal}>
            Đóng
          </Button>,
        ]}
        title={`Chứng từ đính kèm — ${docModalVoucher?.voucherCode || ''}`}
        width={680}
        rootClassName="owner-modal-root"
        className="owner-modal"
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
          {(docModalVoucher?.supportingDocuments || []).map((doc, idx) => {
            const url = typeof doc === 'string' ? doc : doc?.url;
            const docKey = `${docModalVoucher?.voucherCode || ''}-${idx}-${url || ''}`;
            const isBroken = !url || Boolean(failedDocUrls[docKey]);
            if (isBroken) {
              return (
                <div
                  key={docKey}
                  style={{
                    border: '1px dashed #D6CBC0',
                    borderRadius: 8,
                    height: 220,
                    background: '#FAF7F2',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    padding: 16,
                    textAlign: 'center',
                    color: '#7A7167',
                  }}
                >
                  <ImageIcon size={28} strokeWidth={1.6} />
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#574F46' }}>
                    Không tải được ảnh chứng từ {idx + 1}
                  </div>
                  <div style={{ fontSize: 12 }}>
                    Tệp ảnh không tồn tại hoặc đã bị xóa khỏi máy chủ lưu trữ.
                  </div>
                </div>
              );
            }
            return (
              <a
                key={docKey}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  border: '1px solid #E5DDD2',
                  borderRadius: 8,
                  overflow: 'hidden',
                  display: 'block',
                  background: '#FAF7F2',
                }}
              >
                <img
                  src={url}
                  alt={`Chứng từ ${idx + 1}`}
                  onError={() =>
                    setFailedDocUrls((prev) => ({
                      ...prev,
                      [docKey]: true,
                    }))
                  }
                  style={{ width: '100%', height: 220, objectFit: 'contain', display: 'block' }}
                />
              </a>
            );
          })}
        </div>
      </Modal>

      {/* Modal: Periodic Report Detail & Owner Review */}
      <Modal
        open={Boolean(selectedReport)}
        onCancel={() => setSelectedReport(null)}
        footer={null}
        title={
          selectedReport
            ? `${selectedReport.code} — ${selectedReport.title}`
            : 'Chi tiết báo cáo dòng tiền'
        }
        width={780}
        rootClassName="owner-modal-root"
        className="owner-modal"
      >
        {selectedReport && (
          <div className="owner-detail-body">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 13, color: '#574F46' }}>
                Kỳ báo cáo: <strong>{selectedReport.content?.periodLabel || '—'}</strong> · Gửi bởi{' '}
                <strong>{selectedReport.submittedBy?.fullName || 'Kế toán kho'}</strong> lúc{' '}
                {formatDateTime(selectedReport.submittedAt || selectedReport.createdAt)}
              </span>
              {selectedReport.status === 'REVIEWED' ? (
                <Tag color="green" icon={<CheckCircle2 size={13} />} style={{ margin: 0 }}>
                  Đã xác nhận xem
                </Tag>
              ) : (
                <Tag color="gold" style={{ margin: 0 }}>
                  Chờ Chủ cửa hàng xác nhận
                </Tag>
              )}
            </div>

            {/* Frozen KPI Snapshot */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
              <div style={{ padding: 14, borderRadius: 8, background: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                <div style={{ fontSize: 12, color: '#166534' }}>Tổng Thực Thu</div>
                <strong style={{ fontSize: 18, color: '#15803D' }}>
                  {formatVND(selectedReport.content?.kpis?.cashIn?.current)}
                </strong>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA' }}>
                <div style={{ fontSize: 12, color: '#991B1B' }}>Tổng Thực Chi</div>
                <strong style={{ fontSize: 18, color: '#B91C1C' }}>
                  {formatVND(selectedReport.content?.kpis?.cashOut?.current)}
                </strong>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: '#FAF7F2', border: '1px solid #E5DDD2' }}>
                <div style={{ fontSize: 12, color: '#574F46' }}>Dòng tiền Thuần</div>
                <strong
                  style={{
                    fontSize: 18,
                    color:
                      Number(selectedReport.content?.kpis?.netCashFlow?.current || 0) >= 0
                        ? '#15803D'
                        : '#B91C1C',
                  }}
                >
                  {Number(selectedReport.content?.kpis?.netCashFlow?.current || 0) >= 0 ? '+' : ''}
                  {formatVND(selectedReport.content?.kpis?.netCashFlow?.current)}
                </strong>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: '#FAF7F2', border: '1px solid #E5DDD2' }}>
                <div style={{ fontSize: 12, color: '#574F46' }}>Nợ NCC quá hạn</div>
                <strong style={{ fontSize: 18, color: '#8A6A46' }}>
                  {formatVND(selectedReport.content?.liquiditySnapshot?.supplierOverdueDebt)}
                </strong>
              </div>
            </div>

            {selectedReport.summary && (
              <div>
                <h4 style={{ margin: '0 0 6px' }}>Tóm tắt số liệu</h4>
                <p style={{ margin: 0, fontSize: 13, color: '#3F3A34' }}>{selectedReport.summary}</p>
              </div>
            )}

            {selectedReport.content?.accountantNote && (
              <div style={{ padding: 14, borderRadius: 8, background: '#FAF7F2', border: '1px solid #D4B48C' }}>
                <h4 style={{ margin: '0 0 6px', color: '#8A6A46' }}>Ghi chú & Đề xuất của Kế toán</h4>
                <p style={{ margin: 0, fontSize: 13, whiteSpace: 'pre-wrap' }}>
                  {selectedReport.content.accountantNote}
                </p>
              </div>
            )}

            {(selectedReport.content?.outBreakdown || []).length > 0 && (
              <div>
                <h4 style={{ margin: '0 0 10px' }}>Cơ cấu Khoản Chi tại thời điểm chốt</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {selectedReport.content.outBreakdown.map((item) => (
                    <div
                      key={item.category}
                      style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}
                    >
                      <span>
                        {item.label} ({item.count} phiếu)
                      </span>
                      <strong>
                        {formatVND(item.amount)} ({item.sharePct}%)
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Owner Review Section */}
            <div style={{ borderTop: '1px solid #E5DDD2', paddingTop: 16 }}>
              {selectedReport.status === 'REVIEWED' ? (
                <div style={{ padding: 14, borderRadius: 8, background: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#166534', marginBottom: 4 }}>
                    Đã xác nhận bởi {selectedReport.reviewedBy?.fullName || 'Chủ cửa hàng'} lúc{' '}
                    {formatDateTime(selectedReport.reviewedAt)}
                  </div>
                  <div style={{ fontSize: 13, color: '#141210' }}>
                    {selectedReport.ownerComment
                      ? `Chỉ đạo / Phản hồi: ${selectedReport.ownerComment}`
                      : 'Không có ghi chú phản hồi thêm.'}
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#141210' }}>
                    Ý kiến chỉ đạo / Phản hồi cho Kế toán (tùy chọn)
                  </label>
                  <TextArea
                    rows={3}
                    maxLength={1000}
                    showCount
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Ví dụ: Đã nắm tình hình dòng tiền tháng này, ưu tiên thanh toán các khoản nợ NCC đến hạn..."
                  />
                  {reviewError && <Alert type="error" showIcon message={reviewError} />}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                    <Button onClick={() => setSelectedReport(null)}>Đóng</Button>
                    <Button
                      type="primary"
                      icon={<CheckCircle2 size={15} />}
                      loading={reviewSubmitting}
                      onClick={handleReviewReport}
                    >
                      Xác nhận đã xem
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
