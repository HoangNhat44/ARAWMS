/*
 * File: productValuation.routes.js
 * Role: ACCOUNTANT / FINANCIAL_INTELLIGENCE
 * UC: UC 10 - View Total Inventory Valuation (Xem tổng giá trị định giá tài sản tồn kho sản phẩm)
 */
import express from 'express';
import { authenticate } from '../../../common/middlewares/authenticate.js';
import { authorizeRole } from '../../../common/middlewares/authorizeRole.js';
import * as valuationController from './productValuation.controller.js';

const router = express.Router();

router.use(authenticate, authorizeRole('WAREHOUSE_ACCOUNTANT', 'OWNER'));

router.get('/summary', valuationController.getValuationSummary);
router.get('/products', valuationController.getValuationList);
router.get('/categories', valuationController.getCategories);

export default router;

