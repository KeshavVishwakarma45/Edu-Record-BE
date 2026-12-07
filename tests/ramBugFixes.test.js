import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { jest } from '@jest/globals';

import { createApp } from '../src/app.js';

import { Student } from '../src/modules/students/student.model.js';
import { Institute } from '../src/modules/institutes/institute.model.js';
import { User } from '../src/modules/users/user.model.js';
import { InwardBatch, InwardDocument } from '../src/modules/inward/inward.model.js';
import { Department } from '../src/modules/institutes/department.model.js';
import { ClearanceApplication } from '../src/modules/clearance/clearanceApplication.model.js';
import { ClearanceItem } from '../src/modules/clearance/clearanceItem.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { Document } from '../src/modules/documents/document.model.js';
import { File } from '../src/modules/files/file.model.js';
import { TC } from '../src/modules/tc/tc.model.js';

import { AUDIT_ACTIONS } from '../src/constants/auditActions.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { DOCUMENT_STATUSES, STUDENT_STATUSES } from '../src/constants/statuses.js';
import { CLEARANCE_STATUSES } from '../src/constants/clearanceStatuses.js';

import { save, remove } from '../src/utils/storage.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor, loginAs } from './helpers/fixtures.js';

const app = createApp();

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');

let world;
let ssismHeaders;
let tcClerkHeaders;
let superAllHeaders;

const uploadedFiles = [];

beforeAll(async () => {
  await startDb();
  world = await createWorld();

  ssismHeaders = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);

  tcClerkHeaders = await headersFor(app, world.users.ssismTcClerk, world.institutes.ssism);

  superAllHeaders = {
    Authorization: `Bearer ${await loginAs(app, world.users.superAdmin)}`,
    'X-Institute-Id': 'all',
  };
});

afterAll(async () => {
  for (const file of uploadedFiles) {
    await remove(file).catch(() => {});
  }

  await stopDb();
});

async function createStudent(instituteCode, scholarNo, overrides = {}) {
  const inst = world.institutes[instituteCode.toLowerCase() === 'ssism' ? 'ssism' : 'ssec'];

  return Student.create({
    tenantId: world.tenantId,
    instituteId: inst._id,
    universityId: world.affiliations[instituteCode].universityId,
    courseId: world.courses[instituteCode]._id,
    scholarNo,
    name: 'Ram Bugfix Student',
    fatherName: 'Test Father',
    dob: new Date('2005-02-10'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2024-07-01'),
    ...overrides,
  });
}

async function createProofPair(studentId) {
  const fakeReq = {
    scope: {
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
    },
    user: {
      id: world.users.ssismAdmin._id,
    },
  };

  const photo = await save(
    fakeReq,
    {
      buffer: PNG,
      mimetype: 'image/png',
      size: PNG.length,
      originalname: 'photo.png',
    },
    undefined,
    null,
    {
      purpose: 'handover_photo',
      studentId,
    },
  );

  const receipt = await save(
    fakeReq,
    {
      buffer: PDF,
      mimetype: 'application/pdf',
      size: PDF.length,
      originalname: 'receipt.pdf',
    },
    undefined,
    null,
    {
      purpose: 'handover_signature',
      studentId,
    },
  );

  uploadedFiles.push(photo, receipt);

  return { photo, receipt };
}

test('HND-1 & HND-2: handover uses InwardDocument, updates custody count, and blocks file reuse', async () => {
  const student = await createStudent('SSISM', 'RBF-HND-01');

  const batchRes = await request(app)
    .post('/api/v1/inward-batches')
    .set(ssismHeaders)
    .send({
      universityId: String(world.affiliations.SSISM.universityId),
      courseId: String(world.courses.SSISM._id),
      examTerm: 'Sem 1',
      examSession: { month: 5, year: 2026 },
      documentType: 'Marksheet',
      receivedDate: '2026-06-01',
    });

  expect(batchRes.status).toBe(201);

  const batchId = batchRes.body.data._id;

  const receiptRes = await request(app)
    .post(`/api/v1/inward-batches/${batchId}/receipts`)
    .set(ssismHeaders)
    .send({
      studentId: String(student._id),
      documentSerialNo: 'SN-101',
    });

  expect(receiptRes.status).toBe(200);

  const docId = receiptRes.body.data._id;

  const docsRes = await request(app)
    .get(`/api/v1/handover/students/${student._id}/documents`)
    .set(ssismHeaders);

  expect(docsRes.status).toBe(200);

  const docEntry = docsRes.body.data.documents.find((d) => d.documentId === String(docId));

  expect(docEntry).toBeTruthy();
  expect(docEntry.isEligibleForHandover).toBe(true);

  const { photo, receipt } = await createProofPair(student._id);

  // Same file for photo and receipt -> 400
  const sameFileRes = await request(app)
    .post('/api/v1/handover')
    .set(tcClerkHeaders)
    .send({
      studentId: String(student._id),
      documentIds: [String(docId)],
      receiverType: 'SELF',
      receiverName: 'Ram Bugfix Student',
      receiverMobile: '9876543210',
      receiverPhotoId: String(photo._id),
      signedReceiptId: String(photo._id),
    });

  expect(sameFileRes.status).toBe(400);

  const beforeSummary = await request(app).get('/api/v1/dashboard/summary').set(ssismHeaders);

  const beforeCustody = beforeSummary.body.data.documentsInCustody;

  const handoverRes = await request(app)
    .post('/api/v1/handover')
    .set(tcClerkHeaders)
    .send({
      studentId: String(student._id),
      documentIds: [String(docId)],
      receiverType: 'SELF',
      receiverName: 'Ram Bugfix Student',
      receiverMobile: '9876543210',
      receiverPhotoId: String(photo._id),
      signedReceiptId: String(receipt._id),
    });

  expect(handoverRes.status).toBe(201);

  const updatedDoc = await InwardDocument.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    _id: docId,
  }).lean();

  expect(updatedDoc.status).toBe(DOCUMENT_STATUSES.ISSUED);

  const afterSummary = await request(app).get('/api/v1/dashboard/summary').set(ssismHeaders);

  expect(afterSummary.body.data.documentsInCustody).toBe(beforeCustody - 1);

  // Reusing proof file in another handover for the same student -> 409
  const docSameStudent = await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId,
    studentId: student._id,
    documentType: 'Degree',
    status: DOCUMENT_STATUSES.IN_CUSTODY,
  });

  const reuseRes = await request(app)
    .post('/api/v1/handover')
    .set(tcClerkHeaders)
    .send({
      studentId: String(student._id),
      documentIds: [String(docSameStudent._id)],
      receiverType: 'SELF',
      receiverName: 'Ram Bugfix Student',
      receiverMobile: '9876543210',
      receiverPhotoId: String(photo._id),
      signedReceiptId: String(receipt._id),
    });

  expect(reuseRes.status).toBe(409);

  // Using another student's proof file -> 400
  const student2 = await createStudent('SSISM', 'RBF-HND-02');

  const doc2 = await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId,
    studentId: student2._id,
    documentType: 'Marksheet',
    status: DOCUMENT_STATUSES.IN_CUSTODY,
  });

  const wrongStudentRes = await request(app)
    .post('/api/v1/handover')
    .set(tcClerkHeaders)
    .send({
      studentId: String(student2._id),
      documentIds: [String(doc2._id)],
      receiverType: 'SELF',
      receiverName: 'Ram Bugfix Student',
      receiverMobile: '9876543210',
      receiverPhotoId: String(photo._id),
      signedReceiptId: String(receipt._id),
    });

  expect(wrongStudentRes.status).toBe(400);
});

test('CLR-1 & CLR-3: blocks CLEAR with dues, resets CLEAR on dues > 0, and locks after TC approval', async () => {
  const student = await createStudent('SSISM', 'RBF-CLR-01');

  const accountsDept =
    (await Department.findOne({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      name: /account/i,
    })) ??
    (await Department.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      name: 'Accounts Department',
      mandatory: true,
    }));

  const appDoc = await ClearanceApplication.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    studentId: student._id,
    lastClassAttended: 'BCA Final',
    leavingReason: 'Completed',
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
  });

  const item = await ClearanceItem.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    applicationId: appDoc._id,
    studentId: student._id,
    departmentId: accountsDept._id,
    status: CLEARANCE_STATUSES.PENDING,
    amountDue: 0,
  });

  // Set Accounts role BEFORE generating authentication headers.
  world.users.ssismPrincipal.access[0].roleId = world.roles.SSISM.Accounts._id;

  world.users.ssismPrincipal.access[0].departmentIds = [];

  await world.users.ssismPrincipal.save();

  const accountsHeaders = await headersFor(app, world.users.ssismPrincipal, world.institutes.ssism);

  // CLEAR with amountDue > 0 -> 400
  const invalidClear = await request(app)
    .patch(`/api/v1/clearance/items/${item._id}`)
    .set(accountsHeaders)
    .send({
      status: 'CLEAR',
      amountDue: 500,
    });

  expect(invalidClear.status).toBe(400);

  // Mark CLEAR with 0 dues -> 200
  const validClear = await request(app)
    .patch(`/api/v1/clearance/items/${item._id}`)
    .set(accountsHeaders)
    .send({
      status: 'CLEAR',
    });

  expect(validClear.status).toBe(200);

  // Raise dues -> status resets to NOT_CLEAR
  const raiseDues = await request(app)
    .patch(`/api/v1/clearance/items/${item._id}/dues`)
    .set(accountsHeaders)
    .send({
      amountDue: 250,
      remark: 'Late fee',
    });

  expect(raiseDues.status).toBe(200);
  expect(raiseDues.body.data.status).toBe(CLEARANCE_STATUSES.NOT_CLEAR);

  // Lock after TC approved -> 409
  await TC.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    studentId: student._id,
    clearanceApplicationId: appDoc._id,
    status: 'approved',
    refNo: 'SSISM/TC/2026/BCA/999',
    bookSerial: '999',
  });

  const lockedRes = await request(app)
    .patch(`/api/v1/clearance/items/${item._id}/dues`)
    .set(accountsHeaders)
    .send({
      amountDue: 0,
    });

  expect(lockedRes.status).toBe(409);
});

test('STU-1 & STU-2: status lock for TC issued and photo rejected on create', async () => {
  const createWithPhoto = await request(app)
    .post('/api/v1/students')
    .set(ssismHeaders)
    .send({
      scholarNo: 'RBF-STU-01',
      name: 'Photo Test',
      fatherName: 'Father Test',
      dob: '2005-01-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2024-07-01',
      courseId: String(world.courses.SSISM._id),
      photo: String(world.courses.SSISM._id),
    });

  expect(createWithPhoto.status).toBe(400);

  const student = await createStudent('SSISM', 'RBF-STU-02');

  const patchStatusInUpdate = await request(app)
    .patch(`/api/v1/students/${student._id}`)
    .set(ssismHeaders)
    .send({
      status: STUDENT_STATUSES.TC_ISSUED,
    });

  expect(patchStatusInUpdate.status).toBe(400);

  const setTcIssued = await request(app)
    .patch(`/api/v1/students/${student._id}/status`)
    .set(ssismHeaders)
    .send({
      status: STUDENT_STATUSES.TC_ISSUED,
    });

  expect(setTcIssued.status).toBe(400);

  await Student.updateOne(
    {
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      _id: student._id,
    },
    {
      $set: {
        status: STUDENT_STATUSES.TC_ISSUED,
      },
    },
  );

  const changeAfterTc = await request(app)
    .patch(`/api/v1/students/${student._id}/status`)
    .set(ssismHeaders)
    .send({
      status: STUDENT_STATUSES.STUDYING,
    });

  expect(changeAfterTc.status).toBe(409);
});

test('STU-3, STU-4 & STU-6: Excel import handles numeric cells, blank status, and rejects missing columns / over-limit', async () => {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Students');

  const cols = [
    'scholarNo',
    'enrollmentNo',
    'rollNo',
    'name',
    'fatherName',
    'motherName',
    'dob',
    'gender',
    'category',
    'religion',
    'address',
    'mobile',
    'admissionDate',
    'courseShortCode',
    'branch',
    'batch',
    'previousSchool',
    'status',
  ];

  sheet.columns = cols.map((c) => ({
    header: c,
    key: c,
  }));

  sheet.addRow({
    scholarNo: 99001,
    enrollmentNo: '',
    rollNo: 501,
    name: 'Numeric Student',
    fatherName: 'Numeric Father',
    motherName: '',
    dob: '2005-03-15',
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    religion: '',
    address: '',
    mobile: 9876543210,
    admissionDate: '2024-07-01',
    courseShortCode: 'BCA',
    branch: '',
    batch: '2024-27',
    previousSchool: '',
    status: '',
  });

  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  const res = await request(app)
    .post('/api/v1/students/import')
    .set(ssismHeaders)
    .attach('file', buf, {
      filename: 'students.xlsx',
      contentType: XLSX_MIME,
    });

  expect(res.status).toBe(200);
  expect(res.body.data.imported).toBe(1);
  expect(res.body.data.failed).toBe(0);

  // Missing columns -> 400
  const badWb = new ExcelJS.Workbook();
  const badSheet = badWb.addWorksheet('Students');

  badSheet.addRow(['scholarNo', 'name']);
  badSheet.addRow(['X1', 'Only Two Cols']);

  const badBuf = Buffer.from(await badWb.xlsx.writeBuffer());

  const badRes = await request(app)
    .post('/api/v1/students/import')
    .set(ssismHeaders)
    .attach('file', badBuf, {
      filename: 'bad.xlsx',
      contentType: XLSX_MIME,
    });

  expect(badRes.status).toBe(400);
});

test('DSH-2 & RPT-1: department limits on dashboard and all-institutes ?instituteId filter on reports', async () => {
  const ssecStudent = await createStudent('SSEC', 'RBF-RPT-01');

  const ssecBatch = await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssec._id,
    universityId: world.affiliations.SSEC.universityId,
    courseId: world.courses.SSEC._id,
    examTerm: 'Sem 2',
    examSession: {
      month: 6,
      year: 2026,
    },
    documentType: 'Marksheet',
    receivedDate: new Date('2026-06-15'),
    receivedBy: world.users.admin._id,
  });

  await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssec._id,
    batchId: ssecBatch._id,
    studentId: ssecStudent._id,
    documentType: 'Marksheet',
    status: DOCUMENT_STATUSES.NOT_RECEIVED,
    missingDetails: {
      reason: 'ABSENT',
      followUpDate: new Date('2026-07-01'),
    },
  });

  // RPT-1: Super Admin all-institutes + ?instituteId=SSEC returns SSEC row (not 0)
  const rptRes = await request(app)
    .get(`/api/v1/reports/not-received?instituteId=${world.institutes.ssec._id}`)
    .set(superAllHeaders);

  expect(rptRes.status).toBe(200);
  expect(rptRes.body.data.length).toBeGreaterThanOrEqual(1);

  expect(rptRes.body.data.some((r) => r.student?.scholarNo === 'RBF-RPT-01')).toBe(true);

  // DSH-2: Department in-charge sees only their own department's clearance count
  const sportsDept = await Department.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    name: 'Sports RBF',
  });

  const s = await createStudent('SSISM', 'RBF-DSH-01');

  const appDoc = await ClearanceApplication.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    studentId: s._id,
    lastClassAttended: 'BCA',
    leavingReason: 'Graduated',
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
  });

  await ClearanceItem.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    applicationId: appDoc._id,
    studentId: s._id,
    departmentId: sportsDept._id,
    status: CLEARANCE_STATUSES.PENDING,
  });

  world.users.ssismAdmin.access[0].roleId = world.roles.SSISM['Department In-charge']._id;

  world.users.ssismAdmin.access[0].departmentIds = [world.departments.SSISM._id];

  await world.users.ssismAdmin.save();

  const deptDash = await request(app).get('/api/v1/dashboard/attention').set(ssismHeaders);

  expect(deptDash.status).toBe(200);

  const blocked = deptDash.body.data.items.filter((i) => i.type === 'CLEARANCE_BLOCKED');

  for (const item of blocked) {
    expect(
      item.pendingDepartments.every(
        (d) => String(d.departmentId) === String(world.departments.SSISM._id),
      ),
    ).toBe(true);
  }
});

test('STU-3: rejects 1001 rows, rejects sparse row 1048576, and rate limits repeated imports', async () => {
  // Restore ssismAdmin role before running student import tests
  world.users.ssismAdmin.access[0].roleId = world.roles.SSISM.Admin._id;

  world.users.ssismAdmin.access[0].departmentIds = [];

  await world.users.ssismAdmin.save();

  const cols = [
    'scholarNo',
    'enrollmentNo',
    'rollNo',
    'name',
    'fatherName',
    'motherName',
    'dob',
    'gender',
    'category',
    'religion',
    'address',
    'mobile',
    'admissionDate',
    'courseShortCode',
    'branch',
    'batch',
    'previousSchool',
    'status',
  ];

  // 1) 1,001 rows rejected with 0 records saved
  const wb1001 = new ExcelJS.Workbook();
  const s1001 = wb1001.addWorksheet('Students');

  s1001.columns = cols.map((c) => ({
    header: c,
    key: c,
  }));

  for (let i = 1; i <= 1001; i++) {
    s1001.addRow({
      scholarNo: `OVER${i}`,
      name: `Student ${i}`,
      fatherName: 'Father Name',
      dob: '2005-01-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2024-07-01',
      courseShortCode: 'BCA',
    });
  }

  const buf1001 = Buffer.from(await wb1001.xlsx.writeBuffer());

  const beforeCount = await Student.countDocuments({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
  });

  const res1001 = await request(app)
    .post('/api/v1/students/import')
    .set(ssismHeaders)
    .attach('file', buf1001, {
      filename: 'over1001.xlsx',
      contentType: XLSX_MIME,
    });

  expect(res1001.status).toBe(400);

  const afterCount = await Student.countDocuments({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
  });

  expect(afterCount).toBe(beforeCount);

  // 2) Sparse worksheet with a populated cell at row 1,048,576 rejected
  const wbSparse = new ExcelJS.Workbook();
  const sSparse = wbSparse.addWorksheet('Students');

  sSparse.columns = cols.map((c) => ({
    header: c,
    key: c,
  }));

  sSparse.getCell('A1048576').value = 'SPARSE';

  const bufSparse = Buffer.from(await wbSparse.xlsx.writeBuffer());

  const resSparse = await request(app)
    .post('/api/v1/students/import')
    .set(ssismHeaders)
    .attach('file', bufSparse, {
      filename: 'sparse.xlsx',
      contentType: XLSX_MIME,
    });

  expect(resSparse.status).toBe(400);

  // 3) STU-17: Valid XLSX sent with application/octet-stream is accepted
  const wbOctet = new ExcelJS.Workbook();
  const sOctet = wbOctet.addWorksheet('Students');

  sOctet.columns = cols.map((c) => ({
    header: c,
    key: c,
  }));

  sOctet.addRow({
    scholarNo: 'OCTET001',
    name: 'Octet Student',
    fatherName: 'Octet Father',
    dob: '2005-01-01',
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: '2024-07-01',
    courseShortCode: 'BCA',
  });

  const bufOctet = Buffer.from(await wbOctet.xlsx.writeBuffer());

  const octetRes = await request(app)
    .post('/api/v1/students/import')
    .set(ssismHeaders)
    .attach('file', bufOctet, {
      filename: 'octet.xlsx',
      contentType: 'application/octet-stream',
    });

  expect(octetRes.status).toBe(200);
  expect(octetRes.body.data.imported).toBe(1);

  // 4) Rate limiter blocks on 6th import for a user within 1 minute
  const emptyWb = new ExcelJS.Workbook();
  const emptySheet = emptyWb.addWorksheet('Students');

  emptySheet.addRow(['scholarNo']);

  const emptyBuf = Buffer.from(await emptyWb.xlsx.writeBuffer());

  const adminHeaders = await headersFor(app, world.users.admin, world.institutes.ssism);

  for (let i = 0; i < 5; i++) {
    const r = await request(app)
      .post('/api/v1/students/import')
      .set(adminHeaders)
      .attach('file', emptyBuf, {
        filename: 'empty.xlsx',
        contentType: XLSX_MIME,
      });

    expect(r.status).toBe(400);
  }

  const rateLimitedRes = await request(app)
    .post('/api/v1/students/import')
    .set(adminHeaders)
    .attach('file', emptyBuf, {
      filename: 'empty.xlsx',
      contentType: XLSX_MIME,
    });

  expect(rateLimitedRes.status).toBe(429);
});

test('STU-8, STU-10, STU-14, CLR-5, CLR-6, DSH-3 & RPT-6: validation, permissions, and cross-institute audit', async () => {
  // STU-10: Future DOB & admissionDate < dob rejected
  const futureDob = await request(app)
    .post('/api/v1/students')
    .set(ssismHeaders)
    .send({
      scholarNo: 'RBF-DATE-01',
      name: 'Date Student',
      fatherName: 'Date Father',
      dob: '2099-01-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2024-07-01',
      courseId: String(world.courses.SSISM._id),
    });

  expect(futureDob.status).toBe(400);

  const badAdm = await request(app)
    .post('/api/v1/students')
    .set(ssismHeaders)
    .send({
      scholarNo: 'RBF-DATE-02',
      name: 'Date Student',
      fatherName: 'Date Father',
      dob: '2006-05-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2005-01-01',
      courseId: String(world.courses.SSISM._id),
    });

  expect(badAdm.status).toBe(400);

  // STU-14: Formula injection rejected in name & address
  const formulaRes = await request(app)
    .post('/api/v1/students')
    .set(ssismHeaders)
    .send({
      scholarNo: 'RBF-FORM-01',
      name: '=cmd|calc',
      fatherName: 'Safe Father',
      dob: '2005-01-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2024-07-01',
      courseId: String(world.courses.SSISM._id),
    });

  expect(formulaRes.status).toBe(400);

  // STU-8: Cross-institute student lookup -> 404 + ACCESS_DENIED_RECORD audit
  const ssecStudent = await createStudent('SSEC', 'RBF-CROSS-01');

  const crossRes = await request(app).get(`/api/v1/students/${ssecStudent._id}`).set(ssismHeaders);

  expect(crossRes.status).toBe(404);

  const deniedAudit = await AuditLog.findOne({
    tenantId: world.tenantId,
    action: AUDIT_ACTIONS.ACCESS_DENIED_RECORD,
    entityId: ssecStudent._id,
  }).lean();

  expect(deniedAudit).toBeTruthy();

  // DSH-3 & RPT-6: handover.issue user (Exam/TC Clerk without inward.read) cannot read recent-inward or reports
  const inwardDashForbidden = await request(app)
    .get('/api/v1/dashboard/recent-inward')
    .set(tcClerkHeaders);

  expect(inwardDashForbidden.status).toBe(403);

  const reportForbidden = await request(app)
    .get('/api/v1/reports/not-received')
    .set(tcClerkHeaders);

  expect(reportForbidden.status).toBe(403);

  // CLR-5: Duplicate open clearance application rejected (409)
  const clrStudent = await createStudent('SSISM', 'RBF-CLR-DUP');

  const appBody = {
    studentId: String(clrStudent._id),
    lastClassAttended: 'BCA Final',
    leavingReason: 'Completed',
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

  const firstApp = await request(app)
    .post('/api/v1/clearance/applications')
    .set(tcClerkHeaders)
    .send(appBody);

  expect(firstApp.status).toBe(201);

  const dupApp = await request(app)
    .post('/api/v1/clearance/applications')
    .set(tcClerkHeaders)
    .send(appBody);

  expect(dupApp.status).toBe(409);

  // CLR-5 concurrent duplicate applications: one 201, one 409
  const concStudent = await createStudent('SSISM', 'RBF-CLR-CONC');

  const concBody = {
    ...appBody,
    studentId: String(concStudent._id),
  };

  const [c1, c2] = await Promise.all([
    request(app).post('/api/v1/clearance/applications').set(tcClerkHeaders).send(concBody),

    request(app).post('/api/v1/clearance/applications').set(tcClerkHeaders).send(concBody),
  ]);

  expect([c1.status, c2.status].sort()).toEqual([201, 409]);

  // STU-2: Unused old photo is removed, but photo referenced by InwardBatch is preserved
  const photoStudent = await createStudent('SSISM', 'RBF-PHOTO-01');

  const firstUpload = await request(app)
    .patch(`/api/v1/students/${photoStudent._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'p1.png',
      contentType: 'image/png',
    });

  expect(firstUpload.status).toBe(200);

  const firstPhotoId = firstUpload.body.data.photo;

  const secondUpload = await request(app)
    .patch(`/api/v1/students/${photoStudent._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'p2.png',
      contentType: 'image/png',
    });

  expect(secondUpload.status).toBe(200);

  const secondPhotoId = secondUpload.body.data.photo;

  const firstStillExists = await File.exists({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    _id: firstPhotoId,
  });

  expect(firstStillExists).toBeNull();

  // Link secondPhotoId to an InwardBatch covering letter -> must NOT be deleted on third upload
  await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    examTerm: 'Sem 3',
    examSession: {
      month: 5,
      year: 2026,
    },
    documentType: 'Marksheet',
    receivedDate: new Date(),
    receivedBy: world.users.ssismAdmin._id,
    coveringLetterFileId: secondPhotoId,
  });

  const thirdUpload = await request(app)
    .patch(`/api/v1/students/${photoStudent._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'p3.png',
      contentType: 'image/png',
    });

  expect(thirdUpload.status).toBe(200);

  const secondStillExists = await File.exists({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    _id: secondPhotoId,
  });

  expect(secondStillExists).toBeTruthy();

  // STU-12: Student with legacy Document cannot be deleted (409)
  const legacyDocStudent = await createStudent('SSISM', 'RBF-LEG-DEL');

  await Document.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    studentId: legacyDocStudent._id,
    courseId: world.courses.SSISM._id,
    documentName: '10th Marksheet',
    documentType: 'Marksheet',
  });

  const delLegacyRes = await request(app)
    .delete(`/api/v1/students/${legacyDocStudent._id}`)
    .set(ssismHeaders);

  expect(delLegacyRes.status).toBe(409);

  // HND-2 concurrent handover claims: one 201, one 409; and HND-3 cross-institute probe audited
  const concHandoverStudent = await createStudent('SSISM', 'RBF-HND-CONC');

  const hBatch = await InwardBatch.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
  }).lean();

  const [hd1, hd2] = await InwardDocument.create([
    {
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      batchId: hBatch._id,
      studentId: concHandoverStudent._id,
      documentType: 'Marksheet',
      status: DOCUMENT_STATUSES.IN_CUSTODY,
    },
    {
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      batchId: hBatch._id,
      studentId: concHandoverStudent._id,
      documentType: 'Degree',
      status: DOCUMENT_STATUSES.IN_CUSTODY,
    },
  ]);

  const concFiles = await createProofPair(concHandoverStudent._id);

  const [hr1, hr2] = await Promise.all([
    request(app)
      .post('/api/v1/handover')
      .set(tcClerkHeaders)
      .send({
        studentId: String(concHandoverStudent._id),
        documentIds: [String(hd1._id)],
        receiverType: 'SELF',
        receiverName: 'Conc Student',
        receiverMobile: '9876543210',
        receiverPhotoId: String(concFiles.photo._id),
        signedReceiptId: String(concFiles.receipt._id),
      }),

    request(app)
      .post('/api/v1/handover')
      .set(tcClerkHeaders)
      .send({
        studentId: String(concHandoverStudent._id),
        documentIds: [String(hd2._id)],
        receiverType: 'SELF',
        receiverName: 'Conc Student',
        receiverMobile: '9876543210',
        receiverPhotoId: String(concFiles.photo._id),
        signedReceiptId: String(concFiles.receipt._id),
      }),
  ]);

  expect([hr1.status, hr2.status].sort()).toEqual([201, 409]);

  const crossHandover = await request(app)
    .post('/api/v1/handover')
    .set(tcClerkHeaders)
    .send({
      studentId: String(ssecStudent._id),
      documentIds: [String(hd1._id)],
      receiverType: 'SELF',
      receiverName: 'Cross Student',
      receiverMobile: '9876543210',
      receiverPhotoId: String(concFiles.photo._id),
      signedReceiptId: String(concFiles.receipt._id),
    });

  expect(crossHandover.status).toBe(404);

  // DSH-5 & DSH-6: unauthorized summary sections return null (not 0) & allInstitutes rows include institute
  const tcSummary = await request(app).get('/api/v1/dashboard/summary').set(tcClerkHeaders);

  expect(tcSummary.status).toBe(200);
  expect(tcSummary.body.data.documentsNotReceived).toBeNull();
  expect(tcSummary.body.data.documentsInCustody).toBeNull();

  const allInward = await request(app).get('/api/v1/dashboard/recent-inward').set(superAllHeaders);

  expect(allInward.status).toBe(200);

  expect(allInward.body.data.every((r) => r.institute && r.institute.shortCode)).toBe(true);
});

function buildZipWithFalsifiedSize(rawData, falsifiedUncompressedSize) {
  const compressed = zlib.deflateRawSync(rawData);
  const name = Buffer.from('xl/sharedStrings.xml');

  const lfh = Buffer.alloc(30 + name.length);

  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(8, 8);
  lfh.writeUInt32LE(compressed.length, 18);
  lfh.writeUInt32LE(falsifiedUncompressedSize, 22);
  lfh.writeUInt16LE(name.length, 26);

  name.copy(lfh, 30);

  const cdOffset = lfh.length + compressed.length;
  const cd = Buffer.alloc(46 + name.length);

  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(compressed.length, 20);
  cd.writeUInt32LE(falsifiedUncompressedSize, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);

  name.copy(cd, 46);

  const eocd = Buffer.alloc(22);

  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lfh, compressed, cd, eocd]);
}

test('STU-3 zip bomb with falsified header, STU-2 User/Institute refs & fail-safe, STU-1 status audit, STU-14 fields', async () => {
  // 1) Falsified ZIP header claiming 100 bytes uncompressed while actual deflated payload is 21 MB
  const superSsismHeaders = await headersFor(app, world.users.superAdmin, world.institutes.ssism);

  const zipBomb = buildZipWithFalsifiedSize(Buffer.alloc(21 * 1024 * 1024, 65), 100);

  const bombRes = await request(app)
    .post('/api/v1/students/import')
    .set(superSsismHeaders)
    .attach('file', zipBomb, {
      filename: 'bomb.xlsx',
      contentType: XLSX_MIME,
    });

  expect(bombRes.status).toBe(400);

  // 2) STU-2: User.signatureImage & Institute.logo protected + failed ref check fails safely
  const s = await createStudent('SSISM', 'RBF-STU2-PROT');

  const up1 = await request(app)
    .patch(`/api/v1/students/${s._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'u1.png',
      contentType: 'image/png',
    });

  expect(up1.status).toBe(200);

  const userSigFileId = up1.body.data.photo;

  await User.updateOne(
    {
      tenantId: world.tenantId,
      _id: world.users.ssismAdmin._id,
    },
    {
      $set: {
        signatureImage: userSigFileId,
      },
    },
  );

  const up2 = await request(app)
    .patch(`/api/v1/students/${s._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'u2.png',
      contentType: 'image/png',
    });

  expect(up2.status).toBe(200);

  expect(
    await File.exists({
      tenantId: world.tenantId,
      _id: userSigFileId,
    }),
  ).toBeTruthy();

  const instLogoFileId = up2.body.data.photo;

  await Institute.updateOne(
    {
      tenantId: world.tenantId,
      _id: world.institutes.ssism._id,
    },
    {
      $set: {
        logo: instLogoFileId,
      },
    },
  );

  const up3 = await request(app)
    .patch(`/api/v1/students/${s._id}/photo`)
    .set(ssismHeaders)
    .attach('photo', PNG, {
      filename: 'u3.png',
      contentType: 'image/png',
    });

  expect(up3.status).toBe(200);

  expect(
    await File.exists({
      tenantId: world.tenantId,
      _id: instLogoFileId,
    }),
  ).toBeTruthy();

  // Failed DB reference check fails safely (still returns 200, keeps file)
  const instSpy = jest.spyOn(Institute, 'exists').mockRejectedValueOnce(new Error('DB error'));

  let up4;

  try {
    up4 = await request(app)
      .patch(`/api/v1/students/${s._id}/photo`)
      .set(ssismHeaders)
      .attach('photo', PNG, {
        filename: 'u4.png',
        contentType: 'image/png',
      });
  } finally {
    instSpy.mockRestore();
  }

  expect(up4.status).toBe(200);

  // 3) STU-1: Cross-institute status probe returns 404 and audits ACCESS_DENIED_RECORD
  const ssecS = await createStudent('SSEC', 'RBF-STAT-CROSS');

  const statCross = await request(app)
    .patch(`/api/v1/students/${ssecS._id}/status`)
    .set(ssismHeaders)
    .send({
      status: STUDENT_STATUSES.LEFT,
    });

  expect(statCross.status).toBe(404);

  const statAudit = await AuditLog.findOne({
    tenantId: world.tenantId,
    action: AUDIT_ACTIONS.ACCESS_DENIED_RECORD,
    entityId: ssecS._id,
  }).lean();

  expect(statAudit).toBeTruthy();

  // 4) STU-14: Formula injection rejected on track, branch, batch, religion, previousSchool
  for (const field of ['track', 'branch', 'batch', 'religion', 'previousSchool']) {
    const fRes = await request(app)
      .post('/api/v1/students')
      .set(ssismHeaders)
      .send({
        scholarNo: `RBF-F-${field}`,
        name: 'Valid Name',
        fatherName: 'Valid Father',
        dob: '2005-01-01',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        admissionDate: '2024-07-01',
        courseId: String(world.courses.SSISM._id),
        [field]: '@SUM(1,2)',
      });

    expect(fRes.status).toBe(400);
  }
});

test('HND-2 rollback, CLR-1 non-mandatory dues, CLR-4 read-only GET, CLR-5 reapply after reject, DSH-6 & RPT-5 IST', async () => {
  // 1) HND-2 rollback restores usedByHandoverId: null on File
  const rbStudent = await createStudent('SSISM', 'RBF-HND-RB');

  const rbBatch = await InwardBatch.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
  }).lean();

  const rbDoc = await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId: rbBatch._id,
    studentId: rbStudent._id,
    documentType: 'Marksheet',
    status: DOCUMENT_STATUSES.IN_CUSTODY,
  });

  const rbFiles = await createProofPair(rbStudent._id);

  const hAuditSpy = jest
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('Simulated handover audit failure'));

  let rbRes;

  try {
    rbRes = await request(app)
      .post('/api/v1/handover')
      .set(tcClerkHeaders)
      .send({
        studentId: String(rbStudent._id),
        documentIds: [String(rbDoc._id)],
        receiverType: 'SELF',
        receiverName: 'RB Student',
        receiverMobile: '9876543210',
        receiverPhotoId: String(rbFiles.photo._id),
        signedReceiptId: String(rbFiles.receipt._id),
      });
  } finally {
    hAuditSpy.mockRestore();
  }

  expect(rbRes.status).toBe(500);

  const photoAfterRb = await File.findOne({
    tenantId: world.tenantId,
    _id: rbFiles.photo._id,
  }).lean();

  expect(photoAfterRb.usedByHandoverId).toBeNull();

  // 2) CLR-1 non-mandatory dues block eligibility + CLR-4 GET is read-only + CLR-5 reapply after TC reject
  const clrS = await createStudent('SSISM', 'RBF-CLR45');

  const appCreate = await request(app)
    .post('/api/v1/clearance/applications')
    .set(tcClerkHeaders)
    .send({
      studentId: String(clrS._id),
      lastClassAttended: 'BCA',
      leavingReason: 'Completed',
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
    });

  expect(appCreate.status).toBe(201);

  const appId = appCreate.body.data.application._id;

  // Clear all current mandatory items
  await ClearanceItem.updateMany(
    {
      tenantId: world.tenantId,
      applicationId: appId,
    },
    {
      $set: {
        status: CLEARANCE_STATUSES.CLEAR,
        amountDue: 0,
      },
    },
  );

  // Add a non-mandatory department with outstanding dues -> must block eligibility!
  const optDept = await Department.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    name: 'Hostel Optional',
    mandatory: false,
  });

  await ClearanceItem.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    applicationId: appId,
    studentId: clrS._id,
    departmentId: optDept._id,
    status: CLEARANCE_STATUSES.NOT_CLEAR,
    remark: 'Hostel fee due',
    amountDue: 500,
  });

  const eligWithDues = await request(app)
    .get(`/api/v1/students/${clrS._id}/tc-eligibility`)
    .set(tcClerkHeaders);

  expect(eligWithDues.status).toBe(200);
  expect(eligWithDues.body.data.eligible).toBe(false);

  // CLR-4: Adding a new mandatory department & calling GET /tc-eligibility must NOT write ClearanceItem rows
  const newMandDept = await Department.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    name: 'New Mandatory Lab',
    mandatory: true,
  });

  const countBeforeGet = await ClearanceItem.countDocuments({
    tenantId: world.tenantId,
    applicationId: appId,
  });

  const eligAfterNewDept = await request(app)
    .get(`/api/v1/students/${clrS._id}/tc-eligibility`)
    .set(tcClerkHeaders);

  expect(eligAfterNewDept.status).toBe(200);
  expect(eligAfterNewDept.body.data.eligible).toBe(false);

  const countAfterGet = await ClearanceItem.countDocuments({
    tenantId: world.tenantId,
    applicationId: appId,
  });

  expect(countAfterGet).toBe(countBeforeGet);

  // Clean up extra departments so other tests stay isolated
  await Department.deleteMany({
    tenantId: world.tenantId,
    _id: {
      $in: [optDept._id, newMandDept._id],
    },
  });

  // CLR-5: Rejected TC releases application so student can reapply
  await TC.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    studentId: clrS._id,
    clearanceApplicationId: appId,
    status: 'rejected',
    rejectionReason: 'Correction needed',
  });

  const reapplyRes = await request(app)
    .post('/api/v1/clearance/applications')
    .set(tcClerkHeaders)
    .send({
      studentId: String(clrS._id),
      lastClassAttended: 'BCA',
      leavingReason: 'Reapplied',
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
    });

  expect(reapplyRes.status).toBe(201);

  // 3) RPT-5: IST date boundaries for 2026-12-01 (start 2026-11-30T18:30:00Z, end 2026-12-01T18:29:59.999Z)
  const istStudent = await createStudent('SSISM', 'RBF-IST-01');

  const createIstBatch = async (isoTime) => {
    const b = await InwardBatch.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      examTerm: 'IST Test',
      examSession: {
        month: 12,
        year: 2026,
      },
      documentType: 'Marksheet',
      receivedDate: new Date(isoTime),
      receivedBy: world.users.ssismAdmin._id,
      referenceNumber: `IST-${isoTime}`,
    });

    return InwardDocument.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      batchId: b._id,
      studentId: istStudent._id,
      documentType: 'Marksheet',
      status: DOCUMENT_STATUSES.NOT_RECEIVED,
      missingDetails: {
        reason: 'ABSENT',
        followUpDate: new Date('2026-12-10'),
      },
    });
  };

  await createIstBatch('2026-11-30T18:29:59.999Z'); // Prev IST day (excluded)
  await createIstBatch('2026-11-30T18:30:00.000Z'); // IST 00:00:00 (included)
  await createIstBatch('2026-12-01T18:29:59.999Z'); // IST 23:59:59.999 (included)
  await createIstBatch('2026-12-01T18:30:00.000Z'); // Next IST day (excluded)

  const istRes = await request(app).get('/api/v1/reports/not-received').set(ssismHeaders).query({
    search: 'RBF-IST-01',
    fromDate: '2026-12-01',
    toDate: '2026-12-01',
  });

  expect(istRes.status).toBe(200);
  expect(istRes.body.data).toHaveLength(2);
  expect(istRes.body.meta.total).toBe(2);
});
