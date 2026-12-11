/**
 * ============================================================================
 * @title        : Raw Materials & Categories Controller
 * @author       : AraWMS Team
 * @createdDate  : 2026-11-09
 * @lastModified : 2026-11-09
 * @description  : Tiếp nhận và xử lý HTTP requests cho Quản lý Danh mục & Nguyên Phụ Liệu.
 * @module       : Garment Technical / Raw Materials
 * @layer        : Controller
 * ============================================================================
 */

import * as rawMaterialsService from './rawMaterials.service.js';
import { uploadMaterialImageFiles } from '../../../common/services/materialImageStorage.js';

// ============================================================================
// CATEGORY CONTROLLERS
// ============================================================================

/**
 * Lấy danh sách danh mục phân loại NPL kèm số lượng NPL trong từng danh mục.
 * @route GET /api/garment-technical/raw-materials/categories
 */
export const listCategories = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.listCategories();
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Xem trước mã nguyên phụ liệu dự kiến sẽ sinh (chỉ đọc, không tăng bộ đếm).
 * @route GET /api/garment-technical/raw-materials/preview-code
 */
export const previewMaterialCode = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.previewRawMaterialCode({
      materialType: req.query.materialType,
      materialName: req.query.materialName,
    });
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Tạo mới danh mục phân loại NPL.
 * @route POST /api/garment-technical/raw-materials/categories
 */
// UC-025: Tạo mới danh mục nguyên phụ liệu (FT-02 Quản lý dữ liệu gốc)
export const createCategory = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.createCategory(req.body);
    return res.status(201).json({
      success: true,
      message: `Đã tạo mới danh mục "${result.categoryName}" (${result.categoryCode}) thành công!`,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Cập nhật danh mục phân loại NPL.
 * @route PUT /api/garment-technical/raw-materials/categories/:id
 */
// UC-026: Cập nhật danh mục nguyên phụ liệu (FT-02 Quản lý dữ liệu gốc)
export const updateCategory = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.updateCategory(req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: `Đã cập nhật danh mục "${result.categoryName}" thành công!`,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Xóa danh mục phân loại NPL (Bắt buộc phải xóa hết NPL trong danh mục trước).
 * @route DELETE /api/garment-technical/raw-materials/categories/:id
 */
export const deleteCategory = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.deleteCategory(req.params.id);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
};

// ============================================================================
// RAW MATERIAL CONTROLLERS
// ============================================================================

/**
 * Tải ảnh nguyên phụ liệu lên Cloudinary (thư mục ARASTORE/anh-nguyen-phu-lieu).
 * @route POST /api/garment-technical/raw-materials/upload-image
 */
export const uploadMaterialImage = async (req, res, next) => {
  try {
    const files = [
      ...(Array.isArray(req.files?.images) ? req.files.images : []),
      ...(Array.isArray(req.files?.image) ? req.files.image : []),
      ...(req.file ? [req.file] : []),
    ];
    if (files.length === 0) {
      const error = new Error('Vui lòng chọn ít nhất một tệp ảnh nguyên phụ liệu để tải lên.');
      error.status = 400;
      throw error;
    }
    if (files.length > 10) {
      const error = new Error('Mỗi lần tải lên tối đa 10 ảnh nguyên phụ liệu.');
      error.status = 400;
      throw error;
    }
    const uploaded = await uploadMaterialImageFiles(files, 'NPL');
    return res.status(200).json({
      success: true,
      message: `Đã tải lên ${uploaded.length} ảnh nguyên phụ liệu thành công.`,
      data: {
        images: uploaded,
        imageUrl: uploaded[0]?.url || '',
        imagePublicId: uploaded[0]?.publicId || '',
      },
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Lấy danh sách nguyên phụ liệu kèm bộ lọc và phân trang.
 * @route GET /api/garment-technical/raw-materials
 */
export const listMaterials = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.listRawMaterials(req.query);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Lấy chi tiết nguyên phụ liệu theo ID.
 * @route GET /api/garment-technical/raw-materials/:id
 */
export const getMaterial = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.getRawMaterialById(req.params.id);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Tạo mới một nguyên phụ liệu vào hệ thống.
 * @route POST /api/garment-technical/raw-materials
 */
// UC-027: Tạo mới nguyên phụ liệu (FT-02 Quản lý dữ liệu gốc)
export const createMaterial = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.createRawMaterial(req.body, req.user);
    return res.status(201).json({
      success: true,
      message: `Đã tạo mới nguyên phụ liệu "${result.materialName}" (${result.materialCode}) thành công!`,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Cập nhật thông tin nguyên phụ liệu.
 * @route PUT /api/garment-technical/raw-materials/:id
 */
// UC-028: Cập nhật nguyên phụ liệu (FT-02 Quản lý dữ liệu gốc)
export const updateMaterial = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.updateRawMaterial(req.params.id, req.body, req.user);
    return res.status(200).json({
      success: true,
      message: `Đã cập nhật thông tin nguyên phụ liệu "${result.materialName}" (${result.materialCode}) thành công!`,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * Đổi trạng thái hoạt động (Active / Inactive).
 * @route PATCH /api/garment-technical/raw-materials/:id/toggle-status
 */
export const toggleStatus = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.toggleRawMaterialStatus(req.params.id);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
};

/**
 * Lấy siêu dữ liệu phục vụ bộ lọc & form.
 * @route GET /api/garment-technical/raw-materials/meta
 */
export const getMeta = async (req, res, next) => {
  try {
    const result = await rawMaterialsService.getRawMaterialMeta();
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};
