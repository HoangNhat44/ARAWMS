/*
 * File: aiAssistant.routes.js
 * Description: Authenticated API routes for the ARAWMS AI Assistant.
 */
import { Router } from 'express';
import { authenticate } from '../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../common/middlewares/authorizeRole.js';
import { asyncHandler } from '../../common/utils/httpError.js';
import { validateChatRequest } from './aiAssistant.validation.js';
import * as controller from './aiAssistant.controller.js';

const router = Router();

router.use(authenticate, authorizeRole('OWNER'));
router.get('/suggestions', controller.getSuggestions);
router.post('/chat', validateChatRequest, asyncHandler(controller.chat));

export default router;
