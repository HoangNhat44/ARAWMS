/*
 * File: materialInvoiceStorage.js
 * Description: Upload và dọn dẹp ảnh hóa đơn nhập nguyên phụ liệu & ảnh phiếu chi
 *              lên Cloudinary trong thư mục ARASTORE/hoa-don-nhap-nguyen-phu-lieu.
 */
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../../config/cloudinaryFolders.js';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

export const configureMaterialInvoiceCloudinary = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw Object.assign(new Error('Chưa cấu hình Cloudinary để lưu ảnh hóa đơn.'), {
      status: 503,
      statusCode: 503,
      code: 'CLOUDINARY_NOT_CONFIGURED',
    });
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
};

export const materialInvoiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(
        Object.assign(new Error('Chỉ chấp nhận tệp ảnh JPG, PNG hoặc WebP.'), {
          status: 400,
          statusCode: 400,
          code: 'INVALID_FILE_TYPE',
        })
      );
    }
    return cb(null, true);
  },
});

/**
 * Tải một Buffer ảnh lên Cloudinary trong thư mục ARASTORE/hoa-don-nhap-nguyen-phu-lieu.
 */
export const uploadMaterialInvoiceBuffer = (buffer, { prefix = 'HD', fileName = 'image.jpg' } = {}) => {
  configureMaterialInvoiceCloudinary();
  const folder = ARASTORE_CLOUDINARY_FOLDERS.materialInvoices;
  const safeBase = String(fileName || 'image')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const uniqueName = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${safeBase || 'img'}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: 'image',
        type: 'upload',
        folder,
        asset_folder: folder,
        public_id: uniqueName,
        display_name: uniqueName,
        overwrite: false,
      },
      (error, result) => {
        if (error) return reject(error);
        if (!result?.secure_url || !result?.public_id) {
          return reject(new Error('Cloudinary không trả về đường dẫn ảnh hợp lệ.'));
        }
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          fileName: fileName || `${uniqueName}.jpg`,
          uploadedAt: new Date(),
        });
      }
    );
    stream.end(buffer);
  });
};

/**
 * Tải nhiều file multer lên Cloudinary; nếu có lỗi giữa chừng sẽ tự dọn các ảnh đã tải.
 */
export const uploadMaterialInvoiceFiles = async (files = [], prefix = 'HD') => {
  if (!Array.isArray(files) || files.length === 0) return [];
  const uploaded = [];
  try {
    for (const file of files) {
      const asset = await uploadMaterialInvoiceBuffer(file.buffer, {
        prefix,
        fileName: file.originalname || 'hoa-don.jpg',
      });
      uploaded.push(asset);
    }
    return uploaded;
  } catch (err) {
    await removeMaterialInvoiceAssets(uploaded);
    throw err;
  }
};

/**
 * Xóa danh sách ảnh đã tải lên Cloudinary khi thao tác lưu DB bị lỗi.
 */
export const removeMaterialInvoiceAssets = async (assets = []) => {
  if (!Array.isArray(assets) || assets.length === 0) return;
  try {
    configureMaterialInvoiceCloudinary();
    await Promise.allSettled(
      assets
        .filter((a) => a?.publicId)
        .map((a) => cloudinary.uploader.destroy(a.publicId, { resource_type: 'image' }))
    );
  } catch {
    // Không chặn lỗi chính khi dọn ảnh
  }
};
