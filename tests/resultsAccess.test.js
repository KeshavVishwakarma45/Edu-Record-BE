import { Student } from '../src/modules/students/student.model.js';
import * as resultService from '../src/modules/results/result.service.js';

import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { RESULT_STATUSES } from '../src/constants/resultStatuses.js';

import { startDb, stopDb } from './helpers/db.js';
import { createWorld } from './helpers/fixtures.js';

let world;
let ssismStudent;
let createdResultId;

function makeReq(roleName, institute = world.institutes.ssism, extra = {}) {
  const role = world.roles.SSISM[roleName];
  return {
    user: {
      id: world.users.admin._id,
      tenantId: world.tenantId,
    },
    scope: {
      tenantId: world.tenantId,
      instituteId: institute._id,
      permissions: role.permissions,
      departmentIds: [],
    },
    query: {},
    ip: '127.0.0.1',
    ...extra,
  };
}

beforeAll(async () => {
  await startDb();
  world = await createWorld();

  ssismStudent = await Student.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    scholarNo: 'RES-STU-001',
    name: 'Result Student',
    fatherName: 'Father Name',
    motherName: 'Mother Name',
    dob: new Date('2004-06-15'),
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });
});

afterAll(async () => {
  await stopDb();
});

describe('Results authorization helper (ensureResultsAccess)', () => {
  test('Exam Clerk can create, read, update, and view summary of results', async () => {
    const examClerkReq = makeReq('Exam Clerk');

    const created = await resultService.create(examClerkReq, {
      studentId: ssismStudent._id,
      courseId: world.courses.SSISM._id,
      examTerm: 'Sem I',
      session: '2025-26',
      resultStatus: RESULT_STATUSES.PASS,
      division: 'First',
      resultDate: new Date('2026-06-01'),
    });

    createdResultId = created._id;
    expect(created.resultStatus).toBe(RESULT_STATUSES.PASS);

    const listed = await resultService.list(examClerkReq);
    expect(listed.rows.length).toBe(1);

    const fetched = await resultService.getById(examClerkReq, createdResultId);
    expect(String(fetched._id)).toBe(String(createdResultId));

    const byStudent = await resultService.getStudentResult(examClerkReq, ssismStudent._id, {
      examTerm: 'Sem I',
      session: '2025-26',
    });
    expect(byStudent.resultStatus).toBe(RESULT_STATUSES.PASS);

    const summary = await resultService.getSummary(examClerkReq);
    expect(summary.length).toBe(1);
    expect(summary[0]).toMatchObject({ total: 1, pass: 1, atkt: 0, fail: 0 });

    const updated = await resultService.update(examClerkReq, createdResultId, {
      resultStatus: RESULT_STATUSES.ATKT,
      atktSubjects: ['Maths'],
    });
    expect(updated.resultStatus).toBe(RESULT_STATUSES.ATKT);
  });

  test('Principal can read results and summary, but cannot create or update (403)', async () => {
    const principalReq = makeReq('Principal');

    const listed = await resultService.list(principalReq);
    expect(listed.rows.length).toBe(1);

    const summary = await resultService.getSummary(principalReq);
    expect(summary.length).toBe(1);

    await expect(
      resultService.create(principalReq, {
        studentId: ssismStudent._id,
        courseId: world.courses.SSISM._id,
        examTerm: 'Sem II',
        session: '2025-26',
        resultStatus: RESULT_STATUSES.PASS,
        resultDate: new Date('2026-06-01'),
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      resultService.update(principalReq, createdResultId, {
        resultStatus: RESULT_STATUSES.FAIL,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  test.each(['TC Clerk', 'Accounts', 'Department In-charge'])(
    '%s is denied both read and write access to results (403)',
    async (roleName) => {
      const roleReq = makeReq(roleName);

      await expect(resultService.list(roleReq)).rejects.toMatchObject({ status: 403 });
      await expect(resultService.getById(roleReq, createdResultId)).rejects.toMatchObject({
        status: 403,
      });
      await expect(resultService.getSummary(roleReq)).rejects.toMatchObject({ status: 403 });
      await expect(
        resultService.create(roleReq, {
          studentId: ssismStudent._id,
          courseId: world.courses.SSISM._id,
          examTerm: 'Sem III',
          session: '2025-26',
          resultStatus: RESULT_STATUSES.PASS,
          resultDate: new Date('2026-06-01'),
        }),
      ).rejects.toMatchObject({ status: 403 });
    },
  );

  test('cross-institute read returns 404 even for Exam Clerk in another institute', async () => {
    const ssecExamClerkReq = makeReq('Exam Clerk', world.institutes.ssec);

    await expect(resultService.getById(ssecExamClerkReq, createdResultId)).rejects.toMatchObject({
      status: 404,
    });
  });
});
