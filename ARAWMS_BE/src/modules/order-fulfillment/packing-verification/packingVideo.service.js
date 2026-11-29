/*
 * File: packingVideo.service.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Mô tả: UC-092 - Lưu trữ, đồng bộ và phát lại video đóng gói.
 */
import { Transform, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { v2 as cloudinary } from 'cloudinary';
import mongoose from 'mongoose';
import PackingSession from '../../../models/PackingSession.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import { consumePackedStock } from './packingStock.service.js';
import { ARASTORE_CLOUDINARY_FOLDERS } from '../../../config/cloudinaryFolders.js';
import { PackingError, toPackingSessionView } from './packingVerification.service.js';
import notificationTemplateService from '../../conversational-commerce/chat-interface/notificationTemplate.service.js';

export const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
const videoTypes = new Set(['video/webm', 'video/mp4']);
let indexesReady;
/** Tạo index theo mã ghi hình một lần để tải lại không tạo bản ghi trùng. */
const ensureVideoIndexes = () => {
  if (!indexesReady) indexesReady = PackingSession.createIndexes().catch((error) => {
    indexesReady = null;
    throw error;
  });
  return indexesReady;
};

/** Cấu hình Cloudinary từ biến môi trường của backend. */
const configureCloudinary = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new PackingError('CLOUDINARY_NOT_CONFIGURED', 503);
  }
  cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET, secure: true });
};

/** Truyền video lên Cloudinary và giới hạn dung lượng 512 MB. */
const receiveVideo = async (input, publicId) => {
  let sizeBytes = 0;
  const limit = new Transform({
    transform(chunk, encoding, callback) {
      sizeBytes += chunk.length;
      callback(sizeBytes > MAX_VIDEO_BYTES ? new PackingError('VIDEO_TOO_LARGE', 413) : null, chunk);
    },
  });
  let settle;
  const resultPromise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  resultPromise.catch(() => {});
  const upload = cloudinary.uploader.upload_chunked_stream({
    resource_type: 'video', type: 'authenticated', public_id: publicId,
    asset_folder: ARASTORE_CLOUDINARY_FOLDERS.packingVideoAssetFolder,
    display_name: publicId.split('/').at(-1),
    overwrite: false, unique_filename: false, chunk_size: 6 * 1024 * 1024,
  }, (error, result) => {
    if (error) settle.reject(error);
    else if (result?.done !== false) settle.resolve(result);
  });
  let result;
  try {
    await pipeline(input, limit, upload);
    if (!sizeBytes) throw new PackingError('EMPTY_VIDEO', 400);
    result = await resultPromise;
  } catch (error) {
    const detail = error?.message || error?.error?.message || '';
    if (/invalid signature|api_secret mismatch|unknown api key/i.test(detail)) {
      throw new PackingError('CLOUDINARY_AUTH_FAILED', 503);
    }
    throw error;
  }
  if (!result?.public_id || !result?.secure_url || !result?.asset_id) {
    throw new Error('Cloudinary did not return complete video metadata');
  }
  return { result, sizeBytes };
};

/** Từ chối mã ghi hình sai định dạng trước khi truy cập kho lưu trữ. */
const validateRecording = (sessionId, recordingId) => {
  if (!mongoose.isValidObjectId(sessionId)) throw new PackingError('INVALID_SESSION', 400);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(recordingId || '')) throw new PackingError('INVALID_RECORDING_ID', 400);
};

/**
 * UC-092 - Public ID của video đóng hàng trên Cloudinary = mã đơn + mã lần quay, ví dụ ORD-00002_5ec8886d26fb.
 * Mỗi lần quay là một file riêng: không trùng với video cũ khi mã đơn được dùng lại (ví dụ sau khi xóa dữ liệu),
 * nên Cloudinary không thể trả về video của đơn khác. Hai dạng tên theo mã phiên + mã lần quay bên dưới dùng để tìm video đã lưu theo cách đặt tên đó.
 */
const recordingTag = (recordingId) => String(recordingId).replace(/^recording_/, '').slice(0, 12);
const publicIdFor = (orderCode, recordingId) =>
  `${ARASTORE_CLOUDINARY_FOLDERS.packingVideos}/${orderCode}_${recordingTag(recordingId)}`;
const previousPublicIdFor = (sessionId, recordingId) => `${ARASTORE_CLOUDINARY_FOLDERS.packingVideos}/${sessionId}/${recordingId}`;
const legacyPublicIdFor = (sessionId, recordingId) => `packing/${sessionId}/${recordingId}`;

/** Lấy mã đơn nghiệp vụ dùng làm tên file trên Cloudinary. */
const orderCodeFor = async (packing) => {
  const orderCode = (await SalesOrder.findById(packing.orderId).select('orderCode').lean())?.orderCode;
  if (!orderCode || !/^[\p{L}\p{N}_.-]{2,100}$/u.test(orderCode)) {
    throw new PackingError('INVALID_ORDER_CODE', 400);
  }
  return orderCode;
};

/** Lưu tạm thông tin video đã tải lên để khôi phục khi ghi DB thất bại. */
const stageVideo = async (packing, recordingId, resource, durationMs, orderCode) => {
  await ensureVideoIndexes();
  const previous = await PackingSession.findOne({ recordingId }).select('_id').lean();
  if (previous && String(previous._id) !== String(packing._id)) throw new PackingError('RECORDING_ID_CONFLICT');
  const publicId = resource.public_id;
  if (![publicIdFor(orderCode, recordingId), previousPublicIdFor(packing._id, recordingId), legacyPublicIdFor(packing._id, recordingId)].includes(publicId) ||
      !resource.asset_id || !resource.secure_url) {
    throw new PackingError('VIDEO_RESOURCE_MISMATCH', 502);
  }
  const staged = await PackingSession.findOneAndUpdate(
    { _id: packing._id, $or: [{ recordingId: { $exists: false } }, { recordingId }] },
    { $set: { recordingId, pendingVideo: {
      recordingId,
      cloudinaryPublicId: publicId, cloudinaryAssetId: resource.asset_id,
      cloudinaryUrl: resource.secure_url, mimeType: `video/${resource.format}`,
      fileSize: resource.bytes, durationMs: Math.max(1, Math.round((resource.duration || 0) * 1000) || durationMs),
      uploadedAt: new Date(resource.created_at || Date.now()),
    } } },
    { new: true }
  );
  if (!staged) throw new PackingError('RECORDING_ID_CONFLICT');
  return staged.pendingVideo;
};

/** Gắn video đã lưu với đơn hàng khi đóng gói hoàn tất. */
const linkExistingOrderVideo = async (packing, video, dbSession) => {
  const linked = await SalesOrder.updateOne(
    { _id: packing.orderId, $or: [
      { 'warehouseFulfillment.packagingVideoUrl': { $exists: false } },
      { 'warehouseFulfillment.packagingVideoUrl': null },
      { 'warehouseFulfillment.packagingVideoUrl': video.cloudinaryUrl },
    ] },
    { $set: { 'warehouseFulfillment.packagingVideoUrl': video.cloudinaryUrl } },
    dbSession ? { session: dbSession } : undefined
  );
  if (!linked.matchedCount) throw new PackingError('ORDER_CHANGED');
  await SalesOrder.updateOne(
    { _id: packing.orderId, status: { $in: ['CONFIRMED', 'CONFIRMED_RESERVED', 'PICKING'] } },
    { $set: { status: 'PACKED', 'warehouseFulfillment.packedAt': new Date(),
      'warehouseFulfillment.packedByStaffId': packing.operatorId } },
    dbSession ? { session: dbSession } : undefined
  );
};

/** Lưu thông tin video của phiên và đánh dấu đơn PACKED trong một lần (nguyên tử). */
const completeVideo = async (packing, video) => {
  if (packing.video?.publicId) {
    if (packing.video.recordingId !== video.recordingId) throw new PackingError('VIDEO_ALREADY_SAVED');
    await linkExistingOrderVideo(packing, video);
    await PackingSession.updateOne({ _id: packing._id },
      { $set: { recordingId: video.recordingId, 'video.status': 'COMPLETED' }, $unset: { pendingVideo: '' } });
    return { status: 'COMPLETED', session: toPackingSessionView(packing) };
  }
  const dbSession = await mongoose.startSession();
  try {
    let saved;
    let packedOrderForNotify = null;
    await dbSession.withTransaction(async () => {
      const current = await PackingSession.findById(packing._id).session(dbSession);
      if (!current) throw new PackingError('SESSION_NOT_FOUND', 404);
      if (current.video?.publicId) {
        if (current.video.recordingId !== video.recordingId) throw new PackingError('VIDEO_ALREADY_SAVED');
        await linkExistingOrderVideo(current, video, dbSession);
      } else {
        if (current.state !== 'READY_TO_RECORD') {
          throw new PackingError('SCAN_INCOMPLETE');
        }
        const updated = await PackingSession.findOneAndUpdate(
          { _id: packing._id, 'video.publicId': { $exists: false } },
          { $set: { recordingId: video.recordingId, video: {
            recordingId: video.recordingId, publicId: video.cloudinaryPublicId,
            assetId: video.cloudinaryAssetId, url: video.cloudinaryUrl,
            mimeType: video.mimeType, sizeBytes: video.fileSize,
            durationMs: video.durationMs, uploadedAt: video.uploadedAt, status: 'COMPLETED',
          } }, $unset: { pendingVideo: '' }, $inc: { version: 1 } },
          { new: true, session: dbSession }
        );
        if (!updated) throw new PackingError('VIDEO_ALREADY_SAVED');
        const order = await SalesOrder.findOneAndUpdate(
          { _id: updated.orderId, updatedAt: updated.orderVersion, status: { $in: ['CONFIRMED_RESERVED', 'PICKING'] } },
          { $set: {
            status: 'PACKED',
            'warehouseFulfillment.packagingVideoUrl': video.cloudinaryUrl,
            'warehouseFulfillment.packedAt': new Date(),
            'warehouseFulfillment.packedByStaffId': updated.operatorId,
          } },
          { new: true, session: dbSession }
        );
        if (!order) throw new PackingError('ORDER_CHANGED');
        await consumePackedStock(updated, order, dbSession);
        updated.orderVersion = order.updatedAt;
        await updated.save({ session: dbSession });
        current.video = updated.video;
        packedOrderForNotify = order.toObject ? order.toObject() : order;
      }
      await PackingSession.updateOne({ _id: packing._id },
        { $set: { recordingId: video.recordingId, 'video.status': 'COMPLETED' },
          $unset: { pendingVideo: '' } }, { session: dbSession });
      saved = toPackingSessionView(current);
    });
    if (packedOrderForNotify) {
      try {
        await notificationTemplateService.sendOrderNotificationToChat({
          order: packedOrderForNotify,
          messageText: notificationTemplateService.buildPackingCompletedText(
            packedOrderForNotify,
            packedOrderForNotify.warehouseFulfillment?.waybillCode
          ),
          notificationType: 'PACKED_WAYBILL',
          senderSellerId: packedOrderForNotify.sellerId,
        });
      } catch (notifyErr) {
        console.warn('⚠️ Lỗi gửi thông báo đóng gói hoàn tất vào chat:', notifyErr.message);
      }
    }
    return { status: 'COMPLETED', session: saved };
  } finally {
    await dbSession.endSession();
  }
};

/** Tìm file Cloudinary đã có để khôi phục lần tải bị gián đoạn. */
const cloudinaryResource = async (publicId) => {
  try {
    return await cloudinary.api.resource(publicId, { resource_type: 'video', type: 'authenticated' });
  } catch (error) {
    if (error?.http_code === 404 || error?.error?.http_code === 404) return null;
    throw error;
  }
};

/** Đối chiếu video đã tải lên Cloudinary với phiên đóng gói và đơn hàng.
 * Tìm file theo tên mã đơn và các public ID cũ để lần tải bị gián đoạn có thể
 * hoàn tất mà không phải gửi lại video; báo phần việc DB còn chờ khi lỗi có thể thử lại.
 */
export const syncPackingVideo = async ({ sessionId, recordingId, durationMs = 1 }) => {
  validateRecording(sessionId, recordingId);
  configureCloudinary();
  const packing = await PackingSession.findById(sessionId);
  if (!packing) throw new PackingError('SESSION_NOT_FOUND', 404);
  const orderCode = await orderCodeFor(packing);
  if (packing.video?.publicId && packing.video.recordingId !== recordingId) throw new PackingError('VIDEO_ALREADY_SAVED');
  let video = packing.video?.publicId ? {
    recordingId, cloudinaryPublicId: packing.video.publicId, cloudinaryAssetId: packing.video.assetId,
    cloudinaryUrl: packing.video.url, mimeType: packing.video.mimeType,
    fileSize: packing.video.sizeBytes, durationMs: packing.video.durationMs,
    uploadedAt: packing.video.uploadedAt,
  } : packing.pendingVideo?.recordingId === recordingId ? packing.pendingVideo : null;
  if (video?.sessionId && String(video.sessionId) !== sessionId) throw new PackingError('RECORDING_ID_CONFLICT');
  if (!video) {
    const resource = await cloudinaryResource(publicIdFor(orderCode, recordingId)) ||
      await cloudinaryResource(previousPublicIdFor(sessionId, recordingId)) ||
      await cloudinaryResource(legacyPublicIdFor(sessionId, recordingId));
    if (!resource) throw new PackingError('VIDEO_NOT_UPLOADED', 404);
    video = await stageVideo(packing, recordingId, resource, durationMs, orderCode);
  }
  try {
    return await completeVideo(packing, video);
  } catch (error) {
    if (error instanceof PackingError && ['VIDEO_ALREADY_SAVED', 'RECORDING_ID_CONFLICT'].includes(error.code)) throw error;
    return { status: 'SYNC_PENDING', publicId: video.cloudinaryPublicId, reason: error.code || 'DATABASE_SYNC_FAILED' };
  }
};

/** UC-092 - Tải video của trạm đóng gói lên Cloudinary với tên theo mã đơn + mã lần quay.
 * Kiểm tra định dạng và thời lượng video, nhận biết video đã tải để thử lại không trùng,
 * rồi đồng bộ thông tin video và trừ tồn kho cho đơn hàng thật.
 */
export const uploadPackingVideo = async ({ sessionId, recordingId, mimeType, durationMs, input }) => {
  validateRecording(sessionId, recordingId);
  if (!videoTypes.has(mimeType)) throw new PackingError('UNSUPPORTED_VIDEO_TYPE', 415);
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 30 * 60_000) {
    throw new PackingError('INVALID_VIDEO_DURATION', 400);
  }
  configureCloudinary();
  const existing = await PackingSession.findById(sessionId);
  if (!existing) throw new PackingError('SESSION_NOT_FOUND', 404);
  const orderCode = await orderCodeFor(existing);
  if (existing.video?.publicId) {
    if (existing.video.recordingId !== recordingId) throw new PackingError('VIDEO_ALREADY_SAVED');
    input.resume();
    return syncPackingVideo({ sessionId, recordingId, durationMs });
  }
  if (!['SCANNING', 'READY_TO_RECORD'].includes(existing.state)) throw new PackingError('SESSION_NOT_PACKABLE');
  const known = existing.pendingVideo?.recordingId === recordingId;
  if (known || await cloudinaryResource(publicIdFor(orderCode, recordingId)) ||
      await cloudinaryResource(previousPublicIdFor(sessionId, recordingId)) ||
      await cloudinaryResource(legacyPublicIdFor(sessionId, recordingId))) {
    input.resume();
    return syncPackingVideo({ sessionId, recordingId, durationMs });
  }
  const { result, sizeBytes } = await receiveVideo(input, publicIdFor(orderCode, recordingId));
  // UC-092 - Cloudinary báo file đã tồn tại nhưng khác dung lượng file vừa gửi: không phải video của lần quay này,
  // báo lỗi để thiết bị giữ lại bản quay trên máy (không đánh dấu hoàn tất, không xóa file tạm).
  if (result.existing && Number(result.bytes) !== sizeBytes) throw new PackingError('VIDEO_RESOURCE_MISMATCH', 502);
  try {
    await stageVideo(existing, recordingId, result, durationMs, orderCode);
    return syncPackingVideo({ sessionId, recordingId, durationMs });
  } catch (error) {
    // Public ID cố định theo lần quay giúp lần đồng bộ sau khôi phục được file này nếu MongoDB bị lỗi.
    return { status: 'SYNC_PENDING', publicId: result.public_id, reason: error.code || 'DATABASE_SYNC_FAILED' };
  }
};

/** Phát lại video cho người có quyền, hỗ trợ Range để trình duyệt tua được. */
export const streamPackingVideo = async (packing, range, res) => {
  if (!packing.video?.publicId) throw new PackingError('VIDEO_NOT_FOUND', 404);
  configureCloudinary();
  const signedUrl = cloudinary.url(packing.video.publicId, {
    resource_type: 'video', type: 'authenticated', secure: true,
    sign_url: true, format: packing.video.url?.split('.').pop()?.split('?')[0],
  });
  const upstream = await fetch(signedUrl, { headers: range ? { Range: range } : {} });
  if (!upstream.ok && upstream.status !== 206) throw new PackingError('VIDEO_UNAVAILABLE', 502);
  res.status(upstream.status);
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const value = upstream.headers.get(name);
    if (value) res.set(name, value);
  }
  res.set('Cache-Control', 'private, no-store');
  await pipeline(Readable.fromWeb(upstream.body), res);
};
