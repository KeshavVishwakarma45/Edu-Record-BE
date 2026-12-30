import mongoose from 'mongoose';

import { tenantGuard } from '../../utils/tenantGuard.js';
import { actorFields } from '../../utils/actorFields.js';
import {
  RECEIVER_TYPES,
  RECEIVER_TYPE_LIST,
  HANDOVER_STATUSES,
  HANDOVER_STATUS_LIST,
} from '../../constants/handover.js';

const { ObjectId, Mixed } = mongoose.Schema.Types;

const handoverSchema = new mongoose.Schema(
  {
    tenantId: {
      type: ObjectId,
      ref: 'Tenant',
      required: true,
    },

    instituteId: {
      type: ObjectId,
      ref: 'Institute',
      required: true,
    },

    studentId: {
      type: ObjectId,
      ref: 'Student',
      required: true,
    },

    documentIds: {
      type: [
        {
          type: ObjectId,
          ref: 'InwardDocument',
        },
      ],
      required: true,
      validate: [
        {
          validator: (ids) => Array.isArray(ids) && ids.length > 0,
          message: 'At least one document is required',
        },
        {
          validator: (ids) => new Set(ids.map((id) => String(id))).size === ids.length,
          message: 'Duplicate document IDs are not allowed',
        },
      ],
    },

    receiverType: {
      type: String,
      enum: RECEIVER_TYPE_LIST,
      required: true,
      default: RECEIVER_TYPES.SELF,
    },

    receiverName: {
      type: String,
      required: true,
      trim: true,
    },

    receiverMobile: {
      type: String,
      required: true,
      trim: true,
    },

    relationship: {
      type: String,
      trim: true,
      default: null,
    },

    collectionDate: {
      type: Date,
      default: null,
    },

    collectorAddress: {
      type: String,
      trim: true,
      default: null,
    },

    tcId: {
      type: ObjectId,
      ref: 'TC',
      default: null,
    },

    isTcHandover: {
      type: Boolean,
      default: false,
    },

    studentSnapshot: {
      type: Mixed,
      default: null,
    },

    receiverPhotoId: {
      type: ObjectId,
      ref: 'File',
      required: true,
    },

    signedReceiptId: {
      type: ObjectId,
      ref: 'File',
      required: true,
    },

    issuedBy: {
      type: ObjectId,
      ref: 'User',
      required: true,
    },

    handoverAt: {
      type: Date,
      required: true,
      default: Date.now,
    },

    status: {
      type: String,
      enum: HANDOVER_STATUS_LIST,
      default: HANDOVER_STATUSES.COMPLETED,
      required: true,
    },
  },
  { timestamps: true },
);

// Student handover history
handoverSchema.index({
  tenantId: 1,
  instituteId: 1,
  studentId: 1,
  handoverAt: -1,
});

// Find handovers containing a particular document
handoverSchema.index({
  tenantId: 1,
  instituteId: 1,
  documentIds: 1,
});

// Enforce one-time TC document handover per student per institute
handoverSchema.index(
  {
    tenantId: 1,
    instituteId: 1,
    studentId: 1,
    isTcHandover: 1,
  },
  {
    unique: true,
    partialFilterExpression: { isTcHandover: true },
  },
);

handoverSchema.plugin(tenantGuard);
handoverSchema.plugin(actorFields);

export const Handover = mongoose.model('Handover', handoverSchema);
