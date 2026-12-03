import mongoose from 'mongoose';
import { InwardBatch, InwardDocument } from './inward.model.js';
import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { Affiliation } from '../institutes/affiliation.model.js';
import { File } from '../files/file.model.js';

import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { ApiError } from '../../utils/ApiError.js';
import { audit } from '../../utils/audit.js';
import { withTransaction } from '../../utils/transaction.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { DOCUMENT_STATUSES } from '../../constants/statuses.js';
import { searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';

const ENTITY = 'inward document';

const DOCUMENT_ENTITY = 'inward document';

// API 5: Get all students and their current document status
export async function getStudents(req, id) {
  const batch = await findScopedOr404(req, InwardBatch, id, 'inward batch');

  return InwardDocument.find({
    ...scoped(req),
    batchId: batch._id,
  })
    .populate({
      path: 'studentId',
      select: 'scholarNo enrollmentNo rollNo name fatherName courseId branch batch status',
      match: scoped(req),
    })
    .sort({ createdAt: 1 })
    .lean();
}

// API 6: Receive an expected document
export async function createReceipt(req, batchId, data) {
  const batch = await findScopedOr404(req, InwardBatch, batchId, 'inward batch');

  const existing = await InwardDocument.findOne({
    ...scoped(req),
    batchId: batch._id,
    studentId: data.studentId,
    documentType: batch.documentType,
  }).lean();

  if (!existing) {
    throw ApiError.notFound('Expected student document not found');
  }

  const updateFields = {
    status: DOCUMENT_STATUSES.IN_CUSTODY,
    receivedBy: req.user.id,
    custodyDate: new Date(),
    updatedBy: req.user.id,
  };

  if (data.documentSerialNo !== undefined) {
    updateFields.documentSerialNo = data.documentSerialNo;
  }

  if (data.storageLocation) {
    updateFields.storageLocation = {
      almirah: data.storageLocation.almirah ?? '',
      fileNo: data.storageLocation.fileNo ?? '',
    };
  }

  const document = await InwardDocument.findOneAndUpdate(
    {
      ...scoped(req),
      _id: existing._id,
      status: DOCUMENT_STATUSES.EXPECTED,
    },
    { $set: updateFields },
    { new: true },
  );

  if (!document) {
    throw ApiError.conflict('This document is not in Expected status');
  }

  await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, document._id, existing, document);

  return document;
}

// API 7: Update received document details
export async function updateReceipt(req, batchId, receiptId, changes) {
  const batch = await findScopedOr404(req, InwardBatch, batchId, 'inward batch');

  const receipt = await InwardDocument.findOne({
    ...scoped(req),
    _id: receiptId,
    batchId: batch._id,
  });

  if (!receipt) {
    throw ApiError.notFound('Receipt not found');
  }

  if (receipt.status !== DOCUMENT_STATUSES.IN_CUSTODY) {
    throw ApiError.conflict('Only received documents can be updated');
  }

  const before = receipt.toObject();

  if (changes.documentSerialNo !== undefined) {
    receipt.documentSerialNo = changes.documentSerialNo;
  }

  if (changes.storageLocation) {
    receipt.storageLocation = {
      almirah: changes.storageLocation.almirah ?? receipt.storageLocation?.almirah ?? '',
      fileNo: changes.storageLocation.fileNo ?? receipt.storageLocation?.fileNo ?? '',
    };
  }

  receipt.updatedBy = req.user.id;
  await receipt.save();

  await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, receipt._id, before, receipt);

  return receipt;
}

// API 8: Receive a previously missing document in a later batch
export async function receiveMissing(req, newBatchId, missingId, data) {
  const newBatch = await findScopedOr404(req, InwardBatch, newBatchId, 'inward batch');

  const existing = await findScopedOr404(req, InwardDocument, missingId, ENTITY);

  if (existing.status !== DOCUMENT_STATUSES.NOT_RECEIVED) {
    throw ApiError.conflict('This document is not marked as missing');
  }

  if (existing.documentType !== newBatch.documentType) {
    throw ApiError.badRequest('Document type does not match the new inward batch');
  }

  const origBatch = await InwardBatch.findOne({
    ...scoped(req),
    _id: existing.batchId,
  })
    .select('courseId universityId')
    .lean();

  if (
    !origBatch ||
    String(origBatch.courseId) !== String(newBatch.courseId) ||
    String(origBatch.universityId) !== String(newBatch.universityId)
  ) {
    throw ApiError.badRequest('Course or university does not match the new inward batch');
  }

  const updateFields = {
    status: DOCUMENT_STATUSES.IN_CUSTODY,
    receivedInBatchId: newBatch._id,
    receivedBy: req.user.id,
    custodyDate: new Date(),
    updatedBy: req.user.id,
  };

  if (data.documentSerialNo !== undefined) {
    updateFields.documentSerialNo = data.documentSerialNo;
  }

  if (data.storageLocation) {
    updateFields.storageLocation = {
      almirah: data.storageLocation.almirah ?? '',
      fileNo: data.storageLocation.fileNo ?? '',
    };
  }

  const document = await InwardDocument.findOneAndUpdate(
    {
      ...scoped(req),
      _id: existing._id,
      status: DOCUMENT_STATUSES.NOT_RECEIVED,
    },
    { $set: updateFields },
    { new: true },
  );

  if (!document) {
    throw ApiError.conflict('This document was already updated');
  }

  await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, document._id, existing, document);

  return document;
}

// API 11: Update missing document details

export async function updateMissing(req, batchId, missingId, changes) {
  const batch = await findScopedOr404(req, InwardBatch, batchId, 'inward batch');

  const document = await InwardDocument.findOne({
    ...scoped(req),
    _id: missingId,
    batchId: batch._id,
  });

  if (!document) {
    throw ApiError.notFound('Document not found in this batch');
  }

  if (
    document.status !== DOCUMENT_STATUSES.EXPECTED &&
    document.status !== DOCUMENT_STATUSES.NOT_RECEIVED
  ) {
    throw ApiError.conflict('Only Expected or already missing documents can be updated');
  }

  const before = document.toObject();

  const reason = changes.reason ?? document.missingDetails?.reason;
  const followUpDate = changes.followUpDate ?? document.missingDetails?.followUpDate;
  const otherReason = changes.otherReason ?? document.missingDetails?.otherReason ?? '';

  if (!reason || !followUpDate) {
    throw ApiError.badRequest('Reason and follow-up date are required');
  }

  if (reason === 'OTHER' && !otherReason.trim()) {
    throw ApiError.badRequest('Please provide otherReason when reason is OTHER');
  }

  document.missingDetails = {
    reason,
    otherReason: reason === 'OTHER' ? otherReason : '',
    followUpDate,
  };

  document.status = DOCUMENT_STATUSES.NOT_RECEIVED;
  document.updatedBy = req.user.id;

  await document.save();

  await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, document._id, before, document);

  return document;
}

// API 12: Get all pending/missing documents
export async function getPending(req) {
  const { search, sort, page, limit } = req.query;

  const filter = {
    ...scoped(req),
    status: DOCUMENT_STATUSES.NOT_RECEIVED,
    ...searchFilter(search, ['documentType', 'documentSerialNo', 'missingDetails.reason']),
  };

  const { skip } = pageOptions(req.query);

  const [rows, total] = await Promise.all([
    InwardDocument.find(filter)
      .populate({
        path: 'studentId',
        select: 'scholarNo enrollmentNo rollNo name fatherName courseId branch batch',
        match: { tenantId: req.scope.tenantId },
      })
      .populate({
        path: 'batchId',
        select: 'examTerm examSession documentType receivedDate referenceNumber',
        match: { tenantId: req.scope.tenantId },
      })
      .sort(sortOption(sort))
      .skip(skip)
      .limit(limit)
      .lean(),

    InwardDocument.countDocuments(filter),
  ]);

  return {
    rows,
    meta: { page, limit, total },
  };
}
// GET all inward batches
export async function list(req) {
  const { search, sort, page, limit } = req.query;

  const filter = {
    ...scoped(req),
    ...searchFilter(search, ['examTerm', 'referenceNumber']),
  };

  const { skip } = pageOptions(req.query);

  const [rows, total] = await Promise.all([
    InwardBatch.find(filter)
      .populate('universityId', 'name shortCode')
      .populate({
        path: 'receivedBy',
        select: 'name',
        match: { tenantId: req.scope.tenantId },
      })
      .sort(sortOption(sort))
      .skip(skip)
      .limit(limit)
      .lean(),

    InwardBatch.countDocuments(filter),
  ]);

  return {
    rows,
    meta: { page, limit, total },
  };
}

// GET one inward batch by ID
export async function getById(req, id) {
  const batch = await findScopedOr404(req, InwardBatch, id, 'inward batch');

  return InwardBatch.populate(batch, [
    { path: 'universityId', select: 'name shortCode' },
    {
      path: 'receivedBy',
      select: 'name',
      match: { tenantId: req.scope.tenantId },
    },
  ]);
}

// POST create a new inward batch
export async function create(req, data) {
  const scope = scoped(req);

  // INW-3: Verify course and university affiliation belong to this institute
  const course = await Course.findOne({
    ...scope,
    _id: data.courseId,
  })
    .populate({
      path: 'affiliationId',
      match: scope,
      select: 'universityId',
    })
    .lean();

  if (!course || !course.affiliationId) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      { field: 'courseId', message: 'Choose a course of this institute' },
    ]);
  }

  const affiliationExists = await Affiliation.exists({
    ...scope,
    universityId: data.universityId,
  });

  if (!affiliationExists) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      { field: 'universityId', message: 'Choose a university affiliated with this institute' },
    ]);
  }

  if (data.coveringLetterFileId) {
    const fileExists = await File.exists({
      ...scope,
      _id: data.coveringLetterFileId,
    });

    if (!fileExists) {
      throw ApiError.badRequest('Please correct the highlighted fields', [
        {
          field: 'coveringLetterFileId',
          message: 'Covering letter file not found in this institute',
        },
      ]);
    }
  }

  const batch = await withTransaction(async (session) => {
    const [createdBatch] = await InwardBatch.create(
      [
        {
          ...data,
          ...scope,
          receivedBy: req.user.id,
          createdBy: req.user.id,
          updatedBy: req.user.id,
        },
      ],
      { session, ordered: true },
    );

    // INW-1: Create expected InwardDocument rows for all active students of this course & university
    const students = await Student.find({
      ...scope,
      courseId: data.courseId,
      universityId: data.universityId,
      deletedAt: null,
    })
      .select('_id')
      .session(session)
      .lean();

    if (students.length > 0) {
      await InwardDocument.create(
        students.map((student) => ({
          ...scope,
          batchId: createdBatch._id,
          studentId: student._id,
          documentType: createdBatch.documentType,
          status: DOCUMENT_STATUSES.EXPECTED,
          createdBy: req.user.id,
          updatedBy: req.user.id,
        })),
        { session, ordered: true },
      );
    }

    // INW-2: Audit batch creation inside the same transaction
    await audit(
      req,
      AUDIT_ACTIONS.CREATE,
      'inward batch',
      createdBatch._id,
      null,
      createdBatch,
      session,
    );

    return createdBatch;
  });

  return InwardBatch.findOne({
    _id: batch._id,
    ...scope,
  })
    .populate('universityId', 'name shortCode')
    .populate({
      path: 'receivedBy',
      select: 'name',
      match: { tenantId: scope.tenantId },
    })
    .lean();
}

// GET inward batch document counts
export async function getCounts(req, id) {
  await findScopedOr404(req, InwardBatch, id, 'inward batch');

  const grouped = await InwardDocument.aggregate([
    {
      $match: {
        ...scoped(req),
        batchId: new mongoose.Types.ObjectId(String(id)),
      },
    },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
      },
    },
  ]);

  const byStatus = Object.fromEntries(grouped.map((g) => [g._id, g.count]));

  return {
    expected: byStatus[DOCUMENT_STATUSES.EXPECTED] ?? 0,
    received: byStatus[DOCUMENT_STATUSES.IN_CUSTODY] ?? 0,
    missing: byStatus[DOCUMENT_STATUSES.NOT_RECEIVED] ?? 0,
    issued: byStatus[DOCUMENT_STATUSES.ISSUED] ?? 0,
    returnedToUniversity: byStatus[DOCUMENT_STATUSES.RETURNED_TO_UNIVERSITY] ?? 0,
    cancelled: byStatus[DOCUMENT_STATUSES.CANCELLED] ?? 0,
    total: grouped.reduce((sum, g) => sum + g.count, 0),
  };
}

// POST mark an existing Expected document as missing
export async function markDocumentMissing(req, batchId, data) {
  // 1. Find the batch inside the selected institute
  const batch = await findScopedOr404(req, InwardBatch, batchId, 'inward batch');

  // 2. Find the student inside the selected institute (audited on cross-institute probe)
  const student = await findScopedOr404(req, Student, data.studentId, 'student');

  // 3. Verify student's course and university match the batch
  if (
    student.courseId.toString() !== batch.courseId.toString() ||
    student.universityId.toString() !== batch.universityId.toString()
  ) {
    throw ApiError.badRequest('Student does not belong to this batch');
  }

  // 4. Find the existing document record
  const documentFilter = {
    ...scoped(req),
    batchId: batch._id,
    studentId: student._id,
    documentType: batch.documentType,
  };

  const existing = await InwardDocument.findOne(documentFilter).lean();

  if (!existing) {
    throw ApiError.notFound('Expected document record not found');
  }

  // 5. Atomically update only if status is still Expected
  const document = await InwardDocument.findOneAndUpdate(
    {
      ...scoped(req),
      _id: existing._id,
      status: DOCUMENT_STATUSES.EXPECTED,
    },
    {
      $set: {
        status: DOCUMENT_STATUSES.NOT_RECEIVED,
        missingDetails: {
          reason: data.reason,
          otherReason: data.reason === 'OTHER' ? data.otherReason : '',
          followUpDate: data.followUpDate,
        },
        updatedBy: req.user.id,
      },
    },
    { new: true },
  );

  if (!document) {
    throw ApiError.conflict(
      `Document cannot be marked missing because its current status is ${existing.status}`,
    );
  }

  // 6. Write audit log
  await audit(req, AUDIT_ACTIONS.UPDATE, DOCUMENT_ENTITY, document._id, existing, document);

  // 7. Return updated document with student details
  await document.populate({
    path: 'studentId',
    select: 'name rollNo scholarNo enrollmentNo',
    match: { tenantId: req.scope.tenantId },
  });

  return document;
}

// GET all missing documents for an inward batch
export async function getMissingDocuments(req, batchId) {
  // 1. Verify batch exists inside the selected institute
  await findScopedOr404(req, InwardBatch, batchId, 'inward batch');

  // 2. Find documents whose status is Not received
  const rows = await InwardDocument.find({
    ...scoped(req),
    batchId,
    status: DOCUMENT_STATUSES.NOT_RECEIVED,
  })
    .populate({
      path: 'studentId',
      select: 'name rollNo scholarNo enrollmentNo',
      match: { tenantId: req.scope.tenantId },
    })
    .sort({ createdAt: -1 })
    .lean();

  return { rows };
}
