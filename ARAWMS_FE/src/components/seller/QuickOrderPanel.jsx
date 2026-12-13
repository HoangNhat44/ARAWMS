/**
 * ============================================================================
 * @title        : Quick Order Inline Panel (Pancake-style)
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-14
 * @description  : Panel tạo đơn hàng bán lẻ nhanh tích hợp tại Pane tác nghiệp phải theo phong cách Pancake.
 *                 Hỗ trợ tìm kiếm tồn kho khả dụng thời gian thực (UC-77), điền thông tin người nhận,
 *                 tính toán tổng tiền và tạo/xác nhận giữ chỗ đơn hàng (UC-78, UC-79).
 *                 (Refactor 2026-10-28: giao diện chỉ dùng Bootstrap / React-Bootstrap.)
 * @module       : Order Fulfillment / Direct Order Management
 * @layer        : Front-end
 * ============================================================================
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { extractErrorMessage, toastWarning } from '../../utils/globalToast';
import { Card, Alert, Button, Badge, Spinner, ButtonGroup, ToggleButton, Stack } from 'react-bootstrap';
import { sellerService } from '../../services/sellerService';
import { useToast } from '../../context/ToastContext';
import { Icon } from './SellerUi';
import {
  RecipientFields, SkuSearchBox, SelectedItemsList, AvailableSkuList, PaymentSummary,
  StockFilterBar, ProductImagePreviewModal, filterSkusByStock,
  getAvailQty, getSkuId, isValidVnPhone,
} from './OrderFormParts';

const PAYMENT_METHODS = [
  { value: 'COD', label: 'Thu tiền khi giao', icon: 'cash' },
  { value: 'BANK_TRANSFER', label: 'Chuyển khoản', icon: 'bank' },
];

// Module-level cache để tái sử dụng danh sách SKU gợi ý giữa các lần đổi trang / tab (TTL: 60s)
let globalCachedSkus = null;
let globalCachedTime = 0;

/**
 * Component Panel tạo đơn nhanh cho Seller, tích hợp kiểm tra tồn kho realtime và giữ chỗ kho.
 *
 * @component
 * @param {Object} props - Thuộc tính truyền vào component.
 * @param {Object} props.customer - Hồ sơ khách hàng hiện tại (Customer profile).
 * @param {string} [props.conversationId] - MongoDB ObjectId của phiên chat hội thoại.
 * @param {Function} [props.onOrderCreated] - Callback kích hoạt khi đơn hàng được tạo thành công.
 * @returns {JSX.Element} Bảng điều khiển tạo đơn hàng nhanh.
 */
const QuickOrderPanel = ({ customer, conversationId, onOrderCreated }) => {
  const { showWarning } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [defaultSkus, setDefaultSkus] = useState(globalCachedSkus || []);
  const [stockFilter, setStockFilter] = useState('ALL'); // 'ALL' | 'IN_STOCK' | 'OUT_OF_STOCK'
  const [previewSku, setPreviewSku] = useState(null);
  const [loadingDefaultSkus, setLoadingDefaultSkus] = useState(false);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [channel, setChannel] = useState('ONLINE'); // 'ONLINE' | 'POS'
  const [items, setItems] = useState([]);
  const [recipient, setRecipient] = useState({ name: '', phone: '', address: '' });
  const [shippingFee, setShippingFee] = useState(30000);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('COD');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successOrder, setSuccessOrder] = useState(null);
  const debounceRef = useRef(null);

  // 1. Tự động đồng bộ thông tin người nhận từ hồ sơ khách hàng
  useEffect(() => {
    if (customer) {
      setRecipient({
        name: customer.fullName || '',
        phone: customer.phone || '',
        address: customer.addresses?.[0]?.fullAddress || '',
      });
    }
  }, [customer?._id]);

  // 2. Tự động tải danh sách sản phẩm có sẵn trong kho ngay khi mở bảng tạo đơn (ưu tiên cache 60s)
  useEffect(() => {
    void fetchAvailableSkus();
  }, []);

  const fetchAvailableSkus = async (force = false) => {
    const now = Date.now();
    if (!force && globalCachedSkus && now - globalCachedTime < 60000) {
      setDefaultSkus(globalCachedSkus);
      return;
    }
    try {
      setLoadingDefaultSkus(true);
      const res = await sellerService.lookupRealtimeStock('');
      if (res.success) {
        const items = Array.isArray(res.data) ? res.data : (res.data?.items || []);
        globalCachedSkus = items;
        globalCachedTime = Date.now();
        setDefaultSkus(items);
      }
    } catch (err) {
      toastWarning(extractErrorMessage(err, 'Không thể tải danh sách sản phẩm.'));
      if (!globalCachedSkus) setDefaultSkus([]);
    } finally {
      setLoadingDefaultSkus(false);
    }
  };

  // 3. Đóng dropdown khi click bên ngoài: xử lý bên trong <SkuSearchBox />

  /**
   * Tra cứu tồn kho khả dụng thời gian thực dựa trên từ khóa tìm kiếm (Tên/Mã SKU).
   * Áp dụng Debounce 300ms để tối ưu hóa tần suất gọi API.
   * [BR: GBR-08] Hiển thị cảnh báo và số lượng khả dụng thực tế của từng SKU.
   */
  const handleSearch = useCallback((q) => {
    setSearchQuery(q);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) {
      setSearchResults([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        setSearching(true);
        // [BR: GBR-08] Gọi API kiểm tra tồn kho khả dụng thực tế
        const res = await sellerService.lookupRealtimeStock(q.trim());
        if (res.success) {
          const items = Array.isArray(res.data) ? res.data : (res.data?.items || []);
          setSearchResults(items);
          setShowDropdown(true);
        }
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
  }, []);

  /**
   * Thêm sản phẩm vào danh sách đơn hàng.
   * [BR: GBR-06] Định danh SKU duy nhất theo ID và mã SKU.
   */
  const addItem = (sku) => {
    const existing = items.find((it) => it.skuId === getSkuId(sku));
    if (existing) {
      setItems(items.map((it) =>
        it.skuId === existing.skuId ? { ...it, orderedQty: it.orderedQty + 1 } : it
      ));
    } else {
      setItems([...items, {
        skuId: getSkuId(sku),
        skuCode: sku.skuCode,
        styleName: sku.productName || sku.styleName,
        size: sku.size,
        color: sku.color,
        thumbnailUrl: sku.thumbnailUrl || '',
        additionalImageUrls: Array.isArray(sku.additionalImageUrls) ? sku.additionalImageUrls : [],
        availableStock: getAvailQty(sku),
        orderedQty: 1,
        unitSalePrice: sku.retailPrice || 0,
      }]);
    }
    setSearchQuery('');
    setShowDropdown(false);
    setSearchResults([]);
  };

  const updateQty = (skuId, delta) => {
    setItems(items.map((it) =>
      it.skuId === skuId ? { ...it, orderedQty: Math.max(1, it.orderedQty + delta) } : it
    ));
  };

  const removeItem = (skuId) => setItems(items.filter((it) => it.skuId !== skuId));

  /*
   * ====================================================================================================================================
   * [BẢNG TRA CỨU NGUỒN GỐC SỐ LIỆU, BỘ LỌC & CÔNG THỨC - PANEL TẠO ĐƠN NHANH (PANE 3)]
   * ====================================================================================================================================
   * | STT | Mục trên UI (Số liệu / Bộ lọc / Status) | Hàm FE & Trường hiển thị                        | API, Hàm BE & Nguồn DB (Collection.field)                           | Nghiệp vụ / Công thức / Điều kiện                 |
   * |-----|-----------------------------------------|-------------------------------------------------|---------------------------------------------------------------------|---------------------------------------------------|
   * | 1   | Badge "X sẵn kho"                       | inStockCount = filter(getAvailQty(sku) > 0)     | GET /api/conversations/inventory/sku-lookup -> lookupRealtimeStock  | Đếm SKU có availableQty = onHand - reserved > 0   |
   * | 2   | Bộ lọc Tất cả / Còn hàng / Hết hàng     | stockFilter -> StockFilterBar, filterSkusByStock| Lọc trên defaultSkus / searchResults (skus: onHandQty, reservedQty) | ALL / IN_STOCK (>0) / OUT_OF_STOCK (<=0)          |
   * | 3   | Ô tìm kiếm SP (debounce 300ms)          | handleSearch() -> searchResults -> SkuSearchBox | lookupRealtimeStock(q) <- skus + products.{productName,thumbnailUrl}| Trả tối đa 200 SKU mặc định, 100 khi tìm kiếm     |
   * | 4   | Ảnh thu nhỏ & Modal xem ảnh sản phẩm    | SkuThumb(onClick) -> previewSku -> PreviewModal | products.{thumbnailUrl, additionalImageUrls}                        | Bấm ảnh mở phóng to + nút Thêm vào đơn            |
   * | 5   | Tiền hàng / Phí GHN / Chiết khấu / COD  | subtotal, shippingFee, discountAmount, total    | POST /api/orders -> orderManagement.service.js:createDirectOrder    | subtotal=Σ(qty*price); total=max(0,sub+ship-disc) |
   * | 6   | Nút "Chờ khách xác nhận" vs "Chốt ngay" | handleCreate({ autoConfirm: false | true })     | sales_orders.status ('PENDING' vs 'CONFIRMED_RESERVED' / 'COMPLETED')| PENDING chưa giữ kho; Chốt ngay +reserved [GBR-10]|
   * ====================================================================================================================================
   */
  // Lý do nghiệp vụ: Số tổng COD tính ở FE chỉ để xem trước trực quan; khi gửi lên BE,
  // orderManagement.service.js luôn truy vấn lại đơn giá từ collection skus để chống sửa giá từ trình duyệt.
  // Ngoại lệ: Chiết khấu vượt tổng tiền + ship được chặn về 0đ (Math.max(0, ...)) để không bao giờ ra COD âm.
  const subtotal = items.reduce((s, it) => s + it.orderedQty * it.unitSalePrice, 0);
  const total = Math.max(0, subtotal + Number(shippingFee || 0) - Number(discountAmount || 0));

  const resetForm = () => {
    setItems([]);
    setSuccessOrder(null);
    setError('');
    setShippingFee(30000);
    setDiscountAmount(0);
    if (customer) setRecipient({
      name: customer.fullName || '',
      phone: customer.phone || '',
      address: customer.addresses?.[0]?.fullAddress || '',
    });
  };

  /**
   * Thực thi tạo đơn hàng bán lẻ trực tiếp (Direct Retail Order).
   * @param {Object} options
   * @param {boolean} [options.autoConfirm=false] - Nếu true, tạo đơn trực tiếp trạng thái CONFIRMED_RESERVED và giữ hàng ngay.
   * @param {boolean} [options.sendConfirmationReceipt=false] - Nếu true, gửi Phiếu xác nhận đơn vào chat Messenger (khi đơn PENDING).
   */
  const handleCreate = async ({ autoConfirm = false, sendConfirmationReceipt = false } = {}) => {
    if (items.length === 0) { setError('Vui lòng chọn ít nhất một sản phẩm ở mục "Chọn sản phẩm"'); return; }
    if (channel === 'ONLINE') {
      if (!recipient.name || !recipient.name.trim()) {
        setError('Vui lòng nhập Họ và tên người nhận ở mục "Thông tin người nhận hàng"');
        return;
      }
      if (!recipient.phone || !recipient.phone.trim()) {
        setError('Vui lòng nhập Số điện thoại người nhận ở mục "Thông tin người nhận hàng"');
        return;
      }
      if (!isValidVnPhone(recipient.phone)) {
        setError('Số điện thoại không đúng định dạng. Vui lòng nhập đúng 10 chữ số (đầu số 03, 05, 07, 08, 09)');
        return;
      }
      if (!recipient.address || !recipient.address.trim()) {
        setError('Vui lòng nhập Địa chỉ giao hàng chi tiết ở mục "Thông tin người nhận hàng"');
        return;
      }
    }

    try {
      setLoading(true); setError('');
      const cleanPhone = String(recipient.phone || '').replace(/\D/g, '');

      // 1. Chuẩn bị payload tạo đơn hàng
      const payload = {
        customerId: customer?._id,
        conversationId: channel === 'ONLINE' ? conversationId : undefined,
        orderType: channel === 'POS' ? 'POS_DIRECT' : 'DIRECT_SALES',
        channel: channel === 'POS' ? 'POS' : 'FACEBOOK_MESSENGER',
        autoConfirm: channel === 'ONLINE' ? Boolean(autoConfirm) : false,
        shippingRecipient: {
          name: recipient.name || (channel === 'POS' ? 'Khách tại quầy AraStore' : 'Khách vãng lai'),
          phone: cleanPhone || (channel === 'POS' ? '0900000000' : ''),
          address: recipient.address || (channel === 'POS' ? 'Nhận trực tiếp tại quầy' : ''),
        },
        paymentMethod,
        items: items.map((it) => ({
          skuId: it.skuId,
          orderedQty: it.orderedQty,
          unitSalePrice: it.unitSalePrice,
        })),
        financialSummary: {
          shippingFee: channel === 'POS' ? 0 : Number(shippingFee),
          discountAmount: Number(discountAmount),
        },
      };

      let res;
      if (channel === 'POS') {
        res = await sellerService.createPosDirectOrder(payload);
      } else {
        res = await sellerService.createDirectOrder(payload);
      }

      if (res.success) {
        const order = res.data;

        // Nếu là đơn Online chờ xác nhận và chọn gửi phiếu: Gửi Phiếu xác nhận đơn hàng vào Messenger cho khách
        if (channel === 'ONLINE' && !autoConfirm && sendConfirmationReceipt) {
          const orderId = order?._id || order?.id;
          if (orderId) {
            try {
              const sendRes = await sellerService.sendOrderConfirmationReceipt(orderId);
              if (sendRes?.deliveryStatus === 'FAILED_24H_EXPIRED') {
                showWarning(
                  'Đơn hàng đã tạo thành công, nhưng Facebook chưa chuyển tin nhắn đến Messenger do khách chưa nhắn tin trong vòng 24 giờ qua. Hãy nhờ khách gửi 1 tin nhắn vào fanpage để mở lại luồng!',
                  'Lưu ý chính sách 24h Meta'
                );
              }
            } catch (notifyErr) {
              toastWarning(extractErrorMessage(notifyErr, 'Không thể gửi phiếu xác nhận đơn hàng.'));
            }
          }
        }

        globalCachedSkus = null; // Xóa cache để lượt sau lấy số lượng tồn mới nhất
        setSuccessOrder(order);
        if (onOrderCreated) onOrderCreated(order);
      }
    } catch (err) {
      setError(err.message || 'Lỗi khi tạo đơn');
    } finally {
      setLoading(false);
    }
  };

  if (successOrder) {
    const statusLabel =
      successOrder.status === 'COMPLETED'
        ? 'Hoàn thành tại quầy'
        : successOrder.status === 'CONFIRMED_RESERVED'
        ? 'Đã xác nhận, đã giữ hàng'
        : 'Chờ xác nhận';
    const isConfirmedStyle = ['COMPLETED', 'CONFIRMED_RESERVED'].includes(successOrder.status);
    return (
      <div className="text-center py-4">
        <Icon name="check-circle-fill" className="text-success display-5 d-block mb-2" />
        <div className="fw-bold fs-5">Tạo đơn thành công!</div>
        <div className="font-monospace text-secondary mb-2">{successOrder.orderCode}</div>
        <Badge bg={isConfirmedStyle ? 'success' : 'warning'} className={`mb-3 ${isConfirmedStyle ? 'text-white' : 'text-dark'}`}>
          {statusLabel}
        </Badge>
        {successOrder.status === 'PENDING' && (
          <Alert variant="info" className="small text-start py-2 px-3 mb-3">
            <Icon name="info-circle" className="me-2 text-primary" />
            Đã gửi Phiếu xác nhận đơn qua Messenger cho khách. Khi khách nhắn <em>"OK"</em> hoặc bạn bấm <strong>Xác nhận đơn</strong> ở tab Đơn cũ, đơn sẽ tự động chốt và giữ hàng!
          </Alert>
        )}
        {successOrder.status === 'CONFIRMED_RESERVED' && (
          <Alert variant="success" className="small text-start py-2 px-3 mb-3">
            <Icon name="check2-circle" className="me-2" />
            Đơn hàng đã được <strong>xác nhận &amp; giữ hàng trong kho</strong> ngay lập tức và sẵn sàng chuyển bộ phận kho đóng gói.
          </Alert>
        )}
        <div>
          <Button variant="dark" size="sm" onClick={resetForm}>Tạo đơn mới</Button>
        </div>
      </div>
    );
  }

  const inStockCount = defaultSkus.filter((sku) => getAvailQty(sku) > 0).length;
  const outOfStockCount = defaultSkus.length - inStockCount;
  const filteredDefaultSkus = filterSkusByStock(defaultSkus, stockFilter);
  const rawDropdownList = searchQuery.trim() ? searchResults : defaultSkus;
  const dropdownList = filterSkusByStock(rawDropdownList, stockFilter);

  const emptySkuMessage =
    stockFilter === 'IN_STOCK'
      ? 'Không có sản phẩm nào đang còn hàng'
      : stockFilter === 'OUT_OF_STOCK'
      ? 'Không có sản phẩm nào đang hết hàng'
      : 'Chưa có sản phẩm nào trong kho dữ liệu';

  return (
    <Stack gap={3} className="w-100 overflow-x-hidden">
      {/* Chọn kênh bán hàng */}
      <Card className="shadow-sm bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)' }}>
        <Card.Body className="py-2.5 px-3">
          <div className="small fw-bold text-uppercase mb-2 d-flex align-items-center gap-1.5" style={{ color: 'var(--wms-text-primary, #141210)', letterSpacing: '0.03em' }}>
            <Icon name="shop" style={{ color: 'var(--wms-accent, #8A6A46)' }} /> Kênh Bán Hàng
          </div>
          <ButtonGroup className="w-100 shadow-none">
            <ToggleButton
              id="qop-mode-online"
              type="radio"
              size="sm"
              variant={channel === 'ONLINE' ? 'dark' : 'outline-secondary'}
              className={`d-flex align-items-center justify-content-center py-2 ${channel === 'ONLINE' ? 'btn-wms-primary' : 'btn-wms-default'}`}
              name="qop-mode"
              value="ONLINE"
              checked={channel === 'ONLINE'}
              onChange={() => { setChannel('ONLINE'); setShippingFee(30000); }}
            >
              <Icon name="truck" className="me-1.5" /> Giao hàng tận nơi
            </ToggleButton>
            <ToggleButton
              id="qop-mode-pos"
              type="radio"
              size="sm"
              variant={channel === 'POS' ? 'dark' : 'outline-secondary'}
              className={`d-flex align-items-center justify-content-center py-2 ${channel === 'POS' ? 'btn-wms-primary' : 'btn-wms-default'}`}
              name="qop-mode"
              value="POS"
              checked={channel === 'POS'}
              onChange={() => { setChannel('POS'); setShippingFee(0); }}
            >
              <Icon name="shop" className="me-1.5" /> Tại quầy
            </ToggleButton>
          </ButtonGroup>
        </Card.Body>
      </Card>

      {/* Thông tin người nhận */}
      <Card className="shadow-sm bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)' }}>
        <Card.Body className="p-3">
          <div className="d-flex align-items-center justify-content-between mb-2 pb-1 border-bottom" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }}>
            <div className="small fw-bold text-uppercase d-flex align-items-center gap-1.5" style={{ color: 'var(--wms-text-primary, #141210)', letterSpacing: '0.03em' }}>
              <Icon name="person" style={{ color: 'var(--wms-accent, #8A6A46)' }} /> {channel === 'POS' ? 'Khách mua tại quầy' : 'Thông tin người nhận'}
            </div>
            {isValidVnPhone(recipient.phone) && (
              <span
                className="badge rounded-pill px-2 py-0.5 d-inline-flex align-items-center gap-1"
                style={{ backgroundColor: '#ECFDF5', color: '#006C4A', border: '1px solid #A7F3D0', fontSize: '11px' }}
              >
                <Icon name="check2" /> Khớp danh bạ
              </span>
            )}
          </div>
          <RecipientFields recipient={recipient} onChange={setRecipient} />
        </Card.Body>
      </Card>

      {/* Tìm kiếm & Chọn sản phẩm */}
      <Card className="shadow-sm bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)' }}>
        <Card.Body className="p-3">
          <div className="d-flex align-items-center justify-content-between mb-2 pb-1 border-bottom" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }}>
            <div className="small fw-bold text-uppercase d-flex align-items-center gap-1.5" style={{ color: 'var(--wms-text-primary, #141210)', letterSpacing: '0.03em' }}>
              <Icon name="box-seam" style={{ color: 'var(--wms-accent, #8A6A46)' }} /> Sản phẩm ({items.length})
            </div>
            <span
              className="badge rounded-pill px-2 py-0.5"
              style={{ backgroundColor: '#ECFDF5', color: '#006C4A', border: '1px solid #A7F3D0', fontSize: '11px' }}
            >
              {inStockCount} sẵn kho
            </span>
          </div>

          <SkuSearchBox
            query={searchQuery}
            onQueryChange={handleSearch}
            searching={searching}
            show={showDropdown}
            onShowChange={setShowDropdown}
            list={dropdownList}
            header={searchQuery.trim()
              ? `Kết quả tìm kiếm (${dropdownList.length})`
              : `Sản phẩm trong kho (${dropdownList.length})`}
            onPick={addItem}
            onPreviewImage={setPreviewSku}
          />

          {/* Danh sách sản phẩm đã thêm vào đơn */}
          {items.length > 0 && (
            <>
              <div className="fw-semibold small mt-2 mb-1" style={{ fontSize: '11.5px', color: 'var(--wms-text-secondary, #514536)' }}>
                Đã chọn vào đơn ({items.length} món)
              </div>
              <SelectedItemsList
                items={items}
                onQty={updateQty}
                onRemove={removeItem}
                maxHeight="none"
                onPreviewImage={setPreviewSku}
              />
            </>
          )}

          {/* Bộ lọc tồn kho (Tất cả / Còn hàng / Hết hàng) & Danh sách sản phẩm trong kho */}
          <div className="fw-semibold small mt-3 mb-2" style={{ fontSize: '11.5px', color: 'var(--wms-text-secondary, #514536)' }}>
            Sản phẩm trong kho ({filteredDefaultSkus.length}/{defaultSkus.length})
          </div>
          <StockFilterBar
            value={stockFilter}
            onChange={setStockFilter}
            totalCount={defaultSkus.length}
            inStockCount={inStockCount}
            outOfStockCount={outOfStockCount}
          />
          <AvailableSkuList
            skus={filteredDefaultSkus}
            loading={loadingDefaultSkus}
            selectedItems={items}
            onAdd={addItem}
            onPreviewImage={setPreviewSku}
            maxHeight={260}
            emptyText={emptySkuMessage}
          />
        </Card.Body>
      </Card>

      {/* Thanh toán & Vận chuyển */}
      <Card className="shadow-sm bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)' }}>
        <Card.Body className="p-3">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <div className="small fw-bold text-uppercase d-flex align-items-center gap-1.5" style={{ color: 'var(--wms-text-primary, #141210)', letterSpacing: '0.03em' }}>
              <Icon name="wallet2" style={{ color: 'var(--wms-accent, #8A6A46)' }} /> Thanh toán
            </div>
            {channel === 'ONLINE' && (
              <span className="small text-muted" style={{ fontSize: '11px' }}>
                Đơn vị: <strong style={{ color: 'var(--wms-text-primary, #1C1B1B)' }}>Giao Hàng Nhanh</strong>
              </span>
            )}
          </div>
          <ButtonGroup className="w-100 mb-3 shadow-none">
            {PAYMENT_METHODS.map((m) => (
              <ToggleButton
                key={m.value}
                id={`qop-pay-${m.value}`}
                type="radio"
                size="sm"
                name="qop-payment-method"
                value={m.value}
                variant={paymentMethod === m.value ? 'dark' : 'outline-secondary'}
                className={paymentMethod === m.value ? 'btn-wms-primary' : 'btn-wms-default'}
                checked={paymentMethod === m.value}
                onChange={(e) => setPaymentMethod(e.currentTarget.value)}
              >
                <Icon name={m.icon} className="me-1.5" />{m.label}
              </ToggleButton>
            ))}
          </ButtonGroup>
          <PaymentSummary
            subtotal={subtotal}
            shippingFee={shippingFee}
            onShippingFeeChange={setShippingFee}
            discountAmount={discountAmount}
            onDiscountChange={setDiscountAmount}
            total={total}
            totalLabel={channel === 'POS' ? 'Tổng thanh toán' : 'Tổng tiền thu hộ'}
            itemCount={items.length}
          />
        </Card.Body>
      </Card>

      {/* Lỗi */}
      {error && <Alert variant="danger" className="py-2 small mb-0">{error}</Alert>}

      {/* Actions */}
      {channel === 'POS' ? (
        <Button
          size="sm"
          className="w-100 py-2.5 fw-semibold d-flex align-items-center justify-content-center gap-2 btn-wms-accent rounded shadow-sm"
          style={{ height: '42px' }}
          disabled={loading || items.length === 0}
          onClick={() => handleCreate({ autoConfirm: false, sendConfirmationReceipt: false })}
        >
          {loading ? <Spinner animation="border" size="sm" /> : <Icon name="cart-check-fill" />}
          Xuất Kho &amp; Thanh Toán Ngay
        </Button>
      ) : (
        <Stack direction="horizontal" gap={2}>
          <Button
            size="sm"
            className="w-50 py-2.5 fw-semibold d-flex align-items-center justify-content-center gap-1 btn-wms-default rounded"
            style={{ height: '42px', fontSize: '12.5px' }}
            disabled={loading || items.length === 0}
            onClick={() => handleCreate({ autoConfirm: false, sendConfirmationReceipt: true })}
            title="Tạo đơn trạng thái Chờ xác nhận và gửi phiếu vào Messenger hỏi khách"
          >
            <Icon name="send" /> Chờ khách xác nhận
          </Button>
          <Button
            size="sm"
            className="w-50 py-2.5 fw-semibold d-flex align-items-center justify-content-center gap-1 btn-wms-accent rounded shadow-sm"
            style={{ height: '42px', fontSize: '12.5px' }}
            disabled={loading || items.length === 0}
            onClick={() => handleCreate({ autoConfirm: true, sendConfirmationReceipt: false })}
            title="Tạo đơn và tự động chuyển trạng thái Đã xác nhận, đã giữ hàng ngay"
          >
            {loading ? <Spinner animation="border" size="sm" /> : <Icon name="check2-circle" />}
            Tạo &amp; Chốt đơn ngay
          </Button>
        </Stack>
      )}

      {/* Modal phóng to ảnh sản phẩm khi bấm vào thumbnail */}
      <ProductImagePreviewModal
        sku={previewSku}
        onHide={() => setPreviewSku(null)}
        onAdd={(sku) => {
          addItem(sku);
          setPreviewSku(null);
        }}
      />
    </Stack>
  );
};

export default QuickOrderPanel;
