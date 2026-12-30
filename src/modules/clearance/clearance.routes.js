import { Router } from 'express';
import { auth } from '../../middleware/auth.js';
import { tenantScope } from '../../middleware/tenantScope.js';
import { requireAnyPermission, requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';

import { PERMISSIONS } from '../../constants/permissions.js';

import {
  createClearanceApplicationSchema,
  updateClearanceApplicationSchema,
  listClearanceApplicationsQuery,
  listClearanceQueueQuery,
  listPendingDuesQuery,
  listAccountsHistoryQuery,
  listDepartmentHistoryQuery,
  updateClearanceItemSchema,
  updateClearanceDuesSchema,
  clearanceItemIdParams,
  clearanceStudentIdParams,
  clearanceApplicationIdParams,
} from './clearance.validation.js';

import * as controller from './clearance.controller.js';

const router = Router();

// Department in-charge: application details from assigned department.
router.get(
  '/applications/:clearanceApplicationId',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  validate({ params: clearanceApplicationIdParams }),
  controller.getDepartmentApplicationDetails,
);

// CLR-02: List TC clearance applications.
router.get(
  '/applications',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  validate({ query: listClearanceApplicationsQuery }),
  controller.listApplications,
);

// Department in-charge: pending clearance count.
router.get(
  '/queue/pending-count',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  controller.getDepartmentPendingCount,
);

// CLR-03: Department's assigned clearance queue.
router.get(
  '/queue',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  validate({ query: listClearanceQueueQuery }),
  controller.listDepartmentQueue,
);

// Department in-charge: clearance history.
router.get(
  '/history',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  validate({ query: listDepartmentHistoryQuery }),
  controller.listDepartmentHistory,
);

// CLR-03: Update department clearance status.
router.patch(
  '/items/:itemId',
  auth,
  tenantScope,
  requireAnyPermission(PERMISSIONS.CLEARANCE_ACT, PERMISSIONS.CLEARANCE_ACCOUNTS_ACT),
  validate({
    params: clearanceItemIdParams,
    body: updateClearanceItemSchema,
  }),
  controller.updateClearanceItem,
);

// CLR-04: Get student-wise clearance status.
router.get(
  '/students/:studentId',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_VIEW),
  validate({ params: clearanceStudentIdParams }),
  controller.getStudentClearance,
);

// CLR-05: Accounts audit history.
router.get(
  '/accounts/history',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW),
  validate({ query: listAccountsHistoryQuery }),
  controller.listAccountsHistory,
);

// CLR-05: Accounts pending dues count.
router.get(
  '/accounts/pending-count',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW),
  controller.getAccountsPendingCount,
);

// CLR-05: Accounts pending dues list.
router.get(
  '/accounts/pending-dues',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW),
  validate({ query: listPendingDuesQuery }),
  controller.listPendingDues,
);

// CLR-05: Update accounts dues.
router.patch(
  '/items/:itemId/dues',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_ACCOUNTS_ACT),
  validate({
    params: clearanceItemIdParams,
    body: updateClearanceDuesSchema,
  }),
  controller.updateClearanceDues,
);

// CLR-01: Create TC clearance application.
router.post(
  '/applications',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.TC_APPLY),
  validate({ body: createClearanceApplicationSchema }),
  controller.createApplication,
);

// Edit TC clearance application (TC Clerk only, before TC approval/issue).
router.patch(
  '/applications/:clearanceApplicationId',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.TC_APPLY),
  validate({ params: clearanceApplicationIdParams, body: updateClearanceApplicationSchema }),
  controller.updateApplication,
);

// CLR-4: Sync newly added mandatory departments to an open clearance application.
router.post(
  '/applications/:clearanceApplicationId/sync-departments',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.CLEARANCE_ACT),
  validate({ params: clearanceApplicationIdParams }),
  controller.syncApplicationDepartments,
);

export default router;
