import { TC } from './tc.model.js';
import { Course } from '../courses/course.model.js';
import { Student } from '../students/student.model.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { TcSeries } from './tcSeries.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { audit } from '../../utils/audit.js';
import { withTransaction } from '../../utils/transaction.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { TC_STATUSES } from '../../constants/tcStatuses.js';
import { STUDENT_STATUSES } from '../../constants/statuses.js';
import {
  getActorId,
  findTc,
  checkMandatoryClearances,
  ensureSuperAdminReadOnly,
  ensureBookSerialAvailable,
} from './tc.helpers.js';
import * as storage from '../../utils/storage.js';

const ENTITY = 'tc';

// --------------------------------------------------
// Submit TC for approval
// --------------------------------------------------

export async function submit(req, id) {
  ensureSuperAdminReadOnly(req);

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    if (![TC_STATUSES.DRAFT, TC_STATUSES.REJECTED].includes(tc.status)) {
      throw ApiError.conflict('Only draft or rejected TC can be submitted for approval');
    }

    if (!tc.reasonForLeaving?.trim()) {
      throw ApiError.badRequest('Reason for leaving is required');
    }

    let resolvedBookSerial = tc.bookSerial ?? null;
    const requestedSerial = req.body?.bookSerial;
    if (requestedSerial !== undefined && requestedSerial !== null) {
      if (resolvedBookSerial !== null && resolvedBookSerial !== requestedSerial) {
        throw ApiError.conflict('Reserved physical TC number cannot be changed once allocated');
      }
      if (resolvedBookSerial === null) {
        await ensureBookSerialAvailable(req, tc.instituteId, requestedSerial, tc._id, session);
        resolvedBookSerial = requestedSerial;
      }
    }

    // Conduct is optional. A blank Conduct field must not block submission.
    const student = await Student.findOne({
      ...scoped(req),
      _id: tc.studentId,
      deletedAt: null,
    }).session(session);

    if (!student) {
      throw ApiError.notFound('Student associated with this TC was not found');
    }

    await checkMandatoryClearances(req, tc, session);

    const before = tc.toObject();
    const submittedAt = new Date();
    const isResubmission = tc.status === TC_STATUSES.REJECTED;
    const nextSubmissionCount = (tc.submissionCount ?? 0) + 1;
    const actorUserId = getActorId(req);

    try {
      const submittedTc = await TC.findOneAndUpdate(
        { ...scoped(req), _id: id, status: tc.status },
        {
          $set: {
            status: TC_STATUSES.PENDING_APPROVAL,
            bookSerial: resolvedBookSerial,
            submissionCount: nextSubmissionCount,
            submittedBy: actorUserId,
            submittedAt,
            updatedBy: actorUserId,
          },
          $push: {
            approvalHistory: {
              action: isResubmission ? 'RESUBMITTED' : 'SUBMITTED',
              by: actorUserId,
              at: submittedAt,
              bookSerial: resolvedBookSerial,
              submissionCount: nextSubmissionCount,
            },
          },
        },
        { session, returnDocument: 'after', runValidators: true },
      );

      if (!submittedTc) {
        throw ApiError.conflict('TC was already submitted or its status changed');
      }

      await audit(
        req,
        AUDIT_ACTIONS.TC_SUBMITTED,
        ENTITY,
        submittedTc._id,
        before,
        submittedTc,
        session,
      );

      return submittedTc;
    } catch (error) {
      if (error?.code === 11000 && error?.keyPattern?.bookSerial) {
        throw ApiError.conflict(
          `Physical TC number ${resolvedBookSerial} is already allocated in this institute`,
        );
      }
      throw error;
    }
  });
}

// --------------------------------------------------
// Reject TC
// --------------------------------------------------

export async function reject(req, id) {
  ensureSuperAdminReadOnly(req);

  const rejectionReason = req.body?.rejectionReason?.trim();

  if (!rejectionReason) {
    throw ApiError.badRequest('Rejection reason is required');
  }

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    if (![TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED].includes(tc.status)) {
      throw ApiError.conflict('Only pending TC can be rejected');
    }

    const before = tc.toObject();
    const rejectedAt = new Date();
    const actorUserId = getActorId(req);

    // Note: tc.bookSerial is intentionally preserved on rejection so the Clerk retains
    // the same reserved physical TC number during correction and resubmission.
    const rejectedTc = await TC.findOneAndUpdate(
      {
        ...scoped(req),
        _id: id,
        status: tc.status,
      },
      {
        $set: {
          status: TC_STATUSES.REJECTED,
          rejectionReason,
          rejectedBy: actorUserId,
          rejectedAt,
          updatedBy: actorUserId,
        },
        $push: {
          approvalHistory: {
            action: 'REJECTED',
            by: actorUserId,
            at: rejectedAt,
            reason: rejectionReason,
            bookSerial: tc.bookSerial ?? null,
            submissionCount: tc.submissionCount ?? 1,
          },
        },
      },
      {
        session,
        returnDocument: 'after',
        runValidators: true,
      },
    );

    if (!rejectedTc) {
      throw ApiError.conflict('TC rejection failed because its status changed');
    }

    await audit(
      req,
      AUDIT_ACTIONS.TC_REJECTED,
      ENTITY,
      rejectedTc._id,
      before,
      rejectedTc,
      session,
    );

    return rejectedTc;
  });
}

// --------------------------------------------------
// List TC number series
// Super Admin can read series, but cannot modify them.
// --------------------------------------------------

export async function listSeries(req) {
  return TcSeries.find({
    ...scoped(req),
  })
    .sort({
      kind: 1,
      courseShortCode: 1,
      year: 1,
      createdAt: 1,
    })
    .lean();
}

// --------------------------------------------------
// Create TC number series
// --------------------------------------------------

export async function createSeries(req, data) {
  ensureSuperAdminReadOnly(req);

  if (data.kind === 'ref') {
    const course = await Course.findOne({
      ...scoped(req),
      shortCode: data.courseShortCode.trim(),
    }).select('_id');

    if (!course) {
      throw ApiError.badRequest('Course short code does not exist in this institute');
    }
  }

  const seriesData = {
    kind: data.kind,
    courseShortCode: data.kind === 'ref' ? data.courseShortCode.trim() : null,
    year: data.year ?? null,
    nextNumber: data.nextNumber,
    ...scoped(req),
    createdBy: getActorId(req),
    updatedBy: getActorId(req),
  };

  try {
    return await withTransaction(async (session) => {
      const [series] = await TcSeries.create([seriesData], {
        session,
        ordered: true,
      });

      await audit(req, AUDIT_ACTIONS.CREATE, 'tc series', series._id, null, series, session);

      return series;
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw ApiError.conflict('This TC number series is already configured');
    }

    throw error;
  }
}

// --------------------------------------------------
// Update TC series
// Only nextNumber can be changed.
// --------------------------------------------------

export async function updateSeries(req, id, data) {
  ensureSuperAdminReadOnly(req);

  if (!Number.isInteger(data.nextNumber) || data.nextNumber < 1) {
    throw ApiError.badRequest('Next number must be a positive integer');
  }

  return withTransaction(async (session) => {
    const series = await TcSeries.findOne({
      ...scoped(req),
      _id: id,
    }).session(session);

    if (!series) {
      throw ApiError.notFound('TC number series not found');
    }

    if (data.nextNumber < series.nextNumber) {
      throw ApiError.conflict('Next number cannot be moved backwards');
    }

    const before = series.toObject();

    series.nextNumber = data.nextNumber;
    series.updatedBy = getActorId(req);

    await series.save({ session });

    await audit(req, AUDIT_ACTIONS.UPDATE, 'tc series', series._id, before, series, session);

    return series;
  });
}

// --------------------------------------------------
// Cancel TC
// --------------------------------------------------

export async function cancel(req, id, cancellationReason) {
  ensureSuperAdminReadOnly(req);

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    if (![TC_STATUSES.APPROVED, TC_STATUSES.ISSUED].includes(tc.status)) {
      throw ApiError.conflict('Only an approved or issued TC can be cancelled');
    }

    const before = tc.toObject();
    const cancelledAt = new Date();

    const cancelledTc = await TC.findOneAndUpdate(
      { ...scoped(req), _id: id, status: tc.status },
      {
        $set: {
          status: TC_STATUSES.CANCELLED,
          cancelledBy: getActorId(req),
          cancelledAt,
          cancellationReason,
          updatedBy: getActorId(req),
        },
      },
      { session, returnDocument: 'after', runValidators: true },
    );

    if (!cancelledTc) {
      throw ApiError.conflict('TC status changed before cancellation');
    }

    if (before.status === TC_STATUSES.ISSUED) {
      const previousStatus = before.snapshot?.student?.status;

      const student = await Student.findOne({
        ...scoped(req),
        _id: before.studentId,
        status: STUDENT_STATUSES.TC_ISSUED,
        tcRefNo: before.refNo,
      }).session(session);

      if (!student) {
        throw ApiError.conflict(
          'Student record no longer matches this issued TC; manual review is required',
        );
      }

      const studentBefore = student.toObject();

      student.status =
        previousStatus && previousStatus !== STUDENT_STATUSES.TC_ISSUED
          ? previousStatus
          : STUDENT_STATUSES.STUDYING;

      student.tcRefNo = null;
      student.tcBookSerial = null;
      student.tcIssuedAt = null;
      student.updatedBy = getActorId(req);

      await student.save({ session });

      await audit(
        req,
        AUDIT_ACTIONS.UPDATE,
        'student',
        student._id,
        studentBefore,
        student,
        session,
      );
    }

    await audit(
      req,
      AUDIT_ACTIONS.TC_CANCELLED,
      ENTITY,
      cancelledTc._id,
      before,
      cancelledTc,
      session,
    );

    return cancelledTc;
  });
}

// --------------------------------------------------
// Issue TC
// --------------------------------------------------

export async function issue(req, id) {
  ensureSuperAdminReadOnly(req);

  const handoverPhoto = req.files?.handoverPhoto?.[0];
  const receiverSignature = req.files?.receiverSignature?.[0];

  if (!handoverPhoto || !receiverSignature) {
    throw ApiError.badRequest('Handover photo and receiver signature are required');
  }

  const receivedBy = req.body?.receivedBy?.trim();

  if (!receivedBy) {
    throw ApiError.badRequest('Receiver name is required');
  }

  const existingTc = await findTc(req, id);

  if (existingTc.status !== TC_STATUSES.APPROVED) {
    throw ApiError.conflict('Only approved TC can be issued');
  }

  if (!existingTc.refNo || !existingTc.bookSerial) {
    throw ApiError.badRequest('TC reference number or book serial is missing');
  }

  let savedHandoverPhoto = null;
  let savedReceiverSignature = null;

  try {
    savedHandoverPhoto = await storage.save(req, handoverPhoto);
    savedReceiverSignature = await storage.save(req, receiverSignature);

    const result = await withTransaction(async (session) => {
      const tc = await findTc(req, id, session);

      if (tc.status !== TC_STATUSES.APPROVED) {
        throw ApiError.conflict('TC has already been issued or is not approved');
      }

      const student = await Student.findOne({
        ...scoped(req),
        _id: tc.studentId,
        deletedAt: null,
      }).session(session);

      if (!student) {
        throw ApiError.notFound('Student not found');
      }

      if (student.status === STUDENT_STATUSES.TC_ISSUED) {
        throw ApiError.conflict('Student has already been issued a TC');
      }

      const issuedAt = new Date();
      const before = tc.toObject();

      const issuedTc = await TC.findOneAndUpdate(
        {
          ...scoped(req),
          _id: id,
          status: TC_STATUSES.APPROVED,
        },
        {
          $set: {
            status: TC_STATUSES.ISSUED,
            handoverPhoto: savedHandoverPhoto._id,
            receiverSignature: savedReceiverSignature._id,
            receivedBy,
            issuedBy: getActorId(req),
            issuedAt,
            updatedBy: getActorId(req),
          },
        },
        {
          session,
          returnDocument: 'after',
          runValidators: true,
        },
      );

      if (!issuedTc) {
        throw ApiError.conflict('TC could not be issued because its status changed');
      }

      const studentBefore = student.toObject();

      student.status = STUDENT_STATUSES.TC_ISSUED;
      student.tcRefNo = tc.refNo;
      student.tcBookSerial = tc.bookSerial;
      student.tcIssuedAt = issuedAt;
      student.updatedBy = getActorId(req);

      await student.save({ session });

      await audit(req, AUDIT_ACTIONS.TC_ISSUED, ENTITY, issuedTc._id, before, issuedTc, session);

      await audit(
        req,
        AUDIT_ACTIONS.UPDATE,
        'student',
        student._id,
        studentBefore,
        student,
        session,
      );

      return {
        tc: issuedTc,
        student: {
          _id: student._id,
          name: student.name,
          status: student.status,
          tcRefNo: student.tcRefNo,
          tcBookSerial: student.tcBookSerial,
          tcIssuedAt: student.tcIssuedAt,
        },
      };
    });

    return result;
  } catch (error) {
    if (savedReceiverSignature) {
      await storage.remove(savedReceiverSignature).catch(() => {});
    }

    if (savedHandoverPhoto) {
      await storage.remove(savedHandoverPhoto).catch(() => {});
    }

    throw error;
  }
}

// --------------------------------------------------
// TC History
// --------------------------------------------------

export async function history(req, id) {
  const tc = await findTc(req, id);

  const records = await TC.find({
    ...scoped(req),
    instituteId: tc.instituteId,
    studentId: tc.studentId,
  })
    .sort({ updatedAt: -1, createdAt: -1 })
    .lean();

  const recordIds = records.map((record) => record._id);

  const logs = recordIds.length
    ? await AuditLog.find({
        ...scoped(req),
        entity: ENTITY,
        entityId: { $in: recordIds },
      })
        .populate({
          path: 'userId',
          select: 'name email',
          match: { tenantId: req.scope.tenantId },
        })
        .sort({ at: 1 })
        .lean()
    : [];

  const auditEvents = logs.map((log) => ({
    _id: String(log._id),
    action: log.action,
    performedBy: log.userId
      ? {
          id: log.userId._id,
          name: log.userId.name,
          email: log.userId.email,
        }
      : null,
    timestamp: log.at,
    details: {
      before: log.before
        ? {
            status: log.before.status ?? null,
          }
        : null,
      after: log.after
        ? {
            status: log.after.status ?? null,
            rejectionReason: log.after.rejectionReason ?? null,
            cancellationReason: log.after.cancellationReason ?? null,
            reprintReason: log.after.reason ?? null,
            version: log.after.version ?? null,
            refNo: log.after.refNo ?? null,
            bookSerial: log.after.bookSerial ?? null,
            receivedBy: log.after.receivedBy ?? null,
          }
        : null,
    },
  }));

  const recordEvents = records.map((record) => ({
    _id: `tc-record-${record._id}`,
    action: `TC record - ${record.status}`,
    performedBy: null,
    timestamp: record.updatedAt || record.createdAt,
    details: {
      before: null,
      after: {
        status: record.status,
        rejectionReason: record.rejectionReason ?? null,
        refNo: record.refNo ?? null,
        bookSerial: record.bookSerial ?? null,
        receivedBy: record.receivedBy ?? null,
      },
    },
  }));

  return [...auditEvents, ...recordEvents].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
}
