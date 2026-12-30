import mongoose from 'mongoose';

import { tenantGuard } from '../../utils/tenantGuard.js';
import { actorFields } from '../../utils/actorFields.js';
import { TC_STATUSES, TC_STATUS_LIST, ACTIVE_TC_STATUSES } from '../../constants/tcStatuses.js';

const { ObjectId, Mixed } = mongoose.Schema.Types;

const tcSchema = new mongoose.Schema(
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

    clearanceApplicationId: {
      type: ObjectId,
      ref: 'ClearanceApplication',
      required: true,
    },

    // Incremented whenever linked clearance data changes while this TC is active.
    // Clearance edits and Principal approval both write this document in a transaction.
    clearanceRevision: {
      type: Number,
      default: 0,
      min: 0,
    },

    reasonForLeaving: {
      type: String,
      trim: true,
      default: '',
    },

    conduct: {
      type: String,
      trim: true,
      default: '',
    },

    lastFeesPaid: {
      type: String,
      enum: ['Yes', 'No', ''],
      default: '',
    },

    lastFeesPaidDate: {
      type: Date,
      default: null,
    },

    pendingFees: {
      type: String,
      enum: ['Yes', 'No', ''],
      default: '',
    },

    submissionCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    approvalHistory: {
      type: [
        {
          action: { type: String, required: true },
          by: { type: ObjectId, ref: 'User', default: null },
          at: { type: Date, required: true },
          reason: { type: String, trim: true, default: null },
          bookSerial: { type: Number, default: null },
          refNo: { type: String, default: null },
          submissionCount: { type: Number, default: null },
        },
      ],
      default: [],
    },

    reprintCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    printVersions: {
      type: [
        {
          version: { type: Number, required: true },
          type: { type: String, enum: ['ORIGINAL', 'REPRINT'], required: true },
          requestedBy: { type: ObjectId, ref: 'User', default: null },
          printedBy: { type: ObjectId, ref: 'User', default: null },
          printedAt: { type: Date, required: true },
          reason: { type: String, trim: true, default: null },
          snapshot: { type: Mixed, default: null },
        },
      ],
      default: [],
    },

    status: {
      type: String,
      enum: TC_STATUS_LIST,
      default: TC_STATUSES.DRAFT,
      required: true,
    },

    refNo: {
      type: String,
      default: null,
    },

    bookSerial: {
      type: Number,
      default: null,
      min: 1,
    },

    submittedBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    approvedBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    rejectedBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    rejectedAt: {
      type: Date,
      default: null,
    },

    rejectionReason: {
      type: String,
      trim: true,
      default: null,
    },

    handoverPhoto: {
      type: ObjectId,
      ref: 'File',
      default: null,
    },

    receiverSignature: {
      type: ObjectId,
      ref: 'File',
      default: null,
    },

    receivedBy: {
      type: String,
      trim: true,
      default: null,
      maxlength: 150,
    },

    issuedBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    issuedAt: {
      type: Date,
      default: null,
    },

    pdfPrintedAt: {
      type: Date,
      default: null,
    },

    pdfPrintedBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    cancelledBy: {
      type: ObjectId,
      ref: 'User',
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    cancellationReason: {
      type: String,
      trim: true,
      default: null,
      maxlength: 500,
    },

    // Immutable student and TC data captured at approval.
    snapshot: {
      type: Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// Only one active TC workflow may exist for a student at a time.
tcSchema.index(
  { tenantId: 1, instituteId: 1, studentId: 1 },
  {
    unique: true,
    partialFilterExpression: { $or: ACTIVE_TC_STATUSES.map((status) => ({ status })) },
  },
);

// Fast institute-wise status queues.
tcSchema.index({
  tenantId: 1,
  instituteId: 1,
  status: 1,
  createdAt: -1,
});

// Official numbers must never be reused within an institute.
tcSchema.index(
  { tenantId: 1, instituteId: 1, refNo: 1 },
  { unique: true, partialFilterExpression: { refNo: { $type: 'string' } } },
);
tcSchema.index(
  { tenantId: 1, instituteId: 1, bookSerial: 1 },
  { unique: true, partialFilterExpression: { bookSerial: { $type: 'number' } } },
);

tcSchema.plugin(tenantGuard);
tcSchema.plugin(actorFields);

export const TC = mongoose.model('TC', tcSchema);
