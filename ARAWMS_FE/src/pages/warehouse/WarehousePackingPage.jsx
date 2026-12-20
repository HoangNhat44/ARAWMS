/*
 * File: WarehousePackingPage.jsx
 * Author: Duy Anh
 * Date: 2026-10-19
 * Mô tả: UC-092 - Quét đóng gói đơn hàng kèm video: quét QR đơn, quét barcode từng sản phẩm và quay video đóng gói.
 */
import { useEffect, useRef, useState } from 'react';
import { BarcodeFormat, BrowserMultiFormatReader } from '@zxing/browser';
import { extractErrorMessage, toastError } from '../../utils/globalToast';
import { packingSessionService } from '../../services/packingSessionService';
import { savePendingVideo, listPendingVideos, deletePendingVideo, storageEstimate } from '../../services/localPackingVideoQueue';
import { packingVideoUploadManager } from '../../services/packingVideoUploadManager';
import { useStocktakePackingLock } from '../../hooks/useStocktakePackingLock';
import '../../styles/warehousePacking.css';
import { formatOrderMoney as formatMoney, formatShortDateTime as formatDate } from '../../utils/warehouseFormat';
// Khung căn lề chuẩn của trang kho (lấy theo trang Lệnh nhập thành phẩm)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';

const panel = { background: '#fff', border: '1px solid var(--ara-border)', borderRadius: 10, padding: '1.5rem' };
const inputStyle = { flex: '1 1 240px', padding: '0.7rem', border: '1px solid var(--ara-border)', borderRadius: 6 };
// Các hàm định dạng: dung lượng MB, giờ:phút, khung giờ kiểm kê, thông báo khóa do kiểm kê
const formatBytes = (value) => `${(value / 1024 / 1024).toFixed(1)} MB`;
const clock = (value) => new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const stocktakeWindow = (item) => `${new Date(item.scheduledAt).toLocaleDateString('vi-VN')} · ${clock(item.scheduledAt)} – ${clock(item.dueAt)}`;
const stocktakeLockMessage = (item) => `Đang kiểm kê kho thành phẩm (${item.sessionCode}, ${stocktakeWindow(item)}). Chức năng đóng hàng bị khóa đến ${clock(item.dueAt)}. Lần đóng dở đã bị hủy, đơn chưa được tính là đã đóng; hết giờ kiểm kê hãy quét QR và đóng lại từ đầu.`;
// Một dòng thông tin (nhãn - giá trị)
function Detail({ label, value }) {
  if (value == null || value === '') return null;
  return <div><span style={{ color: 'var(--ara-text-muted)' }}>{label}: </span><strong>{value}</strong></div>;
}
/** Tạo id ngẫu nhiên cho trạm đóng gói hoặc khóa thử lại của một lần ghi hình. */
const createRandomPackingId = (prefix) => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
};
/** Giải thích vì sao đơn hiện tại chưa thể đóng khi chưa quét đủ mọi sản phẩm. */
const incompleteScanMessage = (session) => {
  const scanned = session.items.reduce((sum, item) => sum + item.scanned, 0);
  const total = session.items.reduce((sum, item) => sum + item.quantity, 0);
  return `Đơn hiện tại mới quét ${scanned}/${total} sản phẩm. Quét đủ trước khi chuyển đơn, hoặc bấm "Kết thúc" để bỏ lần đóng hàng này.`;
};
const reasons = {
  CLOUDINARY_AUTH_FAILED: 'Cloudinary từ chối API Key hoặc API Secret. Hãy kiểm tra lại bộ khóa của đúng Cloud name trong backend.',
  BARCODE_NOT_FOUND: 'Barcode chưa có trong danh mục vật phẩm.',
  UNIT_UNAVAILABLE: 'Vật phẩm đã được đóng/xuất hoặc không còn trong kho.',
  BARCODE_ALREADY_SCANNED: 'Vật phẩm này đã được quét trong đơn.',
  BARCODE_ALREADY_ASSIGNED: 'Vật phẩm đã được gắn với đơn này.',
  BARCODE_NOT_SCANNED: 'Barcode này không còn trong danh sách đã quét của đơn.',
  BARCODE_REMOVED: 'Barcode này đã được gỡ khỏi lần đóng hàng.',
  BARCODE_ALLOCATION_MISSING: 'Không tìm thấy liên kết của barcode với đơn. Hãy tải lại phiên trước khi sửa.',
  BARCODE_ASSIGNED_OTHER_ORDER: 'Vật phẩm này đã được quét cho đơn khác.',
  ITEM_NOT_IN_ORDER: 'Mẫu/màu/size trên tem không có trong đơn hàng này.',
  QTY_EXCEEDED: 'Đơn đã đủ số lượng của biến thể này.',
  ORDER_LOCKED: 'Đơn đang được xử lý ở bàn kho khác.',
  STATION_BUSY: 'Bàn này đang giữ một đơn khác. Hãy kết thúc đơn hiện tại trước.',
  LEASE_EXPIRED: 'Phiên tại bàn đã hết hạn. Quét lại QR để tiếp tục.',
  STOCKTAKE_LOCK: 'Kho thành phẩm đang kiểm kê nên chức năng đóng hàng tạm khóa. Lần đóng dở (nếu có) đã bị hủy, đơn vẫn chưa đóng; hết giờ kiểm kê hãy quét QR và đóng lại từ đầu.',
  PACKING_RESTARTED_AFTER_STOCKTAKE: 'Lần đóng này bị gián đoạn bởi kiểm kê kho nên không được ghi nhận. Hãy quét lại QR đơn và đóng lại từ đầu.',
  ORDER_CHANGED: 'Nội dung đơn đã thay đổi. Cần đối soát lại trước khi quét tiếp.',
  ORDER_NOT_PACKABLE: 'Đơn chưa được phân bổ đủ lô và vị trí kho để đóng hàng.',
  // UC-092, UC-093 - Đơn giao hàng chưa có mã vận đơn GHN thì không được đóng hàng
  ORDER_MISSING_WAYBILL: 'Đơn chưa có mã vận đơn GHN. Hãy tạo / đồng bộ vận đơn trước khi đóng hàng.',
  SCAN_INCOMPLETE: 'Chưa quét đủ hàng của đơn. Hãy kiểm tra lại phiên đóng hàng.',
  UNIT_NOT_RESERVED: 'Tem hàng chưa gắn với lô hàng trong kho.',
  UNIT_NOT_ON_SHELF: 'Sản phẩm này chưa được xếp lên kệ (còn ở khu chờ xếp).',
  UNIT_RESERVED_OTHER_ORDER: 'Hàng ở kệ này đã được giữ hết cho đơn khác. Hãy lấy cây cùng mẫu ở kệ khác.',
  BATCH_STOCK_CHANGED: 'Tồn hoặc số giữ chỗ của lô đã thay đổi. Hãy báo quản lý kho đối soát.',
  SKU_STOCK_CHANGED: 'Tồn hoặc số giữ chỗ của SKU đã thay đổi. Hãy báo quản lý kho đối soát.',
  LOCATION_STOCK_CHANGED: 'Số lượng tại vị trí kho chưa khớp với lô. Hãy báo quản lý kho đối soát.',
  SCAN_CLOSED: 'Đơn đã đủ hàng; không nhận thêm barcode.',
  CLOUDINARY_NOT_CONFIGURED: 'Chưa cấu hình Cloudinary trên backend. Video vẫn chờ tải lên trên thiết bị này.',
  VIDEO_TOO_LARGE: 'Video vượt giới hạn 512 MB. Cần quay đoạn ngắn hơn.',
  LOCAL_STORAGE_FULL: 'Thiết bị không đủ dung lượng để lưu video an toàn. Hãy báo quản lý trước khi quay tiếp.',
  OPFS_UNAVAILABLE: 'Trình duyệt này không hỗ trợ lưu video tạm bằng OPFS.',
  AUTH_REQUIRED: 'Phiên đăng nhập hết hạn. Hãy đăng nhập lại rồi thử upload video.',
};

/** Gom các lý do quét bị từ chối để nhân viên thấy ngay mã không dùng được hay là sai hàng. */
const usedOrInvalid = new Set(['BARCODE_NOT_FOUND', 'UNIT_UNAVAILABLE', 'BARCODE_ALREADY_SCANNED',
  'BARCODE_ALREADY_ASSIGNED', 'BARCODE_ASSIGNED_OTHER_ORDER', 'BARCODE_REMOVED', 'INVALID_BARCODE',
  'UNIT_NOT_RESERVED', 'UNIT_NOT_ON_SHELF', 'UNIT_RESERVED_OTHER_ORDER']);
const wrongItem = new Set(['ITEM_NOT_IN_ORDER', 'QTY_EXCEEDED']);
// Thông báo lỗi cụ thể theo lý do quét bị từ chối
const scanRejectMessage = (reason, barcode) => {
  const detail = reasons[reason] || reason;
  if (wrongItem.has(reason)) return `Barcode sai mẫu (${barcode}): ${detail} Không nhận barcode này.`;
  if (usedOrInvalid.has(reason)) return `Barcode không hợp lệ (${barcode}): ${detail} Không nhận barcode này.`;
  return `Không nhận barcode ${barcode}: ${detail}`;
};

/** Hiển thị tiến độ tải video, dung lượng lưu trên máy và các lỗi cần xử lý. */
function VideoUploadStatusPanel({ queue }) {
  const jobs = queue.jobs;
  const active = jobs.filter((job) => job.status !== 'COMPLETED');
  const counts = Object.fromEntries(['UPLOADING', 'QUEUED', 'FAILED', 'SYNC_PENDING', 'COMPLETED']
    .map((status) => [status, jobs.filter((job) => job.status === status).length]));
  const needsSupport = active.filter((job) => job.autoRetry === false).length;
  const waiting = active.filter((job) => job.autoRetry !== false &&
    ['QUEUED', 'FAILED', 'SYNC_PENDING'].includes(job.status)).length;
  const remaining = queue.quota ? queue.quota - queue.usage : null;
  return <section style={panel}>
    <h2>Trạng thái lưu video</h2>
    <p>Mạng: {queue.online ? 'Đang kết nối' : 'Mất kết nối'} · Đang tải: {counts.UPLOADING} · Đang chờ: {waiting} · Cần hỗ trợ: {needsSupport} · Đã lưu: {counts.COMPLETED}</p>
    <p>Video còn trên thiết bị: {formatBytes(active.reduce((sum, job) => sum + (job.fileSize || 0), 0))} · Dung lượng đã dùng: {formatBytes(queue.usage)}{queue.quota ? ` / ${formatBytes(queue.quota)}` : ''}</p>
    {remaining !== null && remaining < 250 * 1024 * 1024 && <p role="alert" style={{ color: 'var(--ara-error)' }}>Thiết bị sắp đầy. Hãy báo quản lý trước khi quay thêm.</p>}
    {!!active.length && <p>Video đang chờ được giữ trên thiết bị này. Giữ nguyên dữ liệu website; khi có mạng, hệ thống sẽ tự tải tiếp.</p>}
    {queue.error && <p role="alert" style={{ color: 'var(--ara-error)' }}>{queue.error}</p>}
    {active.map((job) => <div key={job.recordingId} style={{ borderTop: '1px solid var(--ara-border)', paddingTop: '.65rem', marginTop: '.65rem', overflowWrap: 'anywhere' }}>
      <strong>{job.orderId}</strong> · {formatBytes(job.fileSize || 0)} · {job.autoRetry === false ? 'Cần hỗ trợ' : job.status === 'UPLOADING' ? 'Đang tải' : job.status === 'SYNC_PENDING' ? 'Đang xác nhận lưu' : 'Đang chờ tải'} {job.status === 'UPLOADING' ? `· ${job.progress || 0}%${job.progress === 99 ? ' (đang xác nhận lưu)' : ''}` : ''}
      {job.status === 'UPLOADING' && <progress value={job.progress || 0} max="100" style={{ display: 'block', width: '100%' }} />}
      <div>Quay lúc {formatDate(job.createdAt)}{job.nextRetryAt ? ` · hệ thống sẽ thử lại ${formatDate(job.nextRetryAt)}` : ''}</div>
      {job.lastError && <div role="alert" style={{ color: 'var(--ara-error)' }}>{reasons[job.lastError] || job.lastError}</div>}
      {job.autoRetry === false && <div role="alert" style={{ color: 'var(--ara-error)' }}>Video vẫn ở thiết bị. Hãy báo quản lý để kiểm tra.
        {/* Sau khi quản lý đối chiếu lại tồn kho, có thể gửi lại cùng video mà không cần quay lại. */}
        <button type="button" className="btn-ara-secondary" style={{ marginLeft: '.5rem' }}
          onClick={() => packingVideoUploadManager.retry(job.recordingId)}>Thử lưu lại</button></div>}
    </div>)}
  </section>;
}

// Giữ id trạm cố định trong tab này để backend nhận diện quyền giữ phiên của một trạm.
const stationId = (() => {
  const saved = sessionStorage.getItem('arawms_packing_station_id');
  if (saved) return saved;
  const id = createRandomPackingId('station');
  sessionStorage.setItem('arawms_packing_station_id', id);
  return id;
})();

/** UC-092 - Chạy toàn bộ quy trình tại trạm: quét QR đơn, quét từng sản phẩm và quay video.
 * Giữ tiến độ tải và trạng thái phiên khi video phải gửi lại. */
export default function WarehousePackingPage() {
  const [qrInput, setQrInput] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [order, setOrder] = useState(null);
  const [session, setSession] = useState(null);
  const [message, setMessage] = useState('');
  const [scanNotice, setScanNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cameraMode, setCameraMode] = useState(null);
  const [recording, setRecording] = useState(false);
  const [queue, setQueue] = useState(packingVideoUploadManager.snapshot);
  const [playbackUrl, setPlaybackUrl] = useState('');
  const videoRef = useRef(null);
  const recorderRef = useRef(null);
  const playbackUrlRef = useRef('');
  const controlsRef = useRef(null);
  const cameraRequestRef = useRef(0);
  const pendingScanRef = useRef(null);
  const sessionRef = useRef(null);
  const currentQrRef = useRef('');
  const busyRef = useRef(false);
  const lastCameraValueRef = useRef({ value: '', at: 0 });
  const removedCameraBarcodeRef = useRef('');
  const noticeTimerRef = useRef(null);
  // Lịch kiểm kê kho thành phẩm: báo trước và khóa đóng hàng đúng giờ.
  const { active: stocktakeLock, upcoming: upcomingStocktake, now } = useStocktakePackingLock();
  const stocktakeLockRef = useRef(null);
  stocktakeLockRef.current = stocktakeLock;
  /** Chặn thao tác khi đang trong khung giờ kiểm kê; trả về true nếu đã chặn. */
  const blockedByStocktake = () => {
    if (!stocktakeLockRef.current) return false;
    setError(stocktakeLockMessage(stocktakeLockRef.current));
    return true;
  };

  // Đăng ký hàng đợi tải lên dùng chung để tiến độ hiển thị trên màn hình này.
  useEffect(() => packingVideoUploadManager.subscribe(setQueue), []);

  /** Hiển thị nhanh kết quả một lượt quét mà không thay thế các lỗi đang hiển thị. */
  const showScanNotice = (value) => {
    clearTimeout(noticeTimerRef.current);
    setScanNotice(value);
    noticeTimerRef.current = setTimeout(() => setScanNotice(''), 3000);
  };

  /** Dừng quét QR / barcode và hủy các yêu cầu camera đang chờ. */
  const stopCamera = () => {
    cameraRequestRef.current += 1;
    controlsRef.current?.stop();
    controlsRef.current = null;
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks?.().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setCameraMode(null);
  };

  // Giữ video đang quay trong hàng đợi cục bộ khi rời trang.
  useEffect(() => () => {
    cameraRequestRef.current += 1;
    const active = recorderRef.current;
    if (active && sessionRef.current) {
      const sessionId = sessionRef.current.id;
      const orderId = sessionRef.current.orderId;
      if (active.recorder.state === 'recording') active.recorder.stop();
      active.done.then(async ({ blob, durationMs }) => {
        if (blob.size) await savePendingVideo({
          sessionId, orderId, recordingId: active.recordingId, blob, durationMs,
        });
        await packingVideoUploadManager.refresh();
      }).catch((err) => toastError(extractErrorMessage(err, 'Không thể lưu video đóng gói khi rời trang.')))
        .finally(() => controlsRef.current?.stop());
    } else {
      controlsRef.current?.stop();
    }
    if (playbackUrlRef.current) URL.revokeObjectURL(playbackUrlRef.current);
    clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    /** Cảnh báo trước khi rời trang khi máy quay cục bộ vẫn đang ghi. */
    const warnBeforeLeaving = (event) => {
      if (recorderRef.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, []);

  /** UC-092 - Bắt đầu quay luồng camera hiện tại; việc lưu trữ thực hiện khi dừng quay. */
  const startRecording = async () => {
    if (!window.indexedDB) throw new Error('Trình duyệt này cần IndexedDB để lưu video an toàn.');
    const { usage, quota } = await storageEstimate();
    if (quota && quota - usage < 100 * 1024 * 1024) throw new Error('LOCAL_STORAGE_FULL');
    const stream = videoRef.current?.srcObject;
    if (!(stream instanceof MediaStream) || !stream.getVideoTracks().some((track) => track.readyState === 'live')) {
      throw new Error('Cần mở camera trước khi quét QR để quay video.');
    }
    if (!window.MediaRecorder) throw new Error('Trình duyệt này không hỗ trợ quay video.');
    const mimeType = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']
      .find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('Thiết bị không hỗ trợ định dạng video phù hợp.');
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000 });
    const chunks = [];
    const startedAt = performance.now();
    const done = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = (event) => reject(event.error || new Error('Camera ngừng quay đột ngột.'));
      recorder.onstop = () => {
        setRecording(false);
        resolve({
          blob: new Blob(chunks, { type: mimeType.split(';')[0] }),
          durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
        });
      };
    });
    recorder.start(2000);
    recorderRef.current = { recorder, done, recordingId: createRandomPackingId('recording') };
    setRecording(true);
  };

  /** UC-092 - Dừng quay và đưa video vào hàng đợi (lưu ở OPFS và IndexedDB). */
  const stopRecordingAndQueueVideo = async (activeSession) => {
    const active = recorderRef.current;
    if (!active) throw new Error('Video của đơn chưa được quay.');
    if (active.recorder.state === 'recording') active.recorder.stop();
    const { blob, durationMs } = await active.done;
    setRecording(false);
    if (!blob.size) throw new Error('Video vừa quay không có dữ liệu.');
    await savePendingVideo({ sessionId: activeSession.id, orderId: activeSession.orderId,
      recordingId: active.recordingId, blob, durationMs });
    recorderRef.current = null;
    await packingVideoUploadManager.refresh();
    packingVideoUploadManager.pump();
  };

  /** Tải video đã lưu (có kiểm tra quyền) để xem lại. */
  const viewSavedVideo = async () => {
    if (!session) return;
    setError('');
    try {
      const blob = await packingSessionService.getSavedRecording(session.id);
      if (playbackUrlRef.current) URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = URL.createObjectURL(blob);
      setPlaybackUrl(playbackUrlRef.current);
    } catch (err) { setError(`Không xem được video: ${err.message}`); }
  };

  // Gia hạn quyền giữ phiên của trạm mỗi phút khi phiên đóng gói đang mở.
  useEffect(() => {
    if (!session) return undefined;
    const timer = setInterval(async () => {
      try {
        const response = await packingSessionService.renewSessionLease(session.id, stationId, session.leaseVersion);
        if (!busyRef.current) {
          sessionRef.current = response.data.session;
          setSession(response.data.session);
        }
      } catch (err) {
        setError(`Phiên soạn hàng cần mở lại: ${err.message}`);
        stopCamera();
        sessionRef.current = null;
        setSession(null);
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [session?.id, session?.leaseVersion]);

  /** Hoàn tất video hiện tại trước khi mở đơn tiếp theo vừa quét. */
  const openPackingOrderFromQr = async (value) => {
    if (busyRef.current) return;
    if (blockedByStocktake()) return;
    const qrValue = value.trim();
    if (sessionRef.current && qrValue === currentQrRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setMessage('');
    let newlyPreparedSession = null;
    try {
      if (!(videoRef.current?.srcObject instanceof MediaStream)) {
        throw new Error('Hãy mở camera trước để quay video cho đơn.');
      }
      if (sessionRef.current) {
        // Kiểm tra QR đơn tiếp theo trước khi kết thúc video hiện tại.
        const nextOrder = await packingSessionService.resolveOrderQr(qrValue);
        if (nextOrder.data.order.id === sessionRef.current.orderId) {
          setMessage('QR này thuộc đơn đang quay. Tiếp tục quay và quét QR đơn khác khi hoàn tất.');
          return;
        }
        const previous = sessionRef.current;
        // Video của đơn chưa quét đủ sẽ bị máy chủ từ chối (SCAN_INCOMPLETE) và chặn việc đóng lại.
        if (recorderRef.current && previous.state !== 'READY_TO_RECORD') throw new Error(incompleteScanMessage(previous));
        const queued = (await listPendingVideos()).some((job) => job.sessionId === previous.id && job.status !== 'COMPLETED');
        if (recorderRef.current) await stopRecordingAndQueueVideo(previous);
        else if (!previous.video && !queued) throw new Error('Đơn hiện tại chưa có video để lưu.');
        await packingSessionService.releaseSession(previous.id, stationId, previous.leaseVersion);
        sessionRef.current = null;
        setSession(null); setOrder(null);
      }
      const response = await packingSessionService.openSession(qrValue, stationId);
      newlyPreparedSession = response.data.session;
      setOrder(response.data.order);
      sessionRef.current = response.data.session;
      setSession(response.data.session);
      setQrInput(qrValue);
      currentQrRef.current = qrValue;
      removedCameraBarcodeRef.current = '';
      setBarcodeInput('');
      // Lần đóng bị hủy do kiểm kê: bỏ video cũ còn trên máy để quay lại từ đầu.
      const STOCKTAKE_DROPPED = ['STOCKTAKE_LOCK', 'PACKING_RESTARTED_AFTER_STOCKTAKE'];
      const jobsForOrder = (await listPendingVideos()).filter((job) => job.sessionId === response.data.session.id && job.status !== 'COMPLETED');
      for (const job of jobsForOrder) {
        if (response.data.restartedAfterStocktake || STOCKTAKE_DROPPED.includes(job.lastError)) await deletePendingVideo(job).catch(() => {});
      }
      const queuedForOrder = (await listPendingVideos()).some((job) => job.sessionId === response.data.session.id && job.status !== 'COMPLETED');
      if (!response.data.session.video && !queuedForOrder) await startRecording();
      else if (queuedForOrder) setMessage('Video của đơn này đang chờ tải lên Cloudinary.');
      if (response.data.restartedAfterStocktake) setMessage('Lần đóng trước bị hủy do kiểm kê kho, đơn chưa được đóng. Hãy quét lại toàn bộ sản phẩm.');
      showScanNotice(`✓ Đã quét QR đơn ${response.data.order.orderCode}`);
    } catch (err) {
      if (newlyPreparedSession && !recorderRef.current && !newlyPreparedSession.video) {
        await packingSessionService.releaseSession(newlyPreparedSession.id, stationId, newlyPreparedSession.leaseVersion).catch(() => {});
        sessionRef.current = null;
        currentQrRef.current = '';
        setSession(null); setOrder(null); setQrInput('');
      }
      setError(reasons[err.code] || reasons[err.message] || err.message);
    }
    finally { busyRef.current = false; setBusy(false); }
  };

  /** UC-092 - Gửi một barcode sản phẩm để máy chủ kiểm tra với SKU của đơn và lượt lấy FIFO.
   * Lượt quét hợp lệ cập nhật tiến độ; lượt bị từ chối hiển thị đúng quy tắc bị vi phạm.
   */
  const scanBarcode = async (value) => {
    const activeSession = sessionRef.current;
    if (!activeSession || busyRef.current) return;
    if (blockedByStocktake()) return;
    busyRef.current = true;
    const barcode = value.trim();
    const clientEventId = pendingScanRef.current?.barcode === barcode
      ? pendingScanRef.current.id : createRandomPackingId('event');
    pendingScanRef.current = { barcode, id: clientEventId };
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await packingSessionService.scanProductBarcode(activeSession.id, {
        stationId, leaseVersion: activeSession.leaseVersion, clientEventId, barcode,
      });
      sessionRef.current = response.data.session;
      setSession(response.data.session);
      setBarcodeInput('');
      pendingScanRef.current = null;
      if (response.data.result === 'ACCEPTED') {
        showScanNotice(`✓ Đã quét barcode ${barcode}`);
      } else {
        // Lượt quét bị từ chối là lỗi (màu đỏ), không bao giờ là thông báo màu xanh.
        setError(scanRejectMessage(response.data.reason, barcode));
      }
    } catch (err) {
      setError(err.code === 'INVALID_BARCODE'
        ? `Barcode không hợp lệ (${barcode}): sai định dạng, chỉ gồm chữ, số, "-" hoặc "_". Không nhận barcode này.`
        : reasons[err.code] || err.message);
    }
    finally { busyRef.current = false; setBusy(false); }
  };

  /** Gỡ một sản phẩm đã quét trong lúc quay để thay bằng sản phẩm khác. */
  const removeScannedBarcode = async (barcode) => {
    const activeSession = sessionRef.current;
    if (!activeSession || !recording || busyRef.current) return;
    if (!window.confirm(`Gỡ barcode ${barcode} khỏi đơn này?`)) return;
    busyRef.current = true;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await packingSessionService.removeScannedBarcode(activeSession.id, {
        stationId, leaseVersion: activeSession.leaseVersion, barcode,
      });
      sessionRef.current = response.data.session;
      setSession(response.data.session);
      pendingScanRef.current = null;
      removedCameraBarcodeRef.current = barcode;
      setMessage(`Đã gỡ barcode ${barcode}. Có thể quét barcode khác để thay thế.`);
    } catch (err) { setError(reasons[err.code] || err.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  /** Đưa video vào hàng đợi trước khi nhả quyền giữ phiên của trạm. */
  const saveVideoAndReleaseOrder = async () => {
    if (!session) return;
    if (blockedByStocktake()) return;
    if (recorderRef.current && session.state !== 'READY_TO_RECORD') {
      setError(incompleteScanMessage(session));
      return;
    }
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      if (recorderRef.current) await stopRecordingAndQueueVideo(session);
      await packingSessionService.releaseSession(session.id, stationId, session.leaseVersion);
      sessionRef.current = null;
      setSession(null); setOrder(null); setQrInput(''); setBarcodeInput('');
      currentQrRef.current = '';
      setMessage('Đã kết thúc video và đưa vào hàng chờ lưu. Có thể quét QR đơn tiếp theo.');
    } catch (err) { setError(err.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  /** Chỉ hủy lượt đóng gói hiện tại khi không có video nào đang chờ tải lên. */
  const discardCurrentPackingAttempt = async () => {
    const activeSession = sessionRef.current;
    if (!activeSession || !recorderRef.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setMessage('');
    try {
      const queued = (await listPendingVideos()).some((job) => job.sessionId === activeSession.id && job.status !== 'COMPLETED');
      if (queued) throw new Error('Đơn này đã có video trong hàng chờ. Hãy xử lý video đó trước khi kết thúc lần đóng hàng.');
      const active = recorderRef.current;
      if (active.recorder.state === 'recording') active.recorder.stop();
      await active.done;
      await packingSessionService.discardAttempt(activeSession.id, stationId, activeSession.leaseVersion);
      recorderRef.current = null;
      pendingScanRef.current = null;
      sessionRef.current = null;
      currentQrRef.current = '';
      setSession(null); setOrder(null); setQrInput(''); setBarcodeInput('');
      setMessage('Đã kết thúc và bỏ video lần này. Đơn chưa được tính là đã đóng hàng; có thể quét QR để đóng lại.');
    } catch (err) { setError(reasons[err.code] || err.message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  /** Đến giờ kiểm kê: dừng quay, bỏ video và kết quả quét của lần đóng dở, đóng phiên tại bàn.
   * Backend cũng hủy lần đóng này ở lần gọi kế tiếp; ở đây làm ngay để nhân viên thấy đơn phải đóng lại. */
  const abortPackingForStocktake = async (lock) => {
    const activeSession = sessionRef.current;
    const active = recorderRef.current;
    recorderRef.current = null;
    pendingScanRef.current = null;
    if (active) {
      try { if (active.recorder.state === 'recording') active.recorder.stop(); await active.done; } catch { /* video bị bỏ */ }
    }
    setRecording(false);
    stopCamera();
    if (activeSession && !activeSession.video) {
      await packingSessionService.discardAttempt(activeSession.id, stationId, activeSession.leaseVersion).catch(() => {});
      await packingSessionService.releaseSession(activeSession.id, stationId, activeSession.leaseVersion).catch(() => {});
    }
    sessionRef.current = null;
    currentQrRef.current = '';
    setSession(null); setOrder(null); setQrInput(''); setBarcodeInput('');
    setMessage('');
    setError(activeSession && !activeSession.video
      ? `Đơn ${order?.orderCode ? `${order.orderCode} ` : ''}đang đóng dở đã bị hủy do bắt đầu kiểm kê. ${stocktakeLockMessage(lock)}`
      : stocktakeLockMessage(lock));
  };

  useEffect(() => {
    if (!stocktakeLock) return;
    abortPackingForStocktake(stocktakeLock);
    // Chỉ chạy khi một phiên kiểm kê mới bắt đầu khóa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocktakeLock?._id]);

  /** Bắt đầu quét QR và Code 128, bỏ qua các lượt đọc trùng liên tiếp. */
  const startCamera = async () => {
    setError('');
    navigator.storage?.persist?.().catch(() => {});
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera cần HTTPS hoặc localhost và quyền truy cập thiết bị.');
      return;
    }
    if (cameraMode) return;
    const requestId = ++cameraRequestRef.current;
    setCameraMode('ACTIVE');
    try {
      if (requestId !== cameraRequestRef.current) return;
      const videoEl = videoRef.current;
      if (!videoEl) throw new Error('Không tìm thấy khung hiển thị camera.');
      videoEl.setAttribute('playsinline', 'true');
      videoEl.setAttribute('webkit-playsinline', 'true');
      videoEl.setAttribute('autoplay', 'true');
      videoEl.muted = true;
      const reader = new BrowserMultiFormatReader();
      reader.possibleFormats = [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128];
      const onDecode = (result) => {
        if (!result || requestId !== cameraRequestRef.current) return;
        const value = result.getText();
        if (busyRef.current) return;
        if (value === removedCameraBarcodeRef.current) return;
        removedCameraBarcodeRef.current = '';
        const now = Date.now();
        if (lastCameraValueRef.current.value === value && now - lastCameraValueRef.current.at < 2000) return;
        lastCameraValueRef.current = { value, at: now };
        if (value.startsWith('PACK:v1:')) openPackingOrderFromQr(value);
        else if (sessionRef.current?.state === 'SCANNING' && !value.startsWith('PACK:v1:')) scanBarcode(value);
      };
      const attempts = [
        { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false },
      ];
      let controls;
      let lastError;
      for (const constraints of attempts) {
        if (requestId !== cameraRequestRef.current) return;
        try {
          controls = await reader.decodeFromConstraints(constraints, videoEl, onDecode);
          break;
        } catch (err) {
          lastError = err;
          if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') throw err;
        }
      }
      if (!controls) throw lastError || new Error('Không thể khởi tạo camera.');
      if (requestId !== cameraRequestRef.current) controls.stop();
      else controlsRef.current = controls;
    } catch (err) {
      if (requestId !== cameraRequestRef.current) return;
      stopCamera();
      setError(`Không mở được camera: ${err.message}`);
    }
  };

  return (
    <main className="packing-page" style={PAGE_CONTAINER_STYLE}>
      <p className="packing-crumb">Trang chủ <span>/</span> Đóng hàng</p>
      <header className="packing-heading"><div><h1>Đóng hàng</h1></div><div className="packing-heading-actions"><span className="packing-warehouse">Kho Tổng TP.HCM</span><span className={`packing-network ${queue.online ? 'is-online' : 'is-offline'}`}>{queue.online ? 'Đang kết nối' : 'Mất kết nối'}</span></div></header>
      <ol className="packing-steps"><li className="is-current">1 <span>Quét QR đơn</span></li><li className={session ? 'is-current' : ''}>2 <span>Quét đủ từng chiếc</span></li><li className={recording ? 'is-current' : ''}>3 <span>Quay video</span></li><li className={session?.video ? 'is-current' : ''}>4 <span>Lưu và chờ tải</span></li></ol>
      {stocktakeLock && <div role="alert" className="packing-stocktake-banner is-active">
        <strong>Đang kiểm kê {stocktakeLock.sessionCode} · {stocktakeWindow(stocktakeLock)}</strong>
        <span>Chức năng đóng hàng bị khóa đến {clock(stocktakeLock.dueAt)}. Đơn đang đóng dở lúc bắt đầu kiểm kê không được ghi nhận và phải đóng lại từ đầu sau giờ kiểm kê. Bàn giao đơn đã đóng cho đơn vị vận chuyển vẫn thực hiện bình thường.</span>
      </div>}
      {!stocktakeLock && upcomingStocktake && <div role="status" className="packing-stocktake-banner">
        <strong>Lịch kiểm kê {upcomingStocktake.sessionCode} · {stocktakeWindow(upcomingStocktake)}
          {new Date(upcomingStocktake.scheduledAt).getTime() - now <= 60 * 60_000 && ` · còn ${Math.max(1, Math.ceil((new Date(upcomingStocktake.scheduledAt).getTime() - now) / 60_000))} phút`}</strong>
        <span>Đến {clock(upcomingStocktake.scheduledAt)} chức năng đóng hàng sẽ bị khóa. Đơn nào chưa lưu video trước giờ đó sẽ bị hủy kết quả và phải đóng lại sau khi kiểm kê xong. Bàn giao đơn vẫn thực hiện bình thường.</span>
      </div>}
      {scanNotice && <div role="status" className="packing-scan-notice">{scanNotice}</div>}
      {error && <div role="alert" style={{ ...panel, color: 'var(--ara-error)' }}>{error}</div>}
      {message && <div role="status" style={{ ...panel, color: 'var(--ara-success)' }}>{message}</div>}
      <VideoUploadStatusPanel queue={queue} />
      {order && <section className="packing-order-ribbon"><strong>{order.orderCode}</strong><span>{order.recipientName || order.recipient?.name || 'Chưa có người nhận'}</span><span className="packing-order-status">{order.status}</span>{session && <span>{session.items.reduce((sum, item) => sum + item.scanned, 0)}/{session.items.reduce((sum, item) => sum + item.quantity, 0)} chiếc đã quét</span>}</section>}
      <div className="packing-grid">
      <section className="packing-camera-card">
        <div className="packing-camera-top"><div><h2>Camera đóng hàng</h2><p>{recording ? 'Đang quay. Quét QR tiếp theo để chuyển đơn.' : session ? 'Đơn đang mở. Quét QR tiếp theo để chuyển đơn.' : 'Đưa QR đơn hàng vào khung hình hoặc nhập mã bên dưới.'}</p></div><button className="btn-ara-secondary" type="button" disabled={recording || !!recorderRef.current || busy || (!!stocktakeLock && !cameraMode)} onClick={() => cameraMode ? stopCamera() : startCamera()}>{cameraMode ? 'Tắt camera' : 'Mở camera'}</button></div>
        <div className="packing-camera-frame"><video ref={videoRef} autoPlay playsInline muted style={{ display: cameraMode ? 'block' : 'none' }} />{!cameraMode && <div className="packing-camera-empty"><span className="packing-camera-icon">⌗</span><h3>{session ? 'Đơn đang mở' : 'Quét QR để bắt đầu'}</h3><p>Camera chỉ mở sau khi bạn cấp quyền. Có thể dùng máy quét cầm tay ở bên dưới.</p></div>}{recording && <span role="status" className="packing-recording-badge">● ĐANG QUAY</span>}</div>
        <p className="packing-camera-caption">{cameraMode ? 'Đưa QR đơn hoặc barcode vào khung camera.' : 'Camera chưa mở · có thể nhập mã bằng máy quét bàn phím.'}</p>
        <form className="packing-scan-form" onSubmit={(event) => { event.preventDefault(); openPackingOrderFromQr(qrInput); }}>
          <label htmlFor="packing-order-qr">QR đơn hàng</label><div className="packing-scan-row"><input id="packing-order-qr" aria-label="QR đơn hàng" value={qrInput} onChange={(event) => setQrInput(event.target.value)} required disabled={!!stocktakeLock} placeholder={stocktakeLock ? 'Đóng hàng đang khóa do kiểm kê kho' : 'Quét hoặc nhập nội dung QR đơn…'} /><button className="btn-ara-primary" type="submit" disabled={busy || !!stocktakeLock}>Mở đơn</button></div>
        </form>
      </section>
      <aside className="packing-products-card">
      {!order && <><h2>Sản phẩm cần đóng</h2><p className="packing-hint">Quét QR đơn đã chốt để xem danh sách SKU và số lượng cần đối soát.</p></>}
      {order && <>
        <h2>Sản phẩm cần đóng</h2><p className="packing-order-code">Đơn {order.orderCode} · {order.status}</p>
        <div className="packing-detail-grid">
          <Detail label="Mã đơn" value={order.orderCode} />
          <Detail label="Trạng thái" value={order.status} />
          <Detail label="Kênh bán" value={order.channel} />
          <Detail label="Mã đơn sàn" value={order.externalOrderNo} />
          <Detail label="Ngày tạo" value={order.createdAt && formatDate(order.createdAt)} />
          <Detail label="Ngày chốt" value={order.confirmedAt && formatDate(order.confirmedAt)} />
          <Detail label="Trạng thái đóng hàng" value={order.packingStatus} />
        </div>
        {order.customer && <><h3>Khách hàng</h3><div className="packing-detail-grid">
          <Detail label="Mã khách" value={order.customer.code} />
          <Detail label="Tên" value={order.customer.name} />
          <Detail label="Điện thoại" value={order.customer.phone} />
        </div></>}
        {order.recipient && <><h3>Người nhận</h3><div className="packing-detail-grid">
          <Detail label="Tên" value={order.recipient.name} />
          <Detail label="Điện thoại" value={order.recipient.phone} />
          <Detail label="Địa chỉ" value={order.recipient.address} />
        </div></>}
        {order.shipping && <><h3>Vận chuyển</h3><div className="packing-detail-grid">
          <Detail label="Đơn vị" value={order.shipping.carrierName} />
          <Detail label="Mã vận chuyển" value={order.shipping.carrierCode} />
          <Detail label="Phí khách trả" value={order.shipping.feeCustomer != null && formatMoney(order.shipping.feeCustomer)} />
        </div></>}
        {(order.paymentMethod || order.paymentStatus || order.amounts) && <><h3>Thanh toán</h3><div className="packing-detail-grid">
          <Detail label="Phương thức" value={order.paymentMethod} />
          <Detail label="Trạng thái" value={order.paymentStatus} />
          <Detail label="Tiền hàng" value={order.amounts?.subtotal != null && formatMoney(order.amounts.subtotal)} />
          <Detail label="Giảm giá" value={order.amounts?.discount != null && formatMoney(order.amounts.discount)} />
          <Detail label="Tổng tiền" value={order.amounts?.total != null && formatMoney(order.amounts.total)} />
          <Detail label="Tiền thu hộ" value={order.amounts?.codAmount != null && formatMoney(order.amounts.codAmount)} />
        </div></>}
        {order.note && <p><strong>Ghi chú:</strong> {order.note}</p>}
        <h3>Danh sách sản phẩm ({order.items.reduce((sum, item) => sum + item.quantity, 0)} chiếc)</h3>
        <div className="packing-products-scroll">
          <table className="packing-products-table">
            <thead><tr><th>STT</th><th>Mã mẫu</th><th>Số lượng</th><th>Chiết khấu</th><th>Thành tiền</th></tr></thead>
            <tbody>{session?.items.map((item, index) => {
              const detail = order.items[index];
              return <tr key={item.lineKey}>
                <td>{index + 1}</td>
                <td><strong>{detail?.skuCode || item.skuCode}</strong><small>{[detail?.name || item.name, detail?.color, detail?.size].filter(Boolean).join(' · ')}</small></td>
                <td><strong>{item.scanned}/{item.quantity}</strong><div className="packing-product-checks" aria-label={`Đã quét ${item.scanned} trên ${item.quantity} món`}>
                  {Array.from({ length: item.quantity }, (_, unitIndex) => <span key={unitIndex}
                    className={unitIndex < item.scanned ? 'packing-product-check checked' : 'packing-product-check'}
                    aria-label={`Món ${unitIndex + 1}: ${unitIndex < item.scanned ? 'đã quét' : 'chưa quét'}`}>
                    {unitIndex < item.scanned ? '✓' : '○'}
                  </span>)}
                </div></td>
                <td>{formatMoney(detail?.discountAmount)}</td>
                <td>{formatMoney(detail?.lineTotal)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </>}
      </aside>
      </div>
      {session && <section className="packing-session-card">
        <h2>Đối soát barcode sản phẩm</h2>
        <p>Phiên: {session.state === 'READY_TO_RECORD' ? 'Đã đủ hàng' : 'Đang đối soát'}.</p>
        {session.state === 'SCANNING' && <>
          <form onSubmit={(event) => { event.preventDefault(); scanBarcode(barcodeInput); }} style={{ display: 'flex', flexWrap: 'wrap', gap: '.75rem', margin: '1rem 0' }}>
            <input aria-label="Barcode sản phẩm" value={barcodeInput} onChange={(event) => setBarcodeInput(event.target.value)} style={inputStyle} required placeholder="Quét Code 128 trên từng món" />
            <button className="btn-ara-primary" type="submit" disabled={busy || !!stocktakeLock}>Gắn sản phẩm với đơn</button>
          </form>
          <p style={{ marginTop: '1rem' }}>Đưa barcode từng món vào khung camera ở trên hoặc dùng máy quét mã.</p>
        </>}
        {session.state === 'READY_TO_RECORD' && <p style={{ marginTop: '1rem', color: 'var(--ara-success)' }}>
          Đã quét đủ sản phẩm. Tiếp tục quay đến khi niêm phong xong, rồi quét QR đơn tiếp theo hoặc kết thúc đơn cuối.
        </p>}
        {session.video && <div style={{ marginTop: '1rem' }}>
          <p>Video đã lưu trên Cloudinary lúc {formatDate(session.video.uploadedAt)}.</p>
          <button type="button" className="btn-ara-secondary" onClick={viewSavedVideo}>Xem video đã lưu</button>
          {playbackUrl && <video controls src={playbackUrl} style={{ display: 'block', width: '100%', maxWidth: 720, marginTop: '1rem' }} />}
        </div>}
        {!!session.scannedUnits?.length && <div style={{ marginTop: '1rem' }}>
          <strong>Barcode đã quét:</strong>
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '.5rem' }}>
            {session.scannedUnits.map((scan) => {
              const item = session.items.find((entry) => entry.lineKey === scan.lineKey);
              return <li key={scan.barcode} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '.5rem', overflowWrap: 'anywhere' }}>
                <span><strong>{scan.barcode}</strong>{item && ` · ${item.skuCode || item.name}`}</span>
                <button type="button" className="btn-ara-secondary" disabled={busy || !recording || !!session.video}
                  aria-label={`Gỡ barcode ${scan.barcode} khỏi đơn`} onClick={() => removeScannedBarcode(scan.barcode)}>
                  Gỡ mã
                </button>
              </li>;
            })}
          </ul>
        </div>}
        <button type="button" className="btn-ara-secondary" disabled={busy || !!stocktakeLock} onClick={saveVideoAndReleaseOrder} style={{ marginTop: '1rem' }}>
          {recording || recorderRef.current ? 'Lưu video và hoàn tất đơn' : 'Đóng phiên tại bàn'}
        </button>
        {!!recorderRef.current && <button type="button" className="btn-ara-secondary" disabled={busy} onClick={discardCurrentPackingAttempt} style={{ marginTop: '1rem', marginLeft: '.5rem' }}>
          Kết thúc
        </button>}
        {!!recorderRef.current && <p style={{ marginTop: '.5rem' }}>“Kết thúc” bỏ video và kết quả quét lần này; đơn có thể đóng lại.</p>}
      </section>}
    </main>
  );
}
