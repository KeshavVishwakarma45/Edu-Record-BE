import { jest } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../src/app.js';

import { Student } from '../src/modules/students/student.model.js';
import { ClearanceItem } from '../src/modules/clearance/clearanceItem.model.js';
import { TC } from '../src/modules/tc/tc.model.js';
import { TcSeries } from '../src/modules/tc/tcSeries.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { File } from '../src/modules/files/file.model.js';
import { remove as removeStoredFile, save } from '../src/utils/storage.js';
import { closePdfBrowser } from '../src/modules/tc/tc.pdf.service.js';
import { Institute } from '../src/modules/institutes/institute.model.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { CLEARANCE_STATUSES } from '../src/constants/clearanceStatuses.js';
import { AUDIT_ACTIONS } from '../src/constants/auditActions.js';

import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor } from './helpers/fixtures.js';

const app = createApp();
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

let world;
let tcClerkHeaders;
let ssecTcClerkHeaders;
let ssismAdminHeaders;
let ssismPrincipalHeaders;
let ssismSuperAdminHeaders;
let ssismStudent;
let ssecStudent;

const applicationBody = {
  lastClassAttended: 'BCA 3rd Year',
  leavingReason: 'Course Completed',
  documentsEnclosed: {
    tenthMarksheet: true,
    twelfthMarksheet: true,
    yearSemesterMarksheets: true,
  },
  declarations: {
    feesPaid: true,
    duesCleared: true,
    booksReturned: true,
  },
};

async function createStudent(instituteCode, scholarNo) {
  const institute = world.institutes[instituteCode.toLowerCase() === 'ssism' ? 'ssism' : 'ssec'];

  return Student.create({
    tenantId: world.tenantId,
    instituteId: institute._id,
    universityId: world.affiliations[instituteCode].universityId,
    scholarNo,
    name: `${instituteCode} Student ${scholarNo}`,
    fatherName: 'Father Name',
    motherName: 'Mother Name',
    dob: new Date('2004-06-15'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
    courseId: world.courses[instituteCode]._id,
  });
}

beforeAll(async () => {
  await startDb();
  await TC.init();
  world = await createWorld();

  tcClerkHeaders = await headersFor(app, world.users.ssismTcClerk, world.institutes.ssism);
  ssecTcClerkHeaders = await headersFor(app, world.users.ssecTcClerk, world.institutes.ssec);
  ssismAdminHeaders = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);
  ssismPrincipalHeaders = await headersFor(app, world.users.ssismPrincipal, world.institutes.ssism);
  ssismSuperAdminHeaders = await headersFor(app, world.users.superAdmin, world.institutes.ssism);

  ssismStudent = await createStudent('SSISM', 'TC-STU-001');
  ssecStudent = await createStudent('SSEC', 'TC-STU-002');
});

afterAll(async () => {
  if (world) {
    const files = await File.find({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
    });
    for (const file of files) await removeStoredFile(file);
  }
  await closePdfBrowser();
  await stopDb();
});

// -------------------------------------------------------------------
// 1. POST /api/v1/tcs — Creation of TC draft with clearance checks
// -------------------------------------------------------------------

describe('POST /api/v1/tcs', () => {
  test('rejects TC creation if student has no clearance application', async () => {
    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(ssismStudent._id),
        reasonForLeaving: 'Higher Studies',
        conduct: 'Good',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toMatch(/mandatory clearances/i);
  });

  test('rejects TC creation if mandatory departments are not clear', async () => {
    const appRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({
        ...applicationBody,
        studentId: String(ssismStudent._id),
      });

    expect(appRes.status).toBe(201);

    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(ssismStudent._id),
        reasonForLeaving: 'Course Completed',
        conduct: 'Satisfactory',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toMatch(/mandatory clearances/i);
  });

  test('successfully creates a TC draft when mandatory clearances are Clear', async () => {
    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: ssismStudent._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(ssismStudent._id),
        reasonForLeaving: 'Course Completed',
        conduct: 'Excellent',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      studentId: String(ssismStudent._id),
      reasonForLeaving: 'Course Completed',
      conduct: 'Excellent',
      status: 'draft',
    });

    const savedTC = await TC.findOne({
      tenantId: world.tenantId,
      _id: res.body.data._id,
    }).lean();

    expect(savedTC).not.toBeNull();
    expect(savedTC.status).toBe('draft');
    expect(String(savedTC.tenantId)).toBe(String(world.tenantId));
    expect(String(savedTC.instituteId)).toBe(String(world.institutes.ssism._id));

    const auditLog = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'tc',
      entityId: savedTC._id,
      action: AUDIT_ACTIONS.CREATE,
    }).lean();

    expect(auditLog).not.toBeNull();
  });

  test('rejects duplicate TC creation if an active TC draft already exists', async () => {
    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(ssismStudent._id),
        reasonForLeaving: 'Duplicate Attempt',
        conduct: 'Good',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toMatch(/already exists/i);
  });

  test('rejects TC creation for a student from another institute', async () => {
    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(ssecStudent._id),
        reasonForLeaving: 'Cross-institute test',
        conduct: 'Good',
      });

    expect(res.status).toBe(404);
  });

  test('rejects TC creation if student is soft-deleted', async () => {
    const deletedStudent = await createStudent('SSISM', 'TC-DEL-001');

    await Student.findOneAndUpdate(
      { tenantId: world.tenantId, _id: deletedStudent._id },
      { deletedAt: new Date() },
    );

    const res = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(deletedStudent._id),
        reasonForLeaving: 'Leaving',
        conduct: 'Good',
      });

    expect(res.status).toBe(404);
  });
});

// -------------------------------------------------------------------
// 2. GET /api/v1/tcs/:id — Retrieval by valid TC ID
// -------------------------------------------------------------------

describe('GET /api/v1/tcs/:id', () => {
  let createdTcId;

  beforeAll(async () => {
    const existing = await TC.findOne({
      tenantId: world.tenantId,
      studentId: ssismStudent._id,
    }).lean();

    createdTcId = String(existing._id);
  });

  test('successfully retrieves TC details using valid TC ID', async () => {
    const res = await request(app).get(`/api/v1/tcs/${createdTcId}`).set(tcClerkHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const { tc, student, course, clearanceSummary } = res.body.data;

    expect(tc).toMatchObject({
      _id: createdTcId,
      studentId: String(ssismStudent._id),
      status: 'draft',
      reasonForLeaving: 'Course Completed',
      conduct: 'Excellent',
    });

    expect(student).toMatchObject({
      _id: String(ssismStudent._id),
      scholarNo: ssismStudent.scholarNo,
      name: ssismStudent.name,
    });

    expect(student.university).toHaveProperty('enrollmentLabel');

    expect(course).toMatchObject({
      shortCode: 'BCA',
    });

    expect(clearanceSummary).not.toBeNull();
    expect(clearanceSummary.isEligible).toBe(true);
  });

  test('returns 404 when retrieving TC from another institute scope', async () => {
    const res = await request(app).get(`/api/v1/tcs/${createdTcId}`).set(ssecTcClerkHeaders);

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);

    const accessDenied = await AuditLog.findOne({
      tenantId: world.tenantId,
      action: AUDIT_ACTIONS.ACCESS_DENIED_RECORD,
      entityId: createdTcId,
    }).lean();

    expect(accessDenied).not.toBeNull();
  });

  test('returns 404 for a non-existent TC ID', async () => {
    const fakeId = '507f1f77bcf86cd799439011';
    const res = await request(app).get(`/api/v1/tcs/${fakeId}`).set(tcClerkHeaders);

    expect(res.status).toBe(404);
  });

  test('returns 400 for an invalid ObjectId format', async () => {
    const res = await request(app).get('/api/v1/tcs/not-a-valid-id').set(tcClerkHeaders);

    expect(res.status).toBe(400);
  });

  test('returns student.university as null when student.universityId is null', async () => {
    const nullUnivStudent = await createStudent('SSISM', 'TC-NULL-UNIV-001');
    await Student.updateOne(
      { tenantId: world.tenantId, _id: nullUnivStudent._id },
      { $set: { universityId: null } },
    );

    await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({ ...applicationBody, studentId: String(nullUnivStudent._id) })
      .expect(201);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: nullUnivStudent._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(nullUnivStudent._id),
        reasonForLeaving: 'Course Completed',
        conduct: 'Good',
      })
      .expect(201);

    const res = await request(app)
      .get(`/api/v1/tcs/${createRes.body.data._id}`)
      .set(tcClerkHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.student.university).toBeNull();
  });
});

// -------------------------------------------------------------------
// 3. PATCH /api/v1/tcs/:id — Draft update functionality
// -------------------------------------------------------------------

describe('PATCH /api/v1/tcs/:id', () => {
  let createdTcId;

  beforeAll(async () => {
    const existing = await TC.findOne({
      tenantId: world.tenantId,
      studentId: ssismStudent._id,
    }).lean();

    createdTcId = String(existing._id);
  });

  test('successfully updates draft fields reasonForLeaving and conduct', async () => {
    const res = await request(app).patch(`/api/v1/tcs/${createdTcId}`).set(tcClerkHeaders).send({
      reasonForLeaving: 'Family Relocation',
      conduct: 'Very Good',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      _id: createdTcId,
      reasonForLeaving: 'Family Relocation',
      conduct: 'Very Good',
      status: 'draft',
    });

    const updated = await TC.findOne({
      tenantId: world.tenantId,
      _id: createdTcId,
    }).lean();

    expect(updated.reasonForLeaving).toBe('Family Relocation');
    expect(updated.conduct).toBe('Very Good');

    const updateAudit = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'tc',
      entityId: createdTcId,
      action: AUDIT_ACTIONS.UPDATE,
    }).lean();

    expect(updateAudit).not.toBeNull();
  });

  test('rejects update if TC status is not draft', async () => {
    await TC.findOneAndUpdate(
      { tenantId: world.tenantId, _id: createdTcId },
      { status: 'approved' },
    );

    const res = await request(app).patch(`/api/v1/tcs/${createdTcId}`).set(tcClerkHeaders).send({
      reasonForLeaving: 'Attempting to edit approved TC',
    });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toMatch(/only draft/i);

    await TC.findOneAndUpdate({ tenantId: world.tenantId, _id: createdTcId }, { status: 'draft' });
  });

  test('rejects update from another institute scope with 404', async () => {
    const res = await request(app)
      .patch(`/api/v1/tcs/${createdTcId}`)
      .set(ssecTcClerkHeaders)
      .send({
        conduct: 'Hacked',
      });

    expect(res.status).toBe(404);
  });

  test('rejects update with empty payload (min 1 field required)', async () => {
    const res = await request(app).patch(`/api/v1/tcs/${createdTcId}`).set(tcClerkHeaders).send({});

    expect(res.status).toBe(400);
  });
});

// -------------------------------------------------------------------
// 4. TC workflow safety: setup, separation of duties and cancellation
// -------------------------------------------------------------------

describe('TC workflow safety', () => {
  test('defines scoped unique indexes for both official TC numbers', () => {
    const indexes = TC.schema.indexes();

    expect(
      indexes.some(
        ([keys, options]) =>
          keys.refNo === 1 &&
          keys.tenantId === 1 &&
          keys.instituteId === 1 &&
          options.unique === true,
      ),
    ).toBe(true);

    expect(
      indexes.some(
        ([keys, options]) =>
          keys.bookSerial === 1 &&
          keys.tenantId === 1 &&
          keys.instituteId === 1 &&
          options.unique === true,
      ),
    ).toBe(true);

    expect(
      indexes.some(
        ([keys, options]) =>
          keys.studentId === 1 &&
          keys.tenantId === 1 &&
          keys.instituteId === 1 &&
          options.unique === true &&
          options.partialFilterExpression?.$or?.some(
            (condition) => condition.status === 'pending_approval',
          ),
      ),
    ).toBe(true);
  });

  test('configures number series and prevents the drafter from approving their own TC', async () => {
    const refSeries = await request(app)
      .post('/api/v1/tcs/series')
      .set(ssismAdminHeaders)
      .send({ kind: 'ref', courseShortCode: 'BCA', year: null, nextNumber: 1 });

    expect(refSeries.status).toBe(201);

    const serialSeries = await request(app)
      .post('/api/v1/tcs/series')
      .set(ssismAdminHeaders)
      .send({ kind: 'serial', year: null, nextNumber: 1 });

    expect(serialSeries.status).toBe(201);

    const duplicateSeries = await request(app)
      .post('/api/v1/tcs/series')
      .set(ssismAdminHeaders)
      .send({ kind: 'serial', year: null, nextNumber: 99 });

    expect(duplicateSeries.status).toBe(409);

    const student = await createStudent('SSISM', 'TC-SOD-001');

    const clearanceRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(ssismAdminHeaders)
      .send({ ...applicationBody, studentId: String(student._id) });

    expect(clearanceRes.status).toBe(201);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: student._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(ssismAdminHeaders)
      .send({
        studentId: String(student._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
      });

    expect(createRes.status).toBe(201);

    const tcId = createRes.body.data._id;

    const submitRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/submit`)
      .set(ssismAdminHeaders)
      .send({});

    expect(submitRes.status).toBe(200);

    const selfApprove = await request(app)
      .post(`/api/v1/tcs/${tcId}/approve`)
      .set(ssismAdminHeaders)
      .send({});

    expect(selfApprove.status).toBe(403);

    const principalApprove = await request(app)
      .post(`/api/v1/tcs/${tcId}/approve`)
      .set(ssismPrincipalHeaders)
      .send({});

    expect(principalApprove.status).toBe(200);
    expect(principalApprove.body.data.status).toBe('approved');

    const issueRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/issue`)
      .set(ssismAdminHeaders)
      .field('receivedBy', 'Student / Guardian')
      .attach('handoverPhoto', PNG, { filename: 'handover.png', contentType: 'image/png' })
      .attach('receiverSignature', PNG, { filename: 'signature.png', contentType: 'image/png' });

    expect(issueRes.status).toBe(200);
    expect(issueRes.body.data.tc.status).toBe('issued');
    expect(issueRes.body.data.student.status).toBe('TC issued');

    const historyRes = await request(app)
      .get(`/api/v1/tcs/${tcId}/history`)
      .set(ssismPrincipalHeaders);

    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.some((entry) => entry.action === AUDIT_ACTIONS.TC_ISSUED)).toBe(
      true,
    );

    const cancelRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/cancel`)
      .set(ssismPrincipalHeaders)
      .send({ cancellationReason: 'Correction required on certificate' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');
    expect(cancelRes.body.data.refNo).toBe(principalApprove.body.data.refNo);
    expect(cancelRes.body.data.bookSerial).toBe(principalApprove.body.data.bookSerial);

    const restoredStudent = await Student.findOne({
      tenantId: world.tenantId,
      _id: student._id,
    }).lean();

    expect(restoredStudent.status).toBe('Studying');
    expect(restoredStudent.tcRefNo).toBeNull();
    expect(restoredStudent.tcBookSerial).toBeNull();
  });

  test('Principal can reject a submitted TC with a recorded reason', async () => {
    const student = await createStudent('SSISM', 'TC-REJECT-001');

    const clearanceRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(ssismAdminHeaders)
      .send({ ...applicationBody, studentId: String(student._id) });

    expect(clearanceRes.status).toBe(201);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: student._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(ssismAdminHeaders)
      .send({
        studentId: String(student._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
      });

    expect(createRes.status).toBe(201);

    const tcId = createRes.body.data._id;

    const submitRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/submit`)
      .set(ssismAdminHeaders)
      .send({});

    expect(submitRes.status).toBe(200);

    const rejectRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/reject`)
      .set(ssismPrincipalHeaders)
      .send({ rejectionReason: 'Please correct the student details' });

    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('rejected');
    expect(rejectRes.body.data.rejectionReason).toBe('Please correct the student details');
  });

  test('manual student status endpoint validates its student id parameter', async () => {
    const invalidId = await request(app)
      .patch('/api/v1/students/not-an-object-id/status')
      .set(ssismAdminHeaders)
      .send({ status: 'Studying' });

    expect(invalidId.status).toBe(400);
  });

  test('manual student status endpoint cannot set TC issued or change an issued student back', async () => {
    const directSet = await request(app)
      .patch(`/api/v1/students/${ssismStudent._id}/status`)
      .set(ssismAdminHeaders)
      .send({ status: 'TC issued' });

    expect(directSet.status).toBe(400);

    await Student.updateOne(
      { tenantId: world.tenantId, _id: ssismStudent._id },
      { $set: { status: 'TC issued' } },
    );

    const undo = await request(app)
      .patch(`/api/v1/students/${ssismStudent._id}/status`)
      .set(ssismAdminHeaders)
      .send({ status: 'Studying' });

    expect(undo.status).toBe(409);

    await Student.updateOne(
      { tenantId: world.tenantId, _id: ssismStudent._id },
      { $set: { status: 'Studying' } },
    );
  });

  test('parallel draft requests create only one active TC for a student', async () => {
    const student = await createStudent('SSISM', 'TC-RACE-DRAFT-001');

    const clearanceRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(ssismAdminHeaders)
      .send({ ...applicationBody, studentId: String(student._id) });

    expect(clearanceRes.status).toBe(201);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: student._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createDraft = () =>
      request(app)
        .post('/api/v1/tcs')
        .set(ssismAdminHeaders)
        .send({ studentId: String(student._id), reasonForLeaving: 'Completed', conduct: 'Good' });

    const responses = await Promise.all([createDraft(), createDraft()]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);

    expect(
      await TC.countDocuments({
        tenantId: world.tenantId,
        instituteId: world.institutes.ssism._id,
        studentId: student._id,
        status: { $in: ['draft', 'submitted', 'pending_approval', 'approved'] },
      }),
    ).toBe(1);
  });

  test('approval rechecks clearance and the approved detail stays on its snapshot', async () => {
    // Reuse existing series if an earlier test has already configured them.
    const refSeries = await request(app).post('/api/v1/tcs/series').set(ssismAdminHeaders).send({
      kind: 'ref',
      courseShortCode: 'BCA',
      year: null,
      nextNumber: 1,
    });

    if (refSeries.status === 409) {
      expect(refSeries.body.success).toBe(false);
      expect(refSeries.body.error.message).toBe('This TC number series is already configured');
    } else {
      expect(refSeries.status).toBe(201);
    }

    const serialSeries = await request(app).post('/api/v1/tcs/series').set(ssismAdminHeaders).send({
      kind: 'serial',
      year: null,
      nextNumber: 1,
    });

    if (serialSeries.status === 409) {
      expect(serialSeries.body.success).toBe(false);
      expect(serialSeries.body.error.message).toBe('This TC number series is already configured');
    } else {
      expect(serialSeries.status).toBe(201);
    }
    const student = await createStudent('SSISM', 'TC-SNAPSHOT-001');

    const clearanceRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(ssismAdminHeaders)
      .send({ ...applicationBody, studentId: String(student._id) });

    expect(clearanceRes.status).toBe(201);

    // Create and attach a test institute logo before TC approval.
    const logoBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7ZkAAAAASUVORK5CYII=',
      'base64',
    );

    const logoFile = await save(
      {
        scope: {
          tenantId: world.tenantId,
          instituteId: world.institutes.ssism._id,
        },
        user: {
          id: world.users.ssismAdmin._id,
        },
      },
      {
        buffer: logoBuffer,
        originalname: 'ssism-logo.png',
        mimetype: 'image/png',
        size: logoBuffer.length,
      },
      null,
    );

    await Institute.updateOne(
      {
        tenantId: world.tenantId,
        _id: world.institutes.ssism._id,
      },
      {
        $set: { logo: logoFile._id },
      },
    );

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: student._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(ssismAdminHeaders)
      .send({ studentId: String(student._id), reasonForLeaving: 'Completed', conduct: 'Good' });

    expect(createRes.status).toBe(201);

    const tcId = createRes.body.data._id;

    const submitRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/submit`)
      .set(ssismAdminHeaders)
      .send({});

    expect(submitRes.status).toBe(200);

    await ClearanceItem.updateOne(
      { tenantId: world.tenantId, studentId: student._id },
      { $set: { status: CLEARANCE_STATUSES.PENDING } },
    );

    const blockedApproval = await request(app)
      .post(`/api/v1/tcs/${tcId}/approve`)
      .set(ssismPrincipalHeaders)
      .send({});

    expect(blockedApproval.status).toBe(409);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: student._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const approved = await request(app)
      .post(`/api/v1/tcs/${tcId}/approve`)
      .set(ssismPrincipalHeaders)
      .send({});

    expect(approved.status).toBe(200);
    expect(typeof approved.body.data.bookSerial).toBe('number');

    // Verify that the approved snapshot captured the institute logo reference.
    const approvedTc = await TC.findOne({
      tenantId: world.tenantId,
      _id: tcId,
    }).lean();

    expect(String(approvedTc.snapshot.institute.logo)).toBe(String(logoFile._id));

    // SEC-26: Principal (TC_READ without TC_ISSUE) cannot download official TC PDF.
    const principalPdf = await request(app)
      .get(`/api/v1/tcs/${tcId}/pdf`)
      .set(ssismPrincipalHeaders);

    expect(principalPdf.status).toBe(403);

    // SEC-26: Authorized TC Clerk (TC_ISSUE) can generate/print official TC PDF once.
    const clerkPdf = await request(app).get(`/api/v1/tcs/${tcId}/pdf`).set(tcClerkHeaders);

    expect(clerkPdf.status).toBe(200);
    expect(clerkPdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(clerkPdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    // Second PDF request on the same TC must be rejected (one-time official print).
    const repeatPdf = await request(app).get(`/api/v1/tcs/${tcId}/pdf`).set(tcClerkHeaders);
    expect(repeatPdf.status).toBe(409);

    await Student.updateOne(
      { tenantId: world.tenantId, instituteId: world.institutes.ssism._id, _id: student._id },
      { $set: { name: 'Changed Live Name' } },
    );

    const detail = await request(app).get(`/api/v1/tcs/${tcId}`).set(ssismPrincipalHeaders);

    expect(detail.status).toBe(200);
    expect(detail.body.data.student.name).toBe('SSISM Student TC-SNAPSHOT-001');
    expect(detail.body.data.tc.snapshot.student.name).toBe('SSISM Student TC-SNAPSHOT-001');
  });

  test('20 parallel Principal approvals allocate consecutive unique numbers', async () => {
    const firstRef = 7000;
    const firstSerial = 9000;

    await TcSeries.updateOne(
      {
        tenantId: world.tenantId,
        instituteId: world.institutes.ssism._id,
        kind: 'ref',
        courseShortCode: 'BCA',
        year: null,
      },
      { $set: { nextNumber: firstRef } },
    );

    await TcSeries.updateOne(
      {
        tenantId: world.tenantId,
        instituteId: world.institutes.ssism._id,
        kind: 'serial',
        year: null,
      },
      { $set: { nextNumber: firstSerial } },
    );

    const tcIds = [];

    for (let index = 0; index < 20; index += 1) {
      const student = await createStudent('SSISM', `TC-PAR-${String(index).padStart(3, '0')}`);

      const clearanceRes = await request(app)
        .post('/api/v1/clearance/applications')
        .set(ssismAdminHeaders)
        .send({ ...applicationBody, studentId: String(student._id) });

      expect(clearanceRes.status).toBe(201);

      await ClearanceItem.updateMany(
        { tenantId: world.tenantId, studentId: student._id },
        { status: CLEARANCE_STATUSES.CLEAR },
      );

      const draft = await request(app)
        .post('/api/v1/tcs')
        .set(ssismAdminHeaders)
        .send({ studentId: String(student._id), reasonForLeaving: 'Completed', conduct: 'Good' });

      expect(draft.status).toBe(201);

      const submitted = await request(app)
        .post(`/api/v1/tcs/${draft.body.data._id}/submit`)
        .set(ssismAdminHeaders)
        .send({});

      expect(submitted.status).toBe(200);

      tcIds.push(draft.body.data._id);
    }

    const approvals = await Promise.all(
      tcIds.map((id) =>
        request(app).post(`/api/v1/tcs/${id}/approve`).set(ssismPrincipalHeaders).send({}),
      ),
    );

    expect(approvals.every((response) => response.status === 200)).toBe(true);

    const refs = approvals
      .map((response) => Number(response.body.data.refNo.split('/').at(-1)))
      .sort((a, b) => a - b);

    const serials = approvals
      .map((response) => response.body.data.bookSerial)
      .sort((a, b) => a - b);

    expect(refs).toEqual(Array.from({ length: 20 }, (_, index) => firstRef + index));
    expect(serials).toEqual(Array.from({ length: 20 }, (_, index) => firstSerial + index));
  });
});

// -------------------------------------------------------------------
// 5. GET /api/v1/tcs — List TCs with filters and pagination
// -------------------------------------------------------------------

describe('GET /api/v1/tcs', () => {
  test('lists TCs with pagination and status filter', async () => {
    const res = await request(app)
      .get('/api/v1/tcs')
      .query({ status: 'draft', page: 1, limit: 10 })
      .set(tcClerkHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.meta).toMatchObject({
      page: 1,
      limit: 10,
    });
  });
});

// -------------------------------------------------------------------
// 6. Stage 2 Security: One-time concurrent PDF & Super Admin read-only
// -------------------------------------------------------------------

describe('Stage 2 TC security policies (SEC-26, CLR-7 / SEC-27)', () => {
  test('concurrent GET /api/v1/tcs/:id/pdf requests allow only one official print', async () => {
    const approvedTc = await TC.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      status: 'approved',
      pdfPrintedAt: null,
    }).lean();

    expect(approvedTc).not.toBeNull();

    const [r1, r2] = await Promise.all([
      request(app).get(`/api/v1/tcs/${approvedTc._id}/pdf`).set(tcClerkHeaders),
      request(app).get(`/api/v1/tcs/${approvedTc._id}/pdf`).set(tcClerkHeaders),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
  });

  test('TC number series can be listed and safely advanced by an institute admin', async () => {
    const createRes = await request(app)
      .post('/api/v1/tcs/series')
      .set(ssismAdminHeaders)
      .send({ kind: 'ref', courseShortCode: 'BCA', year: 2099, nextNumber: 1 });
    expect(createRes.status).toBe(201);

    const listRes = await request(app).get('/api/v1/tcs/series').set(ssismAdminHeaders);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ _id: createRes.body.data._id })]),
    );

    const updateRes = await request(app)
      .patch(`/api/v1/tcs/series/${createRes.body.data._id}`)
      .set(ssismAdminHeaders)
      .send({ nextNumber: 2 });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.nextNumber).toBe(2);

    const backwardsRes = await request(app)
      .patch(`/api/v1/tcs/series/${createRes.body.data._id}`)
      .set(ssismAdminHeaders)
      .send({ nextNumber: 1 });
    expect(backwardsRes.status).toBe(409);
  });

  test('Super Admin has all TC permissions in a selected institute, cannot self-approve, and is blocked from X-Institute-Id: all writes', async () => {
    const existingTc = await TC.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      status: 'approved',
    }).lean();

    // Allowed GET routes
    const listRes = await request(app).get('/api/v1/tcs').set(ssismSuperAdminHeaders);
    expect(listRes.status).toBe(200);

    const detailRes = await request(app)
      .get(`/api/v1/tcs/${existingTc._id}`)
      .set(ssismSuperAdminHeaders);
    expect(detailRes.status).toBe(200);

    const historyRes = await request(app)
      .get(`/api/v1/tcs/${existingTc._id}/history`)
      .set(ssismSuperAdminHeaders);
    expect(historyRes.status).toBe(200);

    const seriesListRes = await request(app).get('/api/v1/tcs/series').set(ssismSuperAdminHeaders);
    expect(seriesListRes.status).toBe(200);

    // Super Admin can manage TC series within a selected institute
    const seriesRes = await request(app)
      .post('/api/v1/tcs/series')
      .set(ssismSuperAdminHeaders)
      .send({ kind: 'serial', year: 2098, nextNumber: 5000 });
    expect(seriesRes.status).toBe(201);

    const updateSeriesRes = await request(app)
      .patch(`/api/v1/tcs/series/${seriesRes.body.data._id}`)
      .set(ssismSuperAdminHeaders)
      .send({ nextNumber: 5001 });
    expect(updateSeriesRes.status).toBe(200);
    expect(updateSeriesRes.body.data.nextNumber).toBe(5001);

    // Super Admin can draft, update, and submit a TC, but cannot self-approve it
    const selfStudent = await createStudent('SSISM', 'TC-SA-SELF-001');
    await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({ ...applicationBody, studentId: String(selfStudent._id) })
      .expect(201);
    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: selfStudent._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );

    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(ssismSuperAdminHeaders)
      .send({
        studentId: String(selfStudent._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
      });
    expect(createRes.status).toBe(201);

    const selfTcId = createRes.body.data._id;

    const updateRes = await request(app)
      .patch(`/api/v1/tcs/${selfTcId}`)
      .set(ssismSuperAdminHeaders)
      .send({ conduct: 'Good' });
    expect(updateRes.status).toBe(200);

    const submitRes = await request(app)
      .post(`/api/v1/tcs/${selfTcId}/submit`)
      .set(ssismSuperAdminHeaders)
      .send({});
    expect(submitRes.status).toBe(200);

    const selfApproveRes = await request(app)
      .post(`/api/v1/tcs/${selfTcId}/approve`)
      .set(ssismSuperAdminHeaders)
      .send({});
    expect(selfApproveRes.status).toBe(403);

    // B3: Super Admin can reject and approve TCs created/submitted by another user
    const rejectStudent = await createStudent('SSISM', 'TC-SA-REJ-001');
    await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({ ...applicationBody, studentId: String(rejectStudent._id) })
      .expect(201);
    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: rejectStudent._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );
    const rejDraft = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(rejectStudent._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/tcs/${rejDraft.body.data._id}/submit`)
      .set(tcClerkHeaders)
      .send({})
      .expect(200);

    const rejectRes = await request(app)
      .post(`/api/v1/tcs/${rejDraft.body.data._id}/reject`)
      .set(ssismSuperAdminHeaders)
      .send({ rejectionReason: 'Needs verification' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('rejected');

    const approveStudent = await createStudent('SSISM', 'TC-SA-APP-001');
    await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({ ...applicationBody, studentId: String(approveStudent._id) })
      .expect(201);
    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId: approveStudent._id },
      { status: CLEARANCE_STATUSES.CLEAR },
    );
    const appDraft = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(approveStudent._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/tcs/${appDraft.body.data._id}/submit`)
      .set(tcClerkHeaders)
      .send({})
      .expect(200);

    const approveRes = await request(app)
      .post(`/api/v1/tcs/${appDraft.body.data._id}/approve`)
      .set(ssismSuperAdminHeaders)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('approved');

    const pdfRes = await request(app)
      .get(`/api/v1/tcs/${appDraft.body.data._id}/pdf`)
      .set(ssismSuperAdminHeaders);
    expect(pdfRes.status).toBe(200);

    const issueRes = await request(app)
      .post(`/api/v1/tcs/${appDraft.body.data._id}/issue`)
      .set(ssismSuperAdminHeaders)
      .field('receivedBy', 'Student')
      .attach('handoverPhoto', PNG, 'photo.png')
      .attach('receiverSignature', PNG, 'sig.png');
    expect(issueRes.status).toBe(200);

    const cancelRes = await request(app)
      .post(`/api/v1/tcs/${appDraft.body.data._id}/cancel`)
      .set(ssismSuperAdminHeaders)
      .send({ cancellationReason: 'Test cancel' });
    expect(cancelRes.status).toBe(200);

    // X-Institute-Id: all allows GETs but blocks writes with 400 INSTITUTE_REQUIRED
    const allInstitutesHeaders = { ...ssismSuperAdminHeaders, 'X-Institute-Id': 'all' };
    const allListRes = await request(app).get('/api/v1/tcs').set(allInstitutesHeaders);
    expect(allListRes.status).toBe(200);

    const allCreateRes = await request(app)
      .post('/api/v1/tcs')
      .set(allInstitutesHeaders)
      .send({ studentId: String(selfStudent._id) });
    expect(allCreateRes.status).toBe(400);

    const allApproveRes = await request(app)
      .post(`/api/v1/tcs/${selfTcId}/approve`)
      .set(allInstitutesHeaders)
      .send({});
    expect(allApproveRes.status).toBe(400);

    const allRejectRes = await request(app)
      .post(`/api/v1/tcs/${selfTcId}/reject`)
      .set(allInstitutesHeaders)
      .send({ rejectionReason: 'Test reason' });
    expect(allRejectRes.status).toBe(400);

    const allSeriesCreateRes = await request(app)
      .post('/api/v1/tcs/series')
      .set(allInstitutesHeaders)
      .send({ kind: 'serial', year: 2097, nextNumber: 1 });
    expect(allSeriesCreateRes.status).toBe(400);

    const allSeriesUpdateRes = await request(app)
      .patch(`/api/v1/tcs/series/${seriesRes.body.data._id}`)
      .set(allInstitutesHeaders)
      .send({ nextNumber: 5002 });
    expect(allSeriesUpdateRes.status).toBe(400);
  });
});

// -------------------------------------------------------------------
// 7. TC Module Audit Remediation Regressions
// -------------------------------------------------------------------

describe('TC module bug-fix regressions', () => {
  async function createAndClearStudentApplication(studentId) {
    await request(app)
      .post('/api/v1/clearance/applications')
      .set(tcClerkHeaders)
      .send({
        ...applicationBody,
        studentId: String(studentId),
      })
      .expect(201);

    await ClearanceItem.updateMany(
      { tenantId: world.tenantId, studentId },
      { status: CLEARANCE_STATUSES.CLEAR },
    );
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('GET /api/v1/tcs?search=<bookSerial> finds approved TC by numeric bookSerial', async () => {
    const approvedTc = await TC.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      status: 'approved',
      bookSerial: { $ne: null },
    }).lean();

    expect(approvedTc).not.toBeNull();

    const res = await request(app)
      .get('/api/v1/tcs')
      .query({ search: String(approvedTc.bookSerial) })
      .set(tcClerkHeaders);

    expect(res.status).toBe(200);
    expect(res.body.data.some((row) => String(row._id) === String(approvedTc._id))).toBe(true);
  });

  test('POST /api/v1/tcs and PATCH /api/v1/tcs/:id roll back when audit logging fails', async () => {
    const freshStudent = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'TC-AUDIT-ROLLBACK-1',
      name: 'Audit Rollback Student',
      fatherName: 'Father Rollback',
      dob: new Date('2004-03-10'),
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: new Date('2024-07-01'),
    });

    await createAndClearStudentApplication(freshStudent._id);

    jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Simulated TC audit failure'));

    const createFail = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(freshStudent._id),
        reasonForLeaving: 'Course Completed',
        conduct: 'Good',
      });

    expect(createFail.status).toBe(500);

    const notCreated = await TC.findOne({
      tenantId: world.tenantId,
      studentId: freshStudent._id,
    }).lean();
    expect(notCreated).toBeNull();

    // Now create validly, then fail update audit
    const created = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(freshStudent._id),
        reasonForLeaving: 'Original Reason',
        conduct: 'Good',
      })
      .expect(201);

    jest
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('Simulated TC update audit fail'));

    const updateFail = await request(app)
      .patch(`/api/v1/tcs/${created.body.data._id}`)
      .set(tcClerkHeaders)
      .send({ reasonForLeaving: 'Should Roll Back' });

    expect(updateFail.status).toBe(500);

    const unchanged = await TC.findOne({
      tenantId: world.tenantId,
      _id: created.body.data._id,
    }).lean();
    expect(unchanged.reasonForLeaving).toBe('Original Reason');
  });

  test('POST /api/v1/tcs/:id/submit rejects soft-deleted student with 404', async () => {
    const tempStudent = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'TC-DEL-SUBMIT-1',
      name: 'Deleted Submit Student',
      fatherName: 'Father Del',
      dob: new Date('2004-04-12'),
      gender: GENDERS.FEMALE,
      category: CATEGORIES.GEN,
      admissionDate: new Date('2024-07-01'),
    });

    await createAndClearStudentApplication(tempStudent._id);

    const draft = await request(app)
      .post('/api/v1/tcs')
      .set(tcClerkHeaders)
      .send({
        studentId: String(tempStudent._id),
        reasonForLeaving: 'Course Completed',
        conduct: 'Good',
      })
      .expect(201);

    await Student.updateOne(
      { tenantId: world.tenantId, _id: tempStudent._id },
      { $set: { deletedAt: new Date() } },
    );

    const submitRes = await request(app)
      .post(`/api/v1/tcs/${draft.body.data._id}/submit`)
      .set(tcClerkHeaders)
      .send({});

    expect(submitRes.status).toBe(404);
  });

  test('GET /api/v1/tcs/:id/pdf rolls back pdfPrintedAt when audit logging fails', async () => {
    const approvedTc = await TC.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      status: 'approved',
      pdfPrintedAt: null,
    }).lean();

    expect(approvedTc).not.toBeNull();

    jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Simulated PDF audit failure'));

    const failRes = await request(app).get(`/api/v1/tcs/${approvedTc._id}/pdf`).set(tcClerkHeaders);

    expect(failRes.status).toBe(500);

    const rolledBackTc = await TC.findOne({
      tenantId: world.tenantId,
      _id: approvedTc._id,
    }).lean();
    expect(rolledBackTc.pdfPrintedAt).toBeNull();
    expect(rolledBackTc.pdfPrintedBy).toBeNull();
  });
});
