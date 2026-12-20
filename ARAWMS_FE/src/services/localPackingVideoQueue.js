/*
 * File: localPackingVideoQueue.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Description: Stores recordings in OPFS and upload jobs in IndexedDB. Keeps pending videos recoverable across reloads and removes local files after completion.
 */
const DB_NAME = 'arawms-packing-video-queue';
const STORE_NAME = 'uploads';
const FOLDER = 'packing-recordings';

/** Opens the upload job store keyed by recording ID. */
const openDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'recordingId' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Runs one IndexedDB operation and closes the connection after the transaction. */
const transact = async (mode, operation) => {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

/** Returns true only when OPFS supports main-thread createWritable() (iOS Safari lacks it). */
const supportsOpfsWritable = () =>
  typeof navigator !== 'undefined' &&
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  typeof FileSystemFileHandle.prototype?.createWritable === 'function';

/** Opens the app's private recording directory in OPFS. */
const folder = async () => {
  if (!navigator.storage?.getDirectory) throw new Error('OPFS_UNAVAILABLE');
  return (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
};

const fileName = (recordingId, mimeType) => `${recordingId}.${mimeType === 'video/mp4' ? 'mp4' : 'webm'}`;

/** Writes the recording to OPFS when writable streams are supported; returns false to signal IndexedDB fallback. */
const writeFile = async (name, blob) => {
  if (!supportsOpfsWritable()) return false;
  const dir = await folder();
  const handle = await dir.getFileHandle(name, { create: true });
  if (typeof handle.createWritable !== 'function') {
    await dir.removeEntry(name).catch(() => {});
    return false;
  }
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
    return true;
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
};

/** Deletes a local recording and treats an already missing file as complete. */
const removeFile = async (name) => {
  if (!name || !navigator.storage?.getDirectory) return;
  await (await folder()).removeEntry(name).catch((error) => {
    if (error.name !== 'NotFoundError') throw error;
  });
};

/** Reports browser storage usage and quota for capacity checks. */
export const storageEstimate = async () => {
  const estimate = await navigator.storage?.estimate?.();
  return { usage: estimate?.usage || 0, quota: estimate?.quota || 0 };
};

/** Persists a recording and job so upload can resume after network or page interruption. */
export const savePendingVideo = async ({ sessionId, orderId, recordingId, blob, durationMs }) => {
  if (!blob?.size) throw new Error('EMPTY_VIDEO');
  const { usage, quota } = await storageEstimate();
  if (quota && quota - usage < blob.size * 1.1) throw new Error('LOCAL_STORAGE_FULL');
  const name = fileName(recordingId, blob.type);
  const storedInOpfs = await writeFile(name, blob);
  const job = {
    recordingId, sessionId, orderId: orderId || sessionId,
    fileName: `${orderId || sessionId}-${name}`,
    filePath: storedInOpfs ? name : null,
    blob: storedInOpfs ? undefined : blob,
    fileSize: blob.size, mimeType: blob.type || 'video/mp4', durationMs,
    status: 'QUEUED', progress: 0, retryCount: 0, nextRetryAt: null,
    createdAt: new Date().toISOString(), lastError: null, cloudinaryPublicId: null,
  };
  await transact('readwrite', (store) => store.put(job));
  return job;
};

/** Reads all persisted upload jobs so the runner can resume after a reload. */
export const listPendingVideos = () => transact('readonly', (store) => store.getAll());
/** Updates the persisted job for a recording ID. */
export const updatePendingVideo = async (recordingId, patch) => {
  const current = await transact('readonly', (store) => store.get(recordingId));
  if (!current) return null;
  const next = { ...current, ...patch };
  await transact('readwrite', (store) => store.put(next));
  return next;
};
/** Reads a persisted recording from OPFS or IndexedDB blob fallback for upload. */
export const readPendingVideo = async (job) => {
  if (job.filePath && navigator.storage?.getDirectory) {
    const handle = await (await folder()).getFileHandle(job.filePath);
    return handle.getFile();
  }
  if (job.blob) return job.blob;
  const missing = new Error('LOCAL_FILE_MISSING');
  missing.name = 'NotFoundError';
  throw missing;
};
/** Marks a server-saved job complete and frees its local file/blob storage. */
export const completePendingVideo = async (job) => {
  await updatePendingVideo(job.recordingId, { status: 'COMPLETED', progress: 100, lastError: null, blob: undefined });
  await removeFile(job.filePath).catch(() => {});
};

/** Removes a job and its local file after a user deletion. */
export const deletePendingVideo = async (job) => {
  await removeFile(job.filePath).catch(() => {});
  await transact('readwrite', (store) => store.delete(job.recordingId));
};

/** Migrates recordings saved in IndexedDB to OPFS when the browser supports OPFS writable streams. */
export const migrateLegacyVideos = async () => {
  if (!supportsOpfsWritable()) return;
  const jobs = await listPendingVideos();
  for (const job of jobs) {
    if (!job.blob) continue;
    const name = fileName(job.recordingId, job.blob.type);
    const storedInOpfs = await writeFile(name, job.blob);
    if (!storedInOpfs) return;
    const { blob, ...metadata } = job;
    await transact('readwrite', (store) => store.put({
      ...metadata, orderId: metadata.orderId || metadata.sessionId,
      fileName: metadata.fileName || name, filePath: name,
      fileSize: blob.size, mimeType: blob.type,
      status: 'QUEUED', progress: 0, retryCount: 0, nextRetryAt: null,
      createdAt: new Date().toISOString(), lastError: null,
    }));
  }
};

/** Removes local files left behind by completed jobs. */
export const cleanupCompletedFiles = async () => {
  if (!navigator.storage?.getDirectory) return;
  for (const job of await listPendingVideos()) {
    if (job.status !== 'COMPLETED' || !job.filePath) continue;
    try { await removeFile(job.filePath); }
    catch (error) {
      // Completed uploads must not block scanning when browser storage is read-only.
      if (!['NoModificationAllowedError', 'SecurityError'].includes(error.name)) throw error;
    }
  }
};
