/*
 * File: ShippingPage.jsx
 * Mô tả: UC-094, UC-095, UC-096 - Màn hình Vận chuyển & Bàn giao của Nhân viên kho: xem đơn đã đóng gói chờ bàn giao,
 * quét QR đơn / mã vận đơn để bàn giao cho nhà vận chuyển và xem các đơn đã bàn giao.
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Tab "Đơn đã bàn giao" có thêm phần chọn đơn theo ngày và in
 * "Biên bản giao nhận hàng hóa" cho đơn vị vận chuyển (xem HandedOverReport bên dưới).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraOff, CheckCircle, FileText, PackageCheck, Printer, RefreshCw, ScanLine, Truck } from 'lucide-react';
import { shippingService } from '../../services/shippingService';
// UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Lấy tên người đang đăng nhập để điền sẵn "Đại diện bên giao"
import { useAuth } from '../../hooks/useAuth';
import { useBarcodeCamera } from '../../hooks/useBarcodeCamera';
import { formatVnd as money } from '../../utils/warehouseFormat';
// Khung căn lề chuẩn của trang kho (lấy theo trang Lệnh nhập thành phẩm)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';

// Định dạng ngày giờ theo kiểu Việt Nam
const dateTime = (value) => (value ? new Date(value).toLocaleString('vi-VN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric',
}) : '—');

const shell = { ...PAGE_CONTAINER_STYLE, color: 'var(--ara-text, #24303d)' };
const card = { background: '#fff', border: '1px solid var(--ara-border, #e3e7eb)', borderRadius: 12, padding: '1rem', marginBottom: '1rem' };
const input = { width: '100%', boxSizing: 'border-box', padding: '.65rem', border: '1px solid #ccd3da', borderRadius: 7 };
// Kiểu hiển thị của nút tab (đang chọn / không chọn)
const tabButton = (active) => ({
  padding: '.6rem 1rem', border: 'none', borderBottom: `3px solid ${active ? '#9f8365' : 'transparent'}`,
  background: 'transparent', fontWeight: active ? 700 : 500, color: active ? '#24303d' : '#66717c', cursor: 'pointer',
});
const th = { textAlign: 'left', padding: '.6rem .5rem', borderBottom: '1px solid #e3e7eb', color: '#66717c', fontWeight: 600, whiteSpace: 'nowrap' };
const td = { padding: '.6rem .5rem', borderBottom: '1px solid #f0f2f4', verticalAlign: 'top' };

// Lấy thông báo lỗi khi quét bàn giao thất bại
const scanErrorMessage = (err) => err?.response?.data?.message || err?.message || 'Không bàn giao được đơn.';

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Đổi thời điểm thành ngày theo giờ máy người dùng, dạng yyyy-mm-dd,
 * để lọc đơn theo ngày bàn giao (không dùng ngày UTC vì sẽ lệch 7 tiếng).
 */
const localDay = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/**
 * UC-094 - Bảng danh sách đơn (chờ bàn giao hoặc đã bàn giao).
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Sửa thêm: khi truyền selected / onToggle / onToggleAll thì bảng hiện cột ô tick
 * để chọn từng đơn hoặc chọn tất cả đơn đưa vào biên bản. Không truyền thì bảng hiển thị như cũ.
 */
function OrderTable({ orders, handedOver, selected, onToggle, onToggleAll }) {
  if (!orders.length) {
    return <p style={{ color: '#66717c', padding: '1rem 0' }}>{handedOver ? 'Không có đơn đã bàn giao trong ngày đã chọn.' : 'Không còn đơn đã đóng nào chờ bàn giao.'}</p>;
  }
  // UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Có danh sách đơn được chọn thì mới hiện cột ô tick
  const selectable = Boolean(selected);
  // UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Ô "chọn tất cả" được tick khi mọi đơn đang hiển thị đều đã chọn
  const allChecked = selectable && orders.every((order) => selected.has(String(order.id)));
  return <div style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.92rem' }}>
      <thead><tr>
        {selectable && <th style={{ ...th, width: 32 }}>
          <input type="checkbox" aria-label="Chọn tất cả đơn" checked={allChecked} onChange={() => onToggleAll(!allChecked)} />
        </th>}
        <th style={th}>Mã đơn</th><th style={th}>Người nhận</th><th style={th}>Sản phẩm</th><th style={th}>COD</th>
        <th style={th}>Đóng hàng lúc</th>
        {handedOver && <th style={th}>Bàn giao lúc</th>}
        {handedOver && <th style={th}>Người bàn giao</th>}
      </tr></thead>
      <tbody>{orders.map((order) => <tr key={order.id}>
        {selectable && <td style={td}>
          <input type="checkbox" aria-label={`Chọn đơn ${order.orderCode}`} checked={selected.has(String(order.id))}
            onChange={() => onToggle(String(order.id))} />
        </td>}
        <td style={td}><strong>{order.orderCode}</strong></td>
        <td style={td}>{order.recipient?.name || 'Thiếu tên'}<div style={{ color: '#66717c' }}>{order.recipient?.phone || ''}</div></td>
        <td style={td}>{order.items.map((item) => `${item.skuCode} × ${item.quantity}`).join(', ')}</td>
        <td style={td}>{money(order.codAmount)}</td>
        <td style={td}>{dateTime(order.packedAt)}</td>
        {handedOver && <td style={{ ...td, color: '#18794e', fontWeight: 600 }}>{dateTime(order.handedOverAt)}</td>}
        {handedOver && <td style={td}>{order.handedOverByName || '—'}</td>}
      </tr>)}</tbody>
    </table>
  </div>;
}

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Component mới: nội dung tab "Đơn đã bàn giao".
 * Xử lý:
 *  - Lọc đơn đã bàn giao theo ngày bàn giao (mặc định hôm nay; để trống ngày thì hiện tất cả).
 *  - Cho chọn / bỏ chọn đơn cần đưa vào biên bản (mặc định chọn hết đơn đang hiển thị).
 *  - Nhập thông tin đại diện bên giao, bên nhận và địa chỉ hai bên.
 *  - Bật / tắt việc che bớt SĐT, tên, địa chỉ người nhận.
 *  - Bấm "In biên bản" để mở biên bản giao nhận đúng mẫu ở tab mới (in hoặc lưu PDF).
 * @param {Array} orders Danh sách đơn đã bàn giao lấy từ API /shipping/handover/handed-over.
 * @param {string} defaultSender Tên người đang đăng nhập, điền sẵn vào "Đại diện bên giao".
 */
function HandedOverReport({ orders, defaultSender }) {
  // UC-096 - Ngày bàn giao đang lọc, mặc định là hôm nay
  const [day, setDay] = useState(() => localDay(new Date()));
  // UC-096 - Tập id các đơn được chọn để in vào biên bản
  const [selected, setSelected] = useState(() => new Set());
  // UC-096 - Thông tin đại diện và địa chỉ của bên giao / bên nhận
  const [form, setForm] = useState({ senderName: defaultSender, senderAddress: '', receiverName: '', receiverAddress: '' });
  // UC-096 - Có che bớt thông tin người nhận hay không (mặc định che như mẫu Shopee)
  const [masked, setMasked] = useState(true);
  // UC-096 - Lỗi khi mở cửa sổ in (ví dụ trình duyệt chặn popup)
  const [printError, setPrintError] = useState('');

  // UC-096 - Các đơn bàn giao trong ngày đã chọn
  const visible = useMemo(() => (day ? orders.filter((order) => localDay(order.handedOverAt) === day) : orders), [orders, day]);
  // UC-096 - Mỗi khi đổi ngày hoặc danh sách thay đổi, mặc định chọn tất cả đơn đang hiển thị.
  useEffect(() => { setSelected(new Set(visible.map((order) => String(order.id)))); }, [visible]);
  // UC-096 - Thông tin người dùng có thể tải sau; nếu ô "Đại diện bên giao" còn trống thì điền tên người đăng nhập
  useEffect(() => { setForm((current) => (current.senderName ? current : { ...current, senderName: defaultSender })); }, [defaultSender]);

  // UC-096 - Chọn / bỏ chọn một đơn
  const toggle = (orderId) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(orderId)) next.delete(orderId); else next.add(orderId);
    return next;
  });
  // UC-096 - Chọn tất cả hoặc bỏ chọn tất cả đơn đang hiển thị
  const toggleAll = (checked) => setSelected(checked ? new Set(visible.map((order) => String(order.id))) : new Set());
  // UC-096 - Danh sách đơn thực sự được in, giữ đúng thứ tự trong bảng
  const chosen = visible.filter((order) => selected.has(String(order.id)));
  // UC-096 - Gắn giá trị và hàm cập nhật cho từng ô nhập của form biên bản
  const field = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }), style: input });

  // UC-096 - In biên bản: mở cửa sổ ngay trong sự kiện click để trình duyệt không chặn popup,
  // sau đó tải file tạo biên bản (handoverReportPrint) và ghi biên bản các đơn đã chọn vào cửa sổ đó.
  // Lỗi thì đóng cửa sổ trống và hiện thông báo.
  const print = async () => {
    setPrintError('');
    const tab = window.open('', '_blank');
    try {
      const { printHandoverReport, handoverReportId } = await import('../../utils/handoverReportPrint');
      printHandoverReport({ ...form, orders: chosen, masked, reportId: handoverReportId() }, tab);
    } catch (err) {
      tab?.close();
      setPrintError(err.message || 'Không mở được biên bản.');
    }
  };

  return <>
    <div style={{ background: '#f7f5f2', border: '1px solid #ece6df', borderRadius: 10, padding: '.9rem', margin: '.75rem 0' }}>
      <h3 style={{ margin: '0 0 .7rem', display: 'flex', alignItems: 'center', gap: '.45rem', fontSize: '1rem' }}>
        <FileText size={18} /> Biên bản giao nhận hàng hóa
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '.6rem' }}>
        <label>Ngày bàn giao
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={input} />
        </label>
        <label>Đại diện bên giao<input placeholder="Tên người giao hàng" {...field('senderName')} /></label>
        <label>Địa chỉ bên giao<input placeholder="Địa chỉ kho" {...field('senderAddress')} /></label>
        <label>Đại diện bên nhận<input placeholder="Tên shipper / đơn vị vận chuyển" {...field('receiverName')} /></label>
        <label>Địa chỉ bên nhận<input placeholder="Không bắt buộc" {...field('receiverAddress')} /></label>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginTop: '.75rem' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '.4rem' }}>
          <input type="checkbox" checked={masked} onChange={(e) => setMasked(e.target.checked)} />
          Che bớt SĐT, tên và địa chỉ người nhận (như mẫu Shopee)
        </label>
        <button type="button" onClick={print} disabled={!chosen.length} style={{ marginLeft: 'auto', padding: '.6rem .9rem' }}>
          <Printer size={16} /> In biên bản ({chosen.length} đơn)
        </button>
      </div>
      {!day && <small style={{ color: '#66717c' }}>Đang hiển thị tất cả ngày (tối đa 500 đơn mới nhất).</small>}
      {printError && <div role="alert" style={{ color: '#b42318', marginTop: '.5rem' }}>{printError}</div>}
    </div>
    <OrderTable orders={visible} handedOver selected={selected} onToggle={toggle} onToggleAll={toggleAll} />
  </>;
}

/** UC-095 - Trang bàn giao đơn hàng cho nhà vận chuyển. */
export default function ShippingPage() {
  // UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Tên người đăng nhập dùng làm "Đại diện bên giao" mặc định trên biên bản
  const { user } = useAuth();
  const defaultSender = user?.fullName || user?.name || user?.username || '';
  const [readyOrders, setReadyOrders] = useState([]);
  const [handedOrders, setHandedOrders] = useState([]);
  const [tab, setTab] = useState('ready');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [manualCode, setManualCode] = useState('');
  const scanningRef = useRef(false);

  // Tải lại danh sách đơn chờ bàn giao và đã bàn giao
  const reload = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const [ready, handed] = await Promise.all([shippingService.getHandoverReady(), shippingService.getHandedOver()]);
      setReadyOrders(ready.data.orders || []);
      setHandedOrders(handed.data.orders || []);
    } catch (err) { setError(scanErrorMessage(err) || 'Không tải được danh sách bàn giao.'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { reload(); }, [reload]);

  // UC-095 - Gửi mã vừa quét / nhập để bàn giao đơn
  const submitCode = useCallback(async (rawValue) => {
    const value = String(rawValue || '').trim();
    if (!value || scanningRef.current) return;
    scanningRef.current = true;
    try {
      const { data } = await shippingService.scanOrderHandover(value);
      const order = data.order;
      // Chuyển đơn từ danh sách chờ sang danh sách đã bàn giao ngay, không chờ tải lại.
      setReadyOrders((list) => list.filter((item) => String(item.id) !== String(order.id)));
      setHandedOrders((list) => [order, ...list.filter((item) => String(item.id) !== String(order.id))]);
      setNotice({ ok: true, text: `Đã bàn giao đơn ${order.orderCode} lúc ${dateTime(order.handedOverAt)}.` });
    } catch (err) {
      setNotice({ ok: false, text: scanErrorMessage(err) });
    } finally {
      scanningRef.current = false;
    }
  }, []);

  // Mã QR đơn và barcode vận đơn; cùng một mã đọc lại trong vòng 3 giây sẽ bị bỏ qua.
  const { videoRef, cameraOn, startCamera: openCamera, stopCamera } = useBarcodeCamera({
    onScan: (code) => submitCode(code), onError: setError, formats: ['QR_CODE', 'CODE_128'],
    duplicateWindowMs: 3000, resolution: 'hd' });
  // Bật camera để quét
  const startCamera = () => { setError(''); openCamera(); };

  // Bàn giao bằng mã nhập tay
  const submitManual = async (event) => {
    event.preventDefault();
    const value = manualCode;
    setManualCode('');
    await submitCode(value);
  };

  return <main className="shipping-handover-page" style={shell}>
    <style>{`
      @media (max-width: 768px) {
        .shipping-handover-page input,
        .shipping-handover-page select,
        .shipping-handover-page textarea { font-size: 16px !important; }
        .shipping-handover-page button { min-height: 44px; }
      }
      @media (max-width: 640px) {
        .shipping-handover-page { padding-bottom: calc(28px + env(safe-area-inset-bottom, 0px)) !important; }
        .shipping-handover-page h1 { font-size: 1.35rem; }
        .shipping-handover-tabs { overflow-x: auto; -webkit-overflow-scrolling: touch; flex-wrap: nowrap !important; }
        .shipping-handover-tabs button { flex: 0 0 auto; white-space: nowrap; }
        .shipping-handover-grid { grid-template-columns: 1fr !important; }
        .shipping-handover-form button, .shipping-camera-actions button { width: 100%; justify-content: center; display: inline-flex; align-items: center; gap: 6px; }
      }
    `}</style>
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
      <div>
        <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '.55rem' }}><Truck /> Vận chuyển &amp; bàn giao</h1>
      </div>
      <button onClick={reload} disabled={busy} style={{ padding: '.65rem .9rem' }}><RefreshCw size={16} /> Làm mới</button>
    </header>
    {error && <div role="alert" style={{ ...card, color: '#b42318' }}>{error}</div>}

    <section style={card}>
      <h2 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: '.5rem' }}><ScanLine size={20} /> Quét đơn bàn giao</h2>
      <div className="shipping-handover-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem', alignItems: 'start' }}>
        <div>
          <div style={{ position: 'relative', background: '#111', borderRadius: 10, overflow: 'hidden', aspectRatio: '4 / 3', display: 'grid', placeItems: 'center' }}>
            <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', display: cameraOn ? 'block' : 'none' }} />
            {!cameraOn && <div style={{ color: '#cfd5db', textAlign: 'center', padding: '1rem' }}><Camera size={36} /><p>Bật camera để quét QR trên đơn hàng.</p></div>}
          </div>
          <div className="shipping-camera-actions" style={{ display: 'flex', gap: '.6rem', marginTop: '.7rem' }}>
            {cameraOn
              ? <button onClick={stopCamera}><CameraOff size={16} /> Tắt camera</button>
              : <button onClick={startCamera}><Camera size={16} /> Bật camera</button>}
          </div>
        </div>
        <div>
          <form className="shipping-handover-form" onSubmit={submitManual} style={{ display: 'flex', gap: '.6rem', flexWrap: 'wrap' }}>
            <input aria-label="Mã đơn hoặc QR đơn" placeholder="Dùng máy quét cầm tay hoặc nhập mã đơn" value={manualCode}
              onChange={(e) => setManualCode(e.target.value)} style={{ ...input, flex: '1 1 220px' }} />
            <button type="submit"><PackageCheck size={16} /> Bàn giao</button>
          </form>
          {notice && <div role="status" style={{
            marginTop: '.8rem', padding: '.75rem', borderRadius: 8,
            background: notice.ok ? '#e9f7ef' : '#fdecea', color: notice.ok ? '#18794e' : '#b42318',
            display: 'flex', alignItems: 'center', gap: '.5rem',
          }}>{notice.ok && <CheckCircle size={18} />}{notice.text}</div>}
          <p style={{ color: '#66717c', fontSize: '.9rem' }}>
            Mỗi lần quét thành công, đơn chuyển sang trạng thái <strong>Đã bàn giao cho đơn vị vận chuyển</strong>,
            được ghi thời gian bàn giao và chuyển sang tab "Đã bàn giao".
          </p>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{readyOrders.length}</div><small style={{ color: '#66717c' }}>Đơn chờ bàn giao</small></div>
            <div><div style={{ fontSize: '1.6rem', fontWeight: 700, color: '#18794e' }}>{handedOrders.length}</div><small style={{ color: '#66717c' }}>Đơn đã bàn giao</small></div>
          </div>
        </div>
      </div>
    </section>

    <section style={card}>
      <div className="shipping-handover-tabs" role="tablist" style={{ display: 'flex', gap: '.25rem', borderBottom: '1px solid #e3e7eb', marginBottom: '.5rem' }}>
        <button role="tab" aria-selected={tab === 'ready'} style={tabButton(tab === 'ready')} onClick={() => setTab('ready')}>Đơn có thể bàn giao ({readyOrders.length})</button>
        <button role="tab" aria-selected={tab === 'handed'} style={tabButton(tab === 'handed')} onClick={() => setTab('handed')}>Đơn đã bàn giao ({handedOrders.length})</button>
      </div>
      {/* UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Tab "Đã bàn giao" dùng HandedOverReport (bảng có ô chọn + nút in biên bản) */}
      {tab === 'ready' ? <OrderTable orders={readyOrders} /> : <HandedOverReport orders={handedOrders} defaultSender={defaultSender} />}
    </section>
  </main>;
}
