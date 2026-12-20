/*
 * File: ProductConfigurationPage.jsx
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: UC-029, UC-031, UC-032, UC-034, UC-035 - Thêm sản phẩm thủ công hoặc từ Excel, sửa thông tin sản phẩm, thêm SKU và đổi giá SKU.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { productService } from '../../services/productService';
import { useAuth } from '../../hooks/useAuth';
import { offlineCatalogStore } from '../../services/offlineCatalogStore';
import { previewProductWorkbook } from '../../services/offlineProductWorkbook';
import { queueCatalogChange, syncCatalogChanges, getPendingCatalogChanges,
  retryCatalogChange, subscribeCatalogChanges, resolveCatalogOperation } from '../../services/offlineCatalogSync';
import { PRODUCT_CODE_HINT, isValidProductCode, normalizeProductCode, previewSkuCode, toColorCode } from '../../utils/productCode';
import '../../styles/productConfiguration.css';
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';
import CurrencyInput, { formatVndInput } from '../../components/common/CurrencyInput';

const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'FREESIZE'];
const blank = { productName: '', productCode: '', category: '', description: '', basePrice: '' };
// Khóa so sánh một cặp màu - size (không phân biệt hoa thường)
const variantKey = (color, size) => `${color.trim().toLocaleLowerCase('vi-VN')}:${size}`;
/** Giá trị form của một sản phẩm đã có. */
const catalogFromProduct = (product) => ({ productName: product.productName, productCode: product.productCode || '',
  category: product.category, description: product.description || '', basePrice: String(product.basePrice) });
/** Bản nháp và thao tác trong hàng đợi được lưu trước khi quy tắc mã dùng `sampleCode` cho mã người dùng gõ.
 * TODO(xóa sampleCode): xóa khi không còn thiết bị nào giữ các bản nháp đó. */
const withProductCode = ({ sampleCode, ...values } = {}) => ({ ...blank, ...values, productCode: values.productCode ?? sampleCode ?? '' });
/** Mã bị khóa khi sản phẩm từng ở trạng thái ACTIVE. */
/** Bản nháp được lưu bởi phiên bản cũ (không còn sản phẩm nháp): chưa hoạt động và chưa khóa mã. */
const isLegacyDraft = (product) => Boolean(product) && !product.isActive && !product.codeLockedAt;
/** Sản phẩm được bán ngay từ lúc thêm và tự ngừng bán khi mọi màu đều bị ngừng. */
const productStatus = (product) => product?.isActive ? ['Đang bán', 'ara-badge-active']
  : isLegacyDraft(product) ? ['Nháp (bản cũ)', 'ara-badge-draft'] : ['Ngừng bán', 'ara-badge-inactive'];
// Nhãn trạng thái của SKU (ngừng bán / đang bán)
const skuStatus = (sku) => sku.discontinuedAt ? ['Ngừng bán', 'ara-badge-inactive']
  : sku.isActive ? ['Đang bán', 'ara-badge-active'] : ['Nháp (bản cũ)', 'ara-badge-draft'];

/** UC-029, UC-031, UC-032, UC-035 - Thêm hoặc sửa sản phẩm và các biến thể size, kể cả nhập từ Excel.
 * Mang các SKU đã chọn sang bước nhận hàng thành phẩm. */
export default function ProductConfigurationPage() {
  const { id: routeId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const ownerId = user?.id || user?._id;
  const requestId = useRef(crypto.randomUUID());
  const draftRef = useRef(null);
  const previousOwnerId = useRef(null);
  const [mode, setMode] = useState(routeId || location.state?.mode === 'existing' ? 'existing' : 'new');
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [skuSearch, setSkuSearch] = useState('');
  const [showVariantPanel, setShowVariantPanel] = useState(false);
  const [showCombinations, setShowCombinations] = useState(false);
  const [bulkPrice, setBulkPrice] = useState('');
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [catalog, setCatalog] = useState(blank);
  const [colors, setColors] = useState('');
  const [selectedSizes, setSelectedSizes] = useState([]);
  const [excluded, setExcluded] = useState([]);
  const [prices, setPrices] = useState({});
  const [files, setFiles] = useState({ image: null, video: null, additional: [] });
  const [selected, setSelected] = useState(null);
  const [selectedSkuIds, setSelectedSkuIds] = useState([]);
  const [skuEdits, setSkuEdits] = useState({});
  const [editingCatalog, setEditingCatalog] = useState(false);
  const [newVariant, setNewVariant] = useState({ color: '', size: 'M', retailPrice: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [importFile, setImportFile] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [discontinuedStock, setDiscontinuedStock] = useState([]);
  // Ảnh xem trước của ảnh sản phẩm đã chọn
  const imagePreview = useMemo(() => files.image ? URL.createObjectURL(files.image) : null, [files.image]);
  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);
  const [pendingChanges, setPendingChanges] = useState([]);
  const [showPending, setShowPending] = useState(false);
  const [pendingTab, setPendingTab] = useState('waiting');
  const [draftReady, setDraftReady] = useState(false);
  const [draftNotice, setDraftNotice] = useState('');
  const [conflictView, setConflictView] = useState(null);
  const [resolvingOperationId, setResolvingOperationId] = useState(null);
  const draftKey = routeId ? `product:${routeId}` : mode === 'new' ? 'new-product' : selected?.product?.id ? `product:${selected.product.id}` : null;

  useEffect(() => {
    if (previousOwnerId.current && previousOwnerId.current !== ownerId) {
      setPendingChanges([]); setProducts([]); setSelected(null); setCatalog(blank);
      setFiles({ image: null, video: null, additional: [] }); setSkuEdits({});
    }
    previousOwnerId.current = ownerId || null;
  }, [ownerId]);

  useEffect(() => {
    if (!authLoading && !ownerId) navigate('/login', { replace: true });
  }, [authLoading, ownerId, navigate]);

  useEffect(() => {
    if (!ownerId) return undefined;
    // Đếm các thay đổi danh mục đang chờ đồng bộ và chạy đồng bộ khi có mạng
    const refresh = () => getPendingCatalogChanges(ownerId).then(setPendingChanges).catch((err) => setError(err.message));
    const run = () => syncCatalogChanges(ownerId).then(refresh).catch((err) => setError(err.message));
    refresh(); run();
    const unsubscribe = subscribeCatalogChanges(refresh);
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    window.addEventListener('online', run); window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => { unsubscribe(); window.removeEventListener('online', run); window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible); };
  }, [ownerId]);
  useEffect(() => {
    if (!ownerId) return undefined;
    const refresh = (event) => {
      if (String(event.detail?.ownerId) === String(ownerId)) productService.list()
        .then((response) => setProducts(response.data.products)).catch(() => {});
    };
    window.addEventListener('arawms-catalog-synced', refresh);
    return () => window.removeEventListener('arawms-catalog-synced', refresh);
  }, [ownerId]);
  useEffect(() => {
    if (!ownerId) return undefined;
    const refresh = (event) => {
      const productId = String(event.detail?.productId || '');
      productService.list().then((response) => setProducts(response.data.products)).catch(() => {});
      if (!productId || String(selected?.product?.id || selected?.product?._id) !== productId) return;
      const hasLocalEdits = catalog.description !== (selected.product.description || '');
      if (hasLocalEdits) return;
      productService.getConfiguration(productId).then((response) => {
        setSelected(response.data);
        setCatalog((current) => ({ ...current, description: response.data.product.description || '' }));
      }).catch(() => {});
    };
    window.addEventListener('arawms-product-description-realtime', refresh);
    return () => window.removeEventListener('arawms-product-description-realtime', refresh);
  }, [ownerId, selected?.product?.id, selected?.product?._id, catalog.description]);

  useEffect(() => {
    if (!ownerId || !draftKey || (draftKey.startsWith('product:') && !selected)) return undefined;
    let active = true;
    setDraftReady(false);
    offlineCatalogStore.get('drafts', ownerId, draftKey).then((draft) => {
      if (!active) return;
      if (draft && window.confirm('Có bản nháp trên thiết bị. Tiếp tục bản nháp? Chọn Hủy để bỏ bản nháp.')) {
        setCatalog(withProductCode(draft.catalog)); setColors(draft.colors || ''); setSelectedSizes(draft.selectedSizes || []);
        setExcluded(draft.excluded || []); setPrices(draft.prices || {});
        setFiles(draft.files || { image: null, video: null, additional: [] });
        if (draft.skuEdits) setSkuEdits(draft.skuEdits);
        setShowCombinations(Boolean(draft.showCombinations)); requestId.current = draft.requestId || crypto.randomUUID();
        setDraftNotice('Đã khôi phục bản nháp trên thiết bị.');
      } else if (draft) setDraftNotice('Bản nháp trên thiết bị vẫn được giữ lại.');
      setDraftReady(true);
    }).catch((err) => { setError(err.message); setDraftReady(true); });
    return () => { active = false; };
  }, [ownerId, draftKey, selected?.product?.id]);

  useEffect(() => {
    if (!ownerId || !draftReady || !draftKey) return undefined;
    if (mode === 'new' && !catalog.productName && !catalog.productCode && !colors && !selectedSizes.length &&
        !files.image && !files.additional.length && !files.video) return undefined;
    const timer = window.setTimeout(() => {
      offlineCatalogStore.put('drafts', ownerId, draftKey, { catalog, colors, selectedSizes, excluded,
        prices, files, skuEdits, showCombinations, requestId: requestId.current }).then(() =>
        setDraftNotice('Bản nháp trên máy đã được lưu.')).catch((err) => setError(err.message));
    }, 800);
    return () => window.clearTimeout(timer);
  }, [ownerId, draftReady, draftKey, mode, catalog, colors, selectedSizes, excluded, prices, files, skuEdits, showCombinations]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = window.setTimeout(() => setMessage(''), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  /** Màu đã ngừng bán nhưng còn tồn (ví dụ hàng hoàn nhập lại) cần chủ cửa hàng quyết định. Chỉ khi có mạng. */
  const refreshDiscontinuedStock = () => productService.discontinuedStock()
    .then((response) => setDiscontinuedStock(response.data.items || [])).catch(() => {});
  useEffect(() => {
    if (ownerId && mode === 'existing' && !selected) refreshDiscontinuedStock();
  }, [ownerId, mode, selected]);

  // Tải danh sách sản phẩm để ô chọn sản phẩm có sẵn tìm kiếm được.
  useEffect(() => {
    if (!ownerId) return;
    productService.list().then(async (response) => {
      setProducts(response.data.products);
      await offlineCatalogStore.put('catalog', ownerId, 'products', response.data.products);
    }).catch(async () => {
      try { setProducts(await offlineCatalogStore.get('catalog', ownerId, 'products') || []); }
      catch (error) { setError(error.message); }
    });
  }, [ownerId]);
  // Khôi phục sản phẩm được chọn từ URL sửa trực tiếp.
  useEffect(() => {
    if (!routeId || !ownerId) return;
    productService.getConfiguration(routeId).then((response) => {
      offlineCatalogStore.put('catalog', ownerId, `product:${routeId}`, response.data).catch((error) => setError(error.message));
      setSelected(response.data);
      setSkuEdits(Object.fromEntries(response.data.skus.map((sku) => [sku.id || sku._id,
        { color: sku.color, size: sku.size, retailPrice: String(sku.retailPrice) }])));
      setCatalog(catalogFromProduct(response.data.product));
    }).catch(async () => {
      try {
        const cached = await offlineCatalogStore.get('catalog', ownerId, `product:${routeId}`);
        if (!cached) throw new Error('Sản phẩm này chưa được tải đầy đủ trên thiết bị.');
        setSelected(cached);
        setSkuEdits(Object.fromEntries(cached.skus.map((sku) => [sku.id || sku._id,
          { color: sku.color, size: sku.size, retailPrice: String(sku.retailPrice) }])));
        setCatalog(catalogFromProduct(cached.product));
      } catch (error) { setError(error.message); }
    });
  }, [routeId, ownerId]);

  // Danh sách màu nhập vào, các tổ hợp màu × size, sản phẩm gợi ý và SKU sau khi lọc
  const colorList = useMemo(() => [...new Set(colors.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean))], [colors]);
  const combinations = useMemo(() => colorList.flatMap((color) => selectedSizes.map((size) => ({ color, size, key: variantKey(color, size) }))), [colorList, selectedSizes]);
  const candidates = useMemo(() => products.filter((product) =>
    `${product.productCode} ${product.productName} ${product.skus.map((sku) => sku.skuCode).join(' ')}`.toLocaleLowerCase('vi-VN').includes(search.toLocaleLowerCase('vi-VN'))
  ), [products, search]);
  const filteredSkus = useMemo(() => (selected?.skus || []).filter((sku) =>
    `${sku.skuCode} ${sku.color} ${sku.size}`.toLocaleLowerCase('vi-VN').includes(skuSearch.toLocaleLowerCase('vi-VN'))
  ), [selected, skuSearch]);
  const selectableSkuIds = filteredSkus.filter((sku) => sku.isActive && selected?.product.isActive).map((sku) => sku.id || sku._id);
  const activeCombinations = combinations.filter((item) => !excluded.includes(item.key));
  const activeOperations = pendingChanges.filter((item) => ['QUEUED', 'SYNCING', 'RETRY_WAIT', 'AUTH_REQUIRED'].includes(item.status));
  const actionOperations = pendingChanges.filter((item) => item.status === 'NEEDS_ACTION');
  // Đếm và gom nhóm các thay đổi đang chờ đồng bộ theo sản phẩm
  const groupedCount = (items) => new Set(items.map((item) => item.serverEntityId || item.localEntityId || item.operationId)).size;
  const groupRows = (items) => [...items.reduce((groups, item) => {
    const key = item.serverEntityId || item.localEntityId || item.operationId;
    const group = groups.get(key) || [];
    group.push(item); groups.set(key, group); return groups;
  }, new Map()).values()].map((operations) => ({
    ...operations.slice().sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))[0], operationCount: operations.length,
  }));
  const activeGroupRows = groupRows(activeOperations);
  const actionGroupRows = groupRows(actionOperations);
  /**
   * UC-035 - Hiển thị thanh đồng bộ danh mục: thông báo kết quả (import Excel, lưu bản nháp) và nút mở bảng
   * "Dữ liệu cần đồng bộ". Còn mục chờ / cần xử lý thì nút ghi số mục; không còn thì hiện nút "Lịch sử đồng bộ".
   * @param {boolean} inline true: đặt dưới danh sách sản phẩm (không dính, căn trái); false: dính ở góc trên bên phải.
   */
  const syncIndicator = (inline) => <div className={`catalog-sync-indicator${inline ? ' catalog-sync-indicator--inline' : ''}`} aria-live="polite">
    {activeOperations.length > 0 || actionOperations.length > 0 ? <button type="button" className="ara-btn ara-btn-secondary" onClick={() => setShowPending(true)}>
      {actionOperations.length ? `Có ${groupedCount(actionOperations)} mục cần xử lý` : activeOperations.some((item) => item.status === 'SYNCING') ? 'Đang đồng bộ…' : `Chờ đồng bộ ${groupedCount(activeOperations)}`}
    </button> : <>
      {draftNotice ? <span>Đã lưu bản nháp trên thiết bị</span> : message ? <span>{message}</span> : null}
      {pendingChanges.length > 0 && <button type="button" className="ara-btn ara-btn-secondary" onClick={() => setShowPending(true)}>
        Lịch sử đồng bộ
      </button>}
    </>}
  </div>;
  const matchingVariant = selected?.skus.find((sku) => variantKey(sku.color, sku.size) === variantKey(newVariant.color, newVariant.size));
  // Biến thể đã ngừng có thể thêm lại: máy chủ mở lại đúng SKU và mã cũ.
  const blockingVariant = matchingVariant && !matchingVariant.discontinuedAt ? matchingVariant : null;
  // Mã chỉ được gõ khi tạo mới; khi sản phẩm đã được thêm thì không bao giờ đổi.
  const codeLocked = mode === 'existing' && Boolean(selected);
  /** UC-034 - Các màu của sản phẩm đang chọn kèm tổng tồn, để ngừng / mở bán lại. */
  const colorGroups = useMemo(() => [...(selected?.skus || []).reduce((groups, sku) => {
    const key = sku.color.trim().toLocaleLowerCase('vi-VN');
    const group = groups.get(key) || { color: sku.color, skus: [], onHand: 0, reserved: 0 };
    group.skus.push(sku); group.onHand += sku.onHandQty || 0; group.reserved += sku.reservedQty || 0;
    groups.set(key, group); return groups;
  }, new Map()).values()].map((group) => ({ ...group, stopped: group.skus.every((sku) => sku.discontinuedAt) })), [selected]);
  /** Các tên màu không tạo được mã hoặc trùng mã với màu khác sau khi bỏ dấu. */
  const colorCodeProblem = useMemo(() => {
    const seen = new Map();
    for (const color of colorList) {
      const code = toColorCode(color);
      if (!code) return `Màu "${color}" cần có chữ hoặc số.`;
      if (seen.has(code)) return `Màu "${color}" và "${seen.get(code)}" trùng mã ${code}. Hãy đặt tên màu khác nhau.`;
      seen.set(code, color);
    }
    return '';
  }, [colorList]);

  /** UC-030 - Tải sản phẩm và các SKU để chỉnh sửa hoặc chọn khi nhận hàng. */
  const loadProductConfiguration = async (id) => {
    setBusy(true); setError('');
    try {
      let response;
      try {
        response = await productService.getConfiguration(id);
        await offlineCatalogStore.put('catalog', ownerId, `product:${id}`, response.data);
      } catch (requestError) {
        const cached = await offlineCatalogStore.get('catalog', ownerId, `product:${id}`);
        if (!cached) throw new Error('Sản phẩm này chưa được tải đầy đủ trên thiết bị.');
        response = { data: cached };
      }
      setSelected(response.data);
      setSkuEdits(Object.fromEntries(response.data.skus.map((sku) => [sku.id || sku._id,
        { color: sku.color, size: sku.size, retailPrice: String(sku.retailPrice) }])));
      setSelectedSkuIds([]);
      setEditingCatalog(false);
      setShowVariantPanel(false);
      setShowFieldErrors(false);
      setCatalog(catalogFromProduct(response.data.product));
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** Ghi IndexedDB trước khi đồng bộ; mất response vẫn giữ cùng mã thao tác cố định. */
  const submitCatalogChange = async (change, media = []) => {
    if (!ownerId) throw new Error('Cần đăng nhập trước khi lưu dữ liệu sản phẩm.');
    const operation = await queueCatalogChange(ownerId, change, media);
    await syncCatalogChanges(ownerId);
    let saved = (await getPendingCatalogChanges(ownerId)).find((item) => item.operationId === operation.operationId);
    if (saved?.status === 'NEEDS_ACTION') {
      setPendingTab('action'); setShowPending(true);
      throw new Error(saved.errorCode === 'VERSION_CONFLICT'
        ? 'Sản phẩm đã có thay đổi trên hệ thống. Cần kiểm tra trước khi lưu.'
        : `${saved.lastError}. Dữ liệu vẫn được giữ trong mục Cần xử lý.`);
    }
    if (resolvingOperationId) {
      const all = await getPendingCatalogChanges(ownerId);
      const original = all.find((item) => item.operationId === resolvingOperationId);
      for (const related of all.filter((item) => item.status === 'NEEDS_ACTION' && item.serverEntityId === original?.serverEntityId)) {
        await resolveCatalogOperation(ownerId, related, 'SUPERSEDED', { supersededBy: operation.operationId });
      }
      setResolvingOperationId(null);
      setConflictView(null);
      await syncCatalogChanges(ownerId);
      saved = (await getPendingCatalogChanges(ownerId)).find((item) => item.operationId === operation.operationId);
    }
    setMessage(saved?.status === 'DONE' ? 'Đã đồng bộ.' : 'Đã lưu trên thiết bị — sẽ đồng bộ khi kết nối trở lại.');
    return saved;
  };

  // Xem chi tiết xung đột khi đồng bộ thao tác offline
  const inspectConflict = async (operation) => {
    try {
      const response = operation.serverEntityId ? await productService.getConfiguration(operation.serverEntityId) : null;
      setConflictView({ operation, current: response?.data || null, selections: {} });
    } catch (error) { setError(error.message); }
  };

  // Xử lý xung đột: dùng dữ liệu hiện tại trên máy chủ
  const useCurrentCatalog = async () => {
    const { operation, current } = conflictView;
    if (!window.confirm('Bỏ các thay đổi cục bộ của thao tác này? Dữ liệu trên hệ thống sẽ được giữ nguyên.')) return;
    await resolveCatalogOperation(ownerId, operation, 'DISCARDED');
    const related = (await getPendingCatalogChanges(ownerId)).filter((item) => item.status === 'NEEDS_ACTION' && item.serverEntityId === operation.serverEntityId);
    for (const item of related) await resolveCatalogOperation(ownerId, item, 'DISCARDED');
    if (current) await loadProductConfiguration(operation.serverEntityId);
    setConflictView(null);
  };

  // Xử lý xung đột: sửa lại thay đổi bị xung đột
  const editConflictingChange = async () => {
    const { operation, current } = conflictView;
    const selectedPayload = Object.fromEntries(Object.entries(operation.payload).filter(([key]) => conflictView.selections?.[key] !== 'current'));
    if (!current) {
      setMode('new'); setSelected(null);
      setCatalog({ ...withProductCode(selectedPayload), basePrice: String(selectedPayload.basePrice ?? '') });
      setColors((selectedPayload.variants || []).map((item) => item.color).join(', '));
      setSelectedSizes([...new Set((selectedPayload.variants || []).map((item) => item.size))]);
    } else {
      await loadProductConfiguration(operation.serverEntityId);
      if (operation.operationType === 'UPDATE_PRODUCT') {
        setCatalog((value) => ({ ...value, ...selectedPayload,
          basePrice: String(selectedPayload.basePrice ?? value.basePrice) }));
        setEditingCatalog(true);
      } else if (['UPDATE_SKU_PRICE', 'UPDATE_SKU'].includes(operation.operationType)) {
        setSkuEdits((value) => ({ ...value, [operation.payload.skuId]: { ...value[operation.payload.skuId],
          ...selectedPayload, retailPrice: selectedPayload.retailPrice == null
            ? value[operation.payload.skuId]?.retailPrice : String(selectedPayload.retailPrice) } }));
        setEditingCatalog(true);
      } else if (operation.operationType === 'ADD_VARIANTS') {
        const variant = selectedPayload.variants[0];
        setNewVariant({ color: variant.color, size: variant.size, retailPrice: String(variant.retailPrice ?? '') });
        setShowVariantPanel(true);
      }
    }
    setResolvingOperationId(operation.operationId);
    setConflictView(null);
  };

  /** UC-029 - Tạo sản phẩm (bán ngay, khóa mã) cùng các SKU màu và size trước khi tải ảnh/video.
   * Khi mất mạng, thao tác chờ trong hàng đợi của thiết bị và được gửi khi có mạng trở lại. */
  const createProductConfiguration = async () => {
    if (busy) return;
    const variants = combinations.filter((item) => !excluded.includes(item.key)).map((item) => ({
      color: item.color, size: item.size, retailPrice: prices[item.key] === undefined || prices[item.key] === '' ? Number(catalog.basePrice) : Number(prices[item.key]),
    }));
    if (!catalog.productName.trim() || !catalog.category.trim() || !isValidProductCode(catalog.productCode) || catalog.basePrice === '' || variants.length === 0) {
      setShowFieldErrors(true);
      setError('Nhập đủ thông tin sản phẩm và chọn ít nhất một tổ hợp màu–size.'); return;
    }
    if (colorCodeProblem) { setShowFieldErrors(true); setError(colorCodeProblem); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      // UC-029 - Gom ảnh đại diện, video và ảnh phụ chọn từ máy thành danh sách tệp đi kèm thao tác tạo sản phẩm;
      // tệp được tải lên Cloudinary sau khi máy chủ tạo xong sản phẩm (xem uploadFiles trong offlineCatalogSync.js).
      const media = [files.image && { kind: 'image', file: files.image }, files.video && { kind: 'video', file: files.video },
        ...files.additional.map((file) => ({ kind: 'additional', file }))].filter(Boolean);
      const saved = await submitCatalogChange({ operationType: 'CREATE', localEntityId: requestId.current,
        payload: { ...catalog, basePrice: Number(catalog.basePrice), variants }, label: catalog.productName }, media);
      await offlineCatalogStore.remove('drafts', ownerId, 'new-product');
      if (saved?.status === 'DONE') {
        const product = saved.serverResult.product;
        const productId = product.id || product._id;
        await loadProductConfiguration(productId);
        productService.list().then((result) => setProducts(result.data.products)).catch(() => {});
        setSelectedSkuIds(saved.serverResult.skus.map((sku) => sku.id || sku._id));
        setMode('existing');
        navigate('/warehouse/finished-goods', {
          state: { configuredSkuIds: saved.serverResult.skus.map((sku) => sku.id || sku._id) } });
      } else {
        startNewProduct();
        setMessage('Đã lưu trên thiết bị — sẽ đồng bộ khi kết nối trở lại.');
      }
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** UC-031 - Lưu thông tin sản phẩm đã có (không bao giờ đổi mã) và ảnh/video mới.
   * activate chỉ dùng cho bản nháp được lưu bởi phiên bản cũ. */
  const updateProductCatalog = async ({ activate = false } = {}) => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const changed = Object.fromEntries(Object.entries({ ...catalog, basePrice: Number(catalog.basePrice) })
        .filter(([key, value]) => key !== 'productCode' && value !== selected.product[key]));
      if (activate) changed.status = 'ACTIVE';
      if (!Object.keys(changed).length && !files.image && !files.video && !files.additional.length) {
        setMessage('Không có thay đổi để lưu.'); return;
      }
      // UC-031 - Gom ảnh đại diện, video và ảnh phụ mới chọn từ máy thành danh sách tệp đi kèm thao tác sửa sản phẩm
      const media = [files.image && { kind: 'image', file: files.image }, files.video && { kind: 'video', file: files.video },
        ...files.additional.map((file) => ({ kind: 'additional', file }))].filter(Boolean);
      const baseline = Object.fromEntries(Object.keys(changed).map((key) => [key, selected.product[key] ?? '']));
      // Chỉ đổi ảnh/video vẫn cần gửi một trường để thao tác mang theo version của sản phẩm.
      const saved = await submitCatalogChange({ operationType: 'UPDATE_PRODUCT', baseline,
        serverEntityId: selected.product.id || selected.product._id, baseVersion: selected.product.version ?? 0,
        payload: Object.keys(changed).length ? changed : { productName: selected.product.productName },
        label: selected.product.productName }, media);
      await offlineCatalogStore.remove('drafts', ownerId, `product:${selected.product.id || selected.product._id}`);
      if (saved?.status === 'DONE') {
        const previouslySelected = selectedSkuIds;
        await loadProductConfiguration(selected.product.id || selected.product._id);
        setSelectedSkuIds(previouslySelected);
        setFiles({ image: null, video: null, additional: [] });
      }
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** UC-032 - Thêm các biến thể màu và size mới và chọn SKU vừa tạo. */
  const addProductVariant = async () => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const variant = {
        color: newVariant.color, size: newVariant.size,
        retailPrice: newVariant.retailPrice === '' ? undefined : Number(newVariant.retailPrice),
      };
      const saved = await submitCatalogChange({ operationType: 'ADD_VARIANTS',
        serverEntityId: selected.product.id || selected.product._id, baseVersion: selected.product.version ?? 0,
        payload: { variants: [variant] }, label: `${selected.product.productName} · ${variant.color}/${variant.size}` });
      if (saved?.status === 'DONE') {
        const previouslySelected = selectedSkuIds;
        await loadProductConfiguration(selected.product.id || selected.product._id);
        setSelectedSkuIds([...previouslySelected, ...saved.serverResult.skus.map((sku) => sku.id || sku._id)]);
      }
      setNewVariant({ color: '', size: 'M', retailPrice: '' }); setShowVariantPanel(false);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** Đặt lại form và bắt đầu một yêu cầu tạo sản phẩm mới. */
  const startNewProduct = () => {
    requestId.current = crypto.randomUUID();
    draftRef.current = null;
    setMode('new'); setSelected(null); setSelectedSkuIds([]);
    setCatalog(blank); setColors(''); setSelectedSizes([]); setExcluded([]); setPrices({});
    setFiles({ image: null, video: null, additional: [] });
    setError(''); setMessage(''); setShowCombinations(false); setShowFieldErrors(false);
  };

  /** UC-035 - Giữ file Excel đã xem trước tách biệt với yêu cầu ghi dữ liệu. */
  const previewExcelImport = async () => {
    if (!importFile || busy) return;
    setBusy(true); setError(''); setMessage(''); setImportPreview(null);
    try {
      const preview = await previewProductWorkbook(importFile, products.map((item) => item.category).filter(Boolean),
        products.map((item) => item.productCode).filter(Boolean));
      setImportPreview(preview);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /**
   * UC-035 - Import sản phẩm và biến thể từ file Excel đã kiểm tra (importPreview: danh sách sản phẩm đọc từ file
   * và các dòng lỗi), lưu vào danh mục trên máy chủ.
   * Các bước xử lý:
   *  1. Băm SHA-256 nội dung file và tạo mã lần import (importId) mới cho mỗi lần bấm Import.
   *  2. Lưu các dòng lỗi của file vào hàng chờ trên máy (loại IMPORT_ROW_ERROR, trạng thái REVIEW) để xem lại.
   *  3. Mỗi sản phẩm hợp lệ thành một thao tác IMPORT_PRODUCT trong hàng chờ trên máy (IndexedDB),
   *     mã thao tác = SHA-256(mã file + mã lần import + mã sản phẩm).
   *  4. Gọi syncCatalogChanges gửi lần lượt các thao tác lên máy chủ (máy chủ tạo sản phẩm, SKU, tải ảnh lên Cloudinary).
   *  5. Tải lại danh sách sản phẩm, đếm số thao tác của lần import này đã lưu / còn chờ / cần xử lý và báo cho người dùng;
   *     có mục cần xử lý thì tự mở bảng "Dữ liệu cần đồng bộ".
   */
  const submitExcelImport = async () => {
    if (!importFile || !importPreview || !importPreview.products.length || busy) return;
    setBusy(true); setError(''); setMessage('');
    // UC-035 - Mốc thời gian bắt đầu, dùng để chỉ đếm các thao tác của lần import này
    const startedAt = Date.now();
    try {
      const digest = await crypto.subtle.digest('SHA-256', await importFile.arrayBuffer());
      const fileHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      // UC-035 - Bước 1: mã của lần import này; mỗi lần bấm Import là một lần import riêng (kể cả cùng một file)
      const importId = crypto.randomUUID();
      // UC-035 - Bước 2: lưu từng dòng lỗi của file để người dùng xem lại trong lịch sử đồng bộ
      for (const issue of importPreview.errors) {
        const operationId = `${fileHash.slice(0, 24)}_${importId.slice(0, 8)}_row_${issue.row}`;
        await offlineCatalogStore.put('operations', ownerId, operationId, {
          operationId, operationType: 'IMPORT_ROW_ERROR', ownerUserId: String(ownerId),
          localEntityId: operationId, payload: { fileName: importFile.name, row: issue.row },
          label: `${importFile.name} · dòng ${issue.row}`, status: 'REVIEW',
          retryCount: 0, lastError: issue.message, createdAt: Date.now(), updatedAt: Date.now(),
        });
      }
      // UC-035 - Bước 3: mỗi sản phẩm hợp lệ thành một thao tác IMPORT_PRODUCT trong hàng chờ trên máy,
      // mã thao tác = SHA-256(mã file + mã lần import + mã sản phẩm)
      for (const product of importPreview.products) {
        const operationId = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
          new TextEncoder().encode(`${fileHash}:${importId}:${product.productCode}`))), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 40);
        await queueCatalogChange(ownerId, { operationId, operationType: 'IMPORT_PRODUCT',
          localEntityId: operationId, payload: product, label: `${product.productCode} · dòng ${product.rows.join(', ')}` });
      }
      // UC-035 - Bước 4: gửi các thao tác trong hàng chờ lên máy chủ
      await syncCatalogChanges(ownerId);
      const result = await productService.list().catch(() => null);
      if (result) setProducts(result.data.products);
      setImportFile(null);
      // UC-035 - Bước 5: đếm kết quả lần import (đã lưu lên hệ thống / còn chờ đồng bộ / cần xử lý) và báo cho người dùng
      const latest = await getPendingCatalogChanges(ownerId);
      setPendingChanges(latest);
      const imported = latest.filter((item) => item.operationType === 'IMPORT_PRODUCT' && item.createdAt >= startedAt);
      const done = imported.filter((item) => item.status === 'DONE').length;
      const failed = imported.filter((item) => item.status === 'NEEDS_ACTION').length;
      const waiting = imported.length - done - failed;
      setMessage(`Import ${importPreview.productCount} sản phẩm: ${done} đã lưu lên hệ thống` +
        `${waiting ? `, ${waiting} đang chờ đồng bộ` : ''}${failed ? `, ${failed} cần xử lý` : ''}.` +
        `${waiting || failed ? ' Bấm nút đồng bộ ở cuối trang để xem chi tiết.' : ''}`);
      // UC-035 - Có sản phẩm cần xử lý (ví dụ mã đã tồn tại) thì mở ngay bảng "Dữ liệu cần đồng bộ" để người dùng thấy lỗi
      if (failed) setShowPending(true);
    } catch (requestError) {
      setError(requestError.message);
      // Giữ lại các dòng đã xem và file khi lưu cục bộ thất bại.
    } finally { setBusy(false); }
  };

  /** UC-034 - Cập nhật giá SKU. Màu và size là một phần của mã SKU nên không đổi được. */
  const updateSkuDetails = async (sku) => {
    const skuId = sku.id || sku._id;
    if (!selected || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const retailPrice = skuEdits[skuId]?.retailPrice;
      if (retailPrice === '' || retailPrice == null || !Number.isFinite(Number(retailPrice)) || Number(retailPrice) < 0) {
        setError('Nhập giá bán từ 0 ₫.'); return;
      }
      const changed = Number(retailPrice) !== sku.retailPrice ? { retailPrice: Number(retailPrice) } : {};
      if (!Object.keys(changed).length) { setMessage('Không có thay đổi SKU để lưu.'); return; }
      const saved = await submitCatalogChange({ operationType: 'UPDATE_SKU',
        serverEntityId: selected.product.id || selected.product._id, baseVersion: sku.version ?? 0,
        payload: { skuId, ...changed }, label: sku.skuCode });
      if (saved?.status === 'DONE') setSelected((current) => ({ ...current,
        skus: current.skus.map((item) => (item.id || item._id) === skuId ? saved.serverResult.sku : item) }));
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** UC-034 - Ngừng hoặc mở bán lại mọi size của một màu. SKU được giữ lại để hàng hoàn vẫn nhập lại được. */
  const setColorActive = async (group, isActive) => {
    if (!selected || busy) return;
    const warning = isActive
      ? `Bán lại màu "${group.color}"?`
      : `Ngừng bán màu "${group.color}"? Seller sẽ không bán được màu này nữa.` +
        `${group.onHand ? `\nCòn tồn ${group.onHand} chiếc.` : ''}${group.reserved ? `\nĐang giữ ${group.reserved} chiếc cho đơn đã tạo (đơn đó vẫn xử lý bình thường).` : ''}`;
    if (!window.confirm(warning)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const saved = await submitCatalogChange({ operationType: 'SET_COLOR_ACTIVE',
        serverEntityId: selected.product.id || selected.product._id, baseVersion: selected.product.version ?? 0,
        payload: { color: group.color, isActive }, label: `${selected.product.productName} · ${isActive ? 'Bán lại' : 'Ngừng bán'} ${group.color}` });
      if (saved?.status === 'DONE') {
        const previouslySelected = selectedSkuIds;
        await loadProductConfiguration(selected.product.id || selected.product._id);
        const stoppedIds = new Set(group.skus.map((sku) => sku.id || sku._id));
        setSelectedSkuIds(isActive ? previouslySelected : previouslySelected.filter((id) => !stoppedIds.has(id)));
      }
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  /** Chuyển giữa sản phẩm mới và sản phẩm có sẵn mà vẫn giữ bản nháp chưa lưu. */
  const switchProductMode = (nextMode) => {
    if (nextMode === mode) return;
    if (mode === 'new' && (catalog.productName || catalog.productCode || colors || selectedSizes.length || files.image || files.additional.length) &&
      !window.confirm('Dữ liệu cấu hình mới chưa lưu. Chuyển chế độ? Dữ liệu sẽ được giữ để bạn quay lại.')) return;
    if (mode === 'new') draftRef.current = { catalog, colors, selectedSizes, excluded, prices, files, showCombinations, requestId: requestId.current };
    if (nextMode === 'new') {
      if (draftRef.current) {
        const draft = draftRef.current;
        setCatalog(draft.catalog); setColors(draft.colors); setSelectedSizes(draft.selectedSizes);
        setExcluded(draft.excluded); setPrices(draft.prices); setFiles(draft.files);
        setShowCombinations(draft.showCombinations); requestId.current = draft.requestId;
      } else startNewProduct();
    }
    setMode(nextMode);
    setError('');
  };

  const catalogFields = <div className="product-fields">
    <label className="product-field product-field-wide">Tên sản phẩm <b>*</b><input value={catalog.productName} maxLength={200} placeholder="Ví dụ: Áo thun cổ tròn basic" onChange={(event) => setCatalog({ ...catalog, productName: event.target.value })} />{showFieldErrors && !catalog.productName.trim() && <small className="product-field-error">Vui lòng nhập tên sản phẩm.</small>}</label>
    <label className="product-field">Mã sản phẩm <b>*</b><input value={catalog.productCode} maxLength={20} placeholder="Ví dụ: AL186" disabled={codeLocked} title={codeLocked ? 'Mã sản phẩm không sửa được sau khi đã thêm' : undefined} onChange={(event) => setCatalog({ ...catalog, productCode: normalizeProductCode(event.target.value) })} />{codeLocked ? <small>Mã sản phẩm không sửa được sau khi đã thêm.</small> : <small>Kiểm tra kỹ: sau khi thêm sản phẩm, mã sẽ khóa và không sửa được nữa.</small>}{showFieldErrors && !codeLocked && !isValidProductCode(catalog.productCode) && <small className="product-field-error">{PRODUCT_CODE_HINT}</small>}</label>
    <label className="product-field">Danh mục <b>*</b><input list="product-categories" value={catalog.category} maxLength={100} placeholder="Chọn hoặc nhập danh mục" onChange={(event) => setCatalog({ ...catalog, category: event.target.value })} /><datalist id="product-categories">{[...new Set(products.map((item) => item.category).filter(Boolean))].map((category) => <option key={category} value={category} />)}</datalist>{showFieldErrors && !catalog.category.trim() && <small className="product-field-error">Vui lòng chọn danh mục.</small>}</label>
    <label className="product-field">Giá bán cơ bản (₫) <b>*</b><CurrencyInput min="0" value={catalog.basePrice} placeholder="0" onChange={(event) => setCatalog({ ...catalog, basePrice: event.target.value })} />{showFieldErrors && (catalog.basePrice === '' || Number(catalog.basePrice) < 0) && <small className="product-field-error">Nhập giá bán từ 0 ₫.</small>}</label>
    <label className="product-field product-field-wide">Mô tả<textarea rows={3} maxLength={2000} value={catalog.description} placeholder="Thông tin nhận diện sản phẩm" onChange={(event) => setCatalog({ ...catalog, description: event.target.value })} /></label>
  </div>;
  // UC-029, UC-031 - Ô chọn ảnh đại diện, video và ảnh phụ từ máy; tệp chọn được giữ trong state files
  // (image, video, additional) cho tới khi bấm lưu sản phẩm.
  const mediaFields = <div className="product-media-fields">
    <label className="product-upload">Ảnh đại diện<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFiles((current) => ({ ...current, image: event.target.files?.[0] || null }))} /></label>
    {files.image && <span className="product-file-name">{files.image.name} <button type="button" onClick={() => setFiles((current) => ({ ...current, image: null }))}>Bỏ chọn</button></span>}
    {imagePreview && <img src={imagePreview} alt="Ảnh sản phẩm sẽ tải lên" style={{ maxWidth: 180, maxHeight: 180, objectFit: 'contain' }} />}
    <label className="product-upload">Ảnh bổ sung<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => setFiles((current) => ({ ...current, additional: [...(event.target.files || [])] }))} /></label>
    {files.additional.length > 0 && <span className="product-file-name">Đã chọn {files.additional.length} ảnh <button type="button" onClick={() => setFiles((current) => ({ ...current, additional: [] }))}>Bỏ chọn</button></span>}
    <label className="product-upload">Video sản phẩm<input type="file" accept="video/mp4,video/webm" onChange={(event) => setFiles((current) => ({ ...current, video: event.target.files?.[0] || null }))} /></label>
    <small>Ảnh JPG, PNG, WebP tối đa 10 MB. Video MP4, WebM tối đa 100 MB. Tệp được tải lên sau khi lưu sản phẩm.</small>
  </div>;

  // Bật / tắt class trên body cho chế độ chọn
  useEffect(() => {
    if (selected && mode === 'existing') {
      document.body.classList.add('has-selection');
    } else {
      document.body.classList.remove('has-selection');
    }
    return () => document.body.classList.remove('has-selection');
  }, [selected, mode]);

  return <main className="ara-page product-configuration-page" style={PAGE_CONTAINER_STYLE}>
    <nav className="ara-breadcrumb" aria-label="Đường dẫn">
      <Link to="/">Trang chủ</Link>
      <span className="ara-breadcrumb-separator">/</span>
      <Link to="/warehouse/finished-goods">Kho thành phẩm</Link>
      <span className="ara-breadcrumb-separator">/</span>
      <span>Cấu hình sản phẩm</span>
    </nav>

    <header className="wms-page-header">
      <WarehousePageTitle icon="product" eyebrow="QUẢN LÝ KHO / NHẬP TỪ XƯỞNG" title="Cấu hình sản phẩm" />
    </header>

    <ol className="ara-stepper" aria-label="Tiến trình nhập kho">
      <li className="ara-step-current"><span className="ara-step-number">01</span><span className="ara-step-label">Cấu hình sản phẩm</span></li>
      <li><span className="ara-step-number">02</span><span className="ara-step-label">Kiểm nhận</span></li>
      <li><span className="ara-step-number">03</span><span className="ara-step-label">Xác nhận nhập kho</span></li>
    </ol>

    {!selected && <>
      <div className="ara-mode-cards">
        <button type="button" className={`ara-mode-card ${mode === 'new' ? 'is-active' : ''}`} aria-pressed={mode === 'new'} onClick={() => switchProductMode('new')}>
          <span className="ara-mode-icon">＋</span>
          <div className="ara-mode-content">
            <strong className="ara-mode-title">Tạo sản phẩm mới</strong>
            <small className="ara-mode-desc">Mẫu sản phẩm chưa có trong danh mục</small>
          </div>
          <span className="ara-mode-check">✓</span>
        </button>
        <button type="button" className={`ara-mode-card ${mode === 'existing' ? 'is-active' : ''}`} aria-pressed={mode === 'existing'} onClick={() => switchProductMode('existing')}>
          <span className="ara-mode-icon">▤</span>
          <div className="ara-mode-content">
            <strong className="ara-mode-title">Sản phẩm hiện có</strong>
            <small className="ara-mode-desc">Nhập thêm hàng cho mẫu đã được lưu</small>
          </div>
          <span className="ara-mode-check">✓</span>
        </button>
      </div>
    </> }
    {error && <div className="ara-alert ara-alert-error" role="alert">{error}</div>}
    {message && <div className="ara-alert ara-alert-success" role="status">{message}</div>}
    {draftNotice && <div className="ara-alert ara-alert-info">{draftNotice}</div>}

    {mode === 'new' && <>
      <section className="product-card product-excel-import">
        <div className="product-card-head"><div><h2>Import sản phẩm từ Excel</h2><p>Dùng file .xlsx để thêm nhiều sản phẩm và biến thể.</p></div></div>
        <label className="product-upload">File Excel (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(event) => { setImportFile(event.target.files?.[0] || null); setImportPreview(null); setError(''); }} /></label>
        <p className="product-muted">Số lượng trong file không được ghi vào tồn kho. Hàng được kiểm nhận ở bước tiếp theo.</p><p className="product-muted">Các dòng cùng "Mã sản phẩm" (ví dụ AL186, không dấu gạch) gộp thành một sản phẩm; mỗi dòng là một màu × size. Màu lấy từ cột "Màu" nếu có, nếu không lấy từ tên dạng "Áo len - Kem". Mã SKU được tạo tự động: AL186-KEM-M.</p>
        <div className="product-inline-actions"><button className="ara-btn ara-btn-secondary" type="button" disabled={!importFile || busy} onClick={previewExcelImport}>Kiểm tra file</button><button className="ara-btn ara-btn-gold" type="button" disabled={!importPreview?.products?.length || busy} onClick={submitExcelImport}>Import {importPreview?.productCount || 0} sản phẩm</button></div>
        {importPreview && <div className="product-import-preview"><p><strong>{importPreview.productCount} sản phẩm · {importPreview.variantCount} biến thể</strong></p>{importPreview.errors.length > 0 && <div className="ara-alert ara-alert-error" role="alert"><strong>{importPreview.errors.length} dòng cần sửa:</strong><ul>{importPreview.errors.slice(0, 20).map((item, index) => <li key={`${item.row}-${index}`}>Dòng {item.row}: {item.message}</li>)}</ul></div>}<div className="product-table-scroll"><table className="product-table"><thead><tr><th>Mã sản phẩm</th><th>Tên sản phẩm</th><th>Màu</th><th>Biến thể</th></tr></thead><tbody>{importPreview.products.map((product) => <tr key={product.productCode}><td>{product.productCode}</td><td>{product.productName}</td><td>{[...new Set((product.variants || []).map((variant) => variant.color))].join(', ')}</td><td title={(product.variants || []).map((variant) => variant.skuCode).join('\n')}>{product.variants?.length || 0}</td></tr>)}</tbody></table></div></div>}
      </section>
      <div className="product-layout">
        <div className="product-main-column">
          <section className="product-card"><div className="product-card-head"><div><h2>Thông tin chung</h2><p>Nhận diện mẫu sản phẩm trong danh mục.</p></div></div>{catalogFields}<div className="product-readonly"><span>Mã SKU</span><strong>{catalog.productCode ? `${catalog.productCode}-MÀU-SIZE` : 'Mã sản phẩm-MÀU-SIZE'}</strong></div></section>
          <section className="product-card"><div className="product-card-head"><div><h2>Màu sắc và kích cỡ</h2><p>Chọn các tổ hợp thực tế của mẫu.</p></div></div><label className="product-field">Màu sắc <b>*</b><textarea rows={2} value={colors} onChange={(event) => setColors(event.target.value)} placeholder="Ví dụ: Trắng, Đen" />{showFieldErrors && !colorList.length && <small className="product-field-error">Nhập ít nhất một màu.</small>}</label><div className="product-chips">{colorList.map((color) => <span className="product-chip" key={color}>{color}{toColorCode(color) ? ` · ${toColorCode(color)}` : ''}</span>)}</div>{colorCodeProblem && <small className="product-field-error">{colorCodeProblem}</small>}<span className="product-field-label">Kích cỡ <b>*</b></span><div className="product-size-list">{sizes.map((size) => <label className={`product-size ${selectedSizes.includes(size) ? 'active' : ''}`} key={size}><input type="checkbox" checked={selectedSizes.includes(size)} onChange={(event) => setSelectedSizes((current) => event.target.checked ? [...current, size] : current.filter((item) => item !== size))} />{size}</label>)}</div>{showFieldErrors && !selectedSizes.length && <small className="product-field-error">Chọn ít nhất một kích cỡ.</small>}<button className="ara-btn ara-btn-secondary" type="button" disabled={!combinations.length} onClick={() => setShowCombinations(true)}>Tạo danh sách biến thể ({combinations.length})</button>
            {showCombinations && <div className="product-variant-block"><div className="product-variant-toolbar"><strong>Danh sách biến thể</strong><div className="product-apply-price"><CurrencyInput aria-label="Giá áp dụng cho tất cả" min="0" value={bulkPrice} placeholder="Giá cho tất cả (₫)" onChange={(event) => setBulkPrice(event.target.value)} /><button className="ara-btn ara-btn-secondary" type="button" disabled={bulkPrice === ''} onClick={() => setPrices((current) => ({ ...current, ...Object.fromEntries(combinations.map((item) => [item.key, bulkPrice])) }))}>Áp dụng</button></div></div><div className="product-table-scroll"><table className="product-table"><thead><tr><th>Sử dụng</th><th>Màu</th><th>Size</th><th>Mã SKU</th><th>Giá bán (₫)</th></tr></thead><tbody>{combinations.map((item) => <tr key={item.key}><td><input type="checkbox" aria-label={`Sử dụng ${item.color} ${item.size}`} checked={!excluded.includes(item.key)} onChange={(event) => setExcluded((current) => event.target.checked ? current.filter((key) => key !== item.key) : [...current, item.key])} /></td><td>{item.color}</td><td>{item.size}</td><td style={{ whiteSpace: 'nowrap' }}>{previewSkuCode(catalog.productCode, item.color, item.size) || '—'}</td><td><CurrencyInput min="0" aria-label={`Giá ${item.color} ${item.size}`} placeholder={formatVndInput(catalog.basePrice) || 'Giá cơ bản'} value={prices[item.key] ?? ''} onChange={(event) => setPrices((current) => ({ ...current, [item.key]: event.target.value }))} /></td></tr>)}</tbody></table></div><p className="product-count">Đã chọn {activeCombinations.length} biến thể</p>{showFieldErrors && !activeCombinations.length && <small className="product-field-error">Chọn ít nhất một biến thể.</small>}</div>}
          </section>
        </div>
        <aside className="product-side-column"><section className="product-card"><h2>Hình ảnh sản phẩm</h2><div className="product-image-placeholder">{imagePreview ? <img src={imagePreview} alt="Ảnh sản phẩm sẽ tải lên" /> : <span>Chưa chọn ảnh đại diện</span>}</div>{mediaFields}</section><section className="product-card product-summary"><h2>Tóm tắt cấu hình</h2><dl><div><dt>Sản phẩm</dt><dd>{catalog.productName || 'Chưa nhập tên'}</dd></div><div><dt>Biến thể đã chọn</dt><dd>{activeCombinations.length}</dd></div></dl><p>Barcode từng chiếc được tạo sau khi xác nhận nhập kho.</p></section></aside>
        <div className="product-action-bar"><span>{busy ? 'Đang lưu cấu hình...' : 'Cấu hình chưa được lưu'}</span><div><Link className="ara-btn ara-btn-secondary" to="/warehouse/finished-goods">Hủy</Link><button className="ara-btn ara-btn-gold" type="button" disabled={busy} onClick={() => createProductConfiguration()}>Lưu và tiếp tục kiểm nhận →</button></div></div>
      </div>
    </>}

    {mode === 'existing' && !selected && discontinuedStock.length > 0 && <div className="ara-alert ara-alert-info" role="status">
      <strong>{discontinuedStock.length} SKU ngừng bán vẫn còn hàng trong kho</strong> (thường là hàng hoàn đã nhập lại). Mở sản phẩm để <strong>Bán lại</strong> màu đó, hoặc xuất thanh lý / hủy qua phiếu xuất kho.
      <ul className="product-discontinued-list">{discontinuedStock.slice(0, 10).map((item) => <li key={item.skuId}><button type="button" className="product-link-button" disabled={busy} onClick={() => loadProductConfiguration(item.productId)}>{item.skuCode}</button> · {item.productName} · tồn {item.onHandQty}{item.reservedQty ? ` · giữ ${item.reservedQty}` : ''}{item.defectQty ? ` · lỗi ${item.defectQty}` : ''}</li>)}</ul>
      {discontinuedStock.length > 10 && <small>… và {discontinuedStock.length - 10} SKU khác.</small>}
    </div>}
    {mode === 'existing' && !selected && <div className="ara-search-section">
      <div className="ara-searchbox">
        <svg className="ara-searchbox-icon" width="20" height="20" viewBox="0 0 20 20" fill="none"><circle cx="8.5" cy="8.5" r="5.75" stroke="currentColor" strokeWidth="1.5"/><path d="M12.5 12.5L16.5 16.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        <input className="ara-searchbox-input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên sản phẩm, mã sản phẩm hoặc mã SKU…" />
      </div>

      <p className="ara-results-caption">{candidates.length > 0 ? `Tìm thấy ${candidates.length} sản phẩm` : 'Không tìm thấy sản phẩm'}</p>

      <div className="ara-product-list">
        {candidates.length > 0 ? candidates.map((product) => <button type="button" className="ara-product-item" key={product.id} disabled={busy} onClick={() => loadProductConfiguration(product.id)}>
          <div className="ara-product-image">{product.thumbnailUrl ? <img src={product.thumbnailUrl} alt="" /> : <span className="ara-product-placeholder">ARA</span>}</div>
          <div className="ara-product-info">
            <strong className="ara-product-name">{product.productName}</strong>
            <small className="ara-product-meta">{product.productCode} · {product.category} · {product.skus.length} SKU</small>
          </div>
          <span className={`ara-badge ${productStatus(product)[1]}`}>{productStatus(product)[0]}</span>
          <span className="ara-product-action">Chọn →</span>
        </button>) : <div className="ara-empty-state">
          <strong>Không tìm thấy sản phẩm</strong>
          <p>Thử từ khóa khác hoặc tạo mẫu mới.</p>
          <button type="button" className="ara-btn ara-btn-secondary" onClick={startNewProduct}>Tạo sản phẩm mới</button>
        </div>}
      </div>
      {/* UC-035 - Thông báo kết quả và nút xem dữ liệu đồng bộ, đặt dưới danh sách sản phẩm */}
      {syncIndicator(true)}
    </div>}
    {/* UC-035 - Thanh đồng bộ ở màn tạo / sửa sản phẩm (không có danh sách sản phẩm): dính ở góc trên bên phải */}
    {!(mode === 'existing' && !selected) && syncIndicator(false)}
    {showPending && <div className="catalog-sync-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowPending(false); }}>
      <section className="catalog-sync-panel" role="dialog" aria-modal="true" aria-label="Dữ liệu cần đồng bộ">
        <header><h2>Dữ liệu cần đồng bộ</h2><button className="ara-modal-close" type="button" aria-label="Đóng" onClick={() => setShowPending(false)}>×</button></header>
        <div className="catalog-sync-tabs"><button type="button" onClick={() => setPendingTab('waiting')} aria-pressed={pendingTab === 'waiting'}>Đang chờ ({groupedCount(activeOperations)})</button><button type="button" onClick={() => setPendingTab('action')} aria-pressed={pendingTab === 'action'}>Cần xử lý ({groupedCount(actionOperations)})</button></div>
        {(pendingTab === 'waiting' ? activeGroupRows : actionGroupRows).map((item) => <article className="catalog-sync-item" key={item.serverEntityId || item.localEntityId || item.operationId}>
          <strong>{item.label}</strong><span>{({ CREATE: 'Tạo sản phẩm', UPDATE_PRODUCT: 'Sửa sản phẩm', ADD_VARIANTS: 'Thêm SKU', UPDATE_SKU_PRICE: 'Sửa giá SKU', UPDATE_SKU: 'Sửa SKU', IMPORT_PRODUCT: 'Import Excel', SET_COLOR_ACTIVE: 'Ngừng / bán lại màu' })[item.operationType] || item.operationType}{item.operationCount > 1 ? ` · ${item.operationCount} thao tác` : ''}</span>
          <small>{new Date(item.updatedAt || item.createdAt).toLocaleString('vi-VN')} · {({ QUEUED: 'Chờ đồng bộ', SYNCING: 'Đang gửi', RETRY_WAIT: 'Lỗi tạm thời', AUTH_REQUIRED: 'Đăng nhập để đồng bộ', NEEDS_ACTION: 'Cần xử lý' })[item.status]}</small>
          {item.status === 'NEEDS_ACTION' && <p>{item.errorCode === 'VERSION_CONFLICT' ? 'Sản phẩm đã có thay đổi trên hệ thống. Cần kiểm tra trước khi lưu.' : item.errorCode === 'PRODUCT_NOT_FOUND' ? 'Sản phẩm không còn tồn tại trên hệ thống.' : ['DUPLICATE_SAMPLE_CODE', 'DUPLICATE_PRODUCT_CODE'].includes(item.errorCode) ? 'Mã sản phẩm đã tồn tại.' : item.errorCode === 'PRODUCT_CODE_LOCKED' ? 'Mã sản phẩm đã khóa, không sửa được.' : item.lastError}</p>}
          {item.errorCode && <details><summary>Chi tiết lỗi</summary><code>{item.errorCode}: {item.lastError}</code></details>}
          {item.status === 'RETRY_WAIT' && <button type="button" className="ara-btn ara-btn-secondary" onClick={() => retryCatalogChange(ownerId, item)}>Thử lại</button>}
          {item.status === 'NEEDS_ACTION' && <button type="button" className="ara-btn ara-btn-gold" onClick={() => inspectConflict(item)}>{item.errorCode === 'VERSION_CONFLICT' ? 'Kiểm tra thay đổi' : 'Mở và sửa'}</button>}
          {item.status === 'NEEDS_ACTION' && <button type="button" className="ara-btn ara-btn-secondary" onClick={async () => {
            if (!window.confirm('Bỏ thay đổi trên thiết bị? Dữ liệu đã lưu trên hệ thống sẽ không bị xóa.')) return;
            for (const related of pendingChanges.filter((entry) => entry.status === 'NEEDS_ACTION' &&
              (entry.serverEntityId || entry.localEntityId || entry.operationId) === (item.serverEntityId || item.localEntityId || item.operationId))) {
              await resolveCatalogOperation(ownerId, related, 'DISCARDED');
            }
            setPendingChanges(await getPendingCatalogChanges(ownerId));
          }}>Bỏ thay đổi trên thiết bị</button>}
        </article>)}
        <details className="catalog-sync-history"><summary>Lịch sử hoàn tất ({pendingChanges.filter((item) => ['DONE', 'DISCARDED', 'SUPERSEDED'].includes(item.status)).length})</summary>
          {pendingChanges.filter((item) => ['DONE', 'DISCARDED', 'SUPERSEDED'].includes(item.status)).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 20).map((item) => <p key={item.operationId}>{item.label} · {item.status === 'DONE' ? 'Đã đồng bộ' : item.status === 'DISCARDED' ? 'Đã bỏ thay đổi' : 'Đã được thay thế'}</p>)}
        </details>
        {conflictView && <div className="catalog-conflict" role="dialog" aria-modal="true" aria-label="Kiểm tra thay đổi sản phẩm"><h3>Sản phẩm đã có thay đổi trên hệ thống. Cần kiểm tra trước khi lưu.</h3>
          <div className="ara-table-wrapper"><table className="ara-variant-table"><thead><tr><th>Trường</th><th>Khi bắt đầu sửa</th><th>Thay đổi của tôi</th><th>Hiện tại</th><th>Giữ</th></tr></thead><tbody>
            {Object.entries(conflictView.operation.payload).filter(([key]) => key !== 'variants' && key !== 'rows').map(([key, value]) => { const currentValue = conflictView.current?.product?.[key] ?? ''; return <tr key={key}><td>{key}</td><td>{String(conflictView.operation.baseline?.[key] ?? '—')}</td><td>{String(value)}</td><td>{String(currentValue)}</td><td><select aria-label={`Giữ giá trị ${key}`} value={conflictView.selections?.[key] || 'mine'} onChange={(event) => setConflictView((state) => ({ ...state, selections: { ...state.selections, [key]: event.target.value } }))}><option value="mine">Thay đổi của tôi</option><option value="current">Bản hệ thống</option></select></td></tr>; })}
          </tbody></table></div>
          <button className="ara-btn ara-btn-secondary" type="button" onClick={() => useCurrentCatalog().catch((failure) => setError(failure.message))}>Dùng bản trên hệ thống</button>
          <button className="ara-btn ara-btn-gold" type="button" onClick={() => editConflictingChange().catch((failure) => setError(failure.message))}>Chọn nội dung cần giữ</button>
          <button className="ara-btn ara-btn-secondary" type="button" onClick={() => setConflictView(null)}>Để xử lý sau</button>
        </div>}
      </section>
    </div>}
    {mode === 'existing' && selected && <>
      <div className="ara-chosen-product">
        <div className="ara-chosen-product-image">{selected.product.thumbnailUrl ? <img src={selected.product.thumbnailUrl} alt="" /> : <span className="ara-chosen-product-placeholder">ARA</span>}</div>
        <div className="ara-chosen-product-info">
          <p className="ara-chosen-product-code">{selected.product.productCode} · {selected.product.category}</p>
          <h2 className="ara-chosen-product-name">{selected.product.productName}</h2>
          <span className={`ara-badge ${productStatus(selected.product)[1]}`}>{productStatus(selected.product)[0]}</span>
        </div>
        <div className="ara-chosen-product-actions">
          <button type="button" className="ara-btn ara-btn-secondary" onClick={() => setShowVariantPanel(true)}>+ Thêm biến thể</button>
          <button type="button" className="ara-btn ara-btn-ghost" onClick={() => { setSelected(null); setSelectedSkuIds([]); }}>Chọn sản phẩm khác</button>
        </div>
      </div>

      <section className="product-card"><div className="product-card-head"><h2>Chỉnh sửa sản phẩm</h2><button className="ara-btn ara-btn-secondary" type="button" onClick={() => setEditingCatalog((value) => !value)}>{editingCatalog ? 'Đóng chỉnh sửa' : 'Chỉnh sửa thông tin'}</button></div>{editingCatalog && <>{catalogFields}{mediaFields}<div className="product-inline-actions">{isLegacyDraft(selected.product) && <button className="ara-btn ara-btn-secondary" type="button" disabled={busy} onClick={() => updateProductCatalog({ activate: true })}>Lưu và đưa vào bán</button>}<button className="ara-btn ara-btn-gold" type="button" disabled={busy} onClick={() => updateProductCatalog()}>Lưu thay đổi</button></div><h3>Giá từng SKU</h3><p className="product-muted">Màu và size là một phần của mã SKU nên không sửa được. Cần màu khác thì thêm biến thể mới và ngừng bán màu cũ.</p><div className="product-price-list product-sku-prices">{selected.skus.map((sku) => { const skuId = sku.id || sku._id; return <div key={skuId}><strong>{sku.skuCode}</strong><span>{sku.color} / {sku.size}</span><CurrencyInput aria-label={`Giá ${sku.skuCode}`} min="0" value={skuEdits[skuId]?.retailPrice ?? ''} onChange={(event) => setSkuEdits((current) => ({ ...current, [skuId]: { ...current[skuId], retailPrice: event.target.value } }))} /><button className="ara-btn ara-btn-secondary" type="button" disabled={busy} onClick={() => updateSkuDetails(sku)}>Lưu giá</button></div>; })}</div></>}</section>

      <section className="product-card"><div className="product-card-head"><div><h2>Màu sắc</h2><p>Ngừng bán một màu khi không kinh doanh nữa. Hàng hoàn của màu đã ngừng vẫn kiểm tra và nhập kho bình thường.</p></div></div>
        <div className="product-price-list product-color-list">{colorGroups.map((group) => <div key={group.color}><strong>{group.color}</strong><span>{group.skus.map((sku) => sku.size).join(', ')} · tồn {group.onHand}{group.reserved ? ` · giữ ${group.reserved}` : ''}</span><span className={`ara-badge ${group.stopped ? 'ara-badge-inactive' : isLegacyDraft(selected.product) ? 'ara-badge-draft' : 'ara-badge-active'}`}>{group.stopped ? 'Ngừng bán' : isLegacyDraft(selected.product) ? 'Nháp (bản cũ)' : 'Đang bán'}</span><button className="ara-btn ara-btn-secondary" type="button" disabled={busy} onClick={() => setColorActive(group, group.stopped)}>{group.stopped ? 'Bán lại' : 'Ngừng bán'}</button></div>)}</div>
      </section>

      <div className="ara-searchbox">
        <svg className="ara-searchbox-icon" width="20" height="20" viewBox="0 0 20 20" fill="none"><circle cx="8.5" cy="8.5" r="5.75" stroke="currentColor" strokeWidth="1.5"/><path d="M12.5 12.5L16.5 16.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        <input className="ara-searchbox-input" value={skuSearch} onChange={(event) => setSkuSearch(event.target.value)} placeholder="Tìm mã SKU, màu hoặc size…" />
      </div>

      <p className="ara-table-note">Chỉ chọn SKU có trong đợt giao này. Số lượng được kiểm nhận ở bước tiếp theo.</p>

      <div className="ara-table-wrapper">
        <table className="ara-variant-table">
          <thead>
            <tr>
              <th className="ara-th-check">
                <input type="checkbox" aria-label="Chọn tất cả SKU đang lọc" disabled={!selectableSkuIds.length} checked={selectableSkuIds.length > 0 && selectableSkuIds.every((id) => selectedSkuIds.includes(id))} onChange={(event) => setSelectedSkuIds((current) => event.target.checked ? [...new Set([...current, ...selectableSkuIds])] : current.filter((id) => !selectableSkuIds.includes(id)))} />
              </th>
              <th>Mã SKU</th>
              <th>Màu</th>
              <th>Size</th>
              <th>Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {filteredSkus.length > 0 ? filteredSkus.map((sku) => <tr key={sku.id || sku._id} className={selectedSkuIds.includes(sku.id || sku._id) ? 'is-selected' : ''}>
              <td className="ara-td-check">
                <input type="checkbox" aria-label={`Chọn ${sku.skuCode}`} disabled={!sku.isActive || !selected.product.isActive} checked={selectedSkuIds.includes(sku.id || sku._id)} onChange={(event) => setSelectedSkuIds((current) => event.target.checked ? [...current, sku.id || sku._id] : current.filter((id) => id !== (sku.id || sku._id)))} />
              </td>
              <td><strong className="ara-sku-code">{sku.skuCode}</strong></td>
              <td>{sku.color}</td>
              <td>{sku.size}</td>
              <td><span className={`ara-badge ${skuStatus(sku)[1]}`}>{skuStatus(sku)[0]}</span></td>
            </tr>) : <tr><td colSpan="5" className="ara-empty-row">Không có SKU phù hợp.</td></tr>}
          </tbody>
        </table>
      </div>

      <aside className="ara-summary-sidebar">
        <h3 className="ara-summary-title">Đợt kiểm nhận này</h3>
        <p className="ara-summary-product-name"><strong>{selected.product.productName}</strong></p>
        {selectedSkuIds.length > 0 ? <ul className="ara-summary-list">
          {selected.skus.filter((sku) => selectedSkuIds.includes(sku.id || sku._id)).map((sku) => <li key={sku.id || sku._id}>
            <span className="ara-summary-variant">{sku.color} / {sku.size}</span>
            <small className="ara-summary-sku-code">{sku.skuCode}</small>
          </li>)}
        </ul> : <p className="ara-summary-empty">Chưa chọn biến thể.</p>}
        <p className="ara-summary-note">Nhập số lượng thực nhận, đạt và trả sửa ở bước tiếp theo.</p>
      </aside>

      <div className="ara-bottom-bar">
        <span className="ara-bottom-bar-label">{selectedSkuIds.length} biến thể đã chọn</span>
        <div className="ara-bottom-bar-actions">
          <button className="ara-btn ara-btn-secondary" type="button" onClick={() => setSelected(null)}>Quay lại</button>
          <button className="ara-btn ara-btn-gold" type="button" disabled={busy || !selected.product.isActive || selectedSkuIds.length === 0} onClick={() => navigate('/warehouse/finished-goods')}>Xem kho thành phẩm →</button>
        </div>
      </div>
    </>}

    {showVariantPanel && selected && <div className="ara-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowVariantPanel(false); }}>
      <aside className="ara-modal-panel" aria-label="Thêm biến thể">
        <div className="ara-modal-header">
          <h2>Thêm biến thể</h2>
          <button type="button" className="ara-modal-close" onClick={() => setShowVariantPanel(false)} aria-label="Đóng">×</button>
        </div>
        <p className="ara-modal-subtitle">{selected.product.productCode} · {selected.product.productName}</p>
        <div className="ara-modal-body">
          <label className="ara-field">
            <span className="ara-field-label">Màu sắc <b>*</b></span>
            <input className="ara-field-input" value={newVariant.color} onChange={(event) => setNewVariant({ ...newVariant, color: event.target.value })} placeholder="Ví dụ: Trắng" />
          </label>
          <label className="ara-field">
            <span className="ara-field-label">Kích cỡ</span>
            <select className="ara-field-input" value={newVariant.size} onChange={(event) => setNewVariant({ ...newVariant, size: event.target.value })}>{sizes.map((size) => <option key={size}>{size}</option>)}</select>
          </label>
          <label className="ara-field">
            <span className="ara-field-label">Giá bán (₫)</span>
            <CurrencyInput className="ara-field-input" min="0" value={newVariant.retailPrice} onChange={(event) => setNewVariant({ ...newVariant, retailPrice: event.target.value })} placeholder={formatVndInput(selected.product.basePrice)} />
          </label>
          <div className="ara-field-readonly">
            <span>Mã SKU</span>
            <strong>{matchingVariant?.skuCode || previewSkuCode(selected.product.productCode, newVariant.color, newVariant.size) || 'Tự động tạo khi lưu'}</strong>
          </div>
          {blockingVariant && <div className="ara-alert ara-alert-error">Tổ hợp đã tồn tại: {blockingVariant.skuCode}. Hãy chọn SKU này trong danh sách.</div>}
          {matchingVariant && !blockingVariant && <div className="ara-alert ara-alert-info">Biến thể {matchingVariant.skuCode} đang ngừng bán. Thêm lại sẽ bán lại đúng mã này.</div>}
        </div>
        <div className="ara-modal-footer">
          <button className="ara-btn ara-btn-gold" type="button" disabled={busy || !newVariant.color.trim() || Boolean(blockingVariant)} onClick={addProductVariant}>{matchingVariant && !blockingVariant ? 'Bán lại biến thể' : 'Thêm và chọn biến thể'}</button>
        </div>
      </aside>
    </div>}

    <footer className="ara-footer">
      <p className="ara-footer-text">© 2026 ARAWMS — Hệ thống quản lý kho xưởng may</p>
    </footer>
  </main>;
}
