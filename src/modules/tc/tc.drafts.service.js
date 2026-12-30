import { TC } from './tc.model.js';
import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { Department } from '../institutes/department.model.js';
import { University } from '../institutes/university.model.js';
import { ClearanceApplication } from '../clearance/clearanceApplication.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { audit } from '../../utils/audit.js';
import { withTransaction } from '../../utils/transaction.js';
import { searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { TC_STATUSES, ACTIVE_TC_STATUSES } from '../../constants/tcStatuses.js';
import {
  CLEARANCE_DISPLAY_STATUSES,
  CLEARANCE_ELIGIBILITY_STATUSES,
} from '../../constants/clearanceStatuses.js';
import { STUDENT_STATUSES } from '../../constants/statuses.js';
import { validateMandatoryClearances } from '../clearance/clearance.service.js';
import {
  getActorId,
  findTc,
  ensureSuperAdminReadOnly,
  getLatestStudentResult,
  normalizeYesNo,
  ensureBookSerialAvailable,
} from './tc.helpers.js';

export async function checkEligibility(req, studentId) {
  const student = await Student.findOne({ ...scoped(req), _id: studentId });

  if (!student || student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  const mandatoryDepartments = await Department.find({
    ...scoped(req),
    mandatory: true,
  })
    .sort({ order: 1, name: 1 })
    .lean();

  const application = await ClearanceApplication.findOne({
    ...scoped(req),
    studentId: student._id,
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!application) {
    const pending = mandatoryDepartments.map((dept) => ({
      departmentId: dept._id,
      departmentName: dept.name,
      status: CLEARANCE_DISPLAY_STATUSES.MISSING,
      isClear: false,
    }));

    return {
      studentId: student._id,
      eligible: false,
      eligibilityStatus: CLEARANCE_ELIGIBILITY_STATUSES.NO_APPLICATION,
      pending,
      mandatoryDepartments: pending,
      clearanceCheckAvailable: true,
      clearanceApplicationId: null,
    };
  }

  const validation = await validateMandatoryClearances(req, student._id, application._id);

  return {
    studentId: student._id,
    eligible: validation.isEligibleForTCSubmission,
    eligibilityStatus: validation.isEligibleForTCSubmission ? 'eligible' : 'pending',
    pending: validation.incompleteDepartments,
    mandatoryDepartments: validation.mandatoryDepartments,
    clearanceCheckAvailable: true,
    clearanceApplicationId: application._id,
  };
}

// -------------------------------------------------------------------
// TC preview data
// -------------------------------------------------------------------

export async function getTCData(req, studentId) {
  const student = await Student.findOne({
    ...scoped(req),
    _id: studentId,
  });

  if (!student || student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  const instituteFilter = {
    tenantId: req.scope.tenantId,
    instituteId: student.instituteId,
  };

  const course = await Course.findOne({
    ...instituteFilter,
    _id: student.courseId,
  }).lean();

  const university = student.universityId
    ? await University.findById(student.universityId)
        .select('name shortCode enrollmentLabel')
        .lean()
    : null;

  const latestApp = await ClearanceApplication.findOne({
    ...instituteFilter,
    studentId: student._id,
  })
    .sort({ createdAt: -1 })
    .lean();

  const latestResult = await getLatestStudentResult(req, student._id, student.instituteId);

  let clearanceSummary = null;

  if (latestApp) {
    const clearanceValidation = await validateMandatoryClearances(req, student._id, latestApp._id);

    clearanceSummary = {
      applicationId: latestApp._id,
      isEligible: clearanceValidation.isEligibleForTCSubmission,
      mandatoryDepartments: clearanceValidation.mandatoryDepartments,
      incompleteDepartments: clearanceValidation.incompleteDepartments,
    };
  } else {
    clearanceSummary = {
      applicationId: null,
      isEligible: false,
      mandatoryDepartments: [],
      incompleteDepartments: [],
    };
  }

  const warnings = [];
  const missingStudentFields = [];
  if (!student.fatherName) missingStudentFields.push("Father's Name");
  if (!student.motherName) missingStudentFields.push("Mother's Name");
  if (!student.address) missingStudentFields.push('Address');
  if (!student.mobile) missingStudentFields.push('Mobile Number');
  if (!student.enrollmentNo) missingStudentFields.push('Enrollment Number');
  if (!student.scholarNo) missingStudentFields.push('Scholar Number');
  if (!student.dob) missingStudentFields.push('Date of Birth');
  if (!student.category) missingStudentFields.push('Category');
  if (!course) missingStudentFields.push('Course / Class Admitted');

  if (missingStudentFields.length > 0) {
    warnings.push(`Missing student profile details: ${missingStudentFields.join(', ')}.`);
  }

  if (!latestResult) {
    warnings.push(
      'No verified examination result record found for this student in the Results module.',
    );
  }

  return {
    student: {
      _id: student._id,
      instituteId: student.instituteId,
      scholarNo: student.scholarNo,
      enrollmentNo: student.enrollmentNo,
      rollNo: student.rollNo,
      name: student.name,
      fatherName: student.fatherName,
      motherName: student.motherName,
      dob: student.dob,
      gender: student.gender,
      category: student.category,
      religion: student.religion,
      address: student.address,
      mobile: student.mobile,
      admissionDate: student.admissionDate,
      batch: student.batch,
      academicYear: student.academicYear,
      semester: student.semester,
      branch: student.branch,
      previousSchool: student.previousSchool,
      status: student.status,
      universityId: student.universityId,
      university: university
        ? {
            _id: university._id,
            name: university.name,
            shortCode: university.shortCode,
            enrollmentLabel: university.enrollmentLabel,
          }
        : null,
    },

    course: course
      ? {
          _id: course._id,
          name: course.name,
          shortCode: course.shortCode,
          branch: course.branch,
          pattern: course.pattern,
          duration: course.duration,
          examTerms: course.examTerms,
        }
      : null,

    result: latestResult,
    resultAvailable: Boolean(latestResult),

    application: latestApp
      ? {
          _id: latestApp._id,
          leavingReason: latestApp.leavingReason || '',
          lastClassAttended: latestApp.lastClassAttended || '',
          leavingYear: latestApp.leavingYear || '',
          courseCompletionStatus: latestApp.courseCompletionStatus || null,
        }
      : null,

    academicDetails: {
      academicYear: student.academicYear ?? null,
      semester: student.semester ?? null,
      batch: student.batch ?? null,
    },
    academicDetailsAvailable: Boolean(student.academicYear || student.semester || student.batch),

    clearanceSummary,
    clearanceCheckAvailable: true,
    warnings,
  };
}

// -------------------------------------------------------------------
// Create TC draft
// -------------------------------------------------------------------

export async function createTC(req, body) {
  ensureSuperAdminReadOnly(req);

  const {
    studentId,
    reasonForLeaving = '',
    conduct = '',
    bookSerial = null,
    lastFeesPaid = '',
    lastFeesPaidDate = null,
    pendingFees = '',
  } = body;

  const student = await Student.findOne({
    ...scoped(req),
    _id: studentId,
  });

  if (!student || student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  if (student.status === STUDENT_STATUSES.TC_ISSUED) {
    throw ApiError.conflict('Transfer Certificate has already been issued for this student');
  }

  const existingTC = await TC.findOne({
    ...scoped(req),
    studentId: student._id,
    status: { $in: ACTIVE_TC_STATUSES },
  });

  if (existingTC) {
    throw ApiError.conflict(
      'A Transfer Certificate draft or record already exists for this student',
    );
  }

  const eligibility = await checkEligibility(req, student._id);

  if (!eligibility.eligible) {
    throw ApiError.conflict('Cannot create TC draft: mandatory clearances are not clear', {
      pending: eligibility.pending,
    });
  }

  if (!eligibility.clearanceApplicationId) {
    throw ApiError.conflict('A clearance application is required before creating a TC draft');
  }

  // Reuse leavingReason from the Clearance Application if Clerk did not override it
  let resolvedReason = String(reasonForLeaving || '').trim();
  if (!resolvedReason) {
    const app = await ClearanceApplication.findOne({
      ...scoped(req),
      _id: eligibility.clearanceApplicationId,
    })
      .select('leavingReason')
      .lean();
    resolvedReason = app?.leavingReason?.trim() || '';
  }

  try {
    return await withTransaction(async (session) => {
      if (bookSerial !== null && bookSerial !== undefined) {
        await ensureBookSerialAvailable(req, req.scope.instituteId, bookSerial, null, session);
      }

      const [tc] = await TC.create(
        [
          {
            studentId: student._id,
            clearanceApplicationId: eligibility.clearanceApplicationId,
            reasonForLeaving: resolvedReason,
            conduct,
            bookSerial: bookSerial ?? null,
            lastFeesPaid: normalizeYesNo(lastFeesPaid),
            lastFeesPaidDate: lastFeesPaidDate || null,
            pendingFees: normalizeYesNo(pendingFees),
            status: TC_STATUSES.DRAFT,
            createdBy: getActorId(req),
            updatedBy: getActorId(req),
            ...scoped(req),
          },
        ],
        { session },
      );

      await audit(req, AUDIT_ACTIONS.CREATE, 'tc', tc._id, null, tc, session);

      return tc;
    });
  } catch (error) {
    if (error?.code === 11000) {
      if (error?.keyPattern?.bookSerial) {
        throw ApiError.conflict(
          `Physical TC number ${bookSerial} is already allocated in this institute`,
        );
      }
      throw ApiError.conflict(
        'A Transfer Certificate draft or record already exists for this student',
      );
    }

    throw error;
  }
}

// -------------------------------------------------------------------
// List latest TC record per student
// Older records remain in the database and are available in History.
// -------------------------------------------------------------------

export async function listTCs(req) {
  const { search, sort, page, limit, status } = req.query;

  const baseMatch = {
    ...scoped(req),
  };

  let matchingStudentIds = null;

  if (search) {
    matchingStudentIds = await Student.find({
      ...scoped(req),
      deletedAt: null,
      ...searchFilter(search, ['name', 'scholarNo', 'enrollmentNo', 'rollNo']),
    }).distinct('_id');
  }

  const pipeline = [
    { $match: baseMatch },

    {
      $sort: {
        createdAt: -1,
        _id: -1,
      },
    },

    {
      $group: {
        _id: '$studentId',
        latestRecord: { $first: '$$ROOT' },
      },
    },

    {
      $replaceRoot: {
        newRoot: '$latestRecord',
      },
    },
  ];

  const latestMatch = {};

  if (status) {
    latestMatch.status = status;
  }

  if (search) {
    const trimmedSearch = search.trim();
    const escapedSearch = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchConditions = [
      {
        refNo: {
          $regex: escapedSearch,
          $options: 'i',
        },
      },
    ];

    if (/^\d+$/.test(trimmedSearch)) {
      searchConditions.push({
        bookSerial: Number(trimmedSearch),
      });
    }

    if (matchingStudentIds?.length) {
      searchConditions.push({
        studentId: { $in: matchingStudentIds },
      });
    }

    latestMatch.$or = searchConditions;
  }

  if (Object.keys(latestMatch).length) {
    pipeline.push({ $match: latestMatch });
  }

  pipeline.push(
    { $sort: sortOption(sort) },
    {
      $facet: {
        rows: [{ $skip: pageOptions(req.query).skip }, { $limit: Number(limit) }],
        total: [{ $count: 'count' }],
      },
    },
  );

  const [result] = await TC.aggregate(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total?.[0]?.count ?? 0;

  await TC.populate(rows, [
    {
      path: 'studentId',
      select: 'name scholarNo enrollmentNo rollNo courseId academicYear semester batch',
      match: scoped(req),
      populate: {
        path: 'courseId',
        select: 'name shortCode branch pattern duration',
        match: scoped(req),
      },
    },
    {
      path: 'instituteId',
      select: 'name shortCode',
      match: { tenantId: req.scope.tenantId },
    },
  ]);

  return {
    rows,
    meta: {
      page: Number(page),
      limit: Number(limit),
      total,
    },
  };
}

// -------------------------------------------------------------------
// Get TC details
// -------------------------------------------------------------------

export async function getTCById(req, id) {
  const tc = await findTc(req, id);

  const isFinalized = [TC_STATUSES.APPROVED, TC_STATUSES.ISSUED, TC_STATUSES.CANCELLED].includes(
    tc.status,
  );

  if (isFinalized && !tc.snapshot) {
    throw ApiError.conflict('The approved TC snapshot is unavailable; manual review is required');
  }

  const preview = isFinalized ? null : await getTCData(req, tc.studentId);

  const snapshot = tc.snapshot;
  const warnings = [...(preview?.warnings ?? [])];

  if (!isFinalized) {
    if (!tc.lastFeesPaid) warnings.push('Last Fees Paid status is not specified.');
    if (!tc.pendingFees) warnings.push('Pending Fees status is not specified.');
    if (!tc.conduct) warnings.push('Conduct is not selected.');
  }

  return {
    tc: {
      _id: tc._id,
      instituteId: tc.instituteId,
      studentId: tc.studentId,
      reasonForLeaving: tc.reasonForLeaving,
      conduct: tc.conduct,
      lastFeesPaid: tc.lastFeesPaid ?? '',
      lastFeesPaidDate: tc.lastFeesPaidDate ?? null,
      pendingFees: tc.pendingFees ?? '',
      status: tc.status,
      refNo: tc.refNo,
      bookSerial: tc.bookSerial,
      submittedAt: tc.submittedAt ?? null,
      submissionCount: tc.submissionCount ?? 0,
      approvedAt: tc.approvedAt ?? null,
      rejectedAt: tc.rejectedAt ?? null,
      rejectionReason: tc.rejectionReason ?? null,
      issuedAt: tc.issuedAt ?? null,
      receivedBy: tc.receivedBy ?? null,
      cancelledAt: tc.cancelledAt ?? null,
      cancellationReason: tc.cancellationReason ?? null,
      pdfPrintedAt: tc.pdfPrintedAt ?? null,
      reprintCount: tc.reprintCount ?? 0,
      printVersions: (tc.printVersions ?? []).map((v) => ({
        version: v.version,
        type: v.type,
        requestedBy: v.requestedBy,
        printedBy: v.printedBy,
        printedAt: v.printedAt,
        reason: v.reason,
      })),
      approvalHistory: tc.approvalHistory ?? [],
      snapshot: snapshot ?? null,
      createdAt: tc.createdAt,
      updatedAt: tc.updatedAt,
    },

    student: snapshot?.student ?? preview?.student,
    course: snapshot?.course ?? preview?.course,
    result: snapshot?.result ?? preview?.result ?? null,
    resultAvailable: Boolean(snapshot?.result ?? preview?.result),

    academicDetails: snapshot?.academicDetails ?? preview?.academicDetails ?? null,

    academicDetailsAvailable: preview?.academicDetailsAvailable ?? Boolean(snapshot?.student),

    clearanceSummary: snapshot
      ? {
          isEligible: true,
          mandatoryDepartments: snapshot.clearances ?? [],
          incompleteDepartments: [],
          applicationId: tc.clearanceApplicationId,
        }
      : preview?.clearanceSummary,

    clearanceCheckAvailable: true,
    warnings,
  };
}

// -------------------------------------------------------------------
// Update TC draft or rejected TC
// -------------------------------------------------------------------

export async function updateTC(req, id, changes) {
  ensureSuperAdminReadOnly(req);

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    if (![TC_STATUSES.DRAFT, TC_STATUSES.REJECTED].includes(tc.status)) {
      throw ApiError.conflict('Only draft or rejected TCs can be updated');
    }

    const before = tc.toObject();
    const updates = {
      updatedBy: getActorId(req),
    };

    if (changes.reasonForLeaving !== undefined) {
      updates.reasonForLeaving = changes.reasonForLeaving;
    }

    if (changes.conduct !== undefined) {
      updates.conduct = changes.conduct;
    }

    if (changes.lastFeesPaid !== undefined) {
      updates.lastFeesPaid = normalizeYesNo(changes.lastFeesPaid);
    }

    if (changes.lastFeesPaidDate !== undefined) {
      updates.lastFeesPaidDate = changes.lastFeesPaidDate || null;
    }

    if (changes.pendingFees !== undefined) {
      updates.pendingFees = normalizeYesNo(changes.pendingFees);
    }

    if (changes.bookSerial !== undefined) {
      const wasRejected =
        tc.status === TC_STATUSES.REJECTED ||
        (tc.approvalHistory ?? []).some((entry) => entry.action === 'REJECTED');

      if (tc.bookSerial !== null && tc.bookSerial !== undefined && wasRejected) {
        if (changes.bookSerial !== tc.bookSerial) {
          throw ApiError.conflict(
            'Reserved physical TC number must be retained after rejection and cannot be changed',
          );
        }
      } else if (changes.bookSerial !== null) {
        await ensureBookSerialAvailable(req, tc.instituteId, changes.bookSerial, tc._id, session);
        updates.bookSerial = changes.bookSerial;
      } else {
        updates.bookSerial = null;
      }
    }

    try {
      const updatedTc = await TC.findOneAndUpdate(
        {
          ...scoped(req),
          _id: id,
          status: tc.status,
        },
        { $set: updates },
        {
          session,
          returnDocument: 'after',
          runValidators: true,
        },
      );

      if (!updatedTc) {
        throw ApiError.conflict('Only draft or rejected TCs can be updated');
      }

      await audit(req, AUDIT_ACTIONS.UPDATE, 'tc', updatedTc._id, before, updatedTc, session);

      return updatedTc;
    } catch (error) {
      if (error?.code === 11000 && error?.keyPattern?.bookSerial) {
        throw ApiError.conflict(
          `Physical TC number ${changes.bookSerial} is already allocated in this institute`,
        );
      }
      throw error;
    }
  });
}
