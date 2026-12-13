/*
 * File: WarehouseRackContents.jsx
 * Author: Duy Anh
 * Date: 2026-10-28
 * Mô tả: UC-022 - Hiển thị tồn hiện tại và chỗ đã giữ chờ xếp theo từng ô vị trí trong kệ.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { warehousePutawayService as api } from '../../services/warehousePutawayService';
import { materialUnitLabel } from '../../utils/materialUnits';
import MaterialImageThumb from '../common/MaterialImageThumb';

// Định dạng số lượng kèm đơn vị
const qty = (value, unit) => `${Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} ${
  materialUnitLabel(unit)}`.trim();

/** Nhóm danh sách ô kệ theo từng tầng (tăng dần theo số tầng, trong tầng tăng dần theo số ô). */
function groupBinsByFloor(bins = []) {
  const map = new Map();
  for (const bin of bins) {
    const floor = Number(bin.floorNo || 1);
    if (!map.has(floor)) map.set(floor, []);
    map.get(floor).push(bin);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([floorNo, floorBins]) => ({
      floorNo,
      bins: [...floorBins].sort((a, b) => Number(a.binNo || 0) - Number(b.binNo || 0)),
    }));
}

/** Ô kho nguyên phụ liệu chứa cuộn và lô theo đơn vị riêng thay vì đếm theo chiếc như thành phẩm. */
function MaterialBin({ bin, expanded, onToggle }) {
  return <div className={`layout-contents-bin${expanded ? ' is-expanded' : ''}`}>
    <button
      type="button"
      className="layout-bin-trigger"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <div className="layout-bin-heading">
        <div className="layout-bin-title-row">
          <span className="layout-bin-chevron" aria-hidden="true">
            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </span>
          <div>
            <strong>Ô {String(bin.binNo).padStart(2, '0')}</strong>
            <small>{bin.locationCode}</small>
          </div>
        </div>
        <div className="layout-bin-total">
          Vật tư trong ô <strong>{bin.materials.filter((row) => row.actual > 0).length} loại</strong>
          <small>Sức chứa {Number(bin.capacity || 0).toLocaleString('vi-VN')} · Còn trống {Number(bin.available || 0).toLocaleString('vi-VN')}</small>
        </div>
      </div>
    </button>
    {expanded && (
      <div className="layout-bin-details">
        {bin.materials.length ? bin.materials.map((row) => <div key={String(row.rawMaterialId)}
          className="layout-contents-row"><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <MaterialImageThumb material={row} size={34} />
            <span><strong>{row.materialName || row.materialCode || 'Vật tư không còn trong danh mục'}</strong>
            <small>{row.materialCode}{row.color ? ` · ${row.color}` : ''}
              {row.rollCount ? ` · ${row.rollCount} cuộn vải` : ''}{row.lotCount ? ` · ${row.lotCount} lô` : ''}</small></span></span>
          <span><strong>{qty(row.actual, row.unit)} thực tế</strong>
            <small>{qty(row.pending, row.unit)} chờ xếp</small></span></div>)
          : <p className="layout-bin-empty">Chưa có nguyên phụ liệu trong ô.</p>}
      </div>
    )}
  </div>;
}

/** Dùng vị trí hiện tại của sản phẩm cho tồn thực tế và các dòng phân bổ đã xác nhận cho phần việc chờ xếp. */
export default function WarehouseRackContents({ rackId, notify, requestConfirm }) {
  const refreshPending = useRef(false);
  const refreshQueued = useRef(false);
  const [contents, setContents] = useState(null);
  const [issues, setIssues] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [expandedBins, setExpandedBins] = useState({});
  const [busy, setBusy] = useState(false);

  const toggleBin = (binId) => {
    const key = String(binId);
    setExpandedBins((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  /** Tải lại dữ liệu khi mở kệ hoặc khi quản lý bấm cập nhật. */
  const refresh = async () => {
    if (refreshPending.current) { refreshQueued.current = true; return; }
    refreshPending.current = true;
    setBusy(true);
    try {
      const [rack, reports, incidentsResponse] = await Promise.all([
        api.rackContents(rackId), api.issues(), api.incidents()]);
      setContents(rack.data.contents); setIssues(reports.data.issues);
      setIncidents(incidentsResponse.data.incidents);
    } catch (err) { notify(err.response?.data?.message || err.message, 'error'); }
    finally {
      refreshPending.current = false; setBusy(false);
      if (refreshQueued.current) { refreshQueued.current = false; queueMicrotask(() => refresh()); }
    }
  };
  useEffect(() => { setExpandedBins({}); refresh(); }, [rackId]);
  useEffect(() => {
    // Tải lại khi có sự kiện thay đổi tồn kho thành phẩm
    const update = (event) => { if (event.detail?.warehouseType === 'FINISHED_GOODS') refresh(); };
    // Phiếu nhập nguyên phụ liệu và lượt lấy hàng xuất kho làm thay đổi hàng trên kệ nguyên phụ liệu.
    const materialEvents = ['arawms-material-request-realtime', 'arawms-material-outbound-realtime'];
    window.addEventListener('arawms-putaway-realtime', update);
    materialEvents.forEach((name) => window.addEventListener(name, refresh));
    return () => {
      window.removeEventListener('arawms-putaway-realtime', update);
      materialEvents.forEach((name) => window.removeEventListener(name, refresh));
    };
  }, [rackId]);

  // UC-061 - Xử lý báo thiếu khi xếp: chấp nhận thiếu hoặc trả về cho nhân viên quét tiếp
  const resolve = async (issue, accept) => {
    setBusy(true);
    try {
      await api.resolveIssue(issue.allocationId, issue.lineId, accept);
      notify(accept ? 'Đã xác nhận số lượng hàng thiếu.' : 'Đã trả lại yêu cầu để tiếp tục xếp hàng.');
      await refresh();
    } catch (err) { notify(err.response?.data?.message || err.message, 'error'); setBusy(false); }
  };

  // UC-061 - Ghi nhận đã xem xét một sự cố khi xếp hàng
  const reviewIncident = async (incident) => {
    const note = window.prompt('Ghi kết quả xử lý sự cố:');
    if (!note?.trim()) return;
    requestConfirm({ title: 'Xác nhận xử lý sự cố',
      message: `Ghi nhận sự cố ${incident.barcode || 'xếp hàng'} đã được xử lý?`, label: 'Xác nhận xử lý',
      run: async () => {
        setBusy(true);
        try {
          await api.reviewIncident(incident._id, note.trim());
          notify('Đã ghi nhận kết quả xử lý sự cố.');
          await refresh();
        } catch (err) { notify(err.response?.data?.message || err.message, 'error'); setBusy(false); }
      } });
  };

  return <div className="layout-contents">
    <div className="layout-contents-title"><h3>Hàng trong kệ</h3>
      <button type="button" disabled={busy} onClick={refresh}>Làm mới</button></div>
    {contents?.warehouseType === 'RAW_MATERIAL' && <>
      <div className="layout-contents-stats">
        <span>Loại vật tư có hàng <strong>{contents.materialCount}</strong></span>
        <span>Cuộn vải <strong>{contents.rollCount}</strong></span>
        <span>Lô phụ liệu <strong>{contents.lotCount}</strong></span>
        <span>Còn chỗ <strong>{Number(contents.available || 0).toLocaleString('vi-VN')}</strong></span>
      </div>
      <h4 className="layout-bin-list-title">Nguyên phụ liệu theo từng tầng &amp; ô của kệ</h4>
      <div className="layout-floor-groups">{groupBinsByFloor(contents.bins).map(({ floorNo, bins }) => {
        const activeTypes = bins.reduce((sum, b) => sum + b.materials.filter((r) => r.actual > 0).length, 0);
        const totalAvail = bins.reduce((sum, b) => sum + Number(b.available || 0), 0);
        return <section key={floorNo} className="layout-floor-group">
          <header className="layout-floor-group-head">
            <span className="layout-floor-badge">Tầng {floorNo}</span>
            <span className="layout-floor-meta">
              {bins.length} ô · {activeTypes} lượt vật tư · Còn trống {totalAvail.toLocaleString('vi-VN')}
            </span>
          </header>
          <div className="layout-contents-list">{bins.map((bin) =>
            <MaterialBin
              key={bin.binId}
              bin={bin}
              expanded={Boolean(expandedBins[String(bin.binId)])}
              onToggle={() => toggleBin(bin.binId)}
            />)}</div>
        </section>;
      })}</div>
    </>}
    {contents && contents.warehouseType !== 'RAW_MATERIAL' && <>
      <div className="layout-contents-stats">
        <span>Tổng hàng thực tế trong kệ <strong>{contents.actual} chiếc</strong></span>
        <span>SKU có hàng <strong>{contents.skuCount}</strong></span>
        <span>Chờ xếp <strong>{contents.pending} chiếc</strong></span>
        <span>Còn chỗ <strong>{contents.available} chiếc</strong></span>
      </div>
      <h4 className="layout-bin-list-title">Số lượng hàng theo từng tầng &amp; ô của kệ</h4>
      <div className="layout-floor-groups">{groupBinsByFloor(contents.bins).map(({ floorNo, bins }) => {
        const floorActual = bins.reduce((sum, b) => sum + Number(b.actual || 0), 0);
        const floorPending = bins.reduce((sum, b) => sum + Number(b.pending || 0), 0);
        const floorCap = bins.reduce((sum, b) => sum + Number(b.capacity || 0), 0);
        return <section key={floorNo} className="layout-floor-group">
          <header className="layout-floor-group-head">
            <span className="layout-floor-badge">Tầng {floorNo}</span>
            <span className="layout-floor-meta">
              {bins.length} ô · Thực tế <strong>{floorActual}</strong> / {floorCap} chiếc
              {floorPending > 0 ? ` · Chờ xếp ${floorPending}` : ''}
            </span>
          </header>
          <div className="layout-contents-list">{bins.map((bin) => {
            const isExpanded = Boolean(expandedBins[String(bin.binId)]);
            return <div key={bin.binId} className={`layout-contents-bin${isExpanded ? ' is-expanded' : ''}`}>
              <button
                type="button"
                className="layout-bin-trigger"
                aria-expanded={isExpanded}
                onClick={() => toggleBin(bin.binId)}
              >
                <div className="layout-bin-heading">
                  <div className="layout-bin-title-row">
                    <span className="layout-bin-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </span>
                    <div>
                      <strong>Ô {String(bin.binNo).padStart(2, '0')}</strong>
                      <small>{bin.locationCode}</small>
                    </div>
                  </div>
                  <div className="layout-bin-total">
                    Thực tế trong ô <strong>{bin.actual} chiếc</strong>
                    <small>{bin.pending} chiếc chờ xếp · Sức chứa {bin.capacity} chiếc</small>
                  </div>
                </div>
              </button>
              {isExpanded && (
                <div className="layout-bin-details">
                  {bin.products.length ? bin.products.map((row) => <div key={row.skuId}
                    className="layout-contents-row"><span><strong>{row.productName || row.skuCode}</strong>
                      <small>{row.skuCode}{row.color ? ` · ${row.color}` : ''}{row.size ? ` · ${row.size}` : ''}</small></span>
                    <span><strong>{row.actual} chiếc thực tế</strong><small>{row.pending} chiếc chờ xếp</small></span></div>)
                    : <p className="layout-bin-empty">Chưa có hàng trong ô.</p>}
                </div>
              )}
            </div>;
          })}</div>
        </section>;
      })}</div>
    </>}
    {!!issues.length && <div className="layout-issues"><h3>Báo thiếu chờ xử lý</h3>
      {issues.map((issue) => <article key={`${issue.allocationId}:${issue.lineId}`}>
        <strong>{issue.skuCode} · {issue.locationCode}</strong>
        <span>Thiếu {issue.quantity} chiếc · {issue.reason}</span>
        <div><button type="button" disabled={busy} onClick={() => requestConfirm({
          title: 'Xác nhận trả lại yêu cầu',
          message: `Trả ${issue.quantity} chiếc ${issue.skuCode} tại ${issue.locationCode} để tiếp tục xếp hàng?`,
          label: 'Xác nhận trả lại', run: () => resolve(issue, false),
        })}>
          Trả lại để xếp tiếp</button>
          <button type="button" disabled={busy} onClick={() => requestConfirm({
            title: 'Xác nhận hàng thiếu',
            message: `Xác nhận thiếu ${issue.quantity} chiếc ${issue.skuCode} tại ${issue.locationCode}?`,
            label: 'Xác nhận thiếu', run: () => resolve(issue, true),
          })}>
            Xác nhận thiếu</button></div>
      </article>)}
    </div>}
    {!!incidents.length && <div className="layout-issues"><h3>Sự cố chờ xử lý</h3>
      {incidents.map((incident) => <article key={incident._id}>
        <strong>{incident.barcode || 'Sự cố xếp hàng'}</strong>
        <span>{incident.reason}</span><small>{incident.reportedBy}</small>
        <button type="button" disabled={busy} onClick={() => reviewIncident(incident)}>
          Ghi nhận đã xử lý</button></article>)}
    </div>}
  </div>;
}
