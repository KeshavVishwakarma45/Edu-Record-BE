import request from 'supertest';
import { createApp } from '../src/app.js';
import { InwardBatch, InwardDocument } from '../src/modules/inward/inward.model.js';
import { Student } from '../src/modules/students/student.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { DOCUMENT_STATUSES } from '../src/constants/statuses.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor } from './helpers/fixtures.js';

const app = createApp();
let world;
let headers;
let student;
let batch;
let document;

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  headers = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);
  student = await Student.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    scholarNo: 'INW-RACE-001',
    name: 'Inward Race Student',
    fatherName: 'Parent Name',
    dob: new Date('2005-01-01'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });
  batch = await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    examTerm: 'Annual',
    examSession: { month: 5, year: 2026 },
    documentType: 'Marksheet',
    receivedDate: new Date('2026-05-01'),
    receivedBy: world.users.ssismAdmin._id,
  });
  document = await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId: batch._id,
    studentId: student._id,
    documentType: 'Marksheet',
    status: DOCUMENT_STATUSES.EXPECTED,
  });
});

afterAll(stopDb);

test('only one of concurrent receive and mark-missing requests can change an Expected document', async () => {
  const [receiveResponse, missingResponse] = await Promise.all([
    request(app)
      .post(`/api/v1/inward-batches/${batch._id}/receipts`)
      .set(headers)
      .send({ studentId: String(student._id), documentSerialNo: 'SER-001' }),
    request(app)
      .post(`/api/v1/inward-batches/${batch._id}/missing`)
      .set(headers)
      .send({
        studentId: String(student._id),
        reason: 'ABSENT',
        followUpDate: '2026-12-01',
      }),
  ]);

  const statuses = [receiveResponse.status, missingResponse.status].sort();
  expect(statuses).toEqual([200, 409]);

  const saved = await InwardDocument.findOne({
    tenantId: world.tenantId,
    _id: document._id,
  }).lean();
  expect([DOCUMENT_STATUSES.IN_CUSTODY, DOCUMENT_STATUSES.NOT_RECEIVED]).toContain(saved.status);
  const changes = await AuditLog.countDocuments({
    tenantId: world.tenantId,
    entity: 'inward document',
    entityId: document._id,
  });
  expect(changes).toBe(1);
});

test('creating an inward batch creates Expected rows for every active student in the course', async () => {
  const secondStudent = await Student.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    scholarNo: 'INW-RACE-002',
    name: 'Second Inward Student',
    fatherName: 'Parent Name',
    dob: new Date('2005-01-01'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });

  const response = await request(app)
    .post('/api/v1/inward-batches')
    .set(headers)
    .send({
      universityId: String(world.affiliations.SSISM.universityId),
      courseId: String(world.courses.SSISM._id),
      examTerm: 'Supplementary',
      examSession: { month: 6, year: 2026 },
      documentType: 'Marksheet',
      receivedDate: '2026-06-01',
      referenceNumber: 'INW-EXPECTED-001',
    });

  expect(response.status).toBe(201);
  const rows = await InwardDocument.find({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId: response.body.data._id,
  }).lean();
  expect(rows).toHaveLength(2);
  expect(
    rows.map((row) => row.status).every((status) => status === DOCUMENT_STATUSES.EXPECTED),
  ).toBe(true);
  expect(rows.map((row) => String(row.studentId))).toContain(String(secondStudent._id));
  expect(
    await AuditLog.exists({
      tenantId: world.tenantId,
      entity: 'inward batch',
      entityId: response.body.data._id,
    }),
  ).not.toBeNull();
});

test('PATCH missing details cannot transition an Expected document to Not received', async () => {
  const fixture = await createInwardFixture();
  const res = await request(app)
    .patch(`/api/v1/inward-batches/${fixture.batch._id}/missing/${fixture.document._id}`)
    .set(headers)
    .send({ reason: 'ABSENT', followUpDate: '2026-12-01' });
  expect(res.status).toBe(409);
  const unchanged = await InwardDocument.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    _id: fixture.document._id,
  }).lean();
  expect(unchanged.status).toBe(DOCUMENT_STATUSES.EXPECTED);
});

test('receiving a missing document rejects a batch with a different exam term', async () => {
  await InwardDocument.updateOne(
    { tenantId: world.tenantId, instituteId: world.institutes.ssism._id, _id: document._id },
    {
      $set: {
        status: DOCUMENT_STATUSES.NOT_RECEIVED,
        missingDetails: { reason: 'ABSENT', followUpDate: new Date('2026-12-01') },
      },
    },
  );
  const otherBatch = await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    examTerm: 'Supplementary',
    examSession: { month: 5, year: 2026 },
    documentType: 'Marksheet',
    receivedDate: new Date('2026-05-01'),
    receivedBy: world.users.ssismAdmin._id,
  });
  const res = await request(app)
    .post(`/api/v1/inward-batches/${otherBatch._id}/missing/${document._id}/receive`)
    .set(headers)
    .send({ documentSerialNo: 'SER-002' });
  expect(res.status).toBe(400);
});

let inwardFixtureCounter = 0;

async function createInwardFixture({
  status = DOCUMENT_STATUSES.EXPECTED,
  examTerm = 'Annual',
} = {}) {
  inwardFixtureCounter += 1;
  const createdStudent = await Student.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    scholarNo: `INW-FLOW-${String(inwardFixtureCounter).padStart(3, '0')}`,
    name: 'Inward Flow Student',
    fatherName: 'Parent Name',
    dob: new Date('2005-01-01'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });
  const createdBatch = await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    examTerm,
    examSession: { month: 5, year: 2026 },
    documentType: 'Marksheet',
    receivedDate: new Date('2026-05-01'),
    receivedBy: world.users.ssismAdmin._id,
  });
  const createdDocument = await InwardDocument.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    batchId: createdBatch._id,
    studentId: createdStudent._id,
    documentType: 'Marksheet',
    status,
    ...(status === DOCUMENT_STATUSES.NOT_RECEIVED
      ? {
          missingDetails: {
            reason: 'ABSENT',
            otherReason: '',
            followUpDate: new Date('2026-12-01'),
          },
        }
      : {}),
  });
  return { student: createdStudent, batch: createdBatch, document: createdDocument };
}

test('receives an Expected document, then updates its serial and storage location', async () => {
  const fixture = await createInwardFixture();
  const received = await request(app)
    .post(`/api/v1/inward-batches/${fixture.batch._id}/receipts`)
    .set(headers)
    .send({
      studentId: String(fixture.student._id),
      documentSerialNo: 'FLOW-SERIAL-001',
      storageLocation: { almirah: 'A-1', fileNo: 'F-10' },
    });

  expect(received.status).toBe(200);
  expect(received.body.data.status).toBe(DOCUMENT_STATUSES.IN_CUSTODY);
  expect(received.body.data.documentSerialNo).toBe('FLOW-SERIAL-001');
  expect(received.body.data.custodyDate).toBeTruthy();

  const updated = await request(app)
    .patch(`/api/v1/inward-batches/${fixture.batch._id}/receipts/${fixture.document._id}`)
    .set(headers)
    .send({
      documentSerialNo: 'FLOW-SERIAL-002',
      storageLocation: { almirah: 'A-2', fileNo: 'F-11' },
    });
  expect(updated.status).toBe(200);
  expect(updated.body.data.documentSerialNo).toBe('FLOW-SERIAL-002');
  expect(updated.body.data.storageLocation).toMatchObject({ almirah: 'A-2', fileNo: 'F-11' });
});

test('marks an Expected document missing, edits follow-up details and lists it as pending', async () => {
  const fixture = await createInwardFixture();
  const marked = await request(app)
    .post(`/api/v1/inward-batches/${fixture.batch._id}/missing`)
    .set(headers)
    .send({
      studentId: String(fixture.student._id),
      reason: 'ABSENT',
      followUpDate: '2026-12-01',
    });
  expect(marked.status).toBe(200);
  expect(marked.body.data.status).toBe(DOCUMENT_STATUSES.NOT_RECEIVED);

  const missingList = await request(app)
    .get(`/api/v1/inward-batches/${fixture.batch._id}/missing`)
    .set(headers);
  expect(missingList.status).toBe(200);
  expect(missingList.body.data.rows).toHaveLength(1);

  const updated = await request(app)
    .patch(`/api/v1/inward-batches/${fixture.batch._id}/missing/${fixture.document._id}`)
    .set(headers)
    .send({ followUpDate: '2026-12-15' });
  expect(updated.status).toBe(200);
  expect(new Date(updated.body.data.missingDetails.followUpDate).toISOString().slice(0, 10)).toBe(
    '2026-12-15',
  );

  const pending = await request(app).get('/api/v1/inward-batches/pending').set(headers);
  expect(pending.status).toBe(200);
  expect(pending.body.data.some((row) => String(row._id) === String(fixture.document._id))).toBe(
    true,
  );
});

test('receives a missing document in a matching later batch', async () => {
  const fixture = await createInwardFixture({ status: DOCUMENT_STATUSES.NOT_RECEIVED });
  const laterBatch = await InwardBatch.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    examTerm: fixture.batch.examTerm,
    examSession: fixture.batch.examSession,
    documentType: fixture.batch.documentType,
    receivedDate: new Date('2026-06-01'),
    receivedBy: world.users.ssismAdmin._id,
  });

  const response = await request(app)
    .post(`/api/v1/inward-batches/${laterBatch._id}/missing/${fixture.document._id}/receive`)
    .set(headers)
    .send({ documentSerialNo: 'FLOW-LATE-001' });
  expect(response.status).toBe(200);
  expect(response.body.data.status).toBe(DOCUMENT_STATUSES.IN_CUSTODY);
  expect(String(response.body.data.receivedInBatchId)).toBe(String(laterBatch._id));
});

test('cross-institute student IDs are returned as 404 and audited', async () => {
  const otherStudent = await Student.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssec._id,
    universityId: world.affiliations.SSEC.universityId,
    courseId: world.courses.SSEC._id,
    scholarNo: 'INW-CROSS-001',
    name: 'Other Institute Student',
    fatherName: 'Parent Name',
    dob: new Date('2005-01-01'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });
  const response = await request(app)
    .post(`/api/v1/inward-batches/${batch._id}/receipts`)
    .set(headers)
    .send({ studentId: String(otherStudent._id), documentSerialNo: 'CROSS-001' });
  expect(response.status).toBe(404);
  expect(
    await AuditLog.exists({
      tenantId: world.tenantId,
      action: 'ACCESS_DENIED_RECORD',
      entity: 'student',
      entityId: otherStudent._id,
    }),
  ).not.toBeNull();
});
