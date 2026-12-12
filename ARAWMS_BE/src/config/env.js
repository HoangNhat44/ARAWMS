import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
dotenv.config();

const trimEnv = (value, fallback = '') => {
  const trimmed = String(value ?? '').trim();
  return trimmed || fallback;
};

const normalizedClientUrl = trimEnv(process.env.CLIENT_URL, 'http://localhost:5173').replace(/\/+$/, '');
const trimmedJwtSecret = trimEnv(process.env.JWT_SECRET);

if (process.env.NODE_ENV === 'production' && (!trimmedJwtSecret || trimmedJwtSecret.length < 32)) {
  throw new Error('JWT_SECRET phải có ít nhất 32 ký tự khi chạy production.');
}

export const ENV = {
  PORT: process.env.PORT || 5000,
  NODE_ENV: trimEnv(process.env.NODE_ENV, 'development'),
  MONGODB_URI: trimEnv(process.env.MONGODB_URI),
  JWT_SECRET: trimmedJwtSecret || randomBytes(48).toString('hex'),
  JWT_EXPIRES_IN: trimEnv(process.env.JWT_EXPIRES_IN, '7d'),
  CLIENT_URL: normalizedClientUrl,
  CORS_ALLOWED_ORIGINS: trimEnv(process.env.CORS_ALLOWED_ORIGINS),
  GOOGLE_CLIENT_ID: trimEnv(process.env.GOOGLE_CLIENT_ID),
  SMTP: {
    HOST: trimEnv(process.env.SMTP_HOST),
    PORT: Number(process.env.SMTP_PORT || 587),
    SECURE: trimEnv(process.env.SMTP_SECURE) === 'true',
    USER: trimEnv(process.env.SMTP_USER),
    PASS: trimEnv(process.env.SMTP_PASS),
    FROM: trimEnv(process.env.SMTP_FROM),
  },

  // GHN Configuration
  GHN: {
    BASE_URL: process.env.GHN_BASE_URL || 'https://dev-online-gateway.ghn.vn/shiip/public-api',
    TOKEN: process.env.GHN_TOKEN || '',
    SHOP_ID: process.env.GHN_SHOP_ID ? Number(process.env.GHN_SHOP_ID) : 232136,
    CLIENT_ID: process.env.GHN_CLIENT_ID ? Number(process.env.GHN_CLIENT_ID) : 2542532,
    // Người gửi in trên tem đơn và gửi lên GHN khi tạo vận đơn; hai nơi phải dùng cùng một thông tin.
    SENDER: {
      NAME: process.env.SHIPPING_SENDER_NAME || 'Kho Tổng ARAWMS',
      PHONE: process.env.SHIPPING_SENDER_PHONE || '0973018102',
      ADDRESS: process.env.SHIPPING_SENDER_ADDRESS || '72 Thành Thái, Phường 14, Quận 10, Hồ Chí Minh',
    },
  },

  // Facebook Messenger API Configuration
  FB: {
    APP_ID: trimEnv(process.env.FB_APP_ID),
    APP_SECRET: trimEnv(process.env.FB_APP_SECRET),
    PAGE_ACCESS_TOKEN: trimEnv(process.env.FB_PAGE_ACCESS_TOKEN),
    VERIFY_TOKEN: trimEnv(process.env.FB_VERIFY_TOKEN, 'arawms_fb_verify_token_2026'),
    PAGE_ID: trimEnv(process.env.FB_PAGE_ID),
    PAGE_NAME: trimEnv(process.env.FB_PAGE_NAME, 'AraStore'),

    // Cấu hình đa Fanpage (đọc động 100% từ biến môi trường .env)
    PAGES: {
      ...(process.env.FB_PAGE_ID && {
        [process.env.FB_PAGE_ID]: {
          pageId: process.env.FB_PAGE_ID,
          token: process.env.FB_PAGE_ACCESS_TOKEN,
          name: process.env.FB_PAGE_NAME || 'AraStore',
        },
      }),
      ...(process.env.FB_PAGE_LEARNMATE_ID && {
        [process.env.FB_PAGE_LEARNMATE_ID]: {
          pageId: process.env.FB_PAGE_LEARNMATE_ID,
          token: process.env.FB_PAGE_LEARNMATE_ACCESS_TOKEN,
          name: process.env.FB_PAGE_LEARNMATE_NAME || 'Learnmate',
        },
      }),
    },

    getPageToken(pageId) {
      if (pageId && this.PAGES[pageId]?.token) {
        return this.PAGES[pageId].token;
      }
      return this.PAGE_ACCESS_TOKEN;
    },

    getPageName(pageId) {
      if (pageId && this.PAGES[pageId]?.name) {
        return this.PAGES[pageId].name;
      }
      return this.PAGE_NAME || 'Facebook';
    },
  },
};

export default ENV;
