/*
 * File: OrderQrPage.jsx
 * Author: Duy Anh
 * Date: 2026-10-19
 * Mô tả: UC-091 - Xem danh sách đơn bán cần soạn hàng và in tem QR đóng gói / tem vận chuyển cho đơn.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code128Reader } from '@zxing/library';
import { Link } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { orderQrService } from '../../services/orderQrService';
import { printProductLabels } from '../../utils/productLabelPrint';
import '../../styles/orderQr.css';
import '../../styles/orderQrModal.css';
import { useAuth } from '../../hooks/useAuth';
import { formatOrderMoney as formatMoney } from '../../utils/warehouseFormat';
// Khung căn lề chuẩn của trang kho (lấy theo trang Lệnh nhập thành phẩm)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';

const panel = {
  background: '#fff', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-md)',
  padding: '1.5rem', boxShadow: 'var(--ara-shadow-sm)',
};

// Đồng bộ với ORDER_STATUS_LABELS trong ARAWMS_BE/src/common/constants/enums.js
const statusNames = {
  PENDING: 'Chờ xác nhận',
  CONFIRMED_RESERVED: 'Đã xác nhận, đã giữ hàng',
  PICKING: 'Đang soạn hàng',
  PACKED: 'Đã đóng hàng, chờ bàn giao',
  HANDED_OVER_CARRIER: 'Đã bàn giao cho bên vận chuyển',
  CARRIER_PICKED_UP: 'Đã lấy hàng',
  DELIVERED: 'Đã giao thành công',
  COMPLETED: 'Hoàn thành tại quầy',
  CANCELLED: 'Đã hủy',
  RETURN_REQUESTED: 'Khách yêu cầu trả hàng',
  EXCHANGE_REQUESTED: 'Đang đổi hàng',
  RETURNED: 'Đã hoàn về kho',
  RETURN_COMPLETED: 'Đã hoàn – Đạt kiểm định',
  PARTIALLY_RETURNED: 'Đã hoàn – Đạt một phần',
  RETURN_FAILED: 'Đã hoàn – Không đạt',
};
const packedStatuses = new Set([
  'PACKED',
  'HANDED_OVER_CARRIER',
  'CARRIER_PICKED_UP',
  'DELIVERED',
  'RETURN_REQUESTED',
  'EXCHANGE_REQUESTED',
  'RETURNED',
  'RETURN_COMPLETED',
  'PARTIALLY_RETURNED',
  'RETURN_FAILED',
]);
// Tên trạng thái đơn bằng tiếng Việt
const statusLabel = (status) => statusNames[status] || status;
const unplacedStockMessage = 'Hàng của SKU còn trong kho nhưng chưa đủ chiếc ở vị trí có thể soạn. Hãy xếp hàng vào kệ, rồi chốt đơn và tạo QR lại.';

const paymentMethodNames = { COD: 'Thu tiền khi giao (COD)', BANK_TRANSFER: 'Đã chuyển khoản', CASH: 'Tiền mặt', POS_CARD: 'Thẻ' };
// Các hàm định dạng: tiền VNĐ, giờ và ngày in trên tem
const formatNumber = (value) => (value == null ? '—' : `${new Intl.NumberFormat('vi-VN').format(value)} đ`);
const labelTime = (value) => (value ? new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : null);
const labelDate = (value) => (value ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value)) : null);

/** Barcode Code 128-B vẽ bằng các vạch SVG (có lề trống); chữ của mã được in riêng trên tem. */
function Code128Barcode({ value }) {
  if (!value || !/^[\x20-\x7E]{1,40}$/.test(value)) return null;
  const patterns = Code128Reader.CODE_PATTERNS;
  const codes = [104, ...Array.from(value, (char) => char.charCodeAt(0) - 32)];
  // Code 128 nhân trọng số mỗi ký tự dữ liệu theo vị trí (bắt đầu từ 1) sau ký tự bắt đầu.
  const checksum = codes.reduce((sum, code, index) => sum + (index === 0 ? code : code * index), 0) % 103;
  codes.push(checksum, 106);
  const quiet = 10;
  let x = quiet;
  const bars = [];
  codes.flatMap((code) => Array.from(patterns[code])).forEach((run, index) => {
    if (index % 2 === 0) bars.push(<rect key={index} x={x} y="0" width={run} height="1" />);
    x += run;
  });
  return <svg className="order-label-barcode" viewBox={`0 0 ${x + quiet} 1`} preserveAspectRatio="none"
    role="img" aria-label={`Mã vạch ${value}`}><g fill="#000">{bars}</g></svg>;
}

/** Khung Bên gửi / Bên nhận: "Bên gửi" hoặc "Bên nhận", sau đó tên - số điện thoại và địa chỉ đầy đủ. */
function LabelParty({ title, party }) {
  return <section className="order-label-box order-label-party">
    <span className="order-label-party-title">{title}</span>
    <strong>{party ? [party.name || '—', party.phone].filter(Boolean).join(' - ') : '—'}</strong>
    {party?.address && <p>{party.address}</p>}
  </section>;
}

/** Tem vận chuyển in được khổ 60 × 95 mm bố cục giống tem của hãng vận chuyển: bên gửi, bên nhận, barcode vận đơn,
 * mã đơn và QR kèm thời gian và số tiền thu hộ, khu vực giao, ghi chú khách, bảng hàng và chữ ký.
 * Chỉ hiển thị các trường ARAWMS có lúc in; giá trị tùy chọn bị thiếu thì bỏ qua. */
function OrderLabel({ card }) {
  const { order } = card;
  if (!order) return null;
  const shipping = order.shipping;
  const amounts = order.amounts;
  const printedAt = order.confirmedAt || order.createdAt;
  // UC-091, UC-093 - Barcode trên tem là mã vận đơn GHN trả về; đơn giao hàng chưa có mã vận đơn thì không in barcode
  // (chỉ in khung "Chưa có mã vận đơn"); đơn không giao qua đơn vị vận chuyển thì dùng mã đơn
  const missingWaybill = Boolean(shipping) && !shipping.waybillCode;
  const barcodeValue = shipping ? shipping.waybillCode : order.orderCode;
  // Shipper thu đúng cod_amount đã gửi GHN; đơn tại quầy thì in tổng đơn.
  const collectAmount = shipping ? amounts?.codAmount : amounts?.total;
  // Thành tiền của một dòng hàng
  const lineTotal = (item) => item.lineTotal ?? (item.unitPrice != null ? Number(item.unitPrice) * Number(item.quantity || 0) : null);
  return <article className="order-print-label">
    <LabelParty title="Bên gửi" party={order.sender} />
    <LabelParty title="Bên nhận" party={order.recipient} />
    <div className="order-label-main">
      <div className="order-label-main-left">
        {missingWaybill
          ? <div className="order-label-noqr" style={{ width: '100%', height: '8mm' }}>Chưa có mã vận đơn {shipping.carrierName}</div>
          : <><Code128Barcode value={barcodeValue} /><span className="order-label-barcode-text">{barcodeValue}</span></>}
        {shipping?.waybillCode && <span className="order-label-carrier">{shipping.carrierName}</span>}
        <strong className="order-label-code">{order.orderCode}</strong>
        {order.externalOrderNo && <span className="order-label-muted">Mã sàn: {order.externalOrderNo}</span>}
        <span className="order-label-payment">{paymentMethodNames[order.paymentMethod] || order.paymentMethod}</span>
      </div>
      <div className="order-label-main-right">
        {card.image ? <img src={card.image} alt={`QR đơn ${order.orderCode}`} />
          : <div className="order-label-noqr">Chưa cấp QR</div>}
        {printedAt && <span>{labelTime(printedAt)}</span>}
        {printedAt && <span>{labelDate(printedAt)}</span>}
        {collectAmount != null && <strong className="order-label-amount">{formatMoney(collectAmount)}</strong>}
      </div>
    </div>
    {order.recipient?.area && <p className="order-label-area">{order.recipient.area}</p>}
    <section className="order-label-box order-label-table-box">
      <div className="order-label-note">
        <span className="order-label-note-title">Ghi chú khách hàng</span>
        {order.note && <p>{order.note}</p>}
        {shipping?.requiredNote && <p>{shipping.requiredNote}</p>}
        <p>CÓ VẤN ĐỀ GÌ GỌI SHOP. CẢM ƠN SHIPPER NHIỀU Ạ</p>
      </div>
      <table className="order-label-items"><thead><tr><th>STT</th><th>Mã mẫu</th><th>SL</th><th>Đơn giá</th><th>Chiết khấu</th><th>Thành tiền</th></tr></thead>
        <tbody>{order.items.map((item, index) => <tr key={`${item.skuId || item.skuCode}-${index}`}>
          <td>{index + 1}</td>
          <td>{item.skuCode || item.skuId || '—'}</td>
          <td>{item.quantity}</td>
          <td>{formatNumber(item.unitPrice)}</td>
          <td>{formatNumber(item.discountAmount ?? 0)}</td>
          <td>{formatNumber(lineTotal(item))}</td>
        </tr>)}</tbody>
      </table>
      <footer className="order-label-confirm">
        <span>Kí tên</span><span>Xác nhận hàng nguyên vẹn</span><span>1/1</span>
      </footer>
    </section>
  </article>;
}

/** UC-091 - Liệt kê các đơn được phép xem và quản lý tem QR đóng gói của đơn.
 * Gom tìm kiếm, chọn đơn, in tem và cấp QR vào cùng một luồng trên trang. */
export default function OrderQrPage() {
  const { user } = useAuth();
  const canIssue = ['OWNER', 'SELLER', 'WAREHOUSE_STAFF'].includes(user?.roleCode);
  const canConfirm = ['OWNER', 'SELLER'].includes(user?.roleCode);
  const [orders, setOrders] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activeOrder, setActiveOrder] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);
  const printQueueRef = useRef(null);
  const scrollYRef = useRef(0);
  const detailRequestRef = useRef(0);
  const [search, setSearch] = useState('');
  const [packingFilter, setPackingFilter] = useState('all');
  const [qrCards, setQrCards] = useState({});
  // QR của đơn đang mở trong hộp thoại chi tiết; thao tác trên một đơn hiển thị QR tại đó thay vì ở danh sách cuối trang.
  const [detailQr, setDetailQr] = useState(null);
  const [detailMessage, setDetailMessage] = useState('');
  const [detailActionError, setDetailActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  /** Tải lại danh sách đơn sau khi xác nhận đơn hoặc thay đổi QR. */
  const refreshOrders = async () => {
    const response = await orderQrService.listOrdersForQr();
    setOrders(response.data.orders);
  };

  useEffect(() => {
    let live = true;
    orderQrService.listOrdersForQr().then((response) => {
      if (live) setOrders(response.data.orders);
    }).catch((err) => {
      if (live) setError(err.message);
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, []);

  // Lọc đơn theo từ khóa / trạng thái và sắp xếp
  const filteredOrders = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    // Sắp xếp mới nhất đến cũ nhất theo thời gian tạo; nhãn "Sẵn sàng đóng" đánh dấu đơn có thể đóng gói.
    const time = (order) => new Date(order.createdAt || 0).getTime() || 0;
    return orders.filter((order) => {
      const isPacked = packedStatuses.has(order.status);
      if (packingFilter === 'packed' && !isPacked) return false;
      if (packingFilter === 'unpacked' && isPacked) return false;
      return !term || [order.orderCode, order.id, order.recipientName, order.status, statusLabel(order.status)]
        .some((value) => String(value || '').toLocaleLowerCase().includes(term));
    }).sort((a, b) => time(b) - time(a));
  }, [orders, search, packingFilter]);
  // UC-091 - Đơn được chọn tạo / lấy tem hàng loạt (không gồm đơn đã đóng hàng – Sẵn sàng vận chuyển)
  const eligibleVisibleIds = filteredOrders.filter((order) => order.canBulkIssueQr).map((order) => order.id);
  const allVisibleSelected = eligibleVisibleIds.length > 0 && eligibleVisibleIds.every((id) => selectedIds.includes(id));
  const cards = Object.values(qrCards);
  const activeCanIssue = orders.some((item) => item.id === activeOrder?.id && item.canIssueQr);

  // Đóng hộp thoại chi tiết đơn
  const closeOrderDetail = () => setDetailOpen(false);

  useEffect(() => {
    if (!detailOpen) return undefined;
    scrollYRef.current = window.scrollY;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Giữ focus bàn phím bên trong hộp thoại (Tab / Shift+Tab, Esc để đóng)
    const focusables = () => [...(dialogRef.current?.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])') || [])];
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); closeOrderDetail(); return; }
      if (event.key !== 'Tab') return;
      const nodes = focusables();
      if (!nodes.length) { event.preventDefault(); dialogRef.current?.focus(); return; }
      const first = nodes[0]; const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    requestAnimationFrame(() => (dialogRef.current?.querySelector('.order-detail-close') || dialogRef.current)?.focus());
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      window.scrollTo(0, scrollYRef.current);
      requestAnimationFrame(() => triggerRef.current?.focus());
    };
  }, [detailOpen]);

  /** Tải đơn được chọn, quyền truy cập vẫn do máy chủ kiểm tra. Tự nạp sẵn QR đang có của đơn ở mọi trạng thái. */
  const selectOrderById = async (id, event) => {
    const requestNumber = ++detailRequestRef.current;
    triggerRef.current = event?.currentTarget || document.activeElement;
    setDetailOpen(true); setDetailLoading(true); setDetailError(''); setActiveOrder(null);
    setDetailQr(null); setDetailMessage(''); setDetailActionError('');
    try {
      const response = await orderQrService.lookupOrderByCode(id);
      if (requestNumber !== detailRequestRef.current) return;
      const order = response.data.order;
      setActiveOrder(order);
      if (response.data.qrValue && response.data.qrImageUrl) {
        setDetailQr(createQrPrintCard(order, response.data.qrValue, response.data.qrImageUrl));
      }
    } catch (err) { if (requestNumber === detailRequestRef.current) setDetailError(err.message); }
    finally { if (requestNumber === detailRequestRef.current) setDetailLoading(false); }
  };

  /** Tạo thẻ tem in được từ đơn hàng và giá trị QR đã cấp. */
  const createQrPrintCard = (order, qrValue, qrImageUrl) => ({
    id: order.id, orderCode: order.orderCode, order, qrValue,
    image: qrImageUrl,
  });

  /** Cuộn tới khu vực danh sách tem chờ in ở đầu trang để người dùng thấy ngay. */
  const focusPrintQueue = () => requestAnimationFrame(() => {
    printQueueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  /** Thêm tem đơn vào danh sách in và hiển thị luôn bản xem trước ngay trong popup (giữ kèm QR đang có). */
  const queueOrderForPrinting = () => {
    if (!activeOrder) return;
    const baseCard = detailQr && detailQr.id === activeOrder.id
      ? detailQr
      : { id: activeOrder.id, orderCode: activeOrder.orderCode, order: activeOrder, image: null };
    const card = baseCard.image ? baseCard : (qrCards[baseCard.id] || baseCard);
    setDetailQr(card);
    setQrCards((current) => ({ ...current, [card.id]: card.image ? card : current[card.id] || card }));
    setDetailMessage(
      card.image
        ? `Đã thêm tem ${activeOrder.orderCode} vào danh sách in và hiển thị ngay bên dưới.`
        : `Đã thêm tem ${activeOrder.orderCode} vào danh sách in (chưa có QR vì đơn chưa có mã vận đơn GHN).`
    );
    dialogRef.current?.querySelector('.order-detail-body')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** Hiển thị tem đơn (kèm QR) trong hộp thoại đang mở và thêm vào danh sách in. */
  const showLabelInDetail = (order, qrValue, qrImageUrl, text) => {
    const card = createQrPrintCard(order, qrValue, qrImageUrl);
    setDetailQr(card);
    setQrCards((current) => ({ ...current, [card.id]: card }));
    setDetailMessage(text);
  };

  /** Mở hộp thoại in của trình duyệt sau khi hộp thoại chi tiết đã đóng.
   * Class trên body chuyển chế độ in sang khổ tem 60 × 95 mm. */
  const printLabels = () => setTimeout(() => {
    document.body.classList.add('printing-order-labels');
    // Dọn dẹp class in sau khi in xong
    const cleanup = () => {
      document.body.classList.remove('printing-order-labels');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
  }, 0);

  // Chạy một thao tác trên đơn đang mở và hiển thị lỗi nếu có
  const runDetailAction = async (action) => {
    setBusy(true); setDetailActionError(''); setDetailMessage('');
    try { await action(); await refreshOrders(); }
    catch (err) { setDetailActionError(err.code === 'INSUFFICIENT_BATCH_STOCK' ? unplacedStockMessage : err.message); }
    finally { setBusy(false); }
  };

  /** UC-091 - Cấp hoặc lấy QR của đơn và tạo tem vận chuyển đầy đủ. */
  const issueLabelForActiveOrder = () => runDetailAction(async () => {
    const response = await orderQrService.getOrderQr(activeOrder.id);
    showLabelInDetail(response.data.order, response.data.qrValue, response.data.qrImageUrl,
      `Đã tạo / lấy tem đơn ${activeOrder.orderCode} và thêm vào danh sách in.`);
  });

  /** UC-091 - Cấp tem (QR + thông tin đơn) theo từng nhóm 100 đơn và giữ lại lỗi riêng của từng đơn. */
  const issueLabelsForSelectedOrders = async () => {
    if (!selectedIds.length) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const results = [];
      for (let start = 0; start < selectedIds.length; start += 100) {
        const response = await orderQrService.issueQrForOrders(selectedIds.slice(start, start + 100));
        results.push(...response.data.results);
      }
      const successful = results.filter((result) => result.qrValue);
      const generated = successful.map((result) =>
        createQrPrintCard(result.order, result.qrValue, result.qrImageUrl));
      setQrCards((current) => Object.assign({}, current,
        ...generated.map((card) => ({ [card.id]: card }))));
      setSelectedIds(results.filter((result) => result.error).map((result) => result.id));
      setMessage(`Đã tạo / lấy ${successful.length} tem trên ${results.length} đơn đã chọn. Tem hiển thị ngay ở danh sách in phía trên.`);
      if (successful.length) focusPrintQueue();
      const failed = results.filter((result) => result.error);
      if (failed.length) setError(`Chưa tạo được tem: ${failed.map((result) => `${result.orderCode || result.id} (${result.error === 'ORDER_ALREADY_PACKED' ? 'đơn đã đóng hàng, lấy tem trong Xem đơn'
          : result.error === 'ORDER_MISSING_WAYBILL' ? 'chưa có mã vận đơn GHN' : result.error})`).join(', ')}`);
      await refreshOrders();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  /** Xác nhận đơn đang mở sau khi giữ hàng thành công, rồi chuẩn bị thẻ QR. */
  const confirmActiveOrder = () => runDetailAction(async () => {
    const response = await orderQrService.confirmOrder(activeOrder.id);
    setActiveOrder(response.data.order);
    if (response.data.qrValue) {
      showLabelInDetail(response.data.order, response.data.qrValue, response.data.qrImageUrl,
        `Đã chốt đơn ${activeOrder.orderCode}, tạo tem và thêm vào danh sách in.`);
    } else setDetailMessage(`Đã chốt đơn ${activeOrder.orderCode}.`);
  });

  /** In một hoặc nhiều tem barcode sản phẩm (Code 128) đã đóng trong đơn hàng. */
  const printUnitBarcodes = (item, barcodes) => {
    setDetailActionError('');
    try {
      const labels = (barcodes || []).map((entry) => ({
        barcode: entry.barcode,
        imageUrl: entry.imageUrl,
        skuCode: item.skuCode,
        productName: item.name,
        color: item.color,
        size: item.size,
      }));
      if (!labels.length) return;
      printProductLabels(labels);
    } catch (err) {
      setDetailActionError(err.message || 'Không thể mở cửa sổ in tem barcode sản phẩm.');
    }
  };

  /** Thu hồi QR trên tem đã in và tạo tem thay thế. */
  const replaceActiveOrderLabel = () => {
    if (!window.confirm('QR trên tem cũ sẽ ngừng hoạt động. Tạo tem mới cho đơn này?')) return;
    runDetailAction(async () => {
      const response = await orderQrService.replaceOrderQr(activeOrder.id);
      showLabelInDetail(response.data.order, response.data.qrValue, response.data.qrImageUrl,
        `Đã thu hồi tem cũ và tạo tem mới cho ${activeOrder.orderCode}. Hãy in lại tem.`);
    });
  };

  return (
    <main className="order-qr-page" style={PAGE_CONTAINER_STYLE}>
      <p className="order-qr-crumb"><Link to="/">Trang chủ</Link><span>/</span>Đơn hàng và tem</p>
      <header className="order-qr-heading"><div><p className="order-qr-eyebrow">QUẢN LÝ ĐƠN HÀNG</p><h1>{canConfirm ? 'Chốt đơn và tạo tem đơn hàng' : 'Xem đơn, tạo và in tem đơn hàng'}</h1></div><div className="order-qr-actions"><span className="order-qr-warehouse">Kho Tổng TP.HCM</span></div></header>
      {error && <div role="alert" style={{ ...panel, color: 'var(--ara-error)', overflowWrap: 'anywhere' }}>
        {error}{error === unplacedStockMessage && <p style={{ margin: '.75rem 0 0' }}>
          <Link to="/warehouse/putaway">Mở danh sách hàng chờ xếp →</Link>
        </p>}
      </div>}
      {message && <div role="status" style={panel}>{message}</div>}
      {cards.length > 0 && <section className="packing-qr-print" ref={printQueueRef} style={{ ...panel, scrollMarginTop: '84px' }}>
        <div className="qr-gallery-toolbar" style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <h2>Tem chờ in ({cards.length})</h2>
          <button className="btn-ara-primary" type="button" onClick={printLabels}>In {cards.length} tem</button>
          <button className="btn-ara-secondary" type="button" onClick={() => {
            if (window.confirm('Bỏ tất cả tem khỏi danh sách in?')) setQrCards({});
          }}>Xóa danh sách in</button>
        </div>
        <div className="order-print-labels">{cards.map((card) => <div className="order-label-slot" key={card.id}>
          <button className="order-label-remove" type="button" aria-label={`Bỏ tem ${card.orderCode} khỏi danh sách in`}
            onClick={() => setQrCards((current) => { const next = { ...current }; delete next[card.id]; return next; })}>×</button>
          <OrderLabel card={card} />
        </div>)}</div>
      </section>}
      <section className="order-qr-card">
        <h2>Danh sách đơn hàng <small>({filteredOrders.length}/{orders.length})</small></h2>
        <div className="order-qr-filters">
          <input aria-label="Tìm đơn hàng" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm theo mã đơn, ID, người nhận hoặc trạng thái" style={{ flex: '1 1 300px', padding: '.7rem', border: '1px solid var(--ara-border)', borderRadius: 6 }} />
          <select aria-label="Lọc theo trạng thái đóng hàng" value={packingFilter} onChange={(event) => {
            setPackingFilter(event.target.value);
            setSelectedIds([]);
          }}
            style={{ padding: '.7rem', border: '1px solid var(--ara-border)', borderRadius: 6 }}>
            <option value="all">Tất cả đơn hàng</option>
            <option value="packed">Đã đóng hàng</option>
            <option value="unpacked">Chưa đóng hàng</option>
          </select>
          <button className="btn-ara-secondary" type="button" disabled={busy || loading} onClick={async () => {
            setBusy(true); setError('');
            try { await refreshOrders(); } catch (err) { setError(err.message); }
            finally { setBusy(false); }
          }}>Tải lại danh sách</button>
          {canIssue && <button className="btn-ara-primary" type="button" disabled={busy || selectedIds.length === 0} onClick={issueLabelsForSelectedOrders}>
            Tạo / lấy tem hàng loạt ({selectedIds.length})
          </button>}
        </div>
        {loading ? <p>Đang tải đơn hàng...</p> : <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 650 }}>
            <thead><tr style={{ textAlign: 'left', borderBottom: '1px solid var(--ara-border)' }}>
              {canIssue && <th style={{ padding: '.7rem' }}><input type="checkbox" aria-label="Chọn tất cả đơn có thể tạo tem đang hiển thị"
                checked={allVisibleSelected} disabled={!eligibleVisibleIds.length || busy}
                onChange={() => setSelectedIds((current) => allVisibleSelected
                  ? current.filter((id) => !eligibleVisibleIds.includes(id))
                  : [...new Set([...current, ...eligibleVisibleIds])])} /></th>}
              <th>Mã đơn</th><th>Người nhận</th><th>Số món</th><th>Trạng thái</th><th>Tem</th><th></th>
            </tr></thead>
            <tbody>{filteredOrders.map((order) => <tr key={order.id} style={{ borderBottom: '1px solid var(--ara-border)' }}>
              {canIssue && <td style={{ padding: '.7rem' }}><input type="checkbox" aria-label={`Chọn đơn ${order.orderCode}`}
                checked={selectedIds.includes(order.id)} disabled={!order.canBulkIssueQr || busy}
                title={!order.waybillCode && order.status !== 'PENDING' ? 'Đơn chưa có mã vận đơn GHN nên chưa tạo / lấy tem được'
                  : order.canIssueQr && !order.canBulkIssueQr ? 'Đơn đã đóng hàng: mở "Xem đơn" để tạo / lấy tem' : undefined}
                onChange={() => setSelectedIds((current) => current.includes(order.id)
                  ? current.filter((id) => id !== order.id) : [...current, order.id])} /></td>}
              <td>{order.orderCode}</td>
              <td>{order.recipientName || '—'}</td><td>{order.itemCount}</td><td><span className={`order-status-badge status-${String(order.status || '').toLowerCase()}`}>{statusLabel(order.status)}</span>{order.canPack && <><br /><small className="order-status-hint order-status-hint-ready">Sẵn sàng đóng</small></>}
                {/* UC-091, UC-093 - Đơn đã giữ hàng nhưng GHN chưa trả mã vận đơn: chưa đóng được */}
                {!order.waybillCode && ['CONFIRMED_RESERVED', 'PICKING'].includes(order.status) && <><br /><small className="order-status-hint order-status-hint-warn">Chưa có mã vận đơn GHN</small></>}</td>
              <td>{order.hasQr ? 'Đã tạo' : 'Chưa tạo'}</td>
              <td><button className="btn-ara-secondary" type="button" disabled={busy} onClick={(event) => selectOrderById(order.id, event)}>Xem đơn</button></td>
            </tr>)}</tbody>
          </table>
          {!filteredOrders.length && <p style={{ padding: '1rem 0' }}>Không có đơn hàng phù hợp.</p>}
        </div>}
        <small>Đơn chờ xác nhận cần được chốt trước khi tạo tem. Đơn đã đóng xong hiển thị “Đã đóng hàng, chờ bàn giao” và không chọn tạo tem hàng loạt được: mở “Xem đơn” rồi bấm “Tạo / lấy tem đơn này” để in tem.</small>
      </section>
      {detailOpen && <div className="order-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeOrderDetail(); }}>
        <section className="order-detail-modal" role="dialog" aria-modal="true" aria-labelledby="order-detail-title" tabIndex={-1} ref={dialogRef}>
          <header className="order-detail-header"><div><h2 id="order-detail-title">Chi tiết đơn {activeOrder ? `#${activeOrder.orderCode}` : ''}</h2>{activeOrder && <span className={`order-detail-status status-${activeOrder.status.toLowerCase()}`}>{statusLabel(activeOrder.status)}</span>}</div><button className="order-detail-close" type="button" aria-label="Đóng chi tiết đơn" onClick={closeOrderDetail}>×</button></header>
          <div className="order-detail-body" aria-live="polite">
            {detailLoading && <p className="order-detail-state">Đang tải chi tiết đơn hàng…</p>}
            {!detailLoading && detailError && <p className="order-detail-error" role="alert">{detailError}</p>}
            {!detailLoading && activeOrder && <>
              {detailActionError && <div role="alert" className="order-detail-error" style={{ overflowWrap: 'anywhere' }}>
                {detailActionError}{detailActionError === unplacedStockMessage && <> <Link to="/warehouse/putaway">Mở danh sách hàng chờ xếp →</Link></>}
              </div>}
              {detailMessage && <p role="status" style={{ margin: '0 0 .75rem', color: 'var(--ara-success, #18794e)', fontWeight: 600 }}>{detailMessage}</p>}
              {detailQr?.id === activeOrder.id && <section className="order-detail-label-preview">
                <div className="order-detail-label-head">
                  <h3>Tem đơn {activeOrder.orderCode}</h3>
                  <small>{detailQr.image ? 'QR trên tem dùng để quét ở màn Đóng hàng; chỉ nhân viên đã đăng nhập mới xem được đơn.' : 'Đơn chưa có mã vận đơn GHN nên chưa cấp được mã QR đóng hàng.'}</small>
                  <div className="order-detail-label-actions">
                    <button className="btn-ara-primary" type="button" onClick={() => { closeOrderDetail(); printLabels(); }}>In tem ({cards.length})</button>
                    {detailQr.image && <a href={detailQr.image} download={`QR-${activeOrder.orderCode}.svg`}>Tải ảnh QR</a>}
                  </div>
                </div>
                <div className="order-label-screen"><OrderLabel card={detailQr} /></div>
              </section>}
              <section className="order-detail-recipient"><h3>Thông tin người nhận</h3><dl><div><dt>Người nhận</dt><dd>{activeOrder.recipient?.name || activeOrder.recipientName || '—'}</dd></div><div><dt>Điện thoại</dt><dd>{activeOrder.recipient?.phone || '—'}</dd></div><div><dt>Địa chỉ</dt><dd>{activeOrder.recipient?.address || '—'}</dd></div></dl>{activeOrder.note && <p className="order-detail-note"><strong>Ghi chú:</strong> {activeOrder.note}</p>}{activeOrder.packagingVideoUrl && <p className="order-detail-note"><strong>Video đóng hàng:</strong> <a href={activeOrder.packagingVideoUrl} target="_blank" rel="noreferrer">Mở video</a></p>}{/* UC-100 - Link video kiểm hàng hoàn, hiển thị giống dòng video đóng hàng */}{activeOrder.returnUnboxingVideoUrl && <p className="order-detail-note"><strong>Video kiểm tra hàng hoàn:</strong> <a href={activeOrder.returnUnboxingVideoUrl} target="_blank" rel="noreferrer">Mở video</a></p>}</section>
              <section className="order-detail-products"><h3>Sản phẩm ({activeOrder.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} chiếc)</h3><div className="order-detail-table-wrap"><table><thead><tr><th>Sản phẩm</th><th>Màu</th><th>Size</th><th>SKU</th><th>Số lượng</th><th>Barcode sản phẩm</th></tr></thead><tbody>{activeOrder.items.map((item, index) => <tr key={`${item.skuId || item.skuCode}-${index}`}><td>{item.name || '—'}</td><td>{item.color || '—'}</td><td>{item.size || '—'}</td><td>{item.skuCode || item.skuId || '—'}</td><td>{item.quantity}</td><td>{item.packedBarcodes?.length > 0 ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{item.packedBarcodes.map((bc) => <div key={bc.barcode} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}><code style={{ fontSize: '0.8rem', fontWeight: 600, color: '#111827' }}>{bc.barcode}</code><button type="button" className="btn-ara-secondary" onClick={() => printUnitBarcodes(item, [bc])} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', fontSize: '0.76rem', minHeight: 28, whiteSpace: 'nowrap' }}><Printer size={13} /> In</button></div>)}{item.packedBarcodes.length > 1 && <button type="button" className="btn-ara-secondary" onClick={() => printUnitBarcodes(item, item.packedBarcodes)} style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', fontSize: '0.76rem', minHeight: 28 }}><Printer size={13} /> In tất cả ({item.packedBarcodes.length})</button>}</div> : <span style={{ color: '#6B7280', fontSize: '0.8rem' }}>Chưa đóng gói</span>}</td></tr>)}</tbody></table></div></section>
              <p className="order-detail-hint">Barcode từng món được nhân viên kho gắn sau khi quét QR đơn.</p>
            </>}
          </div>
          <footer className="order-detail-footer"><button className="btn-ara-secondary" type="button" onClick={closeOrderDetail}>Đóng</button><div className="order-detail-actions">{activeOrder && !activeCanIssue && activeOrder.status !== 'PENDING' && <button className="btn-ara-secondary" type="button" disabled={busy} onClick={queueOrderForPrinting}>Thêm tem vào danh sách in</button>}{canConfirm && activeOrder?.status === 'PENDING' && <button className="btn-ara-primary" type="button" disabled={busy} onClick={confirmActiveOrder}>Chốt đơn và tạo tem</button>}{canIssue && activeCanIssue && <><button className="btn-ara-primary" type="button" disabled={busy} onClick={issueLabelForActiveOrder}>Tạo / lấy tem đơn này</button><button className="btn-ara-secondary" type="button" disabled={busy} onClick={replaceActiveOrderLabel}>Thu hồi và tạo tem mới</button></>}</div></footer>
        </section>
      </div>}
      {cards.length > 0 && createPortal(<div className="order-label-print-root" aria-hidden="true">
        {cards.map((card) => <div className="order-label-page" key={card.id}><OrderLabel card={card} /></div>)}
      </div>, document.body)}
    </main>
  );
}
