/*
 * File: StocktakePage.jsx
 * Mô tả: UC-068, UC-069, UC-070 - Trang tạo lịch kiểm kê của Quản lý kho: tạo / sửa / tạm dừng / hủy lịch và phiên kiểm kê,
 * xem danh sách phiên và mở báo cáo chênh lệch (UC-073).
 * UC-068, UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Phiên sinh từ lịch định kỳ ghi "Từ lịch định kỳ"; nút Sửa / Hủy phiên chỉ hiện khi phiên
 * chưa tới giờ bắt đầu kiểm, tới giờ thì phiên hiện "Đến giờ kiểm".
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { stocktakeService as api } from '../../services/stocktakeService';
import '../../styles/stocktake.css';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';
import { toastError, toastSuccess } from '../../utils/globalToast';

// Loại mặt hàng kiểm kê theo loại kho; ngày hôm nay; form trống mặc định
const itemTypeForWarehouse = (warehouseType) => warehouseType === 'FINISHED_GOODS' ? 'SKU' : 'RAW_MATERIAL';
const localDate = () => new Date().toLocaleDateString('sv-SE');
const empty = (warehouseType = '') => ({ name: '', warehouseType, scopeType: '', zoneCode: '', rackId: '',
  itemType: itemTypeForWarehouse(warehouseType), itemId: '', recurrence: 'ONCE', weekday: 1,
  monthDay: 1, monthEnd: false, quarterMonth: 1, startDate: localDate(),
  startTime: '07:30', endTime: '09:30', endDate: '', inspectorId: '', approverId: '', hideSystemQty: true, instructions: '' });
const scopeTypeLabel = { WAREHOUSE: 'Toàn kho', ZONE: 'Khu', RACK: 'Kệ', ITEM: 'Mặt hàng' };
const recurrenceLabel = { ONCE: 'Một lần', WEEKLY: 'Hằng tuần', MONTHLY: 'Hằng tháng', QUARTERLY: 'Mỗi quý' };
const statusLabel = { WAITING: 'Chờ thực hiện', FROZEN_COUNTING: 'Đang kiểm', VARIANCE_REVIEW: 'Chờ duyệt', APPROVED_PENDING_ADJUSTMENT: 'Đã duyệt · chờ điều chỉnh',
  APPROVED_COMPLETED: 'Đã kết thúc', CANCELLED: 'Đã hủy' };
const weekdays = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
// Ngày / giờ theo giờ Việt Nam để điền lại form sửa phiên.
const vnDateOf = (value) => new Date(value).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
// Các hàm định dạng: giờ VN, id, ngày giờ hiển thị, giờ:phút
const vnTimeOf = (value) => new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const refId = (value) => String(value?._id || value || '');
const niceDate = (value) => value ? new Date(value).toLocaleString('vi-VN') : '—';
const hm = (value) => new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
// Ngày kiểm + khung giờ, vd "20/11/2026 · 07:30 – 09:30"; khác ngày thì hiện đủ ngày giờ kết thúc.
const timeRange = (start, end) => !start ? '—' : !end ? niceDate(start)
  : new Date(start).toDateString() === new Date(end).toDateString()
    ? `${new Date(start).toLocaleDateString('vi-VN')} · ${hm(start)} – ${hm(end)}` : `${niceDate(start)} – ${niceDate(end)}`;
// UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Phiên còn sửa / hủy được: đang chờ thực hiện và chưa tới giờ bắt đầu kiểm (giống isSessionEditable ở backend)
const sessionEditable = (session) => session.status === 'WAITING' && session.scheduledAt && new Date(session.scheduledAt) > new Date();
// UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Nhãn trạng thái phiên; phiên chờ thực hiện đã tới giờ bắt đầu hiện "Đến giờ kiểm" (không sửa / hủy được nữa)
const sessionStatusText = (session) => session.status === 'WAITING' && !sessionEditable(session)
  ? 'Đến giờ kiểm' : statusLabel[session.status] || session.status;

/** Trang quản lý lịch và phiên kiểm kê. */
export default function StocktakePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Khi thử URL cục bộ chưa đăng nhập thì dùng danh tính quản lý thử nghiệm tương ứng của backend.
  const canManageStocktake = ['OWNER', 'WAREHOUSE_MANAGER'].includes(user?.roleCode);
  const [data, setData] = useState({ sessions: [], schedules: [] });
  const [options, setOptions] = useState({ warehouses: [], locations: [], inspectors: [], approvers: [], materials: [], skus: [], racks: [] });
  const [tab, setTab] = useState('sessions');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  // null = tạo mới; { kind: 'schedule' | 'session', id, version?, updatedAt?, originalStartDate } = đang sửa.
  const [editing, setEditing] = useState(null);
  const [error, setErrorState] = useState('');
  const setError = useCallback((msg) => {
    setErrorState(msg || '');
    if (msg) toastError(msg);
  }, []);
  const setNotice = useCallback((msg) => { if (msg) toastSuccess(msg); }, []);
  const [busy, setBusy] = useState(false);
  // Tự tải lại khi role khác thay đổi dữ liệu liên quan (không cần reload trang)
  useRealtimeRefresh(['arawms-stocktake-realtime'], () => load());
  // UC-070 - Tải dữ liệu chọn lựa và danh sách lịch / phiên kiểm kê
  const load = useCallback(async () => {
    const [list, choices] = await Promise.all([api.list(), api.options()]);
    setData(list.data); setOptions(choices.data);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  const zones = [...new Set(options.locations.filter((x) => x.warehouseType === form.warehouseType).map((x) => x.zoneCode).filter(Boolean))];
  const racks = options.racks.filter((rack) => rack.warehouseType === form.warehouseType);
  const items = form.warehouseType === 'RAW_MATERIAL' ? options.materials : options.skus;
  // Tên hiển thị của phạm vi kiểm kê
  const scopeName = (value) => {
    if (value.scopeType === 'ZONE') return `Khu ${value.zoneCode || ''}`;
    if (value.scopeType === 'RACK') {
      const rack = options.racks.find((x) => String(x.id) === String(value.rackId));
      return rack ? `Khu ${rack.zoneCode} · Kệ ${rack.code}` : value.rackCode || scopeTypeLabel.RACK;
    }
    if (value.scopeType === 'ITEM') {
      const source = value.itemType === 'SKU' ? options.skus : options.materials;
      const item = source.find((x) => String(x._id) === String(value.itemId));
      return item ? `${item.materialCode || item.skuCode} · ${item.materialName || item.productName}` : scopeTypeLabel.ITEM;
    }
    return value.scopeType === 'ZONE' ? `Khu ${value.zoneCode || 'chưa chọn'}`
      : value.scopeType === 'WAREHOUSE' ? scopeTypeLabel.WAREHOUSE : 'Chọn phạm vi';
  };
  // Tên hiển thị của loại kho
  const warehouseLabel = (warehouseType) => warehouseType === 'ALL' ? 'Nguyên phụ liệu + thành phẩm'
    : warehouseType === 'RAW_MATERIAL' ? 'Kho nguyên phụ liệu' : warehouseType === 'FINISHED_GOODS' ? 'Kho thành phẩm' : 'Chưa chọn kho';
  // UC-068 / UC-069 - Lưu form: tạo mới hoặc cập nhật lịch / phiên kiểm kê
  async function submit(event) {
    event.preventDefault(); setError('');
    const keepsPastStart = editing && form.startDate === editing.originalStartDate;
    if (form.recurrence === 'MONTHLY') {
      const hasMonthDay = form.monthDay !== '' && form.monthDay !== null && form.monthDay !== undefined;
      const md = Number(form.monthDay);
      if ((!form.monthEnd && !hasMonthDay) || (hasMonthDay && (!Number.isInteger(md) || md < 1 || md > 31))) {
        setError('Ngày trong tháng phải là số nguyên từ 1 đến 31.');
        return;
      }
    }
    if (form.startDate < localDate() && !keepsPastStart) { setError('Ngày bắt đầu không được ở trong quá khứ.'); return; }
    if (form.endDate && form.endDate < form.startDate) { setError('Ngày kết thúc phải từ ngày bắt đầu trở đi.'); return; }
    if (!form.endTime || form.endTime <= form.startTime) { setError('Giờ kết thúc phải sau giờ bắt đầu (trong cùng ngày).'); return; }
    if (form.recurrence === 'ONCE' && new Date(`${form.startDate}T${form.endTime}`) <= new Date()) { setError('Khung giờ kiểm kê đã qua, hãy chọn giờ khác.'); return; }
    setBusy(true);
    try {
      const payload = { ...form, rackCode: racks.find((x) => String(x.id) === String(form.rackId))?.code };
      if (editing?.kind === 'schedule') await api.updateSchedule(editing.id, { ...payload, version: editing.version });
      else if (editing?.kind === 'session') await api.updateSession(editing.id, { ...payload, updatedAt: editing.updatedAt });
      else await api.create(payload);
      setOpen(false); setEditing(null); setForm(empty()); await load(); setTab(form.recurrence === 'ONCE' ? 'sessions' : 'schedules');
      // UC-068, UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Thông báo sau khi lưu: sửa lịch thì các phiên sắp tới được tạo lại; tạo lịch thì phiên 7 ngày tới được tạo sẵn
      setNotice(editing?.kind === 'schedule' ? 'Đã cập nhật lịch định kỳ; các phiên sắp tới chưa tới giờ kiểm đã được tạo lại theo lịch mới.'
        : editing?.kind === 'session' ? 'Đã cập nhật phiên kiểm kê; nhân viên kỹ thuật và nhân viên kho nhận lịch mới.'
          : form.recurrence === 'ONCE' ? 'Đã phát lệnh kiểm kê.' : 'Đã tạo lịch định kỳ; phiên kiểm kê trong 7 ngày tới được tạo sẵn ở tab "Phiên kiểm kê".'); }
    catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  }
  // Mở form với danh sách vị trí / người mới nhất; fill(latestOptions) trả về dữ liệu điền sẵn.
  async function openForm(fill, edit = null) {
    setBusy(true); setError(''); setNotice('');
    try {
      const latest = await api.options();
      setOptions(latest.data);
      setForm(fill(latest.data)); setEditing(edit);
      setOpen(true);
    } catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  }
  // Mở form tạo mới
  const openCreate = () => openForm((latest) => ({ ...empty(),
    inspectorId: latest.inspectors.length === 1 ? latest.inspectors[0]._id : '' }));
  // UC-069 - Mở form sửa lịch định kỳ
  const openEditSchedule = (schedule) => openForm(() => ({ ...empty(schedule.warehouseType), name: schedule.name,
    warehouseType: schedule.warehouseType, scopeType: schedule.scopeType, zoneCode: schedule.zoneCode || '',
    rackId: schedule.rackId ? String(schedule.rackId) : '', itemType: schedule.itemType || itemTypeForWarehouse(schedule.warehouseType),
    itemId: schedule.itemId ? String(schedule.itemId) : '', recurrence: schedule.recurrence, weekday: schedule.weekday ?? 1,
    monthDay: schedule.monthDay ?? 1, monthEnd: Boolean(schedule.monthEnd), quarterMonth: schedule.quarterMonth ?? 1,
    startDate: String(schedule.startDate).slice(0, 10), startTime: schedule.startTime, endTime: schedule.endTime || '',
    endDate: schedule.endDate ? String(schedule.endDate).slice(0, 10) : '', inspectorId: refId(schedule.inspectorId),
    approverId: refId(schedule.approverId), hideSystemQty: schedule.hideSystemQty !== false, instructions: schedule.instructions || '' }),
  { kind: 'schedule', id: schedule._id, version: schedule.version, originalStartDate: String(schedule.startDate).slice(0, 10) });
  // UC-069 - Mở form sửa phiên kiểm kê chưa bắt đầu
  const openEditSession = (session) => openForm(() => ({ ...empty(session.warehouseType), name: session.name || '',
    warehouseType: session.warehouseType, scopeType: session.scopeType, zoneCode: session.zoneCode || '',
    rackId: session.rackId ? String(session.rackId) : '', itemType: session.itemType || itemTypeForWarehouse(session.warehouseType),
    itemId: session.itemId ? String(session.itemId) : '', recurrence: 'ONCE', startDate: vnDateOf(session.scheduledAt),
    startTime: vnTimeOf(session.scheduledAt), endTime: vnTimeOf(session.dueAt), inspectorId: refId(session.inspectorId),
    approverId: refId(session.approverId), instructions: session.instructions || '' }),
  { kind: 'session', id: session._id, updatedAt: session.updatedAt, originalStartDate: vnDateOf(session.scheduledAt) });
  // Đóng form
  const closeForm = () => { setOpen(false); setEditing(null); };
  // UC-069 - Hủy lịch kiểm kê
  async function cancelSchedule(schedule) {
    if (!window.confirm(`Hủy lịch "${schedule.name}"? Lịch đã hủy không tiếp tục lại được; các phiên đã phát vẫn được giữ.`)) return;
    setBusy(true); setError('');
    try { await api.setScheduleStatus(schedule._id, { status: 'CANCELLED', version: schedule.version }); await load(); setNotice('Đã hủy lịch định kỳ.'); }
    catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  }
  // UC-069 - Hủy phiên kiểm kê
  async function cancelSession(session) {
    if (!window.confirm(`Hủy phiên ${session.sessionCode}? Nhân viên kỹ thuật được giao sẽ nhận thông báo hủy.`)) return;
    setBusy(true); setError('');
    try { await api.cancelSession(session._id, {}); await load(); setNotice(`Đã hủy phiên ${session.sessionCode}.`); }
    catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  }
  // UC-069 - Tạm dừng / tiếp tục lịch kiểm kê
  async function toggle(schedule) {
    setBusy(true);
    try { await api.setScheduleStatus(schedule._id, { status: schedule.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE', version: schedule.version });
      await load(); setNotice(schedule.status === 'ACTIVE' ? 'Đã tạm dừng lịch; phiên đã phát vẫn được giữ.' : 'Đã tiếp tục lịch.'); }
    catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  }
  // Danh sách phiên kiểm kê để hiển thị
  const sessions = useMemo(() => data.sessions, [data.sessions]);
  return <main className="stocktake-page" style={PAGE_CONTAINER_STYLE}>
    <header className="wms-page-header"><div><nav><Link to="/">Trang chủ</Link> / Kiểm kê kho</nav><WarehousePageTitle icon="stocktake" eyebrow="VẬN HÀNH KHO / KIỂM KÊ" title="Kiểm kê kho" /></div><div className="stocktake-actions"><span>Kho nguyên phụ liệu và thành phẩm</span>
        <button onClick={() => load().catch((e) => setError(e.message))}>Làm mới</button>{canManageStocktake && <button className="primary" disabled={busy} onClick={openCreate}>Tạo lệnh kiểm kê</button>}</div></header>
    <nav className="stocktake-tabs"><button className={tab === 'sessions' ? 'active' : ''} onClick={() => setTab('sessions')}>Phiên kiểm kê</button>
      <button className={tab === 'schedules' ? 'active' : ''} onClick={() => setTab('schedules')}>Lịch định kỳ</button>
      <button className={tab === 'reports' ? 'active' : ''} onClick={() => setTab('reports')}>Báo cáo</button></nav>
    <section className="stocktake-card"><div className="stocktake-table"><table><thead><tr>{tab === 'schedules' ? <><th>Lịch</th><th>Phạm vi</th><th>Lặp</th><th>Người kiểm</th><th>Người duyệt</th><th>Trạng thái</th><th></th></> :
      <><th>Phiên</th><th>Phạm vi</th><th>Thời gian</th><th>Người kiểm</th><th>Tiến độ</th><th>Trạng thái</th><th>Khóa</th>{tab === 'sessions' && <th></th>}</>}</tr></thead><tbody>
      {tab === 'schedules' ? data.schedules.map((schedule) => <tr key={schedule._id}><td><strong>{schedule.name}</strong><small>{warehouseLabel(schedule.warehouseType)}</small></td>
        <td>{scopeName(schedule)}</td><td>{recurrenceLabel[schedule.recurrence]}{schedule.recurrence === 'WEEKLY' ? ` · ${weekdays[schedule.weekday]}` : schedule.recurrence === 'MONTHLY' ? ` · ${schedule.monthEnd ? 'Cuối tháng' : `Ngày ${schedule.monthDay}`}` : schedule.recurrence === 'QUARTERLY' ? ` · Tháng ${schedule.quarterMonth} của quý` : ''}<small>{schedule.startTime}{schedule.endTime ? ` – ${schedule.endTime}` : ''}</small></td>
        <td>{schedule.inspectorId?.fullName || '—'}</td><td>{schedule.approverId?.fullName || '—'}</td><td>{schedule.status === 'ACTIVE' ? 'Đang chạy' : schedule.status === 'PAUSED' ? 'Đã tạm dừng' : 'Đã hủy'}</td>
        <td>{canManageStocktake && schedule.status !== 'CANCELLED' && <div className="stocktake-row-actions">
          <button disabled={busy} onClick={() => openEditSchedule(schedule)}>Sửa</button>
          <button disabled={busy} onClick={() => toggle(schedule)}>{schedule.status === 'ACTIVE' ? 'Tạm dừng' : 'Tiếp tục'}</button>
          <button disabled={busy} onClick={() => cancelSchedule(schedule)}>Hủy lịch</button></div>}</td></tr>) : (tab === 'reports' ? sessions.filter((x) => x.status !== 'FROZEN_COUNTING') : sessions).map((session) => <tr key={session._id} className="stocktake-row-link" title="Xem chi tiết báo cáo" onClick={() => navigate(`/warehouse/stocktake/${session._id}`)}>
        <td><Link to={`/warehouse/stocktake/${session._id}`} onClick={(e) => e.stopPropagation()}><strong>{session.sessionCode}</strong></Link><small>{session.name}</small>{session.scheduleId && <small>Từ lịch định kỳ</small>}</td><td>{scopeName(session)}</td><td>{timeRange(session.scheduledAt, session.dueAt)}</td>
        <td>{session.inspectorId?.fullName || '—'}</td><td>{['WAITING', 'FROZEN_COUNTING'].includes(session.status) ? 'Đang thực hiện' : `${session.totalDiscrepancyCount || 0} dòng lệch`}</td><td>{sessionStatusText(session)}</td><td>{session.status === 'FROZEN_COUNTING' ? 'Đang khóa' : 'Không khóa'}</td>
        {/* UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Nút Sửa / Hủy phiên chỉ hiện khi phiên chưa tới giờ bắt đầu kiểm */}
        {tab === 'sessions' && <td onClick={(e) => e.stopPropagation()}>{canManageStocktake && sessionEditable(session) && <div className="stocktake-row-actions">
          <button disabled={busy} onClick={() => openEditSession(session)}>Sửa</button>
          <button disabled={busy} onClick={() => cancelSession(session)}>Hủy phiên</button></div>}</td>}</tr>)}
      </tbody></table></div>{(tab === 'schedules' ? !data.schedules.length : !(tab === 'reports' ? sessions.some((x) => !['WAITING', 'FROZEN_COUNTING'].includes(x.status)) : sessions.length)) && <p className="stocktake-empty">Chưa có dữ liệu.</p>}</section>
    {open && <div className="stocktake-overlay"><form className="stocktake-modal" onSubmit={submit}>
      <header><div><h2>{editing?.kind === 'schedule' ? 'Sửa lịch định kỳ' : editing?.kind === 'session' ? 'Sửa phiên kiểm kê' : 'Tạo lệnh kiểm kê'}</h2><p>Chọn phạm vi, thời gian và người phụ trách.</p></div><button type="button" aria-label="Đóng" onClick={closeForm}>×</button></header>
      {/* Lỗi khi lưu phải hiện trong modal, nếu không sẽ bị lớp phủ che mất. */}
      {error && <p className="stocktake-error" role="alert" style={{ margin: '0 1.25rem' }}>{error}</p>}
      <div className="stocktake-form-body"><section className="stocktake-card"><label className="wide">Tên lệnh *<input required minLength="2" maxLength="160" placeholder="VD: Kiểm kê định kỳ tuần 2 tháng 12" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Phạm vi kiểm kê *<select required value={form.scopeType} onChange={(e) => { const scopeType = e.target.value; setForm({ ...form, scopeType, warehouseType: scopeType === 'WAREHOUSE' ? 'ALL' : '', itemType: '', zoneCode: '', rackId: '', itemId: '' }); }}><option value="">Chọn chính xác phạm vi</option><option value="WAREHOUSE">Toàn kho (nguyên phụ liệu + thành phẩm)</option><option value="ZONE">Một khu</option><option value="RACK">Một kệ</option></select></label>
        <label>Tần suất kiểm kê *<select value={form.recurrence} disabled={editing?.kind === 'session'} onChange={(e) => setForm({ ...form, recurrence: e.target.value })}>{editing?.kind !== 'schedule' && <option value="ONCE">Một lần</option>}<option value="WEEKLY">Hằng tuần</option><option value="MONTHLY">Hằng tháng</option><option value="QUARTERLY">Mỗi quý</option></select></label>
        {['ZONE', 'RACK', 'ITEM'].includes(form.scopeType) && <label>Loại kho *<select required value={form.warehouseType} onChange={(e) => setForm({ ...form, warehouseType: e.target.value, itemType: itemTypeForWarehouse(e.target.value), zoneCode: '', rackId: '', itemId: '' })}><option value="">Chọn kho nguyên phụ liệu hoặc thành phẩm</option>{options.warehouses.map((warehouse) => <option key={warehouse.code} value={warehouse.code}>{warehouse.name}</option>)}</select></label>}
        {form.scopeType === 'ZONE' && <label>Khu *<select required value={form.zoneCode} onChange={(e) => setForm({ ...form, zoneCode: e.target.value })}><option value="">Chọn khu</option>{zones.map((zone) => <option key={zone}>{zone}</option>)}</select></label>}
        {form.scopeType === 'RACK' && <label>Kệ *<select required value={form.rackId} onChange={(e) => { const rack = racks.find((item) => String(item.id) === e.target.value); setForm({ ...form, rackId: e.target.value, zoneCode: rack?.zoneCode || '' }); }}><option value="">Chọn kệ</option>{racks.map((rack) => <option key={String(rack.id)} value={String(rack.id)}>{rack.zoneCode} · {rack.code} · {rack.floors} tầng × {rack.binsPerFloor} ô</option>)}</select></label>}
        {form.scopeType === 'ITEM' && <label>Mặt hàng *<select required value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })}><option value="">Chọn mặt hàng</option>{items.map((item) => <option key={item._id} value={item._id}>{item.materialCode || item.skuCode} · {item.materialName || item.productName}</option>)}</select></label>}
        {form.recurrence === 'WEEKLY' && <label>Thứ *<select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}>{weekdays.map((day, i) => <option key={day} value={i}>{day}</option>)}</select></label>}
        {form.recurrence === 'MONTHLY' && <><label>Ngày trong tháng (1 – 31)<input required={!form.monthEnd} type="number" min="1" max="31" step="1" value={form.monthDay} onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') { setForm({ ...form, monthDay: '', monthEnd: false }); return; }
          const n = Math.trunc(Number(raw));
          if (!Number.isNaN(n)) setForm({ ...form, monthDay: Math.min(31, Math.max(1, n)), monthEnd: false });
        }} /></label><label className="check wide"><input type="checkbox" checked={form.monthEnd} onChange={(e) => setForm({ ...form, monthEnd: e.target.checked })} />Ngày cuối tháng nếu ngày đã chọn không tồn tại</label></>}
        {form.recurrence === 'QUARTERLY' && <label>Tháng trong quý<select value={form.quarterMonth} onChange={(e) => setForm({ ...form, quarterMonth: Number(e.target.value) })}><option value="1">Tháng đầu quý</option><option value="2">Tháng giữa quý</option><option value="3">Tháng cuối quý</option></select></label>}
        <div className="wide stocktake-window"><div className="stocktake-window-title">Thời gian kiểm kê *</div>
          <label>{form.recurrence === 'ONCE' ? 'Ngày kiểm kê' : 'Áp dụng từ ngày'}<input required type="date" min={editing?.originalStartDate && editing.originalStartDate < localDate() ? editing.originalStartDate : localDate()} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: e.target.value && form.endDate < e.target.value ? '' : form.endDate })} /></label>
          <label>Từ giờ<input required type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></label>
          <label>Đến giờ<input required type="time" min={form.startTime} value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></label>
          {form.recurrence !== 'ONCE' && <label>Ngừng lịch sau ngày<input type="date" min={form.startDate || localDate()} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label>}
          <p>{form.recurrence === 'ONCE' ? 'Kiểm kê' : 'Mỗi lần kiểm'} {form.startDate ? `ngày ${new Date(`${form.startDate}T00:00`).toLocaleDateString('vi-VN')} ` : ''}từ {form.startTime || '--:--'} đến {form.endTime || '--:--'}.
            {['FINISHED_GOODS', 'ALL'].includes(form.warehouseType) && ' Trong khung giờ này chỉ chức năng đóng hàng bị khóa (bàn giao đơn vẫn bình thường); đơn đang đóng dở sẽ không được ghi nhận và phải đóng lại.'}
            {' '}Nhân viên kỹ thuật được giao và nhân viên kho sẽ nhận thông báo.</p>
        </div>
        <label>Người kiểm kê (Kỹ thuật xưởng) *<select required value={form.inspectorId} onChange={(e) => setForm({ ...form, inspectorId: e.target.value })}><option value="">Chọn nhân viên kỹ thuật xưởng</option>{options.inspectors.map((person) => <option key={person._id} value={person._id}>{person.employeeCode} · {person.fullName}</option>)}</select></label>
        <label>Người duyệt (Quản lý kho/Owner) *<select required value={form.approverId} onChange={(e) => setForm({ ...form, approverId: e.target.value })}><option value="">Chọn quản lý kho hoặc Owner</option>{options.approvers.map((person) => <option key={person._id} value={person._id}>{person.employeeCode} · {person.fullName} · {person.roleCode === 'OWNER' ? 'Owner' : 'Quản lý kho'}</option>)}</select></label>
        <label className="wide">Hướng dẫn<textarea maxLength="1000" placeholder="Ghi chú lưu ý cho nhân viên kỹ thuật khi kiểm đếm..." value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></label>
        <label className="check wide"><input type="checkbox" checked={form.hideSystemQty} onChange={(e) => setForm({ ...form, hideSystemQty: e.target.checked })} />Ẩn số tồn hệ thống với người kiểm</label>
        <p className="wide stocktake-summary-bar">{scopeName(form)} · {warehouseLabel(form.warehouseType)} · {recurrenceLabel[form.recurrence]} · {form.startDate} · {form.startTime} – {form.endTime}</p>
      </section></div><footer><button type="button" onClick={closeForm}>Đóng</button><button className="primary" disabled={busy}>{busy ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : form.recurrence === 'ONCE' ? 'Phát lệnh' : 'Tạo lịch định kỳ'}</button></footer>
    </form></div>}
  </main>;
}
