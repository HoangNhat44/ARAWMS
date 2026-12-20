/*
 * File: aiAssistantService.js
 * Description: API client for the Owner Executive AI Assistant.
 */
import api from './api';

export const aiAssistantService = {
  getSuggestions: () => api.get('/ai-assistant/suggestions'),
  chat: (message, history = [], { forceRefresh = false } = {}) =>
    api.post(
      '/ai-assistant/chat',
      { message, history, forceRefresh },
      { timeout: 35000 }
    ),
};

export default aiAssistantService;
