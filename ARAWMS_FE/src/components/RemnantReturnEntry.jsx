import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Printer } from 'lucide-react';
import { garmentTechnicalService } from '../services/garmentTechnicalService';
import { translateColorVi } from '../utils/garmentDisplayVi';
import { code128Svg } from '../utils/barcodePrint';
import { printMaterialLabels } from '../utils/materialLabelPrint';

const amount = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const inputStyle = { width: '100%', padding: '.65rem', border: '1px solid var(--ara-border)', borderRadius: 8 };
const round = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const barcodeImgSrc = (value) => {
  try { return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code128Svg(value))}`; }
  catch { return ''; }
};

/** Resolves a physical roll to an exact confirmed issue before accepting a return. */
export default function RemnantReturnEntry({ prefill, onChanged }) {
  const [barcode, setBarcode] = useState('');
  const [source, setSource] = useState(null);
  const [selectedKey, setSelectedKey] = useState('');
  const [returnKind, setReturnKind] = useState('ORIGINAL_ROLL');
  const [fullyConsumed, setFullyConsumed] = useState(false);
  const [doNotReturnToWarehouse, setDoNotReturnToWarehouse] = useState(false);
  const [length, setLength] = useState('');
  const [pieces, setPieces] = useState(['']);
  const [conditionNote, setConditionNote] = useState('');
  const [threshold, setThreshold] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [camera, setCamera] = useState(false);
  const [issueOptions, setIssueOptions] = useState([]);
  const [issuedRolls, setIssuedRolls] = useState([]);
  const [selectedTicketId, setSelectedTicketId] = useState('');
  const videoRef = useRef(null);
  const cameraRef = useRef(null);
  const operationKey = useRef(crypto.randomUUID());
  useEffect(() => {
    garmentTechnicalService.remnant.getThreshold().then((result) =>
      setThreshold(Number(result.data.data?.thresholdMeters ?? result.data.thresholdMeters ?? 2))).catch(() => { });
    garmentTechnicalService.remnant.getOutboundRequests().then((result) =>
      // UC-050 - Phiếu xuất đã bàn giao: đang chờ chốt vải thừa hoặc đã hoàn tất
      setIssueOptions((result.data || []).filter((item) => ['WAITING_REMNANT_RETURN', 'COMPLETED'].includes(item.status)))).catch(() => { });
    garmentTechnicalService.remnant.getIssuedRolls().then((result) =>
      setIssuedRolls(result.data || [])).catch(() => { });
  }, []);
  useEffect(() => {
    if (!prefill?.barcode) return;
    setBarcode(prefill.barcode);
    find(prefill.barcode, prefill.outboundTicketId);
  }, [prefill]);
  useEffect(() => {
    if (!camera || !videoRef.current) return undefined;
    let active = true;
    const videoEl = videoRef.current;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.setAttribute('webkit-playsinline', 'true');
    videoEl.setAttribute('autoplay', 'true');
    videoEl.muted = true;
    (async () => {
      if (!active) return;
      const reader = new BrowserMultiFormatReader();
      const onDecode = (result) => {
        if (result && active) {
          const scanned = result.getText().toUpperCase();
          setBarcode(scanned); setCamera(false); find(scanned);
        }
      };
      const attempts = [
        { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false },
      ];
      let controls;
      let lastError;
      for (const constraints of attempts) {
        if (!active) return;
        try {
          controls = await reader.decodeFromConstraints(constraints, videoEl, onDecode);
          break;
        } catch (err) {
          lastError = err;
          if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') throw err;
        }
      }
      if (!controls) throw lastError || new Error('Không thể khởi tạo camera.');
      cameraRef.current = controls;
      if (!active) { cameraRef.current?.stop(); cameraRef.current = null; }
    })().catch((failure) => setError(failure.message));
    return () => { active = false; cameraRef.current?.stop(); cameraRef.current = null; };
  }, [camera]);
  const find = async (value = barcode, outboundTicketId) => {
    setBusy(true); setError(''); setSource(null); setSelectedKey(''); setNotice('');
    try {
      const response = await garmentTechnicalService.remnant.lookupReturnSources({
        barcode: value.trim().toUpperCase(), ...(outboundTicketId ? { outboundTicketId } : {}),
      });
      setSource(response.data);
    } catch (failure) { setError(failure.response?.data?.message || failure.message); }
    finally { setBusy(false); }
  };
  const choose = (issue) => {
    setSelectedKey(`${issue.outboundTicketId}:${issue.outboundLineIndex}:${issue.outboundSourceIndex}`);
    setLength(''); setPieces(['']); setConditionNote(''); setFullyConsumed(false); setDoNotReturnToWarehouse(false); setError(''); setNotice('');
    operationKey.current = crypto.randomUUID();
  };
  const selected = source?.issues.find((issue) =>
    `${issue.outboundTicketId}:${issue.outboundLineIndex}:${issue.outboundSourceIndex}` === selectedKey);
  const measured = fullyConsumed ? 0 : Number(length);
  const qualifies = !fullyConsumed && length !== '' && Number.isFinite(measured) && measured >= threshold;
  const willSkipReturn = qualifies && doNotReturnToWarehouse;
  const submit = async (event) => {
    event.preventDefault();
    if (!selected) { setError('Chọn đúng lần xuất của cây vải.'); return; }
    if (!fullyConsumed) {
      if (length === '' || !Number.isFinite(measured) || measured < 0 || round(measured) !== measured) {
        setError('Nhập số mét hợp lệ, tối đa ba chữ số thập phân.'); return;
      }
      if (measured > selected.availableLengthMeters) {
        setError(`Chỉ còn ${amount(selected.availableLengthMeters)} mét có thể trả.`); return;
      }
      if (willSkipReturn && conditionNote.trim().length < 5) {
        setError('Vui lòng nhập lý do không nhập lại vải thừa (tối thiểu 5 ký tự) để Quản lý kho xem.');
        return;
      }
    }
    setBusy(true); setError('');
    try {
      const response = await garmentTechnicalService.remnant.recordCutting({
        operationKey: operationKey.current, barcode: source.roll.barcode,
        outboundTicketId: selected.outboundTicketId,
        outboundLineIndex: selected.outboundLineIndex, outboundSourceIndex: selected.outboundSourceIndex,
        fullyConsumed,
        measuredRemnantLengthMeters: fullyConsumed ? 0 : measured,
        doNotReturnToWarehouse: willSkipReturn,
        returnKind: qualifies && !willSkipReturn ? returnKind : 'ORIGINAL_ROLL',
        pieces: qualifies && !willSkipReturn && returnKind === 'SEPARATE_PIECES'
          ? pieces.map((value) => ({ lengthMeters: Number(value) })) : [],
        conditionNote: conditionNote.trim(),
      });
      const data = response.data;
      setNotice(`${data.recovery?.requestCode || ''}: ${data.message ||
        (fullyConsumed ? 'Đã xác nhận đã sản xuất hết.' : willSkipReturn ? 'Đã ghi nhận không nhập lại kho kèm lý do.' : qualifies ? 'Chờ kho xác nhận.' : 'Đã ghi nhận phế liệu.')}`);
      operationKey.current = crypto.randomUUID();
      setSource(null); setSelectedKey(''); setLength(''); setConditionNote(''); setFullyConsumed(false); setDoNotReturnToWarehouse(false);
      onChanged?.();
    } catch (failure) { setError(failure.response?.data?.message || failure.message); }
    finally { setBusy(false); }
  };
  const ticketRolls = selectedTicketId
    ? issuedRolls.filter((r) => String(r.outboundTicketId) === String(selectedTicketId))
    : [];
  const buildRollLabel = (roll) => ({
    barcode: roll.rollBarcode,
    materialCode: roll.materialCode || '',
    materialName: roll.materialName || '',
    supplierName: roll.outboundTicketCode ? `Phiếu xuất ${roll.outboundTicketCode}` : '—',
    color: translateColorVi(roll.color) || roll.color || '—',
    widthCm: roll.widthCm || '',
    lotOrRollCode: `${amount(roll.issuedLengthMeters)} mét`,
    receivedAt: roll.issueDate,
    locationCodes: [],
    quality: 'ACCEPTED',
  });
  const printRolls = (rollsToPrint) => {
    if (!rollsToPrint.length) return;
    try {
      setError('');
      printMaterialLabels(rollsToPrint.map(buildRollLabel));
    } catch (failure) {
      setError(failure.message || 'Không mở được cửa sổ in tem.');
    }
  };
  return <section className="remnant-return-entry" style={{
    padding: '1.2rem', marginBottom: '1.25rem', borderRadius: 12,
    border: '1px solid var(--ara-border)', background: '#fff'
  }} aria-label="Tạo yêu cầu nhập lại vải thừa">
    <style>{`
      @media (max-width: 768px) {
        .remnant-return-entry input, .remnant-return-entry select, .remnant-return-entry textarea { font-size: 16px !important; }
        .remnant-return-entry button { min-height: 44px; }
      }
      @media (max-width: 600px) {
        .remnant-return-entry { padding: 0.9rem !important; }
        .remnant-scan-row { flex-direction: column; }
        .remnant-scan-row > button { width: 100%; }
        .remnant-return-video { width: 100% !important; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 10px; background: #141210; }
      }
    `}</style>
    <h2 style={{ marginTop: 0 }}>Tạo yêu cầu nhập lại vải thừa</h2>

    <div className="remnant-scan-row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <input aria-label="Mã vạch cây vải gốc" style={{ ...inputStyle, flex: '1 1 260px' }} value={barcode}
        onChange={(event) => { setBarcode(event.target.value.toUpperCase()); setSource(null); setSelectedKey(''); }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); find(); } }}
        placeholder="Quét hoặc nhập mã vạch cây vải" />
      <button type="button" className="btn-ara-secondary" disabled={busy || !barcode.trim()} onClick={() => find()}>Tra nguồn</button>
      <button type="button" className="btn-ara-secondary" onClick={() => setCamera((value) => !value)}>
        {camera ? 'Tắt camera' : 'Quét bằng camera'}</button>
    </div>
    {camera && <video ref={videoRef} className="remnant-return-video" autoPlay muted playsInline style={{ width: 'min(100%, 400px)', marginTop: 12 }} />}
    {error && <p role="alert" style={{ color: '#a62626' }}>{error}</p>}
    {notice && <p role="status" style={{ color: '#006c4a' }}>{notice}</p>}
    {!source && <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <label style={{ flex: '1 1 320px', maxWidth: 520 }}>
          <strong>Xem &amp; in barcode các cây vải theo phiếu xuất</strong>
          <select style={{ ...inputStyle, marginTop: 6 }} value={selectedTicketId}
            onChange={(event) => setSelectedTicketId(event.target.value)}>
            <option value="">Chọn phiếu xuất đã xác nhận</option>
            {issueOptions.map((item) => <option key={item._id} value={item._id}>
              {item.ticketCode} · {item.purpose || 'Sản xuất'}</option>)}
          </select>
        </label>
        {ticketRolls.length > 0 && (
          <button
            type="button"
            className="btn-ara-secondary"
            onClick={() => printRolls(ticketRolls)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 42 }}
          >
            <Printer size={15} /> In tất cả tem ({ticketRolls.length})
          </button>
        )}
      </div>

      {selectedTicketId && (
        ticketRolls.length > 0 ? (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: 10,
            marginTop: 4,
          }}>
            {ticketRolls.map((roll, idx) => {
              const svgSrc = barcodeImgSrc(roll.rollBarcode);
              return (
                <div
                  key={`${roll.rollId}-${idx}`}
                  style={{
                    border: '1px solid var(--ara-border)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    background: '#FCF9F6',
                    display: 'grid',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontFamily: 'monospace', fontSize: '0.9rem' }}>
                      {roll.rollBarcode}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)' }}>
                      {roll.materialCode} · {roll.materialName}
                      {roll.color ? ` (${translateColorVi(roll.color)})` : ''}
                      {' · '}<strong>{amount(roll.issuedLengthMeters)} mét</strong>
                    </div>
                  </div>
                  {svgSrc && (
                    <div style={{
                      background: '#FFFFFF',
                      border: '1px solid #E5DDD2',
                      borderRadius: 6,
                      padding: '6px 8px',
                      textAlign: 'center',
                    }}>
                      <img src={svgSrc} alt={roll.rollBarcode} style={{ width: '100%', maxHeight: 54, objectFit: 'contain', display: 'block', margin: '0 auto' }} />
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn-ara-primary"
                      style={{ flex: 1, padding: '6px 10px', fontSize: '0.82rem' }}
                      disabled={busy || roll.isRecovered}
                      onClick={() => {
                        setBarcode(roll.rollBarcode);
                        find(roll.rollBarcode, roll.outboundTicketId);
                      }}
                    >
                      {roll.isRecovered ? 'Đã hoàn thành' : 'Chọn cây này'}
                    </button>
                    <button
                      type="button"
                      className="btn-ara-secondary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px', fontSize: '0.82rem' }}
                      onClick={() => printRolls([roll])}
                    >
                      <Printer size={13} /> In tem
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--ara-text-muted)' }}>
            Phiếu xuất này chưa có cây vải nào được quét bàn giao.
          </p>
        )
      )}
    </div>}
    {source && <div style={{ display: 'grid', gap: 14, marginTop: 16 }}>
      <div><strong>{source.roll.barcode} · {source.roll.materialCode} {source.roll.materialName}</strong>
        <p>Quy cách: {translateColorVi(source.roll.color) || '—'} · khổ {source.roll.widthCm || '—'} cm ·
          {' '}định lượng {source.roll.gsm ? `${source.roll.gsm} g/m²` : '—'} · Nhà cung cấp: {source.roll.supplierName || 'Chưa lưu'} ·
          {' '}Lô nhập: {source.roll.supplierLotCode || source.roll.originalInboundCode || 'Chưa lưu'}</p></div>
      <div><strong>Chọn đúng lần xuất</strong><div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
        {source.issues.map((issue) => {
          const key = `${issue.outboundTicketId}:${issue.outboundLineIndex}:${issue.outboundSourceIndex}`;
          return <label key={key} style={{ padding: 10, border: '1px solid var(--ara-border)', borderRadius: 8 }}>
            <input type="radio" name="return-issue" checked={selectedKey === key} onChange={() => choose(issue)} />
            {' '}<strong>{issue.outboundTicketCode}</strong> · {issue.issueDate ? new Date(issue.issueDate).toLocaleString('vi-VN') : '—'}
            {' '}· {issue.productionOrder || 'Chưa có lệnh sản xuất'} · dòng {issue.outboundLineIndex + 1}, cây {issue.outboundSourceIndex + 1}
            <br />Đã xuất {amount(issue.issuedLengthMeters)} mét · Đã nhận lại {amount(issue.returnedLengthMeters)} mét
            {' '}· Chờ xử lý {amount(issue.pendingLengthMeters)} mét · Còn có thể trả {amount(issue.availableLengthMeters)} mét
            {issue.scrapped && <strong> · Phế liệu đã chốt</strong>}
          </label>;
        })}
      </div></div>
      {selected && <form onSubmit={submit} style={{ display: 'grid', gap: 12, maxWidth: 650 }}>
        {/* Tùy chọn: Đã sản xuất hết -> chốt ngay cây vải, không cần nhập chiều dài vải thừa */}
        <label style={{
          display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px',
          borderRadius: 8, cursor: 'pointer',
          border: `1px solid ${fullyConsumed ? '#0F8A5F' : 'var(--ara-border)'}`,
          background: fullyConsumed ? '#E6F4EA' : '#FAF7F2',
        }}>
          <input
            type="checkbox"
            checked={fullyConsumed}
            onChange={(event) => {
              const checked = event.target.checked;
              setFullyConsumed(checked);
              if (checked) {
                setLength('');
                setDoNotReturnToWarehouse(false);
              }
            }}
            style={{ marginTop: 3 }}
          />
          <span>
            <strong style={{ color: fullyConsumed ? '#137333' : 'var(--ara-noir)' }}>
              Đã sản xuất hết
            </strong>
            <span style={{ display: 'block', fontSize: '0.82rem', color: 'var(--ara-text-muted)', marginTop: 2 }}>
              Cây vải đã dùng hết trong sản xuất, không còn vải thừa để nhập lại kho.
            </span>
          </span>
        </label>

        {!fullyConsumed && (
          <label>Chiều dài vải thừa thực tế (mét)<input style={inputStyle} type="number" min="0" step="0.001"
            value={length} onChange={(event) => setLength(event.target.value)} required /></label>
        )}
        {qualifies && (
          <label style={{
            display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px',
            borderRadius: 8, cursor: 'pointer',
            border: `1px solid ${doNotReturnToWarehouse ? '#F04438' : 'var(--ara-border)'}`,
            background: doNotReturnToWarehouse ? '#FEF3F2' : '#FAF7F2',
          }}>
            <input
              type="checkbox"
              checked={doNotReturnToWarehouse}
              onChange={(event) => setDoNotReturnToWarehouse(event.target.checked)}
              style={{ marginTop: 3 }}
            />
            <span>
              <strong style={{ color: doNotReturnToWarehouse ? '#B42318' : 'var(--ara-noir)' }}>
                Không nhập lại vải thừa về kho (vải bị hỏng / không thể tái sử dụng)
              </strong>
              <span style={{ display: 'block', fontSize: '0.82rem', color: 'var(--ara-text-muted)', marginTop: 2 }}>
                Không tạo phiếu nhập kho và không cộng lại tồn kho. Bắt buộc ghi rõ lý do để Quản lý kho kiểm tra.
              </span>
            </span>
          </label>
        )}
        {qualifies && !willSkipReturn && <><label>Vải trả là
          <select style={inputStyle} value={returnKind} onChange={(event) => setReturnKind(event.target.value)}>
            <option value="ORIGINAL_ROLL">Phần dư trên cây có tem gốc</option>
            <option value="SEPARATE_PIECES">Khúc vải đã cắt rời</option>
          </select></label>
          {returnKind === 'SEPARATE_PIECES' && <div><strong>Số mét từng khúc rời</strong>
            {pieces.map((piece, index) => <div key={index} style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input aria-label={`Khúc vải ${index + 1}`} style={inputStyle} type="number" min="0.001" step="0.001"
                value={piece} onChange={(event) => setPieces((current) => current.map((item, i) =>
                  i === index ? event.target.value : item))} />
              <button type="button" disabled={pieces.length === 1} onClick={() => setPieces((current) =>
                current.filter((_, i) => i !== index))}>Bỏ</button></div>)}
            <button type="button" onClick={() => setPieces((current) => [...current, ''])}>Thêm khúc</button>
          </div>}</>}
        <label>
          {willSkipReturn ? (
            <span style={{ color: '#B42318', fontWeight: 600 }}>
              Lý do không nhập lại vải thừa * (bắt buộc, tối thiểu 5 ký tự để Quản lý kho xem)
            </span>
          ) : 'Ghi chú tình trạng vải'}
          <input
            style={{
              ...inputStyle,
              marginTop: 4,
              borderColor: willSkipReturn && conditionNote.trim().length < 5 ? '#F04438' : 'var(--ara-border)',
            }}
            maxLength={500}
            value={conditionNote}
            required={willSkipReturn}
            placeholder={willSkipReturn
              ? 'Ví dụ: Vải thừa bị rách biên, dính dầu máy, loang màu không thể tái sử dụng...'
              : 'Ghi chú thêm về tình trạng vải (nếu có)...'}
            onChange={(event) => setConditionNote(event.target.value)}
          />
        </label>
        {!fullyConsumed && !qualifies && length !== '' && <p style={{ color: '#9a5b06' }}>Dưới ngưỡng {amount(threshold)} mét: ghi nhận phế liệu, không tạo yêu cầu nhập.</p>}
        <button type="submit" className="btn-ara-primary" disabled={busy || selected.availableLengthMeters <= 0}>
          {busy ? 'Đang gửi...' : fullyConsumed ? 'Xác nhận đã sản xuất hết' : willSkipReturn ? 'Xác nhận không nhập lại kho' : qualifies ? 'Gửi yêu cầu nhập lại' : 'Chốt phế liệu'}</button>
      </form>}
    </div>}
  </section>;
}
