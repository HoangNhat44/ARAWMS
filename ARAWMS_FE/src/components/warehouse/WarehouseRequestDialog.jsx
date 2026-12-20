import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { formatNumber } from '../../utils/warehouseFormat';
import { productService } from '../../services/productService';
import { materialInboundService } from '../../services/materialInboundService';
import { warehouseLayoutService } from '../../services/warehouseLayoutService';
import { writeLocationLabel, writeLocationLabels } from '../../utils/locationLabelPrint';
import { toastError } from '../../utils/globalToast';
import { materialUnitLabel } from '../../utils/materialUnits';

/** Số lượng có thể là số lẻ (mét, kilôgam). */
const number = (value) => formatNumber(value, { maximumFractionDigits: 3 });
// Định dạng ngày giờ theo kiểu Việt Nam
const dateTime = (value) => (value ? new Date(value).toLocaleString('vi-VN') : '—');
const receiptStatusNames = { DRAFT: 'Nháp', WAITING_QC: 'Chờ kiểm tra', READY_TO_CONFIRM: 'Chờ xác nhận nhập kho',
  COMPLETED: 'Đã xác nhận nhập kho' };
const qualityNames = { ACCEPTED: 'Đạt', REJECTED: 'Không đạt' };

/** "Kệ A01 · Kệ áo — Tầng 2 — Ô 3 (A01-2-3)", bỏ qua phần mà ô không có. */
const locationText = (location) => {
  if (!location) return '—';
  const rack = location.rackCode
    ? `Kệ ${location.rackCode}${location.rackName && location.rackName !== location.rackCode ? ` · ${location.rackName}` : ''}`
    : '';
  const parts = [rack, location.floorNo != null ? `Tầng ${location.floorNo}` : '', location.binNo != null ? `Ô ${location.binNo}` : '']
    .filter(Boolean);
  return parts.length ? `${parts.join(' — ')} (${location.locationCode})` : location.locationCode || '—';
};

/** Tải các vị trí quản lý đã chọn cho yêu cầu này (phân bổ thành phẩm hoặc phiếu nhập nguyên phụ liệu). */
function usePlacements(request, inbound, finished) {
  const [state, setState] = useState({ loading: false, error: '', data: null });
  const requestId = finished ? request?.receiptId : request?._id;
  useEffect(() => {
    if (!inbound || !requestId || (!finished && request?.legacyCompleted)) {
      setState({ loading: false, error: '', data: null });
      return undefined;
    }
    let live = true;
    setState({ loading: true, error: '', data: null });
    const load = finished ? productService.receiptDetail(requestId)
      : materialInboundService.technicianRequestPlacements(requestId);
    load.then((response) => { if (live) setState({ loading: false, error: '', data: response.data }); })
      .catch((failure) => { if (live) setState({ loading: false, error: failure.message, data: null }); });
    return () => { live = false; };
  }, [inbound, finished, requestId, request?.legacyCompleted]);
  return state;
}

/** Thành phẩm: mọi ô quản lý đã chọn cho từng SKU kèm tiến độ xếp kệ và nút in mã kệ. */
function FinishedPlacements({ detail, skuCodes }) {
  const [printingKey, setPrintingKey] = useState('');
  const rows = detail.progress.flatMap((item) => item.rows.map((row) => ({ ...row, skuId: item.skuId })));
  const unallocated = detail.progress.filter((item) => item.unallocated > 0);
  const uniqueBinIds = [...new Set(rows.map((row) => String(row.location?._id || row.location?.id || '')).filter(Boolean))];

  const printOneLocation = async (location) => {
    const binId = String(location?._id || location?.id || '');
    if (!binId || printingKey) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toastError('Trình duyệt đã chặn cửa sổ in tem mã kệ.');
      return;
    }
    printWindow.document.write('<p>Đang chuẩn bị tem mã kệ...</p>');
    setPrintingKey(binId);
    try {
      const [label, qrImage] = await Promise.all([
        warehouseLayoutService.label(binId),
        warehouseLayoutService.labelQrImage(binId),
      ]);
      if (!(qrImage instanceof Blob)) throw new Error('Không tải được ảnh QR vị trí.');
      const imageUrl = URL.createObjectURL(qrImage);
      try {
        await warehouseLayoutService.printIntent(binId).catch(() => {});
        writeLocationLabel(printWindow, { ...label.data.bin, imageUrl });
        printWindow.onload = () => printWindow.print();
        printWindow.onafterprint = () => URL.revokeObjectURL(imageUrl);
      } catch (err) {
        URL.revokeObjectURL(imageUrl);
        throw err;
      }
    } catch (err) {
      printWindow.close();
      toastError(err?.response?.data?.message || err?.message || 'Không in được tem mã kệ.');
    } finally {
      setPrintingKey('');
    }
  };

  const printAllLocations = async () => {
    if (!uniqueBinIds.length || printingKey) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toastError('Trình duyệt đã chặn cửa sổ in tem mã kệ.');
      return;
    }
    printWindow.document.write('<p>Đang chuẩn bị danh sách tem mã kệ...</p>');
    setPrintingKey('ALL');
    const imageUrls = [];
    try {
      const labels = [];
      for (const binId of uniqueBinIds) {
        const [label, qrImage] = await Promise.all([
          warehouseLayoutService.label(binId),
          warehouseLayoutService.labelQrImage(binId),
        ]);
        if (!(qrImage instanceof Blob)) throw new Error('Không tải được ảnh QR vị trí.');
        const imageUrl = URL.createObjectURL(qrImage);
        imageUrls.push(imageUrl);
        await warehouseLayoutService.printIntent(binId).catch(() => {});
        labels.push({ ...label.data.bin, imageUrl });
      }
      writeLocationLabels(printWindow, labels);
      printWindow.onload = () => printWindow.print();
      printWindow.onafterprint = () => imageUrls.forEach(URL.revokeObjectURL);
    } catch (err) {
      printWindow.close();
      imageUrls.forEach(URL.revokeObjectURL);
      toastError(err?.response?.data?.message || err?.message || 'Không in được danh sách tem mã kệ.');
    } finally {
      setPrintingKey('');
    }
  };

  return <>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: '.5rem' }}>
      <p style={{ margin: 0 }}>Phiếu nhập {detail.document?.documentCode || '—'}</p>
      {uniqueBinIds.length > 1 && (
        <button
          type="button"
          className="btn-ara-secondary"
          disabled={Boolean(printingKey)}
          onClick={printAllLocations}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '.35rem .75rem', fontSize: '.85rem' }}
        >
          <Printer size={15} /> {printingKey === 'ALL' ? 'Đang chuẩn bị...' : `In tất cả mã kệ (${uniqueBinIds.length})`}
        </button>
      )}
    </div>
    {rows.length > 0 && <div className="product-table-scroll"><table className="product-table">
      <thead><tr><th>SKU</th><th>Vị trí đã chọn</th><th>Phân bổ</th><th>Đã xếp</th><th>Chờ xếp</th><th>In mã kệ</th></tr></thead>
      <tbody>{rows.map((row, index) => {
        const binId = String(row.location?._id || row.location?.id || '');
        return <tr key={`${row.allocationCode}-${row.skuId}-${index}`}>
          <td>{skuCodes.get(row.skuId) || row.skuId}</td>
          <td>{locationText(row.location)}</td>
          <td>{row.allocated}</td><td>{row.placed}</td><td>{row.pending}</td>
          <td>
            <button
              type="button"
              className="btn-ara-secondary"
              disabled={!binId || Boolean(printingKey)}
              onClick={() => printOneLocation(row.location)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '.3rem .65rem', fontSize: '.82rem', whiteSpace: 'nowrap' }}
            >
              <Printer size={14} /> {printingKey === binId ? 'Đang tải...' : 'In mã kệ'}
            </button>
          </td>
        </tr>;
      })}</tbody></table></div>}
    {!rows.length && <p>Quản lý kho chưa phân bổ vị trí cho phiếu này.</p>}
    {unallocated.map((item) => <p key={`un-${item.skuId}`}>
      {skuCodes.get(item.skuId) || item.skuId}: còn {item.unallocated} chiếc chưa phân bổ vị trí.</p>)}
  </>;
}

/** Nguyên phụ liệu: từng phiếu nhập của yêu cầu với ô dự kiến, chất lượng và kết quả xếp kệ của mỗi cuộn/lô. */
function MaterialPlacements({ data }) {
  if (!data.receipts?.length) return <p>Chưa có phiếu nhập nào được lập từ yêu cầu này, nên chưa có vị trí được chọn.</p>;
  return data.receipts.map((receipt) => <div key={receipt.id} style={{ marginTop: '.75rem' }}>
    <p><strong>Phiếu {receipt.ticketCode}</strong> · {receiptStatusNames[receipt.status] || receipt.status}
      {' · '}Lập bởi {receipt.preparedBy || '—'} lúc {dateTime(receipt.createdAt)}
      {receipt.confirmedAt ? ` · Xác nhận bởi ${receipt.confirmedBy || '—'} lúc ${dateTime(receipt.confirmedAt)}` : ''}</p>
    <p>Ngày nhận: {receipt.receivedAt ? new Date(receipt.receivedAt).toLocaleDateString('vi-VN') : '—'}
      {receipt.receivingLocation ? ` · Kho nhận: ${locationText(receipt.receivingLocation)}` : ''}
      {receipt.note ? ` · Ghi chú: ${receipt.note}` : ''}</p>
    <div className="product-table-scroll"><table className="product-table">
      <thead><tr><th>Vật tư</th><th>Cây / lô</th><th>Số lượng</th><th>Chất lượng</th><th>Vị trí dự kiến</th><th>Barcode</th><th>Xếp hàng</th></tr></thead>
      <tbody>{receipt.lines.flatMap((line, lineIndex) => line.objects.map((object, objectIndex) =>
        <tr key={`${lineIndex}-${objectIndex}`}>
          <td>{objectIndex === 0 ? <>{line.materialCode || '—'} · {line.materialName || '—'}{line.color ? ` · ${line.color}` : ''}
            {line.supplierName && <><br /><small>NCC: {line.supplierName}</small></>}</> : ''}</td>
          <td>{object.label}{object.sourceCode ? ` (${object.sourceCode})` : ''}</td>
          <td>{number(object.quantity)} {materialUnitLabel(object.unit) || ''}
            {object.weightKg ? <><br /><small>{number(object.weightKg)} kg</small></> : null}</td>
          <td>{qualityNames[object.quality] || '—'}{object.defectReason ? <><br /><small>{object.defectReason}</small></> : null}</td>
          <td>{object.plannedLocations.length ? object.plannedLocations.map((location, index) =>
            <div key={index}>{locationText(location)}{object.plannedLocations.length > 1 ? ` · ${number(location.quantity)}` : ''}</div>)
            : 'Chưa chọn'}</td>
          <td>{object.stock?.barcode || '—'}</td>
          <td>{!object.stock ? (receipt.status === 'COMPLETED' ? '—' : 'Chưa nhập kho')
            : object.stock.putawayComplete
              ? `Đã xếp${object.stock.actualLocationCodes.length ? ` · ${object.stock.actualLocationCodes.join(', ')}` : ''}`
              : 'Chờ xếp'}</td>
        </tr>))}</tbody></table></div>
    {!receipt.lines.some((line) => line.objects.length) && <p>Phiếu chưa có cây/lô nào.</p>}
  </div>);
}

/** UC-055, UC-063 - Hiển thị yêu cầu nguồn trên trang kho trước khi mở phiếu nhập để chỉnh sửa. */
export default function WarehouseRequestDialog({ request, kind, onClose, onReceive }) {
  const inbound = kind === 'IN';
  const finished = request?.warehouse === 'FINISHED_GOODS';
  const placements = usePlacements(request, inbound, finished);
  if (!request) return null;
  const code = request.code || request.ticketCode;
  const lines = inbound
    ? finished ? request.lines.map((line) => ({ code: line.skuCode, name: line.productName,
      quantity: line.expectedQty, unit: 'chiếc', detail: `${line.color || ''} ${line.size || ''}`.trim() }))
      : (request.requestLines || []).map((line) => ({
        code: line.rawMaterialId?.materialCode || '—',
        name: line.rawMaterialId?.materialName || 'Vật tư không còn trong danh mục',
        quantity: line.acceptedQty ?? line.requestedQty,
        unit: materialUnitLabel(line.rawMaterialId?.unit) || '',
        detail: `Đã nhận ${number(line.receivedQty)}`,
      }))
    : finished ? request.lines.map((line) => ({ ...line, unit: 'chiếc' }))
      : (request.lines?.length ? request.lines : request.items || []).map((line) => ({
        code: line.materialCode || line.rawMaterialId?.materialCode || line.rollBarcode || String(line.rawMaterialId || '—'),
        name: line.materialName || line.rawMaterialId?.materialName || line.rollBarcode || '',
        quantity: line.quantity ?? line.expectedQty, unit: materialUnitLabel(line.unit || line.rawMaterialId?.unit),
        detail: `${line.rollBarcode || ''}${line.scannedQty != null ? ` · Đã quét ${number(line.scannedQty)}` : ''}`,
      }));
  const canReceive = inbound && (finished
    ? request.status === 'READY_TO_CONFIRM' && !request.receiptId
    : ['WAITING_RECEIPT', 'PARTIALLY_RECEIVED', 'DRAFT', 'WAITING_QC',
      'READY_TO_CONFIRM'].includes(request.status));
  const skuCodes = new Map((request.lines || []).map((line) => [String(line.skuId), line.skuCode]));
  const showPlacements = inbound && (finished ? Boolean(request.receiptId) : !request.legacyCompleted);

  return <div className="fg-request-overlay" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}><section className="fg-request-dialog" role="dialog" aria-modal="true"
    aria-label={`${inbound ? 'Lệnh nhập' : 'Lệnh xuất'} ${code}`}>
    <header><div><small>{finished ? 'KHO THÀNH PHẨM' : 'KHO NGUYÊN PHỤ LIỆU'}</small>
      <h2>{inbound ? 'Lệnh nhập' : 'Lệnh xuất'} · {code}</h2>
      <p>Ngày tạo: {request.createdAt ? new Date(request.createdAt).toLocaleString('vi-VN') : '—'}
        {' · '}Trạng thái: {request.status || '—'}</p></div>
      <button type="button" aria-label="Đóng chi tiết lệnh" onClick={onClose}>×</button></header>
    <div className="fg-request-dialog-body">
      {inbound && <p>Người gửi: {finished ? request.technician || 'Chưa lưu' :
        request.requestedByTechnicianId?.fullName || 'Chưa lưu'}
        {request.receiptCode ? ` · Phiếu nhập ${request.receiptCode}` : ''}</p>}
      {!inbound && <p>{request.purpose || request.note || 'Yêu cầu xuất kho'}
        {request.recipient ? ` · Người nhận: ${request.recipient}` : ''}</p>}
      <div className="product-table-scroll"><table className="product-table">
        <thead><tr><th>Mã</th><th>Sản phẩm / vật tư</th><th>Số lượng</th><th>Thông tin</th></tr></thead>
        <tbody>{lines.map((line, index) => <tr key={`${line.code}-${index}`}>
          <td>{line.code || '—'}</td><td>{line.name || '—'}</td>
          <td>{number(line.quantity)} {line.unit || ''}</td><td>{line.detail || '—'}</td>
        </tr>)}</tbody></table></div>
      {!lines.length && <p>Không có dòng chi tiết được lưu cho lệnh này.</p>}
      {showPlacements && <section style={{ marginTop: '1rem' }}>
        <h3 style={{ margin: '0 0 .4rem' }}>Vị trí quản lý kho đã chọn và tiến độ xếp hàng</h3>
        {placements.loading && <p role="status">Đang tải vị trí đã phân bổ…</p>}
        {placements.error && <p role="alert">Không tải được vị trí đã phân bổ: {placements.error}</p>}
        {placements.data && (finished
          ? <FinishedPlacements detail={placements.data} skuCodes={skuCodes} />
          : <MaterialPlacements data={placements.data} />)}
      </section>}
    </div>
    <footer><button className="btn-ara-secondary" type="button" onClick={onClose}>Đóng</button>
      {canReceive && <button className="btn-ara-primary" type="button" onClick={() => onReceive(request)}>
        Kiểm nhận và nhập kho</button>}</footer>
  </section></div>;
}
