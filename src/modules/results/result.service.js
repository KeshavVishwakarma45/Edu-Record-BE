import mongoose from 'mongoose';
import { Result } from './result.model.js';
import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';

import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { audit } from '../../utils/audit.js';
import { withTransaction } from '../../utils/transaction.js';

import { searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';

import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { PERMISSIONS } from '../../constants/permissions.js';
import { RESULT_STATUSES } from '../../constants/resultStatuses.js';

const ENTITY = 'result';

// Authorize Results read/write operations using existing permissions without modifying permissions.js.
// Reads require STUDENT_READ + INWARD_READ (Exam Clerk, Principal, Admin, Super Admin).
// Writes require STUDENT_WRITE + INWARD_MANAGE (Exam Clerk, Admin, Super Admin).
function ensureResultsAccess(req, action) {
  const permissions = req.scope?.permissions ?? [];

  if (action === 'write') {
    const canWrite =
      permissions.includes(PERMISSIONS.STUDENT_WRITE) &&
      permissions.includes(PERMISSIONS.INWARD_MANAGE);

    if (!canWrite) {
      throw ApiError.forbidden('Your role cannot create or update results');
    }
    return;
  }

  const canRead =
    permissions.includes(PERMISSIONS.STUDENT_READ) && permissions.includes(PERMISSIONS.INWARD_READ);

  if (!canRead) {
    throw ApiError.forbidden('Your role cannot view results');
  }
}

// Verify that the student belongs to the selected institute.
async function checkStudent(req, studentId) {
  const student = await Student.findOne({
    ...scoped(req),
    _id: studentId,
    deletedAt: null,
  }).select('_id courseId');

  if (!student) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'studentId',
        message: 'Student does not belong to this institute',
      },
    ]);
  }

  return student;
}

// Verify that the course belongs to the selected institute.
async function checkCourse(req, courseId) {
  const course = await Course.findOne({
    ...scoped(req),
    _id: courseId,
  }).select('_id');

  if (!course) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'courseId',
        message: 'Course does not belong to this institute',
      },
    ]);
  }

  return course;
}

// Validate the final result state, including updates.
function checkAtktSubjects(resultStatus, atktSubjects) {
  if (
    resultStatus === RESULT_STATUSES.ATKT &&
    (!Array.isArray(atktSubjects) || atktSubjects.length === 0)
  ) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'atktSubjects',
        message: 'At least one subject is required for an ATKT result',
      },
    ]);
  }
}

// Create an individual student result.
export async function create(req, data) {
  ensureResultsAccess(req, 'write');
  const student = await checkStudent(req, data.studentId);
  await checkCourse(req, data.courseId);

  if (String(student.courseId) !== String(data.courseId)) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'courseId',
        message: "Course does not match the student's enrolled course",
      },
    ]);
  }

  checkAtktSubjects(data.resultStatus, data.atktSubjects);

  const filter = {
    ...scoped(req),
    studentId: data.studentId,
    examTerm: data.examTerm,
    session: data.session,
  };

  const duplicate = await Result.exists(filter);

  if (duplicate) {
    throw ApiError.conflict('A result already exists for this student, exam term and session');
  }

  try {
    return await withTransaction(async (session) => {
      const [result] = await Result.create(
        [
          {
            ...data,
            atktSubjects: data.resultStatus === RESULT_STATUSES.ATKT ? data.atktSubjects : [],
            ...scoped(req),
            createdBy: req.user.id,
            updatedBy: req.user.id,
          },
        ],
        { session },
      );

      await audit(req, AUDIT_ACTIONS.CREATE, ENTITY, result._id, null, result, session);

      return result;
    });
  } catch (error) {
    // Database unique index is the final duplicate protection.
    if (error.code === 11000) {
      throw ApiError.conflict('A result already exists for this student, exam term and session');
    }

    throw error;
  }
}

// Retrieve one result within the user's institute scope.
export async function getById(req, id) {
  ensureResultsAccess(req, 'read');
  return findScopedOr404(req, Result, id, ENTITY);
}

// Update permitted result fields.
export async function update(req, id, changes) {
  ensureResultsAccess(req, 'write');
  await getById(req, id);

  return withTransaction(async (session) => {
    const result = await Result.findOne({ ...scoped(req), _id: id }).session(session);
    if (!result) {
      throw ApiError.notFound('Result not found');
    }

    const finalStatus = changes.resultStatus ?? result.resultStatus;
    const finalSubjects = changes.atktSubjects ?? result.atktSubjects;

    checkAtktSubjects(finalStatus, finalSubjects);

    const before = result.toObject();
    const nextChanges = { ...changes };
    if (finalStatus !== RESULT_STATUSES.ATKT) {
      nextChanges.atktSubjects = [];
    }

    result.set(nextChanges);
    result.updatedBy = req.user.id;

    await result.save({ session });

    await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, result._id, before, result, session);

    return result;
  });
}

// Retrieve a student's result for a particular exam.
export async function getStudentResult(req, studentId, { examTerm, session }) {
  ensureResultsAccess(req, 'read');
  const student = await findScopedOr404(req, Student, studentId, 'student');
  if (student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  const result = await Result.findOne({
    ...scoped(req),
    studentId,
    examTerm,
    session,
  });

  if (!result) {
    throw ApiError.notFound('Result not found');
  }

  return result;
}

// List results with filters, sorting and pagination.
export async function list(req) {
  ensureResultsAccess(req, 'read');
  const {
    search,
    sort = '-resultDate',
    page = 1,
    limit = 20,
    studentId,
    courseId,
    examTerm,
    session,
    resultStatus,
  } = req.query;

  const filter = {
    ...scoped(req),
    ...searchFilter(search, ['examTerm', 'session', 'resultStatus']),
  };

  if (studentId) filter.studentId = studentId;
  if (courseId) filter.courseId = courseId;
  if (examTerm) filter.examTerm = examTerm;
  if (session) filter.session = session;
  if (resultStatus) filter.resultStatus = resultStatus;

  const { skip } = pageOptions({ page, limit });

  const [rows, total] = await Promise.all([
    Result.find(filter).sort(sortOption(sort)).skip(skip).limit(limit).lean(),

    Result.countDocuments(filter),
  ]);

  return {
    rows,
    meta: {
      page,
      limit,
      total,
    },
  };
}

// Course-wise examination summary (RES-03).
export async function getSummary(req) {
  ensureResultsAccess(req, 'read');
  const { courseId, examTerm, session } = req.query;

  const match = {
    ...scoped(req),
  };

  if (courseId) {
    if (!mongoose.isValidObjectId(courseId)) {
      throw ApiError.badRequest('Please correct the highlighted fields', [
        { field: 'courseId', message: 'Course ID must be a valid id' },
      ]);
    }
    match.courseId = new mongoose.Types.ObjectId(String(courseId));
  }
  if (examTerm) match.examTerm = examTerm;
  if (session) match.session = session;

  return Result.aggregate([
    {
      $match: match,
    },
    {
      $group: {
        _id: {
          courseId: '$courseId',
          examTerm: '$examTerm',
          session: '$session',
        },

        total: { $sum: 1 },

        pass: {
          $sum: {
            $cond: [{ $eq: ['$resultStatus', RESULT_STATUSES.PASS] }, 1, 0],
          },
        },

        atkt: {
          $sum: {
            $cond: [{ $eq: ['$resultStatus', RESULT_STATUSES.ATKT] }, 1, 0],
          },
        },

        fail: {
          $sum: {
            $cond: [{ $eq: ['$resultStatus', RESULT_STATUSES.FAIL] }, 1, 0],
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        courseId: '$_id.courseId',
        examTerm: '$_id.examTerm',
        session: '$_id.session',
        total: 1,
        pass: 1,
        atkt: 1,
        fail: 1,
      },
    },
  ]);
}
