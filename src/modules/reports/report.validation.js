import Joi from 'joi';

import { objectId, listQuery, dateOnly } from '../../utils/validators.js';

import { INWARD_DOCUMENT_TYPES } from '../inward/inward.model.js';

const reportSortFields = [
  'receivedDate',
  'followUpDate',
  'createdAt',
  'documentType',
  'studentName',
  'scholarNo',
];

export const notReceivedListQuery = listQuery(reportSortFields, {
  courseId: objectId(),
  documentType: Joi.string().valid(...INWARD_DOCUMENT_TYPES),
  fromDate: dateOnly(),
  toDate: dateOnly(),
})
  .custom((value, helpers) => {
    if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
      return helpers.error('any.invalid');
    }

    return value;
  })
  .messages({
    'any.invalid': 'fromDate must be on or before toDate',
  });
