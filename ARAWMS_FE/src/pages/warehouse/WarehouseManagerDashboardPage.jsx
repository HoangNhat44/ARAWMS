/*
 * File: WarehouseManagerDashboardPage.jsx
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Trang tổng quan (dashboard) của Quản lý kho, mục đầu tiên của sidebar và là trang mặc định sau khi đăng nhập.
 * Trả lời 3 câu hỏi: việc nào đang chờ tôi duyệt / quyết định, kho đang tắc ở đâu và có rủi ro gì về tồn kho, sức chứa.
 * Gồm 5 khối: (A) chờ duyệt / quyết định, (B) luồng hàng trong kỳ, (C) tồn kho, (D) sức chứa theo khu,
 * (E) đội ngũ nhân viên kho trong kỳ. Không hiện số liệu tài chính.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';
import { managerDashboardService } from '../../services/managerDashboardService';
import { stocktakeService } from '../../services/stocktakeService';
// UC-009 - Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';

// UC-009 - Tự tải lại mỗi phút để việc chờ duyệt và số đơn luôn mới
const AUTO_REFRESH_MS = 60 * 1000;
// UC-009 - Lựa chọn kỳ thống kê cho khối luồng hàng (B) và đội ngũ (E)
const PERIODS = [{ value: 'today', label: 'Hôm nay' }, { value: '7d', label: '7 ngày' }, { value: '30d', label: '30 ngày' }];
// UC-009, UC-022 - Tên loại kho của khu trên sơ đồ
const WAREHOUSE_LABEL = { RAW_MATERIAL: 'Nguyên phụ liệu', FINISHED_GOODS: 'Thành phẩm', DEFECT_QUARANTINE: 'Hàng lỗi' };

const card = { background: '#fff', border: '1px solid var(--ara-border, #e3e7eb)', borderRadius: 12, padding: '1rem' };
const muted = { color: 'var(--ara-text-muted, #66717c)' };
const heading = { margin: '0 0 .75rem', fontSize: '1.05rem' };

/** UC-009 - Thời gian đã chờ tính tới bây giờ, ví dụ "3 giờ 12 phút". */
const waitedText = (since) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 60000));
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} giờ ${minutes % 60} phút` : `${Math.floor(hours / 24)} ngày ${hours % 24} giờ`;
};
/** UC-009 - Màu theo thời gian chờ duyệt: dưới 4 giờ bình thường, 4–24 giờ vàng, trên 1 ngày đỏ. */
const waitColor = (since) => {
  const hours = (Date.now() - new Date(since).getTime()) / 3600000;
  return hours > 24 ? '#b42318' : hours >= 4 ? '#b45309' : 'inherit';
};
/** UC-009, UC-022 - Màu thanh sức chứa: trên 90% đỏ, 75–90% vàng, còn lại màu thương hiệu. */
const capacityColor = (percent) => (percent > 90 ? '#b42318' : percent >= 75 ? '#d97706' : '#9f8365');

/** UC-009 - Thanh tiến độ ngang: nhãn, thanh phần trăm và chữ mô tả bên phải. */
function ProgressRow({ label, percent, text, color = '#9f8365' }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 140px) 1fr auto', gap: '.6rem', alignItems: 'center' }}>
    <span>{label}</span>
    <span style={{ height: 10, background: '#ece6df', borderRadius: 6, overflow: 'hidden' }}>
      <span style={{ display: 'block', height: '100%', width: `${Math.min(100, Math.max(0, percent))}%`, background: color }} />
    </span>
    <small style={{ ...muted, whiteSpace: 'nowrap' }}>{text}</small>
  </div>;
}

/** UC-009 - Trang tổng quan của quản lý kho. */
export default function WarehouseManagerDashboardPage() {
  const { user } = useAuth();
  const [period, setPeriod] = useState('today');
  const [data, setData] = useState(null);
  const [stocktakes, setStocktakes] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  /**
   * UC-009, UC-070 - Tải dữ liệu dashboard theo kỳ đang chọn, kèm lịch kiểm kê sắp tới (API thông báo kiểm kê có sẵn)
   * để hiện dải nhắc khóa đóng hàng. Lỗi phần phụ không làm hỏng phần chính.
   */
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const [dashboard, notice] = await Promise.all([
        managerDashboardService.get(period),
        stocktakeService.announcements().catch(() => null),
      ]);
      setData(dashboard.data);
      setStocktakes(notice?.data?.items || []);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Không tải được dashboard.');
    } finally { setBusy(false); }
  }, [period]);

  useEffect(() => {
    load();
    const timer = setInterval(load, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  // UC-009, UC-058, UC-062, UC-064, UC-070 - Tải lại ngay khi có thay đổi nhập / xuất / xếp kệ / kiểm kê từ người khác
  useRealtimeRefresh(['arawms-putaway-realtime', 'arawms-material-outbound-realtime', 'arawms-stocktake-realtime',
    'arawms-technical-inbound-realtime', 'arawms-material-inbound-realtime', 'arawms-finished-goods-realtime'], load);

  const today = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const flow = data?.flow;
  const health = data?.health;
  const periodLabel = PERIODS.find((item) => item.value === period)?.label.toLowerCase();
  const activeStocktake = stocktakes.find((item) => item.active) || stocktakes[0];

  return <main style={{ ...PAGE_CONTAINER_STYLE, display: 'grid', gap: '1rem', color: 'var(--ara-text, #24303d)' }}>
    <header className="wms-page-header">
      <div>
        <WarehousePageTitle icon="dashboard" eyebrow="VẬN HÀNH KHO / TỔNG QUAN" title="Tổng quan kho">
          <p style={{ margin: 0, ...muted }}>{today.charAt(0).toUpperCase() + today.slice(1)} · Xin chào {user?.fullName || 'bạn'}</p>
        </WarehousePageTitle>
      </div>
      <div style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
        {/* UC-009 - Kỳ thống kê chỉ áp cho khối luồng hàng và đội ngũ */}
        <label style={{ display: 'flex', alignItems: 'center', gap: '.4rem' }}>Kỳ
          <select value={period} onChange={(event) => setPeriod(event.target.value)} style={{ padding: '.45rem .6rem', borderRadius: 8 }}>
            {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <button className="btn-ara-secondary" type="button" onClick={load} disabled={busy}><RefreshCw size={16} /> Làm mới</button>
      </div>
    </header>
    {activeStocktake && <div role="status" style={{ ...card, background: '#fff8ec', borderColor: '#f1d9a6' }}>
      Kiểm kê {activeStocktake.sessionCode} · {new Date(activeStocktake.scheduledAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
      {activeStocktake.active ? ' · đang diễn ra' : ''}{activeStocktake.locksPacking ? ' · khóa đóng hàng trong khung giờ kiểm' : ''}
    </div>}
    {error && <div role="alert" style={{ ...card, color: '#b42318' }}>{error}</div>}

    {/* UC-009 - (A) UC-047, UC-055, UC-058, UC-059, UC-061, UC-062, UC-064, UC-073, UC-074, UC-101 - Việc chờ quản lý duyệt / quyết định: bấm vào ô để mở màn hình xử lý */}
    <section aria-label="Chờ bạn duyệt" style={card}>
      <h2 style={heading}>Chờ bạn duyệt / quyết định</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '.75rem' }}>
        {(data?.approvals || []).map((item) => <Link key={item.key} to={item.url} style={{ display: 'grid', gap: '.25rem', padding: '.75rem',
          border: '1px solid #eee7df', borderRadius: 10, textDecoration: 'none', color: 'inherit',
          background: item.count ? '#fffdf9' : '#fafafa' }}>
          <small style={muted}>{item.label}</small>
          <strong style={{ fontSize: '1.6rem', lineHeight: 1.1, color: item.count ? 'inherit' : '#a3a3a3' }}>
            {item.count} <small style={{ fontSize: '.85rem', fontWeight: 500, ...muted }}>{item.unit}</small>
          </strong>
          {item.note && item.count > 0 && <small style={muted}>{item.note}</small>}
          {item.count > 0 && item.oldestAt && <small style={{ color: waitColor(item.oldestAt), fontWeight: 600 }}>Chờ lâu nhất {waitedText(item.oldestAt)}</small>}
        </Link>)}
      </div>
    </section>

    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1rem' }}>
      {/* UC-009 - (B) UC-044, UC-061, UC-062, UC-064, UC-091, UC-092, UC-095 - Luồng hàng trong kỳ */}
      <div style={card} aria-label="Luồng hàng">
        <h2 style={heading}>Luồng hàng · {periodLabel}</h2>
        {flow && <div style={{ display: 'grid', gap: '.7rem' }}>
          <ProgressRow label="Nhập NPL" percent={flow.materialPlans.total ? (flow.materialPlans.received / flow.materialPlans.total) * 100 : 0}
            text={flow.materialPlans.total ? `${flow.materialPlans.received}/${flow.materialPlans.total} kế hoạch đã nhận` : 'Không có kế hoạch đến hạn'} />
          <ProgressRow label="Xếp kệ" percent={flow.putaway.placedPercent}
            text={`${flow.putaway.placedPercent}% đã xếp · còn ${flow.putaway.remaining} chiếc`} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '.5rem', marginTop: '.25rem' }}>
            {[['Thành phẩm đã nhận', flow.finishedReceived, 'chiếc'], ['Hàng lỗi đã nhận', flow.defectReceived, 'chiếc'],
              ['Đã xếp kệ', flow.putaway.placedInPeriod, 'chiếc']].map(([label, value, unit]) =>
              <div key={label}><strong style={{ fontSize: '1.3rem' }}>{value}</strong> <small style={muted}>{unit}</small><div><small style={muted}>{label}</small></div></div>)}
          </div>
          <div style={{ borderTop: '1px solid #f0f2f4', paddingTop: '.6rem', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '.5rem' }}>
            {[['Đơn chờ đóng', flow.orders.waitingPack], ['Đơn chờ bàn giao', flow.orders.waitingHandover], ['Đơn đã bàn giao', flow.orders.handedOver]].map(([label, value]) =>
              <div key={label}><strong style={{ fontSize: '1.3rem' }}>{value}</strong><div><small style={muted}>{label}</small></div></div>)}
          </div>
        </div>}
      </div>

      {/* UC-009 - (C) UC-015, UC-033, UC-034, UC-043, UC-066 - Tồn kho (số liệu hiện tại) */}
      <div style={card} aria-label="Tồn kho">
        <h2 style={heading}>Tồn Kho</h2>
        {health && <div style={{ display: 'grid', gap: '.75rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '.5rem' }}>
            {[['SKU dưới ngưỡng an toàn', health.lowSkus.count, '/warehouse/finished-goods'],
              ['NPL dưới ngưỡng an toàn', health.lowMaterials.count, '/warehouse/raw-materials/inbound'],
              ['Chiếc trong kho hàng lỗi', health.defectiveUnits, '/warehouse/defects'],
              ['SKU ngừng bán còn tồn', health.discontinuedWithStock, '/warehouse/products/new']].map(([label, value, to]) =>
              <Link key={label} to={to} style={{ textDecoration: 'none', color: 'inherit' }}>
                <strong style={{ fontSize: '1.3rem', color: value ? '#b45309' : 'inherit' }}>{value}</strong><div><small style={muted}>{label}</small></div>
              </Link>)}
          </div>
          {health.lowSkus.items.length > 0 && <div>
            <small style={{ ...muted, fontWeight: 600 }}>SKU thiếu nhiều nhất (khả dụng / ngưỡng)</small>
            <ul style={{ margin: '.3rem 0 0', paddingLeft: '1.1rem', fontSize: '.9rem' }}>
              {health.lowSkus.items.map((sku) => <li key={sku.skuCode}>{sku.skuCode}: {sku.available} / {sku.threshold}</li>)}
            </ul>
          </div>}
          {health.lowMaterials.items.length > 0 && <div>
            <small style={{ ...muted, fontWeight: 600 }}>NPL thiếu nhiều nhất (khả dụng / ngưỡng)</small>
            <ul style={{ margin: '.3rem 0 0', paddingLeft: '1.1rem', fontSize: '.9rem' }}>
              {health.lowMaterials.items.map((item) => <li key={item.materialCode}>{item.materialCode} · {item.materialName}: {item.available} / {item.threshold}</li>)}
            </ul>
          </div>}
        </div>}
      </div>
    </section>

    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1rem' }}>
      {/* UC-009 - (D) UC-022 - Sức chứa theo khu trên sơ đồ kho */}
      <div style={card} aria-label="Sức chứa theo khu">
        <h2 style={heading}>Sức chứa theo khu</h2>
        {!data?.zones?.length ? <p style={muted}>Sơ đồ kho chưa có khu.</p> : <div style={{ display: 'grid', gap: '.65rem' }}>
          {data.zones.map((zone) => <ProgressRow key={zone.code} label={`${zone.code} · ${WAREHOUSE_LABEL[zone.warehouseType] || ''}`}
            percent={zone.percent} color={capacityColor(zone.percent)}
            text={zone.basis === 'PIECE' ? `${zone.percent}% · ${zone.used}/${zone.capacity} chiếc`
              : `${zone.percent}% · ${zone.occupiedBins}/${zone.bins} ô có hàng`} />)}
          <Link to="/warehouse/layout"><small>Mở cấu hình vị trí kho →</small></Link>
        </div>}
      </div>

      {/* UC-009 - (E) UC-060, UC-064, UC-092, UC-095 - Đội ngũ nhân viên kho trong kỳ (sắp theo tên, không xếp hạng) */}
      <div style={card} aria-label="Đội ngũ">
        <h2 style={heading}>Đội ngũ · {periodLabel}</h2>
        {!data?.team?.length ? <p style={muted}>Chưa có nhân viên kho đang hoạt động.</p> : <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.9rem' }}>
            <thead><tr style={{ textAlign: 'left', ...muted }}>
              <th style={{ padding: '.4rem' }}>Nhân viên</th><th>Xếp kệ TP</th><th>Xếp NPL</th><th>Đóng đơn</th><th>Bàn giao</th><th>Lệnh xuất đang giữ</th>
            </tr></thead>
            <tbody>{data.team.map((person) => <tr key={person.id} style={{ borderTop: '1px solid #f0f2f4' }}>
              <td style={{ padding: '.45rem .4rem' }}>{person.name}<div><small style={muted}>{person.employeeCode}</small></div></td>
              <td>{person.putawayUnits}</td><td>{person.materialPutaways}</td><td>{person.packedOrders}</td>
              <td>{person.handedOverOrders}</td><td>{person.openOutbound}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </div>
    </section>
  </main>;
}
