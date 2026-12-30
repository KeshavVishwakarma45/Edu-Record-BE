import request from 'supertest';

import { createApp } from '../src/app.js';
import { Course } from '../src/modules/courses/course.model.js';
import { Student } from '../src/modules/students/student.model.js';
import { COURSE_PATTERNS } from '../src/constants/coursePatterns.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import {
  formatOrdinal,
  formatYearSemesterDisplay,
  resolveAcademicYear,
} from '../src/utils/academicDisplay.js';

import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor, loginAs } from './helpers/fixtures.js';

const app = createApp();

let world;
let headers;
let btechCourse;
let bscCourse;

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  headers = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);

  btechCourse = await Course.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    affiliationId: world.affiliations.SSISM._id,
    name: 'Bachelor of Technology',
    shortCode: 'BTech',
    branch: 'CSE',
    pattern: COURSE_PATTERNS.SEMESTER,
    duration: 8,
  });

  bscCourse = await Course.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    affiliationId: world.affiliations.SSISM._id,
    name: 'Bachelor of Science',
    shortCode: 'B.Sc',
    branch: 'CS',
    pattern: COURSE_PATTERNS.YEAR,
    duration: 3,
  });
});

afterAll(stopDb);

describe('academicDisplay shared helper', () => {
  test('formats ordinals accurately including 11th, 12th, 13th', () => {
    expect(formatOrdinal(1)).toBe('1st');
    expect(formatOrdinal(2)).toBe('2nd');
    expect(formatOrdinal(3)).toBe('3rd');
    expect(formatOrdinal(4)).toBe('4th');
    expect(formatOrdinal(11)).toBe('11th');
    expect(formatOrdinal(12)).toBe('12th');
    expect(formatOrdinal(13)).toBe('13th');
    expect(formatOrdinal(0)).toBeNull();
    expect(formatOrdinal(null)).toBeNull();
  });

  test.each([
    [1, '1st / 1st'],
    [2, '1st / 2nd'],
    [3, '2nd / 3rd'],
    [4, '2nd / 4th'],
    [5, '3rd / 5th'],
    [6, '3rd / 6th'],
    [7, '4th / 7th'],
    [8, '4th / 8th'],
  ])('semester-wise course semester %i -> %s', (semester, expected) => {
    expect(
      formatYearSemesterDisplay({ semester }, { pattern: COURSE_PATTERNS.SEMESTER, duration: 8 }),
    ).toBe(expected);
  });

  test('year-wise courses display only the academic year', () => {
    const yearCourse = { pattern: COURSE_PATTERNS.YEAR, duration: 3 };
    expect(formatYearSemesterDisplay({ academicYear: 1 }, yearCourse)).toBe('1st');
    expect(formatYearSemesterDisplay({ academicYear: 2 }, yearCourse)).toBe('2nd');
    expect(formatYearSemesterDisplay({ academicYear: 3 }, yearCourse)).toBe('3rd');
    expect(formatYearSemesterDisplay({ academicYear: 4 }, { pattern: 'year', duration: 4 })).toBe(
      '4th',
    );
  });

  test('year-wise course with an unrelated semester value still shows only academic year', () => {
    const yearCourse = { pattern: COURSE_PATTERNS.YEAR, duration: 3 };
    expect(formatYearSemesterDisplay({ academicYear: 2, semester: 4 }, yearCourse)).toBe('2nd');
    expect(formatYearSemesterDisplay({ semester: 4 }, yearCourse)).toBe('—');
  });

  test('semester-wise course with null semester shows reliable academic year or fallback', () => {
    const semCourse = { pattern: COURSE_PATTERNS.SEMESTER, duration: 8 };
    expect(formatYearSemesterDisplay({ semester: null, academicYear: 2 }, semCourse)).toBe('2nd');
    expect(formatYearSemesterDisplay({ semester: null, academicYear: null }, semCourse)).toBe('—');
    expect(resolveAcademicYear({ semester: null, academicYear: null }, semCourse)).toBeNull();
  });

  test('missing course data falls back safely without crashing', () => {
    expect(formatYearSemesterDisplay({ semester: 3 }, null)).toBe('—');
    expect(formatYearSemesterDisplay({ semester: 3, academicYear: 2 }, null)).toBe('2nd');
    expect(formatYearSemesterDisplay({}, undefined)).toBe('—');
  });
});

describe('Student List and Detail API Year/Semester display consistency', () => {
  test('B.Tech semester 3 displays 2nd / 3rd and B.Sc. year 2 displays 2nd consistently in list and detail', async () => {
    const btechRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-BT-3',
        name: 'Aarav Tech',
        fatherName: 'Rajesh Tech',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(btechCourse._id),
        semester: 3,
      });
    expect(btechRes.status).toBe(201);

    const bscRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-BSC-2',
        name: 'Meera Science',
        fatherName: 'Suresh Science',
        dob: '2004-08-12',
        gender: GENDERS.FEMALE,
        category: CATEGORIES.OBC,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(bscCourse._id),
        academicYear: 2,
      });
    expect(bscRes.status).toBe(201);

    // Year-wise student with null academicYear and semester-wise with null semester
    const bscNullRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-BSC-NULL',
        name: 'Legacy Science',
        fatherName: 'Mahesh Science',
        dob: '2003-03-15',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2023-07-01',
        courseId: String(bscCourse._id),
      });
    expect(bscNullRes.status).toBe(201);

    // List API
    const listRes = await request(app).get('/api/v1/students?limit=50').set(headers);
    expect(listRes.status).toBe(200);

    const btechListRow = listRes.body.data.find((s) => s.scholarNo === 'DISP-BT-3');
    const bscListRow = listRes.body.data.find((s) => s.scholarNo === 'DISP-BSC-2');
    const bscNullRow = listRes.body.data.find((s) => s.scholarNo === 'DISP-BSC-NULL');

    expect(btechListRow).toMatchObject({
      semester: 3,
      academicYear: 2,
      yearSemesterDisplay: '2nd / 3rd',
      coursePattern: COURSE_PATTERNS.SEMESTER,
      courseDuration: 8,
      course: { pattern: COURSE_PATTERNS.SEMESTER, duration: 8 },
    });

    expect(bscListRow).toMatchObject({
      semester: null,
      academicYear: 2,
      yearSemesterDisplay: '2nd',
      coursePattern: COURSE_PATTERNS.YEAR,
      courseDuration: 3,
      course: { pattern: COURSE_PATTERNS.YEAR, duration: 3 },
    });

    expect(bscNullRow).toMatchObject({
      semester: null,
      academicYear: null,
      yearSemesterDisplay: '—',
      coursePattern: COURSE_PATTERNS.YEAR,
      courseDuration: 3,
    });

    // Detail API matches List API
    const btechDetail = await request(app)
      .get(`/api/v1/students/${btechRes.body.data._id}`)
      .set(headers);
    expect(btechDetail.status).toBe(200);
    expect(btechDetail.body.data.yearSemesterDisplay).toBe(btechListRow.yearSemesterDisplay);
    expect(btechDetail.body.data.academicYear).toBe(2);
    expect(btechDetail.body.data.course).toEqual({
      pattern: COURSE_PATTERNS.SEMESTER,
      duration: 8,
    });

    const bscDetail = await request(app)
      .get(`/api/v1/students/${bscRes.body.data._id}`)
      .set(headers);
    expect(bscDetail.status).toBe(200);
    expect(bscDetail.body.data.yearSemesterDisplay).toBe(bscListRow.yearSemesterDisplay);
    expect(bscDetail.body.data.academicYear).toBe(2);
    expect(bscDetail.body.data.course).toEqual({ pattern: COURSE_PATTERNS.YEAR, duration: 3 });
  });

  test('API handles missing course document safely without crashing', async () => {
    const tempCourse = await Course.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssism._id,
      affiliationId: world.affiliations.SSISM._id,
      name: 'Temporary Course',
      shortCode: 'TMP',
      branch: '',
      pattern: COURSE_PATTERNS.SEMESTER,
      duration: 6,
    });

    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-NOCOURSE',
        name: 'No Course Student',
        fatherName: 'Father NoCourse',
        dob: '2004-01-01',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(tempCourse._id),
        semester: 5,
      });
    expect(createRes.status).toBe(201);

    // Simulate missing course record
    await Course.deleteOne({ tenantId: world.tenantId, _id: tempCourse._id });

    const detailRes = await request(app)
      .get(`/api/v1/students/${createRes.body.data._id}`)
      .set(headers);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.coursePattern).toBeNull();
    expect(detailRes.body.data.yearSemesterDisplay).toBe('—');

    const listRes = await request(app).get('/api/v1/students?search=DISP-NOCOURSE').set(headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].yearSemesterDisplay).toBe('—');

    await Student.deleteOne({ tenantId: world.tenantId, _id: createRes.body.data._id });
  });

  test('Student List API includes mobile number matching stored student while preserving filters and pagination', async () => {
    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'LIST-MOB-1',
        name: 'Mobile Student',
        fatherName: 'Father Mobile',
        dob: '2004-04-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        mobile: '9876543210',
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(btechCourse._id),
        semester: 2,
      });
    expect(createRes.status).toBe(201);

    const listRes = await request(app)
      .get('/api/v1/students?search=LIST-MOB-1&page=1&limit=10')
      .set(headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta).toMatchObject({ page: 1, limit: 10, total: 1 });
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0]).toMatchObject({
      scholarNo: 'LIST-MOB-1',
      name: 'Mobile Student',
      fatherName: 'Father Mobile',
      mobile: '9876543210',
      semester: 2,
      yearSemesterDisplay: '1st / 2nd',
    });

    await Student.deleteOne({ tenantId: world.tenantId, _id: createRes.body.data._id });
  });

  test('rejects academicYear > course duration (4 for 3-year B.Sc.) and conflicting academicYear on semester-wise course', async () => {
    const bscRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-ERR-YR',
        name: 'Invalid Year Student',
        fatherName: 'Father Error',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(bscCourse._id),
        academicYear: 4,
      });
    expect(bscRes.status).toBe(400);

    const conflictRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-ERR-CONFLICT',
        name: 'Conflict Year Student',
        fatherName: 'Father Conflict',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(btechCourse._id),
        semester: 3,
        academicYear: 1,
      });
    expect(conflictRes.status).toBe(400);
  });

  test('PATCH academicYear updates 2 -> 3 and clearing to null displays —', async () => {
    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-PATCH-YR',
        name: 'Patch Year Student',
        fatherName: 'Father Patch',
        dob: '2004-06-15',
        gender: GENDERS.FEMALE,
        category: CATEGORIES.OBC,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(bscCourse._id),
        academicYear: 2,
      });
    expect(createRes.status).toBe(201);
    const studentId = createRes.body.data._id;

    // PATCH 2 -> 3
    const patchUpRes = await request(app)
      .patch(`/api/v1/students/${studentId}`)
      .set(headers)
      .send({ academicYear: 3 });
    expect(patchUpRes.status).toBe(200);

    const detailAfterUp = await request(app).get(`/api/v1/students/${studentId}`).set(headers);
    expect(detailAfterUp.status).toBe(200);
    expect(detailAfterUp.body.data.academicYear).toBe(3);
    expect(detailAfterUp.body.data.yearSemesterDisplay).toBe('3rd');

    // PATCH academicYear -> null
    const patchNullRes = await request(app)
      .patch(`/api/v1/students/${studentId}`)
      .set(headers)
      .send({ academicYear: null });
    expect(patchNullRes.status).toBe(200);

    const detailAfterNull = await request(app).get(`/api/v1/students/${studentId}`).set(headers);
    expect(detailAfterNull.status).toBe(200);
    expect(detailAfterNull.body.data.academicYear).toBeNull();
    expect(detailAfterNull.body.data.yearSemesterDisplay).toBe('—');

    await Student.deleteOne({ tenantId: world.tenantId, _id: studentId });
  });

  test('Student List API returns consistent academic display in X-Institute-Id: all mode', async () => {
    const ssecHeaders = await headersFor(app, world.users.superAdmin, world.institutes.ssec);
    const ssecBtech = await Course.create({
      tenantId: world.tenantId,
      instituteId: world.institutes.ssec._id,
      affiliationId: world.affiliations.SSEC._id,
      name: 'B.Tech AllInst',
      shortCode: 'BT-ALL',
      branch: '',
      pattern: COURSE_PATTERNS.SEMESTER,
      duration: 8,
    });

    const ssecStudentRes = await request(app)
      .post('/api/v1/students')
      .set(ssecHeaders)
      .send({
        scholarNo: 'ALL-SSEC-1',
        name: 'SSEC Sem Student',
        fatherName: 'Father SSEC',
        dob: '2004-02-20',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(ssecBtech._id),
        semester: 4,
      });
    expect(ssecStudentRes.status).toBe(201);

    const superAllHeaders = {
      Authorization: `Bearer ${await loginAs(app, world.users.superAdmin)}`,
      'X-Institute-Id': 'all',
    };

    const allListRes = await request(app).get('/api/v1/students?limit=50').set(superAllHeaders);
    expect(allListRes.status).toBe(200);

    const ssismRow = allListRes.body.data.find((s) => s.scholarNo === 'DISP-BSC-2');
    const ssecRow = allListRes.body.data.find((s) => s.scholarNo === 'ALL-SSEC-1');

    expect(ssismRow).toMatchObject({
      academicYear: 2,
      yearSemesterDisplay: '2nd',
      coursePattern: COURSE_PATTERNS.YEAR,
    });
    expect(ssecRow).toMatchObject({
      semester: 4,
      academicYear: 2,
      yearSemesterDisplay: '2nd / 4th',
      coursePattern: COURSE_PATTERNS.SEMESTER,
    });

    await Student.deleteOne({ tenantId: world.tenantId, _id: ssecStudentRes.body.data._id });
    await Course.deleteOne({ tenantId: world.tenantId, _id: ssecBtech._id });
  });

  test('Student List API defaults mobile to empty string when no mobile number exists', async () => {
    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'LIST-NOMOB-1',
        name: 'No Mobile Student',
        fatherName: 'Father NoMob',
        dob: '2004-09-10',
        gender: GENDERS.FEMALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(bscCourse._id),
        academicYear: 1,
      });
    expect(createRes.status).toBe(201);

    const listRes = await request(app).get('/api/v1/students?search=LIST-NOMOB-1').set(headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].mobile).toBe('');
    expect(listRes.body.data[0].yearSemesterDisplay).toBe('1st');

    await Student.deleteOne({ tenantId: world.tenantId, _id: createRes.body.data._id });
  });

  test('PATCH semester on semester-wise student with stale academicYear succeeds and clears stored academicYear to null', async () => {
    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-STALE-YR',
        name: 'Stale Year Student',
        fatherName: 'Father Stale',
        dob: '2004-05-10',
        gender: GENDERS.MALE,
        category: CATEGORIES.GEN,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(btechCourse._id),
        semester: 3,
      });
    expect(createRes.status).toBe(201);
    const studentId = createRes.body.data._id;

    // Simulate legacy/stale stored academicYear alongside semester 3
    await Student.updateOne(
      { tenantId: world.tenantId, _id: studentId },
      { $set: { academicYear: 2 } },
    );

    const patchRes = await request(app)
      .patch(`/api/v1/students/${studentId}`)
      .set(headers)
      .send({ semester: 5 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.semester).toBe(5);
    expect(patchRes.body.data.academicYear).toBeNull();

    const detailRes = await request(app).get(`/api/v1/students/${studentId}`).set(headers);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.semester).toBe(5);
    expect(detailRes.body.data.academicYear).toBe(3);
    expect(detailRes.body.data.yearSemesterDisplay).toBe('3rd / 5th');

    await Student.deleteOne({ tenantId: world.tenantId, _id: studentId });
  });

  test('explicitly providing matching academicYear with semester succeeds and keeps stored academicYear null', async () => {
    const createRes = await request(app)
      .post('/api/v1/students')
      .set(headers)
      .send({
        scholarNo: 'DISP-MATCH-YR',
        name: 'Matching Year Student',
        fatherName: 'Father Match',
        dob: '2004-05-10',
        gender: GENDERS.FEMALE,
        category: CATEGORIES.OBC,
        address: 'Dewas, MP',
        admissionDate: '2024-07-01',
        courseId: String(btechCourse._id),
        semester: 3,
        academicYear: 2,
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.semester).toBe(3);
    expect(createRes.body.data.academicYear).toBeNull();

    const detailRes = await request(app)
      .get(`/api/v1/students/${createRes.body.data._id}`)
      .set(headers);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.yearSemesterDisplay).toBe('2nd / 3rd');

    await Student.deleteOne({ tenantId: world.tenantId, _id: createRes.body.data._id });
  });
});
