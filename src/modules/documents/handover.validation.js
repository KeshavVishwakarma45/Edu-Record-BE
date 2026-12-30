import Joi from 'joi';
import { objectId, mobile } from '../../utils/validators.js';
import { RECEIVER_TYPES, RECEIVER_TYPE_LIST } from '../../constants/handover.js';

export const studentIdParams = Joi.object({
  studentId: objectId().required(),
});

export const signatureUploadSchema = Joi.object({
  studentId: objectId().required(),
}).unknown(false);

// Submit handover request validation
export const submitHandoverSchema = Joi.object({
  studentId: objectId().required(),

  documentIds: Joi.array().items(objectId()).min(1).unique().required(),

  receiverType: Joi.string()
    .valid(...RECEIVER_TYPE_LIST)
    .required(),

  receiverName: Joi.string().trim().min(2).max(100).required(),

  receiverMobile: mobile().required(),

  relationship: Joi.when('receiverType', {
    is: RECEIVER_TYPES.AUTHORIZED_PERSON,
    then: Joi.string().trim().min(2).max(100).required().label('Relationship with student'),
    otherwise: Joi.string().trim().allow('', null).default(null),
  }),

  collectionDate: Joi.when('receiverType', {
    is: RECEIVER_TYPES.AUTHORIZED_PERSON,
    then: Joi.date().iso().required().label('Collection date'),
    otherwise: Joi.date().iso().allow(null, '').default(null),
  }),

  collectorAddress: Joi.when('receiverType', {
    is: RECEIVER_TYPES.AUTHORIZED_PERSON,
    then: Joi.string().trim().min(3).max(300).required().label('Address'),
    otherwise: Joi.string().trim().allow('', null).default(null),
  }),

  tcId: objectId().allow(null).default(null),

  isTcHandover: Joi.boolean().default(false),

  receiverPhotoId: objectId().required(),

  signedReceiptId: objectId().required(),
}).unknown(false);
export const handoverHistoryQuerySchema = Joi.object({
  studentId: objectId(),

  search: Joi.string().trim().max(100).allow(''),

  fromDate: Joi.date().iso(),

  toDate: Joi.date().iso(),

  page: Joi.number().integer().min(1).default(1),

  limit: Joi.number().integer().min(1).max(100).default(20),

  instituteId: objectId().allow(''),
})
  .custom((value, helpers) => {
    if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
      return helpers.error('date.range');
    }

    return value;
  })
  .messages({
    'date.range': 'fromDate cannot be later than toDate',
  });
export const receiverPhotoUploadSchema = Joi.object({
  studentId: objectId().required(),
}).unknown(false);
