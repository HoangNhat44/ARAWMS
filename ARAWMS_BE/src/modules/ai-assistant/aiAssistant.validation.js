/*
 * File: aiAssistant.validation.js
 * Description: Dual-layer request validation for the ARAWMS Owner AI Assistant.
 */
import { httpError } from '../../common/utils/httpError.js';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_SLIDING_HISTORY = 10; // up to 5 turns (user + model)

export const validateChatRequest = (req, res, next) => {
  const { message, history, forceRefresh } = req.body || {};

  if (typeof message !== 'string' || !message.trim()) {
    return next(httpError(400, 'Vui lòng nhập nội dung câu hỏi cho Trợ lý AI.'));
  }

  const cleanMessage = message.trim();
  if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
    return next(httpError(400, `Câu hỏi tối đa ${MAX_MESSAGE_LENGTH} ký tự.`));
  }

  let cleanHistory = [];
  if (history !== undefined) {
    if (!Array.isArray(history)) {
      return next(httpError(400, 'Lịch sử hội thoại không hợp lệ.'));
    }
    cleanHistory = history
      .slice(-MAX_SLIDING_HISTORY)
      .filter((item) => item && (item.role === 'user' || item.role === 'model') && typeof item.text === 'string' && item.text.trim())
      .map((item) => ({
        role: item.role,
        text: item.text.trim().slice(0, MAX_MESSAGE_LENGTH),
      }));
  }

  if (forceRefresh !== undefined && typeof forceRefresh !== 'boolean') {
    return next(httpError(400, 'Tham số làm mới số liệu không hợp lệ.'));
  }

  req.validatedBody = {
    message: cleanMessage,
    history: cleanHistory,
    forceRefresh: Boolean(forceRefresh),
  };
  return next();
};
