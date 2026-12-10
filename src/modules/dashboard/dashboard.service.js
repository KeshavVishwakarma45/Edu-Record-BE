import { InwardBatch, InwardDocument } from '../inward/inward.model.js';
import { TC } from '../tc/tc.model.js';
import { ClearanceItem } from '../clearance/clearanceItem.model.js';
import { Institute } from '../institutes/institute.model.js';
import { Student } from '../students/student.model.js';

import { DOCUMENT_STATUSES } from '../../constants/statuses.js';
import { CLEARANCE_STATUSES } from '../../constants/clearanceStatuses.js';
import { TC_STATUSES } from '../../constants/tcStatuses.js';
import { PERMISSIONS } from '../../constants/permissions.js';
import { scoped } from '../../utils/scoped.js';

const hasPermission = (req, ...permissions) =>
  permissions.some((permission) => req.scope.permissions.includes(permission));

const canReadInward = (req) => hasPermission(req, PERMISSIONS.INWARD_READ, PERMISSIONS.REPORT_VIEW);

const canReadClearance = (req) =>
  hasPermission(
    req,
    PERMISSIONS.CLEARANCE_VIEW,
    PERMISSIONS.CLEARANCE_ACT,
    PERMISSIONS.TC_APPLY,
    PERMISSIONS.REPORT_VIEW,
  );

const canReadTc = (req) =>
  hasPermission(
    req,
    PERMISSIONS.TC_READ,
    PERMISSIONS.TC_APPROVE,
    PERMISSIONS.TC_ISSUE,
    PERMISSIONS.REPORT_VIEW,
  );

// DSH-2: Restrict clearance queries to assigned departments when the user has department limits.
const clearanceDepartmentFilter = (req) => {
  const deptIds = req.scope.departmentIds ?? [];
  return deptIds.length > 0 ? { departmentId: { $in: deptIds } } : {};
};

const studentPopulate = (req) => ({
  path: 'studentId',
  select: 'name scholarNo enrollmentNo rollNo courseId',
  match: { ...scoped(req), deletedAt: null },
  populate: {
    path: 'courseId',
    select: 'name shortCode',
    match: scoped(req),
  },
});

const studentDetails = (student) => {
  if (!student) return null;

  const course = student.courseId;

  return {
    id: String(student._id),
    name: student.name,
    scholarNo: student.scholarNo,
    enrollmentNo: student.enrollmentNo,
    rollNo: student.rollNo,
    course: course
      ? {
          id: String(course._id),
          name: course.name,
          shortCode: course.shortCode,
        }
      : null,
  };
};

// --------------------------------------------------
// 1. DASHBOARD SUMMARY
// GET /api/v1/dashboard/summary
// --------------------------------------------------

async function attachInstituteInfo(req, rows) {
  if (!req.scope.allInstitutes || rows.length === 0) return rows;
  const instituteIds = [...new Set(rows.map((r) => r.instituteId).filter(Boolean))];
  if (instituteIds.length === 0) return rows;
  const institutes = await Institute.find({
    tenantId: req.scope.tenantId,
    _id: { $in: instituteIds },
  })
    .select('name shortCode')
    .lean();
  const instMap = new Map(
    institutes.map((i) => [
      String(i._id),
      { id: String(i._id), name: i.name, shortCode: i.shortCode },
    ]),
  );
  return rows.map((row) => ({
    ...row,
    institute: instMap.get(String(row.instituteId)) ?? null,
  }));
}

export async function getSummary(req) {
  const filter = scoped(req);

  const summary = {
    documentsNotReceived: null,
    documentsInCustody: null,
    clearancePending: null,
    tcsAwaitingPrincipalApproval: null,
    approvedTcsNotHandedOver: null,
  };

  const needStudentFilter = canReadInward(req) || canReadClearance(req) || canReadTc(req);
  const activeStudentIds = needStudentFilter
    ? await Student.find({ ...filter, deletedAt: null }).distinct('_id')
    : [];

  const tasks = [];

  if (canReadInward(req)) {
    tasks.push(
      Promise.all([
        InwardDocument.countDocuments({
          ...filter,
          studentId: { $in: activeStudentIds },
          status: DOCUMENT_STATUSES.NOT_RECEIVED,
        }),
        InwardDocument.countDocuments({
          ...filter,
          studentId: { $in: activeStudentIds },
          status: DOCUMENT_STATUSES.IN_CUSTODY,
        }),
      ]).then(([notReceived, inCustody]) => {
        summary.documentsNotReceived = notReceived;
        summary.documentsInCustody = inCustody;
      }),
    );
  }

  if (canReadClearance(req)) {
    tasks.push(
      ClearanceItem.aggregate([
        {
          $match: {
            ...filter,
            studentId: { $in: activeStudentIds },
            ...clearanceDepartmentFilter(req),
            status: {
              $in: [CLEARANCE_STATUSES.PENDING, CLEARANCE_STATUSES.NOT_CLEAR],
            },
          },
        },
        { $group: { _id: '$applicationId' } },
        { $count: 'total' },
      ]).then(([result]) => {
        summary.clearancePending = result?.total ?? 0;
      }),
    );
  }

  if (canReadTc(req)) {
    tasks.push(
      Promise.all([
        TC.countDocuments({
          ...filter,
          studentId: { $in: activeStudentIds },
          status: { $in: [TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED] },
        }),
        TC.countDocuments({
          ...filter,
          studentId: { $in: activeStudentIds },
          status: TC_STATUSES.APPROVED,
        }),
      ]).then(([pendingApproval, approved]) => {
        summary.tcsAwaitingPrincipalApproval = pendingApproval;
        summary.approvedTcsNotHandedOver = approved;
      }),
    );
  }

  await Promise.all(tasks);

  return summary;
}

// --------------------------------------------------
// 2. NEEDS YOUR ATTENTION
// GET /api/v1/dashboard/attention
// --------------------------------------------------

export async function getAttention(req) {
  const filter = scoped(req);
  const limit = Number(req.query.limit || 5);

  // DSH-6: Pre-filter active (non-deleted) students before count/limit/pagination.
  const activeStudentIds = await Student.find({ ...filter, deletedAt: null }).distinct('_id');
  const activeStudentFilter = { studentId: { $in: activeStudentIds } };

  const countTasks = [];
  const fetchTasks = [];

  // TCs waiting for Principal approval
  if (canReadTc(req)) {
    countTasks.push(
      TC.countDocuments({
        ...filter,
        ...activeStudentFilter,
        status: { $in: [TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED] },
      }),
    );

    fetchTasks.push(
      TC.find({
        ...filter,
        ...activeStudentFilter,
        status: { $in: [TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED] },
      })
        .sort({ submittedAt: -1, createdAt: -1 })
        .limit(limit)
        .populate(studentPopulate(req))
        .lean()
        .then((records) =>
          records
            .filter((record) => record.studentId)
            .map((record) => ({
              recordId: String(record._id),
              instituteId: String(record.instituteId),
              type: 'TC_PENDING_APPROVAL',
              title: 'TC waiting for Principal approval',
              description: 'Transfer Certificate is awaiting approval.',
              status: record.status,
              student: studentDetails(record.studentId),
              createdAt: record.submittedAt || record.createdAt,
            })),
        ),
    );
  }

  // Documents not received from university
  if (canReadInward(req)) {
    countTasks.push(
      InwardDocument.countDocuments({
        ...filter,
        ...activeStudentFilter,
        status: DOCUMENT_STATUSES.NOT_RECEIVED,
      }),
    );

    fetchTasks.push(
      InwardDocument.find({
        ...filter,
        ...activeStudentFilter,
        status: DOCUMENT_STATUSES.NOT_RECEIVED,
      })
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(limit)
        .populate(studentPopulate(req))
        .lean()
        .then((records) =>
          records
            .filter((record) => record.studentId)
            .map((record) => ({
              recordId: String(record._id),
              instituteId: String(record.instituteId),
              type: 'DOCUMENT_NOT_RECEIVED',
              title: 'Document not received',
              description:
                record.missingDetails?.otherReason ||
                record.missingDetails?.reason ||
                'Document has not been received from the university.',
              status: record.status,
              documentType: record.documentType,
              student: studentDetails(record.studentId),
              createdAt: record.updatedAt || record.createdAt,
            })),
        ),
    );
  }

  // Clearance applications blocked by pending / not-clear items
  if (canReadClearance(req)) {
    const deptFilter = clearanceDepartmentFilter(req);

    countTasks.push(
      ClearanceItem.aggregate([
        {
          $match: {
            ...filter,
            ...deptFilter,
            ...activeStudentFilter,
            status: {
              $in: [CLEARANCE_STATUSES.PENDING, CLEARANCE_STATUSES.NOT_CLEAR],
            },
          },
        },
        { $group: { _id: '$applicationId' } },
        { $count: 'total' },
      ]).then(([result]) => result?.total ?? 0),
    );

    fetchTasks.push(
      (async () => {
        const blockedApplications = await ClearanceItem.aggregate([
          {
            $match: {
              ...filter,
              ...deptFilter,
              ...activeStudentFilter,
              status: {
                $in: [CLEARANCE_STATUSES.PENDING, CLEARANCE_STATUSES.NOT_CLEAR],
              },
            },
          },
          {
            $group: {
              _id: '$applicationId',
              latestActivity: {
                $max: { $ifNull: ['$updatedAt', '$createdAt'] },
              },
            },
          },
          { $sort: { latestActivity: -1, _id: 1 } },
          { $limit: limit },
        ]);

        const applicationIds = blockedApplications.map((item) => item._id);

        if (applicationIds.length === 0) return [];

        const records = await ClearanceItem.find({
          ...filter,
          ...deptFilter,
          applicationId: { $in: applicationIds },
          status: {
            $in: [CLEARANCE_STATUSES.PENDING, CLEARANCE_STATUSES.NOT_CLEAR],
          },
        })
          .sort({ updatedAt: -1, createdAt: -1 })
          .populate(studentPopulate(req))
          .lean();

        const grouped = new Map();

        for (const record of records) {
          const applicationId = String(record.applicationId);

          if (!record.studentId) continue;

          if (!grouped.has(applicationId)) {
            grouped.set(applicationId, {
              recordId: applicationId,
              instituteId: String(record.instituteId),
              type: 'CLEARANCE_BLOCKED',
              title: 'TC application blocked by clearance',
              description: 'One or more department clearances are incomplete.',
              status: record.status,
              student: studentDetails(record.studentId),
              pendingDepartments: [],
              createdAt: record.updatedAt || record.createdAt,
            });
          }

          const application = grouped.get(applicationId);

          if (record.status === CLEARANCE_STATUSES.NOT_CLEAR) {
            application.status = CLEARANCE_STATUSES.NOT_CLEAR;
          }

          application.pendingDepartments.push({
            departmentId: String(record.departmentId),
            status: record.status,
            remark: record.remark || '',
          });
        }

        return applicationIds.map((id) => grouped.get(String(id))).filter(Boolean);
      })(),
    );
  }

  // Approved TCs not yet handed over
  if (canReadTc(req)) {
    countTasks.push(
      TC.countDocuments({
        ...filter,
        ...activeStudentFilter,
        status: TC_STATUSES.APPROVED,
      }),
    );

    fetchTasks.push(
      TC.find({
        ...filter,
        ...activeStudentFilter,
        status: TC_STATUSES.APPROVED,
      })
        .sort({ approvedAt: -1, createdAt: -1 })
        .limit(limit)
        .populate(studentPopulate(req))
        .lean()
        .then((records) =>
          records
            .filter((record) => record.studentId)
            .map((record) => ({
              recordId: String(record._id),
              instituteId: String(record.instituteId),
              type: 'TC_APPROVED_NOT_HANDED_OVER',
              title: 'Approved TC not handed over',
              description: 'TC is approved and waiting to be issued to the student.',
              status: record.status,
              student: studentDetails(record.studentId),
              createdAt: record.approvedAt || record.createdAt,
            })),
        ),
    );
  }

  const [counts, sections] = await Promise.all([Promise.all(countTasks), Promise.all(fetchTasks)]);

  const total = counts.reduce((sum, count) => sum + count, 0);

  const allItems = sections
    .flat()
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  return {
    items: await attachInstituteInfo(req, allItems.slice(0, limit)),
    total,
    limit,
  };
}

// --------------------------------------------------
// 3. RECENT INWARD BATCHES
// GET /api/v1/dashboard/recent-inward
// --------------------------------------------------

export async function getRecentInwardBatches(req) {
  const filter = scoped(req);
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 10);
  const skip = (page - 1) * limit;

  if (!canReadInward(req)) {
    return {
      rows: [],
      meta: { page, limit, total: 0 },
    };
  }

  const [batches, total] = await Promise.all([
    InwardBatch.find(filter)
      .populate({
        path: 'courseId',
        select: 'name shortCode',
        match: filter,
      })
      .sort({ receivedDate: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),

    InwardBatch.countDocuments(filter),
  ]);

  const batchIds = batches.map((batch) => batch._id);

  const documentCounts = batchIds.length
    ? await InwardDocument.aggregate([
        {
          $match: {
            ...filter,
            batchId: { $in: batchIds },
          },
        },
        {
          $group: {
            _id: '$batchId',
            totalExpected: { $sum: 1 },
            receivedCount: {
              $sum: {
                $cond: [{ $eq: ['$status', DOCUMENT_STATUSES.IN_CUSTODY] }, 1, 0],
              },
            },
            missingCount: {
              $sum: {
                $cond: [{ $eq: ['$status', DOCUMENT_STATUSES.NOT_RECEIVED] }, 1, 0],
              },
            },
          },
        },
      ])
    : [];

  const countMap = new Map(documentCounts.map((item) => [String(item._id), item]));

  const rows = batches.map((batch) => {
    const counts = countMap.get(String(batch._id)) || {};

    return {
      batchId: String(batch._id),
      instituteId: String(batch.instituteId),
      course: batch.courseId
        ? {
            id: String(batch.courseId._id),
            name: batch.courseId.name,
            shortCode: batch.courseId.shortCode,
          }
        : null,
      examTerm: batch.examTerm,
      examSession: batch.examSession,
      documentType: batch.documentType,
      receivedCount: counts.receivedCount || 0,
      totalExpected: counts.totalExpected || 0,
      missingCount: counts.missingCount || 0,
      receivedDate: batch.receivedDate,
      referenceNumber: batch.referenceNumber,
    };
  });

  return {
    rows: await attachInstituteInfo(req, rows),
    meta: { page, limit, total },
  };
}

// --------------------------------------------------
// 4. RECENTLY ISSUED TCs
// GET /api/v1/dashboard/recent-tcs
// --------------------------------------------------

export async function getRecentIssuedTcs(req) {
  const filter = scoped(req);
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 10);
  const skip = (page - 1) * limit;

  if (!canReadTc(req)) {
    return {
      rows: [],
      meta: { page, limit, total: 0 },
    };
  }

  // DSH-6: Exclude soft-deleted students before skip/limit/countDocuments.
  const activeStudentIds = await Student.find({ ...filter, deletedAt: null }).distinct('_id');
  const tcFilter = {
    ...filter,
    studentId: { $in: activeStudentIds },
    status: TC_STATUSES.ISSUED,
  };

  const [records, total] = await Promise.all([
    TC.find(tcFilter)
      .sort({ issuedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate(studentPopulate(req))
      .lean(),

    TC.countDocuments(tcFilter),
  ]);

  const rows = records
    .filter((record) => record.studentId)
    .map((record) => {
      const student = record.studentId;

      return {
        tcId: String(record._id),
        instituteId: String(record.instituteId),
        referenceNumber: record.refNo,
        bookSerial: record.bookSerial,
        studentId: String(student._id),
        studentName: student.name,
        scholarNo: student.scholarNo,
        course: student.courseId
          ? {
              name: student.courseId.name,
              shortCode: student.courseId.shortCode,
            }
          : null,
        issueDate: record.issuedAt,
        collectedBy: record.receivedBy,
      };
    });

  return {
    rows: await attachInstituteInfo(req, rows),
    meta: { page, limit, total },
  };
}
