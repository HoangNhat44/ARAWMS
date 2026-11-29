/**
 * ============================================================================
 * @title        : Chat Attachment Upload Middleware & Cloud Storage Helper
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-29
 * @description  : Middleware Multer (memoryStorage) tiếp nhận ảnh / tệp Seller gửi cho khách hàng
 *                 trong khung chat (UC-74). Khi deploy web (có biến môi trường Cloudinary),
 *                 tệp được đẩy trực tiếp từ RAM lên Cloudinary (không ghi vào thư mục project);
 *                 chỉ fallback về uploads/chat khi môi trường dev/test chưa cấu hình Cloudinary.
 * @module       : Conversational Commerce / Chat Interface
 * @layer        : Middleware
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../../config/cloudinaryFolders.js';

/** Thư mục dự phòng lưu tệp đính kèm chat khi chạy offline không có Cloudinary */
export const CHAT_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'chat');

const MAX_FILE_SIZE = 8 * 1000 * 1000; // NOTE: Giới hạn 8MB an toàn (<= 8_000_000 bytes theo SonarQube S5693)
const MAX_FILES = 5;

/** Danh sách MIME cho phép: ảnh, video, audio và tài liệu văn phòng phổ biến */
const ALLOWED_MIME = [
  /^image\/(jpeg|png|gif|webp)$/,
  /^video\/(mp4|quicktime|webm)$/,
  /^audio\/(mpeg|mp4|ogg|wav|webm)$/,
  /^application\/pdf$/,
  /^application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/,
  /^application\/vnd\.ms-excel$/,
  /^application\/zip$/,
  /^text\/plain$/,
];

const MIME_EXTENSION_FALLBACK = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'application/pdf': '.pdf',
};

/** Giữ tệp trên RAM (memoryStorage) để stream trực tiếp lên Cloudinary & Messenger, không ghi rác vào project */
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME.some((re) => re.test(file.mimetype))) return cb(null, true);
  cb(new Error(`Định dạng tệp không được hỗ trợ: ${file.mimetype}`));
};

const uploader = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES },
});

/** Kiểm tra xem biến môi trường Cloudinary đã được cấu hình đầy đủ hay chưa. */
export const isCloudinaryConfigured = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );

/**
 * Tạo tên tệp ngẫu nhiên an toàn (tránh trùng lặp, chặn path traversal và hỗ trợ ảnh dán clipboard không đuôi).
 *
 * @param {Object} file - Đối tượng file từ Multer.
 * @returns {string} Tên tệp an toàn kèm phần mở rộng.
 */
export const buildChatFilename = (file = {}) => {
  const rawExt = path.extname(file.originalname || '').toLowerCase().slice(0, 10);
  const ext = rawExt || MIME_EXTENSION_FALLBACK[file.mimetype] || '';
  return `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
};

/**
 * Đẩy trực tiếp Buffer tệp chat lên thư mục Cloudinary dùng chung của dự án (`ARASTORE/tep-tin-chat`).
 *
 * @param {Buffer} buffer - Dữ liệu nhị phân của tệp.
 * @param {Object} meta - Thông tin tên tệp và MIME type.
 * @param {string} meta.filename - Tên tệp an toàn.
 * @param {string} [meta.mimetype] - MIME type của tệp.
 * @returns {Promise<{url: string, publicId: string, storage: 'cloudinary'}>}
 */
export const uploadBufferToCloudinary = (buffer, { filename, mimetype = '' }) => {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const isMedia = mimetype.startsWith('image/') || mimetype.startsWith('video/') || mimetype.startsWith('audio/');
  const publicId = isMedia ? path.parse(filename).name : filename;
  const folder = ARASTORE_CLOUDINARY_FOLDERS.chatAttachments;

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        asset_folder: folder,
        public_id: publicId,
        resource_type: 'auto',
        overwrite: false,
      },
      (err, result) => {
        if (err) return reject(err);
        if (!result?.secure_url) {
          return reject(new Error('Cloudinary không trả về đường dẫn tệp hợp lệ'));
        }
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          storage: 'cloudinary',
        });
      }
    );
    uploadStream.end(buffer);
  });
};

/**
 * Lưu trữ bền vững một tệp đính kèm chat:
 * - Ưu tiên tải lên Cloudinary (chuẩn deploy web, không tạo file cục bộ trong project).
 * - Chỉ fallback lưu cục bộ vào `uploads/chat` khi môi trường dev/test chưa cấu hình Cloudinary.
 *
 * @param {Object} file - Tệp từ Multer (memoryStorage có `file.buffer`, hoặc legacy có `file.path`).
 * @param {Object} [options] - Tuỳ chọn mở rộng (hỗ trợ inject uploader khi unit test).
 * @returns {Promise<{url: string, filename: string, buffer: Buffer, storage: 'cloudinary'|'local'}>}
 */
export const persistChatAttachment = async (file, { uploadToCloudinary = uploadBufferToCloudinary } = {}) => {
  const filename = file.filename || buildChatFilename(file);
  const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : await fs.promises.readFile(file.path);

  if (isCloudinaryConfigured()) {
    const uploaded = await uploadToCloudinary(buffer, { filename, mimetype: file.mimetype });
    return { url: uploaded.url, filename, buffer, storage: 'cloudinary' };
  }

  // Fallback dev/offline khi chưa khai báo CLOUDINARY_* trong .env
  if (!file.path) {
    await fs.promises.mkdir(CHAT_UPLOAD_DIR, { recursive: true });
    await fs.promises.writeFile(path.join(CHAT_UPLOAD_DIR, filename), buffer);
  }
  return { url: `/uploads/chat/${filename}`, filename, buffer, storage: 'local' };
};

/**
 * Middleware nhận tối đa 5 tệp ở trường `files` và trả lỗi 400 thân thiện khi vi phạm.
 *
 * @middleware
 * @param {Object} req - Express Request (multipart/form-data).
 * @param {Object} res - Express Response.
 * @param {Function} next - Chuyển tiếp middleware kế tiếp.
 */
export const uploadChatFiles = (req, res, next) => {
  uploader.array('files', MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Tệp vượt quá dung lượng tối đa 8MB'
      : err.code === 'LIMIT_FILE_COUNT'
        ? `Chỉ được gửi tối đa ${MAX_FILES} tệp mỗi lần`
        : err.message;
    return res.status(400).json({ success: false, message });
  });
};

/**
 * Suy ra loại attachment theo chuẩn Messenger từ MIME type.
 *
 * @param {string} mimetype - MIME type của tệp.
 * @returns {'image'|'video'|'audio'|'file'} Loại attachment.
 */
export const resolveAttachmentType = (mimetype = '') => {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype.startsWith('video/')) return 'video';
  if (mimetype.startsWith('audio/')) return 'audio';
  return 'file';
};

export default {
  uploadChatFiles,
  resolveAttachmentType,
  buildChatFilename,
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
  persistChatAttachment,
  CHAT_UPLOAD_DIR,
};
