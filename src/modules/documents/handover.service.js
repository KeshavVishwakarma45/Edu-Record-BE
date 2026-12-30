import { Student } from '../students/student.model.js';
import { InwardDocument } from '../inward/inward.model.js';
import { Document } from './document.model.js';
import { ClearanceApplication } from '../clearance/clearanceApplication.model.js';
import { TC } from '../tc/tc.model.js';

import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';

import { DOCUMENT_STATUSES, STUDENT_STATUSES } from '../../constants/statuses.js';
import { HANDOVER_STATUSES } from '../../constants/handover.js';
import { save } from '../../utils/storage.js';
import { File } from '../files/file.model.js';
import { Handover } from './handover.model.js';

import { withTransaction } from '../../utils/transaction.js';
import { audit } from '../../utils/audit.js';

import { AUDIT_ACTIONS } from '../../constants/auditActions.js';

import { User } from '../users/user.model.js';

import { searchFilter, pageOptions } from '../../utils/listQuery.js';

function formatIstDateTime(date) {
  const handoverDate = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(date);

  const handoverTime = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).format(date);

  return { handoverDate, handoverTime };
}

function formatDocumentName(doc) {
  if (!doc) return null;
  const term = doc.batchId?.examTerm;
  return term ? `${doc.documentType} (${term})` : doc.documentType;
}

export async function listStudentDocuments(req, studentId) {
  const filter = scoped(req);

  const student = await findScopedOr404(req, Student, studentId, 'student');

  // Fetch all inward documents belonging to this student
  const documents = await InwardDocument.find({
    ...filter,
    studentId: student._id,
  })
    .populate({
      path: 'batchId',
      select: 'examTerm receivedDate',
      match: { tenantId: req.scope.tenantId },
    })
    .select('_id documentType documentSerialNo custodyDate batchId status')
    .sort({ documentType: 1, _id: 1 })
    .lean();

  const existingHandover = await Handover.findOne({
    ...filter,
    studentId: student._id,
    status: HANDOVER_STATUSES.COMPLETED,
    $or: [{ isTcHandover: true }, { tcId: { $ne: null } }],
  })
    .select('_id receiverName receiverType relationship handoverAt')
    .lean();

  const alreadyHandedOver = Boolean(existingHandover || student.handoverCompleted);

  return {
    alreadyHandedOver,
    existingHandover: existingHandover
      ? {
          handoverId: String(existingHandover._id),
          receiverName: existingHandover.receiverName,
          receiverType: existingHandover.receiverType,
          relationship: existingHandover.relationship ?? null,
          handoverAt: existingHandover.handoverAt,
        }
      : null,
    documents: documents.map((document) => {
      const issueDate = document.custodyDate ?? document.batchId?.receivedDate ?? null;
      return {
        documentId: String(document._id),
        documentName: formatDocumentName(document),
        documentType: document.documentType,
        documentNumber: document.documentSerialNo || null,
        issueDate: issueDate ? new Date(issueDate).toISOString().slice(0, 10) : null,
        status: document.status,
        isEligibleForHandover:
          !alreadyHandedOver && document.status === DOCUMENT_STATUSES.IN_CUSTODY,
      };
    }),
  };
}

const FILE_PURPOSES = Object.freeze({
  PHOTO: 'handover_photo',
  SIGNATURE: 'handover_signature',
});

async function uploadProofFile(req, studentId, purpose) {
  const student = await findScopedOr404(req, Student, studentId, 'student');

  const file = await save(req, req.file, undefined, null, {
    purpose,
    studentId: student._id,
  });
  await audit(req, AUDIT_ACTIONS.CREATE, 'file', file._id, null, file);

  return {
    fileId: String(file._id),
    fileUrl: `/api/v1/files/${file._id}`,
    uploadedAt: file.createdAt.toISOString(),
  };
}

export async function uploadSignature(req, studentId) {
  return uploadProofFile(req, studentId, FILE_PURPOSES.SIGNATURE);
}

export async function uploadReceiverPhoto(req, studentId) {
  return uploadProofFile(req, studentId, FILE_PURPOSES.PHOTO);
}

export async function submitHandover(req, data) {
  const filter = scoped(req);

  if (String(data.receiverPhotoId) === String(data.signedReceiptId)) {
    throw ApiError.badRequest('Receiver photo and signed receipt must be different files');
  }

  // Audited scoped lookup so cross-institute studentId probes log ACCESS_DENIED_RECORD.
  const student = await findScopedOr404(req, Student, data.studentId, 'student');

  const isTcHandover = Boolean(data.isTcHandover || data.tcId);

  try {
    return await withTransaction(async (session) => {
      const handoverAt = new Date();

      // 0. Prevent duplicate TC document handover for the same student (concurrent-safe)
      if (isTcHandover) {
        const existingTcHandover = await Handover.findOne({
          ...filter,
          studentId: student._id,
          status: HANDOVER_STATUSES.COMPLETED,
          $or: [{ isTcHandover: true }, { tcId: { $ne: null } }],
        })
          .select('_id')
          .session(session)
          .lean();

        if (existingTcHandover || student.handoverCompleted) {
          throw ApiError.conflict('TC documents have already been handed over for this student');
        }

        const claimedStudent = await Student.findOneAndUpdate(
          {
            ...filter,
            _id: student._id,
            handoverCompleted: { $ne: true },
          },
          {
            $set: {
              handoverCompleted: true,
              handoverCompletedAt: handoverAt,
              updatedBy: req.user.id,
            },
          },
          { session, returnDocument: 'after' },
        );

        if (!claimedStudent) {
          throw ApiError.conflict('TC documents have already been handed over for this student');
        }

        // Update final student status based on the TC application's courseCompletionStatus:
        // Course Completed -> Passed out, Course Incompleted -> Left
        let courseCompletionStatus = null;
        if (data.tcId) {
          const linkedTc = await TC.findOne({ ...filter, _id: data.tcId })
            .select('clearanceApplicationId snapshot')
            .session(session)
            .lean();
          courseCompletionStatus = linkedTc?.snapshot?.tc?.courseCompletionStatus ?? null;
          if (!courseCompletionStatus && linkedTc?.clearanceApplicationId) {
            const linkedApp = await ClearanceApplication.findOne({
              ...filter,
              _id: linkedTc.clearanceApplicationId,
            })
              .select('courseCompletionStatus')
              .session(session)
              .lean();
            courseCompletionStatus = linkedApp?.courseCompletionStatus ?? null;
          }
        }
        if (!courseCompletionStatus) {
          const latestApp = await ClearanceApplication.findOne({
            ...filter,
            studentId: student._id,
          })
            .sort({ createdAt: -1 })
            .select('courseCompletionStatus')
            .session(session)
            .lean();
          courseCompletionStatus = latestApp?.courseCompletionStatus ?? null;
        }

        const nextStudentStatus =
          courseCompletionStatus === 'COURSE_COMPLETED'
            ? STUDENT_STATUSES.PASSED_OUT
            : courseCompletionStatus === 'COURSE_INCOMPLETED'
              ? STUDENT_STATUSES.LEFT
              : null;

        if (nextStudentStatus && claimedStudent.status !== nextStudentStatus) {
          const studentBefore = claimedStudent.toObject();
          const updatedStudent = await Student.findOneAndUpdate(
            { ...filter, _id: student._id },
            { $set: { status: nextStudentStatus, updatedBy: req.user.id } },
            { session, returnDocument: 'after' },
          );
          if (updatedStudent) {
            await audit(
              req,
              AUDIT_ACTIONS.UPDATE,
              'student',
              student._id,
              studentBefore,
              updatedStudent.toObject(),
              session,
            );
          }
        }
      }

      // 1. Verify proof files belong to this institute, student, and purpose
      const photo = await File.findOne({
        ...filter,
        _id: data.receiverPhotoId,
        purpose: FILE_PURPOSES.PHOTO,
        studentId: student._id,
        mimeType: {
          $in: ['image/jpeg', 'image/png'],
        },
      })
        .select('_id usedByHandoverId')
        .session(session)
        .lean();

      if (!photo) {
        throw ApiError.badRequest(
          'Receiver photo is invalid or does not belong to this student and institute',
        );
      }

      const receipt = await File.findOne({
        ...filter,
        _id: data.signedReceiptId,
        purpose: FILE_PURPOSES.SIGNATURE,
        studentId: student._id,
        mimeType: {
          $in: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
        },
      })
        .select('_id usedByHandoverId')
        .session(session)
        .lean();

      if (!receipt) {
        throw ApiError.badRequest(
          'Signed receipt is invalid or does not belong to this student and institute',
        );
      }

      if (photo.usedByHandoverId || receipt.usedByHandoverId) {
        throw ApiError.conflict(
          'Receiver photo or signed receipt has already been used in another handover',
        );
      }

      // 3. Verify all selected inward documents are in custody
      const documents = await InwardDocument.find({
        ...filter,
        studentId: student._id,
        _id: { $in: data.documentIds },
        status: DOCUMENT_STATUSES.IN_CUSTODY,
      })
        .select('_id')
        .session(session)
        .lean();

      if (documents.length !== data.documentIds.length) {
        throw ApiError.conflict(
          'One or more selected documents are not in custody, do not belong to this student, or have already been issued',
        );
      }

      // 4. Create handover record with student & collector snapshot
      const [handover] = await Handover.create(
        [
          {
            ...data,
            isTcHandover,
            ...filter,
            studentSnapshot: {
              name: student.name,
              scholarNo: student.scholarNo ?? null,
              enrollmentNo: student.enrollmentNo ?? null,
              mobile: student.mobile ?? null,
            },
            issuedBy: req.user.id,
            handoverAt,
            createdBy: req.user.id,
            updatedBy: req.user.id,
          },
        ],
        { session, ordered: true },
      );

      // 6. Atomically claim both proof files sequentially on the transaction session.
      const claimedPhoto = await File.findOneAndUpdate(
        {
          ...filter,
          _id: data.receiverPhotoId,
          purpose: FILE_PURPOSES.PHOTO,
          studentId: student._id,
          usedByHandoverId: null,
        },
        { $set: { usedByHandoverId: handover._id } },
        { session, returnDocument: 'after' },
      );

      if (!claimedPhoto) {
        throw ApiError.conflict(
          'Receiver photo or signed receipt has already been used in another handover',
        );
      }

      const claimedReceipt = await File.findOneAndUpdate(
        {
          ...filter,
          _id: data.signedReceiptId,
          purpose: FILE_PURPOSES.SIGNATURE,
          studentId: student._id,
          usedByHandoverId: null,
        },
        { $set: { usedByHandoverId: handover._id } },
        { session, returnDocument: 'after' },
      );

      if (!claimedReceipt) {
        throw ApiError.conflict(
          'Receiver photo or signed receipt has already been used in another handover',
        );
      }

      // 8. Automatically change document status to Issued
      const updateResult = await InwardDocument.updateMany(
        {
          ...filter,
          studentId: student._id,
          _id: { $in: data.documentIds },
          status: DOCUMENT_STATUSES.IN_CUSTODY,
        },
        {
          $set: {
            status: DOCUMENT_STATUSES.ISSUED,
            issuedAt: handoverAt,
            issuedBy: req.user.id,
            updatedBy: req.user.id,
          },
        },
        { session },
      );

      // Prevent partial or concurrent duplicate issuance
      if (updateResult.modifiedCount !== data.documentIds.length) {
        throw ApiError.conflict('Some documents are no longer available for handover');
      }

      // 8. Create audit entry in the same transaction
      await audit(req, AUDIT_ACTIONS.HANDOVER, 'handover', handover._id, null, handover, session);

      // 9. Prepare frontend response
      const timestamp = handoverAt.toISOString();
      const { handoverDate, handoverTime } = formatIstDateTime(handoverAt);

      return {
        handoverId: String(handover._id),
        studentId: String(student._id),
        documentIds: data.documentIds.map(String),
        receiverName: handover.receiverName,
        receiverType: handover.receiverType,
        relationship: handover.relationship ?? null,
        collectionDate: handover.collectionDate ?? null,
        collectorAddress: handover.collectorAddress ?? null,
        handoverAt: timestamp,
        handoverDate,
        handoverTime,
        status: handover.status,
        message: 'Handover completed successfully',
      };
    });
  } catch (error) {
    if (error?.code === 11000 && isTcHandover) {
      throw ApiError.conflict('TC documents have already been handed over for this student');
    }
    throw error;
  }
}

export async function listHandoverHistory(req) {
  const { studentId, search, fromDate, toDate, page, limit } = req.query;

  const filter = { ...scoped(req) };

  // Filter by student ID
  if (studentId) {
    filter.studentId = studentId;
  }

  // Filter by date range in IST (Asia/Kolkata)
  const dateFilter = {};

  if (fromDate) {
    const fromStr =
      fromDate instanceof Date
        ? fromDate.toISOString().slice(0, 10)
        : String(fromDate).slice(0, 10);
    dateFilter.$gte = new Date(`${fromStr}T00:00:00.000+05:30`);
  }

  if (toDate) {
    const toStr =
      toDate instanceof Date ? toDate.toISOString().slice(0, 10) : String(toDate).slice(0, 10);
    dateFilter.$lte = new Date(`${toStr}T23:59:59.999+05:30`);
  }

  if (Object.keys(dateFilter).length > 0) {
    filter.handoverAt = dateFilter;
  }

  // Search student name, enrollment number and receiver name
  if (search) {
    const matchingStudents = await Student.find({
      ...scoped(req),
      ...searchFilter(search, ['name', 'enrollmentNo']),
    })
      .select('_id')
      .lean();

    filter.$or = [
      {
        studentId: {
          $in: matchingStudents.map((student) => student._id),
        },
      },
      {
        receiverName: searchFilter(search, ['receiverName']).$or[0].receiverName,
      },
    ];
  }

  // Pagination
  const { skip } = pageOptions({ page, limit });

  const [handovers, total] = await Promise.all([
    Handover.find(filter)
      .select(
        '_id studentId documentIds receiverName receiverType receiverMobile relationship collectionDate collectorAddress studentSnapshot issuedBy handoverAt createdAt status',
      )
      .sort({ handoverAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),

    Handover.countDocuments(filter),
  ]);

  // Collect related IDs
  const studentIds = [...new Set(handovers.map((item) => String(item.studentId)))];

  const documentIds = [...new Set(handovers.flatMap((item) => item.documentIds.map(String)))];

  const staffIds = [...new Set(handovers.map((item) => String(item.issuedBy)))];

  // Fetch related information
  const [students, documents, legacyDocuments, staff] = await Promise.all([
    Student.find({
      ...scoped(req),
      _id: { $in: studentIds },
    })
      .select('name enrollmentNo')
      .lean(),

    InwardDocument.find({
      ...scoped(req),
      _id: { $in: documentIds },
    })
      .populate({
        path: 'batchId',
        select: 'examTerm',
        match: { tenantId: req.scope.tenantId },
      })
      .select('documentType batchId')
      .lean(),

    // Old handover rows may still reference the retired Document collection.
    // Document schema does not contain batchId, so do not populate it.
    Document.find({
      ...scoped(req),
      _id: { $in: documentIds },
    })
      .select('documentName')
      .lean(),

    User.find({
      tenantId: req.scope.tenantId,
      ...(req.scope.allInstitutes
        ? {}
        : {
            $or: [
              { isSuperAdmin: true },
              {
                access: {
                  $elemMatch: {
                    ownerType: req.scope.ownerType,
                    ownerId: req.scope.ownerId,
                  },
                },
              },
            ],
          }),
      _id: { $in: staffIds },
    })
      .select('name')
      .lean(),
  ]);

  const studentMap = new Map(students.map((item) => [String(item._id), item]));

  const documentMap = new Map([
    ...legacyDocuments.map((item) => [String(item._id), { documentName: item.documentName }]),
    ...documents.map((item) => [String(item._id), { documentName: formatDocumentName(item) }]),
  ]);

  const staffMap = new Map(staff.map((item) => [String(item._id), item]));

  // Prepare response
  const rows = handovers.map((handover) => {
    const student = studentMap.get(String(handover.studentId));
    const issuer = staffMap.get(String(handover.issuedBy));

    // Legacy records may not have handoverAt.
    const dateValue = handover.handoverAt ?? handover.createdAt;
    const date = dateValue ? new Date(dateValue) : null;
    const isValidDate = date && !Number.isNaN(date.getTime());

    const timestamp = isValidDate ? date.toISOString() : null;

    const { handoverDate, handoverTime } = isValidDate
      ? formatIstDateTime(date)
      : { handoverDate: null, handoverTime: null };

    return {
      handoverId: String(handover._id),
      studentId: String(handover.studentId),
      studentName: student?.name ?? null,
      enrollmentNumber: student?.enrollmentNo ?? null,

      documents: handover.documentIds.map((id) => ({
        documentId: String(id),
        documentName: documentMap.get(String(id))?.documentName ?? null,
      })),

      receiverName: handover.receiverName,
      receiverType: handover.receiverType,
      receiverMobile: handover.receiverMobile,
      relationship: handover.relationship ?? null,
      collectionDate: handover.collectionDate ?? null,
      collectorAddress: handover.collectorAddress ?? null,
      scholarNo: handover.studentSnapshot?.scholarNo ?? null,

      issuingStaffId: String(handover.issuedBy),
      issuingStaffName: issuer?.name ?? null,

      handoverAt: timestamp,
      handoverDate,
      handoverTime,

      status: handover.status,
    };
  });

  return {
    rows,
    meta: {
      page,
      limit,
      total,
    },
  };
}
