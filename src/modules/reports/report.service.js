import mongoose from 'mongoose';

import { InwardBatch, InwardDocument } from '../inward/inward.model.js';
import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { University } from '../institutes/university.model.js';

import { scoped } from '../../utils/scoped.js';
import { escapeRegex } from '../../utils/listQuery.js';
import { DOCUMENT_STATUSES } from '../../constants/statuses.js';

function scopedLookupMatch(alias, scope) {
  return Object.fromEntries(
    Object.entries(scope).map(([key, value]) => [`${alias}.${key}`, value]),
  );
}

// API 1: GET not-received documents
export async function getNotReceivedDocuments(req) {
  const { page, limit, search, courseId, documentType, fromDate, toDate, sort } = req.query;

  const scope = scoped(req);

  const initialMatch = {
    ...scope,
    status: DOCUMENT_STATUSES.NOT_RECEIVED,
  };

  // RPT-3: Filter by documentType before $lookup stages.
  if (documentType) {
    initialMatch.documentType = documentType;
  }

  const batchMatch = scopedLookupMatch('batch', scope);

  if (courseId) {
    batchMatch['batch.courseId'] = new mongoose.Types.ObjectId(courseId);
  }

  // RPT-5: Build Asia/Kolkata (+05:30) day boundaries from validated YYYY-MM-DD dates.
  const receivedDateFilter = {};

  if (fromDate) {
    const fromStr =
      fromDate instanceof Date
        ? fromDate.toISOString().slice(0, 10)
        : String(fromDate).slice(0, 10);
    receivedDateFilter.$gte = new Date(`${fromStr}T00:00:00.000+05:30`);
  }

  if (toDate) {
    const toStr =
      toDate instanceof Date ? toDate.toISOString().slice(0, 10) : String(toDate).slice(0, 10);
    receivedDateFilter.$lte = new Date(`${toStr}T23:59:59.999+05:30`);
  }

  if (Object.keys(receivedDateFilter).length) {
    batchMatch['batch.receivedDate'] = receivedDateFilter;
  }

  const pipeline = [
    // Every aggregation must start with tenant-scoped match.
    { $match: initialMatch },

    // Join inward batch and apply batch-level filters early (before other lookups).
    {
      $lookup: {
        from: InwardBatch.collection.name,
        localField: 'batchId',
        foreignField: '_id',
        as: 'batch',
      },
    },
    { $unwind: '$batch' },
    { $match: batchMatch },

    // Join student.
    {
      $lookup: {
        from: Student.collection.name,
        localField: 'studentId',
        foreignField: '_id',
        as: 'student',
      },
    },
    { $unwind: '$student' },
    { $match: { ...scopedLookupMatch('student', scope), 'student.deletedAt': null } },

    // Join course.
    {
      $lookup: {
        from: Course.collection.name,
        localField: 'batch.courseId',
        foreignField: '_id',
        as: 'course',
      },
    },
    { $unwind: '$course' },
    { $match: scopedLookupMatch('course', scope) },

    // University is a shared master collection.
    // It has no tenantId or instituteId, so do not apply scoped matching.
    {
      $lookup: {
        from: University.collection.name,
        localField: 'batch.universityId',
        foreignField: '_id',
        as: 'university',
      },
    },
    {
      $unwind: {
        path: '$university',
        preserveNullAndEmptyArrays: true,
      },
    },
  ];

  // Search student, course, university and batch information.
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');

    pipeline.push({
      $match: {
        $or: [
          { 'student.name': pattern },
          { 'student.scholarNo': pattern },
          { 'student.enrollmentNo': pattern },
          { 'student.rollNo': pattern },
          { 'course.name': pattern },
          { 'university.name': pattern },
          { documentType: pattern },
          { 'batch.referenceNumber': pattern },
          { 'batch.examTerm': pattern },
        ],
      },
    });
  }

  // Map allowed sort fields to database fields.
  const sortFields = {
    receivedDate: 'batch.receivedDate',
    followUpDate: 'missingDetails.followUpDate',
    createdAt: 'createdAt',
    documentType: 'documentType',
    studentName: 'student.name',
    scholarNo: 'student.scholarNo',
  };

  const sortField = sort.startsWith('-') ? sort.slice(1) : sort;
  const sortDirection = sort.startsWith('-') ? -1 : 1;

  const sortOption = {
    [sortFields[sortField]]: sortDirection,
    _id: 1,
  };

  // Pagination and total count.
  pipeline.push({
    $facet: {
      rows: [
        { $sort: sortOption },
        { $skip: (page - 1) * limit },
        { $limit: limit },

        {
          $project: {
            _id: 1,
            status: 1,
            instituteId: 1,
            documentType: 1,

            reason: '$missingDetails.reason',
            otherReason: '$missingDetails.otherReason',
            followUpDate: '$missingDetails.followUpDate',

            student: {
              _id: '$student._id',
              name: '$student.name',
              scholarNo: '$student.scholarNo',
              enrollmentNo: '$student.enrollmentNo',
              branch: '$student.branch',
            },

            course: {
              _id: '$course._id',
              name: '$course.name',
              shortCode: '$course.shortCode',
              branch: '$course.branch',
            },

            university: {
              _id: '$university._id',
              name: '$university.name',
              shortCode: '$university.shortCode',
            },

            examTerm: '$batch.examTerm',
            examSession: '$batch.examSession',

            inwardBatch: {
              _id: '$batch._id',
              receivedDate: '$batch.receivedDate',
              referenceNumber: '$batch.referenceNumber',
            },
          },
        },
      ],

      metadata: [{ $count: 'total' }],
    },
  });

  const [result] = await InwardDocument.aggregate(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.metadata?.[0]?.total ?? 0;

  return {
    rows,
    meta: {
      page,
      limit,
      total,
    },
  };
}
