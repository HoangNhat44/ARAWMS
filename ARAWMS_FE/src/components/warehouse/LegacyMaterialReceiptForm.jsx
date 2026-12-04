/* UC-062 - Sửa / xác nhận một phiếu nhập theo kế hoạch đã có mà không tạo thêm phiếu kho thứ hai. */
import { useEffect, useState } from 'react';
import { Eye, Printer, X } from 'lucide-react';
import { materialInboundService as api } from '../../services/materialInboundService';
import { materialUnitLabel } from '../../utils/materialUnits';

// Lấy id dạng chuỗi từ object hoặc giá trị
const valueId = (value) => String(value?._id || value || '');
const inputStyle = { width: '100%', padding: 9, border: '1px solid #ded0bf', borderRadius: 8 };
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 };
const editable = ['DRAFT', 'WAITING_QC', 'READY_TO_CONFIRM'];
// Đổi giá trị ngày thành chuỗi YYYY-MM-DD cho ô nhập ngày
const dateValue = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';

/** Form phiếu nhập theo kế hoạch: sửa dòng hàng, cuộn/lô, lưu, xác nhận nhập kho và in tem. */
export default function LegacyMaterialReceiptForm({ id, options, onClose, onChanged }) {
  const [receipt, setReceipt] = useState(null);
  const [plan, setPlan] = useState(null);
  const [savedSupplier, setSavedSupplier] = useState(null);
  const [labels, setLabels] = useState([]);
  const [detailBarcode, setDetailBarcode] = useState('');
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api.legacyReceipt(id).then(({ data }) => {
      if (!active) return;
      setReceipt(data.receipt); setPlan(data.plan); setSavedSupplier(data.supplier);
      if (data.receipt.status === 'COMPLETED') api.labels(id).then((result) => {
        if (active) setLabels(result.data.labels || []);
      }).catch((failure) => { if (active) setError(failure.message); });
      setForm({ supplierDeliveryCode: data.receipt.supplierDeliveryCode || '',
        handoverName: data.receipt.handoverName || '', receivedAt: dateValue(data.receipt.receivedAt),
        receivingLocationId: valueId(data.receipt.receivingLocationId), receiptNote: data.receipt.receiptNote || '',
        receiptLines: data.receipt.receiptLines || [] });
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [id]);
  const canEdit = receipt && editable.includes(receipt.status) && Boolean(plan);
  // Cập nhật form và đánh dấu đã có thay đổi chưa lưu
  const update = (patch) => { setForm((current) => ({ ...current, ...patch })); setDirty(true); };
  // Cập nhật một dòng nguyên phụ liệu
  const updateLine = (index, patch) => update({ receiptLines: form.receiptLines.map((line, row) =>
    row === index ? { ...line, ...patch } : line) });
  // Cập nhật một cuộn vải / lô phụ liệu trong dòng
  const updateObject = (lineIndex, kind, objectIndex, patch) => {
    const line = form.receiptLines[lineIndex];
    updateLine(lineIndex, { [kind]: line[kind].map((item, index) =>
      index === objectIndex ? { ...item, ...patch } : item) });
  };
  // Thêm một cuộn vải (hoặc lô phụ liệu) mới vào dòng
  const addObject = (lineIndex, fabric) => {
    const line = form.receiptLines[lineIndex];
    const amount = Number(line.acceptedQty) || 0;
    const key = crypto.randomUUID();
    if (fabric) updateLine(lineIndex, { rolls: [...(line.rolls || []), {
      clientLineId: key, widthCm: '', lengthMeters: amount, quality: 'ACCEPTED', locationId: '',
    }] });
    else updateLine(lineIndex, { lots: [...(line.lots || []), {
      clientLineId: key, packageCount: 1, unitsPerPackage: amount, countedQty: amount,
      quality: 'ACCEPTED', allocations: [{ locationId: '', quantity: amount }],
    }] });
  };
  // Chạy một tác vụ bất đồng bộ, hiển thị trạng thái bận và lỗi
  const run = async (task) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); onChanged(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  // Lưu phiếu nhập nháp
  const save = () => run(async () => {
    const updated = (await api.updateLegacyReceipt(id, { ...form,
      expectedVersion: receipt.receiptVersion })).data.receipt;
    setReceipt(updated); setDirty(false); setNotice('Đã lưu phiếu nhập.');
  });
  // UC-062 - Xác nhận phiếu nhập kho
  const confirm = () => run(async () => {
    const updated = (await api.confirmLegacyReceipt(id, { expectedVersion: receipt.receiptVersion,
      idempotencyKey: crypto.randomUUID() })).data.receipt;
    setLabels((await api.labels(id)).data.labels || []);
    setReceipt(updated); setNotice('Đã xác nhận nhập kho trên phiếu này.');
  });
  // UC-057 - In tem barcode cho các cuộn / lô
  const printLabels = async (items) => {
    const tab = window.open('', '_blank');
    try { const { printMaterialLabels } = await import('../../utils/materialLabelPrint'); printMaterialLabels(items, tab); }
    catch (failure) { tab?.close(); setError(failure.message); }
  };
  const materials = new Map((plan?.lines || []).map((line) => [valueId(line.rawMaterialId), line.material]));
  const locations = options.locations.filter((item) => item.warehouseType === 'RAW_MATERIAL' && item.layoutBin);
  const supplier = savedSupplier || options.suppliers.find((item) => valueId(item) === valueId(receipt?.supplierId || plan?.supplierId));
  const planAlreadyFull = canEdit && form?.receiptLines.some((line) =>
    Number(line.acceptedQty || 0) > Number(plan.lines.find((item) =>
      valueId(item.rawMaterialId) === valueId(line.rawMaterialId))?.remainingQty || 0) + 0.0001);
  return <div className="material-reference-overlay material-direct-overlay" role="dialog" aria-modal="true" aria-label="Form nhập kho nguyên liệu">
    <div className="material-reference-sheet"><div className="material-reference-sheet-head">
      <div><h2>Nhập kho nguyên liệu · {receipt?.ticketCode || ''}</h2>
        <p>{receipt?.status === 'COMPLETED' ? 'Phiếu đã hoàn thiện.' : 'Bổ sung thông tin và cây/lô vật tư, lưu rồi xác nhận nhập kho.'}</p></div>
      <button type="button" className="material-reference-close" aria-label="Đóng" onClick={onClose}>×</button>
    </div><div className="material-reference-sheet-content material-editor">
      {error && <p className="material-message error" role="alert">{error}</p>}
      {notice && <p className="material-message success" role="status">{notice}</p>}
      {planAlreadyFull && <p className="material-message error" role="alert">
        Kế hoạch đã ghi nhận đủ số lượng này. Cần đối chiếu kế hoạch và tồn kho trước khi xác nhận phiếu để tránh nhập trùng.
      </p>}
      {!form && !error && <p>Đang tải phiếu nhập…</p>}
      {form && <><section className="material-card"><h3>Thông tin yêu cầu nhập kho</h3><div style={gridStyle}>
        <div><small>Mã nhập kho</small><strong style={{ display: 'block' }}>{receipt.ticketCode}</strong></div>
        <div><small>Mã kế hoạch</small><strong style={{ display: 'block' }}>{plan?.planCode || '—'}</strong></div>
        <div><small>Nhà cung cấp</small><strong style={{ display: 'block' }}>{supplier?.supplierName || '—'}</strong></div>
        <div><small>Trạng thái</small><strong style={{ display: 'block' }}>{receipt.status}</strong></div>
      </div></section><section className="material-card"><h3>Thông tin nhận hàng</h3><div style={gridStyle}>
        <label>Mã giao hàng<input style={inputStyle} value={form.supplierDeliveryCode} disabled={!canEdit}
          onChange={(event) => update({ supplierDeliveryCode: event.target.value })} /></label>
        <label>Người giao<input style={inputStyle} value={form.handoverName} disabled={!canEdit}
          onChange={(event) => update({ handoverName: event.target.value })} /></label>
        <label>Ngày nhận<input style={inputStyle} type="date" value={form.receivedAt} disabled={!canEdit}
          onChange={(event) => update({ receivedAt: event.target.value })} /></label>
        <label>Vị trí nhận<select style={inputStyle} value={form.receivingLocationId} disabled={!canEdit}
          onChange={(event) => update({ receivingLocationId: event.target.value })}>
          <option value="">Chọn vị trí</option>{locations.map((item) => <option key={valueId(item)} value={valueId(item)}>{item.locationCode}</option>)}
        </select></label>
        <label>Ghi chú<input style={inputStyle} value={form.receiptNote} disabled={!canEdit}
          onChange={(event) => update({ receiptNote: event.target.value })} /></label>
      </div></section>
      {form.receiptLines.map((line, lineIndex) => {
        const material = materials.get(valueId(line.rawMaterialId)) || options.materials.find((item) => valueId(item) === valueId(line.rawMaterialId));
        const fabric = material?.materialType === 'FABRIC';
        const kind = fabric ? 'rolls' : 'lots';
        return <section className="material-card" key={`${valueId(line.rawMaterialId)}-${lineIndex}`}>
          <h3>{material?.materialName || 'Nguyên phụ liệu'} · {material?.materialCode || ''}</h3>
          <p>Số lượng yêu cầu: {plan?.lines?.find((item) => valueId(item.rawMaterialId) === valueId(line.rawMaterialId))?.plannedQty ?? line.actualQty ?? 0} {materialUnitLabel(material?.unit)}
            {plan && <> · Còn được nhận theo kế hoạch: {plan.lines.find((item) => valueId(item.rawMaterialId) === valueId(line.rawMaterialId))?.remainingQty ?? 0} {materialUnitLabel(material?.unit)}</>}
          </p>
          <div style={gridStyle}>{[['supplierDeclaredQty', 'NCC báo giao'], ['actualQty', 'Thực nhận'],
            ['acceptedQty', 'Đạt'], ['rejectedQty', 'Không đạt'], ['pendingQty', 'Chờ kiểm tra']]
            .map(([key, label]) => <label key={key}>{label} ({materialUnitLabel(material?.unit)})
              <input style={inputStyle} type="number" min="0" step="any" value={line[key] ?? 0} disabled={!canEdit}
                onChange={(event) => updateLine(lineIndex, { [key]: event.target.value })} /></label>)}</div>
          {Number(line.rejectedQty || 0) > 0 && <label>Lý do không đạt<input style={inputStyle} value={line.defectReason || ''}
            disabled={!canEdit} onChange={(event) => updateLine(lineIndex, { defectReason: event.target.value })} /></label>}
          {(line[kind] || []).map((object, objectIndex) => <div key={object.clientLineId || objectIndex}
            style={{ ...gridStyle, borderTop: '1px solid #e8dccd', paddingTop: 12, marginTop: 12 }}>
            {fabric ? <><label>Chiều dài cây (mét)<input style={inputStyle} type="number" min="0" step=".001"
              value={object.lengthMeters ?? ''} disabled={!canEdit}
              onChange={(event) => updateObject(lineIndex, kind, objectIndex, { lengthMeters: event.target.value })} /></label>
              <label>Khổ vải (cm)<input style={inputStyle} type="number" min="0" value={object.widthCm ?? ''} disabled={!canEdit}
                onChange={(event) => updateObject(lineIndex, kind, objectIndex, { widthCm: event.target.value })} /></label>
              {material?.requiresWeightKg && <label>Cân nặng (kg)<input style={inputStyle} type="number" min="0" step=".001"
                value={object.weightKg ?? ''} disabled={!canEdit}
                onChange={(event) => updateObject(lineIndex, kind, objectIndex, { weightKg: event.target.value })} /></label>}</> :
              <><label>Số bao gói<input style={inputStyle} type="number" min="1" value={object.packageCount ?? 1} disabled={!canEdit}
                onChange={(event) => updateObject(lineIndex, kind, objectIndex, { packageCount: event.target.value })} /></label>
                <label>Số lượng mỗi bao<input style={inputStyle} type="number" min="0" value={object.unitsPerPackage ?? ''} disabled={!canEdit}
                  onChange={(event) => updateObject(lineIndex, kind, objectIndex, { unitsPerPackage: event.target.value })} /></label>
                <label>Tổng số lượng lô<input style={inputStyle} type="number" min="0" value={object.countedQty ?? ''} disabled={!canEdit}
                  onChange={(event) => updateObject(lineIndex, kind, objectIndex, { countedQty: event.target.value,
                    allocations: [{ locationId: object.allocations?.[0]?.locationId || '', quantity: event.target.value }] })} /></label></>}
            <label>Kết quả<select style={inputStyle} value={object.quality || ''} disabled={!canEdit}
              onChange={(event) => updateObject(lineIndex, kind, objectIndex, { quality: event.target.value })}>
              <option value="">Chọn kết quả</option><option value="ACCEPTED">Đạt</option><option value="REJECTED">Không đạt</option>
            </select></label>
            <label>Vị trí<select style={inputStyle} value={valueId(fabric ? object.locationId : object.allocations?.[0]?.locationId)} disabled={!canEdit}
              onChange={(event) => updateObject(lineIndex, kind, objectIndex, fabric
                ? { locationId: event.target.value } : { allocations: [{ locationId: event.target.value, quantity: object.countedQty }] })}>
              <option value="">Chọn vị trí</option>{options.locations.filter((item) =>
                item.warehouseType === (object.quality === 'REJECTED' ? 'DEFECT_QUARANTINE' : 'RAW_MATERIAL') &&
                (object.quality === 'REJECTED' || item.layoutBin)).map((item) =>
                <option key={valueId(item)} value={valueId(item)}>{item.locationCode}</option>)}</select></label>
            {object.quality === 'REJECTED' && <label>Lý do không đạt<input style={inputStyle} value={object.defectReason || ''}
              disabled={!canEdit} onChange={(event) => updateObject(lineIndex, kind, objectIndex, { defectReason: event.target.value })} /></label>}
            {canEdit && <button type="button" onClick={() => updateLine(lineIndex, { [kind]: line[kind].filter((_, index) => index !== objectIndex) })}>
              Xóa {fabric ? 'cây' : 'lô'}
            </button>}
          </div>)}
          {canEdit && <button type="button" onClick={() => addObject(lineIndex, fabric)}>+ Thêm {fabric ? 'cây vải' : 'lô vật tư'}</button>}
        </section>;
      })}
      {!form.receiptLines.length && (receipt.items || []).map((item, index) =>
        <section className="material-card" key={index}><h3>{options.materials.find((material) => valueId(material) === valueId(item.rawMaterialId))?.materialName || 'Nguyên phụ liệu'}</h3>
          <p>Số lượng yêu cầu: {item.expectedQty || 0} · Đã quét: {item.scannedQty || 0}</p></section>)}</>}
      {/* UC-057 - Barcode nguồn nhập của phiếu đã hoàn tất: xem chi tiết từng cây/lô và in lại tem đúng barcode đã cấp */}
      {receipt?.status === 'COMPLETED' && <section className="material-card rcpt-barcodes">
        <div className="rcpt-barcodes-head">
          <div>
            <h3>Barcode nguồn nhập</h3>
            <p>{labels.length} lô phụ liệu / cây vải · In lại dùng đúng barcode đã cấp.</p>
          </div>
          <button type="button" className="rcpt-btn rcpt-btn-primary" disabled={!labels.length} onClick={() => printLabels(labels)}>
            <Printer size={15} /> In tem hàng loạt
          </button>
        </div>
        <div className="rcpt-table-wrap"><table className="rcpt-table"><thead><tr>
          <th>Nguyên phụ liệu</th><th>Nhà cung cấp</th><th>Lô / cây vải</th><th>Barcode</th>
          <th className="num">Nhập</th><th className="num">Còn lại</th><th>Trạng thái</th><th className="act">Thao tác</th>
        </tr></thead><tbody>{labels.map((label) => {
          const status = label.quality === 'REJECTED' ? ['rejected', 'Cách ly']
            : label.putawayComplete ? ['stored', 'Đã xếp kho'] : ['pending', 'Chờ xếp kho'];
          const open = detailBarcode === label.barcode;
          return <tr key={label.barcode} className={open ? 'is-open' : ''}>
            <td><strong>{label.materialName}{label.color ? ` · ${label.color}` : ''}</strong>
              <small>{label.materialCode}{label.widthCm ? ` · ${label.widthCm} cm` : ''}</small></td>
            <td>{label.supplierName || supplier?.supplierName || 'Chưa xác định'}</td>
            <td>{label.lotOrRollCode || '—'}</td>
            <td><code className="rcpt-code">{label.barcode}</code><small>Phiếu {label.receiptCode}</small></td>
            <td className="num">{label.quantity} {materialUnitLabel(label.unit)}</td>
            <td className="num">{label.remainingQuantity} {materialUnitLabel(label.unit)}</td>
            <td><span className={`rcpt-status ${status[0]}`}>{status[1]}</span></td>
            <td className="act"><div className="rcpt-actions">
              <button type="button" className={`rcpt-btn rcpt-btn-ghost${open ? ' active' : ''}`}
                onClick={() => setDetailBarcode(open ? '' : label.barcode)}>
                <Eye size={14} /> {open ? 'Ẩn' : 'Chi tiết'}
              </button>
              <button type="button" className="rcpt-btn rcpt-btn-outline" onClick={() => printLabels([label])}>
                <Printer size={14} /> In tem
              </button>
            </div></td>
          </tr>;
        })}</tbody></table></div>
        {detailBarcode && (() => { const label = labels.find((item) => item.barcode === detailBarcode); if (!label) return null;
          const fields = [
            ['Nguyên phụ liệu', `${label.materialCode} · ${label.materialName}`],
            ['Nhà cung cấp', label.supplierName || supplier?.supplierName || 'Chưa xác định'],
            ['Phiếu nhập', label.receiptCode],
            ['Lô / cây', label.lotOrRollCode || '—'],
            ['Ngày nhận', label.receivedAt?.slice(0, 10) || '—'],
            ['Đơn giá', `${Number(label.unitCost || 0).toLocaleString('vi-VN')} / ${materialUnitLabel(label.unit)}`],
            ['Nhập / Còn', `${label.quantity} / ${label.remainingQuantity} ${materialUnitLabel(label.unit)}`],
            ['Vị trí dự kiến', label.plannedLocationCodes?.join(', ') || '—'],
            ['Vị trí thực tế', label.actualLocationCodes?.join(', ') || 'Chưa xếp kho'],
          ];
          return <div className="rcpt-detail">
            <div className="rcpt-detail-head">
              <h4>Chi tiết nguồn nhập · <code className="rcpt-code">{label.barcode}</code></h4>
              <button type="button" className="rcpt-btn rcpt-btn-ghost" onClick={() => setDetailBarcode('')}><X size={14} /> Đóng</button>
            </div>
            <dl>{fields.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </div>;
        })()}
      </section>}
    </div>
    {/* UC-062 - Thanh thao tác chỉ hiện khi phiếu còn sửa được; đóng phiếu bằng nút × ở đầu hộp thoại */}
    {canEdit && <div className="material-reference-actions">
      <button type="button" disabled={busy || !dirty} onClick={save}>Lưu phiếu nhập</button>
      {receipt.status === 'READY_TO_CONFIRM' && <button type="button" className="primary"
        disabled={busy || dirty} onClick={confirm}>Xác nhận nhập kho</button>}
    </div>}</div>
  </div>;
}
