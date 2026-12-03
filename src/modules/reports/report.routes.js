import { Router } from 'express';

import { auth } from '../../middleware/auth.js';
import { tenantScope } from '../../middleware/tenantScope.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';

import { PERMISSIONS } from '../../constants/permissions.js';

import * as controller from './report.controller.js';

import { notReceivedListQuery } from './report.validation.js';

const router = Router();

// API 1: Get Not-Received Documents (Reports module is read-only; follow-up edits live in Inward)
router.get(
  '/not-received',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.REPORT_VIEW),
  validate({
    query: notReceivedListQuery,
  }),
  controller.getNotReceivedDocuments,
);

export default router;
