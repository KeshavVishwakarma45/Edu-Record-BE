import { Router } from 'express';

import { auth } from '../../middleware/auth.js';
import { tenantScope } from '../../middleware/tenantScope.js';
import { requireAnyPermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../../constants/permissions.js';

import {
  dashboardSummaryQuery,
  dashboardAttentionQuery,
  dashboardListQuery,
} from './dashboard.validation.js';

import * as controller from './dashboard.controller.js';

const router = Router();

const DASHBOARD_READ_PERMISSIONS = [
  PERMISSIONS.INWARD_READ,
  PERMISSIONS.REPORT_VIEW,
  PERMISSIONS.HANDOVER_ISSUE,
  PERMISSIONS.HANDOVER_VIEW,
  PERMISSIONS.CLEARANCE_VIEW,
  PERMISSIONS.CLEARANCE_ACT,
  PERMISSIONS.TC_APPLY,
  PERMISSIONS.TC_READ,
  PERMISSIONS.TC_APPROVE,
  PERMISSIONS.TC_ISSUE,
];

// 1. Dashboard summary
router.get(
  '/summary',
  auth,
  tenantScope,
  requireAnyPermission(...DASHBOARD_READ_PERMISSIONS),
  validate({ query: dashboardSummaryQuery }),
  controller.getSummary,
);

// 2. Needs your attention
router.get(
  '/attention',
  auth,
  tenantScope,
  requireAnyPermission(...DASHBOARD_READ_PERMISSIONS),
  validate({ query: dashboardAttentionQuery }),
  controller.getAttention,
);

// 3. Recent inward batches
router.get(
  '/recent-inward',
  auth,
  tenantScope,
  requireAnyPermission(PERMISSIONS.INWARD_READ, PERMISSIONS.REPORT_VIEW),
  validate({ query: dashboardListQuery }),
  controller.getRecentInwardBatches,
);

// 4. Recently issued TCs
router.get(
  '/recent-tcs',
  auth,
  tenantScope,
  requireAnyPermission(
    PERMISSIONS.TC_READ,
    PERMISSIONS.TC_APPROVE,
    PERMISSIONS.TC_ISSUE,
    PERMISSIONS.REPORT_VIEW,
  ),
  validate({ query: dashboardListQuery }),
  controller.getRecentIssuedTcs,
);

export default router;
