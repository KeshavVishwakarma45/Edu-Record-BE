import request from 'supertest';
import { createApp } from '../src/app.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, PASSWORD } from './helpers/fixtures.js';
import { Student } from '../src/modules/students/student.model.js';
import { Result } from '../src/modules/results/result.model.js';
import { Department } from '../src/modules/institutes/department.model.js';
import { ClearanceApplication } from '../src/modules/clearance/clearanceApplication.model.js';
import { ClearanceItem } from '../src/modules/clearance/clearanceItem.model.js';
import { InwardBatch, InwardDocument } from '../src/modules/inward/inward.model.js';
import { Handover } from '../src/modules/documents/handover.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { closePdfBrowser } from '../src/modules/tc/tc.pdf.service.js';
import { save } from '../src/utils/storage.js';
import { DOCUMENT_STATUSES } from '../src/constants/statuses.js';

const app = createApp();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let world;
let clerkHeaders;
let principalHeaders;
let superAdminAllHeaders;

async function login(email, instituteId) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return {
    Authorization: `Bearer ${res.body.data.accessToken}`,
    'X-Institute-Id': String(instituteId),
  };
}

async function createClearedStudent(
  suffix,
  institute = world.institutes.ssism,
  course = world.courses.SSISM,
) {
  const scope = { tenantId: world.tenantId, instituteId: institute._id };
  const student = await Student.create({
    ...scope,
    universityId: world.affiliations[institute.shortCode].universityId,
    courseId: course._id,
    scholarNo: `SCH-${suffix}`,
    enrollmentNo: `ENR-${suffix}`,
    rollNo: `ROL-${suffix}`,
    name: `Student ${suffix}`,
    fatherName: `Father ${suffix}`,
    motherName: `Mother ${suffix}`,
    dob: new Date('2003-05-15T00:00:00.000Z'),
    gender: 'Male',
    category: 'GEN',
    address: '123 College Road, Dewas',
    mobile: '9876543210',
    admissionDate: new Date('2023-07-01T00:00:00.000Z'),
    academicYear: 3,
    batch: '2023-2026',
  });

  const dept =
    (await Department.findOne({ ...scope, mandatory: true })) ||
    (await Department.create({ ...scope, name: `Library ${suffix}`, mandatory: true, order: 1 }));

  const application = await ClearanceApplication.create({
    ...scope,
    studentId: student._id,
    lastClassAttended: 'Final Year',
    leavingReason: 'Course completed',
  });

  await ClearanceItem.create({
    ...scope,
    applicationId: application._id,
    studentId: student._id,
    departmentId: dept._id,
    status: 'CLEAR',
  });

  return { student, application };
}

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  clerkHeaders = await login(world.users.ssismTcClerk.email, world.institutes.ssism._id);
  principalHeaders = await login(world.users.ssismPrincipal.email, world.institutes.ssism._id);
  superAdminAllHeaders = await login(world.users.superAdmin.email, 'all');
  const adminHeaders = await login(world.users.ssismAdmin.email, world.institutes.ssism._id);
  await request(app)
    .post('/api/v1/tcs/series')
    .set(adminHeaders)
    .send({ kind: 'ref', courseShortCode: world.courses.SSISM.shortCode, nextNumber: 1 });
});

afterAll(async () => {
  await closePdfBrowser();
  await stopDb();
});

describe('D5 & D6: TC Creation, Physical Number, Rejection/Resubmission, Dynamic Template & Audited Reprint', () => {
  test('auto-fetches student, verified result, and application data; warns when result missing', async () => {
    const { student } = await createClearedStudent('D6-WARN');

    const withoutResult = await request(app)
      .get(`/api/v1/students/${student._id}/tc-data`)
      .set(clerkHeaders);

    expect(withoutResult.status).toBe(200);
    expect(withoutResult.body.data.resultAvailable).toBe(false);
    expect(withoutResult.body.data.result).toBeNull();
    expect(withoutResult.body.data.application.leavingReason).toBe('Course completed');
    expect(withoutResult.body.data.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('No verified examination result record found'),
      ]),
    );

    await Result.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: student._id,
      courseId: world.courses.SSISM._id,
      examTerm: 'VI Semester',
      session: '2025-26',
      resultStatus: 'Pass',
      division: 'First',
      cgpa: 8.65,
      resultDate: new Date('2026-06-15T00:00:00.000Z'),
    });

    const withResult = await request(app)
      .get(`/api/v1/students/${student._id}/tc-data`)
      .set(clerkHeaders);

    expect(withResult.status).toBe(200);
    expect(withResult.body.data.resultAvailable).toBe(true);
    expect(withResult.body.data.result).toMatchObject({
      lastExamination: 'VI Semester (2025-26)',
      resultStatus: 'Pass',
      division: 'First',
      cgpa: 8.65,
    });
  });

  test('full D5 workflow: manual physical TC number, duplicate prevention, rejection retaining serial, resubmission, approval, PDF, and audited reprint', async () => {
    const { student: s1 } = await createClearedStudent('D5-1');
    const { student: s2 } = await createClearedStudent('D5-2');

    await Result.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: s1._id,
      courseId: world.courses.SSISM._id,
      examTerm: 'Annual',
      session: '2025-26',
      resultStatus: 'Pass',
      division: 'First',
      cgpa: 9.1,
      resultDate: new Date('2026-06-10T00:00:00.000Z'),
    });

    // 1. Clerk creates draft with manual physical TC number 501, conduct, and fees
    const createRes = await request(app)
      .post('/api/v1/tcs')
      .set(clerkHeaders)
      .send({
        studentId: String(s1._id),
        conduct: 'Excellent',
        bookSerial: 501,
        lastFeesPaid: 'Yes',
        lastFeesPaidDate: '2026-04-10',
        pendingFees: 'No',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.bookSerial).toBe(501);
    expect(createRes.body.data.reasonForLeaving).toBe('Course completed');
    const tcId = createRes.body.data._id;

    // 2. Duplicate physical TC number in same institute is blocked (409), including concurrent requests
    const { student: s3 } = await createClearedStudent('D5-3');
    const [dup1, dup2] = await Promise.all([
      request(app)
        .post('/api/v1/tcs')
        .set(clerkHeaders)
        .send({
          studentId: String(s2._id),
          reasonForLeaving: 'Course completed',
          conduct: 'Good',
          bookSerial: 502,
        }),
      request(app)
        .post('/api/v1/tcs')
        .set(clerkHeaders)
        .send({
          studentId: String(s3._id),
          reasonForLeaving: 'Course completed',
          conduct: 'Good',
          bookSerial: 502,
        }),
    ]);
    expect([dup1.status, dup2.status].sort()).toEqual([201, 409]);

    const dupRes = await request(app)
      .post('/api/v1/tcs')
      .set(clerkHeaders)
      .send({
        studentId: String(s2._id === (dup1.status === 201 ? s2._id : s3._id) ? s3._id : s2._id),
        reasonForLeaving: 'Course completed',
        conduct: 'Good',
        bookSerial: 501,
      });
    expect(dupRes.status).toBe(409);

    // 3. Preview works on draft and contains dynamic student, result, fees, and conduct
    const previewDraft = await request(app).get(`/api/v1/tcs/${tcId}/preview`).set(clerkHeaders);
    expect(previewDraft.status).toBe(200);
    expect(previewDraft.text).toContain('Student D5-1');
    expect(previewDraft.text).toContain('Annual (2025-26)');
    expect(previewDraft.text).toContain('Excellent');
    expect(previewDraft.text).toContain('501');

    // 4. Submit for Principal approval
    const submit1 = await request(app)
      .post(`/api/v1/tcs/${tcId}/submit`)
      .set(clerkHeaders)
      .send({});
    expect(submit1.status).toBe(200);
    expect(submit1.body.data.status).toBe('pending_approval');

    // 5. Principal rejects (empty reason fails 400; valid reason succeeds)
    const badReject = await request(app)
      .post(`/api/v1/tcs/${tcId}/reject`)
      .set(principalHeaders)
      .send({ rejectionReason: '' });
    expect(badReject.status).toBe(400);

    const rejectRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/reject`)
      .set(principalHeaders)
      .send({ rejectionReason: 'Update fees date' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('rejected');
    expect(rejectRes.body.data.bookSerial).toBe(501);

    // 6. Changing reserved physical TC number after rejection is blocked (409)
    const changeSerialRes = await request(app)
      .patch(`/api/v1/tcs/${tcId}`)
      .set(clerkHeaders)
      .send({ bookSerial: 999 });
    expect(changeSerialRes.status).toBe(409);

    // 7. Clerk corrects fee date & resubmits with same physical TC number 501
    const patchRes = await request(app)
      .patch(`/api/v1/tcs/${tcId}`)
      .set(clerkHeaders)
      .send({ lastFeesPaidDate: '2026-04-12', conduct: 'Good' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.bookSerial).toBe(501);

    const resubmit = await request(app)
      .post(`/api/v1/tcs/${tcId}/submit`)
      .set(clerkHeaders)
      .send({});
    expect(resubmit.status).toBe(200);
    expect(resubmit.body.data.status).toBe('pending_approval');
    expect(resubmit.body.data.submissionCount).toBe(2);

    // 8. Principal approves — retains bookSerial 501 and freezes snapshot
    const approveRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/approve`)
      .set(principalHeaders)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('approved');
    expect(approveRes.body.data.bookSerial).toBe(501);
    expect(approveRes.body.data.snapshot.result.cgpa).toBe(9.1);

    // 9. Official PDF generated once; second GET /pdf blocked; audited POST /reprint succeeds
    const pdf1 = await request(app).get(`/api/v1/tcs/${tcId}/pdf`).set(clerkHeaders);
    expect(pdf1.status).toBe(200);
    expect(pdf1.headers['content-type']).toMatch(/application\/pdf/);

    const pdf2 = await request(app).get(`/api/v1/tcs/${tcId}/pdf`).set(clerkHeaders);
    expect(pdf2.status).toBe(409);

    const badReprint = await request(app)
      .post(`/api/v1/tcs/${tcId}/reprint`)
      .set(clerkHeaders)
      .send({ reason: '' });
    expect(badReprint.status).toBe(400);

    const reprintRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/reprint`)
      .set(clerkHeaders)
      .send({ reason: 'Printer jammed during first print' });
    expect(reprintRes.status).toBe(200);
    expect(reprintRes.headers['content-type']).toMatch(/application\/pdf/);

    const detailsRes = await request(app).get(`/api/v1/tcs/${tcId}`).set(clerkHeaders);
    expect(detailsRes.status).toBe(200);
    expect(detailsRes.body.data.tc.reprintCount).toBe(1);
    expect(detailsRes.body.data.tc.printVersions).toHaveLength(2);
    expect(detailsRes.body.data.tc.printVersions[0].type).toBe('ORIGINAL');
    expect(detailsRes.body.data.tc.printVersions[1]).toMatchObject({
      version: 2,
      type: 'REPRINT',
      reason: 'Printer jammed during first print',
    });

    const reprintAudit = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'tc',
      entityId: tcId,
      action: 'TC_REPRINTED',
    });
    expect(reprintAudit).toBeTruthy();

    // 10. TC cancellation requires mandatory reason and records audit log
    const badCancel = await request(app)
      .post(`/api/v1/tcs/${tcId}/cancel`)
      .set(principalHeaders)
      .send({ cancellationReason: '' });
    expect(badCancel.status).toBe(400);

    const cancelRes = await request(app)
      .post(`/api/v1/tcs/${tcId}/cancel`)
      .set(principalHeaders)
      .send({ cancellationReason: 'Student withdrew TC request' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');

    const cancelAudit = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'tc',
      entityId: tcId,
      action: 'TC_CANCELLED',
    });
    expect(cancelAudit).toBeTruthy();
    expect(cancelAudit.after.cancellationReason).toBe('Student withdrew TC request');
  });

  test('Task 4: Super Admin All-Institutes view lists both institutes and opens details with row instituteId', async () => {
    const { student: s1 } = await createClearedStudent(
      'ALL-SSISM',
      world.institutes.ssism,
      world.courses.SSISM,
    );
    const { student: s2 } = await createClearedStudent(
      'ALL-SSEC',
      world.institutes.ssec,
      world.courses.SSEC,
    );

    const ssecClerkHeaders = await login(world.users.ssecTcClerk.email, world.institutes.ssec._id);

    const tc1 = await request(app)
      .post('/api/v1/tcs')
      .set(clerkHeaders)
      .send({ studentId: String(s1._id), conduct: 'Good', bookSerial: 601 });
    const tc2 = await request(app)
      .post('/api/v1/tcs')
      .set(ssecClerkHeaders)
      .send({ studentId: String(s2._id), conduct: 'Excellent', bookSerial: 701 });

    expect(tc1.status).toBe(201);
    expect(tc2.status).toBe(201);

    const allList = await request(app).get('/api/v1/tcs').set(superAdminAllHeaders);
    expect(allList.status).toBe(200);
    expect(allList.body.data.length).toBeGreaterThanOrEqual(2);

    const ssecRow = allList.body.data.find((r) => r._id === tc2.body.data._id);
    expect(ssecRow).toBeTruthy();
    const rowInstituteId = ssecRow.instituteId?._id || ssecRow.instituteId;
    expect(String(rowInstituteId)).toBe(String(world.institutes.ssec._id));

    const ssecDetails = await request(app)
      .get(`/api/v1/tcs/${ssecRow._id}`)
      .set({
        Authorization: superAdminAllHeaders.Authorization,
        'X-Institute-Id': String(rowInstituteId),
      });
    expect(ssecDetails.status).toBe(200);
    expect(ssecDetails.body.data.student.name).toBe('Student ALL-SSEC');
  });
});

describe('D7: Handover Verification (Self & Authorized Person) and Duplicate Prevention', () => {
  async function createHandoverFixture(suffix) {
    const { student } = await createClearedStudent(suffix);
    const scope = { tenantId: world.tenantId, instituteId: world.institutes.ssism._id };
    const batch = await InwardBatch.create({
      ...scope,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      examTerm: 'Annual',
      examSession: { month: 5, year: 2026 },
      documentType: 'Marksheet',
      receivedDate: new Date('2026-05-01'),
      receivedBy: world.users.ssismAdmin._id,
    });
    const doc = await InwardDocument.create({
      ...scope,
      batchId: batch._id,
      studentId: student._id,
      documentType: 'Marksheet',
      documentSerialNo: `DOC-${suffix}`,
      status: DOCUMENT_STATUSES.IN_CUSTODY,
    });
    const fakeReq = { scope, user: { id: world.users.ssismTcClerk._id } };
    const photo = await save(
      fakeReq,
      { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 'p.png' },
      undefined,
      null,
      { purpose: 'handover_photo', studentId: student._id },
    );
    const sig = await save(
      fakeReq,
      { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 's.png' },
      undefined,
      null,
      { purpose: 'handover_signature', studentId: student._id },
    );
    return { student, doc, photo, sig };
  }

  test('Authorized Person handover stores relationship, collectionDate, address and blocks concurrent duplicate TC handovers', async () => {
    const { student, doc, photo, sig } = await createHandoverFixture('D7-AUTH');
    const fakeReq = {
      scope: { tenantId: world.tenantId, instituteId: world.institutes.ssism._id },
      user: { id: world.users.ssismTcClerk._id },
    };
    const photo2 = await save(
      fakeReq,
      { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 'p2.png' },
      undefined,
      null,
      { purpose: 'handover_photo', studentId: student._id },
    );
    const sig2 = await save(
      fakeReq,
      { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 's2.png' },
      undefined,
      null,
      { purpose: 'handover_signature', studentId: student._id },
    );

    // Missing relationship fails validation (400) and leaves student.handoverCompleted = false
    const invalidRes = await request(app)
      .post('/api/v1/handover')
      .set(clerkHeaders)
      .send({
        studentId: String(student._id),
        documentIds: [String(doc._id)],
        receiverType: 'AUTHORIZED_PERSON',
        receiverName: 'Ramesh Sharma',
        receiverMobile: '9876543211',
        collectionDate: '2026-06-20',
        collectorAddress: 'Dewas MP',
        isTcHandover: true,
        receiverPhotoId: String(photo._id),
        signedReceiptId: String(sig._id),
      });
    expect(invalidRes.status).toBe(400);

    const studentAfterFailed = await Student.findOne({
      tenantId: world.tenantId,
      _id: student._id,
    }).lean();
    expect(studentAfterFailed.handoverCompleted).toBe(false);

    // Concurrent duplicate TC handover attempts: exactly 1 succeeds, 1 is blocked (409)
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/handover')
        .set(clerkHeaders)
        .send({
          studentId: String(student._id),
          documentIds: [String(doc._id)],
          receiverType: 'AUTHORIZED_PERSON',
          receiverName: 'Ramesh Sharma',
          receiverMobile: '9876543211',
          relationship: 'Father',
          collectionDate: '2026-06-20',
          collectorAddress: 'Dewas MP',
          isTcHandover: true,
          receiverPhotoId: String(photo._id),
          signedReceiptId: String(sig._id),
        }),
      request(app)
        .post('/api/v1/handover')
        .set(clerkHeaders)
        .send({
          studentId: String(student._id),
          documentIds: [String(doc._id)],
          receiverType: 'AUTHORIZED_PERSON',
          receiverName: 'Ramesh Sharma',
          receiverMobile: '9876543211',
          relationship: 'Father',
          collectionDate: '2026-06-20',
          collectorAddress: 'Dewas MP',
          isTcHandover: true,
          receiverPhotoId: String(photo2._id),
          signedReceiptId: String(sig2._id),
        }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const handoverCount = await Handover.countDocuments({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      studentId: student._id,
    });
    expect(handoverCount).toBe(1);

    const docsStatus = await request(app)
      .get(`/api/v1/handover/students/${student._id}/documents`)
      .set(clerkHeaders);
    expect(docsStatus.status).toBe(200);
    expect(docsStatus.body.data.alreadyHandedOver).toBe(true);
    expect(docsStatus.body.data.existingHandover.relationship).toBe('Father');
  });

  test('Self Only handover succeeds and records student snapshot', async () => {
    const { student, doc, photo, sig } = await createHandoverFixture('D7-SELF');

    const res = await request(app)
      .post('/api/v1/handover')
      .set(clerkHeaders)
      .send({
        studentId: String(student._id),
        documentIds: [String(doc._id)],
        receiverType: 'SELF',
        receiverName: student.name,
        receiverMobile: student.mobile,
        isTcHandover: true,
        receiverPhotoId: String(photo._id),
        signedReceiptId: String(sig._id),
      });

    expect(res.status).toBe(201);
    expect(res.body.data.receiverType).toBe('SELF');
    expect(res.body.data.receiverName).toBe(student.name);
  });
});

describe('Student Profile, Status Workflow, TC Application & Clearance Improvements', () => {
  test('student creation requires address and defaults status to Studying', async () => {
    const adminHeaders = await login(world.users.ssismAdmin.email, world.institutes.ssism._id);

    const missingAddress = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: 'ADDR-FAIL-1',
        name: 'No Address Student',
        fatherName: 'Father Name',
        dob: '2004-01-10',
        gender: 'Male',
        category: 'GEN',
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
        branch: 'General',
        batch: '2024-2025',
      });
    expect(missingAddress.status).toBe(400);

    const created = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: 'ADDR-OK-1',
        name: 'With Address Student',
        fatherName: 'Father Name',
        dob: '2004-01-10',
        gender: 'Male',
        category: 'GEN',
        address: '45 Station Road, Khategaon, Dewas',
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
        branch: 'General',
        batch: '2024-2025',
      });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('Studying');
    expect(created.body.data.address).toBe('45 Station Road, Khategaon, Dewas');
  });

  test('TC application supports leavingYear, Other custom reason, courseCompletionStatus, and Clerk edit with audit log', async () => {
    const adminHeaders = await login(world.users.ssismAdmin.email, world.institutes.ssism._id);
    const sRes = await request(app)
      .post('/api/v1/students')
      .set(adminHeaders)
      .send({
        scholarNo: 'APP-EDIT-1',
        name: 'App Edit Student',
        fatherName: 'Father App',
        dob: '2004-02-15',
        gender: 'Female',
        category: 'OBC',
        address: '10 Main Market, Dewas',
        mobile: '9876543215',
        admissionDate: '2023-07-01',
        courseId: String(world.courses.SSISM._id),
        branch: 'General',
        batch: '2023-2026',
      });
    expect(sRes.status).toBe(201);
    const studentId = sRes.body.data._id;

    // Ensure at least one department exists
    await Department.findOneAndUpdate(
      { tenantId: world.tenantId, instituteId: world.institutes.ssism._id, mandatory: true },
      { $setOnInsert: { name: 'Library', mandatory: true, order: 1 } },
      { upsert: true },
    );

    // Other without custom reason -> 400
    const badOther = await request(app)
      .post('/api/v1/clearance/applications')
      .set(clerkHeaders)
      .send({
        studentId,
        leavingYear: '2025-2026',
        courseCompletionStatus: 'COURSE_COMPLETED',
        leavingReason: 'Other',
        leavingReasonOther: '',
        documentsEnclosed: {
          tenthMarksheet: true,
          twelfthMarksheet: true,
          yearSemesterMarksheets: false,
        },
        declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      });
    expect(badOther.status).toBe(400);

    // Valid application with Other custom reason
    const createAppRes = await request(app)
      .post('/api/v1/clearance/applications')
      .set(clerkHeaders)
      .send({
        studentId,
        leavingYear: '2025-2026',
        courseCompletionStatus: 'COURSE_COMPLETED',
        leavingReason: 'Other',
        leavingReasonOther: 'Moving abroad for research',
        documentsEnclosed: {
          tenthMarksheet: true,
          twelfthMarksheet: true,
          yearSemesterMarksheets: false,
        },
        declarations: { feesPaid: true, duesCleared: true, booksReturned: true },
      });
    expect(createAppRes.status).toBe(201);
    const appId = createAppRes.body.data.application._id;
    expect(createAppRes.body.data.application.leavingReason).toBe('Moving abroad for research');
    expect(createAppRes.body.data.application.leavingYear).toBe('2025-2026');
    expect(createAppRes.body.data.application.courseCompletionStatus).toBe('COURSE_COMPLETED');

    // Student status must STILL be Studying after creating TC application
    const studentCheck = await Student.findOne({ tenantId: world.tenantId, _id: studentId }).lean();
    expect(studentCheck.status).toBe('Studying');

    // TC Clerk edits existing application -> updates in place and creates audit log
    const editRes = await request(app)
      .patch(`/api/v1/clearance/applications/${appId}`)
      .set(clerkHeaders)
      .send({
        leavingYear: '2026-2027',
        courseCompletionStatus: 'COURSE_INCOMPLETED',
        leavingReason: 'Financial reasons',
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.leavingYear).toBe('2026-2027');
    expect(editRes.body.data.courseCompletionStatus).toBe('COURSE_INCOMPLETED');
    expect(editRes.body.data.leavingReason).toBe('Financial reasons');

    const auditEntry = await AuditLog.findOne({
      tenantId: world.tenantId,
      entity: 'clearance_application',
      entityId: appId,
      action: 'UPDATE',
    });
    expect(auditEntry).toBeTruthy();
  });

  test('handover updates student status to Passed out for COURSE_COMPLETED and Left for COURSE_INCOMPLETED', async () => {
    const scope = { tenantId: world.tenantId, instituteId: world.institutes.ssism._id };

    async function runStatusCase(suffix, courseCompletionStatus, expectedStatus) {
      const { student, application } = await createClearedStudent(suffix);
      await ClearanceApplication.updateOne(
        { ...scope, _id: application._id },
        { $set: { courseCompletionStatus, leavingYear: '2025-2026' } },
      );

      const batch = await InwardBatch.create({
        ...scope,
        universityId: world.affiliations.SSISM.universityId,
        courseId: world.courses.SSISM._id,
        examTerm: 'Annual',
        examSession: { month: 5, year: 2026 },
        documentType: 'Marksheet',
        receivedDate: new Date('2026-05-01'),
        receivedBy: world.users.ssismAdmin._id,
      });
      const doc = await InwardDocument.create({
        ...scope,
        batchId: batch._id,
        studentId: student._id,
        documentType: 'Marksheet',
        documentSerialNo: `ST-${suffix}`,
        status: DOCUMENT_STATUSES.IN_CUSTODY,
      });
      const fakeReq = { scope, user: { id: world.users.ssismTcClerk._id } };
      const photo = await save(
        fakeReq,
        { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 'p.png' },
        undefined,
        null,
        { purpose: 'handover_photo', studentId: student._id },
      );
      const sig = await save(
        fakeReq,
        { buffer: PNG, mimetype: 'image/png', size: PNG.length, originalname: 's.png' },
        undefined,
        null,
        { purpose: 'handover_signature', studentId: student._id },
      );

      // Before handover: student is Studying
      expect((await Student.findOne({ ...scope, _id: student._id }).lean()).status).toBe(
        'Studying',
      );

      const res = await request(app)
        .post('/api/v1/handover')
        .set(clerkHeaders)
        .send({
          studentId: String(student._id),
          documentIds: [String(doc._id)],
          receiverType: 'SELF',
          receiverName: student.name,
          receiverMobile: student.mobile,
          isTcHandover: true,
          receiverPhotoId: String(photo._id),
          signedReceiptId: String(sig._id),
        });
      expect(res.status).toBe(201);

      const updated = await Student.findOne({ ...scope, _id: student._id }).lean();
      expect(updated.status).toBe(expectedStatus);
    }

    await runStatusCase('STAT-COMP', 'COURSE_COMPLETED', 'Passed out');
    await runStatusCase('STAT-INCOMP', 'COURSE_INCOMPLETED', 'Left');
  });
});
