import { TC } from './tc.model.js';
import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { Institute } from '../institutes/institute.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { audit } from '../../utils/audit.js';
import { withTransaction } from '../../utils/transaction.js';
import { nextNumber } from '../../utils/counter.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { TC_STATUSES } from '../../constants/tcStatuses.js';
import { STUDENT_STATUSES } from '../../constants/statuses.js';
import {
  getActorId,
  findTc,
  checkMandatoryClearances,
  getLatestStudentResult,
  ensureSuperAdminReadOnly,
} from './tc.helpers.js';
import { Affiliation } from '../institutes/affiliation.model.js';
import { University } from '../institutes/university.model.js';
import { ClearanceApplication } from '../clearance/clearanceApplication.model.js';

const ENTITY = 'tc';

export async function approve(req, id) {
  ensureSuperAdminReadOnly(req);

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    // The person who prepared or submitted this TC cannot approve it.
    const actorId = String(getActorId(req));

    if ([tc.createdBy, tc.submittedBy].some((userId) => userId && String(userId) === actorId)) {
      throw ApiError.forbidden('The person who prepared or submitted this TC cannot approve it');
    }

    if (![TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED].includes(tc.status)) {
      throw ApiError.conflict('TC has already been processed or is not pending approval');
    }

    const clearanceSnapshot = await checkMandatoryClearances(req, tc, session);

    const student = await Student.findOne({
      ...scoped(req),
      _id: tc.studentId,
      deletedAt: null,
    }).session(session);

    if (!student) {
      throw ApiError.notFound('Student associated with this TC was not found');
    }

    if (student.status === STUDENT_STATUSES.TC_ISSUED) {
      throw ApiError.conflict('A Transfer Certificate has already been issued for this student');
    }

    const course = await Course.findOne({
      ...scoped(req),
      _id: student.courseId,
    }).session(session);

    if (!course) {
      throw ApiError.notFound('Student course was not found');
    }

    if (!course.shortCode?.trim()) {
      throw ApiError.badRequest('Course short code is missing');
    }

    const institute = await Institute.findOne({
      tenantId: req.scope.tenantId,
      _id: req.scope.instituteId,
    }).session(session);

    if (!institute) {
      throw ApiError.notFound('Institute not found');
    }

    if (!institute.shortCode?.trim()) {
      throw ApiError.badRequest('Institute short code is missing');
    }

    const affiliation = await Affiliation.findOne({
      ...scoped(req),
      _id: course.affiliationId,
    }).session(session);

    if (!affiliation) {
      throw ApiError.notFound('Course affiliation was not found');
    }

    const university = await University.findById(affiliation.universityId).session(session);

    if (!university) {
      throw ApiError.notFound('Affiliated university was not found');
    }

    // ADR-009 keeps numbering continuous (year: null) until the Society confirms
    // whether yearly/academic-year resets are required. The printed calendar year
    // below is derived in IST; do not guess the academic-year boundary.
    const refNumber = await nextNumber(req, {
      kind: 'ref',
      courseShortCode: course.shortCode,
      year: null,
      session,
    });

    // Retain the Clerk's manually reserved physical TC number if already allocated;
    // only allocate from the serial series when not yet set.
    const bookSerial =
      tc.bookSerial !== null && tc.bookSerial !== undefined
        ? tc.bookSerial
        : await nextNumber(req, {
            kind: 'serial',
            year: null,
            session,
          });

    const latestResult = await getLatestStudentResult(req, student._id, tc.instituteId, session);
    const clearanceApp = await ClearanceApplication.findOne({
      ...scoped(req),
      _id: tc.clearanceApplicationId,
    })
      .select('leavingYear courseCompletionStatus leavingReason')
      .session(session)
      .lean();

    const currentYear = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
      }).format(new Date()),
    );

    const refNo = `${institute.shortCode}/TC/${currentYear}/` + `${course.shortCode}/${refNumber}`;

    const approvedAt = new Date();
    const actorUserId = getActorId(req);

    const snapshot = {
      institute: {
        name: institute.name,
        shortCode: institute.shortCode,
        address: institute.address,
        principalName: institute.principalName,

        // Preserve institute asset references for HTML template preview
        logo: institute.logo,
        sealImage: institute.sealImage,
        principalSignature: institute.principalSignature,
      },

      university: {
        name: university.name,
        shortCode: university.shortCode,
        enrollmentLabel: university.enrollmentLabel,
      },

      student: student.toObject(),

      course: course.toObject(),

      result: latestResult,

      tc: {
        reasonForLeaving: tc.reasonForLeaving,
        conduct: tc.conduct,
        leavingYear: clearanceApp?.leavingYear || '',
        courseCompletionStatus: clearanceApp?.courseCompletionStatus || null,
        lastFeesPaid: tc.lastFeesPaid ?? '',
        lastFeesPaidDate: tc.lastFeesPaidDate ?? null,
        pendingFees: tc.pendingFees ?? '',
      },

      numbering: {
        refNo,
        bookSerial,
      },

      clearances: clearanceSnapshot.mandatoryDepartments,
      approvedAt,
    };

    const before = tc.toObject();

    // Conditional update prevents duplicate approval.
    const approvedTc = await TC.findOneAndUpdate(
      {
        ...scoped(req),
        _id: id,
        status: tc.status,
      },
      {
        $set: {
          status: TC_STATUSES.APPROVED,
          refNo,
          bookSerial,
          snapshot,
          approvedBy: actorUserId,
          approvedAt,
          updatedBy: actorUserId,
        },
        $push: {
          approvalHistory: {
            action: 'APPROVED',
            by: actorUserId,
            at: approvedAt,
            refNo,
            bookSerial,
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

    if (!approvedTc) {
      throw ApiError.conflict('TC approval failed because its status changed');
    }

    await audit(
      req,
      AUDIT_ACTIONS.TC_APPROVED,
      ENTITY,
      approvedTc._id,
      before,
      approvedTc,
      session,
    );

    return approvedTc;
  });
}

// --------------------------------------------------
