import { Router } from 'express';

import { auth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { tenantScope } from '../../middleware/tenantScope.js';
import { PERMISSIONS } from '../../constants/permissions.js';

import { uploadExcel } from '../../middleware/uploadExcel.js';
import { uploadImage } from '../../middleware/upload.js';
import { importLimiter } from '../../middleware/rateLimit.js';
import {
  listStudentsQuery,
  createStudentSchema,
  updateStudentStatusSchema,
  updateStudentSchema,
} from './student.validation.js';
import { idParams } from '../../utils/validators.js';
import * as controller from './student.controller.js';
import { studentIdParams } from '../tc/tc.validation.js';
import * as tcController from '../tc/tc.controller.js';
const router = Router();

// Student Listing
router.get(
  '/',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ),
  validate({ query: listStudentsQuery }),
  controller.list,
);

// Download Excel Import Template
router.get(
  '/import-template',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_IMPORT),
  controller.downloadImportTemplate,
);

// Distinct batch choices for the Student List filters. Keep this above '/:id'.
router.get(
  '/batches',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ),
  validate({ query: listStudentsQuery }),
  controller.listBatches,
);

// Get Student by ID
router.get(
  '/:id',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_READ),
  validate({ params: idParams }),
  controller.getById,
);

// Upload and Import Students from Excel
router.post(
  '/import',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_IMPORT),
  importLimiter,
  uploadExcel('file'),
  controller.importStudents,
);

// Add a new student
router.post(
  '/',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE),
  validate({ body: createStudentSchema }),
  controller.create,
);
// Update student details
router.patch(
  '/:id',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE),
  validate({
    params: idParams,
    body: updateStudentSchema,
  }),
  controller.update,
);

// Soft delete student
router.delete(
  '/:id',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE),
  validate({ params: idParams }),
  controller.remove,
);

// Update student status
router.patch(
  '/:studentId/status',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE),
  validate({ params: studentIdParams, body: updateStudentStatusSchema }),
  controller.updateStatus,
);

// Upload or update student photo
router.patch(
  '/:id/photo',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.STUDENT_WRITE),
  validate({ params: idParams }),
  uploadImage('photo'),
  controller.uploadPhoto,
);

// Check Student TC Eligibility
router.get(
  '/:studentId/tc-eligibility',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.TC_APPLY),
  validate({ params: studentIdParams }),
  tcController.checkEligibility,
);

// Get Student TC Data for Preview
router.get(
  '/:studentId/tc-data',
  auth,
  tenantScope,
  requirePermission(PERMISSIONS.TC_APPLY),
  validate({ params: studentIdParams }),
  tcController.getTCData,
);
export default router;
