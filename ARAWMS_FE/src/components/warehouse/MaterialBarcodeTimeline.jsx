/*
 * File: MaterialBarcodeTimeline.jsx
 * Author: Duy Anh
 * Date: 2026-12-04
 * Mô tả: UC-043 - Quản lý kho tra cứu một barcode cây vải / lô phụ liệu: hiện trạng và dòng thời gian
 * di chuyển, thay đổi trong kho (nhập, xếp kệ, chọn xuất, lấy hàng, xuất, vải thừa, nhập lại).
 */
import { useState } from 'react';
import { Camera, Search, X } from 'lucide-react';
import { materialStockService } from '../../services/materialStockService';
import { materialUnitLabel } from '../../utils/materialUnits';
import { useBarcodeCamera } from '../../hooks/useBarcodeCamera';

// Nhóm màu của từng loại mốc: nhập (xanh), xuất (đỏ), vải thừa (vàng), thao tác phiếu (xám)
const TONE = {
  RECEIVED: 'in', INBOUND_RECEIPT: 'in', REMNANT_CREATED: 'in', MANUAL_INBOUND: 'in',
  PUTAWAY: 'move', INBOUND_PUTAWAY: 'move', REMNANT_PUTAWAY: 'move', REMNANT_RETURN_PUTAWAY: 'move',
  PICKED: 'out', ISSUED: 'out', OUTBOUND_ISSUE_CUTTING: 'out', MANUAL_OUTBOUND: 'out', SUPPLIER_RETURN_OUTBOUND: 'out', DEFECT_DISPOSAL: 'out',
  REMNANT_REPORTED: 'remnant', REMNANT_CONFIRMED: 'remnant', REMNANT_DISCREPANCY: 'warn', REMNANT_CANCELLED: 'warn', DEFECT_QUARANTINE: 'warn',
};
// UC-043 - Thông tin cần có của từng loại mốc: hệ thống không ghi nhận thì hiện "Không xác định" thay vì bỏ trống
const UNKNOWN = 'Không xác định';
const EXPECTED = {
  RECEIVED: ['ticket', 'user'], INBOUND_RECEIPT: ['ticket', 'user'],
  PUTAWAY: ['ticket', 'location', 'user'], INBOUND_PUTAWAY: ['ticket', 'location', 'user'],
  REMNANT_PUTAWAY: ['ticket', 'location', 'user'], REMNANT_RETURN_PUTAWAY: ['ticket', 'location', 'user'],
  PICKED: ['location', 'user'], OUTBOUND_ISSUE_CUTTING: ['location', 'user'], ISSUED: ['user'],
};
const needs = (event, field) => Boolean(EXPECTED[event.type]?.includes(field));
const dateTime = (value) => new Date(value).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const n = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });

/** UC-043 - Ô tra cứu barcode và kết quả dòng thời gian (chỉ hiển thị cho Quản lý kho). */
export default function MaterialBarcodeTimeline() {
  const [code, setCode] = useState('');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Gọi API dòng thời gian của barcode
  const lookup = async (value = code) => {
    const barcode = String(value || '').trim().toUpperCase();
    if (!barcode) return;
    setCode(barcode); setBusy(true); setError('');
    try {
      const res = await materialStockService.barcodeTimeline(barcode);
      setData(res.data);
    } catch (err) {
      setData(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const { videoRef, cameraOn, startCamera, stopCamera } = useBarcodeCamera({
    onScan: (value) => lookup(value), onError: setError, stopAfterScan: false, duplicateWindowMs: 2500,
  });

  return <section className="fg-stock-card rms-trace" aria-label="Tra cứu barcode nguyên phụ liệu">
    <div className="rms-trace-head">
      <div><h2>Truy vết barcode</h2><p>Quét hoặc nhập barcode cây vải / lô phụ liệu để xem hành trình trong kho.</p></div>
      <form className="rms-trace-form" onSubmit={(event) => { event.preventDefault(); lookup(); }}>
        <input value={code} placeholder="VD: CV-VN-001-C001" aria-label="Barcode"
          onChange={(event) => setCode(event.target.value.toUpperCase())} />
        <button type="submit" className="btn-ara-primary" disabled={busy || !code.trim()}><Search size={15} /> {busy ? 'Đang tra…' : 'Tra cứu'}</button>
        <button type="button" className="btn-ara-secondary" onClick={cameraOn ? stopCamera : startCamera}>
          <Camera size={15} /> {cameraOn ? 'Tắt camera' : 'Quét camera'}</button>
        {data && <button type="button" className="btn-ara-secondary" title="Xóa kết quả"
          onClick={() => { setData(null); setCode(''); setError(''); }}><X size={15} /></button>}
      </form>
    </div>
    {cameraOn && <video ref={videoRef} className="rms-trace-video" autoPlay muted playsInline />}
    {error && <p className="finished-goods-message error" role="alert">{error}</p>}

    {data && <MaterialTimelineResult data={data} onLookup={lookup} />}
  </section>;
}

/** UC-043 - Kết quả truy vết một barcode nguyên phụ liệu: thẻ hiện trạng và dòng thời gian (dùng chung cho trang Kho NPL và trang Tra cứu barcode). */
export function MaterialTimelineResult({ data, onLookup }) {
  const item = data?.item;
  if (!item) return null;
  const lookup = onLookup || (() => {});
  const unit = materialUnitLabel(item.unit);
  return <>
      {/* Hiện trạng của cây / lô */}
      <div className="rms-trace-summary">
        <div className="rms-trace-id" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {(() => {
            const imgs = Array.isArray(item.images) && item.images.length > 0 ? item.images : (item.imageUrl ? [{ url: item.imageUrl }] : []);
            return imgs.length > 0 ? (
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                {imgs.slice(0, 3).map((img, idx) => (
                  <a key={`${img.url}-${idx}`} href={img.url} target="_blank" rel="noreferrer" title="Xem ảnh nguyên phụ liệu" style={{
                    width: 52, height: 52, borderRadius: 8, border: idx === 0 ? '2px solid #8A6A46' : '1px solid #E3D9CD', overflow: 'hidden', display: 'block',
                  }}>
                    <img src={img.url} alt={`${item.materialName} #${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </a>
                ))}
              </div>
            ) : null;
          })()}
          <div style={{ minWidth: 0 }}>
            <code>{item.barcode}</code>
            <strong>{item.materialName}{item.color ? ` · ${item.color}` : ''}</strong>
            <span>{item.materialCode}{item.widthCm ? ` · Khổ ${item.widthCm} cm` : ''}{item.gsm ? ` · ${item.gsm} g/m²` : ''} · {item.kind === 'ROLL' ? 'Cây vải' : 'Lô phụ liệu'}</span>
          </div>
        </div>
        <dl>
          <div><dt>Trạng thái</dt><dd><span className={`rms-trace-status s-${String(item.status).toLowerCase()}`}>{item.statusLabel}</span></dd></div>
          <div><dt>Còn / ban đầu</dt><dd>{n(item.currentQuantity)} / {n(item.initialQuantity)} {unit}</dd></div>
          <div><dt>Kệ hiện tại</dt><dd>{item.locationCodes.join(', ') || '—'}</dd></div>
          <div><dt>Nhà cung cấp</dt><dd>{item.supplierName || '—'}</dd></div>
          <div><dt>Ngày nhập (FIFO)</dt><dd>{item.receivedAt ? dateTime(item.receivedAt) : '—'}</dd></div>
          {item.parentBarcode && <div><dt>Tách từ cây</dt><dd><button type="button" className="rms-trace-link" onClick={() => lookup(item.parentBarcode)}>{item.parentBarcode}</button></dd></div>}
          {item.mergedIntoBarcode && <div><dt>Đã gộp vào cây</dt><dd><button type="button" className="rms-trace-link" onClick={() => lookup(item.mergedIntoBarcode)}>{item.mergedIntoBarcode}</button>{item.mergedIntoRequestCode ? ` (${item.mergedIntoRequestCode})` : ''}</dd></div>}
          {item.mergedSourceBarcodes?.length > 0 && <div><dt>Gộp từ các cây</dt><dd style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{item.mergedSourceBarcodes.map((code) =>
            <button key={code} type="button" className="rms-trace-link" onClick={() => lookup(code)}>{code}</button>)}</dd></div>}
          {item.children.length > 0 && <div><dt>Cây vải thừa tách ra</dt><dd>{item.children.map((c) =>
            <button key={c.barcode} type="button" className="rms-trace-link" onClick={() => lookup(c.barcode)}>{c.barcode}</button>)}</dd></div>}
        </dl>
      </div>

      {/* Dòng thời gian, cũ nhất ở trên */}
      {data.timeline.length ? <ol className="rms-timeline">
        {data.timeline.map((event, index) => <li key={index} className={`tone-${TONE[event.type] || 'info'}`}>
          <time>{dateTime(event.at)}</time>
          <div className="rms-timeline-body">
            <div className="rms-timeline-title">
              <strong>{event.title}</strong>
              {event.ticketCode
                ? <span className="rms-timeline-ticket">{event.ticketCode}</span>
                : needs(event, 'ticket') && <span className="rms-timeline-ticket is-unknown">Phiếu: {UNKNOWN}</span>}
              {event.quantityChange != null && <span className={event.quantityChange >= 0 ? 'rms-in' : 'rms-out'}>
                {event.quantityChange >= 0 ? '+' : ''}{n(event.quantityChange)} {unit}</span>}
              {event.quantityChange == null && event.quantity != null && <span className="rms-timeline-qty">{n(event.quantity)} {unit}</span>}
            </div>
            <div className="rms-timeline-meta">
              {event.locationCode
                ? <span>Kệ: {event.fromLocationCode ? <>{event.fromLocationCode} → </> : null}<b>{event.locationCode}</b></span>
                : needs(event, 'location') && <span>Kệ: <i className="rms-unknown">{UNKNOWN}</i></span>}
              {event.before != null && event.after != null && <span>Tồn: {n(event.before)} → {n(event.after)}</span>}
              {event.user
                ? <span>Người thực hiện: {event.user.fullName}{event.user.employeeCode ? ` (${event.user.employeeCode})` : ''}</span>
                : needs(event, 'user') && <span>Người thực hiện: <i className="rms-unknown">{UNKNOWN}</i></span>}
            </div>
            {event.note && <p>{event.note}</p>}
          </div>
        </li>)}
      </ol> : <p className="rms-trace-empty">Chưa có mốc nào được ghi nhận cho barcode này.</p>}
      {data.limitations?.map((text) => <p key={text} className="rms-trace-note">{text}</p>)}
  </>;
}
