/*
 * File: MaterialReceiptList.jsx
 * Mô tả: UC-063 - Hiển thị danh sách phiếu nhập nguyên phụ liệu đã lưu theo bố cục tham chiếu của màn hình nhập kho.
 */
import { Link } from 'react-router-dom';
import { CirclePlus, RefreshCw } from 'lucide-react';
import { extractInboundLineRolls } from '../../utils/fabricRollDisplay';
import { materialUnitLabel } from '../../utils/materialUnits';
import MaterialImageThumb from '../common/MaterialImageThumb';

// Hiển thị ngày theo lịch của người xem; phiếu được lưu lúc nửa đêm giờ Việt Nam, tức là ngày hôm trước theo UTC.
const dateLabel = (value) => value && !Number.isNaN(new Date(value).getTime())
  ? new Date(value).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
// Định dạng số tiền theo VNĐ
const priceLabel = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' ₫';
const statuses = { DRAFT: 'Nháp', WAITING_QC: 'Chờ kiểm tra', READY_TO_CONFIRM: 'Sẵn sàng xác nhận',
  COMPLETED: 'Đã xác nhận', CANCELLED: 'Đã hủy' };

/** Giá trị lấy từ đơn giá đã lưu trên dòng phiếu; phiếu cũ không có ảnh chụp giá thì không tự bịa ra tổng tiền. */
const receiptValue = (item) => {
  const lines = item.receiptLines || [];
  if (!lines.length || lines.some((line) => line.unitCost == null)) return '—';
  return priceLabel(lines.reduce((sum, line) => sum + Number(line.acceptedQty || 0) * Number(line.unitCost), 0));
};

/** UC-063 - Bảng danh sách phiếu nhập kèm bộ lọc, phân trang và các nút thao tác. */
export default function MaterialReceiptList({ receipts, options, filters, onFilter, onReset, onRefresh,
  onCreate, onOpen, page, onPage, busy, error, notice }) {
  const pageCount = Math.max(1, Math.ceil(receipts.length / 10));
  const visiblePage = Math.min(page, pageCount);
  const visible = receipts.slice((visiblePage - 1) * 10, visiblePage * 10);
  return <div className="material-reference-list">
    <header className="material-reference-heading">
      <div><nav aria-label="Đường dẫn"><Link to="/">Trang chủ</Link> / Nguyên phụ liệu / Nhập kho</nav>
        <h1>Nhập nguyên phụ liệu</h1>
        <p>Theo dõi số lượng, đơn giá và giá trị theo từng lần nhận hàng.</p></div>
      <div className="material-reference-actions">
        <button type="button" className="material-ref-button" disabled={busy} onClick={onRefresh}>
          <RefreshCw size={16} /> Làm mới</button>
        <button type="button" className="material-ref-button primary" disabled={busy} onClick={onCreate}>
          <CirclePlus size={17} /> Tạo phiếu nhập</button>
      </div>
    </header>
    {error && <p className="material-message error" role="alert">{error}</p>}
    {notice && <p className="material-message success" role="status">{notice}</p>}
    <section className="material-reference-card" aria-label="Danh sách phiếu nhập">
      <div className="material-reference-filters">
        <input aria-label="Tìm phiếu hoặc nguyên phụ liệu" value={filters.code}
          onChange={(event) => onFilter({ code: event.target.value })}
          placeholder="Tìm mã phiếu, mã hoặc tên nguyên phụ liệu…" />
        <select aria-label="Nhà cung cấp" value={filters.supplierId} onChange={(event) => onFilter({ supplierId: event.target.value })}>
          <option value="">Tất cả nhà cung cấp</option>
          {options.suppliers.map((item) => <option key={item._id} value={item._id}>{item.supplierName}</option>)}
        </select>
        <label>Từ ngày<input type="date" value={filters.from} max={filters.to || undefined}
          onChange={(event) => onFilter({ from: event.target.value })} /></label>
        <label>Đến ngày<input type="date" value={filters.to} min={filters.from || undefined}
          onChange={(event) => onFilter({ to: event.target.value })} /></label>
        <select aria-label="Trạng thái" value={filters.status} onChange={(event) => onFilter({ status: event.target.value })}>
          <option value="">Tất cả trạng thái</option>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" className="material-ref-button" onClick={onReset}>Xóa bộ lọc</button>
      </div>
      <div className="material-table-wrap"><table className="material-reference-table">
        <thead><tr><th>Mã phiếu</th><th>Ngày nhận</th><th>Nhà cung cấp</th>
          <th>Nguyên phụ liệu</th><th className="right">Giá trị nhập kho</th><th>Trạng thái</th>
          <th>Người tạo</th><th>Thao tác</th></tr></thead>
        <tbody>{visible.map((item) => {
          const names = (item.receiptLines || []).map((line) => line.rawMaterialId?.materialName ||
            options.materials.find((material) => String(material._id) === String(line.rawMaterialId))?.materialName).filter(Boolean);
          return <tr key={item._id}>
            <td><strong>{item.ticketCode}</strong></td>
            <td>{dateLabel(item.receivedAt)}</td>
            <td>{item.supplierId?.supplierName || '—'}<small>{item.supplierId?.supplierCode}</small></td>
            <td>
              {(item.receiptLines || []).length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {(item.receiptLines || []).map((line, lIdx) => {
                    const matObj = (line.rawMaterialId && typeof line.rawMaterialId === 'object')
                      ? line.rawMaterialId
                      : options.materials.find((material) => String(material._id) === String(line.rawMaterialId));
                    const matName = matObj?.materialName || 'Nguyên phụ liệu';
                    const unitLbl = materialUnitLabel(matObj?.unit);
                    const rolls = extractInboundLineRolls(line);
                    return (
                      <div key={line.clientLineId || lIdx} style={{ fontSize: '0.84rem', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <MaterialImageThumb material={matObj} size={30} />
                        <div>
                          <strong>{matName}</strong>
                          {rolls.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                              {rolls.map((r, rIdx) => (
                                <span key={`${r.code}-${rIdx}`} style={{ fontSize: 11.5, padding: '1px 6px', borderRadius: 4, background: '#f5efe6', border: '1px solid #e2d5c3', fontFamily: 'ui-monospace, Consolas, monospace' }}>
                                  {r.code}: <strong>{Number(r.qty || 0).toLocaleString('vi-VN')} {unitLbl}</strong>{r.locationCode ? ` · ${r.locationCode}` : ''}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ marginLeft: 4 }}>({Number(line.acceptedQty || 0).toLocaleString('vi-VN')} {unitLbl})</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (names[0] || 'Chưa thêm nguyên phụ liệu')}
            </td>
            <td className="right"><strong>{receiptValue(item)}</strong>{item.status !== 'COMPLETED' && <small>Tạm tính</small>}</td>
            <td><span className={'material-ref-status status-' + item.status?.toLowerCase()}>{statuses[item.status] || item.status}</span></td>
            <td>{item.createdByManagerId?.fullName || '—'}</td>
            <td><button type="button" className="material-ref-button small" disabled={busy} onClick={() => onOpen(item._id)}>
              {['DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'].includes(item.status) ? 'Tiếp tục lập' : 'Xem phiếu'}</button></td>
          </tr>;
        })}</tbody>
      </table></div>
      {!receipts.length && <p className="material-reference-empty">Không có phiếu phù hợp.</p>}
      <div className="material-reference-pagination"><span>Hiển thị {visible.length}/{receipts.length} phiếu</span>
        {pageCount > 1 && <div>{Array.from({ length: pageCount }, (_, index) => index + 1).map((number) =>
          <button type="button" key={number} className={number === visiblePage ? 'active' : ''}
            onClick={() => onPage(number)} aria-label={'Trang ' + number}>{number}</button>)}</div>}
      </div>
    </section>
  </div>;
}
