/*
 * File: WarehouseStaffDashboardPage.jsx
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Trang tổng quan (dashboard) của Nhân viên kho, mục đầu tiên của sidebar và là trang mặc định sau khi đăng nhập.
 * Trả lời 3 câu hỏi: bây giờ cần làm gì (việc chờ của kho: xếp kệ UC-063, UC-064; xuất NPL UC-059, UC-060;
 * đóng hàng UC-091, UC-092; bàn giao UC-095), có gì đang chặn việc (kiểm kê, video chưa tải, sự cố) và hôm nay
 * tôi đã làm được bao nhiêu (chỉ số liệu của chính nhân viên đang đăng nhập). Không hiện số liệu tài chính.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Box, CalendarClock, ChevronRight, Grid, PackageOpen, RefreshCw, ScanBarcode, Truck, Video } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';
import { staffDashboardService } from '../../services/staffDashboardService';
import { stocktakeService } from '../../services/stocktakeService';
import { listPendingVideos } from '../../services/localPackingVideoQueue';
// UC-009 - Khung căn lề chuẩn của trang kho (lấy theo trang Lệnh nhập thành phẩm)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';

// UC-009 - Tự tải lại mỗi phút để số đơn cần đóng / chờ bàn giao luôn mới
const AUTO_REFRESH_MS = 60 * 1000;
// UC-009, UC-060, UC-064, UC-092 - Tên loại việc trong danh sách việc ưu tiên (xếp kệ, soạn lệnh xuất, đóng hàng)
const TASK_LABEL = { PUTAWAY: 'Xếp kệ thành phẩm', MATERIAL_PUTAWAY: 'Xếp kệ NPL', OUTBOUND: 'Soạn lệnh xuất', PACKING: 'Đóng hàng' };

const card = { background: '#fff', border: '1px solid var(--ara-border, #e3e7eb)', borderRadius: 12, padding: '1rem' };
const muted = { color: 'var(--ara-text-muted, #66717c)' };

/** UC-009 - Thời gian đã chờ tính tới bây giờ, ví dụ "3 giờ 12 phút"; không rõ thời điểm thì "—". */
const waitedText = (since) => {
  if (!since) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 60000));
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} giờ ${minutes % 60} phút` : `${Math.floor(hours / 24)} ngày ${hours % 24} giờ`;
};
/** UC-009 - Màu cảnh báo theo thời gian chờ: dưới 2 giờ bình thường, 2–4 giờ vàng, trên 4 giờ đỏ. */
const waitColor = (since) => {
  if (!since) return 'inherit';
  const hours = (Date.now() - new Date(since).getTime()) / 3600000;
  return hours > 4 ? '#b42318' : hours >= 2 ? '#b45309' : 'inherit';
};

/** UC-009 - Ô việc chờ: tiêu đề, con số chính, dòng phụ; bấm vào để mở màn hình xử lý. */
function PendingTile({ to, icon: Icon, title, value, unit, note, since }) {
  return <Link to={to} style={{ ...card, display: 'grid', gap: '.35rem', textDecoration: 'none', color: 'inherit', minHeight: 132 }}>
    <span style={{ display: 'flex', alignItems: 'center', gap: '.45rem', fontWeight: 600 }}><Icon size={18} /> {title}</span>
    <strong style={{ fontSize: '2rem', lineHeight: 1.1 }}>{value} <small style={{ fontSize: '.9rem', fontWeight: 500, ...muted }}>{unit}</small></strong>
    {note && <small style={muted}>{note}</small>}
    {since && <small style={{ color: waitColor(since), fontWeight: 600 }}>Cũ nhất đã chờ {waitedText(since)}</small>}
  </Link>;
}

// UC-009 - Nhãn ngày trong tuần, thứ tự thứ Hai → Chủ nhật (khớp weekday 0–6 của máy chủ)
const WEEKDAY_LABEL = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/** UC-009, UC-064, UC-092, UC-095 - Biểu đồ cột số việc của tôi theo từng ngày trong tuần này (thứ Hai → Chủ nhật); cột hôm nay tô đậm. */
function WeekBars({ byDay }) {
  const todayKey = new Date().toLocaleDateString('vi-VN');
  const max = Math.max(1, ...byDay.map((d) => d.total));
  return <div style={{ marginTop: '.75rem' }}>
    <small style={muted}>Số việc đã làm trong tuần này</small>
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 84, marginTop: '.35rem' }} aria-label="Số việc đã làm theo ngày trong tuần">
      {byDay.map((d) => {
        const date = new Date(d.date);
        const isToday = date.toLocaleDateString('vi-VN') === todayKey;
        return <div key={d.weekday} style={{ flex: 1, display: 'grid', gap: 2, justifyItems: 'center' }}
          title={`${WEEKDAY_LABEL[d.weekday]} ${date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}: ${d.total} việc`}>
          <small style={{ fontSize: '.65rem', ...muted }}>{d.total || ''}</small>
          <span style={{ width: '100%', height: Math.max(2, (d.total / max) * 56), borderRadius: 3,
            background: !d.total ? '#ece6df' : isToday ? '#7a5f45' : '#b9a189' }} />
          <small style={{ fontSize: '.7rem', fontWeight: isToday ? 700 : 400, ...(isToday ? {} : muted) }}>{WEEKDAY_LABEL[d.weekday]}</small>
        </div>;
      })}
    </div>
  </div>;
}

/** UC-009 - Trang tổng quan của nhân viên kho. */
export default function WarehouseStaffDashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [stocktakes, setStocktakes] = useState([]);
  const [pendingVideos, setPendingVideos] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  /**
   * UC-009, UC-070, UC-092 - Tải dữ liệu dashboard: số liệu từ máy chủ, lịch kiểm kê 7 ngày tới (API thông báo kiểm kê có sẵn) và số video
   * đóng hàng chưa tải lên trong hàng chờ trên thiết bị này. Lỗi phần phụ không làm hỏng phần chính.
   */
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const [dashboard, notice, videos] = await Promise.all([
        staffDashboardService.get(),
        stocktakeService.announcements().catch(() => null),
        listPendingVideos().catch(() => []),
      ]);
      setData(dashboard.data);
      setStocktakes(notice?.data?.items || []);
      setPendingVideos((videos || []).filter((job) => job.status !== 'COMPLETED').length);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Không tải được dashboard.');
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  // UC-009, UC-060, UC-064, UC-065, UC-070 - Tải lại ngay khi có thay đổi xếp kệ, xuất NPL, xuất thành phẩm hoặc kiểm kê từ người khác
  useRealtimeRefresh(['arawms-putaway-realtime', 'arawms-material-outbound-realtime', 'arawms-stocktake-realtime',
    'arawms-finished-goods-realtime'], load);

  const today = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const pending = data?.pending;
  const mine = data?.myToday;
  // UC-009, UC-064, UC-092, UC-095 - Tổng số việc của tôi theo từng ngày trong tuần (xếp kệ + xếp NPL + đóng đơn + bàn giao) để vẽ biểu đồ cột
  const byDay = (mine?.byDay || []).map((d) => ({ ...d, total: d.putaway + d.materialPutaway + d.packed + d.handedOver }));
  // UC-009, UC-064, UC-065, UC-070, UC-092 - Các mục cần chú ý: video đóng hàng chưa tải, sự cố xếp kệ chờ xử lý,
  // lệnh xuất thành phẩm hàng loạt chờ lấy hàng / đang quét, lịch kiểm kê sắp tới
  const matOutbound = data?.attention?.materialOutbound;
  const matOutboundTotal = (matOutbound?.waiting || 0) + (matOutbound?.picking || 0);
  const matOutboundLink = '/warehouse/staff/outbound';
  const matOutboundOrders = (matOutbound?.orders || []).map((order) => ({
    icon: ArrowUpRight, to: `/warehouse/staff/outbound?tab=STAFF_TASKS&ticketId=${encodeURIComponent(order.id)}`, key: `mat-out-${order.id}`,
    text: `Lệnh xuất NPL ${order.ticketCode} · ${order.linesCount} dòng${
      order.status === 'PICKING'
        ? ` · đang lấy${order.assignedStaffName ? ` (${order.assignedStaffName})` : ''}`
        : order.status === 'WAITING_DISCREPANCY'
          ? ' · chờ xử lý sai lệch'
          : ' · chờ lấy hàng'
    }${order.department ? ` · ${order.department}` : ''}`,
    sub: order.purpose
      ? `Mục đích: ${order.purpose}${order.recipient ? ` · Người nhận: ${order.recipient}` : ''}`
      : 'Đã được Quản lý kho duyệt — mở để nhận và quét lấy hàng',
  }));
  const fgOutbound = data?.attention?.finishedOutbound;
  const fgOutboundTotal = (fgOutbound?.waiting || 0) + (fgOutbound?.picking || 0);
  const fgOutboundLink = '/warehouse/staff/outbound?tab=FINISHED_OUTBOUND';
  // UC-009, UC-065 - Mỗi lệnh xuất hàng loạt hiện như một đơn: mã lệnh, số chiếc đã quét / cần xuất, người nhận và ghi chú của quản lý kho
  const fgOutboundOrders = (fgOutbound?.orders || []).map((order) => ({
    icon: PackageOpen, to: `/warehouse/staff/outbound?tab=FINISHED_OUTBOUND&fgDocId=${encodeURIComponent(order.id)}`, key: `fg-out-${order.id}`,
    text: `Đơn xuất ${order.documentCode} · ${order.scannedQuantity}/${order.totalQuantity} chiếc${order.status === 'PICKING' ? ' · đang quét' : ' · chờ quét'}${order.recipient ? ` · ${order.recipient}` : ''}`,
    sub: order.note ? `Ghi chú quản lý kho: ${order.note}` : 'Quét QR lệnh rồi quét barcode từng chiếc thuộc lệnh',
  }));
  const attentionItems = [
    ...matOutboundOrders,
    matOutboundTotal > matOutboundOrders.length && { icon: ArrowUpRight, to: matOutboundLink,
      text: `Còn ${matOutboundTotal - matOutboundOrders.length} lệnh xuất nguyên phụ liệu khác đang chờ lấy hàng` },
    ...fgOutboundOrders,
    fgOutboundTotal > fgOutboundOrders.length && { icon: PackageOpen, to: fgOutboundLink,
      text: `Còn ${fgOutboundTotal - fgOutboundOrders.length} đơn xuất thành phẩm khác đang chờ lấy hàng` },
    pendingVideos > 0 && { icon: Video, text: `${pendingVideos} video đóng hàng chưa tải lên từ máy này`, to: '/packing/qr' },
    data?.attention?.openIncidents > 0 && { icon: AlertTriangle, text: `${data.attention.openIncidents} sự cố xếp kệ bạn đã báo đang chờ quản lý xử lý`, to: '/warehouse/putaway' },
    stocktakes.length > 0 && { icon: CalendarClock, text: `${stocktakes.length} lịch kiểm kê trong 7 ngày tới${stocktakes.some((s) => s.locksPacking) ? ' (có khóa đóng hàng)' : ''}` },
  ].filter(Boolean);

  return <main style={{ ...PAGE_CONTAINER_STYLE, display: 'grid', gap: '1rem', color: 'var(--ara-text, #24303d)' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
      <div>
        <h1 style={{ margin: 0 }}>Chào {user?.fullName || 'bạn'}</h1>
        <p style={{ margin: '.25rem 0 0', ...muted }}>{today.charAt(0).toUpperCase() + today.slice(1)}</p>
      </div>
      <div style={{ display: 'flex', gap: '.5rem' }}>
        <Link className="btn-ara-secondary" to="/warehouse/staff/barcode-tracking"><ScanBarcode size={16} /> Quét barcode</Link>
        <button className="btn-ara-secondary" type="button" onClick={load} disabled={busy}><RefreshCw size={16} /> Làm mới</button>
      </div>
    </header>
    {error && <div role="alert" style={{ ...card, color: '#b42318' }}>{error}</div>}

    {/* UC-009, UC-059, UC-060, UC-063, UC-064, UC-091, UC-092, UC-095 - Việc chờ của cả kho: bấm vào ô để mở màn hình xử lý */}
    <section aria-label="Việc chờ xử lý" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '1rem' }}>
      <PendingTile to="/warehouse/putaway" icon={Grid} title="Chờ xếp kệ" value={pending?.putaway.finishedUnits ?? '—'} unit="chiếc"
        note={`${pending?.putaway.materialItems ?? 0} cuộn / lô NPL chờ xếp`} since={pending?.putaway.oldestAt} />
      <PendingTile to="/warehouse/staff/outbound" icon={ArrowUpRight} title="Lệnh xuất NPL" value={(pending?.outbound.waiting ?? 0) + (pending?.outbound.picking ?? 0)} unit="lệnh"
        note={`${pending?.outbound.waiting ?? 0} chờ soạn · ${pending?.outbound.picking ?? 0} đang soạn`} since={pending?.outbound.oldestAt} />
      <PendingTile to="/packing/qr" icon={Box} title="Đơn cần đóng" value={pending?.packing.orders ?? '—'} unit="đơn" since={pending?.packing.oldestAt} />
      <PendingTile to="/warehouse/shipping" icon={Truck} title="Đơn chờ bàn giao" value={pending?.handover.orders ?? '—'} unit="đơn" note="Đã đóng xong, chờ giao cho đơn vị vận chuyển" />
    </section>

    {/* UC-009, UC-060, UC-064, UC-092 - Việc ưu tiên: việc chờ lâu nhất lên đầu */}
    <section style={card} aria-label="Việc ưu tiên">
      <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Việc ưu tiên</h2>
      {!data?.priorityTasks?.length ? <p style={muted}>Không có việc nào đang chờ.</p> : <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.92rem' }}>
          <thead><tr style={{ textAlign: 'left', ...muted }}><th style={{ padding: '.5rem' }}>Loại việc</th><th>Mã</th><th>Số lượng</th><th>Đã chờ</th><th /></tr></thead>
          <tbody>{data.priorityTasks.map((task) => <tr key={`${task.type}-${task.code}`} style={{ borderTop: '1px solid #f0f2f4' }}>
            <td style={{ padding: '.55rem .5rem' }}>{TASK_LABEL[task.type] || task.type}</td>
            <td><strong>{task.code}</strong></td>
            <td>{task.quantity} {task.unit}</td>
            <td style={{ color: waitColor(task.waitingSince), fontWeight: 600 }}>{waitedText(task.waitingSince)}</td>
            <td style={{ textAlign: 'right' }}><Link to={task.url} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Làm ngay <ChevronRight size={16} /></Link></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>

    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
      {/* UC-009, UC-064, UC-092, UC-095 - Hôm nay của tôi: chỉ số liệu của nhân viên đang đăng nhập */}
      <div style={card} aria-label="Hôm nay của tôi">
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Hôm nay của tôi</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '.75rem' }}>
          {[['Chiếc thành phẩm đã xếp kệ', mine?.putawayUnits], ['Lần xếp NPL lên kệ', mine?.materialPutaways],
            ['Đơn đã đóng', mine?.packedOrders], ['Đơn đã bàn giao', mine?.handedOverOrders]].map(([label, value]) =>
            <div key={label}><strong style={{ fontSize: '1.5rem' }}>{value ?? '—'}</strong><div><small style={muted}>{label}</small></div></div>)}
        </div>
        {byDay.length > 0 && <WeekBars byDay={byDay} />}
      </div>
      {/* UC-009, UC-064, UC-065, UC-070, UC-092 - Cần chú ý: đơn xuất thành phẩm hàng loạt, video chưa tải, sự cố đang chờ, lịch kiểm kê sắp tới */}
      <div style={card} aria-label="Cần chú ý">
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Cần chú ý</h2>
        {!attentionItems.length ? <p style={muted}>Không có gì cần chú ý.</p> : <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '.6rem' }}>
          {attentionItems.map(({ icon: Icon, text, to, sub, key }) => <li key={key || text} style={{ display: 'flex', alignItems: 'flex-start', gap: '.5rem' }}>
            <Icon size={18} color="#b45309" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              {to ? <Link to={to}>{text}</Link> : <span>{text}</span>}
              {sub && <div><small style={muted}>{sub}</small></div>}
            </div>
          </li>)}
        </ul>}
        {stocktakes.length > 0 && <ul style={{ margin: '.75rem 0 0', paddingLeft: '1.25rem', ...muted, fontSize: '.88rem' }}>
          {stocktakes.slice(0, 3).map((s) => <li key={s._id || s.sessionCode}>{s.sessionCode} · {new Date(s.scheduledAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
            {s.active ? ' · đang diễn ra' : ''}</li>)}
        </ul>}
      </div>
    </section>
  </main>;
}
