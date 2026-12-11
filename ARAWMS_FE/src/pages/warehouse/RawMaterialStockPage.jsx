/*
 * File: RawMaterialStockPage.jsx
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Xem tồn kho nguyên phụ liệu (Quản lý kho, Nhân viên kho). Trang chỉ đọc gồm: thẻ tổng quan
 * (UC-015: dưới ngưỡng an toàn, hết hàng; tồn lâu theo FIFO; chờ lên kệ), bộ lọc, bảng tồn theo mã,
 * xuất Excel và ngăn chi tiết (cuộn vải / lô phụ liệu, phân bổ theo ô kệ, lịch sử nhập – xuất).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer, ZoomIn } from 'lucide-react';
import { materialStockService } from '../../services/materialStockService';
import { materialUnitLabel } from '../../utils/materialUnits';
import { code128Svg } from '../../utils/barcodePrint';
import { printMaterialLabels } from '../../utils/materialLabelPrint';
import '../../styles/finishedGoods.css';
import '../../styles/warehouseReport.css';
import '../../styles/defectWarehouse.css';
import '../../styles/rawMaterialStock.css';
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';
import MaterialBarcodeTimeline from '../../components/warehouse/MaterialBarcodeTimeline';
import { useAuth } from '../../hooks/useAuth';

// Định dạng số, ngày theo kiểu Việt Nam
const nf = (value) => (Number(value) || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const date = (value) => (value ? new Date(value).toLocaleDateString('vi-VN') : '—');
const dateTime = (value) => (value ? new Date(value).toLocaleString('vi-VN') : '—');
const qty = (value, unit) => `${nf(value)} ${materialUnitLabel(unit)}`;

const MATERIAL_TYPE = { FABRIC: 'Vải', AUXILIARY: 'Phụ liệu' };
// UC-043, UC-015 - Nhãn tình trạng tồn: [chữ, lớp màu của fg-status]
const STOCK_STATUS = { OK: ['Đủ hàng', ''], LOW: ['Dưới ngưỡng', 'warn'], OUT: ['Hết hàng', 'danger'] };
const ROLL_STATUS = { PENDING_QC: 'Chờ kiểm', QC_PASSED: 'Đạt, chờ lên kệ', IN_STOCK: 'Trong kho', REMNANT_RETURNED: 'Vải thừa trả về', DEFECTIVE: 'Lỗi cách ly' };
const LOT_STATUS = { PENDING_PUTAWAY: 'Chờ lên kệ', IN_STOCK: 'Trong kho', QUARANTINED: 'Cách ly' };
const QUALITY = { ACCEPTED: 'Đạt', REJECTED: 'Không đạt' };
const WAREHOUSE = { RAW_MATERIAL: 'Kho NPL', DEFECT_QUARANTINE: 'Khu hàng lỗi' };
const EMPTY_FILTERS = { search: '', materialType: '', category: '', supplierId: '', stockStatus: '', active: 'active', flag: '' };
const PAGE_SIZE = 20;

/** UC-043, UC-015 - Nhãn màu tình trạng tồn của một mã. */
function StockStatus({ value }) {
  const [label, tone] = STOCK_STATUS[value] || STOCK_STATUS.OK;
  return <span className={`fg-status ${tone}`}>{label}</span>;
}

/** Bảng dùng chung trong ngăn chi tiết: columns = [[tiêu đề, hàm hiển thị, căn phải?], ...]. */
function Table({ columns, rows, empty }) {
  if (!rows?.length) return <p className="fg-empty">{empty}</p>;
  return <div className="product-table-scroll"><table className="product-table wr-table">
    <thead><tr>{columns.map(([title, , right]) => <th key={title} className={right ? 'rms-num' : ''}>{title}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={row.id || index}>{columns.map(([title, render, right]) =>
      <td key={title} className={right ? 'rms-num' : ''}>{render(row)}</td>)}</tr>)}</tbody>
  </table></div>;
}

/**
 * UC-043 - Xuất danh sách tồn (theo bộ lọc đang chọn) ra file Excel.
 * @param {object[]} items Các dòng tồn trả về từ API (all=1).
 */
async function exportExcel(items) {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Tồn kho NPL');
  sheet.columns = [
    { header: 'Mã NPL', key: 'materialCode', width: 16 }, { header: 'Tên', key: 'materialName', width: 30 },
    { header: 'Loại', key: 'type', width: 10 }, { header: 'Danh mục', key: 'categoryName', width: 18 },
    { header: 'Nhà cung cấp', key: 'supplierName', width: 24 }, { header: 'Màu', key: 'color', width: 12 },
    { header: 'Khổ (cm)', key: 'widthCm', width: 10 }, { header: 'GSM', key: 'gsm', width: 8 },
    { header: 'ĐVT', key: 'unit', width: 8 }, { header: 'Tồn thực tế', key: 'onHand', width: 13 },
    { header: 'Đang giữ', key: 'reserved', width: 11 }, { header: 'Khả dụng', key: 'available', width: 11 },
    { header: 'Chờ lên kệ', key: 'pendingPutaway', width: 12 }, { header: 'Ngưỡng an toàn', key: 'safetyStockThreshold', width: 14 },
    { header: 'Tình trạng', key: 'status', width: 14 }, { header: 'Số cuộn / lô', key: 'pieceCount', width: 12 },
    { header: 'Cuộn / lô tồn lâu', key: 'agingCount', width: 15 }, { header: 'Đang dùng', key: 'active', width: 10 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of items) {
    sheet.addRow({ ...row, type: MATERIAL_TYPE[row.materialType] || row.materialType, unit: materialUnitLabel(row.unit),
      status: STOCK_STATUS[row.stockStatus]?.[0] || row.stockStatus, active: row.isActive ? 'Có' : 'Không' });
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Ton_Kho_Nguyen_Phu_Lieu_${new Date().toISOString().slice(0, 10)}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Ảnh barcode Code128 thu nhỏ; nhấn vào để phóng to. */
function BarcodeThumb({ value, sublabel, onZoom }) {
  if (!value) return '—';
  let src = '';
  try {
    src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code128Svg(value))}`;
  } catch {
    return <code>{value}</code>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <code>{value}</code>
        {sublabel && <small style={{ color: '#71675c', fontSize: 11 }}>· {sublabel}</small>}
      </div>
      <button
        type="button"
        onClick={onZoom}
        title="Nhấn để phóng to barcode"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          padding: '3px 6px',
          background: '#FFFFFF',
          border: '1px solid #DFD5C8',
          borderRadius: 6,
          cursor: 'pointer',
        }}
      >
        <img src={src} alt={value} style={{ height: 26, width: 'auto', maxWidth: 118, display: 'block' }} />
        <ZoomIn size={12} style={{ color: '#8A6A46', flexShrink: 0 }} />
      </button>
    </div>
  );
}

/** UC-043 - Ngăn chi tiết một mã: cuộn vải / lô phụ liệu, phân bổ theo ô kệ và lịch sử nhập – xuất. */
function MaterialDrawer({ materialId, onClose }) {
  const [detail, setDetail] = useState(null);
  const [tab, setTab] = useState('pieces');
  const [history, setHistory] = useState(null);
  const [range, setRange] = useState({ from: '', to: '' });
  const [historyPage, setHistoryPage] = useState(1);
  const [error, setError] = useState('');
  const [zoomed, setZoomed] = useState(null);

  // UC-043 - Tải chi tiết cuộn / lô và phân bổ vị trí khi mở ngăn
  useEffect(() => {
    let cancelled = false;
    setDetail(null); setError(''); setTab('pieces'); setHistory(null); setHistoryPage(1); setZoomed(null);
    materialStockService.detail(materialId)
      .then((response) => { if (!cancelled) setDetail(response.data); })
      .catch((requestError) => { if (!cancelled) setError(requestError.message); });
    return () => { cancelled = true; };
  }, [materialId]);

  // UC-043 - Tải lịch sử nhập – xuất khi mở tab lịch sử hoặc đổi trang / khoảng ngày
  useEffect(() => {
    if (tab !== 'history') return undefined;
    let cancelled = false;
    materialStockService.history(materialId, { ...range, page: historyPage, limit: 20 })
      .then((response) => { if (!cancelled) setHistory(response.data); })
      .catch((requestError) => { if (!cancelled) setError(requestError.message); });
    return () => { cancelled = true; };
  }, [materialId, tab, range, historyPage]);

  const material = detail?.material;
  const isFabric = material?.materialType === 'FABRIC';
  const buildLabel = (row, isRoll) => ({
    barcode: isRoll ? row.rollBarcode : row.lotBarcode,
    materialCode: material?.materialCode || '',
    materialName: material?.materialName || '',
    supplierName: row.supplierName || material?.supplierName || 'Chưa xác định',
    color: material?.color || '',
    widthCm: isRoll ? (row.widthCm || material?.widthCm) : material?.widthCm,
    lotOrRollCode: isRoll
      ? [row.supplierRollCode, row.supplierLotCode].filter(Boolean).join(' · ')
      : (row.supplierLotCode || ''),
    receivedAt: row.inboundAt,
    locationCodes: isRoll
      ? (row.locationCode ? [row.locationCode] : [])
      : (row.locations || []).map((l) => l.locationCode).filter(Boolean),
    quality: (isRoll ? row.status === 'DEFECTIVE' : row.quality === 'REJECTED') ? 'REJECTED' : 'ACCEPTED',
  });
  const printOne = (label) => {
    try {
      setError('');
      printMaterialLabels([label]);
    } catch (printError) {
      setError(printError.message || 'Không mở được cửa sổ in tem.');
    }
  };
  const tabs = [
    { key: 'pieces', label: isFabric ? `Cuộn vải (${detail?.rolls.length ?? 0})` : `Lô phụ liệu (${detail?.lots.length ?? 0})` },
    { key: 'locations', label: `Theo vị trí (${detail?.byLocation.length ?? 0})` },
    { key: 'history', label: 'Lịch sử nhập – xuất' },
  ];

  return <div className="wr-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="rms-drawer" role="dialog" aria-modal="true" aria-label="Chi tiết tồn nguyên phụ liệu">
      <div className="wr-panel-head">
        <h2>{material ? `${material.materialCode} · ${material.materialName}` : 'Chi tiết nguyên phụ liệu'}</h2>
        <button type="button" className="wr-close" aria-label="Đóng" onClick={onClose}>×</button>
      </div>
      {error && <p className="finished-goods-message error" role="alert">{error}</p>}
      {!detail ? !error && <p className="fg-empty">Đang tải chi tiết…</p> : <>
        {/* Thư viện ảnh mẫu nguyên phụ liệu */}
        {(() => {
          const detailImages = Array.isArray(material.images) && material.images.length > 0
            ? material.images
            : (material.imageUrl ? [{ url: material.imageUrl }] : []);
          return (
            <div style={{
              padding: '10px 12px', marginBottom: 14,
              background: '#FAF7F2', border: '1px solid #E3D9CD', borderRadius: 10,
            }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#8A6A46', textTransform: 'uppercase', marginBottom: 8 }}>
                Ảnh mẫu nguyên phụ liệu ({detailImages.length})
              </div>
              {detailImages.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {detailImages.map((img, idx) => (
                    <a
                      key={`${img.url}-${idx}`}
                      href={img.url}
                      target="_blank"
                      rel="noreferrer"
                      title="Xem ảnh kích thước đầy đủ"
                      style={{
                        width: 72, height: 72, borderRadius: 8,
                        border: idx === 0 ? '2px solid #8A6A46' : '1px solid #E3D9CD',
                        background: '#FFFFFF', overflow: 'hidden', display: 'block', flexShrink: 0,
                      }}
                    >
                      <img src={img.url} alt={`${material.materialName} #${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </a>
                  ))}
                </div>
              ) : (
                <span style={{ fontSize: 13, color: '#786E63' }}>Chưa đính kèm ảnh cho nguyên phụ liệu này.</span>
              )}
            </div>
          );
        })()}
        {/* UC-043 - Thông tin chung và số tồn của mã */}
        <dl className="rms-info">
          <div><dt>Loại</dt><dd>{MATERIAL_TYPE[material.materialType]}</dd></div>
          <div><dt>Danh mục</dt><dd>{material.categoryName || '—'}</dd></div>
          <div><dt>Nhà cung cấp</dt><dd>{material.supplierName || '—'}</dd></div>
          <div><dt>Màu / Khổ / GSM</dt><dd>{[material.color || '—', material.widthCm ? `${nf(material.widthCm)} cm` : '—', material.gsm ?? '—'].join(' / ')}</dd></div>
          <div><dt>Tồn thực tế</dt><dd>{qty(material.onHand, material.unit)}</dd></div>
          <div><dt>Đang giữ</dt><dd>{qty(material.reserved, material.unit)}</dd></div>
          <div><dt>Khả dụng</dt><dd>{qty(material.available, material.unit)}</dd></div>
          <div><dt>Chờ lên kệ</dt><dd>{qty(material.pendingPutaway, material.unit)}</dd></div>
          <div><dt>Ngưỡng an toàn</dt><dd>{qty(material.safetyStockThreshold, material.unit)}</dd></div>
          <div><dt>Tình trạng</dt><dd><StockStatus value={material.stockStatus} /></dd></div>
          <div><dt>Hạn tồn FIFO</dt><dd>{material.agingLimitDays} ngày</dd></div>
        </dl>
        <div role="tablist" className="dw-tabs">{tabs.map((item) => <button key={item.key} type="button" role="tab"
          aria-selected={tab === item.key} className={tab === item.key ? 'is-active' : ''} onClick={() => setTab(item.key)}>{item.label}</button>)}</div>

        {/* UC-043 - Cuộn vải theo FIFO: cuộn nhập trước đứng trên, cuộn quá hạn tồn được tô đỏ */}
        {tab === 'pieces' && isFabric && <Table rows={detail.rolls} empty="Không còn cuộn vải nào trong kho." columns={[
          ['Cây vải & Barcode', (row) => {
            const label = buildLabel(row, true);
            const supplierCode = [row.supplierRollCode, row.supplierLotCode].filter(Boolean).join(' · ');
            return <BarcodeThumb value={row.rollBarcode} sublabel={supplierCode} onZoom={() => setZoomed({ label, extra: `${nf(row.remainingMeters)} / ${nf(row.initialMeters)} m · Vị trí: ${row.locationCode || 'Chưa lên kệ'}` })} />;
          }],
          ['Còn / ban đầu', (row) => (
            <div>
              <strong>{nf(row.remainingMeters)} / {nf(row.initialMeters)} m</strong>
              {row.widthCm && <small style={{ display: 'block', color: '#71675c', fontSize: 11 }}>Khổ {nf(row.widthCm)} cm</small>}
            </div>
          ), true],
          ['Vị trí', (row) => row.locationCode || 'Chưa lên kệ'],
          ['Ngày nhập', (row) => (
            <div>
              <div>{date(row.inboundAt)}</div>
              <small className={row.isAging ? 'rms-aging' : ''} style={{ fontSize: 11, color: row.isAging ? undefined : '#71675c' }}>
                {row.ageDays != null ? `${row.ageDays} ngày` : '—'}
              </small>
            </div>
          )],
          ['Trạng thái', (row) => `${ROLL_STATUS[row.status] || row.status}${row.isRemnant ? ' · vải thừa' : ''}`],
          ['Thao tác', (row) => (
            <button
              type="button"
              className="btn-ara-secondary"
              onClick={() => printOne(buildLabel(row, true))}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 9px', fontSize: 12, whiteSpace: 'nowrap' }}
            >
              <Printer size={13} /> In tem
            </button>
          ), true],
        ]} />}
        {/* UC-043 - Lô phụ liệu theo FIFO kèm các ô kệ đang chứa lô và phần chưa lên kệ */}
        {tab === 'pieces' && !isFabric && <Table rows={detail.lots} empty="Không còn lô phụ liệu nào trong kho." columns={[
          ['Lô & Barcode', (row) => {
            const label = buildLabel(row, false);
            return <BarcodeThumb value={row.lotBarcode} sublabel={row.supplierLotCode || ''} onZoom={() => setZoomed({ label, extra: `${nf(row.remainingQty)} / ${qty(row.initialQty, material.unit)}` })} />;
          }],
          ['Còn / ban đầu', (row) => (
            <div>
              <strong>{nf(row.remainingQty)} / {qty(row.initialQty, material.unit)}</strong>
              {row.quality && <small style={{ display: 'block', color: '#71675c', fontSize: 11 }}>{QUALITY[row.quality] || row.quality}</small>}
            </div>
          ), true],
          ['Vị trí', (row) => [...row.locations.map((item) => `${item.locationCode} (${nf(item.quantity)})`),
            ...(row.unplacedQty > 0 ? [`Chưa lên kệ (${nf(row.unplacedQty)})`] : [])].join(', ') || '—'],
          ['Ngày nhập', (row) => (
            <div>
              <div>{date(row.inboundAt)}</div>
              <small className={row.isAging ? 'rms-aging' : ''} style={{ fontSize: 11, color: row.isAging ? undefined : '#71675c' }}>
                {row.ageDays != null ? `${row.ageDays} ngày` : '—'}
              </small>
            </div>
          )],
          ['Trạng thái', (row) => LOT_STATUS[row.status] || row.status],
          ['Thao tác', (row) => (
            <button
              type="button"
              className="btn-ara-secondary"
              onClick={() => printOne(buildLabel(row, false))}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 9px', fontSize: 12, whiteSpace: 'nowrap' }}
            >
              <Printer size={13} /> In tem
            </button>
          ), true],
        ]} />}
        {/* UC-043 - Tổng lượng của mã trên từng ô kệ */}
        {tab === 'locations' && <Table rows={detail.byLocation} empty="Mã này chưa nằm trên ô kệ nào." columns={[
          ['Ô kệ', (row) => row.locationCode || 'Chưa lên kệ'],
          [isFabric ? 'Số cuộn' : 'Số lô', (row) => nf(row.pieces), true],
          ['Số lượng', (row) => qty(row.quantity, material.unit), true],
        ]} />}
        {/* UC-043 - Lịch sử nhập – xuất: lọc theo ngày, tổng nhập / xuất của khoảng đã lọc */}
        {tab === 'history' && <>
          <div className="rms-history-filter wr-period">
            <label>Từ ngày<input type="date" value={range.from} onChange={(event) => { setHistoryPage(1); setRange((current) => ({ ...current, from: event.target.value })); }} /></label>
            <label>Đến ngày<input type="date" value={range.to} min={range.from || undefined} onChange={(event) => { setHistoryPage(1); setRange((current) => ({ ...current, to: event.target.value })); }} /></label>
            {history && <span>Tổng nhập <strong className="rms-in">{qty(history.totals.inbound, history.unit)}</strong> · Tổng xuất <strong className="rms-out">{qty(history.totals.outbound, history.unit)}</strong></span>}
          </div>
          {!history ? <p className="fg-empty">Đang tải lịch sử…</p> : <>
            <Table rows={history.items} empty="Chưa có giao dịch nào trong khoảng này." columns={[
              ['Thời gian', (row) => dateTime(row.createdAt)],
              ['Nghiệp vụ', (row) => <>{row.label}{row.warehouseType !== 'RAW_MATERIAL' && <small> · {WAREHOUSE[row.warehouseType] || row.warehouseType}</small>}</>],
              ['Số lượng', (row) => <span className={row.quantityChange >= 0 ? 'rms-in' : 'rms-out'}>{row.quantityChange > 0 ? '+' : ''}{nf(row.quantityChange)}</span>, true],
              ['Tồn trước → sau', (row) => `${nf(row.onHandBefore)} → ${nf(row.onHandAfter)}`, true],
              ['Cuộn / lô', (row) => (row.pieceCode ? <code>{row.pieceCode}</code> : '—')],
              ['Vị trí', (row) => row.locationCode || '—'],
              ['Người thực hiện', (row) => row.performedBy || '—'],
              ['Ghi chú', (row) => row.note || '—'],
            ]} />
            <Pager page={history.page} limit={history.limit} total={history.total} onChange={setHistoryPage} />
          </>}
        </>}
      </>}
    </aside>
    {zoomed && (
      <div
        role="presentation"
        onMouseDown={(event) => { if (event.target === event.currentTarget) setZoomed(null); }}
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.55)',
          zIndex: 10020,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Phóng to barcode ${zoomed.label.barcode}`}
          style={{
            width: 'min(520px, 100%)',
            background: '#FFFFFF',
            borderRadius: 14,
            padding: '1.25rem 1.4rem',
            boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
            display: 'grid',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
                {zoomed.label.materialCode} · {zoomed.label.materialName}
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#64748B' }}>
                {zoomed.extra}
              </p>
            </div>
            <button type="button" className="wr-close" aria-label="Đóng" onClick={() => setZoomed(null)}>×</button>
          </div>
          <div style={{
            padding: '16px 14px',
            borderRadius: 10,
            border: '1px solid #E5DDD2',
            background: '#FFFFFF',
            textAlign: 'center',
          }}>
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(code128Svg(zoomed.label.barcode))}`}
              alt={zoomed.label.barcode}
              style={{ width: '100%', maxWidth: 440, height: 'auto', display: 'block', margin: '0 auto' }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-ara-secondary" onClick={() => setZoomed(null)}>Đóng</button>
            <button
              type="button"
              className="btn-ara-primary"
              onClick={() => printOne(zoomed.label)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={15} /> In tem
            </button>
          </div>
        </div>
      </div>
    )}
  </div>;
}

/** Thanh phân trang: hiển thị khoảng đang xem và nút trang trước / sau. */
function Pager({ page, limit, total, onChange }) {
  if (total <= limit) return null;
  const last = Math.ceil(total / limit);
  return <div className="rms-pager"><span>{(page - 1) * limit + 1}–{Math.min(page * limit, total)} / {nf(total)}</span>
    <div><button type="button" className="btn-ara-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹ Trước</button>
      <button type="button" className="btn-ara-secondary" disabled={page >= last} onClick={() => onChange(page + 1)}>Sau ›</button></div></div>;
}

/**
 * UC-043 - Trang Kho nguyên phụ liệu.
 * @param {object} props
 * @param {boolean} [props.isStaffMode] Nhân viên kho đang xem (đổi đường dẫn và nhãn trang).
 */
export default function RawMaterialStockPage({ isStaffMode = false }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState('');

  // Chờ người dùng gõ xong 300ms rồi mới tìm theo từ khóa
  useEffect(() => {
    const timer = setTimeout(() => { setFilters((current) => (current.search === search.trim() ? current : { ...current, search: search.trim() })); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Bỏ các bộ lọc rỗng trước khi gửi lên API
  const params = useMemo(() => Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), [filters]);

  // UC-043, UC-015 - Tải danh sách tồn và thẻ tổng quan theo bộ lọc / trang hiện tại
  const load = useCallback(async () => {
    setLoading(true);
    try { setData((await materialStockService.list({ ...params, page, limit: PAGE_SIZE })).data); setError(''); }
    catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }, [params, page]);
  useEffect(() => { load(); }, [load]);

  // Đổi một bộ lọc và quay về trang đầu
  const setFilter = (key, value) => { setFilters((current) => ({ ...current, [key]: value })); setPage(1); };
  // UC-015 - Bấm thẻ tổng quan để lọc theo nhóm cảnh báo (bấm lại để bỏ lọc)
  const toggleFlag = (flag) => setFilter('flag', filters.flag === flag ? '' : flag);
  const reset = () => { setSearch(''); setFilters(EMPTY_FILTERS); setPage(1); };

  // UC-043 - Xuất Excel toàn bộ các dòng khớp bộ lọc hiện tại
  const download = async () => {
    setExporting(true); setError('');
    try { await exportExcel((await materialStockService.list({ ...params, all: 1 })).data.items); }
    catch (requestError) { setError(requestError.message || 'Không xuất được file Excel.'); }
    finally { setExporting(false); }
  };

  const summary = data?.summary;
  const options = data?.filterOptions;
  const cards = summary ? [
    { label: 'Mã NPL đang dùng', value: nf(summary.materialCount.total), hint: `${nf(summary.materialCount.fabric)} vải · ${nf(summary.materialCount.auxiliary)} phụ liệu` },
    { flag: 'belowSafety', tone: 'warn', label: 'Dưới ngưỡng an toàn', value: nf(summary.belowSafety), hint: 'Khả dụng < ngưỡng an toàn' },
    { flag: 'outOfStock', tone: 'danger', label: 'Hết hàng', value: nf(summary.outOfStock), hint: 'Không còn lượng khả dụng' },
    { flag: 'aging', tone: 'danger', label: 'Tồn lâu', value: nf(summary.aging.pieces), hint: `cuộn / lô quá hạn ở ${nf(summary.aging.materials)} mã` },
    { flag: 'pendingPutaway', tone: 'warn', label: 'Chờ lên kệ', value: nf(summary.pendingPutaway), hint: 'mã có hàng chưa xếp vị trí' },
  ] : [];
  const home = isStaffMode ? '/warehouse/staff/dashboard' : '/warehouse/dashboard';
  // UC-043 - Truy vết barcode chỉ dành cho Quản lý kho
  const { user } = useAuth();
  const canTrace = !isStaffMode && user?.roleCode === 'WAREHOUSE_MANAGER';

  return <main className="finished-goods-page" style={PAGE_CONTAINER_STYLE}>
    <nav className="product-breadcrumb" aria-label="Đường dẫn"><Link to={home}>Trang chủ</Link><span>/</span><strong>Kho nguyên phụ liệu</strong></nav>
    <div className="wms-page-header">
      <div className="finished-goods-intro">
        <WarehousePageTitle icon="material" eyebrow={isStaffMode ? 'NHÂN VIÊN KHO / TRA CỨU TỒN' : 'QUẢN LÝ KHO / TỒN KHO'} title="Kho nguyên phụ liệu" />
      </div>
      <div className="finished-goods-main-actions">
        <button type="button" className="btn-ara-secondary" disabled={loading} onClick={load}>Làm mới</button>
        <button type="button" className="btn-ara-primary" disabled={exporting || !data?.total} onClick={download}>{exporting ? 'Đang xuất…' : 'Xuất Excel'}</button>
      </div>
    </div>
    {error && <p className="finished-goods-message error" role="alert">{error}</p>}

    {/* UC-043, UC-015 - Thẻ tổng quan; thẻ có nhóm cảnh báo bấm được để lọc bảng */}
    {summary && <section className="rms-cards" aria-label="Tổng quan tồn kho nguyên phụ liệu">
      {cards.map((card) => {
        const content = <><small>{card.label}</small><strong>{card.value}</strong><span>{card.hint}</span></>;
        const className = `rms-card ${card.tone || ''} ${card.flag && filters.flag === card.flag ? 'is-active' : ''}`;
        return card.flag
          ? <button key={card.label} type="button" className={className} aria-pressed={filters.flag === card.flag} onClick={() => toggleFlag(card.flag)}>{content}</button>
          : <div key={card.label} className={className}>{content}</div>;
      })}
    </section>}

    {canTrace && <MaterialBarcodeTimeline />}

    <section className="fg-stock-card" aria-label="Danh sách tồn kho nguyên phụ liệu">
      {/* UC-043 - Bộ lọc: từ khóa, loại, danh mục, nhà cung cấp, tình trạng tồn, trạng thái sử dụng */}
      <div className="rms-filters">
        <label>Tìm kiếm<input className="rms-search" value={search} placeholder="Mã hoặc tên NPL" onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Loại<select value={filters.materialType} onChange={(event) => setFilter('materialType', event.target.value)}>
          <option value="">Tất cả</option><option value="FABRIC">Vải</option><option value="AUXILIARY">Phụ liệu</option></select></label>
        <label>Danh mục<select value={filters.category} onChange={(event) => setFilter('category', event.target.value)}>
          <option value="">Tất cả</option>{options?.categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>Nhà cung cấp<select value={filters.supplierId} onChange={(event) => setFilter('supplierId', event.target.value)}>
          <option value="">Tất cả</option>{options?.suppliers.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>Tình trạng tồn<select value={filters.stockStatus} onChange={(event) => setFilter('stockStatus', event.target.value)}>
          <option value="">Tất cả</option>{options?.stockStatuses.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>Sử dụng<select value={filters.active} onChange={(event) => setFilter('active', event.target.value)}>
          <option value="active">Đang dùng</option><option value="inactive">Ngừng sử dụng</option><option value="all">Tất cả</option></select></label>
        <div className="rms-filter-actions"><button type="button" className="btn-ara-secondary" onClick={reset}>Xóa lọc</button></div>
      </div>

      {/* UC-043 - Bảng tồn theo mã; bấm một dòng để mở ngăn chi tiết */}
      {loading && !data ? <p className="fg-empty">Đang tải tồn kho…</p> : !data?.items.length ? <p className="fg-empty">Không có nguyên phụ liệu nào khớp bộ lọc.</p> : <>
        <div className="product-table-scroll"><table className="product-table rms-table">
          <thead><tr><th>Mã / Tên</th><th>Loại</th><th>Danh mục</th><th>Màu / Khổ</th><th className="rms-num">Tồn thực tế</th>
            <th className="rms-num">Đang giữ</th><th className="rms-num">Khả dụng</th><th className="rms-num">Chờ lên kệ</th>
            <th className="rms-num">Ngưỡng</th><th>Tình trạng</th><th className="rms-num">Cuộn / lô</th></tr></thead>
          <tbody>{data.items.map((row) => <tr key={row.id} tabIndex={0} onClick={() => setOpenId(row.id)}
            onKeyDown={(event) => { if (event.key === 'Enter') setOpenId(row.id); }}>
            <td>
              {(() => {
                const imgs = Array.isArray(row.images) && row.images.length > 0 ? row.images : (row.imageUrl ? [{ url: row.imageUrl }] : []);
                const cover = imgs[0]?.url || '';
                return (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{
                      position: 'relative', width: 40, height: 40, borderRadius: 6, border: '1px solid #E3D9CD', background: '#FAF7F2',
                      overflow: 'hidden', flexShrink: 0, display: 'grid', placeItems: 'center',
                    }}>
                      {cover ? (
                        <img src={cover} alt={row.materialName} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      ) : (
                        <span style={{ fontSize: 10, color: '#A49C92' }}>N/A</span>
                      )}
                      {imgs.length > 1 && (
                        <span style={{
                          position: 'absolute', bottom: 1, right: 1, background: 'rgba(20,18,16,0.78)', color: '#fff',
                          fontSize: 9, fontWeight: 700, padding: '0 3px', borderRadius: 3, lineHeight: '13px',
                        }}>
                          +{imgs.length - 1}
                        </span>
                      )}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <strong>{row.materialCode}</strong>
                      <small>{row.materialName}{!row.isActive && ' · ngừng sử dụng'}</small>
                    </div>
                  </div>
                );
              })()}
            </td>
            <td>{MATERIAL_TYPE[row.materialType]}</td>
            <td>{row.categoryName || '—'}<small>{row.supplierName}</small></td>
            <td>{row.color || '—'}{row.widthCm ? <small>{nf(row.widthCm)} cm{row.gsm ? ` · ${row.gsm} gsm` : ''}</small> : null}</td>
            <td className="rms-num">{qty(row.onHand, row.unit)}</td>
            <td className="rms-num">{nf(row.reserved)}</td>
            <td className="rms-num"><strong>{nf(row.available)}</strong></td>
            <td className="rms-num">{nf(row.pendingPutaway)}</td>
            <td className="rms-num">{nf(row.safetyStockThreshold)}</td>
            <td><StockStatus value={row.stockStatus} /></td>
            <td className="rms-num">{nf(row.pieceCount)}{row.agingCount > 0 && <small className="rms-aging">{row.agingCount} tồn lâu</small>}</td>
          </tr>)}</tbody>
        </table></div>
        <Pager page={data.page} limit={data.limit} total={data.total} onChange={setPage} />
      </>}
      {data && <p className="fg-stock-note" style={{ marginBottom: 0 }}>Số liệu lúc {dateTime(data.generatedAt)}. Khả dụng = tồn thực tế − đang giữ cho lệnh xuất.</p>}
    </section>

    {openId && <MaterialDrawer materialId={openId} onClose={() => setOpenId('')} />}
  </main>;
}
