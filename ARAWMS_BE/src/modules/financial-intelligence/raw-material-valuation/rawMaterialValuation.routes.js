/*
 * File: rawMaterialValuation.routes.js
 * Role: ACCOUNTANT / FINANCIAL_INTELLIGENCE
 * UC: UC 11 - View Total Raw Material Inventory Value
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import * as valuationController from './rawMaterialValuation.controller.js';

const router = express.Router();

router.use(authenticate, authorizeRole('WAREHOUSE_ACCOUNTANT', 'OWNER'));

router.get('/summary', valuationController.getValuationSummary);
router.get('/materials', valuationController.getValuationList);
router.get('/metadata', valuationController.getFilterMetadata);

export default router;

