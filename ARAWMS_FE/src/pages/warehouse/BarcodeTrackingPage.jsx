/*
 * File: BarcodeTrackingPage.jsx
 * Author: Duy Anh
 * Date: 2026-11-18
 * Mô tả: UC-067 - Truy vết lịch sử barcode: theo dõi một barcode thành phẩm trong kho: nhập kho, xếp lên
 * kệ, rời kho và nhập lại sau khi hoàn hàng. Barcode được quét bằng camera hoặc gõ tay
 * (máy quét cầm tay cũng gõ vào cùng ô nhập).
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toastError, toastSuccess } from '../../utils/globalToast';
import BarcodeScanner from '../../components/scanner/BarcodeScanner';
import { productService } from '../../services/productService';
import '../../styles/finishedGoods.css';
import '../../styles/barcodeTracking.css';
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';
import { MaterialTimelineResult } from '../../components/warehouse/MaterialBarcodeTimeline';
import { materialStockService } from '../../services/materialStockService';
import { useAuth } from '../../hooks/useAuth';
import '../../styles/rawMaterialStock.css';

// Định dạng ngày giờ theo kiểu Việt Nam
const dateTime = (value) => (value ? new Date(value).toLocaleString('vi-VN') : 'Không rõ thời gian');
const EVENT_CLASS = { IN: 'in', REENTRY: 'reentry', PUTAWAY: 'putaway', OUT: 'out', HANDOVER: 'out', STOCKTAKE: 'reentry', WRITE_OFF: 'out' };

/** UC-067 - Trang tra cứu barcode cho Quản lý kho và Nhân viên kho. */
export default function BarcodeTrackingPage({ isStaffMode = false }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const setError = useCallback((msg) => { if (msg) toastError(msg); }, []);
  const setNotice = useCallback((msg) => { if (msg) toastSuccess(msg); }, []);
  const productBase = isStaffMode ? '/warehouse/staff/finished-goods' : '/warehouse/finished-goods';
  const activeBarcode = searchParams.get('barcode') || '';
  // UC-043 - Quản lý kho tra được cả barcode cây vải / lô nguyên phụ liệu trên cùng màn hình
  const { user } = useAuth();
  const canTraceMaterial = !isStaffMode && user?.roleCode === 'WAREHOUSE_MANAGER';
  const [materialResult, setMaterialResult] = useState(null);

  // Gọi API lấy lịch sử của barcode
  const lookup = useCallback(async (barcode) => {
    const value = String(barcode || '').trim();
    if (!value) return;
    setLoading(true); setError(''); setNotice(''); setMaterialResult(null);
    try {
      const data = (await productService.barcodeTimeline(value)).data;
      setResult(data);
      setNotice(`Quét thành công: ${data?.barcode || value.toUpperCase()}${data?.product?.productName ? ` · ${data.product.productName}` : ''}`);
    }
    catch (requestError) {
      setResult(null);
      // UC-067, UC-043 - Không phải barcode thành phẩm: tra tiếp trong kho nguyên phụ liệu.
      // Quyền truy vết NPL do backend kiểm tra (chỉ Quản lý kho); bị từ chối thì báo rõ thay vì lỗi thành phẩm.
      if (requestError.status === 404) {
        try {
          const matData = (await materialStockService.barcodeTimeline(value)).data;
          setMaterialResult(matData);
          const matName = matData?.material?.materialName || matData?.roll?.materialName || '';
          setNotice(`Quét thành công: ${matData?.barcode || value.toUpperCase()}${matName ? ` · ${matName}` : ''}`);
        }
        catch (materialError) {
          if (materialError.status === 404) setError(`Không tìm thấy barcode ${value.toUpperCase()} trong thành phẩm lẫn nguyên phụ liệu.`);
          else if (materialError.status === 403) setError(`Barcode ${value.toUpperCase()} không phải thành phẩm. Truy vết barcode nguyên phụ liệu chỉ dành cho Quản lý kho.`);
          else setError(materialError.message);
        }
      } else setError(requestError.message);
    }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Barcode được lưu trên URL để có thể chia sẻ hoặc mở lại kết quả tra cứu.
  useEffect(() => { if (activeBarcode) lookup(activeBarcode); }, [activeBarcode, lookup]);
  // Tìm kiếm: cập nhật barcode lên URL để kích hoạt tra cứu
  const search = (barcode) => {
    const value = String(barcode || '').trim();
    if (!value) return;
    if (value === activeBarcode) lookup(value); else setSearchParams({ barcode: value });
  };

  return <main className="finished-goods-page barcode-tracking-page" style={PAGE_CONTAINER_STYLE}>
    <nav className="product-breadcrumb" aria-label="Đường dẫn">
      <Link to="/">Trang chủ</Link>
      <span>/</span>
      {isStaffMode && <><Link to="/warehouse/staff/dashboard">Nhân viên kho</Link><span>/</span></>}
      <strong>Tra cứu barcode</strong>
    </nav>

    <div className="wms-page-header">
      <div className="finished-goods-intro">
        <WarehousePageTitle icon="barcode" eyebrow={canTraceMaterial ? 'KHO THÀNH PHẨM & NGUYÊN PHỤ LIỆU / TRA CỨU BARCODE' : 'KHO THÀNH PHẨM / TRA CỨU BARCODE'} title="Tra cứu barcode" />
      </div>
    </div>

    <section className="fg-stock-card bt-search-card" aria-label="Tìm barcode">
      <BarcodeScanner onScan={search} onError={setError} formats={['CODE_128']} busy={loading} refocusKey={result}
        placeholder={canTraceMaterial ? 'Barcode thành phẩm hoặc cây vải / lô NPL (VD: ARA0188ADBC69C74782AA86, CV-VN-001-C001)' : 'Nhập barcode, hoặc dùng máy quét cầm tay (VD: ARA0188ADBC69C74782AA86)'}
        cameraHint='Camera chưa mở. Bấm "Mở camera" rồi hướng vào tem barcode sản phẩm.' />
    </section>

    {loading && !result && <p className="fg-empty">Đang tra cứu barcode...</p>}

    {/* UC-043 - Kết quả truy vết barcode nguyên phụ liệu (chỉ Quản lý kho) */}
    {materialResult && <section className="fg-stock-card rms-trace" aria-label="Hành trình cây vải / lô nguyên phụ liệu">
      <div className="rms-trace-head"><div><h2>Hành trình nguyên phụ liệu trong kho</h2>
        <p>Barcode thuộc kho nguyên phụ liệu: nhập, xếp kệ, xuất cho xưởng, vải thừa và nhập lại.</p></div></div>
      <MaterialTimelineResult data={materialResult} onLookup={search} />
    </section>}

    {result && <>
      <section className="fg-stock-card bt-summary" aria-label="Thông tin barcode">
        <div>
          <small>BARCODE</small>
          <h2><code>{result.barcode}</code></h2>
          <p>{result.product.productName} · {result.product.skuCode} · {result.product.color} / {result.product.size}</p>
          {result.product.id && <Link to={`${productBase}/${result.product.id}`}>Xem chi tiết sản phẩm</Link>}
        </div>
        <div className={`bt-current ${result.current.code.toLowerCase()}`}>
          <small>HIỆN TẠI</small>
          <strong>{result.current.label}</strong>
          {result.current.barcode !== result.barcode && <span>theo barcode {result.current.barcode}</span>}
        </div>
      </section>

      {result.notes.map((note) => <p key={note} className="bt-note">{note}</p>)}

      <section className="fg-stock-card" aria-label="Hành trình trong kho">
        <div className="fg-stock-heading"><div><h2>Hành trình trong kho</h2>
          <p>{result.segments.length > 1 ? 'Chiếc hàng được cấp barcode mới mỗi lần vào lại kho; các barcode được nối theo thứ tự.' : 'Các mốc ra vào kho của barcode này.'}</p></div></div>
        {result.segments.map((segment, index) => <div key={segment.barcode} className="bt-segment">
          {result.segments.length > 1 && <h3>
            Barcode {index + 1}: <code>{segment.barcode}</code>{segment.searched && <span className="bt-tag">đang tra</span>}
          </h3>}
          <ol className="bt-timeline">{segment.events.map((event, eventIndex) => <li key={`${event.type}:${eventIndex}`} className={EVENT_CLASS[event.type]}>
            <span className="bt-dot" aria-hidden="true" />
            <div>
              <time>{dateTime(event.at)}</time>
              <strong>{event.title}</strong>
              <p>{event.details.join(' · ')}</p>
              {event.candidateBarcodes && <div className="bt-candidates">
                {event.candidateBarcodes.map((code) => <button key={code} type="button" onClick={() => search(code)}><code>{code}</code></button>)}
              </div>}
            </div>
          </li>)}</ol>
        </div>)}
      </section>
    </>}
  </main>;
}
