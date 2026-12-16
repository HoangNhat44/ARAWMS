/*
 * File: aiAssistant.controller.js
 * Description: Express handlers for Owner Executive AI Assistant.
 */
import { chatWithAssistant, getRoleSuggestions } from './aiAssistant.service.js';

export const getSuggestions = (req, res) => {
  return res.status(200).json({
    success: true,
    data: {
      roleCode: req.user?.roleCode,
      suggestions: getRoleSuggestions(),
    },
  });
};

export const chat = async (req, res) => {
  const { message, history, forceRefresh } = req.validatedBody;
  const result = await chatWithAssistant({
    user: req.user,
    message,
    history,
    forceRefresh,
  });
  return res.status(200).json({
    success: true,
    data: result,
  });
};
