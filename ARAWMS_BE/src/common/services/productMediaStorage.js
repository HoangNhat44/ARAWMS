/*
 * File: productMediaStorage.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Mô tả: UC-029, UC-031, UC-035 - Cấu hình Cloudinary, đặt thư mục / tên tệp cho ảnh và video sản phẩm,
 * tải ảnh từ URL (import Excel) lên Cloudinary và xóa các tệp vừa tải khi lưu sản phẩm thất bại.
 */
import { v2 as cloudinary } from 'cloudinary';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../../config/cloudinaryFolders.js';

/** UC-029, UC-031, UC-035 - Cấu hình Cloudinary từ biến môi trường CLOUDINARY_*; thiếu cấu hình thì báo lỗi 503 CLOUDINARY_NOT_CONFIGURED. */
export const configureProductCloudinary = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw Object.assign(new Error('Chưa cấu hình Cloudinary'), { status: 503, code: 'CLOUDINARY_NOT_CONFIGURED' });
  }
  cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET, secure: true });
};

/**
 * UC-029, UC-031, UC-035 - Tạo tùy chọn tải lên Cloudinary cho ảnh / video sản phẩm: thư mục ảnh hoặc video sản phẩm,
 * tên tệp = mã sản phẩm (thêm hậu tố _suffix nếu có, dùng cho ảnh phụ), loại tài nguyên image / video.
 */
export const productMediaOptions = (productCode, kind, suffix = '') => {
  const folder = kind === 'video' ? ARASTORE_CLOUDINARY_FOLDERS.productVideos : ARASTORE_CLOUDINARY_FOLDERS.productImages;
  const name = suffix ? `${productCode}_${suffix}` : productCode;
  return {
    resource_type: kind === 'video' ? 'video' : 'image', type: 'upload',
    asset_folder: folder, public_id: `${folder}/${name}`, display_name: name,
    unique_filename: false, overwrite: false,
  };
};

/**
 * UC-035 - Tải ảnh / video từ URL công khai (cột Images / Videos của file Excel) lên Cloudinary: Cloudinary tự tải tệp
 * từ URL; video dùng upload_large. Trả về kết quả Cloudinary (secure_url, public_id).
 */
export const copyProductMediaUrl = async (url, productCode, kind, suffix = '') => {
  configureProductCloudinary();
  const options = productMediaOptions(productCode, kind, suffix);
  const result = kind === 'video'
    ? await cloudinary.uploader.upload_large(url, options)
    : await cloudinary.uploader.upload(url, options);
  if (!result?.secure_url || !result?.public_id) throw new Error(`Cloudinary không trả về thông tin ${kind}`);
  return result;
};

/** UC-029, UC-031, UC-035 - Xóa trên Cloudinary các tệp vừa tải lên trong một lần lưu / import sản phẩm bị thất bại. */
export const removeProductMedia = async (assets) => {
  if (!assets.length) return;
  configureProductCloudinary();
  await Promise.allSettled(assets.map((asset) => cloudinary.uploader.destroy(asset.public_id, { resource_type: asset.resource_type })));
};
