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
import { getActorId, findTc, ensureSuperAdminReadOnly } from './tc.helpers.js';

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

  const course = await Course.findOne({
    ...scoped(req),
    _id: student.courseId,
  }).lean();

  const university = student.universityId
    ? await University.findOne({
        ...scoped(req),
        _id: student.universityId,
      })
        .select('name shortCode enrollmentLabel')
        .lean()
    : null;

  const latestApp = await ClearanceApplication.findOne({
    ...scoped(req),
    studentId: student._id,
  })
    .sort({ createdAt: -1 })
    .lean();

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

  return {
    student: {
      _id: student._id,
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

    academicDetails: {
      academicYear: student.academicYear ?? null,
      semester: student.semester ?? null,
      batch: student.batch ?? null,
    },
    academicDetailsAvailable: Boolean(student.academicYear || student.semester || student.batch),

    clearanceSummary,
    clearanceCheckAvailable: true,
  };
}

// -------------------------------------------------------------------
// Create TC draft
// -------------------------------------------------------------------

export async function createTC(req, body) {
  ensureSuperAdminReadOnly(req);

  const { studentId, reasonForLeaving = '', conduct = '' } = body;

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

  try {
    return await withTransaction(async (session) => {
      const [tc] = await TC.create(
        [
          {
            studentId: student._id,
            clearanceApplicationId: eligibility.clearanceApplicationId,
            reasonForLeaving,
            conduct,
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

  await TC.populate(rows, {
    path: 'studentId',
    select: 'name scholarNo enrollmentNo rollNo courseId academicYear semester batch',
    match: scoped(req),
    populate: {
      path: 'courseId',
      select: 'name shortCode branch pattern duration',
      match: scoped(req),
    },
  });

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

  return {
    tc: {
      _id: tc._id,
      studentId: tc.studentId,
      reasonForLeaving: tc.reasonForLeaving,
      conduct: tc.conduct,
      status: tc.status,
      refNo: tc.refNo,
      bookSerial: tc.bookSerial,
      snapshot: snapshot ?? null,
      createdAt: tc.createdAt,
      updatedAt: tc.updatedAt,
    },

    student: snapshot?.student ?? preview?.student,
    course: snapshot?.course ?? preview?.course,

    academicDetails: snapshot?.academicDetails ?? preview?.academicDetails ?? null,

    academicDetailsAvailable: preview?.academicDetailsAvailable ?? false,

    clearanceSummary: snapshot
      ? {
          isEligible: true,
          mandatoryDepartments: snapshot.clearances ?? [],
          incompleteDepartments: [],
          applicationId: tc.clearanceApplicationId,
        }
      : preview?.clearanceSummary,

    clearanceCheckAvailable: true,
  };
}

// -------------------------------------------------------------------
// Update TC draft
// -------------------------------------------------------------------

export async function updateTC(req, id, changes) {
  ensureSuperAdminReadOnly(req);

  return withTransaction(async (session) => {
    const tc = await findTc(req, id, session);

    if (tc.status !== TC_STATUSES.DRAFT) {
      throw ApiError.conflict('Only draft TCs can be updated');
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

    const updatedTc = await TC.findOneAndUpdate(
      {
        ...scoped(req),
        _id: id,
        status: TC_STATUSES.DRAFT,
      },
      { $set: updates },
      {
        session,
        returnDocument: 'after',
        runValidators: true,
      },
    );

    if (!updatedTc) {
      throw ApiError.conflict('Only draft TCs can be updated');
    }

    await audit(req, AUDIT_ACTIONS.UPDATE, 'tc', updatedTc._id, before, updatedTc, session);

    return updatedTc;
  });
}
