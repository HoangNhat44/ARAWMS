/**
 * ============================================================================
 * @title        : Socket.io Client Service
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-28
 * @description  : Singleton quản lý kết nối WebSocket cho giao diện Seller,
 *                 tự động kết nối lại khi mất mạng và cung cấp kênh giao tiếp thời gian thực.
 * @module       : Conversational Commerce / WebSocket Realtime Client
 * @layer        : Front-end Service
 * ============================================================================
 */

import { io } from 'socket.io-client';
import { API_BASE_URL } from '../utils/constants';
import { toastWarning } from '../utils/globalToast';

let socket = null;
let hasNotifiedDisconnect = false;

/**
 * Lấy hoặc khởi tạo instance Socket.io kết nối tới máy chủ Backend
 * @returns {import('socket.io-client').Socket}
 */
export const getSocket = () => {
  if (!socket) {
    let serverUrl = window.location.origin;
    if (API_BASE_URL && API_BASE_URL.startsWith('http')) {
      serverUrl = API_BASE_URL.replace(/\/api\/?$/, '');
    }

    socket = io(serverUrl, {
      transports: ['polling', 'websocket'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 20,
      reconnectionDelay: 2000,
      withCredentials: true,
    });

    socket.on('connect', () => {
      hasNotifiedDisconnect = false;
    });

    socket.on('connect_error', () => {
      if (!hasNotifiedDisconnect) {
        hasNotifiedDisconnect = true;
        toastWarning('Kết nối thời gian thực đang bị gián đoạn. Hệ thống đang tự động kết nối lại...');
      }
    });
  }

  return socket;
};

/**
 * Ngắt kết nối socket khi người dùng đăng xuất
 */
export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};

export default {
  getSocket,
  disconnectSocket,
};
