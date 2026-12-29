import request from 'supertest';
import { createApp } from '../src/app.js';
import { File } from '../src/modules/files/file.model.js';
import { University } from '../src/modules/institutes/university.model.js';
import { Affiliation } from '../src/modules/institutes/affiliation.model.js';
import { Course } from '../src/modules/courses/course.model.js';
import { Student } from '../src/modules/students/student.model.js';
import { User } from '../src/modules/users/user.model.js';
import { InwardDocument } from '../src/modules/inward/inward.model.js';
import { OWNER_TYPES } from '../src/constants/ownerTypes.js';
import { USER_STATUSES, STUDENT_STATUSES, DOCUMENT_STATUSES } from '../src/constants/statuses.js';
import { COURSE_PATTERNS } from '../src/constants/coursePatterns.js';
import { GENDERS } from '../src/constants/genders.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, loginAs, headersFor } from './helpers/fixtures.js';

const app = createApp();

let world;
let ssismHeaders;

const validBatch = (overrides = {}) => ({
  universityId: String(world.affiliations.SSISM.universityId),
  courseId: String(world.courses.SSISM._id),
  examTerm: 'Semester 1',
  examSession: {
    month: 11,
    year: 2026,
  },
  documentType: 'Marksheet',
  receivedDate: '2026-11-20',
  ...overrides,
});

beforeAll(async () => {
  await startDb();

  world = await createWorld();

  const token = await loginAs(app, world.users.admin);

  ssismHeaders = {
    Authorization: `Bearer ${token}`,
    'X-Institute-Id': String(world.institutes.ssism._id),
  };
});

afterAll(async () => {
  await stopDb();
});

describe('Inward batch validation (INW-3)', () => {
  test('SSISM cannot create a batch using SSEC course', async () => {
    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          courseId: String(world.courses.SSEC._id),
        }),
      );

    expect(res.status).toBe(400);
  });

  test('SSISM cannot use a university not affiliated with it', async () => {
    const otherUniversity = await University.create({
      name: 'Other University',
      shortCode: 'OTHER',
      enrollmentLabel: 'Other Enrollment No.',
    });

    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          universityId: String(otherUniversity._id),
        }),
      );

    expect(res.status).toBe(400);
  });

  test('course and selected university affiliation must match', async () => {
    const anotherUniversity = await University.create({
      name: 'Another University',
      shortCode: 'ANOTHER',
      enrollmentLabel: 'Another University Enrollment No.',
    });

    await Affiliation.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: anotherUniversity._id,
      fromYear: 2020,
    });

    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          universityId: String(anotherUniversity._id),
        }),
      );

    expect(res.status).toBe(400);
  });

  test('SSISM cannot use a covering-letter file belonging to SSEC', async () => {
    const ssecFile = await File.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssec._id,
      storageKey: 'test/ssec-letter.png',
      originalName: 'letter.png',
      mimeType: 'image/png',
      size: 100,
    });

    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          coveringLetterFileId: String(ssecFile._id),
        }),
      );

    expect(res.status).toBe(400);
  });
});

describe('Inward batch and document workflow', () => {
  let studentA;
  let studentB;
  let ssecHeaders;
  let createdBatchId;

  beforeAll(async () => {
    ssecHeaders = await headersFor(app, world.users.admin, world.institutes.ssec);

    studentA = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'INW-STU-001',
      name: 'Student One',
      fatherName: 'Father One',
      motherName: 'Mother One',
      dob: new Date('2004-01-01'),
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: new Date('2023-07-01'),
    });

    studentB = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'INW-STU-002',
      name: 'Student Two',
      fatherName: 'Father Two',
      motherName: 'Mother Two',
      dob: new Date('2004-02-02'),
      gender: GENDERS.FEMALE,
      category: CATEGORIES.OBC,
      admissionDate: new Date('2023-07-01'),
    });
  });

  test('creates batch and automatically generates Expected InwardDocument rows (INW-1, INW-2)', async () => {
    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          referenceNumber: 'REF-FLOW-001',
        }),
      );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data._id).toBeDefined();

    createdBatchId = res.body.data._id;

    const docs = await InwardDocument.find({
      tenantId: world.tenantId,
      batchId: createdBatchId,
    }).lean();

    expect(docs.length).toBe(2);
    expect(docs.every((d) => d.status === DOCUMENT_STATUSES.EXPECTED)).toBe(true);
  });

  test('GET /inward-batches returns batch listing', async () => {
    const res = await request(app).get('/api/v1/inward-batches').set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);

    const batch = res.body.data.find((item) => item._id === createdBatchId);

    expect(batch).toBeDefined();
    expect(batch.referenceNumber).toBe('REF-FLOW-001');
    expect(batch.universityId.name).toBeDefined();
    expect(batch.universityId.shortCode).toBeDefined();

    expect(res.body.meta.total).toBeGreaterThan(0);
  });

  test('GET /inward-batches/:id returns batch details', async () => {
    const res = await request(app)
      .get(`/api/v1/inward-batches/${createdBatchId}`)
      .set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    expect(res.body.data._id).toBe(createdBatchId);
    expect(res.body.data.referenceNumber).toBe('REF-FLOW-001');
    expect(res.body.data.documentType).toBe('Marksheet');

    expect(res.body.data.universityId.name).toBeDefined();
    expect(res.body.data.universityId.shortCode).toBeDefined();
  });

  test('GET /:id/students returns expected students with populated student data', async () => {
    const res = await request(app)
      .get(`/api/v1/inward-batches/${createdBatchId}/students`)
      .set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(2);
    expect(res.body.data[0].studentId.scholarNo).toBeDefined();
  });

  test('POST /:id/receipts marks expected document as In custody (INW-4)', async () => {
    const res = await request(app)
      .post(`/api/v1/inward-batches/${createdBatchId}/receipts`)
      .set(ssismHeaders)
      .send({
        studentId: String(studentA._id),
        documentSerialNo: 'SN-001',
        storageLocation: {
          almirah: 'ALM-1',
          fileNo: 'F-01',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe(DOCUMENT_STATUSES.IN_CUSTODY);
  });

  test('POST /:id/receipts returns 409 if document is already received (atomic check)', async () => {
    const res = await request(app)
      .post(`/api/v1/inward-batches/${createdBatchId}/receipts`)
      .set(ssismHeaders)
      .send({
        studentId: String(studentA._id),
        documentSerialNo: 'SN-001-DUPLICATE',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });

  test('PATCH /:id/receipts/:receiptId updates a received receipt', async () => {
    const receipt = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: createdBatchId,
      studentId: studentA._id,
    });

    expect(receipt).not.toBeNull();

    const res = await request(app)
      .patch(`/api/v1/inward-batches/${createdBatchId}/receipts/${receipt._id}`)
      .set(ssismHeaders)
      .send({
        documentSerialNo: 'SN-UPDATED-001',
        storageLocation: {
          almirah: 'ALM-02',
          fileNo: 'F-15',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const updated = await InwardDocument.findOne({
      tenantId: world.tenantId,
      _id: receipt._id,
    }).lean();

    expect(updated.documentSerialNo).toBe('SN-UPDATED-001');
    expect(updated.storageLocation.almirah).toBe('ALM-02');
    expect(updated.storageLocation.fileNo).toBe('F-15');
  });

  test('PATCH /:id/receipts/:receiptId rejects an empty body', async () => {
    const receipt = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: createdBatchId,
      studentId: studentA._id,
    });

    const res = await request(app)
      .patch(`/api/v1/inward-batches/${createdBatchId}/receipts/${receipt._id}`)
      .set(ssismHeaders)
      .send({});

    expect(res.status).toBe(400);
  });

  test('PATCH /:id/receipts/:receiptId rejects a document that is not received', async () => {
    const missingDoc = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: createdBatchId,
      studentId: studentB._id,
    });

    const res = await request(app)
      .patch(`/api/v1/inward-batches/${createdBatchId}/receipts/${missingDoc._id}`)
      .set(ssismHeaders)
      .send({
        documentSerialNo: 'SHOULD-NOT-UPDATE',
      });

    expect(res.status).toBe(409);
  });

  test('POST /:id/missing marks expected document as Not received (INW-4, SEC-19)', async () => {
    const res = await request(app)
      .post(`/api/v1/inward-batches/${createdBatchId}/missing`)
      .set(ssismHeaders)
      .send({
        studentId: String(studentB._id),
        reason: 'ABSENT',
        followUpDate: '2026-12-01',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe(DOCUMENT_STATUSES.NOT_RECEIVED);
    expect(res.body.data.missingDetails.reason).toBe('ABSENT');
  });

  test('POST /:id/missing returns 409 if document is not in Expected status', async () => {
    const res = await request(app)
      .post(`/api/v1/inward-batches/${createdBatchId}/missing`)
      .set(ssismHeaders)
      .send({
        studentId: String(studentB._id),
        reason: 'NOT_PRINTED',
        followUpDate: '2026-12-15',
      });

    expect(res.status).toBe(409);
  });

  test('GET /api/v1/inward-pending lists pending documents with populated student and batch', async () => {
    const res = await request(app).get('/api/v1/inward-batches/pending').set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);

    const pendingDoc = res.body.data.find(
      (doc) => String(doc.studentId?._id) === String(studentB._id),
    );

    expect(pendingDoc).toBeDefined();
    expect(pendingDoc.status).toBe(DOCUMENT_STATUSES.NOT_RECEIVED);
    expect(pendingDoc.missingDetails.reason).toBe('ABSENT');
    expect(pendingDoc.studentId).toMatchObject({
      _id: String(studentB._id),
      scholarNo: studentB.scholarNo,
      name: studentB.name,
    });
    expect(pendingDoc.batchId).toMatchObject({
      _id: String(createdBatchId),
      examTerm: 'Semester 1',
      documentType: 'Marksheet',
    });
  });

  test('GET /:id/counts returns aggregate status counts (INW-7)', async () => {
    const res = await request(app)
      .get(`/api/v1/inward-batches/${createdBatchId}/counts`)
      .set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      expected: 0,
      received: 1,
      missing: 1,
      total: 2,
    });
  });

  test('GET /:id/missing lists not received documents', async () => {
    const res = await request(app)
      .get(`/api/v1/inward-batches/${createdBatchId}/missing`)
      .set(ssismHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.rows.length).toBe(1);
    expect(res.body.data.rows[0].missingDetails.reason).toBe('ABSENT');
  });

  test('PATCH /:id/missing/:missingId updates missing document details', async () => {
    const missingDoc = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: createdBatchId,
      studentId: studentB._id,
    });

    const res = await request(app)
      .patch(`/api/v1/inward-batches/${createdBatchId}/missing/${missingDoc._id}`)
      .set(ssismHeaders)
      .send({
        reason: 'NOT_PRINTED',
        followUpDate: '2026-12-20',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const updated = await InwardDocument.findOne({
      tenantId: world.tenantId,
      _id: missingDoc._id,
    }).lean();

    expect(updated.status).toBe(DOCUMENT_STATUSES.NOT_RECEIVED);
    expect(updated.missingDetails.reason).toBe('NOT_PRINTED');
  });

  test('POST /:newBatchId/missing/:missingId/receive receives a previously missing document', async () => {
    const missingDoc = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: createdBatchId,
      studentId: studentB._id,
    });

    const newBatchRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          referenceNumber: 'REF-FLOW-002',
        }),
      );

    expect(newBatchRes.status).toBe(201);

    const newBatchId = newBatchRes.body.data._id;

    const res = await request(app)
      .post(`/api/v1/inward-batches/${newBatchId}/missing/${missingDoc._id}/receive`)
      .set(ssismHeaders)
      .send({
        documentSerialNo: 'SN-RECOVERED-001',
        storageLocation: {
          almirah: 'ALM-03',
          fileNo: 'F-20',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe(DOCUMENT_STATUSES.IN_CUSTODY);

    const updated = await InwardDocument.findOne({
      tenantId: world.tenantId,
      _id: missingDoc._id,
    }).lean();

    expect(updated.status).toBe(DOCUMENT_STATUSES.IN_CUSTODY);
    expect(String(updated.receivedInBatchId)).toBe(String(newBatchId));
    expect(updated.documentSerialNo).toBe('SN-RECOVERED-001');
  });

  test('cross-institute isolation: SSEC cannot access SSISM inward batch', async () => {
    const res = await request(app).get(`/api/v1/inward-batches/${createdBatchId}`).set(ssecHeaders);

    expect(res.status).toBe(404);
  });
});

describe('Inward batch university derivation and institute-scoped list (B9)', () => {
  let examClerkHeaders;
  let ssecOnlyUniversity;

  beforeAll(async () => {
    const examClerk = await User.create({
      tenantId: world.tenantId,
      name: 'SSISM Exam Clerk',
      email: 'examclerk@ssism.test',
      passwordHash: world.users.ssismAdmin.passwordHash,
      status: USER_STATUSES.ACTIVE,
      access: [
        {
          ownerType: OWNER_TYPES.INSTITUTE,
          ownerId: world.institutes.ssism._id,
          roleId: world.roles.SSISM['Exam Clerk']._id,
        },
      ],
    });

    examClerkHeaders = await headersFor(app, examClerk, world.institutes.ssism);

    ssecOnlyUniversity = await University.create({
      name: 'SSEC Only University',
      shortCode: 'SSECU',
      enrollmentLabel: 'SSEC Enrollment No.',
    });

    await Affiliation.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssec._id,
      universityId: ssecOnlyUniversity._id,
      fromYear: 2022,
    });
  });

  test('Exam Clerk can list only current institute-affiliated universities', async () => {
    const res = await request(app).get('/api/v1/inward-batches/universities').set(examClerkHeaders);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const ids = res.body.data.map((item) => item.value);
    expect(ids).toContain(String(world.affiliations.SSISM.universityId));
    expect(ids).not.toContain(String(ssecOnlyUniversity._id));
  });

  test('Exam Clerk can create batch without universityId when derived from course affiliation', async () => {
    const student = await Student.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: world.courses.SSISM._id,
      scholarNo: 'INW-B9-001',
      name: 'B9 Student',
      fatherName: 'Father B9',
      motherName: 'Mother B9',
      dob: new Date('2004-01-01'),
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: new Date('2023-07-01'),
    });

    const payload = validBatch({ referenceNumber: 'REF-B9-DERIVED' });
    delete payload.universityId;

    const res = await request(app)
      .post('/api/v1/inward-batches')
      .set(examClerkHeaders)
      .send(payload);

    expect(res.status).toBe(201);
    expect(String(res.body.data.universityId._id)).toBe(
      String(world.affiliations.SSISM.universityId),
    );

    const expectedDoc = await InwardDocument.findOne({
      tenantId: world.tenantId,
      batchId: res.body.data._id,
      studentId: student._id,
    }).lean();

    expect(expectedDoc).not.toBeNull();
    expect(expectedDoc.status).toBe(DOCUMENT_STATUSES.EXPECTED);
  });

  test('rejects batch creation when course has no resolved affiliation and universityId is missing or cross-institute', async () => {
    const unlinkedCourse = await Course.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      affiliationId: world.institutes.ssism._id, // non-Affiliation id simulates missing affiliation
      name: 'Unlinked Course',
      shortCode: 'UNL',
      pattern: COURSE_PATTERNS.YEAR,
      duration: 3,
    });

    const missingUnivPayload = validBatch({
      courseId: String(unlinkedCourse._id),
      referenceNumber: 'REF-B9-UNLINKED-MISSING',
    });
    delete missingUnivPayload.universityId;

    const missingRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(examClerkHeaders)
      .send(missingUnivPayload);

    expect(missingRes.status).toBe(400);

    const crossInstRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(examClerkHeaders)
      .send(
        validBatch({
          courseId: String(unlinkedCourse._id),
          universityId: String(ssecOnlyUniversity._id),
          referenceNumber: 'REF-B9-UNLINKED-CROSS',
        }),
      );

    expect(crossInstRes.status).toBe(400);

    const validRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(examClerkHeaders)
      .send(
        validBatch({
          courseId: String(unlinkedCourse._id),
          universityId: String(world.affiliations.SSISM.universityId),
          referenceNumber: 'REF-B9-UNLINKED-OK',
        }),
      );

    expect(validRes.status).toBe(201);
    expect(String(validRes.body.data.universityId._id)).toBe(
      String(world.affiliations.SSISM.universityId),
    );
  });
});

describe('Inward expected list filtering (B12)', () => {
  test('includes only active (Studying) students and skips students who already hold the document for the term and session', async () => {
    const b12Course = await Course.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      affiliationId: world.affiliations.SSISM._id,
      name: 'B12 Test Course',
      shortCode: 'B12C',
      pattern: COURSE_PATTERNS.SEMESTER,
      duration: 6,
    });

    const baseStudent = {
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      universityId: world.affiliations.SSISM.universityId,
      courseId: b12Course._id,
      fatherName: 'Father',
      motherName: 'Mother',
      dob: new Date('2004-03-03'),
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: new Date('2023-07-01'),
    };

    const heldInCustodyStudent = await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-001',
      name: 'Held In Custody',
      status: STUDENT_STATUSES.STUDYING,
    });

    const heldIssuedStudent = await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-002',
      name: 'Held Issued',
      status: STUDENT_STATUSES.STUDYING,
    });

    const missingStudent = await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-003',
      name: 'Missing Doc Student',
      status: STUDENT_STATUSES.STUDYING,
    });

    await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-004',
      name: 'Left Student',
      status: STUDENT_STATUSES.LEFT,
    });

    await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-005',
      name: 'TC Issued Student',
      status: STUDENT_STATUSES.TC_ISSUED,
    });

    await Student.create({
      ...baseStudent,
      scholarNo: 'B12-STU-006',
      name: 'Deleted Student',
      status: STUDENT_STATUSES.STUDYING,
      deletedAt: new Date(),
    });

    // Batch 1: Marksheet, Semester 1, 11/2026
    const batch1Res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          courseId: String(b12Course._id),
          examTerm: 'Semester 1',
          examSession: { month: 11, year: 2026 },
          documentType: 'Marksheet',
          referenceNumber: 'REF-B12-1',
        }),
      );

    expect(batch1Res.status).toBe(201);

    const batch1Docs = await InwardDocument.find({
      tenantId: world.tenantId,
      batchId: batch1Res.body.data._id,
    }).lean();

    // Only the 3 active, non-deleted Studying students should be included.
    expect(batch1Docs.map((d) => String(d.studentId)).sort()).toEqual(
      [heldInCustodyStudent._id, heldIssuedStudent._id, missingStudent._id].map(String).sort(),
    );

    // Mark first as In custody, second as Issued, third as Not received.
    await InwardDocument.updateOne(
      {
        tenantId: world.tenantId,
        batchId: batch1Res.body.data._id,
        studentId: heldInCustodyStudent._id,
      },
      { $set: { status: DOCUMENT_STATUSES.IN_CUSTODY } },
    );
    await InwardDocument.updateOne(
      {
        tenantId: world.tenantId,
        batchId: batch1Res.body.data._id,
        studentId: heldIssuedStudent._id,
      },
      { $set: { status: DOCUMENT_STATUSES.ISSUED } },
    );
    await InwardDocument.updateOne(
      {
        tenantId: world.tenantId,
        batchId: batch1Res.body.data._id,
        studentId: missingStudent._id,
      },
      { $set: { status: DOCUMENT_STATUSES.NOT_RECEIVED } },
    );

    // Batch 2: Same documentType, examTerm, and examSession -> skips students who already hold it.
    const batch2Res = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          courseId: String(b12Course._id),
          examTerm: 'Semester 1',
          examSession: { month: 11, year: 2026 },
          documentType: 'Marksheet',
          referenceNumber: 'REF-B12-2',
        }),
      );

    expect(batch2Res.status).toBe(201);

    const batch2Docs = await InwardDocument.find({
      tenantId: world.tenantId,
      batchId: batch2Res.body.data._id,
    }).lean();

    expect(batch2Docs).toHaveLength(1);
    expect(String(batch2Docs[0].studentId)).toBe(String(missingStudent._id));

    // Different documentType, term, or session still includes all 3 Studying students.
    const diffTermRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          courseId: String(b12Course._id),
          examTerm: 'Semester 2',
          examSession: { month: 11, year: 2026 },
          documentType: 'Marksheet',
          referenceNumber: 'REF-B12-3',
        }),
      );

    expect(diffTermRes.status).toBe(201);
    const diffTermDocs = await InwardDocument.find({
      tenantId: world.tenantId,
      batchId: diffTermRes.body.data._id,
    }).lean();
    expect(diffTermDocs).toHaveLength(3);

    const diffSessionRes = await request(app)
      .post('/api/v1/inward-batches')
      .set(ssismHeaders)
      .send(
        validBatch({
          courseId: String(b12Course._id),
          examTerm: 'Semester 1',
          examSession: { month: 5, year: 2027 },
          documentType: 'Marksheet',
          referenceNumber: 'REF-B12-4',
        }),
      );

    expect(diffSessionRes.status).toBe(201);
    const diffSessionDocs = await InwardDocument.find({
      tenantId: world.tenantId,
      batchId: diffSessionRes.body.data._id,
    }).lean();
    expect(diffSessionDocs).toHaveLength(3);
  });
});
