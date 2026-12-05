import mongoose from 'mongoose';
import { tenantGuard } from '../../utils/tenantGuard.js';
import { actorFields } from '../../utils/actorFields.js';
import { RESULT_STATUS_LIST } from '../../constants/resultStatuses.js';

const { ObjectId } = mongoose.Schema.Types;

const resultSchema = new mongoose.Schema(
  {
    // Tenant and institute scope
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

    // Student and course references
    studentId: {
      type: ObjectId,
      ref: 'Student',
      required: true,
    },

    courseId: {
      type: ObjectId,
      ref: 'Course',
      required: true,
    },

    // Examination identification
    examTerm: {
      type: String,
      required: true,
      trim: true,
    },

    session: {
      type: String,
      required: true,
      trim: true,
    },

    // Student examination result
    resultStatus: {
      type: String,
      enum: RESULT_STATUS_LIST,
      required: true,
    },

    // Applicable when the student has ATKT
    atktSubjects: {
      type: [String],
      default: [],
    },

    // Division or CGPA, depending on the result
    division: {
      type: String,
      trim: true,
      default: null,
    },

    cgpa: {
      type: Number,
      default: null,
    },

    // Date on which the result was declared
    resultDate: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

// One result per student for an exam term and academic session
resultSchema.index(
  {
    tenantId: 1,
    instituteId: 1,
    studentId: 1,
    examTerm: 1,
    session: 1,
  },
  { unique: true },
);

// Follow existing project security and actor tracking conventions
resultSchema.plugin(tenantGuard);
resultSchema.plugin(actorFields);

export const Result = mongoose.model('Result', resultSchema);
