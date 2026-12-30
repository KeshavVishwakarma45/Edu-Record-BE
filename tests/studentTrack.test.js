import ExcelJS from 'exceljs';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { Course } from '../src/modules/courses/course.model.js';
import { Student } from '../src/modules/students/student.model.js';

import { CATEGORIES } from '../src/constants/categories.js';
import { COURSE_PATTERNS } from '../src/constants/coursePatterns.js';
import { GENDERS } from '../src/constants/genders.js';

import { startDb, stopDb } from './helpers/db.js';
import { createWorld, headersFor } from './helpers/fixtures.js';

const app = createApp();
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let world;
let headers;
let semCourse;

function parseExcelResponse(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

async function buildExcel(columns, rows) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Students');
  sheet.columns = columns.map((c) => ({ header: c, key: c }));
  rows.forEach((r) => sheet.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  headers = await headersFor(app, world.users.ssismAdmin, world.institutes.ssism);

  semCourse = await Course.create({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    affiliationId: world.affiliations.SSISM.universityId
      ? world.affiliations.SSISM._id
      : world.affiliations.SSISM._id,
    name: 'Master of Computer Applications',
    shortCode: 'MCA',
    branch: '',
    pattern: COURSE_PATTERNS.SEMESTER,
    duration: 4,
  });
});

afterAll(stopDb);

test('creates students with Track = Harda and Khategaon, retrieves and lists Track, and keeps Semester independent', async () => {
  const hardaRes = await request(app)
    .post('/api/v1/students')
    .set(headers)
    .send({
      scholarNo: 'TRK001',
      name: 'Harda Student',
      fatherName: 'Father One',
      dob: '2004-05-10',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
      courseId: String(semCourse._id),
      track: '  Harda  ',
      semester: 2,
    });

  expect(hardaRes.status).toBe(201);
  expect(hardaRes.body.data.track).toBe('Harda');
  expect(hardaRes.body.data.semester).toBe(2);

  const khategaonRes = await request(app)
    .post('/api/v1/students')
    .set(headers)
    .send({
      scholarNo: 'TRK002',
      name: 'Khategaon Student',
      fatherName: 'Father Two',
      dob: '2004-06-15',
      gender: GENDERS.FEMALE,
      category: CATEGORIES.OBC,
      address: 'Dewas, MP',
      admissionDate: '2024-07-01',
      courseId: String(semCourse._id),
      track: 'Khategaon',
      semester: 3,
    });

  expect(khategaonRes.status).toBe(201);
  expect(khategaonRes.body.data.track).toBe('Khategaon');
  expect(khategaonRes.body.data.semester).toBe(3);

  const studentId = hardaRes.body.data._id;

  // Retrieve single student
  const getRes = await request(app).get(`/api/v1/students/${studentId}`).set(headers);
  expect(getRes.status).toBe(200);
  expect(getRes.body.data.track).toBe('Harda');
  expect(getRes.body.data.semester).toBe(2);

  // Update Track without changing Semester
  const updateTrackRes = await request(app)
    .patch(`/api/v1/students/${studentId}`)
    .set(headers)
    .send({ track: 'Kannod' });
  expect(updateTrackRes.status).toBe(200);
  expect(updateTrackRes.body.data.track).toBe('Kannod');
  expect(updateTrackRes.body.data.semester).toBe(2);

  // Update Semester without changing Track
  const updateSemRes = await request(app)
    .patch(`/api/v1/students/${studentId}`)
    .set(headers)
    .send({ semester: 4 });
  expect(updateSemRes.status).toBe(200);
  expect(updateSemRes.body.data.track).toBe('Kannod');
  expect(updateSemRes.body.data.semester).toBe(4);

  // Student list includes Track
  const listRes = await request(app).get('/api/v1/students?search=Kannod').set(headers);
  expect(listRes.status).toBe(200);
  expect(listRes.body.data.some((s) => s.scholarNo === 'TRK001' && s.track === 'Kannod')).toBe(
    true,
  );
});

test('Excel template includes track column and import saves, defaults, and validates track', async () => {
  const tplRes = await request(app)
    .get('/api/v1/students/import-template')
    .set(headers)
    .buffer(true)
    .parse(parseExcelResponse);

  expect(tplRes.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(tplRes.body);
  const sheet = wb.getWorksheet('Students');
  const templateHeaders = sheet.getRow(1).values.slice(1);
  expect(templateHeaders).toContain('track');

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
    'track',
    'batch',
    'previousSchool',
    'status',
  ];

  const baseRow = (overrides) => ({
    scholarNo: 'TRKIMP01',
    enrollmentNo: '',
    rollNo: '11',
    name: 'Import Track Student',
    fatherName: 'Import Father',
    motherName: '',
    dob: '2005-01-10',
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    religion: '',
    address: '',
    mobile: '9876543210',
    admissionDate: '2024-07-01',
    courseShortCode: 'BCA',
    branch: '',
    track: '  Harda  ',
    batch: '2024-27',
    previousSchool: '',
    status: 'Studying',
    ...overrides,
  });

  const buf = await buildExcel(cols, [
    baseRow({ scholarNo: 'TRKIMP01', track: '  Harda  ' }),
    baseRow({ scholarNo: 'TRKIMP02', track: '' }),
    baseRow({ scholarNo: 'TRKIMP03', track: 'A'.repeat(101) }),
  ]);

  const impRes = await request(app)
    .post('/api/v1/students/import')
    .set(headers)
    .attach('file', buf, { filename: 'students.xlsx', contentType: XLSX_MIME });

  expect(impRes.status).toBe(200);
  expect(impRes.body.data.imported).toBe(2);
  expect(impRes.body.data.failed).toBe(1);
  expect(impRes.body.data.errors[0].row).toBe(4);

  const s1 = await Student.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    scholarNo: 'TRKIMP01',
  }).lean();
  expect(s1.track).toBe('Harda');

  const s2 = await Student.findOne({
    tenantId: world.tenantId,
    instituteId: world.institutes.ssism._id,
    scholarNo: 'TRKIMP02',
  }).lean();
  expect(s2.track).toBe('');
});
