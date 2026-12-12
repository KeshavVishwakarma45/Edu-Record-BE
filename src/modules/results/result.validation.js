import Joi from 'joi';
import { objectId, listQuery } from '../../utils/validators.js';
import { RESULT_STATUSES, RESULT_STATUS_LIST } from '../../constants/resultStatuses.js';

// Reusable fields for Result creation and updates
const resultFields = {
  studentId: objectId().label('Student ID'),

  courseId: objectId().label('Course ID'),

  examTerm: Joi.string().trim().min(1).max(30).label('Exam term'),

  session: Joi.string().trim().min(1).label('Academic session'),

  resultStatus: Joi.string()
    .valid(...RESULT_STATUS_LIST)
    .label('Result status'),

  atktSubjects: Joi.array().items(Joi.string().trim().min(1)).label('ATKT subjects'),

  division: Joi.string().trim().allow(null).label('Division'),

  cgpa: Joi.number().min(0).allow(null).label('CGPA'),

  resultDate: Joi.date().iso().label('Result date'),
};

// Create Result
export const studentIdParams = Joi.object({
  studentId: objectId().required().label('Student ID'),
});

export const createResultSchema = Joi.object({
  ...resultFields,

  studentId: resultFields.studentId.required(),
  courseId: resultFields.courseId.required(),
  examTerm: resultFields.examTerm.required(),
  session: resultFields.session.required(),
  resultStatus: resultFields.resultStatus.required(),
  resultDate: resultFields.resultDate.required(),

  // ATKT results must contain at least one subject
  atktSubjects: Joi.when('resultStatus', {
    is: RESULT_STATUSES.ATKT,
    then: Joi.array().items(Joi.string().trim().min(1)).min(1).required(),
    otherwise: Joi.array().items(Joi.string().trim().min(1)).default([]),
  }),
});

// Update Result
// Identity fields are not editable.
// At least one allowed field must be supplied.
export const updateResultSchema = Joi.object({
  resultStatus: resultFields.resultStatus,
  atktSubjects: resultFields.atktSubjects,
  division: resultFields.division,
  cgpa: resultFields.cgpa,
  resultDate: resultFields.resultDate,
}).min(1);

const RESULT_SORT_FIELDS = ['resultDate', 'examTerm', 'session', 'resultStatus', 'createdAt'];

export const listResultsQuery = listQuery(RESULT_SORT_FIELDS, {
  studentId: objectId().label('Student ID'),
  courseId: objectId().label('Course ID'),
  examTerm: Joi.string().trim().max(30).label('Exam term'),
  session: Joi.string().trim().max(30).label('Academic session'),
  resultStatus: Joi.string()
    .valid(...RESULT_STATUS_LIST)
    .label('Result status'),
}).keys({
  sort: Joi.string()
    .valid(...RESULT_SORT_FIELDS.flatMap((field) => [field, `-${field}`]))
    .default('-resultDate'),
});

export const resultSummaryQuery = Joi.object({
  courseId: objectId().label('Course ID'),
  examTerm: Joi.string().trim().max(30).label('Exam term'),
  session: Joi.string().trim().max(30).label('Academic session'),
  instituteId: objectId().allow(''),
});
