import Joi from 'joi';
import { objectId, listQuery } from '../../utils/validators.js';

export const studentIdParams = Joi.object({
  studentId: objectId().required().label('Student ID'),
});

export const createTcSchema = Joi.object({
  studentId: objectId().required(),
  reasonForLeaving: Joi.string().trim().allow('').default(''),
  conduct: Joi.string().trim().allow('').default(''),
  bookSerial: Joi.number().integer().min(1).allow(null).default(null),
  lastFeesPaid: Joi.string().trim().valid('Yes', 'No', 'yes', 'no', '').default(''),
  lastFeesPaidDate: Joi.date().iso().allow(null, '').default(null),
  pendingFees: Joi.string().trim().valid('Yes', 'No', 'yes', 'no', '').default(''),
});

export const listTcsQuery = listQuery(['createdAt', 'status', 'refNo', 'bookSerial'], {
  status: Joi.string()
    .valid('draft', 'submitted', 'pending_approval', 'approved', 'rejected', 'issued', 'cancelled')
    .allow(''),
});

export const updateTcSchema = Joi.object({
  reasonForLeaving: Joi.string().trim().allow(''),
  conduct: Joi.string().trim().allow(''),
  bookSerial: Joi.number().integer().min(1).allow(null),
  lastFeesPaid: Joi.string().trim().valid('Yes', 'No', 'yes', 'no', ''),
  lastFeesPaidDate: Joi.date().iso().allow(null, ''),
  pendingFees: Joi.string().trim().valid('Yes', 'No', 'yes', 'no', ''),
}).min(1);

// TC submission optionally accepts the physical TC book serial number if not yet reserved.
export const submitTcSchema = Joi.object({
  bookSerial: Joi.number().integer().min(1).allow(null),
});

// Audited reprint requires a mandatory reason.
export const reprintTcSchema = Joi.object({
  reason: Joi.string().trim().min(3).max(500).required().label('Reprint reason'),
});

// Rejection requires a mandatory reason.
export const rejectTcSchema = Joi.object({
  rejectionReason: Joi.string().trim().min(3).max(500).required().label('Rejection reason'),
});

// Handover details.
export const issueTcSchema = Joi.object({
  receivedBy: Joi.string().trim().min(2).max(100).required().label('Received by'),
});

export const tcIdParams = Joi.object({
  id: objectId().required(),
});

// TC cancellation requires a mandatory reason.
export const cancelTcSchema = Joi.object({
  cancellationReason: Joi.string().trim().min(3).max(500).required().label('Cancellation reason'),
});

// TC series creation validation.
export const createTcSeriesSchema = Joi.object({
  kind: Joi.string().valid('ref', 'serial').required(),

  courseShortCode: Joi.when('kind', {
    is: 'ref',
    then: Joi.string().trim().min(1).required(),
    otherwise: Joi.forbidden(),
  }),

  year: Joi.number().integer().allow(null).default(null),

  nextNumber: Joi.number().integer().min(1).required(),
});

// TC series update: only the next unused number can be changed.
export const updateTcSeriesSchema = Joi.object({
  nextNumber: Joi.number().integer().min(1).required(),
}).min(1);
