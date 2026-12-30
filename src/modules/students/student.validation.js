import Joi from 'joi';
import { objectId, listQuery, mobile, dateOnly } from '../../utils/validators.js';
import {
  STUDENT_STATUSES,
  STUDENT_STATUS_LIST,
  STUDENT_MANUAL_STATUS_LIST,
} from '../../constants/statuses.js';
import { GENDER_LIST } from '../../constants/genders.js';
import { CATEGORY_LIST } from '../../constants/categories.js';

// Manual status updates and imports cannot set or undo TC_ISSUED; only TC issue sets it.

const noFormulaPrefix = (value, helpers) => {
  if (typeof value === 'string' && /^[=+\-@]/.test(value.trim())) {
    return helpers.error('string.formulaPrefix');
  }
  return value;
};

const FORMULA_MSG = { 'string.formulaPrefix': '{{#label}} cannot start with =, +, - or @' };

const safeText = (min, max) => {
  let schema = Joi.string().trim();
  if (min > 0) schema = schema.min(min);
  return schema.max(max).custom(noFormulaPrefix).messages(FORMULA_MSG);
};

const safeCode = (schema) => schema.custom(noFormulaPrefix).messages(FORMULA_MSG);

const admissionAfterDob = (value, helpers) => {
  if (value.dob && value.admissionDate && value.admissionDate < value.dob) {
    return helpers.message('admissionDate cannot be earlier than dob');
  }
  return value;
};

// Student Listing: search, sorting and filters
export const listStudentsQuery = listQuery(
  ['name', 'scholarNo', 'rollNo', 'admissionDate', 'createdAt'],
  {
    courseId: objectId().allow(''),
    status: Joi.string()
      .valid(...STUDENT_STATUS_LIST)
      .allow(''),
    gender: Joi.string()
      .valid(...GENDER_LIST)
      .allow(''),
    category: Joi.string()
      .valid(...CATEGORY_LIST)
      .allow(''),
    batch: Joi.string().trim().max(20).allow(''),
  },
);

// Bulk Excel Import: validation for each student row
export const studentImportRowSchema = Joi.object({
  scholarNo: safeCode(Joi.string().trim().min(1).max(50)).required(),
  enrollmentNo: safeCode(Joi.string().trim().max(50)).allow('', null),
  rollNo: safeCode(Joi.string().trim().max(50)).allow('', null),
  name: safeText(2, 100).required(),
  fatherName: safeText(2, 100).required(),
  motherName: safeText(0, 100).allow(''),
  dob: dateOnly({ allowFuture: false }).required(),
  gender: Joi.string()
    .valid(...GENDER_LIST)
    .required(),
  category: Joi.string()
    .valid(...CATEGORY_LIST)
    .required(),
  religion: safeText(0, 50).allow(''),
  address: safeText(0, 500).allow(''),
  mobile: mobile().allow(''),
  admissionDate: dateOnly().required(),
  courseShortCode: safeCode(Joi.string().trim().min(1).max(50)).required(),
  branch: safeText(0, 100).allow(''),
  track: safeText(0, 100).allow('').default(''),
  batch: safeText(0, 30).allow(''),
  previousSchool: safeText(0, 150).allow(''),
  status: Joi.string()
    .valid(...STUDENT_MANUAL_STATUS_LIST)
    .empty('')
    .default(STUDENT_STATUSES.STUDYING),
})
  .custom(admissionAfterDob)
  .unknown(false);

// Student Creation: validation for adding a new student
export const createStudentSchema = Joi.object({
  scholarNo: safeCode(Joi.string().trim().min(1).max(50)).required(),
  enrollmentNo: safeCode(Joi.string().trim().max(50)).empty('').default(null),

  rollNo: safeCode(Joi.string().trim().max(50)).allow('').default(''),
  name: safeText(2, 100).required(),
  fatherName: safeText(2, 100).required(),
  motherName: safeText(0, 100).allow('').default(''),
  dob: dateOnly({ allowFuture: false }).required(),
  gender: Joi.string()
    .valid(...GENDER_LIST)
    .required(),
  category: Joi.string()
    .valid(...CATEGORY_LIST)
    .required(),
  religion: safeText(0, 50).allow('').default(''),
  address: safeText(5, 500).required().label('Address'),
  mobile: mobile().allow('').default(''),
  admissionDate: dateOnly().required(),
  courseId: objectId().required(),
  branch: safeText(0, 100).allow('').default(''),
  track: safeText(0, 100).allow('').default(''),
  semester: Joi.number().integer().min(1).max(12).allow(null).default(null),
  academicYear: Joi.number().integer().min(1).max(12).allow(null).default(null),
  batch: safeText(0, 30).allow('').default(''),
  previousSchool: safeText(0, 150).allow('').default(''),
})
  .custom(admissionAfterDob)
  .unknown(false);

// Student Status Update
export const updateStudentStatusSchema = Joi.object({
  status: Joi.string()
    .valid(...STUDENT_MANUAL_STATUS_LIST)
    .required(),
}).unknown(false);

// Update Student Details
export const updateStudentSchema = Joi.object({
  scholarNo: safeCode(Joi.string().trim().min(1).max(50)),

  // No default(null): omitted fields must remain unchanged in PATCH
  enrollmentNo: safeCode(Joi.string().trim().max(50)).allow('', null),

  rollNo: safeCode(Joi.string().trim().max(50)).allow(''),

  name: safeText(2, 100),

  fatherName: safeText(2, 100),

  motherName: safeText(0, 100).allow(''),

  dob: dateOnly({ allowFuture: false }),

  gender: Joi.string().valid(...GENDER_LIST),

  category: Joi.string().valid(...CATEGORY_LIST),

  religion: safeText(0, 50).allow(''),

  address: safeText(0, 500).allow(''),

  mobile: mobile().allow(''),

  admissionDate: dateOnly(),

  courseId: objectId(),

  branch: safeText(0, 100).allow(''),

  track: safeText(0, 100).allow(''),

  semester: Joi.number().integer().min(1).max(12).allow(null),

  academicYear: Joi.number().integer().min(1).max(12).allow(null),

  batch: safeText(0, 30).allow(''),

  previousSchool: safeText(0, 150).allow(''),
})
  .min(1)
  .custom(admissionAfterDob)
  .unknown(false);
