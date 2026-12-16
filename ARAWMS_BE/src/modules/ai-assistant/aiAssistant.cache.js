/*
 * File: aiAssistant.cache.js
 * Description: Smart TTL response cache for Owner AI Assistant (5-10 min for volatile queries, 6-24h for closed periods/trends).
 */

const VOLATILE_TTL_MS = 7 * 60 * 1000; // 7 minutes
const STABLE_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_CACHE_ENTRIES = 200;

const store = new Map();

export const normalizeQuestion = (text) =>
  String(text || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

export const resolveCachePolicy = (normalizedQuestion, now = new Date()) => {
  const isClosedOrSeasonal =
    /(tuần trước|tháng trước|quý trước|năm trước|năm ngoái|mùa đông|mùa hè|mùa thu|mùa xuân|xu hướng|dự báo|dự đoán)/i.test(
      normalizedQuestion
    );
  const ttlMs = isClosedOrSeasonal ? STABLE_TTL_MS : VOLATILE_TTL_MS;
  const bucketMs = isClosedOrSeasonal ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000;
  const timeBucket = Math.floor(now.getTime() / bucketMs);
  return { ttlMs, timeBucket };
};

export const buildCacheKey = ({ ownerId, message, history = [], now = new Date() }) => {
  const normalized = normalizeQuestion(message);
  const { ttlMs, timeBucket } = resolveCachePolicy(normalized, now);
  const historySig = history
    .slice(-4)
    .map((h) => `${h.role}:${normalizeQuestion(h.text).slice(0, 80)}`)
    .join('|');
  const key = `${String(ownerId || 'owner')}::${timeBucket}::${normalized}::${historySig}`;
  return { key, ttlMs };
};

export const getCachedEntry = (key, now = Date.now()) => {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    store.delete(key);
    return null;
  }
  return entry.value;
};

export const setCachedEntry = (key, value, ttlMs, now = Date.now()) => {
  if (store.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, { value, expiresAt: now + ttlMs });
};

export const clearAssistantCache = () => {
  store.clear();
};
