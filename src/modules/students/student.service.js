import zlib from 'node:zlib';
import ExcelJS from 'exceljs';

import { University } from '../institutes/university.model.js';
import { Institute } from '../institutes/institute.model.js';
import { User } from '../users/user.model.js';

import { ApiError } from '../../utils/ApiError.js';
import { File } from '../files/file.model.js';
import * as storage from '../../utils/storage.js';

import { Student } from './student.model.js';
import { Course } from '../courses/course.model.js';
import { TC } from '../tc/tc.model.js';
import { ACTIVE_TC_STATUSES, TC_STATUSES } from '../../constants/tcStatuses.js';
import { ClearanceApplication } from '../clearance/clearanceApplication.model.js';
import { ClearanceItem } from '../clearance/clearanceItem.model.js';
import { InwardBatch, InwardDocument } from '../inward/inward.model.js';
import { Document } from '../documents/document.model.js';
import { Handover } from '../documents/handover.model.js';
import { Result } from '../results/result.model.js';
import { COURSE_PATTERNS } from '../../constants/coursePatterns.js';
import { CATEGORIES } from '../../constants/categories.js';
import { GENDERS } from '../../constants/genders.js';
import { STUDENT_STATUSES, STUDENT_MANUAL_STATUS_LIST } from '../../constants/statuses.js';

import { studentImportRowSchema } from './student.validation.js';

import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { escapeRegex, searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';
import { enrichStudentAcademicFields } from '../../utils/academicDisplay.js';
import { withTransaction } from '../../utils/transaction.js';
import { audit } from '../../utils/audit.js';

import { AUDIT_ACTIONS } from '../../constants/auditActions.js';

const ENTITY = 'student';
const MAX_IMPORT_ROWS = 1000;
const MAX_UNCOMPRESSED_XLSX_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;

const COLUMNS = [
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

// Required headers for backward compatibility with existing Excel templates without `track`
const REQUIRED_IMPORT_COLUMNS = COLUMNS.filter((column) => column !== 'track');

// Student Listing API
export async function list(req) {
  const { search, sort, page, limit, courseId, status, gender, category, batch } = req.query;

  const filter = {
    ...scoped(req),
    deletedAt: null,
    ...searchFilter(search, [
      'name',
      'fatherName',
      'scholarNo',
      'enrollmentNo',
      'rollNo',
      'mobile',
      'track',
    ]),
  };

  if (courseId) filter.courseId = courseId;
  if (status) filter.status = status;
  if (gender) filter.gender = gender;
  if (category) filter.category = category;
  if (batch) filter.batch = batch;

  const { skip } = pageOptions(req.query);

  const [rows, total] = await Promise.all([
    Student.find(filter)
      .select(
        'scholarNo enrollmentNo rollNo name fatherName mobile courseId branch track batch semester academicYear status',
      )
      .sort(sortOption(sort))
      .skip(skip)
      .limit(limit)
      .lean(),
    Student.countDocuments(filter),
  ]);

  // Keep courseId as its existing ObjectId; expose course pattern/duration and formatted display.
  const courseIds = [...new Set(rows.map((row) => String(row.courseId)))];
  const courses = courseIds.length
    ? await Course.find({ ...scoped(req), _id: { $in: courseIds } })
        .select('pattern duration')
        .lean()
    : [];
  const courseMap = new Map(courses.map((course) => [String(course._id), course]));

  const enrichedRows = rows.map((row) =>
    enrichStudentAcademicFields(row, courseMap.get(String(row.courseId)) ?? null),
  );

  return { rows: enrichedRows, meta: { page, limit, total } };
}

// Distinct batch values for the Student List filter.
export async function listBatches(req) {
  const filter = {
    ...scoped(req),
    deletedAt: null,
    batch: { $nin: ['', null] },
    ...(req.query.courseId ? { courseId: req.query.courseId } : {}),
  };

  const batches = await Student.distinct('batch', filter);

  return {
    batches: batches
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  };
}

// Get Single Student
export async function getById(req, id) {
  const student = await getActiveStudent(req, id);

  const course = await Course.findOne({
    ...scoped(req),
    _id: student.courseId,
  })
    .select('pattern duration')
    .lean();

  const result = student.toObject ? student.toObject() : student;
  return enrichStudentAcademicFields(result, course ?? null);
}
async function getActiveStudent(req, studentId) {
  const student = await findScopedOr404(req, Student, studentId, ENTITY);

  if (student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  return student;
}
// Convert Excel cell values into simple values
function getCellValue(value) {
  if (value === null || value === undefined) return '';

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  if (typeof value === 'object') {
    if (value.text !== undefined) return value.text;
    if (value.result !== undefined) return value.result;

    if (Array.isArray(value.richText)) {
      return value.richText.map((item) => item.text).join('');
    }
  }

  if (typeof value === 'number') return String(value);

  return typeof value === 'string' ? value.trim() : value;
}

// Reject ZIP bombs before ExcelJS unpacks the workbook into memory.
// Never trust attacker-controlled header uncompressedSize alone: actually inflate each entry with a hard byte cap.
function assertSafeZipBuffer(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw ApiError.badRequest('Invalid or corrupted Excel file');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  if (totalEntries === 0 || totalEntries > MAX_ZIP_ENTRIES) {
    throw ApiError.badRequest('Excel archive contains too many entries');
  }

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  let offset = cdOffset;
  let totalActualUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw ApiError.badRequest('Invalid or corrupted Excel file');
    }

    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const declaredUncompressed = buffer.readUInt32LE(offset + 24);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);

    if (declaredUncompressed > MAX_UNCOMPRESSED_XLSX_BYTES) {
      throw ApiError.badRequest('Excel file decompressed content exceeds the allowed limit');
    }

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw ApiError.badRequest('Invalid or corrupted Excel file');
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buffer.length) {
      throw ApiError.badRequest('Invalid or corrupted Excel file');
    }

    const remaining = MAX_UNCOMPRESSED_XLSX_BYTES - totalActualUncompressed;
    let actualEntrySize = 0;

    if (compressionMethod === 0) {
      actualEntrySize = compressedSize;
      if (actualEntrySize > remaining) {
        throw ApiError.badRequest('Excel file decompressed content exceeds the allowed limit');
      }
    } else if (compressionMethod === 8) {
      try {
        const inflated = zlib.inflateRawSync(buffer.subarray(dataStart, dataEnd), {
          maxOutputLength: remaining,
        });
        actualEntrySize = inflated.length;
      } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE') {
          throw ApiError.badRequest('Excel file decompressed content exceeds the allowed limit');
        }
        throw ApiError.badRequest('Invalid or corrupted Excel file');
      }
    } else {
      throw ApiError.badRequest('Unsupported compression method in Excel archive');
    }

    totalActualUncompressed += actualEntrySize;
    if (totalActualUncompressed > MAX_UNCOMPRESSED_XLSX_BYTES) {
      throw ApiError.badRequest('Excel file decompressed content exceeds the allowed limit');
    }

    offset += 46 + fileNameLen + extraLen + commentLen;
  }
}

// Generate the downloadable Excel template
export async function downloadImportTemplate(req) {
  const courses = await Course.find(scoped(req))
    .select('shortCode branch')
    .sort({ shortCode: 1, branch: 1 })
    .lean();

  if (courses.length === 0) {
    throw ApiError.notFound('No course found for the selected institute');
  }

  const sampleCourse = courses[0];
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Students');

  sheet.columns = COLUMNS.map((column) => ({
    header: column,
    key: column,
    width: 22,
  }));

  sheet.getRow(1).font = { bold: true };

  sheet.addRow({
    scholarNo: 'SCH001',
    enrollmentNo: '',
    rollNo: '101',
    name: 'Rahul Sharma',
    fatherName: 'Ramesh Sharma',
    motherName: 'Sunita Sharma',
    dob: '2005-01-15',
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    religion: 'Hindu',
    address: 'Bhopal',
    mobile: '9876543210',
    admissionDate: '2024-07-01',
    courseShortCode: sampleCourse.shortCode,
    branch: sampleCourse.branch || '',
    track: 'Harda',
    batch: '2024-27',
    previousSchool: '',
    status: STUDENT_STATUSES.STUDYING,
  });

  return workbook.xlsx.writeBuffer();
}

function resolveCourseForImportRow(validInstituteCourses, studentData) {
  const shortCodeLower = studentData.courseShortCode.toLowerCase();
  const validCourses = validInstituteCourses.filter((course) => {
    if ((course.shortCode ?? '').toLowerCase() !== shortCodeLower) return false;
    if (studentData.branch) {
      return course.branch === studentData.branch;
    }
    return true;
  });

  if (validCourses.length === 0) {
    return { error: `Invalid course short code or branch: ${studentData.courseShortCode}` };
  }
  if (validCourses.length > 1) {
    return {
      error: `Course short code ${studentData.courseShortCode} is ambiguous. Enter the matching branch in the branch column.`,
    };
  }
  return { course: validCourses[0] };
}

// Import Students from Excel
export async function importStudents(req) {
  assertSafeZipBuffer(req.file.buffer);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(req.file.buffer);
  } catch {
    throw ApiError.badRequest('Invalid or corrupted Excel file');
  }

  const sheet = workbook.getWorksheet('Students') || workbook.worksheets[0];

  if (!sheet || sheet.rowCount < 2) {
    throw ApiError.badRequest('Excel sheet is empty or has no student rows');
  }

  // Check highest populated row index and worksheet boundaries to catch sparse workbooks (e.g. row 1,048,576).
  const highestRow = Math.max(sheet.rowCount, sheet.dimensions?.bottom ?? 0, sheet.actualRowCount);
  if (highestRow - 1 > MAX_IMPORT_ROWS) {
    throw ApiError.badRequest(`At most ${MAX_IMPORT_ROWS} rows can be imported per file`);
  }

  const headers = sheet.getRow(1).values.slice(1);
  const missingHeaders = REQUIRED_IMPORT_COLUMNS.filter((column) => !headers.includes(column));

  if (missingHeaders.length) {
    throw ApiError.badRequest(`Missing columns: ${missingHeaders.join(', ')}`);
  }

  // Preload all institute courses once in a single query.
  const instituteCourses = await Course.find(scoped(req))
    .populate({
      path: 'affiliationId',
      match: {
        tenantId: req.scope.tenantId,
        instituteId: req.scope.instituteId,
      },
    })
    .lean();
  const validInstituteCourses = instituteCourses.filter((course) => course.affiliationId);

  const errors = [];
  const candidates = [];
  const scholarNumbers = new Set();
  const enrollmentNumbers = new Set();

  let totalRows = 0;

  for (let rowNumber = 2; rowNumber <= highestRow; rowNumber++) {
    const row = sheet.getRow(rowNumber);
    const data = {};

    COLUMNS.forEach((column) => {
      const columnIndex = headers.indexOf(column) + 1;
      if (columnIndex > 0) {
        data[column] = getCellValue(row.getCell(columnIndex).value);
      }
    });

    if (Object.values(data).every((value) => value === '')) {
      continue;
    }

    totalRows++;

    const { error, value } = studentImportRowSchema.validate(data, {
      abortEarly: false,
      convert: true,
    });

    if (error) {
      errors.push({
        row: rowNumber,
        messages: error.details.map((item) => item.message),
      });
      continue;
    }

    const studentData = {
      ...value,
      enrollmentNo: value.enrollmentNo || null,
    };

    const scholarKey = studentData.scholarNo.toLowerCase();
    const enrollmentKey = studentData.enrollmentNo?.toLowerCase();

    if (scholarNumbers.has(scholarKey)) {
      errors.push({
        row: rowNumber,
        messages: ['Duplicate scholar number in this Excel file'],
      });
      continue;
    }

    if (enrollmentKey && enrollmentNumbers.has(enrollmentKey)) {
      errors.push({
        row: rowNumber,
        messages: ['Duplicate enrollment number in this Excel file'],
      });
      continue;
    }

    const { course, error: courseError } = resolveCourseForImportRow(
      validInstituteCourses,
      studentData,
    );
    if (courseError) {
      errors.push({ row: rowNumber, messages: [courseError] });
      continue;
    }

    studentData.courseId = course._id;
    delete studentData.courseShortCode;

    scholarNumbers.add(scholarKey);
    if (enrollmentKey) {
      enrollmentNumbers.add(enrollmentKey);
    }

    candidates.push({
      rowNumber,
      universityId: course.affiliationId.universityId,
      studentData,
    });
  }

  if (candidates.length === 0) {
    return {
      totalRows,
      imported: 0,
      failed: errors.length,
      errors,
    };
  }

  // Batch-load existing scholar numbers and enrollment numbers in two queries instead of per row.
  const scholarRegexes = candidates.map(
    (c) => new RegExp(`^${escapeRegex(c.studentData.scholarNo)}$`, 'i'),
  );
  const candidateEnrollments = candidates.map((c) => c.studentData.enrollmentNo).filter(Boolean);
  const enrollmentRegexes = candidateEnrollments.map(
    (enrollment) => new RegExp(`^${escapeRegex(enrollment)}$`, 'i'),
  );

  const [existingScholars, existingEnrollments] = await Promise.all([
    Student.find({
      ...scoped(req),
      scholarNo: { $in: scholarRegexes },
    })
      .select('scholarNo')
      .lean(),
    enrollmentRegexes.length
      ? Student.find({
          tenantId: req.scope.tenantId,
          enrollmentNo: { $in: enrollmentRegexes },
        })
          .select('universityId enrollmentNo')
          .lean()
      : [],
  ]);

  const existingScholarSet = new Set(existingScholars.map((s) => s.scholarNo.toLowerCase()));
  const existingEnrollmentSet = new Set(
    existingEnrollments.map((s) => `${String(s.universityId)}:${s.enrollmentNo.toLowerCase()}`),
  );

  const toCreate = [];
  for (const candidate of candidates) {
    if (existingScholarSet.has(candidate.studentData.scholarNo.toLowerCase())) {
      errors.push({
        row: candidate.rowNumber,
        messages: ['Scholar number already exists in this institute'],
      });
      continue;
    }

    if (
      candidate.studentData.enrollmentNo &&
      existingEnrollmentSet.has(
        `${String(candidate.universityId)}:${candidate.studentData.enrollmentNo.toLowerCase()}`,
      )
    ) {
      errors.push({
        row: candidate.rowNumber,
        messages: ['Enrollment number already exists in this university'],
      });
      continue;
    }

    toCreate.push(candidate);
  }

  let importedCount = 0;
  if (toCreate.length > 0) {
    const scope = scoped(req);
    const docs = toCreate.map((c) => ({
      ...c.studentData,
      universityId: c.universityId,
      ...scope,
      createdBy: req.user.id,
      updatedBy: req.user.id,
    }));

    try {
      const createdStudents = await withTransaction(async (session) => {
        const inserted = await Student.create(docs, { session, ordered: true });
        for (const created of inserted) {
          await audit(req, AUDIT_ACTIONS.CREATE, 'student', created._id, null, created, session);
        }
        return inserted;
      });
      importedCount = createdStudents.length;
    } catch (error) {
      if (error?.code === 11000) {
        throw ApiError.conflict(
          'Duplicate scholar number or enrollment number detected during import',
        );
      }
      throw error;
    }
  }

  errors.sort((a, b) => a.row - b.row);

  return {
    totalRows,
    imported: importedCount,
    failed: errors.length,
    errors,
  };
}

/**
 * Verify that the selected course belongs to the selected university.
 */

async function checkCourse(req, courseId) {
  const course = await Course.findOne({
    ...scoped(req),
    _id: courseId,
  })
    .populate({
      path: 'affiliationId',
      match: {
        tenantId: req.scope.tenantId,
        instituteId: req.scope.instituteId,
      },
      select: 'universityId',
    })
    .lean();

  if (!course) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      { field: 'courseId', message: 'Choose a course of this institute' },
    ]);
  }

  if (!course.affiliationId?.universityId) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      { field: 'courseId', message: 'Course has no valid university affiliation' },
    ]);
  }

  const universityId = course.affiliationId.universityId;

  const universityExists = await University.exists({
    _id: universityId,
  });

  if (!universityExists) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      { field: 'courseId', message: 'Course university does not exist' },
    ]);
  }

  return {
    universityId,
    course: {
      pattern: course.pattern,
      duration: course.duration,
    },
  };
}

function validateSemesterForCourse(course, semester) {
  if (course.pattern === COURSE_PATTERNS.YEAR) {
    if (semester !== undefined && semester !== null) {
      throw ApiError.badRequest('Semester is not applicable to a year-wise course', [
        { field: 'semester', message: 'Set semester to null for year-wise courses' },
      ]);
    }
    return null;
  }

  if (semester !== undefined && semester !== null && semester > course.duration) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'semester',
        message: `Semester must be between 1 and ${course.duration} for this course`,
      },
    ]);
  }

  return semester ?? null;
}

function validateAcademicYearForCourse(course, academicYear, semester = null) {
  if (academicYear === undefined || academicYear === null) {
    return null;
  }

  const maxYears =
    course.pattern === COURSE_PATTERNS.SEMESTER ? Math.ceil(course.duration / 2) : course.duration;

  if (academicYear > maxYears) {
    throw ApiError.badRequest('Please correct the highlighted fields', [
      {
        field: 'academicYear',
        message: `Academic year must be between 1 and ${maxYears} for this course`,
      },
    ]);
  }

  if (course.pattern === COURSE_PATTERNS.SEMESTER && semester !== undefined && semester !== null) {
    const derivedYear = Math.ceil(semester / 2);
    if (academicYear !== derivedYear) {
      throw ApiError.badRequest('Please correct the highlighted fields', [
        {
          field: 'academicYear',
          message: `Academic year must be ${derivedYear} for semester ${semester}`,
        },
      ]);
    }
    // Keep semester as the single source of truth in storage when semester is present.
    return null;
  }

  return academicYear;
}

// Create a new student
export async function create(req, data) {
  const { universityId, course } = await checkCourse(req, data.courseId);
  const semester = validateSemesterForCourse(course, data.semester);
  const academicYear = validateAcademicYearForCourse(course, data.academicYear, semester);

  const existingScholar = await Student.exists({
    ...scoped(req),
    scholarNo: new RegExp(`^${escapeRegex(data.scholarNo)}$`, 'i'),
  });

  if (existingScholar) {
    throw ApiError.conflict('Scholar number already exists', [
      { field: 'scholarNo', message: 'Already exists' },
    ]);
  }

  if (data.enrollmentNo) {
    const existingEnrollment = await Student.exists({
      tenantId: req.scope.tenantId,
      universityId,
      enrollmentNo: new RegExp(`^${escapeRegex(data.enrollmentNo)}$`, 'i'),
    });

    if (existingEnrollment) {
      throw ApiError.conflict('Enrollment number already exists', [
        { field: 'enrollmentNo', message: 'Already exists' },
      ]);
    }
  }

  try {
    return await withTransaction(async (session) => {
      const [student] = await Student.create(
        [
          {
            ...data,
            semester,
            academicYear,
            universityId,
            ...scoped(req),
            createdBy: req.user.id,
            updatedBy: req.user.id,
          },
        ],
        { session },
      );

      await audit(req, AUDIT_ACTIONS.CREATE, ENTITY, student._id, null, student, session);

      return student;
    });
  } catch (error) {
    if (error?.code === 11000) {
      const isEnrollment = Boolean(error?.keyPattern?.enrollmentNo);
      throw ApiError.conflict(
        isEnrollment ? 'Enrollment number already exists' : 'Scholar number already exists',
        [
          {
            field: isEnrollment ? 'enrollmentNo' : 'scholarNo',
            message: 'Already exists',
          },
        ],
      );
    }
    throw error;
  }
}
// PATCH /api/v1/students/:id
export async function update(req, studentId, data) {
  // Verify student exists, belongs to the selected institute and is active.
  const existingStudent = await getActiveStudent(req, studentId);

  // Only re-check course and recompute universityId when courseId actually changes.
  let universityId = existingStudent.universityId;
  let course;
  if (data.courseId && String(data.courseId) !== String(existingStudent.courseId)) {
    const checked = await checkCourse(req, data.courseId);
    universityId = checked.universityId;
    course = checked.course;
  } else {
    const existingCourse = await Course.findOne({
      ...scoped(req),
      _id: existingStudent.courseId,
    })
      .select('pattern duration')
      .lean();
    if (!existingCourse) {
      throw ApiError.badRequest('Please correct the highlighted fields', [
        { field: 'courseId', message: 'Choose a course of this institute' },
      ]);
    }
    course = {
      pattern: existingCourse.pattern,
      duration: existingCourse.duration,
    };
  }

  const changes = { ...data };
  const effectiveDob = changes.dob ?? existingStudent.dob;
  const effectiveAdmission = changes.admissionDate ?? existingStudent.admissionDate;
  if (effectiveDob && effectiveAdmission && effectiveAdmission < effectiveDob) {
    throw ApiError.badRequest('admissionDate cannot be earlier than dob', [
      { field: 'admissionDate', message: 'admissionDate cannot be earlier than dob' },
    ]);
  }
  if (course.pattern === COURSE_PATTERNS.YEAR) {
    changes.semester = validateSemesterForCourse(course, data.semester);
  } else {
    const semesterToKeep = Object.prototype.hasOwnProperty.call(changes, 'semester')
      ? changes.semester
      : existingStudent.semester;
    changes.semester = validateSemesterForCourse(course, semesterToKeep);
  }

  const hasAcademicYear = Object.prototype.hasOwnProperty.call(changes, 'academicYear');
  if (
    course.pattern === COURSE_PATTERNS.SEMESTER &&
    changes.semester !== undefined &&
    changes.semester !== null
  ) {
    if (hasAcademicYear && changes.academicYear !== undefined && changes.academicYear !== null) {
      changes.academicYear = validateAcademicYearForCourse(
        course,
        changes.academicYear,
        changes.semester,
      );
    } else {
      changes.academicYear = null;
    }
  } else {
    const yearToKeep = hasAcademicYear ? changes.academicYear : existingStudent.academicYear;
    if (yearToKeep !== undefined && yearToKeep !== null) {
      changes.academicYear = validateAcademicYearForCourse(course, yearToKeep, changes.semester);
    }
  }

  // Empty enrollment number should be stored as null.
  const hasEnrollmentNo = Object.prototype.hasOwnProperty.call(changes, 'enrollmentNo');

  if (hasEnrollmentNo) {
    changes.enrollmentNo = changes.enrollmentNo || null;
  }

  return withTransaction(async (session) => {
    // Fetch the active student again inside the transaction.
    const student = await Student.findOne({
      ...scoped(req),
      _id: studentId,
      deletedAt: null,
    }).session(session);

    if (!student) {
      throw ApiError.notFound('Student not found');
    }

    const oldStudent = student.toObject();

    // Check duplicate scholar number.
    // Deleted records are included because the existing unique index
    // reserves their scholar numbers.
    const scholarNo = changes.scholarNo ?? student.scholarNo;

    const existingScholar = await Student.exists({
      ...scoped(req),
      scholarNo: new RegExp(`^${escapeRegex(scholarNo)}$`, 'i'),
      _id: { $ne: student._id },
    }).session(session);

    if (existingScholar) {
      throw ApiError.conflict('Scholar number already exists', [
        {
          field: 'scholarNo',
          message: 'Already exists',
        },
      ]);
    }

    // Check duplicate enrollment number across the university.
    const enrollmentNo = hasEnrollmentNo ? changes.enrollmentNo : student.enrollmentNo;

    if (enrollmentNo) {
      const existingEnrollment = await Student.exists({
        tenantId: req.scope.tenantId,
        universityId,
        enrollmentNo: new RegExp(`^${escapeRegex(enrollmentNo)}$`, 'i'),
        _id: { $ne: student._id },
      }).session(session);

      if (existingEnrollment) {
        throw ApiError.conflict('Enrollment number already exists', [
          {
            field: 'enrollmentNo',
            message: 'Already exists',
          },
        ]);
      }
    }

    // Update only the fields supplied by the frontend.
    student.set({
      ...changes,
      universityId,
      updatedBy: req.user.id,
    });

    try {
      await student.save({ session });
    } catch (error) {
      if (error?.code === 11000) {
        const isEnrollment = Boolean(error?.keyPattern?.enrollmentNo);
        throw ApiError.conflict(
          isEnrollment ? 'Enrollment number already exists' : 'Scholar number already exists',
          [
            {
              field: isEnrollment ? 'enrollmentNo' : 'scholarNo',
              message: 'Already exists',
            },
          ],
        );
      }
      throw error;
    }

    // Audit and student update commit together.
    await audit(
      req,
      AUDIT_ACTIONS.UPDATE,
      ENTITY,
      student._id,
      oldStudent,
      student.toObject(),
      session,
    );

    return student;
  });
}
// DELETE /api/v1/students/:id
export async function remove(req, studentId) {
  // Verify institute scope and active student (audits cross-institute probes).
  await getActiveStudent(req, studentId);

  const scope = scoped(req);

  return withTransaction(async (session) => {
    // Atomically mark deletedAt first inside the transaction to lock the Student row against concurrent writes.
    const student = await Student.findOneAndUpdate(
      {
        ...scope,
        _id: studentId,
        deletedAt: null,
      },
      {
        $set: {
          deletedAt: new Date(),
          deletedBy: req.user.id,
          updatedBy: req.user.id,
        },
      },
      { session, returnDocument: 'before' },
    );

    if (!student) {
      throw ApiError.notFound('Student not found');
    }

    // Sequentially check all dependent collections within the same transaction session.
    // If any dependent record exists (including concurrent creations), throw 409 to abort & roll back.
    const dependencyChecks = [
      TC.exists({
        ...scope,
        studentId,
        status: {
          $in: [...ACTIVE_TC_STATUSES, TC_STATUSES.ISSUED],
        },
      }).session(session),
      ClearanceApplication.exists({ ...scope, studentId }).session(session),
      ClearanceItem.exists({ ...scope, studentId }).session(session),
      InwardDocument.exists({ ...scope, studentId }).session(session),
      Document.exists({ ...scope, studentId }).session(session),
      Handover.exists({ ...scope, studentId }).session(session),
      Result.exists({ ...scope, studentId }).session(session),
    ];

    for (const check of dependencyChecks) {
      if (await check) {
        throw ApiError.conflict(
          'Cannot delete student with existing TC, clearance, handover, document, or result records',
        );
      }
    }

    const oldStudent = student.toObject();
    const deletedStudent = {
      ...oldStudent,
      deletedAt: new Date(),
      deletedBy: req.user.id,
      updatedBy: req.user.id,
    };

    // Maintain audit history in the same transaction.
    await audit(
      req,
      AUDIT_ACTIONS.DELETE,
      ENTITY,
      student._id,
      oldStudent,
      deletedStudent,
      session,
    );

    return {
      id: student._id,
      deletedAt: deletedStudent.deletedAt,
      deletedBy: deletedStudent.deletedBy,
    };
  });
}

// Update existing student's status
export async function updateStatus(req, studentId, status) {
  if (!STUDENT_MANUAL_STATUS_LIST.includes(status)) {
    throw ApiError.badRequest('Invalid student status');
  }
  // Audited scoped lookup so cross-institute probes log ACCESS_DENIED_RECORD.
  await getActiveStudent(req, studentId);

  return withTransaction(async (session) => {
    const student = await Student.findOne({
      ...scoped(req),
      _id: studentId,
      deletedAt: null,
    }).session(session);

    if (!student) {
      throw ApiError.notFound('Student not found');
    }

    // Prevent status changes after a Transfer Certificate has been issued.
    if (student.status === STUDENT_STATUSES.TC_ISSUED) {
      throw ApiError.conflict('Cannot change status after a Transfer Certificate has been issued');
    }

    const oldStudent = student.toObject();

    student.status = status;
    student.updatedBy = req.user.id;

    await student.save({ session });

    await audit(
      req,
      AUDIT_ACTIONS.UPDATE,
      ENTITY,
      student._id,
      oldStudent,
      student.toObject(),
      session,
    );

    return student;
  });
}

// Upload or update student's photo
// PATCH /api/v1/students/:id/photo
export async function uploadPhoto(req, studentId, uploaded) {
  if (!uploaded) {
    throw ApiError.badRequest('Please upload a student photo');
  }

  // Check student scope and prevent photo updates on deleted students.
  const activeStudent = await getActiveStudent(req, studentId);

  // Save new photo first with purpose & studentId metadata.
  const newFile = await storage.save(req, uploaded, undefined, activeStudent.instituteId, {
    purpose: 'student_photo',
    studentId: activeStudent._id,
  });

  let oldPhoto = null;
  let updatedStudent;

  try {
    updatedStudent = await withTransaction(async (session) => {
      const student = await Student.findOne({
        ...scoped(req),
        _id: studentId,
        deletedAt: null,
      }).session(session);

      if (!student) {
        throw ApiError.notFound('Student not found');
      }

      const oldStudent = student.toObject();

      // Find existing photo inside the same institute.
      if (student.photo) {
        oldPhoto = await File.findOne({
          ...scoped(req),
          _id: student.photo,
        }).session(session);
      }

      // Replace photo reference.
      student.photo = newFile._id;
      student.updatedBy = req.user.id;

      await student.save({ session });

      // Audit the photo replacement.
      await audit(
        req,
        AUDIT_ACTIONS.UPDATE,
        ENTITY,
        student._id,
        oldStudent,
        student.toObject(),
        session,
      );

      return student;
    });
  } catch (error) {
    // If replacement fails, clean up the newly uploaded file.
    await storage.remove(newFile).catch(() => {});
    throw error;
  }

  // Delete old photo only after the new reference and audit are committed,
  // and only if it is an eligible image not referenced by any other record.
  if (oldPhoto && ['image/jpeg', 'image/png', 'image/webp'].includes(oldPhoto.mimeType)) {
    try {
      const scope = scoped(req);
      const [
        usedByStudent,
        usedByHandover,
        usedByTc,
        usedByInwardBatch,
        usedByUser,
        usedByInstitute,
      ] = await Promise.all([
        Student.exists({ ...scope, photo: oldPhoto._id }),
        Handover.exists({
          ...scope,
          $or: [{ receiverPhotoId: oldPhoto._id }, { signedReceiptId: oldPhoto._id }],
        }),
        TC.exists({
          ...scope,
          $or: [{ handoverPhoto: oldPhoto._id }, { receiverSignature: oldPhoto._id }],
        }),
        InwardBatch.exists({ ...scope, coveringLetterFileId: oldPhoto._id }),
        User.exists({ tenantId: req.scope.tenantId, signatureImage: oldPhoto._id }),
        Institute.exists({
          tenantId: req.scope.tenantId,
          $or: [
            { logo: oldPhoto._id },
            { sealImage: oldPhoto._id },
            { principalSignature: oldPhoto._id },
          ],
        }),
      ]);

      if (
        !usedByStudent &&
        !usedByHandover &&
        !usedByTc &&
        !usedByInwardBatch &&
        !usedByUser &&
        !usedByInstitute
      ) {
        await storage.remove(oldPhoto);
      }
    } catch {
      // Fail safe: never delete or return 500 if reference check or cleanup fails.
    }
  }

  return updatedStudent;
}
