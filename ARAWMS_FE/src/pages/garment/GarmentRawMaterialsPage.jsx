/**
 * ============================================================================
 * @title        : Garment Raw Materials & Categories Page
 * @author       : AraWMS Team
 * @createdDate  : 2026-11-09
 * @lastModified : 2026-11-11
 * @description  : Giao diện Quản lý Kho & Danh Mục Phân Loại Nguyên Phụ Liệu:
 *                 - Tab 1: Kho & Danh sách NPL (Thêm, Sửa, Xóa NPL, cascade dọn dẹp cấu hình kho & lệnh xuất).
 *                          (Kỹ thuật viên khai báo thông số kỹ thuật; định mức tồn, giá vốn & nhà cung cấp do Owner quản lý).
 *                 - Tab 2: Quản lý Danh mục (Thêm, Sửa, Xóa Danh mục; bắt buộc phải xóa hết NPL trong danh mục trước khi xóa).
 * @module       : Garment Technical / Raw Materials
 * @layer        : Front-end (Page)
 * ============================================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { extractErrorMessage, notifyFeedback, toastError } from '../../utils/globalToast';
import {
  FABRIC_GSM_MAX,
  FABRIC_GSM_MIN,
  FABRIC_WIDTH_CM_MAX,
  FABRIC_WIDTH_CM_MIN,
  validateFabricGsm,
  validateFabricWidthCm,
} from '../../utils/fabricSpecValidation';
import {
  Package,
  Plus,
  Search,
  Filter,
  Edit3,
  Trash2,
  Eye,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  X,
  Layers,
  Sliders,
  ShieldCheck,
  ShieldAlert,
  ArrowUpDown,
  Tag,
  ToggleLeft,
  ToggleRight,
  Info,
  FolderTree,
  FolderPlus,
  ArrowRight,
  Boxes,
  Image as ImageIcon,
  Upload,
} from 'lucide-react';
import garmentTechnicalService from '../../services/garmentTechnicalService';
import { formatUnitVi, translateColorVi } from '../../utils/garmentDisplayVi';
import './garmentRawMaterials.css';

export default function GarmentRawMaterialsPage() {
  // Tab: 'MATERIALS' | 'CATEGORIES'
  const [activeTab, setActiveTab] = useState('MATERIALS');

  // State: Data & Loading
  const [materials, setMaterials] = useState([]);
  const [categoriesList, setCategoriesList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [stats, setStats] = useState({
    totalMaterials: 0,
    fabricMaterials: 0,
    auxiliaryMaterials: 0,
    activeMaterials: 0,
    lowStockMaterials: 0,
  });

  // State: Metadata options
  const [meta, setMeta] = useState({
    suppliers: [],
    units: [],
    categories: [],
    types: [],
  });

  // State: Filters & Pagination (Materials)
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL'); // 'ALL' | 'FABRIC' | 'AUXILIARY'
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'INACTIVE'
  const [lowStockFilter, setLowStockFilter] = useState(false);
  const [sortBy, setSortBy] = useState('createdAt_desc');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // State: Modals (Materials)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState(null);
  const [viewingMaterial, setViewingMaterial] = useState(null);

  // State: Modals (Categories)
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [deletingCategory, setDeletingCategory] = useState(null);
  const [categoryForm, setCategoryForm] = useState({
    categoryCode: '',
    categoryName: '',
    materialType: 'AUXILIARY',
    description: '',
  });
  const [categoryFormError, setCategoryFormError] = useState('');

  // State: Form (Materials - Kỹ thuật viên quản lý thông số kỹ thuật; Giá vốn & Định mức do Owner quyết định)
  const initialFormState = {
    materialCode: '',
    materialName: '',
    materialType: 'FABRIC',
    category: 'FABRIC_ROLL',
    unit: 'METER',
    color: '',
    gsm: '',
    widthCm: '',
    imageUrl: '',
    imagePublicId: '',
    images: [],
    isActive: true,
  };
  const [form, setForm] = useState(initialFormState);
  const [formError, setFormError] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [previewMaterialCode, setPreviewMaterialCode] = useState('');

  // Tự động lấy mã nguyên phụ liệu dự kiến chính xác từ DB khi người dùng nhập tên/chọn loại
  useEffect(() => {
    if (!showCreateModal || editingMaterial) {
      setPreviewMaterialCode('');
      return;
    }
    const cleanName = form.materialName.trim();
    if (!cleanName) {
      setPreviewMaterialCode('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await garmentTechnicalService.materials.previewCode({
          materialType: form.materialType,
          materialName: cleanName,
        });
        if (!cancelled) {
          setPreviewMaterialCode(res?.data?.materialCode || '');
        }
      } catch {
        if (!cancelled) setPreviewMaterialCode('');
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showCreateModal, editingMaterial, form.materialType, form.materialName]);

  // Thông báo đồng bộ qua hệ thống floating toast toàn cục
  const showAlert = (type, message) => {
    notifyFeedback({ type, text: message });
  };

  // 1. Tải siêu dữ liệu (Suppliers, Units, Categories)
  const fetchMeta = async () => {
    try {
      const res = await garmentTechnicalService.materials.getMeta();
      if (res?.data) {
        setMeta(res.data);
      }
    } catch (err) {
      toastError(extractErrorMessage(err, 'Không thể tải dữ liệu danh mục nguyên phụ liệu.'));
    }
  };

  useEffect(() => {
    fetchMeta();
  }, []);

  // 2. Tải danh sách nguyên phụ liệu
  // Hàm tải danh sách nguyên phụ liệu trong kho kèm bộ lọc & tìm kiếm
  const fetchMaterials = async () => {
    setLoading(true);
    try {
      const params = {
        page,
        limit: 15,
        search: search.trim() || undefined,
        materialType: typeFilter !== 'ALL' ? typeFilter : undefined,
        category: categoryFilter !== 'ALL' ? categoryFilter : undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        lowStock: lowStockFilter ? true : undefined,
        sortBy,
      };

      const res = await garmentTechnicalService.materials.getMaterials(params);
      if (res?.data) {
        setMaterials(res.data.items || []);
        if (res.data.pagination) {
          setTotalPages(res.data.pagination.totalPages || 1);
          setTotalCount(res.data.pagination.total || 0);
        }
        if (res.data.stats) {
          setStats(res.data.stats);
        }
      }
    } catch (err) {
      showAlert('error', err.message || 'Lỗi khi tải danh sách nguyên phụ liệu');
    } finally {
      setLoading(false);
    }
  };

  // 3. Tải danh sách danh mục phân loại
  // Hàm tải danh sách danh mục phân loại nguyên phụ liệu
  const fetchCategories = async () => {
    setCategoryLoading(true);
    try {
      const res = await garmentTechnicalService.materials.getCategories();
      if (res?.data) {
        setCategoriesList(res.data);
      }
    } catch (err) {
      showAlert('error', err.message || 'Lỗi khi tải danh mục nguyên phụ liệu');
    } finally {
      setCategoryLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'MATERIALS') {
      fetchMaterials();
    } else {
      fetchCategories();
    }
  }, [activeTab, page, typeFilter, categoryFilter, statusFilter, lowStockFilter, sortBy]);

  // Xử lý chuyển loại NPL trong form
  const handleTypeChange = (newType) => {
    const defaultCat = newType === 'FABRIC' ? 'FABRIC_ROLL' : 'BUTTON';
    const defaultUnit = newType === 'FABRIC' ? 'METER' : 'PIECE';
    setForm((prev) => ({
      ...prev,
      materialType: newType,
      category: defaultCat,
      unit: defaultUnit,
    }));
  };

  // Mở modal tạo mới NPL
  // Nút mở modal thêm mới nguyên phụ liệu
  const handleOpenCreate = () => {
    setEditingMaterial(null);
    setForm(initialFormState);
    setFormError('');
    setShowCreateModal(true);
  };

  // Mở modal chỉnh sửa NPL (chỉ sửa quy cách & thông số kỹ thuật)
  // Nút mở modal chỉnh sửa thông tin nguyên phụ liệu
  const handleOpenEdit = (material) => {
    setEditingMaterial(material);
    setForm({
      materialCode: material.materialCode || '',
      materialName: material.materialName || '',
      materialType: material.materialType || 'FABRIC',
      category: material.category || 'FABRIC_ROLL',
      unit: material.unit || (material.materialType === 'FABRIC' ? 'METER' : 'PIECE'),
      color: material.color || '',
      gsm: material.gsm || '',
      widthCm: material.widthCm || '',
      imageUrl: material.images?.[0]?.url || material.imageUrl || '',
      imagePublicId: material.images?.[0]?.publicId || material.imagePublicId || '',
      images: Array.isArray(material.images) && material.images.length > 0
        ? material.images
        : (material.imageUrl ? [{ url: material.imageUrl, publicId: material.imagePublicId || '' }] : []),
      isActive: material.isActive !== undefined ? material.isActive : true,
    });
    setFormError('');
    setShowCreateModal(true);
  };

  // Helper lấy danh sách ảnh chuẩn hóa của một NPL
  const getMaterialImages = (mat) => {
    if (Array.isArray(mat?.images) && mat.images.length > 0) return mat.images;
    if (mat?.imageUrl) return [{ url: mat.imageUrl, publicId: mat.imagePublicId || '' }];
    return [];
  };

  // Tải nhiều ảnh nguyên phụ liệu lên Cloudinary (ARASTORE/anh-nguyen-phu-lieu)
  // Nút tải lên ảnh nguyên phụ liệu (tối đa 10 ảnh)
  const handleMaterialImageChange = async (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (selectedFiles.length === 0) return;
    setFormError('');
    const currentCount = (form.images || []).length;
    if (currentCount + selectedFiles.length > 10) {
      setFormError(`Mỗi nguyên phụ liệu chỉ được đính kèm tối đa 10 ảnh (hiện có ${currentCount} ảnh).`);
      return;
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    for (const file of selectedFiles) {
      if (!allowed.includes(file.type)) {
        setFormError(`Tệp "${file.name}" không hợp lệ. Chỉ chấp nhận JPG, PNG hoặc WebP.`);
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setFormError(`Tệp "${file.name}" vượt quá giới hạn 5MB.`);
        return;
      }
    }
    setUploadingImage(true);
    try {
      const res = await garmentTechnicalService.materials.uploadImages(selectedFiles);
      const uploadedList = res?.data?.images || [];
      if (uploadedList.length > 0) {
        setForm((prev) => {
          const merged = [...(prev.images || []), ...uploadedList].slice(0, 10);
          return {
            ...prev,
            images: merged,
            imageUrl: merged[0]?.url || '',
            imagePublicId: merged[0]?.publicId || '',
          };
        });
      }
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || 'Không thể tải ảnh lên Cloudinary.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveMaterialImage = (idxToRemove) => {
    setForm((prev) => {
      const next = (prev.images || []).filter((_, i) => i !== idxToRemove);
      return {
        ...prev,
        images: next,
        imageUrl: next[0]?.url || '',
        imagePublicId: next[0]?.publicId || '',
      };
    });
  };

  const handleSetPrimaryMaterialImage = (idx) => {
    setForm((prev) => {
      const list = [...(prev.images || [])];
      if (idx <= 0 || idx >= list.length) return prev;
      const [picked] = list.splice(idx, 1);
      const next = [picked, ...list];
      return {
        ...prev,
        images: next,
        imageUrl: next[0]?.url || '',
        imagePublicId: next[0]?.publicId || '',
      };
    });
  };

  // Chuẩn hóa so sánh trùng 4 trường thông số kỹ thuật (Tên, Màu sắc, Khổ rộng, Định lượng)
  const normalizeSpecText = (value) =>
    String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const normalizeSpecNumber = (value) => {
    if (value === '' || value === null || value === undefined) return null;
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  };

  // Lưu nguyên phụ liệu (Thêm mới hoặc Cập nhật)
  // Nút lưu tạo mới hoặc cập nhật thông tin nguyên phụ liệu
  const handleSubmitForm = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!form.materialName.trim()) {
      setFormError('Vui lòng nhập tên nguyên phụ liệu');
      return;
    }

    if (form.materialType === 'FABRIC' && form.unit !== 'METER') {
      setFormError('Nguyên phụ liệu loại Vải bắt buộc có đơn vị tính là Mét');
      return;
    }

    const widthErr = validateFabricWidthCm(form.widthCm, { allowEmpty: true, allowZero: false, label: 'Khổ rộng (cm)' });
    if (widthErr) {
      setFormError(widthErr);
      return;
    }

    const gsmErr = validateFabricGsm(form.gsm, { allowEmpty: true, allowZero: false, label: 'Định lượng vải (g/m²)' });
    if (gsmErr) {
      setFormError(gsmErr);
      return;
    }

    // Kiểm tra nhanh trùng cả 4 trường (Tên, Màu sắc, Khổ rộng, Định lượng vải) với danh sách hiện có
    const targetName = normalizeSpecText(form.materialName);
    const targetColor = normalizeSpecText(form.color);
    const targetWidth = normalizeSpecNumber(form.widthCm);
    const targetGsm = normalizeSpecNumber(form.gsm);
    const localDuplicate = materials.find(
      (item) =>
        (!editingMaterial || String(item._id) !== String(editingMaterial._id)) &&
        normalizeSpecText(item.materialName) === targetName &&
        normalizeSpecText(item.color) === targetColor &&
        normalizeSpecNumber(item.widthCm) === targetWidth &&
        normalizeSpecNumber(item.gsm) === targetGsm
    );
    if (localDuplicate) {
      const details = [
        `Màu sắc: ${form.color.trim() || 'Không có'}`,
        `Khổ rộng: ${targetWidth != null ? `${targetWidth} cm` : 'Không có'}`,
        `Định lượng: ${targetGsm != null ? `${targetGsm} g/m²` : 'Không có'}`,
      ].join(', ');
      setFormError(
        `Nguyên phụ liệu "${form.materialName.trim()}" (${details}) đã tồn tại trong hệ thống (mã ${localDuplicate.materialCode}). Vui lòng thay đổi ít nhất một thông số nếu muốn tạo mã mới.`
      );
      return;
    }

    setActionLoading(true);
    try {
      const payload = {
        ...(editingMaterial ? { materialCode: form.materialCode.trim() || undefined } : {}),
        materialName: form.materialName.trim(),
        materialType: form.materialType,
        category: form.category,
        unit: form.unit,
        color: form.color.trim(),
        gsm: form.gsm ? Number(form.gsm) : undefined,
        widthCm: form.widthCm ? Number(form.widthCm) : undefined,
        images: form.images || [],
        imageUrl: form.images?.[0]?.url || form.imageUrl || '',
        imagePublicId: form.images?.[0]?.publicId || form.imagePublicId || '',
        isActive: Boolean(form.isActive),
      };

      if (editingMaterial) {
        await garmentTechnicalService.materials.updateMaterial(editingMaterial._id, payload);
        showAlert('success', `Đã cập nhật nguyên phụ liệu "${form.materialName}" thành công!`);
      } else {
        const res = await garmentTechnicalService.materials.createMaterial(payload);
        const createdCode = res?.data?.materialCode;
        showAlert(
          'success',
          `Đã thêm mới nguyên phụ liệu "${form.materialName}"${createdCode ? ` (${createdCode})` : ''} vào hệ thống!`
        );
      }

      setShowCreateModal(false);
      fetchMaterials();
      fetchMeta();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || 'Lỗi khi lưu nguyên phụ liệu');
    } finally {
      setActionLoading(false);
    }
  };

  // Đổi nhanh trạng thái Kích hoạt / Ngừng sử dụng
  // Nút bật/tắt trạng thái hoạt động của nguyên phụ liệu
  const handleToggleStatus = async (material) => {
    setActionLoading(true);
    try {
      const res = await garmentTechnicalService.materials.toggleStatus(material._id);
      showAlert('success', res.message || 'Đã cập nhật trạng thái nguyên phụ liệu');
      fetchMaterials();
    } catch (err) {
      showAlert('error', err.message || 'Không thể đổi trạng thái');
    } finally {
      setActionLoading(false);
    }
  };

  // =========================================================================
  // CATEGORY ACTIONS
  // =========================================================================
  // Nút mở modal tạo mới danh mục phân loại nguyên phụ liệu
  const handleOpenCreateCategory = () => {
    setEditingCategory(null);
    setCategoryForm({
      categoryCode: '',
      categoryName: '',
      materialType: 'AUXILIARY',
      description: '',
    });
    setCategoryFormError('');
    setShowCategoryModal(true);
  };

  // Nút mở modal sửa danh mục phân loại nguyên phụ liệu
  const handleOpenEditCategory = (cat) => {
    setEditingCategory(cat);
    setCategoryForm({
      categoryCode: cat.categoryCode || '',
      categoryName: cat.categoryName || '',
      materialType: cat.materialType || 'AUXILIARY',
      description: cat.description || '',
    });
    setCategoryFormError('');
    setShowCategoryModal(true);
  };

  // Nút lưu tạo mới hoặc cập nhật danh mục phân loại nguyên phụ liệu
  const handleSubmitCategoryForm = async (e) => {
    e.preventDefault();
    setCategoryFormError('');

    if (!categoryForm.categoryName.trim()) {
      setCategoryFormError('Vui lòng nhập tên danh mục');
      return;
    }

    setActionLoading(true);
    try {
      if (editingCategory) {
        await garmentTechnicalService.materials.updateCategory(editingCategory._id, {
          categoryName: categoryForm.categoryName.trim(),
          description: categoryForm.description.trim(),
        });
        showAlert('success', `Đã cập nhật danh mục "${categoryForm.categoryName}" thành công!`);
      } else {
        await garmentTechnicalService.materials.createCategory({
          categoryCode: categoryForm.categoryCode.trim() || undefined,
          categoryName: categoryForm.categoryName.trim(),
          materialType: categoryForm.materialType,
          description: categoryForm.description.trim(),
        });
        showAlert('success', `Đã tạo mới danh mục "${categoryForm.categoryName}" thành công!`);
      }

      setShowCategoryModal(false);
      fetchCategories();
      fetchMeta();
    } catch (err) {
      setCategoryFormError(err.message || 'Lỗi khi lưu danh mục');
    } finally {
      setActionLoading(false);
    }
  };

  // Nút xác nhận xóa danh mục phân loại nguyên phụ liệu
  const handleConfirmDeleteCategory = async () => {
    if (!deletingCategory) return;

    if (deletingCategory.itemCount > 0) {
      showAlert(
        'error',
        `Không thể xóa danh mục "${deletingCategory.categoryName}" vì vẫn còn ${deletingCategory.itemCount} nguyên phụ liệu thuộc danh mục này! Bạn phải xóa hết toàn bộ các nguyên phụ liệu trước khi xóa danh mục.`
      );
      return;
    }

    setActionLoading(true);
    try {
      const res = await garmentTechnicalService.materials.deleteCategory(deletingCategory._id);
      showAlert('success', res.message || `Đã xóa danh mục "${deletingCategory.categoryName}" khỏi hệ thống.`);
      setDeletingCategory(null);
      fetchCategories();
      fetchMeta();
    } catch (err) {
      showAlert('error', err.message || 'Không thể xóa danh mục');
    } finally {
      setActionLoading(false);
    }
  };

  // Chuyển sang xem danh sách NPL của một danh mục cụ thể
  const handleViewCategoryItems = (catCode) => {
    setCategoryFilter(catCode);
    setActiveTab('MATERIALS');
    setPage(1);
  };

  // Helper nhãn hiển thị danh mục
  const getCategoryLabel = (catValue) => {
    const found = meta.categories.find((c) => c.value === catValue);
    return found ? found.label : catValue;
  };

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(val || 0);
  };

  return (
    <div style={{ maxWidth: '1440px', margin: '0 auto', padding: '1.75rem 1.25rem', width: '100%', minHeight: '85vh' }}>
      {/* Header */}
      <div className="grm-header">
        <div>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.25rem 0.75rem',
            background: 'rgba(138, 106, 70, 0.12)',
            color: 'var(--ara-gold)',
            borderRadius: '20px',
            fontSize: '0.78rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            marginBottom: '0.4rem',
          }}>
            <Package size={14} /> Kỹ thuật xưởng · Kho Nguyên Phụ Liệu
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--ara-noir)', margin: 0 }}>
            Kho & Danh Mục Nguyên Phụ Liệu
          </h1>
        </div>

        <div className="grm-header-actions">
          {/* Nút làm mới danh sách nguyên phụ liệu / danh mục */}
          <button
            type="button"
            className="btn-ara-secondary"
            onClick={() => (activeTab === 'MATERIALS' ? fetchMaterials() : fetchCategories())}
            title="Làm mới"
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <RefreshCw size={15} className={loading || categoryLoading ? 'spinning' : ''} /> Làm mới
          </button>
          {activeTab === 'MATERIALS' ? (
            <button
              type="button"
              className="btn-ara-primary"
              onClick={handleOpenCreate}
              /* Nút mở modal thêm mới nguyên phụ liệu */
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <Plus size={16} /> Thêm nguyên phụ liệu mới
            </button>
          ) : (
            <button
              type="button"
              className="btn-ara-primary"
              onClick={handleOpenCreateCategory}
              /* Nút mở modal thêm mới danh mục phân loại NPL */
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <FolderPlus size={16} /> Thêm danh mục mới
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="grm-tabs">
        <button
          type="button"
          onClick={() => setActiveTab('MATERIALS')}
          style={{
            background: 'none',
            border: 'none',
            padding: '0.75rem 0.2rem',
            fontSize: '0.98rem',
            fontWeight: activeTab === 'MATERIALS' ? 700 : 500,
            color: activeTab === 'MATERIALS' ? 'var(--ara-noir)' : 'var(--ara-text-muted)',
            borderBottom: activeTab === 'MATERIALS' ? '3px solid var(--ara-gold)' : '3px solid transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <Boxes size={17} /> Danh sách Nguyên Phụ Liệu ({stats.totalMaterials})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('CATEGORIES')}
          style={{
            background: 'none',
            border: 'none',
            padding: '0.75rem 0.2rem',
            fontSize: '0.98rem',
            fontWeight: activeTab === 'CATEGORIES' ? 700 : 500,
            color: activeTab === 'CATEGORIES' ? 'var(--ara-noir)' : 'var(--ara-text-muted)',
            borderBottom: activeTab === 'CATEGORIES' ? '3px solid var(--ara-gold)' : '3px solid transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <FolderTree size={17} /> Quản lý Danh Mục Phân Loại ({meta.categories?.length || 0})
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: DANH SÁCH NGUYÊN PHỤ LIỆU                                          */}
      {/* ========================================================================= */}
      {activeTab === 'MATERIALS' && (
        <>
          {/* KPI Cards */}
          <div className="grm-kpi-grid">
            <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--ara-border)', boxShadow: 'var(--ara-shadow-sm)' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                Tổng số mặt hàng
              </div>
              <div style={{ fontSize: '1.65rem', fontWeight: 700, color: 'var(--ara-noir)', marginTop: '0.2rem' }}>
                {stats.totalMaterials}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-light)', marginTop: '0.2rem' }}>
                Trong danh mục kho nguyên phụ liệu
              </div>
            </div>

            <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #BFDBFE', boxShadow: 'var(--ara-shadow-sm)' }}>
              <div style={{ fontSize: '0.78rem', color: '#1E40AF', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Layers size={14} /> Vải chính & Vải lót
              </div>
              <div style={{ fontSize: '1.65rem', fontWeight: 700, color: '#1E40AF', marginTop: '0.2rem' }}>
                {stats.fabricMaterials}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#3B82F6', marginTop: '0.2rem' }}>
                Quản lý theo cuộn, mét, khổ vải, định lượng
              </div>
            </div>

            <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #E9D5FF', boxShadow: 'var(--ara-shadow-sm)' }}>
              <div style={{ fontSize: '0.78rem', color: '#6B21A8', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Sliders size={14} /> Phụ liệu may mặc
              </div>
              <div style={{ fontSize: '1.65rem', fontWeight: 700, color: '#6B21A8', marginTop: '0.2rem' }}>
                {stats.auxiliaryMaterials}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#9333EA', marginTop: '0.2rem' }}>
                Chỉ may, cúc, khóa, mác áo...
              </div>
            </div>

            <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #A7F3D0', boxShadow: 'var(--ara-shadow-sm)' }}>
              <div style={{ fontSize: '0.78rem', color: '#065F46', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <CheckCircle2 size={14} /> Đang hoạt động
              </div>
              <div style={{ fontSize: '1.65rem', fontWeight: 700, color: '#065F46', marginTop: '0.2rem' }}>
                {stats.activeMaterials}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#047857', marginTop: '0.2rem' }}>
                Sẵn sàng nhập / xuất may
              </div>
            </div>

            <div style={{
              background: stats.lowStockMaterials > 0 ? '#FEF2F2' : '#FFFFFF',
              padding: '1.1rem',
              borderRadius: 'var(--radius-md)',
              border: `1px solid ${stats.lowStockMaterials > 0 ? '#FCA5A5' : 'var(--ara-border)'}`,
              boxShadow: 'var(--ara-shadow-sm)',
            }}>
              <div style={{ fontSize: '0.78rem', color: '#B91C1C', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <AlertTriangle size={14} /> Cảnh báo thiếu hàng
              </div>
              <div style={{ fontSize: '1.65rem', fontWeight: 700, color: '#B91C1C', marginTop: '0.2rem' }}>
                {stats.lowStockMaterials}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#991B1B', marginTop: '0.2rem' }}>
                Tồn khả dụng ≤ Ngưỡng an toàn
              </div>
            </div>
          </div>

          {/* Filters Toolbar */}
          <div className="grm-toolbar">
            {/* Search */}
            <div className="grm-search-wrap">
              <Search size={17} color="var(--ara-text-muted)" />
              <input
                type="text"
                placeholder="Tìm theo mã nguyên phụ liệu, tên vật tư, màu sắc..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && fetchMaterials()}
                style={{ width: '100%', border: 'none', outline: 'none', fontSize: '0.9rem' }}
              />
            </div>

            {/* Dropdowns */}
            <div className="grm-filter-group">
              <select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '0.45rem 0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.86rem', background: '#FFFFFF' }}
              >
                <option value="ALL">Tất cả loại nguyên phụ liệu</option>
                <option value="FABRIC">Chỉ xem Vải</option>
                <option value="AUXILIARY">Chỉ xem Phụ liệu</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '0.45rem 0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.86rem', background: '#FFFFFF' }}
              >
                <option value="ALL">Tất cả danh mục</option>
                {meta.categories.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label} {c.itemCount ? `(${c.itemCount})` : ''}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '0.45rem 0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.86rem', background: '#FFFFFF' }}
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="ACTIVE">Đang hoạt động</option>
                <option value="INACTIVE">Ngừng sử dụng</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  setLowStockFilter(!lowStockFilter);
                  setPage(1);
                }}
                style={{
                  padding: '0.45rem 0.8rem',
                  borderRadius: 'var(--radius-sm)',
                  border: lowStockFilter ? '1px solid #DC2626' : '1px solid var(--ara-border)',
                  background: lowStockFilter ? '#FEF2F2' : '#FFFFFF',
                  color: lowStockFilter ? '#DC2626' : 'var(--ara-noir)',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  cursor: 'pointer',
                }}
              >
                <AlertTriangle size={14} color={lowStockFilter ? '#DC2626' : 'var(--ara-text-muted)'} />
                Hàng sắp hết
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="grm-table-card">
            <div className="grm-table-wrap">
              <table className="table-ara grm-table">
                <thead>
                  <tr>
                    <th>Mã &amp; Tên Nguyên Phụ Liệu</th>
                    <th>Loại &amp; ĐVT</th>
                    <th>Quy Cách</th>
                    <th>Nhà Cung Cấp</th>
                    <th style={{ textAlign: 'right' }}>Tồn / Khả Dụng</th>
                    <th style={{ textAlign: 'right' }}>Đơn Giá Trung Bình</th>
                    <th style={{ textAlign: 'center' }}>Trạng Thái</th>
                    <th style={{ textAlign: 'right' }}>Thao Tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                        <RefreshCw size={24} className="spinning" style={{ margin: '0 auto 0.5rem' }} />
                        <div>Đang tải dữ liệu nguyên phụ liệu...</div>
                      </td>
                    </tr>
                  ) : materials.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '3.5rem', color: 'var(--ara-text-muted)' }}>
                        <Package size={36} style={{ margin: '0 auto 0.6rem', opacity: 0.5 }} />
                        <div style={{ fontWeight: 600 }}>Không tìm thấy nguyên phụ liệu nào</div>
                        <div style={{ fontSize: '0.82rem', marginTop: '0.2rem' }}>Thử thay đổi bộ lọc hoặc thêm nguyên phụ liệu mới</div>
                      </td>
                    </tr>
                  ) : (
                    materials.map((item) => (
                      <tr key={item._id}>
                        <td>
                          {(() => {
                            const imgList = getMaterialImages(item);
                            const coverUrl = imgList[0]?.url || '';
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                                <button
                                  type="button"
                                  onClick={() => setViewingMaterial(item)}
                                  title="Xem chi tiết nguyên phụ liệu"
                                  style={{
                                    position: 'relative',
                                    width: '44px',
                                    height: '44px',
                                    borderRadius: '8px',
                                    border: '1px solid #E3D9CD',
                                    background: '#FAF7F2',
                                    overflow: 'hidden',
                                    padding: 0,
                                    flexShrink: 0,
                                    cursor: 'pointer',
                                    display: 'grid',
                                    placeItems: 'center',
                                  }}
                                >
                                  {coverUrl ? (
                                    <img
                                      src={coverUrl}
                                      alt={item.materialName}
                                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                    />
                                  ) : (
                                    <ImageIcon size={18} color="#A49C92" />
                                  )}
                                  {imgList.length > 1 && (
                                    <span style={{
                                      position: 'absolute', bottom: '1px', right: '1px',
                                      background: 'rgba(20, 18, 16, 0.78)', color: '#FFFFFF',
                                      fontSize: '9.5px', fontWeight: 700, padding: '0 4px', borderRadius: '4px', lineHeight: '14px',
                                    }}>
                                      +{imgList.length - 1}
                                    </span>
                                  )}
                                </button>
                                <div style={{ minWidth: 0 }}>
                                  <button
                                    type="button"
                                    onClick={() => setViewingMaterial(item)}
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      cursor: 'pointer',
                                      fontFamily: 'monospace',
                                      fontSize: '0.84rem',
                                      color: 'var(--ara-gold)',
                                      textDecoration: 'underline',
                                      fontWeight: 700,
                                      display: 'block',
                                    }}
                                    title="Xem chi tiết nguyên phụ liệu"
                                  >
                                    {item.materialCode}
                                  </button>
                                  <div style={{ fontWeight: 600, color: 'var(--ara-noir)', marginTop: '2px' }}>{item.materialName}</div>
                                  <div style={{ fontSize: '0.74rem', color: 'var(--ara-text-muted)' }}>
                                    {getCategoryLabel(item.category)}
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        </td>

                        <td className="grm-nowrap">
                          <span style={{
                            display: 'inline-block',
                            padding: '0.15rem 0.5rem',
                            borderRadius: '4px',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            background: item.materialType === 'FABRIC' ? '#DBEAFE' : '#F3E8FF',
                            color: item.materialType === 'FABRIC' ? '#1D4ED8' : '#7E22CE',
                            marginBottom: '3px',
                          }}>
                            {item.materialType === 'FABRIC' ? 'Vải' : 'Phụ liệu'}
                          </span>
                          <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)' }}>
                            ĐVT: <strong>{formatUnitVi(item.unit)}</strong>
                          </div>
                        </td>

                        <td style={{ fontSize: '0.8rem' }}>
                          {item.color && <div>Màu: <strong>{translateColorVi(item.color)}</strong></div>}
                          {item.widthCm && <div>Khổ: {item.widthCm} cm</div>}
                          {item.gsm && <div>Định lượng: {item.gsm} g/m²</div>}
                          {!item.color && !item.widthCm && !item.gsm && (
                            <span style={{ color: 'var(--ara-text-light)' }}>Tiêu chuẩn</span>
                          )}
                        </td>

                        <td>
                          {item.latestSupplier ? (
                            <div title={(item.supplierPricing || []).map((s) => `${s.supplierName}: ${formatCurrency(s.displayUnitCost)}`).join('\n')}>
                              <div style={{ fontWeight: 600, fontSize: '0.83rem' }}>
                                {item.latestSupplier.supplierName}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginTop: '2px' }}>
                                {item.latestSupplier.supplierCode && (
                                  <span style={{ fontSize: '0.72rem', color: 'var(--ara-text-muted)' }}>
                                    {item.latestSupplier.supplierCode}
                                  </span>
                                )}
                                {item.latestSupplier.sourceType === 'CONTRACT' && (
                                  <span style={{
                                    padding: '0.05rem 0.4rem', borderRadius: '4px',
                                    background: '#E0F2FE', color: '#0369A1',
                                    fontSize: '0.68rem', fontWeight: 700,
                                  }}>
                                    Theo HĐ
                                  </span>
                                )}
                                {item.latestSupplier.sourceType === 'HISTORICAL' && (
                                  <span style={{
                                    padding: '0.05rem 0.4rem', borderRadius: '4px',
                                    background: '#F3F4F6', color: '#6B7280',
                                    fontSize: '0.68rem', fontWeight: 600,
                                  }}>
                                    Hết tồn
                                  </span>
                                )}
                                {item.supplierPricing?.length > 1 && (
                                  <span style={{
                                    padding: '0.05rem 0.4rem', borderRadius: '4px',
                                    background: '#FEF3C7', color: '#92400E',
                                    fontSize: '0.68rem', fontWeight: 700,
                                  }}>
                                    +{item.supplierPricing.length - 1} NCC khác
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : item.supplierId ? (
                            <div>
                              <div style={{ fontWeight: 600, fontSize: '0.83rem' }}>{item.supplierId.supplierName}</div>
                              <div style={{ fontSize: '0.73rem', color: 'var(--ara-text-muted)' }}>
                                {item.supplierId.supplierCode} {item.supplierId.phone ? `· ${item.supplierId.phone}` : ''}
                              </div>
                            </div>
                          ) : (
                            <span style={{ color: 'var(--ara-text-light)' }}>—</span>
                          )}
                        </td>

                        <td className="grm-nowrap" style={{ textAlign: 'right' }}>
                          <div style={{
                            fontWeight: 700,
                            color: item.isLowStock ? '#DC2626' : '#047857',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            gap: '0.25rem',
                          }}>
                            {item.isLowStock && <AlertTriangle size={13} />}
                            {item.availableQty} {formatUnitVi(item.unit)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--ara-text-muted)' }}>
                            Thực tế: {item.onHandQty || 0} · Định mức: {item.safetyStockThreshold}
                          </div>
                          {Number(item.pendingPutawayQty) > 0 && (
                            <div style={{ fontSize: '0.72rem', color: '#B45309' }}>
                              (+{item.pendingPutawayQty} chờ cất)
                            </div>
                          )}
                        </td>

                        <td className="grm-nowrap" style={{ textAlign: 'right', fontWeight: 600 }}>
                          {item.minUnitCost > 0 && item.maxUnitCost > item.minUnitCost ? (
                            <div>
                              <div>{formatCurrency(item.minUnitCost)} – {formatCurrency(item.maxUnitCost)}</div>
                              <div style={{ fontSize: '0.72rem', color: 'var(--ara-text-muted)', fontWeight: 500 }}>
                                {item.costBreakdown?.length > 0
                                  ? `BQ: ${formatCurrency(item.weightedAvgUnitCost)}`
                                  : 'Giá theo NCC'}
                              </div>
                            </div>
                          ) : (
                            formatCurrency(item.weightedAvgUnitCost || item.latestSupplier?.displayUnitCost || item.unitCost)
                          )}
                        </td>

                        <td className="grm-nowrap" style={{ textAlign: 'center' }}>
                          {item.isActive ? (
                            <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#D1FAE5', color: '#065F46', fontSize: '0.75rem', fontWeight: 700 }}>
                              Hoạt động
                            </span>
                          ) : (
                            <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#F3F4F6', color: '#6B7280', fontSize: '0.75rem', fontWeight: 700 }}>
                              Ngừng dùng
                            </span>
                          )}
                        </td>

                        <td className="grm-nowrap" style={{ textAlign: 'right' }}>
                          <div className="grm-actions">
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => setViewingMaterial(item)}
                              title="Xem chi tiết"
                              style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--ara-border)', background: '#FFFFFF', cursor: 'pointer' }}
                            >
                              <Eye size={15} color="var(--ara-text-muted)" />
                            </button>
                            {/* Nút chỉnh sửa thông số nguyên phụ liệu */}
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => handleOpenEdit(item)}
                              title="Chỉnh sửa thông số nguyên phụ liệu"
                              style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--ara-border)', background: '#FFFFFF', cursor: 'pointer' }}
                            >
                              <Edit3 size={15} color="var(--ara-gold)" />
                            </button>
                            {/* Nút bật/tắt trạng thái hoạt động của nguyên phụ liệu */}
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => handleToggleStatus(item)}
                              title={item.isActive ? "Chuyển sang Ngừng sử dụng" : "Kích hoạt lại nguyên phụ liệu"}
                              style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--ara-border)', background: '#FFFFFF', cursor: 'pointer' }}
                            >
                              {item.isActive ? <ToggleRight size={16} color="#059669" /> : <ToggleLeft size={16} color="#9CA3AF" />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div style={{
              padding: '0.85rem 1.25rem',
              borderTop: '1px solid var(--ara-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'var(--ara-bg-surface)',
              fontSize: '0.85rem',
              color: 'var(--ara-text-muted)',
            }}>
              <div>
                Hiển thị <strong>{materials.length}</strong> trên tổng số <strong>{totalCount}</strong> nguyên phụ liệu
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn-ara-secondary"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage(page - 1)}
                  style={{ padding: '0.3rem 0.65rem', fontSize: '0.8rem' }}
                >
                  Trang trước
                </button>
                <span style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>
                  Trang {page} / {totalPages}
                </span>
                <button
                  type="button"
                  className="btn-ara-secondary"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage(page + 1)}
                  style={{ padding: '0.3rem 0.65rem', fontSize: '0.8rem' }}
                >
                  Trang sau
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: QUẢN LÝ DANH MỤC PHÂN LOẠI (CATEGORIES)                            */}
      {/* ========================================================================= */}
      {activeTab === 'CATEGORIES' && (
        <div>
          {/* Important Rule Notice */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.9rem 1.2rem',
            borderRadius: 'var(--radius-md)',
            marginBottom: '1.25rem',
            background: '#FFFBEB',
            border: '1px solid #FCD34D',
            color: '#92400E',
            fontSize: '0.9rem',
            lineHeight: 1.5,
          }}>
            <AlertTriangle size={20} color="#D97706" style={{ flexShrink: 0 }} />
            <div>
              <strong>Quy tắc an toàn hệ thống:</strong> Trước khi xóa một danh mục nguyên phụ liệu, bạn <strong>bắt buộc phải xóa hết toàn bộ nguyên phụ liệu</strong> đang thuộc danh mục đó trước. Danh mục chỉ được phép xóa khi số lượng mặt hàng bằng <strong>0</strong>.
            </div>
          </div>

          {/* Categories Table */}
          <div style={{ background: '#FFFFFF', borderRadius: 'var(--radius-md)', border: '1px solid var(--ara-border)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="table-ara" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    <th style={{ padding: '0.85rem 1.1rem' }}>Mã Danh Mục</th>
                    <th style={{ padding: '0.85rem 1.1rem' }}>Tên Danh Mục</th>
                    <th style={{ padding: '0.85rem 1.1rem' }}>Phân Loại</th>
                    <th style={{ padding: '0.85rem 1.1rem', textAlign: 'center' }}>Số Lượng Nguyên Phụ Liệu</th>
                    <th style={{ padding: '0.85rem 1.1rem' }}>Mô Tả Danh Mục</th>
                    <th style={{ padding: '0.85rem 1.1rem', textAlign: 'right' }}>Thao Tác</th>
                  </tr>
                </thead>
                <tbody>
                  {categoryLoading ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                        <RefreshCw size={24} className="spinning" style={{ margin: '0 auto 0.5rem' }} />
                        <div>Đang tải danh sách danh mục...</div>
                      </td>
                    </tr>
                  ) : categoriesList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                        <FolderTree size={32} style={{ margin: '0 auto 0.5rem', opacity: 0.5 }} />
                        <div>Chưa có danh mục phân loại nào</div>
                      </td>
                    </tr>
                  ) : (
                    categoriesList.map((cat) => {
                      const hasItems = (cat.itemCount || 0) > 0;
                      return (
                        <tr key={cat._id} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                          <td style={{ padding: '0.9rem 1.1rem', fontWeight: 700, fontFamily: 'monospace', color: 'var(--ara-gold)' }}>
                            {cat.categoryCode}
                          </td>

                          <td style={{ padding: '0.9rem 1.1rem', fontWeight: 600, color: 'var(--ara-noir)' }}>
                            {cat.categoryName}
                          </td>

                          <td style={{ padding: '0.9rem 1.1rem' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '0.15rem 0.5rem',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              background: cat.materialType === 'FABRIC' ? '#DBEAFE' : '#F3E8FF',
                              color: cat.materialType === 'FABRIC' ? '#1D4ED8' : '#7E22CE',
                            }}>
                              {cat.materialType === 'FABRIC' ? 'Vải' : 'Phụ liệu'}
                            </span>
                          </td>

                          <td style={{ padding: '0.9rem 1.1rem', textAlign: 'center' }}>
                            {hasItems ? (
                              <button
                                type="button"
                                onClick={() => handleViewCategoryItems(cat.categoryCode)}
                                style={{
                                  padding: '0.2rem 0.6rem',
                                  borderRadius: '20px',
                                  background: '#FEF3C7',
                                  color: '#92400E',
                                  fontSize: '0.78rem',
                                  fontWeight: 700,
                                  border: '1px solid #FCD34D',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.3rem',
                                }}
                                title="Bấm để xem danh sách các nguyên phụ liệu của danh mục này"
                              >
                                {cat.itemCount} mặt hàng <ArrowRight size={12} />
                              </button>
                            ) : (
                              <span style={{
                                padding: '0.2rem 0.6rem',
                                borderRadius: '20px',
                                background: '#D1FAE5',
                                color: '#065F46',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                              }}>
                                0 mặt hàng (Trống)
                              </span>
                            )}
                          </td>

                          <td style={{ padding: '0.9rem 1.1rem', fontSize: '0.85rem', color: 'var(--ara-text-muted)', maxWidth: '280px' }}>
                            {cat.description || '—'}
                          </td>

                          <td style={{ padding: '0.9rem 1.1rem', textAlign: 'right' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem' }}>
                              {/* Nút chỉnh sửa danh mục phân loại NPL */}
                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() => handleOpenEditCategory(cat)}
                                title="Chỉnh sửa danh mục"
                                style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--ara-border)', background: '#FFFFFF', cursor: 'pointer' }}
                              >
                                <Edit3 size={15} color="var(--ara-gold)" />
                              </button>

                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() => setDeletingCategory(cat)}
                                title={hasItems ? `Còn ${cat.itemCount} mặt hàng. Phải xóa hết nguyên phụ liệu trước khi xóa danh mục!` : "Xóa danh mục"}
                                style={{
                                  padding: '0.35rem',
                                  borderRadius: '4px',
                                  border: hasItems ? '1px solid #E5E7EB' : '1px solid #FECACA',
                                  background: hasItems ? '#F3F4F6' : '#FEF2F2',
                                  cursor: 'pointer',
                                  opacity: hasItems ? 0.6 : 1,
                                }}
                              >
                                <Trash2 size={15} color={hasItems ? '#9CA3AF' : '#DC2626'} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREATE / EDIT RAW MATERIAL                                         */}
      {/* ========================================================================= */}
      {showCreateModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
        }}>
          <div className="grm-modal-dialog">
            <div className="grm-modal-header">
              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ara-gold)', fontWeight: 700, textTransform: 'uppercase' }}>
                  {editingMaterial ? 'Cập Nhật Nguyên Phụ Liệu' : 'Khai Báo Nguyên Phụ Liệu Mới'}
                </div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--ara-noir)', margin: '0.15rem 0 0' }}>
                  {editingMaterial ? `Chỉnh sửa: ${editingMaterial.materialName}` : 'Thêm Nguyên Phụ Liệu Vào Kho'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <div className="grm-modal-body">
                {formError && (
                  <div style={{
                    padding: '0.75rem 1rem',
                    borderRadius: 'var(--radius-sm)',
                    background: '#FDF2F2',
                    border: '1px solid #FCA5A5',
                    color: '#991B1B',
                    fontSize: '0.88rem',
                    marginBottom: '1.25rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}>
                    <ShieldAlert size={16} />
                    {formError}
                  </div>
                )}

                <div style={{ marginBottom: '1.35rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--ara-noir)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Tag size={16} color="var(--ara-gold)" /> 1. Thông Tin Phân Loại & Tên Gọi
                  </h3>

                  <div className="grm-form-grid-2">
                    <div className="grm-field">
                      <label className="grm-label">
                        Loại nguyên phụ liệu <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <div className="grm-radio-group">
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                          <input
                            type="radio"
                            name="materialType"
                            checked={form.materialType === 'FABRIC'}
                            onChange={() => handleTypeChange('FABRIC')}
                          />
                          Vải
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                          <input
                            type="radio"
                            name="materialType"
                            checked={form.materialType === 'AUXILIARY'}
                            onChange={() => handleTypeChange('AUXILIARY')}
                          />
                          Phụ liệu
                        </label>
                      </div>
                    </div>

                    <div className="grm-field">
                      <label className="grm-label">
                        Danh mục phân loại <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <select
                        className="grm-select"
                        value={form.category}
                        onChange={(e) => setForm({ ...form, category: e.target.value })}
                      >
                        {meta.categories
                          .filter((c) => (form.materialType === 'FABRIC' ? c.type === 'FABRIC' : c.type === 'AUXILIARY'))
                          .map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="grm-form-grid-code-name">
                    <div className="grm-field">
                      <label className="grm-label">
                        Mã nguyên phụ liệu {!editingMaterial && '(tự động sinh)'}
                      </label>
                      {editingMaterial ? (
                        <input
                          type="text"
                          className="grm-input"
                          value={form.materialCode}
                          readOnly
                          tabIndex={-1}
                          style={{
                            fontFamily: 'monospace',
                            background: '#F5F2EC',
                            color: '#473D33',
                            cursor: 'default',
                          }}
                        />
                      ) : (
                        <div
                          className="grm-input"
                          style={{
                            fontFamily: 'monospace',
                            background: '#F5F2EC',
                            color: form.materialName.trim() ? '#1F2937' : '#8A8175',
                            display: 'flex',
                            alignItems: 'center',
                            minHeight: '42px',
                            cursor: 'default',
                            userSelect: 'none',
                          }}
                        >
                          {(() => {
                            if (!form.materialName.trim()) {
                              return form.materialType === 'FABRIC'
                                ? 'VD: CV-VN-001'
                                : 'VD: PL-CA-001';
                            }
                            if (previewMaterialCode) return previewMaterialCode;
                            const typePrefix = form.materialType === 'FABRIC' ? 'CV' : 'PL';
                            const words = String(form.materialName || '')
                              .normalize('NFD')
                              .replace(/[\u0300-\u036f]/g, '')
                              .replace(/[đĐ]/g, 'D')
                              .toUpperCase()
                              .split(/[^A-Z0-9]+/)
                              .filter(Boolean);
                            const initials = words.length === 1 ? words[0].slice(0, 2) : words.map((w) => w[0]).join('');
                            return `${typePrefix}-${initials}-001`;
                          })()}
                        </div>
                      )}
                    </div>

                    <div className="grm-field">
                      <label className="grm-label">
                        Tên nguyên phụ liệu <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <input
                        type="text"
                        className="grm-input"
                        placeholder={form.materialType === 'FABRIC' ? 'Vải cotton' : 'Cúc áo'}
                        value={form.materialName}
                        onChange={(e) => setForm({ ...form, materialName: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ marginBottom: '0.5rem', borderTop: '1px solid var(--ara-border-subtle)', paddingTop: '1.15rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--ara-noir)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Sliders size={16} color="var(--ara-gold)" /> 2. Đơn Vị Tính & Thông Số Kỹ Thuật
                  </h3>

                  <div className="grm-form-grid-specs">
                    <div className="grm-field">
                      <label className="grm-label">
                        Đơn vị tính <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      {form.materialType === 'FABRIC' ? (
                        <input
                          type="text"
                          className="grm-input"
                          value="Mét"
                          disabled
                        />
                      ) : (
                        <select
                          className="grm-select"
                          value={form.unit}
                          onChange={(e) => setForm({ ...form, unit: e.target.value })}
                        >
                          {meta.units.map((u) => (
                            <option key={u.value} value={u.value}>
                              {u.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="grm-field">
                      <label className="grm-label">Màu sắc</label>
                      <input
                        type="text"
                        className="grm-input"
                        placeholder="Trắng, Đen, Xanh..."
                        value={form.color}
                        onChange={(e) => setForm({ ...form, color: e.target.value })}
                      />
                    </div>

                    <div className="grm-field">
                      <label className="grm-label">Khổ rộng (cm) <span style={{ color: '#71675c', fontWeight: 400, fontSize: '0.76rem' }}>({FABRIC_WIDTH_CM_MIN} – {FABRIC_WIDTH_CM_MAX} cm)</span></label>
                      <input
                        type="number"
                        className="grm-input"
                        min={FABRIC_WIDTH_CM_MIN}
                        max={FABRIC_WIDTH_CM_MAX}
                        step="any"
                        placeholder="160"
                        value={form.widthCm}
                        onChange={(e) => setForm({ ...form, widthCm: e.target.value })}
                      />
                    </div>

                    <div className="grm-field">
                      <label className="grm-label">Định lượng vải (g/m²) <span style={{ color: '#71675c', fontWeight: 400, fontSize: '0.76rem' }}>({FABRIC_GSM_MIN} – {FABRIC_GSM_MAX} g/m²)</span></label>
                      <input
                        type="number"
                        className="grm-input"
                        min={FABRIC_GSM_MIN}
                        max={FABRIC_GSM_MAX}
                        step="any"
                        placeholder="220"
                        value={form.gsm}
                        onChange={(e) => setForm({ ...form, gsm: e.target.value })}
                      />
                    </div>
                  </div>

                  {/* Ảnh đính kèm nguyên phụ liệu (nhiều ảnh, lưu lên Cloudinary: ARASTORE/anh-nguyen-phu-lieu) */}
                  <div className="grm-field" style={{ marginTop: '0.9rem' }}>
                    <label className="grm-label">
                      Ảnh nguyên phụ liệu ({(form.images || []).length}/10 ảnh · JPG, PNG, WebP · tối đa 5MB/ảnh)
                    </label>
                    <div style={{ padding: '0.8rem', borderRadius: '8px', border: '1px dashed #C8B9A6', background: '#FAF7F2', display: 'grid', gap: '0.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <label
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                            padding: '0.45rem 0.9rem', borderRadius: '6px', border: '1px solid #C8B9A6',
                            background: '#FFFFFF', color: '#141210', fontSize: '0.82rem', fontWeight: 600,
                            cursor: uploadingImage || (form.images || []).length >= 10 ? 'not-allowed' : 'pointer',
                            opacity: uploadingImage || (form.images || []).length >= 10 ? 0.6 : 1,
                          }}
                        >
                          <Upload size={14} />
                          <span>{uploadingImage ? 'Đang tải ảnh lên...' : 'Chọn nhiều ảnh tải lên'}</span>
                          <input
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            disabled={uploadingImage || (form.images || []).length >= 10}
                            onChange={handleMaterialImageChange}
                            style={{ display: 'none' }}
                          />
                        </label>
                        <span style={{ fontSize: '0.75rem', color: '#786E63' }}>
                          Ảnh đầu tiên sẽ dùng làm ảnh đại diện hiển thị trên danh sách kho.
                        </span>
                      </div>
                      {(form.images || []).length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem' }}>
                          {(form.images || []).map((img, idx) => (
                            <div
                              key={`${img.url}-${idx}`}
                              style={{
                                position: 'relative',
                                width: '82px',
                                borderRadius: '8px',
                                border: idx === 0 ? '2px solid #8A6A46' : '1px solid #E3D9CD',
                                background: '#FFFFFF',
                                overflow: 'hidden',
                              }}
                            >
                              <a href={img.url} target="_blank" rel="noreferrer" style={{ display: 'block', width: '82px', height: '74px' }}>
                                <img src={img.url} alt={`Ảnh ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleRemoveMaterialImage(idx)}
                                title="Xóa ảnh này"
                                style={{
                                  position: 'absolute', top: '3px', right: '3px',
                                  width: '20px', height: '20px', borderRadius: '50%',
                                  border: 'none', background: 'rgba(20, 18, 16, 0.78)', color: '#FFFFFF',
                                  cursor: 'pointer', display: 'grid', placeItems: 'center', fontSize: '12px', lineHeight: 1,
                                }}
                              >
                                ×
                              </button>
                              {idx === 0 ? (
                                <div style={{ fontSize: '10px', fontWeight: 700, textAlign: 'center', padding: '2px 4px', background: '#EFE6DA', color: '#6E5233' }}>
                                  Ảnh chính
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSetPrimaryMaterialImage(idx)}
                                  style={{
                                    width: '100%', border: 'none', background: '#FAF7F2', color: '#574F46',
                                    fontSize: '10px', fontWeight: 600, padding: '2px 4px', cursor: 'pointer',
                                  }}
                                >
                                  Đặt chính
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.75rem' }}>
                    <input
                      type="checkbox"
                      id="isActiveCheck"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    />
                    <label htmlFor="isActiveCheck" style={{ fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer' }}>
                      Kích hoạt cho phép sử dụng trong kế hoạch sản xuất & nhập/xuất kho
                    </label>
                  </div>

                  <div style={{
                    marginTop: '1.1rem',
                    padding: '0.75rem 0.9rem',
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.82rem',
                    color: '#64748B',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                  }}>
                    <Info size={15} color="#94A3B8" style={{ flexShrink: 0 }} />
                    <span>Lưu ý: Định mức tồn kho, đơn giá trung bình tham chiếu và nhà cung cấp do Chủ doanh nghiệp trực tiếp cấu hình.</span>
                  </div>
                </div>
              </div>

              <div className="grm-modal-footer">
                <button
                  type="button"
                  className="btn-ara-secondary"
                  onClick={() => setShowCreateModal(false)}
                  disabled={actionLoading}
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="btn-ara-primary"
                  disabled={actionLoading || uploadingImage}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  {actionLoading ? <RefreshCw size={15} className="spinning" /> : <CheckCircle2 size={15} />}
                  {editingMaterial ? 'Lưu cập nhật nguyên phụ liệu' : 'Tạo mới nguyên phụ liệu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: VIEW RAW MATERIAL DETAILS                                          */}
      {/* ========================================================================= */}
      {viewingMaterial && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '100%',
            maxWidth: '780px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: 'var(--ara-shadow-lg)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '1.25rem 1.5rem',
              borderBottom: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'var(--ara-bg-surface)',
            }}>
              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ara-gold)', fontWeight: 700, textTransform: 'uppercase' }}>
                  Hồ Sơ Nguyên Phụ Liệu
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.2rem' }}>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 700, color: 'var(--ara-noir)', margin: 0 }}>
                    {viewingMaterial.materialName}
                  </h2>
                  <span style={{ fontFamily: 'monospace', fontSize: '0.9rem', color: 'var(--ara-gold)', fontWeight: 700 }}>
                    ({viewingMaterial.materialCode})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingMaterial(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1 }}>
              {/* Thư viện ảnh đính kèm nguyên phụ liệu */}
              {(() => {
                const detailImages = getMaterialImages(viewingMaterial);
                return (
                  <div style={{
                    padding: '0.9rem 1rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid #E3D9CD',
                    background: '#FAF7F2',
                    marginBottom: '1.25rem',
                  }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#8A6A46', textTransform: 'uppercase', marginBottom: '0.6rem' }}>
                      Ảnh mẫu nguyên phụ liệu ({detailImages.length})
                    </div>
                    {detailImages.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem' }}>
                        {detailImages.map((img, idx) => (
                          <a
                            key={`${img.url}-${idx}`}
                            href={img.url}
                            target="_blank"
                            rel="noreferrer"
                            title="Bấm để xem ảnh kích thước đầy đủ"
                            style={{
                              width: '88px',
                              height: '88px',
                              borderRadius: '8px',
                              border: idx === 0 ? '2px solid #8A6A46' : '1px solid #E3D9CD',
                              background: '#FFFFFF',
                              overflow: 'hidden',
                              display: 'block',
                              flexShrink: 0,
                            }}
                          >
                            <img
                              src={img.url}
                              alt={`${viewingMaterial.materialName} #${idx + 1}`}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          </a>
                        ))}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.84rem', color: '#786E63' }}>
                        <ImageIcon size={20} color="#A49C92" />
                        <span>Chưa có ảnh đính kèm. Bạn có thể bấm &ldquo;Chỉnh sửa NPL này&rdquo; để tải ảnh lên.</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: '0.85rem',
                background: viewingMaterial.isLowStock ? '#FEF2F2' : '#F1F8F5',
                border: `1px solid ${viewingMaterial.isLowStock ? '#FCA5A5' : '#A7F3D0'}`,
                padding: '1rem',
                borderRadius: 'var(--radius-sm)',
                marginBottom: '1.5rem',
              }}>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase' }}>Khả dụng cho may</div>
                  <div style={{ fontSize: '1.45rem', fontWeight: 700, color: viewingMaterial.isLowStock ? '#DC2626' : '#047857' }}>
                    {viewingMaterial.availableQty} {formatUnitVi(viewingMaterial.unit)}
                  </div>
                  {viewingMaterial.isLowStock && (
                    <div style={{ fontSize: '0.72rem', color: '#B91C1C', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '2px' }}>
                      <AlertTriangle size={11} /> Cảnh báo dưới an toàn
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase' }}>Tồn thực tế trong kho</div>
                  <div style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                    {viewingMaterial.onHandQty || 0} {formatUnitVi(viewingMaterial.unit)}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase' }}>Chờ cất vào kệ</div>
                  <div style={{ fontSize: '1.45rem', fontWeight: 700, color: '#B45309' }}>
                    {viewingMaterial.pendingPutawayQty || 0} {formatUnitVi(viewingMaterial.unit)}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase' }}>Đang giữ chỗ lệnh xuất</div>
                  <div style={{ fontSize: '1.45rem', fontWeight: 700, color: '#4B5563' }}>
                    {viewingMaterial.reservedQty || 0} {formatUnitVi(viewingMaterial.unit)}
                  </div>
                </div>
              </div>

              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '1rem',
                fontSize: '0.88rem',
                marginBottom: '1.5rem',
              }}>
                <div style={{ background: '#F9FAFB', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)' }}>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.75rem' }}>Phân loại & Danh mục</span>
                  <strong>{viewingMaterial.materialType === 'FABRIC' ? 'Vải' : 'Phụ liệu'}</strong>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)' }}>{getCategoryLabel(viewingMaterial.category)}</div>
                </div>

                <div style={{ background: '#F9FAFB', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)' }}>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.75rem' }}>Quy cách kỹ thuật</span>
                  <div>Màu: <strong>{translateColorVi(viewingMaterial.color) || 'Tiêu chuẩn'}</strong></div>
                  <div>Khổ: <strong>{viewingMaterial.widthCm ? `${viewingMaterial.widthCm} cm` : '—'}</strong></div>
                  <div>Định lượng: <strong>{viewingMaterial.gsm ? `${viewingMaterial.gsm} g/m²` : '—'}</strong></div>
                </div>

                <div style={{ background: '#F9FAFB', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)' }}>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.75rem' }}>Định mức & Giá vốn</span>
                  <div>Đơn giá trung bình: <strong>{formatCurrency(viewingMaterial.unitCost)}</strong></div>
                  <div>Tồn an toàn: <strong>{viewingMaterial.safetyStockThreshold} {formatUnitVi(viewingMaterial.unit)}</strong></div>
                  <div>Ngưỡng lưu kho (nhập trước - xuất trước): <strong>{viewingMaterial.fifoAgingThresholdDays} ngày</strong></div>
                </div>

                <div style={{ background: '#F9FAFB', padding: '0.85rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)' }}>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.75rem' }}>Nhà cung cấp gần nhất</span>
                  {viewingMaterial.latestSupplier ? (
                    <div style={{ marginTop: '2px' }}>
                      <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                        {viewingMaterial.latestSupplier.supplierName}
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--ara-text-muted)' }}>
                        {viewingMaterial.latestSupplier.supplierCode || ''}
                        {viewingMaterial.supplierPricing?.length > 1
                          ? ` · Tổng ${viewingMaterial.supplierPricing.length} NCC cung cấp`
                          : ''}
                      </div>
                    </div>
                  ) : (
                    <>
                      <strong>{viewingMaterial.supplierId?.supplierName || 'Chưa có NCC'}</strong>
                      {viewingMaterial.supplierId?.phone && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)' }}>Số điện thoại: {viewingMaterial.supplierId.phone}</div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {viewingMaterial.supplierPricing?.length > 0 && (
                <div style={{
                  marginBottom: '1.25rem',
                  border: '1px solid var(--ara-border)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                }}>
                  <div style={{
                    padding: '0.65rem 0.9rem',
                    background: 'var(--ara-bg-surface)',
                    borderBottom: '1px solid var(--ara-border)',
                    fontSize: '0.83rem',
                    fontWeight: 700,
                    color: 'var(--ara-noir)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}>
                    <span>Bảng giá theo từng Nhà cung cấp ({viewingMaterial.supplierPricing.length} NCC)</span>
                    <span style={{ fontSize: '0.74rem', fontWeight: 500, color: 'var(--ara-text-muted)' }}>
                      Đơn vị: {formatUnitVi(viewingMaterial.unit)}
                    </span>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead>
                        <tr style={{ background: '#F8FAFC', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)' }}>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>Nhà cung cấp</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>Trạng thái nguồn</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Tồn hiện tại</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Đơn giá</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Cập nhật gần nhất</th>
                        </tr>
                      </thead>
                      <tbody>
                        {viewingMaterial.supplierPricing.map((sup, sIdx) => {
                          const hasMultiPrices = sup.inStockUnitCosts?.length > 1;
                          const minP = hasMultiPrices ? sup.inStockUnitCosts[0] : sup.displayUnitCost;
                          const maxP = hasMultiPrices ? sup.inStockUnitCosts[sup.inStockUnitCosts.length - 1] : sup.displayUnitCost;
                          return (
                            <tr key={sup.supplierId || sup.supplierName || sIdx} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                              <td style={{ padding: '0.55rem 0.75rem' }}>
                                <div style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>
                                  {sup.supplierName}
                                  {sup.supplierCode && (
                                    <span style={{ color: 'var(--ara-text-muted)', fontWeight: 400, marginLeft: 4 }}>({sup.supplierCode})</span>
                                  )}
                                </div>
                                {sup.phone && (
                                  <div style={{ fontSize: '0.73rem', color: 'var(--ara-text-muted)' }}>SĐT: {sup.phone}</div>
                                )}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>
                                {sup.sourceType === 'IN_STOCK' ? (
                                  <span style={{ padding: '0.15rem 0.5rem', borderRadius: '4px', background: '#D1FAE5', color: '#065F46', fontSize: '0.72rem', fontWeight: 700 }}>
                                    Còn tồn ({sup.inStockCount} {viewingMaterial.materialType === 'FABRIC' ? 'cuộn' : 'lô'})
                                  </span>
                                ) : sup.sourceType === 'CONTRACT' ? (
                                  <span style={{ padding: '0.15rem 0.5rem', borderRadius: '4px', background: '#E0F2FE', color: '#0369A1', fontSize: '0.72rem', fontWeight: 700 }}>
                                    Theo HĐ {sup.contractCode || ''}
                                  </span>
                                ) : (
                                  <span style={{ padding: '0.15rem 0.5rem', borderRadius: '4px', background: '#F3F4F6', color: '#6B7280', fontSize: '0.72rem', fontWeight: 600 }}>
                                    Đã hết tồn
                                  </span>
                                )}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', fontWeight: 600 }}>
                                {sup.inStockQty > 0
                                  ? `${Number(sup.inStockQty).toLocaleString('vi-VN')} ${formatUnitVi(viewingMaterial.unit)}`
                                  : <span style={{ color: 'var(--ara-text-light)' }}>0 {formatUnitVi(viewingMaterial.unit)}</span>}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>
                                <div style={{ fontWeight: 700, color: 'var(--ara-gold)' }}>
                                  {hasMultiPrices
                                    ? `${formatCurrency(minP)} – ${formatCurrency(maxP)}`
                                    : formatCurrency(sup.displayUnitCost)}
                                </div>
                                {sup.sourceType === 'IN_STOCK' && sup.contractUnitCost > 0 && sup.contractUnitCost !== sup.displayUnitCost && (
                                  <div style={{ fontSize: '0.71rem', color: '#0369A1' }}>
                                    Giá HĐ {sup.contractCode ? `(${sup.contractCode})` : ''}: {formatCurrency(sup.contractUnitCost)}
                                  </div>
                                )}
                                {sup.sourceType === 'HISTORICAL' && (
                                  <div style={{ fontSize: '0.71rem', color: 'var(--ara-text-muted)' }}>Giá nhập gần nhất</div>
                                )}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', fontSize: '0.76rem', color: 'var(--ara-text-muted)' }}>
                                {sup.lastActivityAt
                                  ? new Date(sup.lastActivityAt).toLocaleDateString('vi-VN')
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {viewingMaterial.costBreakdown?.length > 0 && (
                <div style={{
                  marginBottom: '1.25rem',
                  border: '1px solid var(--ara-border)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                }}>
                  <div style={{
                    padding: '0.65rem 0.9rem',
                    background: 'var(--ara-bg-surface)',
                    borderBottom: '1px solid var(--ara-border)',
                    fontSize: '0.83rem',
                    fontWeight: 700,
                    color: 'var(--ara-noir)',
                  }}>
                    Chi tiết tồn kho theo Nhà cung cấp &amp; Mức giá (FIFO)
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead>
                        <tr style={{ background: '#F8FAFC', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)' }}>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>Nhà cung cấp</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>Số cuộn / lô</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Tồn hiện tại</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Đơn giá nhập</th>
                          <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>Giá trị tồn</th>
                        </tr>
                      </thead>
                      <tbody>
                        {viewingMaterial.costBreakdown.map((row, rIdx) => (
                          <tr key={rIdx} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                            <td style={{ padding: '0.55rem 0.75rem', fontWeight: 600 }}>
                              {row.supplierName}
                              {row.supplierCode && (
                                <span style={{ color: 'var(--ara-text-muted)', fontWeight: 400, marginLeft: 4 }}>({row.supplierCode})</span>
                              )}
                            </td>
                            <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>
                              {row.count} {row.kind === 'ROLL' ? 'cuộn' : 'lô'}
                            </td>
                            <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', fontWeight: 600 }}>
                              {Number(row.qty || 0).toLocaleString('vi-VN')} {formatUnitVi(viewingMaterial.unit)}
                            </td>
                            <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>
                              {formatCurrency(row.unitCost)}
                            </td>
                            <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', fontWeight: 700, color: 'var(--ara-gold)' }}>
                              {formatCurrency(row.totalValue)}
                            </td>
                          </tr>
                        ))}
                        <tr style={{ background: '#FAF7F2', fontWeight: 700 }}>
                          <td style={{ padding: '0.55rem 0.75rem' }}>Tổng cộng</td>
                          <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>
                            {viewingMaterial.costBreakdown.reduce((s, r) => s + r.count, 0)} {viewingMaterial.materialType === 'FABRIC' ? 'cuộn' : 'lô'}
                          </td>
                          <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>
                            {viewingMaterial.costBreakdown.reduce((s, r) => s + Number(r.qty || 0), 0).toLocaleString('vi-VN')} {formatUnitVi(viewingMaterial.unit)}
                          </td>
                          <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', color: 'var(--ara-text-muted)' }}>
                            BQ: {formatCurrency(viewingMaterial.weightedAvgUnitCost || viewingMaterial.unitCost)}
                          </td>
                          <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', color: '#047857' }}>
                            {formatCurrency(viewingMaterial.totalTrackedValue || 0)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div style={{
                padding: '0.9rem',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--ara-bg-surface)',
                border: '1px solid var(--ara-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                  <Info size={16} color="var(--ara-gold)" />
                  <span>
                    Mặt hàng này đang liên kết với <strong>{viewingMaterial.activeLotsCount || 0}</strong> lô kho và <strong>{viewingMaterial.activeRollsCount || 0}</strong> cuộn vải trong hệ thống quản lý kho.
                  </span>
                </div>
              </div>
            </div>

            <div style={{
              padding: '1rem 1.5rem',
              borderTop: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: '0.75rem',
              background: 'var(--ara-bg-surface)',
            }}>
              <button
                type="button"
                onClick={async () => {
                  const m = viewingMaterial;
                  await handleToggleStatus(m);
                  setViewingMaterial((prev) => (prev ? { ...prev, isActive: !prev.isActive } : null));
                }}
                disabled={actionLoading}
                style={{
                  padding: '0.45rem 0.85rem',
                  borderRadius: 'var(--radius-sm)',
                  background: viewingMaterial.isActive ? '#FEF2F2' : '#ECFDF5',
                  color: viewingMaterial.isActive ? '#B91C1C' : '#047857',
                  border: `1px solid ${viewingMaterial.isActive ? '#FECACA' : '#A7F3D0'}`,
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  cursor: 'pointer',
                  marginRight: 'auto',
                }}
              >
                {viewingMaterial.isActive ? <ToggleLeft size={15} /> : <ToggleRight size={15} />}
                {viewingMaterial.isActive ? 'Ngừng sử dụng' : 'Kích hoạt lại'}
              </button>
              <button
                type="button"
                className="btn-ara-secondary"
                onClick={() => setViewingMaterial(null)}
              >
                Đóng
              </button>
              <button
                type="button"
                className="btn-ara-primary"
                onClick={() => {
                  const m = viewingMaterial;
                  setViewingMaterial(null);
                  handleOpenEdit(m);
                }}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <Edit3 size={15} /> Chỉnh sửa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREATE / EDIT CATEGORY                                             */}
      {/* ========================================================================= */}
      {showCategoryModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '100%',
            maxWidth: '560px',
            boxShadow: 'var(--ara-shadow-lg)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '1.25rem 1.5rem',
              borderBottom: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'var(--ara-bg-surface)',
            }}>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0, color: 'var(--ara-noir)' }}>
                {editingCategory ? 'Chỉnh Sửa Danh Mục' : 'Thêm Danh Mục Phân Loại Mới'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmitCategoryForm}>
              <div style={{ padding: '1.5rem' }}>
                {categoryFormError && (
                  <div style={{
                    padding: '0.7rem 0.9rem',
                    borderRadius: 'var(--radius-sm)',
                    background: '#FDF2F2',
                    border: '1px solid #FCA5A5',
                    color: '#991B1B',
                    fontSize: '0.85rem',
                    marginBottom: '1rem',
                  }}>
                    {categoryFormError}
                  </div>
                )}

                <div style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Tên danh mục <span style={{ color: '#DC2626' }}>*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ví dụ: Dây thun / Chun may, Ruy băng, Vải lót..."
                    value={categoryForm.categoryName}
                    onChange={(e) => setCategoryForm({ ...categoryForm, categoryName: e.target.value })}
                    style={{ width: '100%', padding: '0.55rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.9rem' }}
                  />
                </div>

                {!editingCategory && (
                  <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                      Phân loại cấp lớn <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.3rem' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                        <input
                          type="radio"
                          name="catMatType"
                          checked={categoryForm.materialType === 'FABRIC'}
                          onChange={() => setCategoryForm({ ...categoryForm, materialType: 'FABRIC' })}
                        />
                        Nhóm Vải
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                        <input
                          type="radio"
                          name="catMatType"
                          checked={categoryForm.materialType === 'AUXILIARY'}
                          onChange={() => setCategoryForm({ ...categoryForm, materialType: 'AUXILIARY' })}
                        />
                        Nhóm Phụ liệu
                      </label>
                    </div>
                  </div>
                )}

                {!editingCategory && (
                  <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                      Mã danh mục (để trống tự sinh mã):
                    </label>
                    <input
                      type="text"
                      placeholder="Ví dụ: DAY_THUN, RUY_BANG, VAI_LOT..."
                      value={categoryForm.categoryCode}
                      onChange={(e) => setCategoryForm({ ...categoryForm, categoryCode: e.target.value.toUpperCase() })}
                      style={{ width: '100%', padding: '0.55rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.9rem', fontFamily: 'monospace' }}
                    />
                  </div>
                )}

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Mô tả danh mục:
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Ghi chú chi tiết mục đích sử dụng của danh mục này..."
                    value={categoryForm.description}
                    onChange={(e) => setCategoryForm({ ...categoryForm, description: e.target.value })}
                    style={{ width: '100%', padding: '0.55rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--ara-border)', fontSize: '0.88rem', resize: 'vertical' }}
                  />
                </div>
              </div>

              <div style={{
                padding: '1rem 1.5rem',
                borderTop: '1px solid var(--ara-border)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '0.75rem',
                background: 'var(--ara-bg-surface)',
              }}>
                <button
                  type="button"
                  className="btn-ara-secondary"
                  onClick={() => setShowCategoryModal(false)}
                  disabled={actionLoading}
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="btn-ara-primary"
                  disabled={actionLoading}
                >
                  {actionLoading ? <RefreshCw size={15} className="spinning" /> : editingCategory ? 'Lưu cập nhật' : 'Tạo danh mục'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CONFIRM DELETE CATEGORY (RÀNG BUỘC PHẢI HẾT NPL)                   */}
      {/* ========================================================================= */}
      {deletingCategory && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '100%',
            maxWidth: '520px',
            boxShadow: 'var(--ara-shadow-lg)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '1.25rem 1.5rem',
              borderBottom: '1px solid var(--ara-border)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.65rem',
              background: (deletingCategory.itemCount || 0) > 0 ? '#FEF2F2' : '#F9FAFB',
              color: (deletingCategory.itemCount || 0) > 0 ? '#991B1B' : 'var(--ara-noir)',
            }}>
              <AlertTriangle size={22} color={(deletingCategory.itemCount || 0) > 0 ? '#DC2626' : '#B45309'} />
              <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>
                {(deletingCategory.itemCount || 0) > 0 ? 'Chặn Xóa Danh Mục Nguyên Phụ Liệu' : 'Xác Nhận Xóa Danh Mục Nguyên Phụ Liệu'}
              </h3>
            </div>

            <div style={{ padding: '1.5rem', fontSize: '0.9rem', lineHeight: 1.5 }}>
              <div style={{
                background: '#F9FAFB',
                padding: '0.85rem',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--ara-border)',
                marginBottom: '1rem',
              }}>
                <div style={{ fontWeight: 700, color: 'var(--ara-noir)' }}>{deletingCategory.categoryName}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', marginTop: '2px' }}>
                  Mã: <strong>{deletingCategory.categoryCode}</strong> · Phân loại: {deletingCategory.materialType === 'FABRIC' ? 'Vải' : 'Phụ liệu'}
                </div>
                <div style={{ fontSize: '0.85rem', marginTop: '4px' }}>
                  Số lượng nguyên phụ liệu đang có: <strong style={{ color: (deletingCategory.itemCount || 0) > 0 ? '#DC2626' : '#059669' }}>{deletingCategory.itemCount || 0} mặt hàng</strong>
                </div>
              </div>

              {(deletingCategory.itemCount || 0) > 0 ? (
                <div style={{
                  padding: '0.85rem',
                  borderRadius: '4px',
                  background: '#FEF2F2',
                  border: '1px solid #FECACA',
                  color: '#991B1B',
                  fontSize: '0.85rem',
                }}>
                  <strong>* Quy định an toàn hệ thống:</strong>
                  <p style={{ margin: '0.35rem 0 0' }}>
                    Danh mục này vẫn còn <strong>{deletingCategory.itemCount} nguyên phụ liệu</strong>. Bạn phải <strong>xóa hết tất cả {deletingCategory.itemCount} nguyên phụ liệu này</strong> trong mục "Danh sách Nguyên Phụ Liệu" trước khi được phép xóa danh mục!
                  </p>
                </div>
              ) : (
                <p style={{ margin: 0, color: '#374151' }}>
                  Danh mục này hiện không còn nguyên phụ liệu nào. Bạn có chắc chắn muốn xóa vĩnh viễn danh mục <strong>"{deletingCategory.categoryName}"</strong> khỏi hệ thống?
                </p>
              )}
            </div>

            <div style={{
              padding: '1rem 1.5rem',
              borderTop: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '0.75rem',
              background: 'var(--ara-bg-surface)',
            }}>
              <button
                type="button"
                className="btn-ara-secondary"
                onClick={() => setDeletingCategory(null)}
              >
                {(deletingCategory.itemCount || 0) > 0 ? 'Đóng' : 'Hủy bỏ'}
              </button>

              {(deletingCategory.itemCount || 0) > 0 ? (
                <button
                  type="button"
                  className="btn-ara-primary"
                  onClick={() => {
                    const code = deletingCategory.categoryCode;
                    setDeletingCategory(null);
                    handleViewCategoryItems(code);
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  <ArrowRight size={15} /> Đi tới xóa nguyên phụ liệu trong danh mục này
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmDeleteCategory}
                  disabled={actionLoading}
                  /* Nút xác nhận xóa danh mục phân loại NPL */
                  style={{
                    padding: '0.5rem 1rem',
                    borderRadius: 'var(--radius-sm)',
                    background: '#DC2626',
                    color: '#FFFFFF',
                    border: '1px solid #B91C1C',
                    fontSize: '0.88rem',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    cursor: 'pointer',
                  }}
                >
                  {actionLoading ? <RefreshCw size={15} className="spinning" /> : <Trash2 size={15} />}
                  Xác nhận xóa danh mục
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
