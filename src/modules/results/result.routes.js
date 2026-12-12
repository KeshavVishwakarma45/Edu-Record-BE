import { Router } from 'express';

import { auth } from '../../middleware/auth.js';
import { tenantScope } from '../../middleware/tenantScope.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { idParams } from '../../utils/validators.js';
import { PERMISSIONS } from '../../constants/permissions.js';

import {
  createResultSchema,
  updateResultSchema,
  studentIdParams,
  listResultsQuery,
  resultSummaryQuery,
} from './result.validation.js';
import * as controller from './result.controller.js';

// Every route runs the same chain, in the same order:
//   auth -> tenantScope -> requirePermission(...) -> validate(...) -> controller
const router = Router();

router.get(
  '/',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ, PERMISSIONS.INWARD_READ),
  validate({ query: listResultsQuery }),
  controller.list,
);

// Must be above '/:id', otherwise Express would treat "summary" as an id.
router.get(
  '/summary',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ, PERMISSIONS.INWARD_READ),
  validate({ query: resultSummaryQuery }),
  controller.getSummary,
);

// Must be above '/:id' for clarity and consistent route grouping.
router.get(
  '/students/:studentId',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ, PERMISSIONS.INWARD_READ),
  validate({ params: studentIdParams }),
  controller.getStudentResult,
);

router.get(
  '/:id',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ, PERMISSIONS.INWARD_READ),
  validate({ params: idParams }),
  controller.getById,
);

router.post(
  '/',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE, PERMISSIONS.INWARD_MANAGE),
  validate({ body: createResultSchema }),
  controller.create,
);

router.patch(
  '/:id',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE, PERMISSIONS.INWARD_MANAGE),
  validate({ params: idParams, body: updateResultSchema }),
  controller.update,
);

export default router;
