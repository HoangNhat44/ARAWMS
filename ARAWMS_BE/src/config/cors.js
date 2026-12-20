/*
 * File: cors.js
 * Description: Centralized CORS origin validation shared by Express REST API and Socket.io.
 *              Supports single CLIENT_URL, comma-separated CORS_ALLOWED_ORIGINS (custom domain + www + Vercel),
 *              and optional Vercel preview origins while always permitting server-to-server webhooks.
 */

const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');

const parseOriginList = (raw) =>
  String(raw || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

/**
 * Collect all configured frontend origins from CLIENT_URL and CORS_ALLOWED_ORIGINS.
 *
 * @returns {string[]} Deduplicated normalized origin list (e.g. ["https://arawms.vn", "https://www.arawms.vn"])
 */
export const getAllowedOrigins = () => {
  const combined = [
    ...parseOriginList(process.env.CLIENT_URL),
    ...parseOriginList(process.env.CORS_ALLOWED_ORIGINS),
  ];
  return Array.from(new Set(combined));
};

/**
 * Check whether an incoming HTTP/WebSocket Origin header is permitted.
 *
 * @param {string | undefined} origin - Request Origin header.
 * @returns {boolean} True if allowed.
 */
export const isOriginAllowed = (origin) => {
  // Server-to-server requests (Meta/GHN webhooks, Render health checks, Postman/curl) have no Origin header.
  if (!origin) return true;

  const normalized = normalizeOrigin(origin);
  const allowedOrigins = getAllowedOrigins();

  if (allowedOrigins.includes('*')) return true;
  if (allowedOrigins.includes(normalized)) return true;

  // Optional opt-in for Vercel preview deployments (https://<project>-<hash>.vercel.app)
  if (process.env.ALLOW_VERCEL_PREVIEW_ORIGINS === 'true') {
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app')) {
        return true;
      }
    } catch {
      return false;
    }
  }

  // Fallback in local development when neither CLIENT_URL nor CORS_ALLOWED_ORIGINS is explicitly set
  if (process.env.NODE_ENV !== 'production' && allowedOrigins.length === 0) {
    return true;
  }

  return false;
};

/**
 * Callback compatible with both `cors` middleware and Socket.io `cors.origin`.
 */
export const corsOriginCallback = (origin, callback) => {
  if (isOriginAllowed(origin)) {
    return callback(null, true);
  }
  const error = new Error(`CORS policy blocked origin: ${origin}`);
  error.statusCode = 403;
  error.code = 'CORS_BLOCKED';
  return callback(error);
};

export const createExpressCorsOptions = () => ({
  origin: corsOriginCallback,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Recording-Id',
    'X-Video-Duration-Ms',
    'X-File-Name',
    'X-Catalog-File-Id',
    'X-Content-SHA256',
  ],
  exposedHeaders: ['Content-Disposition'],
});

export const createSocketCorsOptions = () => ({
  origin: corsOriginCallback,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  credentials: true,
});

export default {
  getAllowedOrigins,
  isOriginAllowed,
  corsOriginCallback,
  createExpressCorsOptions,
  createSocketCorsOptions,
};
