import { Student } from '../students/student.model.js';
import { Department } from '../institutes/department.model.js';

import { ClearanceApplication } from './clearanceApplication.model.js';
import { ClearanceItem } from './clearanceItem.model.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { TC } from '../tc/tc.model.js';

import {
  CLEARANCE_STATUSES,
  CLEARANCE_DISPLAY_STATUSES,
} from '../../constants/clearanceStatuses.js';
import { STUDENT_STATUSES } from '../../constants/statuses.js';
import { TC_STATUSES, ACTIVE_TC_STATUSES } from '../../constants/tcStatuses.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { PERMISSIONS } from '../../constants/permissions.js';

import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { withTransaction } from '../../utils/transaction.js';
import { audit } from '../../utils/audit.js';
import { searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';

const ENTITY = 'clearance_application';

async function lockTcForClearanceEdit(req, applicationId, session) {
  const scope = scoped(req);

  const approvedTc = await TC.exists({
    ...scope,
    clearanceApplicationId: applicationId,
    status: { $in: [TC_STATUSES.APPROVED, TC_STATUSES.ISSUED] },
  }).session(session);

  if (approvedTc) {
    throw ApiError.conflict('Clearance cannot be changed after its TC has been approved');
  }

  const activeTc = await TC.findOne({
    ...scope,
    clearanceApplicationId: applicationId,
    status: { $in: ACTIVE_TC_STATUSES },
  })
    .select('_id status')
    .session(session);

  if (activeTc) {
    const locked = await TC.findOneAndUpdate(
      { ...scope, _id: activeTc._id, status: activeTc.status },
      { $inc: { clearanceRevision: 1 } },
      { session, returnDocument: 'after' },
    );

    if (!locked) {
      throw ApiError.conflict('TC workflow changed while clearance was being updated');
    }
  }
}

// CLR-01 and CLR-02: Create TC application and department-wise clearance items.
export async function createApplication(req, data) {
  ensureSuperAdminReadOnly(req);

  // CLR-6: Audited scoped lookup before transaction so cross-institute probes log ACCESS_DENIED_RECORD.
  await findScopedOr404(req, Student, data.studentId, 'student');

  try {
    return await withTransaction(async (session) => {
      const scope = scoped(req);

      // Check that the student belongs to the selected institute and is eligible.
      const student = await Student.findOne({
        ...scope,
        _id: data.studentId,
        deletedAt: null,
      })
        .session(session)
        .lean();

      if (!student) {
        throw ApiError.notFound('Student not found in the selected institute');
      }

      if (student.status === STUDENT_STATUSES.TC_ISSUED) {
        throw ApiError.conflict('Transfer Certificate has already been issued for this student');
      }

      // CLR-5: Prevent duplicate open clearance applications, while releasing apps whose TC was rejected/cancelled.
      const existingApps = await ClearanceApplication.find({
        ...scope,
        studentId: student._id,
      })
        .select('_id status')
        .session(session)
        .lean();

      if (existingApps.length > 0) {
        const closedTcApps = await TC.find({
          ...scope,
          clearanceApplicationId: {
            $in: existingApps.map((app) => app._id),
          },
          status: {
            $in: [TC_STATUSES.REJECTED, TC_STATUSES.CANCELLED],
          },
        })
          .distinct('clearanceApplicationId')
          .session(session);

        const closedSet = new Set(closedTcApps.map(String));

        const releasableIds = existingApps
          .filter((app) => app.status !== 'CLOSED' && closedSet.has(String(app._id)))
          .map((app) => app._id);

        if (releasableIds.length > 0) {
          await ClearanceApplication.updateMany(
            {
              ...scope,
              _id: { $in: releasableIds },
            },
            {
              $set: {
                status: 'CLOSED',
                updatedBy: req.user.id,
              },
            },
            { session },
          );
        }

        const hasOpenApp = existingApps.some(
          (app) => app.status !== 'CLOSED' && !closedSet.has(String(app._id)),
        );
        if (hasOpenApp) {
          throw ApiError.conflict(
            'An active clearance application already exists for this student',
          );
        }
      }

      // Get every department configured for this institute.
      const departments = await Department.find(scope)
        .sort({ order: 1, name: 1 })
        .session(session)
        .lean();

      if (departments.length === 0) {
        throw ApiError.conflict(
          'No departments are configured for this institute. Please configure departments first.',
        );
      }

      // Normalize leaving reason: if 'Other', persist the custom reason text as leavingReason
      // so templates and legacy readers always show the actual reason.
      const normalizedReason =
        data.leavingReason === 'Other' && data.leavingReasonOther?.trim()
          ? data.leavingReasonOther.trim()
          : data.leavingReason;

      // Create the TC clearance application.
      const [application] = await ClearanceApplication.create(
        [
          {
            ...data,
            leavingReason: normalizedReason,
            leavingReasonOther:
              data.leavingReason === 'Other' ? data.leavingReasonOther?.trim() || '' : '',
            lastClassAttended: data.lastClassAttended || data.leavingYear || '',
            leavingYear: data.leavingYear || '',
            courseCompletionStatus: data.courseCompletionStatus || null,
            ...scope,
            studentId: student._id,
            status: 'OPEN',
            createdBy: req.user.id,
            updatedBy: req.user.id,
          },
        ],
        { session, ordered: true },
      );

      // Create one PENDING clearance item for every department.
      const itemData = departments.map((department) => ({
        ...scope,
        applicationId: application._id,
        studentId: student._id,
        departmentId: department._id,
        status: CLEARANCE_STATUSES.PENDING,
        remark: '',
        amountDue: 0,
        createdBy: req.user.id,
        updatedBy: req.user.id,
      }));

      const items = await ClearanceItem.create(itemData, {
        session,
        ordered: true,
      });

      // Record the application and generated clearance items in the audit log.
      await audit(
        req,
        AUDIT_ACTIONS.CREATE,
        ENTITY,
        application._id,
        null,
        {
          application: application.toObject(),
          clearanceItems: items.map((item) => item.toObject()),
        },
        session,
      );

      // Record the initial PENDING state for every department item.
      for (const item of items) {
        await audit(req, AUDIT_ACTIONS.CREATE, 'clearance_item', item._id, null, item, session);
      }

      // Return application and department-wise initial status.
      return {
        application: application.toObject(),
        overallStatus: CLEARANCE_STATUSES.PENDING,
        clearanceItems: items.map((item, index) => ({
          ...item.toObject(),
          departmentName: departments[index].name,
        })),
      };
    });
  } catch (error) {
    if (error.code === 11000) {
      throw ApiError.conflict('An active clearance application already exists for this student');
    }
    throw error;
  }
}

// Edit an existing TC clearance application (TC Clerk only, before TC approval/issue).
export async function updateApplication(req, clearanceApplicationId, changes) {
  ensureSuperAdminReadOnly(req);
  ensureNotDepartmentQueueOnly(req);

  await findScopedOr404(req, ClearanceApplication, clearanceApplicationId, ENTITY);

  return withTransaction(async (session) => {
    const scope = scoped(req);

    const application = await ClearanceApplication.findOne({
      ...scope,
      _id: clearanceApplicationId,
    }).session(session);

    if (!application) {
      throw ApiError.notFound('Clearance application not found');
    }

    if (application.status === 'CLOSED') {
      throw ApiError.conflict('Cannot edit a closed clearance application');
    }

    const lockedTc = await TC.exists({
      ...scope,
      clearanceApplicationId: application._id,
      status: {
        $in: [
          TC_STATUSES.PENDING_APPROVAL,
          TC_STATUSES.SUBMITTED,
          TC_STATUSES.APPROVED,
          TC_STATUSES.ISSUED,
        ],
      },
    }).session(session);

    if (lockedTc) {
      throw ApiError.conflict(
        'Cannot edit clearance application while its TC is submitted, approved, or issued',
      );
    }

    const before = application.toObject();
    const updates = {
      updatedBy: req.user.id,
    };

    if (changes.leavingYear !== undefined) {
      updates.leavingYear = changes.leavingYear;
      if (changes.lastClassAttended === undefined) {
        updates.lastClassAttended = changes.leavingYear || application.lastClassAttended;
      }
    }

    if (changes.lastClassAttended !== undefined) {
      updates.lastClassAttended = changes.lastClassAttended;
    }

    if (changes.courseCompletionStatus !== undefined) {
      updates.courseCompletionStatus = changes.courseCompletionStatus || null;
    }

    if (changes.leavingReason !== undefined) {
      if (changes.leavingReason === 'Other') {
        const custom = String(changes.leavingReasonOther ?? '').trim();
        if (!custom) {
          throw ApiError.badRequest('Custom leaving reason is required when Other is selected');
        }
        updates.leavingReason = custom;
        updates.leavingReasonOther = custom;
      } else {
        updates.leavingReason = changes.leavingReason;
        updates.leavingReasonOther = '';
      }
    }

    if (changes.documentsEnclosed !== undefined) {
      updates.documentsEnclosed = changes.documentsEnclosed;
    }

    if (changes.declarations !== undefined) {
      updates.declarations = changes.declarations;
    }

    application.set(updates);
    await application.save({ session });

    // If a draft or rejected TC is linked, keep its reasonForLeaving aligned with the updated application.
    if (updates.leavingReason !== undefined) {
      await TC.updateMany(
        {
          ...scope,
          clearanceApplicationId: application._id,
          status: { $in: [TC_STATUSES.DRAFT, TC_STATUSES.REJECTED] },
        },
        {
          $set: {
            reasonForLeaving: updates.leavingReason,
            updatedBy: req.user.id,
          },
        },
        { session },
      );
    }

    await audit(
      req,
      AUDIT_ACTIONS.UPDATE,
      ENTITY,
      application._id,
      before,
      application.toObject(),
      session,
    );

    return application.toObject();
  });
}

// CLR-02: List clearance applications with student and department-wise status.
export async function listApplications(req) {
  ensureNotDepartmentQueueOnly(req);

  const { search, sort, page, limit, studentId, fromDate, toDate } = req.query;

  const scope = scoped(req);
  const filter = { ...scope };

  if (search) {
    const matchingStudents = await Student.find({
      ...scope,
      ...searchFilter(search, ['name', 'scholarNo', 'rollNo']),
    })
      .select('_id')
      .lean();

    const matchingStudentIds = matchingStudents.map((student) => student._id);

    if (matchingStudentIds.length === 0) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    if (studentId) {
      const studentMatches = matchingStudentIds.some((id) => String(id) === String(studentId));

      if (!studentMatches) {
        return { rows: [], meta: { page, limit, total: 0 } };
      }

      filter.studentId = studentId;
    } else {
      filter.studentId = { $in: matchingStudentIds };
    }
  } else if (studentId) {
    filter.studentId = studentId;
  }

  // Application creation date filters.
  const createdAt = buildDateRange(fromDate, toDate);
  if (createdAt) {
    filter.createdAt = createdAt;
  }

  const { skip } = pageOptions(req.query);

  const [applications, total] = await Promise.all([
    ClearanceApplication.find(filter).sort(sortOption(sort)).skip(skip).limit(limit).lean(),
    ClearanceApplication.countDocuments(filter),
  ]);

  if (applications.length === 0) {
    return { rows: [], meta: { page, limit, total } };
  }

  const applicationIds = applications.map((application) => application._id);
  const studentIds = [...new Set(applications.map((application) => String(application.studentId)))];

  const students = await Student.find({
    ...scope,
    _id: { $in: studentIds },
  })
    .select('name scholarNo rollNo')
    .lean();

  const studentMap = new Map(students.map((student) => [String(student._id), student]));

  const clearanceItems = await ClearanceItem.find({
    ...scope,
    applicationId: { $in: applicationIds },
  })
    .populate({
      path: 'departmentId',
      match: { ...scope },
      select: 'name order mandatory',
    })
    .lean();

  const itemsByApplication = new Map();

  for (const item of clearanceItems) {
    const applicationKey = String(item.applicationId);

    if (!itemsByApplication.has(applicationKey)) {
      itemsByApplication.set(applicationKey, []);
    }

    itemsByApplication.get(applicationKey).push(item);
  }

  const rows = applications.map((application) => {
    const student = studentMap.get(String(application.studentId)) ?? null;
    const items = itemsByApplication.get(String(application._id)) ?? [];
    return {
      ...application,
      student: student
        ? {
            _id: student._id,
            name: student.name,
            scholarNo: student.scholarNo,
            rollNo: student.rollNo,
          }
        : null,
      overallStatus: calculateOverallStatus(items),
      departmentWiseStatus: items.map((item) => ({
        itemId: item._id,
        departmentId: item.departmentId?._id ?? item.departmentId,
        departmentName: item.departmentId?.name ?? 'Unknown department',
        status: item.status,
        remark: item.remark,
        amountDue: item.amountDue,
        statusUpdatedAt: item.statusUpdatedAt,
      })),
    };
  });

  return { rows, meta: { page, limit, total } };
}

function getAssignedDepartmentIds(req) {
  const departmentIds = req.scope.departmentIds ?? [];

  if (departmentIds.length !== 1) {
    throw ApiError.forbidden(
      'Department In-charge must be assigned to exactly one clearance department',
    );
  }

  return departmentIds;
}

function ensureNotDepartmentQueueOnly(req) {
  const departmentIds = req.scope.departmentIds ?? [];
  const permissions = req.scope.permissions ?? [];

  const hasTcAccess =
    permissions.includes(PERMISSIONS.TC_READ) || permissions.includes(PERMISSIONS.TC_APPLY);

  if (departmentIds.length > 0 || !hasTcAccess) {
    throw ApiError.forbidden('Your role cannot access institute-wide clearance records');
  }
}

function ensureSuperAdminReadOnly(req) {
  if (req.user?.isSuperAdmin) {
    throw ApiError.forbidden('Super Admin has view-only access to clearance');
  }
}

// Accounts users can access institute-level Accounts operations.
// Department In-charge users are restricted to their assigned department unless assigned to Accounts.
async function ensureAccountsAccess(
  req,
  requiredPermissions = [PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW, PERMISSIONS.CLEARANCE_ACCOUNTS_ACT],
) {
  const departmentIds = req.scope.departmentIds ?? [];
  const permissions = req.scope.permissions ?? [];

  const hasAccountsPermission = requiredPermissions.some((permission) =>
    permissions.includes(permission),
  );

  if (!hasAccountsPermission) {
    throw ApiError.forbidden('Your role cannot manage institute-level Accounts operations');
  }

  const accountsDepartment = await findAccountsDepartment(req);
  if (!accountsDepartment) {
    throw ApiError.conflict('Accounts department is not configured for this institute');
  }

  if (departmentIds.length > 0) {
    const isAccountsDeptOnly =
      departmentIds.length === 1 && String(departmentIds[0]) === String(accountsDepartment._id);
    if (!isAccountsDeptOnly) {
      throw ApiError.forbidden('Your role cannot manage institute-level Accounts operations');
    }
  }

  return accountsDepartment;
}

const ACCOUNTS_DEPARTMENT_NAME = /^accounts?(?:[\s._-]*(?:department|dept))?[\s.]*$/i;

function isAccountsDepartmentName(name) {
  return ACCOUNTS_DEPARTMENT_NAME.test(String(name ?? '').trim());
}

async function findAccountsDepartment(req) {
  if (req.scope.allInstitutes && !req.query?.instituteId) {
    throw ApiError.badRequest('Select an institute to access Accounts clearance');
  }
  return Department.findOne({
    ...scoped(req),
    name: ACCOUNTS_DEPARTMENT_NAME,
  })
    .select('_id name')
    .lean();
}

function buildDateRange(fromDate, toDate) {
  const range = {};

  if (fromDate) {
    range.$gte = new Date(fromDate);
  }

  if (toDate) {
    const endDate = new Date(toDate);

    if (typeof toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      endDate.setUTCHours(23, 59, 59, 999);
    }

    range.$lte = endDate;
  }

  return Object.keys(range).length ? range : null;
}

async function enrichClearanceItems(req, items) {
  if (items.length === 0) return [];

  const scope = scoped(req);

  const studentIds = [...new Set(items.map((item) => String(item.studentId)))];
  const applicationIds = [...new Set(items.map((item) => String(item.applicationId)))];
  const departmentIds = [...new Set(items.map((item) => String(item.departmentId)))];

  const [students, applications, departments] = await Promise.all([
    Student.find({
      ...scope,
      _id: { $in: studentIds },
    })
      .select('name scholarNo rollNo enrollmentNo')
      .lean(),

    ClearanceApplication.find({
      ...scope,
      _id: { $in: applicationIds },
    })
      .select(
        'lastClassAttended leavingYear courseCompletionStatus leavingReason leavingReasonOther createdAt',
      )
      .lean(),

    Department.find({
      ...scope,
      _id: { $in: departmentIds },
    })
      .select('name order mandatory')
      .lean(),
  ]);

  const studentMap = new Map(students.map((student) => [String(student._id), student]));
  const applicationMap = new Map(
    applications.map((application) => [String(application._id), application]),
  );
  const departmentMap = new Map(
    departments.map((department) => [String(department._id), department]),
  );

  return items.map((item) => {
    const application = applicationMap.get(String(item.applicationId));
    const department = departmentMap.get(String(item.departmentId));

    return {
      ...item,
      student: studentMap.get(String(item.studentId)) ?? null,
      application: application
        ? {
            applicationId: application._id,
            lastClassAttended: application.lastClassAttended,
            leavingYear: application.leavingYear || '',
            courseCompletionStatus: application.courseCompletionStatus || null,
            leavingReason: application.leavingReason,
            leavingReasonOther: application.leavingReasonOther || '',
            applicationDate: application.createdAt,
          }
        : null,
      departmentName: department?.name ?? 'Unknown department',
      departmentOrder: department?.order ?? 0,
    };
  });
}

async function excludeClosedApplicationFilter(scope) {
  const closedAppIds = await ClearanceApplication.find({
    ...scope,
    status: 'CLOSED',
  }).distinct('_id');
  return closedAppIds.length > 0 ? { applicationId: { $nin: closedAppIds } } : {};
}

// CLR-03: Department in-charge sees only their assigned department queue.
export async function listDepartmentQueue(req) {
  const { search, sort, page, limit, status, departmentId, dateFrom, dateTo, fromDate, toDate } =
    req.query;

  const assignedIds = getAssignedDepartmentIds(req);
  const scope = scoped(req);
  const filter = {
    ...scope,
    ...(await excludeClosedApplicationFilter(scope)),
  };

  if (
    departmentId &&
    !assignedIds.some((assignedId) => String(assignedId) === String(departmentId))
  ) {
    throw ApiError.forbidden('You are not assigned to this department');
  }

  filter.departmentId = departmentId || { $in: assignedIds };

  if (status) {
    filter.status = status;
  }

  const dateRange = buildDateRange(dateFrom ?? fromDate, dateTo ?? toDate);

  if (dateRange) {
    filter.createdAt = dateRange;
  }

  if (search) {
    const matchingStudents = await Student.find({
      ...scope,
      ...searchFilter(search, ['name', 'scholarNo', 'rollNo']),
    })
      .select('_id')
      .lean();

    if (matchingStudents.length === 0) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    filter.studentId = {
      $in: matchingStudents.map((student) => student._id),
    };
  }

  const { skip } = pageOptions(req.query);

  const [items, total] = await Promise.all([
    ClearanceItem.find(filter).sort(sortOption(sort)).skip(skip).limit(limit).lean(),
    ClearanceItem.countDocuments(filter),
  ]);

  return {
    rows: await enrichClearanceItems(req, items),
    meta: { page, limit, total },
  };
}

export async function getDepartmentPendingCount(req) {
  const assignedIds = getAssignedDepartmentIds(req);
  const scope = scoped(req);

  const pendingCount = await ClearanceItem.countDocuments({
    ...scope,
    ...(await excludeClosedApplicationFilter(scope)),
    departmentId: { $in: assignedIds },
    status: CLEARANCE_STATUSES.PENDING,
  });

  return { pendingCount };
}

export async function getDepartmentApplicationDetails(req, clearanceApplicationId) {
  const assignedIds = getAssignedDepartmentIds(req);
  const scope = scoped(req);

  const application = await findScopedOr404(
    req,
    ClearanceApplication,
    clearanceApplicationId,
    ENTITY,
  );

  const items = await ClearanceItem.find({
    ...scope,
    applicationId: application._id,
    departmentId: { $in: assignedIds },
  })
    .sort({ createdAt: 1 })
    .lean();

  if (items.length === 0) {
    throw ApiError.notFound('Clearance application not found in your assigned department queue');
  }

  const [student, departments] = await Promise.all([
    Student.findOne({
      ...scope,
      _id: application.studentId,
    })
      .select('name scholarNo rollNo enrollmentNo courseId branch batch status')
      .lean(),

    Department.find({
      ...scope,
      _id: { $in: items.map((item) => item.departmentId) },
    })
      .select('name order mandatory')
      .lean(),
  ]);

  const departmentMap = new Map(
    departments.map((department) => [String(department._id), department]),
  );

  const appObj = application.toObject ? application.toObject() : application;
  const documentsEnclosed = appObj.documentsEnclosed ?? {};

  return {
    application: {
      _id: appObj._id,
      studentId: appObj.studentId,
      lastClassAttended: appObj.lastClassAttended,
      leavingReason: appObj.leavingReason,
      documentsEnclosed,
      submittedDocuments: Object.entries(documentsEnclosed)
        .filter(([, submitted]) => submitted === true)
        .map(([documentName]) => documentName),
      declarations: appObj.declarations ?? {},
      submittedAt: appObj.createdAt,
    },
    student,
    departmentClearances: items.map((item) => {
      const department = departmentMap.get(String(item.departmentId));

      return {
        clearanceItemId: item._id,
        department: department
          ? {
              _id: department._id,
              name: department.name,
              order: department.order,
              mandatory: department.mandatory,
            }
          : null,
        verificationStatus: item.status,
        remarks: item.remark,
        amountDue: item.amountDue,
        verifiedBy: item.statusUpdatedBy,
        verifiedAt: item.statusUpdatedAt,
      };
    }),
  };
}

export async function listDepartmentHistory(req) {
  const assignedIds = getAssignedDepartmentIds(req);
  const { page, limit, studentId, status, dateFrom, dateTo } = req.query;

  const filter = {
    ...scoped(req),
    entity: 'clearance_item',
    action: {
      $in: [AUDIT_ACTIONS.CREATE, AUDIT_ACTIONS.UPDATE],
    },
    'after.departmentId': { $in: assignedIds },
  };

  if (studentId) {
    const student = await Student.findOne({
      ...scoped(req),
      _id: studentId,
    })
      .select('_id')
      .lean();

    if (!student) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    filter['after.studentId'] = student._id;
  }

  if (status) {
    filter['after.status'] = status;
  }

  const dateRange = buildDateRange(dateFrom, dateTo);

  if (dateRange) {
    filter.at = dateRange;
  }

  const skip = (page - 1) * limit;

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate({
        path: 'userId',
        select: 'name email',
        match: { tenantId: req.scope.tenantId },
      })
      .sort({ at: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  const studentIds = [
    ...new Set(
      logs
        .map((log) => log.after?.studentId ?? log.before?.studentId)
        .filter(Boolean)
        .map(String),
    ),
  ];

  const departmentIds = [
    ...new Set(
      logs
        .map((log) => log.after?.departmentId ?? log.before?.departmentId)
        .filter(Boolean)
        .map(String),
    ),
  ];

  const [students, departments] = await Promise.all([
    Student.find({
      ...scoped(req),
      _id: { $in: studentIds },
    })
      .select('name scholarNo rollNo enrollmentNo')
      .lean(),

    Department.find({
      ...scoped(req),
      _id: { $in: departmentIds },
    })
      .select('name')
      .lean(),
  ]);

  const studentMap = new Map(students.map((student) => [String(student._id), student]));
  const departmentMap = new Map(
    departments.map((department) => [String(department._id), department]),
  );

  const rows = logs.map((log) => {
    const previous = log.before ?? null;
    const current = log.after ?? null;
    const studentIdValue = current?.studentId ?? previous?.studentId;
    const departmentIdValue = current?.departmentId ?? previous?.departmentId;
    const actor = log.userId;

    return {
      historyId: log._id,
      clearanceItemId: log.entityId,
      action: log.action,
      student: studentMap.get(String(studentIdValue)) ?? null,
      department: departmentMap.get(String(departmentIdValue)) ?? null,
      previous: previous
        ? {
            status: previous.status ?? null,
            remarks: previous.remark ?? '',
            amountDue: previous.amountDue ?? 0,
          }
        : null,
      current: current
        ? {
            status: current.status ?? null,
            remarks: current.remark ?? '',
            amountDue: current.amountDue ?? 0,
          }
        : null,
      performedBy: actor
        ? {
            id: actor._id,
            name: actor.name,
            email: actor.email,
          }
        : null,
      timestamp: log.at,
    };
  });

  return { rows, meta: { page, limit, total } };
}

// CLR-05: Accounts can view only Accounts Department audit history.
export async function listAccountsHistory(req) {
  const accountsDepartment = await ensureAccountsAccess(req, [PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW]);

  const scope = scoped(req);

  const { page, limit, search, studentId, status, dateFrom, dateTo } = req.query;

  const filter = {
    ...scope,
    entity: 'clearance_item',
    action: {
      $in: [AUDIT_ACTIONS.CREATE, AUDIT_ACTIONS.UPDATE],
    },
    'after.departmentId': accountsDepartment._id,
  };

  let matchingStudents = null;

  if (studentId) {
    const student = await Student.findOne({
      ...scope,
      _id: studentId,
    })
      .select('_id')
      .lean();

    if (!student) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    matchingStudents = [student];
  }

  if (search) {
    const searchedStudents = await Student.find({
      ...scope,
      ...searchFilter(search, ['name', 'scholarNo', 'rollNo']),
    })
      .select('_id')
      .lean();

    if (matchingStudents) {
      const searchedIds = new Set(searchedStudents.map((student) => String(student._id)));
      matchingStudents = matchingStudents.filter((student) => searchedIds.has(String(student._id)));
    } else {
      matchingStudents = searchedStudents;
    }
  }

  if (matchingStudents) {
    if (matchingStudents.length === 0) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    filter['after.studentId'] = {
      $in: matchingStudents.map((student) => student._id),
    };
  }

  if (status) {
    filter['after.status'] = status;
  }

  const dateRange = buildDateRange(dateFrom, dateTo);

  if (dateRange) {
    filter.at = dateRange;
  }

  const { skip } = pageOptions(req.query);

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate({
        path: 'userId',
        select: 'name email',
        match: { tenantId: req.scope.tenantId },
      })
      .sort({ at: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  const studentIds = [
    ...new Set(
      logs
        .map((log) => log.after?.studentId ?? log.before?.studentId)
        .filter(Boolean)
        .map(String),
    ),
  ];

  const departmentIds = [
    ...new Set(
      logs
        .map((log) => log.after?.departmentId ?? log.before?.departmentId)
        .filter(Boolean)
        .map(String),
    ),
  ];

  const [students, departments] = await Promise.all([
    Student.find({
      ...scope,
      _id: { $in: studentIds },
    })
      .select('name scholarNo rollNo enrollmentNo')
      .lean(),

    Department.find({
      ...scope,
      _id: { $in: departmentIds },
    })
      .select('name')
      .lean(),
  ]);

  const studentMap = new Map(students.map((student) => [String(student._id), student]));
  const departmentMap = new Map(
    departments.map((department) => [String(department._id), department]),
  );

  const rows = logs.map((log) => {
    const previous = log.before ?? null;
    const current = log.after ?? null;
    const studentIdValue = current?.studentId ?? previous?.studentId;
    const departmentIdValue = current?.departmentId ?? previous?.departmentId;
    const actor = log.userId;

    return {
      historyId: log._id,
      clearanceItemId: log.entityId,
      action: log.action,
      student: studentMap.get(String(studentIdValue)) ?? null,
      department: departmentMap.get(String(departmentIdValue)) ?? null,
      previous: previous
        ? {
            status: previous.status ?? null,
            remarks: previous.remark ?? '',
            amountDue: previous.amountDue ?? 0,
          }
        : null,
      current: current
        ? {
            status: current.status ?? null,
            remarks: current.remark ?? '',
            amountDue: current.amountDue ?? 0,
          }
        : null,
      performedBy: actor
        ? {
            id: actor._id,
            name: actor.name,
            email: actor.email,
          }
        : null,
      timestamp: log.at,
    };
  });

  return { rows, meta: { page, limit, total } };
}

// CLR-03: Department In-charge updates assigned clearance.
// Accounts updates Accounts Department clearance only.

// CLR-03: Department In-charge updates assigned clearance.
// Accounts updates Accounts Department clearance only.
export async function updateClearanceItem(req, itemId, changes) {
  ensureSuperAdminReadOnly(req);

  const scope = scoped(req);
  const assignedIds = req.scope.departmentIds ?? [];
  const permissions = req.scope.permissions ?? [];

  const hasAccountsAct = permissions.includes(PERMISSIONS.CLEARANCE_ACCOUNTS_ACT);

  let departmentFilter;
  let notFoundMessage;

  if (hasAccountsAct) {
    // Accounts permission must always be restricted to Accounts Department.
    const accountsDepartment = await ensureAccountsAccess(req, [
      PERMISSIONS.CLEARANCE_ACCOUNTS_ACT,
    ]);

    if (
      assignedIds.length > 0 &&
      (assignedIds.length !== 1 || String(assignedIds[0]) !== String(accountsDepartment._id))
    ) {
      throw ApiError.forbidden('Accounts users can only update Accounts Department clearance');
    }

    departmentFilter = accountsDepartment._id;
    notFoundMessage = 'Accounts clearance item not found in this institute';
  } else if (assignedIds.length > 0) {
    const departmentIds = getAssignedDepartmentIds(req);

    const assignedDepartment = await Department.findOne({
      ...scope,
      _id: departmentIds[0],
    })
      .select('name')
      .lean();

    if (!assignedDepartment) {
      throw ApiError.forbidden('Your assigned department is not available');
    }

    const isAccountsDept = isAccountsDepartmentName(assignedDepartment.name);

    if (isAccountsDept) {
      throw ApiError.forbidden('Accounts Department clearance can only be processed by Accounts');
    }

    if (!permissions.includes(PERMISSIONS.CLEARANCE_ACT)) {
      throw ApiError.forbidden('Your role cannot update this department clearance');
    }

    departmentFilter = { $in: departmentIds };
    notFoundMessage = 'Clearance item not found in your assigned department';
  } else {
    throw ApiError.forbidden('Your role cannot update department clearance');
  }

  return withTransaction(async (session) => {
    const item = await ClearanceItem.findOne({
      ...scope,
      _id: itemId,
      departmentId: departmentFilter,
    }).session(session);

    if (!item) {
      await findScopedOr404(req, ClearanceItem, itemId, 'clearance_item');
      throw ApiError.notFound(notFoundMessage);
    }

    await lockTcForClearanceEdit(req, item.applicationId, session);

    const before = item.toObject();

    const nextAmountDue = changes.amountDue !== undefined ? changes.amountDue : item.amountDue;

    const amountIncreased = changes.amountDue !== undefined && nextAmountDue > item.amountDue;

    const shouldResetToNotClear =
      item.status === CLEARANCE_STATUSES.CLEAR && amountIncreased && nextAmountDue > 0;

    const nextStatus = shouldResetToNotClear
      ? CLEARANCE_STATUSES.NOT_CLEAR
      : (changes.status ?? item.status);

    const nextRemark = changes.remark !== undefined ? changes.remark : item.remark;

    if (changes.status === CLEARANCE_STATUSES.CLEAR && nextAmountDue > 0) {
      throw ApiError.badRequest('Cannot mark clearance CLEAR while amountDue is greater than 0');
    }

    if (nextStatus === CLEARANCE_STATUSES.NOT_CLEAR && !nextRemark?.trim()) {
      throw ApiError.badRequest('Remark is required when clearance is NOT_CLEAR');
    }

    if (changes.amountDue !== undefined) {
      item.amountDue = changes.amountDue;
    }
    if (changes.status !== undefined || shouldResetToNotClear) {
      item.status = nextStatus;
      item.remark = nextRemark;
      item.statusUpdatedBy = req.user.id;
      item.statusUpdatedAt = new Date();
    } else if (changes.remark !== undefined) {
      item.remark = changes.remark;
    }

    item.updatedBy = req.user.id;

    await item.save({ session });

    await audit(req, AUDIT_ACTIONS.UPDATE, 'clearance_item', item._id, before, item, session);

    return item;
  });
}

function calculateOverallStatus(items = []) {
  if (!items.length) {
    return CLEARANCE_STATUSES.PENDING;
  }

  if (items.some((item) => item.status === CLEARANCE_STATUSES.NOT_CLEAR)) {
    return CLEARANCE_STATUSES.NOT_CLEAR;
  }

  if (items.some((item) => item.status === CLEARANCE_STATUSES.PENDING)) {
    return CLEARANCE_STATUSES.PENDING;
  }

  if (items.some((item) => Number(item.amountDue ?? 0) > 0)) {
    return CLEARANCE_STATUSES.NOT_CLEAR;
  }

  const allClear = items.every(
    (item) => item.status === CLEARANCE_STATUSES.CLEAR && Number(item.amountDue ?? 0) === 0,
  );

  return allClear ? CLEARANCE_STATUSES.CLEAR : CLEARANCE_STATUSES.PENDING;
}

export async function getStudentClearance(req, studentId) {
  ensureNotDepartmentQueueOnly(req);

  const scope = scoped(req);

  await findScopedOr404(req, Student, studentId, 'student');

  const student = await Student.findOne({
    ...scope,
    _id: studentId,
  })
    .select('name scholarNo rollNo enrollmentNo courseId branch batch status')
    .lean();

  const applications = await ClearanceApplication.find({
    ...scope,
    studentId: student._id,
  })
    .sort({ createdAt: -1 })
    .lean();

  if (applications.length === 0) {
    return { student, applications: [] };
  }

  const items = await ClearanceItem.find({
    ...scope,
    applicationId: {
      $in: applications.map((application) => application._id),
    },
  }).lean();

  const enrichedItems = await enrichClearanceItems(req, items);
  const itemsByApplication = new Map();

  for (const item of enrichedItems) {
    const key = String(item.applicationId);

    if (!itemsByApplication.has(key)) {
      itemsByApplication.set(key, []);
    }

    itemsByApplication.get(key).push(item);
  }

  const result = applications.map((application) => {
    const departmentItems = itemsByApplication.get(String(application._id)) ?? [];

    departmentItems.sort(
      (a, b) =>
        a.departmentOrder - b.departmentOrder || a.departmentName.localeCompare(b.departmentName),
    );

    return {
      ...application,
      overallStatus: calculateOverallStatus(departmentItems),
      departmentWiseStatus: departmentItems.map((item) => ({
        itemId: item._id,
        departmentId: item.departmentId,
        departmentName: item.departmentName,
        status: item.status,
        remark: item.remark,
        amountDue: item.amountDue,
        statusUpdatedBy: item.statusUpdatedBy,
        statusUpdatedAt: item.statusUpdatedAt,
      })),
    };
  });

  return { student, applications: result };
}

// CLR-05: Accounts can view dues for Accounts Department only.
export async function listPendingDues(req) {
  const accountsDepartment = await ensureAccountsAccess(req, [PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW]);

  const scope = scoped(req);

  const { search, sort, page, limit, fromDate, toDate, includeZero, accountsStatus } = req.query;

  const filter = {
    ...scope,
    ...(await excludeClosedApplicationFilter(scope)),
    departmentId: accountsDepartment._id,
    amountDue: includeZero === true || includeZero === 'true' ? { $gte: 0 } : { $gt: 0 },
    ...(accountsStatus
      ? { accountsStatus }
      : includeZero === true || includeZero === 'true'
        ? {}
        : { accountsStatus: 'PENDING' }),
  };

  const dateRange = buildDateRange(fromDate, toDate);

  if (dateRange) {
    filter.createdAt = dateRange;
  }

  if (search) {
    const matchingStudents = await Student.find({
      ...scope,
      ...searchFilter(search, ['name', 'scholarNo', 'rollNo']),
    })
      .select('_id')
      .lean();

    if (matchingStudents.length === 0) {
      return { rows: [], meta: { page, limit, total: 0 } };
    }

    filter.studentId = {
      $in: matchingStudents.map((student) => student._id),
    };
  }

  const { skip } = pageOptions(req.query);

  const [items, total] = await Promise.all([
    ClearanceItem.find(filter).sort(sortOption(sort)).skip(skip).limit(limit).lean(),

    ClearanceItem.countDocuments(filter),
  ]);

  const rows = await enrichClearanceItems(req, items);

  return {
    rows,
    meta: { page, limit, total },
  };
}

// CLR-05: Count outstanding dues for Accounts Department only.
export async function getAccountsPendingCount(req) {
  const accountsDepartment = await ensureAccountsAccess(req, [PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW]);

  const scope = scoped(req);

  const pendingCount = await ClearanceItem.countDocuments({
    ...scope,
    ...(await excludeClosedApplicationFilter(scope)),
    departmentId: accountsDepartment._id,
    amountDue: { $gt: 0 },
    accountsStatus: 'PENDING',
  });

  return { pendingCount };
}

// CLR-05: Accounts verifies and updates dues for Accounts Department only.
export async function updateClearanceDues(req, itemId, changes) {
  ensureSuperAdminReadOnly(req);

  const accountsDepartment = await ensureAccountsAccess(req, [PERMISSIONS.CLEARANCE_ACCOUNTS_ACT]);

  const scope = scoped(req);

  return withTransaction(async (session) => {
    const item = await ClearanceItem.findOne({
      ...scope,
      _id: itemId,
      departmentId: accountsDepartment._id,
    }).session(session);

    if (!item) {
      await findScopedOr404(req, ClearanceItem, itemId, 'clearance item');

      throw ApiError.notFound('Accounts clearance item not found in this institute');
    }

    await lockTcForClearanceEdit(req, item.applicationId, session);

    const before = item.toObject();

    item.amountDue = changes.amountDue;

    if (changes.remark !== undefined) {
      item.accountsRemark = changes.remark;
    }

    item.accountsStatus = changes.amountDue > 0 ? 'VERIFIED' : 'PENDING';

    item.accountsUpdatedBy = req.user.id;
    item.accountsUpdatedAt = new Date();

    if (changes.amountDue > 0 && item.status === CLEARANCE_STATUSES.CLEAR) {
      item.status = CLEARANCE_STATUSES.NOT_CLEAR;

      if (!item.remark?.trim()) {
        item.remark = 'Outstanding dues pending';
      }

      item.statusUpdatedBy = req.user.id;
      item.statusUpdatedAt = new Date();
    }

    item.updatedBy = req.user.id;

    await item.save({ session });

    await audit(req, AUDIT_ACTIONS.UPDATE, 'clearance_item', item._id, before, item, session);

    return item;
  });
}

// CLR-4: Authorized write workflow to add missing mandatory department items to an open application.
export async function syncApplicationDepartments(req, clearanceApplicationId) {
  ensureSuperAdminReadOnly(req);
  ensureNotDepartmentQueueOnly(req);

  return withTransaction(async (session) => {
    const scope = scoped(req);

    const application = await ClearanceApplication.findOne({
      ...scope,
      _id: clearanceApplicationId,
    })
      .session(session)
      .lean();

    if (!application) {
      await findScopedOr404(req, ClearanceApplication, clearanceApplicationId, ENTITY);
      throw ApiError.notFound('Clearance application not found');
    }

    if (application.status === 'CLOSED') {
      throw ApiError.conflict('Cannot sync departments for a closed clearance application');
    }

    await lockTcForClearanceEdit(req, application._id, session);

    const mandatoryDepartments = await Department.find({
      ...scope,
      mandatory: true,
    })
      .select('name order')
      .sort({ order: 1, name: 1 })
      .session(session)
      .lean();

    const existingItems = await ClearanceItem.find({
      ...scope,
      applicationId: application._id,
    })
      .select('departmentId')
      .session(session)
      .lean();

    const existingDeptIds = new Set(existingItems.map((item) => String(item.departmentId)));
    const missing = mandatoryDepartments.filter(
      (department) => !existingDeptIds.has(String(department._id)),
    );

    if (missing.length === 0) {
      return { addedCount: 0, addedItems: [] };
    }

    const createdItems = await ClearanceItem.create(
      missing.map((department) => ({
        ...scope,
        applicationId: application._id,
        studentId: application.studentId,
        departmentId: department._id,
        status: CLEARANCE_STATUSES.PENDING,
        remark: '',
        amountDue: 0,
        createdBy: req.user.id,
        updatedBy: req.user.id,
      })),
      { session, ordered: true },
    );

    for (const item of createdItems) {
      await audit(req, AUDIT_ACTIONS.CREATE, 'clearance_item', item._id, null, item, session);
    }

    return {
      addedCount: createdItems.length,
      addedItems: createdItems.map((item) => item.toObject()),
    };
  });
}

/**
 * Verify mandatory department clearances (and zero dues across all departments) before TC submission.
 * Strictly read-only (never writes to DB during GET requests).
 */
export async function validateMandatoryClearances(req, studentId, applicationId, session = null) {
  const scope = scoped(req);

  if (!session) {
    await findScopedOr404(req, Student, studentId, 'student');
    await findScopedOr404(req, ClearanceApplication, applicationId, ENTITY);
  }

  const studentExists = await Student.exists({
    ...scope,
    _id: studentId,
  }).session(session);

  if (!studentExists) {
    throw ApiError.notFound('Student not found in the selected institute');
  }

  const application = await ClearanceApplication.findOne({
    ...scope,
    _id: applicationId,
    studentId,
  })
    .select('_id studentId')
    .session(session)
    .lean();

  if (!application) {
    throw ApiError.notFound('Clearance application not found for this student');
  }

  // Mandatory departments plus any department with outstanding dues (CLR-1).
  const [departments, allItems] = await Promise.all([
    Department.find({
      ...scope,
      mandatory: true,
    })
      .select('name order')
      .sort({ order: 1, name: 1 })
      .session(session)
      .lean(),
    ClearanceItem.find({
      ...scope,
      applicationId: application._id,
      studentId,
    })
      .select('departmentId status remark amountDue statusUpdatedAt')
      .session(session)
      .lean(),
  ]);

  const itemMap = new Map(allItems.map((item) => [String(item.departmentId), item]));
  const mandatoryDeptIdSet = new Set(departments.map((department) => String(department._id)));

  const mandatoryDepartments = departments.map((department) => {
    const item = itemMap.get(String(department._id));

    return {
      departmentId: department._id,
      departmentName: department.name,
      status: item?.status ?? CLEARANCE_DISPLAY_STATUSES.MISSING,
      remark: item?.remark ?? '',
      amountDue: item?.amountDue ?? 0,
      isClear: item?.status === CLEARANCE_STATUSES.CLEAR && (item?.amountDue ?? 0) === 0,
    };
  });

  // Check non-mandatory departments for any outstanding dues (CLR-1).
  const duesBlockingItems = allItems.filter(
    (item) => !mandatoryDeptIdSet.has(String(item.departmentId)) && (item.amountDue ?? 0) > 0,
  );

  let duesDepartments = [];
  if (duesBlockingItems.length > 0) {
    const extraDepts = await Department.find({
      ...scope,
      _id: { $in: duesBlockingItems.map((item) => item.departmentId) },
    })
      .select('name')
      .session(session)
      .lean();
    const extraDeptMap = new Map(
      extraDepts.map((department) => [String(department._id), department.name]),
    );
    duesDepartments = duesBlockingItems.map((item) => ({
      departmentId: item.departmentId,
      departmentName: extraDeptMap.get(String(item.departmentId)) ?? 'Department',
      status: item.status,
      remark: item.remark ?? '',
      amountDue: item.amountDue,
      isClear: false,
    }));
  }

  const incompleteDepartments = [
    ...mandatoryDepartments.filter((department) => !department.isClear),
    ...duesDepartments,
  ];

  return {
    isEligibleForTCSubmission: incompleteDepartments.length === 0,
    studentId,
    clearanceApplicationId: application._id,
    mandatoryDepartmentCount: mandatoryDepartments.length,
    clearedMandatoryDepartmentCount: mandatoryDepartments.filter((department) => department.isClear)
      .length,
    mandatoryDepartments,
    incompleteDepartments,
  };
}
