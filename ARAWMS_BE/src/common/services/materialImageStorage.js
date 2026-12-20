/*
 * File: materialImageStorage.js
 * Description: Upload và dọn dẹp ảnh nguyên phụ liệu lên Cloudinary trong thư mục ARASTORE/anh-nguyen-phu-lieu.
 */
import { randomBytes } from 'node:crypto';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../../config/cloudinaryFolders.js';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

export const configureMaterialImageCloudinary = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw Object.assign(new Error('Chưa cấu hình Cloudinary để lưu ảnh nguyên phụ liệu.'), {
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

export const materialImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 10 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(
        Object.assign(new Error('Chỉ chấp nhận tệp ảnh JPG, PNG hoặc WebP (tối đa 5MB).'), {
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
 * Tải một Buffer ảnh nguyên phụ liệu lên Cloudinary trong thư mục ARASTORE/anh-nguyen-phu-lieu.
 */
export const uploadMaterialImageBuffer = (buffer, { prefix = 'NPL', fileName = 'material.jpg' } = {}) => {
  configureMaterialImageCloudinary();
  const folder = ARASTORE_CLOUDINARY_FOLDERS.materialImages;
  const safeBase = String(fileName || 'material')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const uniqueName = `${prefix}_${Date.now()}_${randomBytes(6).toString('hex')}_${safeBase || 'img'}`;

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
          imageUrl: result.secure_url,
          imagePublicId: result.public_id,
          fileName: fileName || `${uniqueName}.jpg`,
          uploadedAt: new Date(),
        });
      }
    );
    stream.end(buffer);
  });
};

/**
 * Tải nhiều ảnh nguyên phụ liệu lên Cloudinary; tự dọn nếu lỗi giữa chừng.
 */
export const uploadMaterialImageFiles = async (files = [], prefix = 'NPL') => {
  if (!Array.isArray(files) || files.length === 0) return [];
  const uploaded = [];
  try {
    for (const file of files) {
      const asset = await uploadMaterialImageBuffer(file.buffer, {
        prefix,
        fileName: file.originalname || 'material.jpg',
      });
      uploaded.push(asset);
    }
    return uploaded;
  } catch (error) {
    await Promise.allSettled(uploaded.map((item) => destroyMaterialImage(item.publicId)));
    throw error;
  }
};

/**
 * Xóa ảnh cũ trên Cloudinary khi thay ảnh mới hoặc xóa nguyên phụ liệu.
 */
export const destroyMaterialImage = async (publicId) => {
  if (!publicId) return;
  try {
    configureMaterialImageCloudinary();
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
  } catch {
    // Bỏ qua lỗi dọn dẹp để không cản trở luồng chính
  }
};

export const destroyMaterialImages = async (publicIds = []) => {
  const unique = [...new Set((publicIds || []).filter(Boolean))];
  if (!unique.length) return;
  await Promise.allSettled(unique.map((pid) => destroyMaterialImage(pid)));
};
