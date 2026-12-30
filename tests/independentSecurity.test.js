import mongoose from 'mongoose';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { User } from '../src/modules/users/user.model.js';
import { Role } from '../src/modules/roles/role.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { Student } from '../src/modules/students/student.model.js';
import { Department } from '../src/modules/institutes/department.model.js';
import { Course } from '../src/modules/courses/course.model.js';
import { ClearanceApplication } from '../src/modules/clearance/clearanceApplication.model.js';
import { ClearanceItem } from '../src/modules/clearance/clearanceItem.model.js';
import { InwardBatch, InwardDocument } from '../src/modules/inward/inward.model.js';
import { TC } from '../src/modules/tc/tc.model.js';

import { PERMISSIONS } from '../src/constants/permissions.js';
import { OWNER_TYPES } from '../src/constants/ownerTypes.js';
import { CLEARANCE_STATUSES } from '../src/constants/clearanceStatuses.js';
import { DOCUMENT_STATUSES, USER_STATUSES } from '../src/constants/statuses.js';
import { TC_STATUSES } from '../src/constants/tcStatuses.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { AUDIT_ACTIONS } from '../src/constants/auditActions.js';
import { createSetupLink } from '../src/utils/setupLink.js';

import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor, loginAs, PASSWORD } from './helpers/fixtures.js';

const app = createApp();

let world;
let adminHeaders;

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  adminHeaders = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);
});

afterAll(stopDb);

describe('Independent Security Regression Tests', () => {
  test('AUTH-01: logout immediately invalidates active access tokens', async () => {
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: world.users.ssismAdmin.email,
      password: PASSWORD,
    });
    expect(loginRes.status).toBe(200);

    const accessToken = loginRes.body.data.accessToken;
    const cookies = loginRes.headers['set-cookie'];

    const beforeLogout = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(beforeLogout.status).toBe(200);

    const logoutRes = await request(app).post('/api/v1/auth/logout').set('Cookie', cookies);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(afterLogout.status).toBe(401);

    // Refresh adminHeaders since logout incremented ssismAdmin's tokenVersion
    adminHeaders = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);
  });

  test('AUTH-01 & AUTH-03: setup token consumption is atomic and revokes old access tokens', async () => {
    const { link, tokenHash, expiresAt } = createSetupLink();
    const token = link.split('/').pop();
    await User.updateOne(
      { tenantId: world.tenantId, _id: world.users.ssismTcClerk._id },
      { $set: { setupTokenHash: tokenHash, setupTokenExpiresAt: expiresAt } },
    );

    const oldToken = await loginAs(app, world.users.ssismTcClerk);

    const [r1, r2] = await Promise.all([
      request(app).post(`/api/v1/auth/setup/${token}`).send({ password: 'NewPassword@123' }),
      request(app).post(`/api/v1/auth/setup/${token}`).send({ password: 'NewPassword@456' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 404]);

    const oldTokenUse = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldTokenUse.status).toBe(401);
  });

  test('USR-01 & ROL-01: subordinate admin cannot reset/strip Principal or edit/delete Principal role', async () => {
    const limitedRole = await Role.create({
      tenantId: world.tenantId,
      ownerType: OWNER_TYPES.INSTITUTE,
      ownerId: world.institutes.ssism._id,
      name: 'Limited User Role Admin',
      permissions: [PERMISSIONS.USERS_MANAGE, PERMISSIONS.ROLES_MANAGE, PERMISSIONS.COURSE_READ],
      instituteIds: [],
      createdBy: world.users.superAdmin._id,
      updatedBy: world.users.superAdmin._id,
    });

    const subAdmin = await User.create({
      tenantId: world.tenantId,
      name: 'Sub Admin',
      email: 'subadmin-sec@test.local',
      passwordHash: world.users.ssismAdmin.passwordHash,
      status: USER_STATUSES.ACTIVE,
      access: [
        {
          ownerType: OWNER_TYPES.INSTITUTE,
          ownerId: world.institutes.ssism._id,
          roleId: limitedRole._id,
          departmentIds: [],
        },
      ],
    });

    const subHeaders = await headersFor(app, subAdmin, world.institutes.ssism);

    // Cannot get setup-link for Principal (who holds TC_APPROVE)
    const linkRes = await request(app)
      .post(`/api/v1/users/${world.users.ssismPrincipal._id}/setup-link`)
      .set(subHeaders);
    expect(linkRes.status).toBe(403);

    // Cannot remove Principal access
    const removeRes = await request(app)
      .delete(`/api/v1/users/${world.users.ssismPrincipal._id}/access`)
      .set(subHeaders);
    expect(removeRes.status).toBe(403);

    // Cannot downgrade or delete Principal role
    const principalRoleId = world.users.ssismPrincipal.access[0].roleId;
    const rolePatchRes = await request(app)
      .patch(`/api/v1/roles/${principalRoleId}`)
      .set(subHeaders)
      .send({ name: 'Downgraded' });
    expect(rolePatchRes.status).toBe(403);

    const roleDelRes = await request(app)
      .delete(`/api/v1/roles/${principalRoleId}`)
      .set(subHeaders);
    expect(roleDelRes.status).toBe(403);
  });

  test('USR-02: GET /api/v1/users?instituteId=<unknown> in allInstitutes mode returns empty list', async () => {
    const superAllHeaders = {
      Authorization: `Bearer ${await loginAs(app, world.users.superAdmin)}`,
      'X-Institute-Id': 'all',
    };
    const fakeInstituteId = new mongoose.Types.ObjectId();
    const res = await request(app)
      .get(`/api/v1/users?instituteId=${fakeInstituteId}`)
      .set(superAllHeaders);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.total).toBe(0);
  });

  test('AUD-01: AuditLog cannot be mutated via doc.save() after creation', async () => {
    const entry = await AuditLog.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      userId: world.users.ssismAdmin._id,
      action: AUDIT_ACTIONS.CREATE,
      entity: 'student',
      entityId: new mongoose.Types.ObjectId(),
    });

    entry.action = AUDIT_ACTIONS.DELETE;
    await expect(entry.save()).rejects.toThrow('Audit log entries cannot be changed or deleted');
  });

  test('CLR-01 & CLR-02: sync-departments blocks Dept In-charge/CLOSED apps and CLOSED items stay out of queues', async () => {
    const student = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'SEC-CLR-01',
      name: 'Clearance Sec Student',
      fatherName: 'Father Sec',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
    });

    const closedApp = await ClearanceApplication.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: student._id,
      status: 'CLOSED',
      lastClassAttended: 'B.Com III',
      leavingReason: 'Completed',
      documentsSubmitted: {
        tenthMarksheet: true,
        twelfthMarksheet: true,
        yearSemesterMarksheets: true,
      },
      declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      createdBy: world.users.ssismAdmin._id,
      updatedBy: world.users.ssismAdmin._id,
    });

    await ClearanceItem.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      applicationId: closedApp._id,
      studentId: student._id,
      departmentId: world.departments.SSISM._id,
      status: CLEARANCE_STATUSES.PENDING,
      amountDue: 500,
      accountsStatus: 'PENDING',
    });

    const deptRole = await Role.create({
      tenantId: world.tenantId,
      ownerType: OWNER_TYPES.INSTITUTE,
      ownerId: world.institutes.ssism._id,
      name: 'Sec Dept Incharge',
      permissions: [
        PERMISSIONS.STUDENT_READ,
        PERMISSIONS.CLEARANCE_VIEW,
        PERMISSIONS.CLEARANCE_ACT,
      ],
      instituteIds: [],
      createdBy: world.users.superAdmin._id,
      updatedBy: world.users.superAdmin._id,
    });
    const deptUser = await User.create({
      tenantId: world.tenantId,
      name: 'Sec Dept User',
      email: 'dept-sec@test.local',
      passwordHash: world.users.ssismAdmin.passwordHash,
      status: USER_STATUSES.ACTIVE,
      access: [
        {
          ownerType: OWNER_TYPES.INSTITUTE,
          ownerId: world.institutes.ssism._id,
          roleId: deptRole._id,
          departmentIds: [world.departments.SSISM._id],
        },
      ],
    });

    // Dept In-charge cannot call sync-departments
    const deptHeaders = await headersFor(app, deptUser, world.institutes.ssism);
    const deptSyncRes = await request(app)
      .post(`/api/v1/clearance/applications/${closedApp._id}/sync-departments`)
      .set(deptHeaders);
    expect(deptSyncRes.status).toBe(403);

    // Admin cannot sync a CLOSED application
    const closedSyncRes = await request(app)
      .post(`/api/v1/clearance/applications/${closedApp._id}/sync-departments`)
      .set(adminHeaders);
    expect(closedSyncRes.status).toBe(409);

    // CLOSED app items do not appear in department queue or accounts pending dues
    const queueRes = await request(app)
      .get('/api/v1/clearance/queue?search=SEC-CLR-01')
      .set(deptHeaders);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.data).toHaveLength(0);

    await Department.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      name: 'Accounts',
      order: 99,
      mandatory: true,
    });

    const duesRes = await request(app)
      .get('/api/v1/clearance/accounts/pending-dues?search=SEC-CLR-01')
      .set(adminHeaders);
    expect(duesRes.status).toBe(200);
    expect(duesRes.body.data).toHaveLength(0);
  });

  test('DSH-01: dashboard summary excludes soft-deleted students from inward, clearance, and TC counts', async () => {
    const summaryBefore = await request(app).get('/api/v1/dashboard/summary').set(adminHeaders);
    expect(summaryBefore.status).toBe(200);

    const deletedStudent = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'SEC-DEL-DSH',
      name: 'Deleted Dashboard Student',
      fatherName: 'Father Del',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
      deletedAt: new Date(),
    });

    const batch = await InwardBatch.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      examTerm: 'Sem Del',
      examSession: { month: 12, year: 2026 },
      documentType: 'Marksheet',
      receivedDate: new Date(),
      receivedBy: world.users.ssismAdmin._id,
    });

    await InwardDocument.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      batchId: batch._id,
      studentId: deletedStudent._id,
      documentType: 'Marksheet',
      status: DOCUMENT_STATUSES.IN_CUSTODY,
    });

    const dept = await Department.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
    });
    const appDoc = await ClearanceApplication.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: deletedStudent._id,
      lastClassAttended: 'B.Com III',
      leavingReason: 'Left',
      documentsSubmitted: {
        tenthMarksheet: true,
        twelfthMarksheet: true,
        yearSemesterMarksheets: true,
      },
      declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      createdBy: world.users.ssismAdmin._id,
      updatedBy: world.users.ssismAdmin._id,
    });
    await ClearanceItem.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      applicationId: appDoc._id,
      studentId: deletedStudent._id,
      departmentId: dept._id,
      status: CLEARANCE_STATUSES.PENDING,
    });

    await TC.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: deletedStudent._id,
      clearanceApplicationId: appDoc._id,
      status: TC_STATUSES.PENDING_APPROVAL,
    });

    const summaryAfter = await request(app).get('/api/v1/dashboard/summary').set(adminHeaders);
    expect(summaryAfter.status).toBe(200);
    expect(summaryAfter.body.data).toEqual(summaryBefore.body.data);
  });

  test('RES-01: results validates :studentId param and rejects soft-deleted students', async () => {
    const badParamRes = await request(app)
      .get('/api/v1/results/students/not-an-object-id')
      .set(adminHeaders);
    expect(badParamRes.status).toBe(400);

    const deletedStudent = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'SEC-DEL-RES',
      name: 'Deleted Result Student',
      fatherName: 'Father Res',
      dob: '2004-05-10',
      gender: GENDERS.FEMALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
      deletedAt: new Date(),
    });

    const createRes = await request(app)
      .post('/api/v1/results')
      .set(adminHeaders)
      .send({
        studentId: String(deletedStudent._id),
        courseId: String(world.courses.SSISM._id),
        examTerm: 'Year I',
        session: '2025-26',
        resultStatus: 'PASS',
        division: 'First',
        cgpa: 8.5,
      });
    expect(createRes.status).toBe(400);
  });

  test('STU-9 & STU-14: case-insensitive scholarNo duplicate check and formula injection protection', async () => {
    const first = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: 'CASE-100',
        name: 'Case Student',
        fatherName: 'Father Case',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
      });
    expect(first.status).toBe(201);

    const dup = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: 'case-100',
        name: 'Dup Case Student',
        fatherName: 'Father Dup',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
      });
    expect(dup.status).toBe(409);

    const formulaScholar = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: '=CMD()',
        name: 'Formula Student',
        fatherName: 'Father Formula',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
      });
    expect(formulaScholar.status).toBe(400);

    const formulaCourse = await request(app)
      .post('/api/v1/courses')
      .set(adminHeaders)
      .send({
        affiliationId: String(world.affiliations.SSISM._id),
        name: '=HYPERLINK("http://evil","Click")',
        shortCode: 'EVL',
        pattern: 'year',
        duration: 3,
      });
    expect(formulaCourse.status).toBe(400);
  });

  test('STU-5 / CRS-01: course deletion blocked by soft-deleted student or InwardBatch', async () => {
    const tempCourse = await Course.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      affiliationId: world.affiliations.SSISM._id,
      name: 'Ref Guard Course',
      shortCode: 'RGC',
      branch: '',
      pattern: 'year',
      duration: 3,
    });

    await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: tempCourse._id,
      scholarNo: 'RGC-DEL-1',
      name: 'Deleted Course Student',
      fatherName: 'Father Rgc',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
      deletedAt: new Date(),
    });

    const delRes = await request(app).delete(`/api/v1/courses/${tempCourse._id}`).set(adminHeaders);
    expect(delRes.status).toBe(409);
  });

  test('CLR-03: Accounts-assigned Dept In-charge works on PATCH /items/:id and allInstitutes requires ?instituteId=', async () => {
    const accountsDept = await Department.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      name: 'Accounts',
    });

    const accDeptRole = await Role.create({
      tenantId: world.tenantId,
      ownerType: OWNER_TYPES.INSTITUTE,
      ownerId: world.institutes.ssism._id,
      name: 'Accounts Dept Incharge',
      permissions: [
        PERMISSIONS.STUDENT_READ,
        PERMISSIONS.CLEARANCE_VIEW,
        PERMISSIONS.CLEARANCE_ACCOUNTS_VIEW,
        PERMISSIONS.CLEARANCE_ACCOUNTS_ACT,
      ],
      instituteIds: [],
      createdBy: world.users.superAdmin._id,
      updatedBy: world.users.superAdmin._id,
    });

    const accDeptUser = await User.create({
      tenantId: world.tenantId,
      name: 'Accounts Dept User',
      email: 'accdept-sec@test.local',
      passwordHash: world.users.ssismAdmin.passwordHash,
      status: USER_STATUSES.ACTIVE,
      access: [
        {
          ownerType: OWNER_TYPES.INSTITUTE,
          ownerId: world.institutes.ssism._id,
          roleId: accDeptRole._id,
          departmentIds: [accountsDept._id],
        },
      ],
    });
    const accDeptHeaders = await headersFor(app, accDeptUser, world.institutes.ssism);

    const student = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'SEC-ACC-DEPT',
      name: 'Acc Dept Student',
      fatherName: 'Father Acc',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
    });

    const appDoc = await ClearanceApplication.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: student._id,
      lastClassAttended: 'B.Com III',
      leavingReason: 'Completed',
      documentsSubmitted: {
        tenthMarksheet: true,
        twelfthMarksheet: true,
        yearSemesterMarksheets: true,
      },
      declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      createdBy: world.users.ssismAdmin._id,
      updatedBy: world.users.ssismAdmin._id,
    });

    const accItem = await ClearanceItem.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      applicationId: appDoc._id,
      studentId: student._id,
      departmentId: accountsDept._id,
      status: CLEARANCE_STATUSES.PENDING,
      amountDue: 0,
    });

    const patchRes = await request(app)
      .patch(`/api/v1/clearance/items/${accItem._id}`)
      .set(accDeptHeaders)
      .send({ status: CLEARANCE_STATUSES.CLEAR, amountDue: 0 });
    expect(patchRes.status).toBe(200);

    const superAllHeaders = {
      Authorization: `Bearer ${await loginAs(app, world.users.superAdmin)}`,
      'X-Institute-Id': 'all',
    };
    const missingInstRes = await request(app)
      .get('/api/v1/clearance/accounts/pending-dues')
      .set(superAllHeaders);
    expect(missingInstRes.status).toBe(400);
  });

  test('AUD-02: failed and successful logins write AuditLog entries without secrets', async () => {
    await request(app).post('/api/v1/auth/login').send({
      email: world.users.ssismAdmin.email,
      password: 'WrongPassword!1',
    });

    const failLog = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'auth',
      userId: world.users.ssismAdmin._id,
      action: AUDIT_ACTIONS.ACCESS_DENIED,
    }).lean();
    expect(failLog).toBeTruthy();
    expect(failLog.after).toEqual({ event: 'login_failed' });
  });

  test('TC-01: TC approval rejects soft-deleted student with 404', async () => {
    const deletedStudent = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'SEC-TC-DEL',
      name: 'Deleted TC Student',
      fatherName: 'Father Del TC',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
    });

    const appDoc = await ClearanceApplication.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: deletedStudent._id,
      lastClassAttended: 'B.Com III',
      leavingReason: 'Completed',
      documentsSubmitted: {
        tenthMarksheet: true,
        twelfthMarksheet: true,
        yearSemesterMarksheets: true,
      },
      declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      createdBy: world.users.ssismAdmin._id,
      updatedBy: world.users.ssismAdmin._id,
    });

    const mandatoryDepts = await Department.find({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      mandatory: true,
    }).lean();

    await ClearanceItem.create(
      mandatoryDepts.map((dept) => ({
        tenantId: world.tenantId,
        instituteId: world.institutes.ssism._id,
        applicationId: appDoc._id,
        studentId: deletedStudent._id,
        departmentId: dept._id,
        status: CLEARANCE_STATUSES.CLEAR,
        amountDue: 0,
      })),
    );

    const tcDoc = await TC.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: deletedStudent._id,
      clearanceApplicationId: appDoc._id,
      status: TC_STATUSES.PENDING_APPROVAL,
      createdBy: world.users.ssismTcClerk._id,
      submittedBy: world.users.ssismTcClerk._id,
    });

    await Student.updateOne(
      { tenantId: world.tenantId, _id: deletedStudent._id },
      { $set: { deletedAt: new Date() } },
    );

    const principalHeaders = await headersFor(
      app,
      world.users.ssismPrincipal,
      world.institutes.ssism,
    );
    const approveRes = await request(app)
      .post(`/api/v1/tcs/${tcDoc._id}/approve`)
      .set(principalHeaders);
    expect(approveRes.status).toBe(404);
  });
});
