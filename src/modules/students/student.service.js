import ExcelJS from 'exceljs';

import { University } from '../institutes/university.model.js';

import { ApiError } from '../../utils/ApiError.js';
import { File } from '../files/file.model.js';
import * as storage from '../../utils/storage.js';

import { Student } from './student.model.js';
import { Course } from '../courses/course.model.js';
import { TC } from '../tc/tc.model.js';
import { COURSE_PATTERNS } from '../../constants/coursePatterns.js';

import { studentImportRowSchema } from './student.validation.js';

import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { searchFilter, sortOption, pageOptions } from '../../utils/listQuery.js';
import { withTransaction } from '../../utils/transaction.js';
import { audit } from '../../utils/audit.js';

import { AUDIT_ACTIONS } from '../../constants/auditActions.js';

const ENTITY = 'student';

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
  'batch',
  'previousSchool',
  'status',
];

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
    ]),
  };

  if (courseId) filter.courseId = courseId;
  if (status) filter.status = status;
  if (gender) filter.gender = gender;
  if (category) filter.category = category;
  if (batch) filter.batch = batch;

  const { skip } = pageOptions(req.query);

  const [rows, total] = await Promise.all([
    Student.find(filter).sort(sortOption(sort)).skip(skip).limit(limit).lean(),
    Student.countDocuments(filter),
  ]);

  // Keep courseId as its existing ObjectId; expose course pattern/duration separately.
  const courseIds = [...new Set(rows.map((row) => String(row.courseId)))];
  const courses = courseIds.length
    ? await Course.find({ ...scoped(req), _id: { $in: courseIds } })
        .select('pattern duration')
        .lean()
    : [];
  const courseMap = new Map(courses.map((course) => [String(course._id), course]));

  const enrichedRows = rows.map((row) => {
    const course = courseMap.get(String(row.courseId));
    return {
      ...row,
      semester: row.semester ?? null,
      coursePattern: course?.pattern ?? null,
      courseDuration: course?.duration ?? null,
    };
  });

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
  const student = await findScopedOr404(req, Student, id, ENTITY);

  if (student.deletedAt) {
    throw ApiError.notFound('Student not found');
  }

  const course = await Course.findOne({
    ...scoped(req),
    _id: student.courseId,
  })
    .select('pattern duration')
    .lean();

  const result = student.toObject ? student.toObject() : student;
  return {
    ...result,
    semester: result.semester ?? null,
    coursePattern: course?.pattern ?? null,
    courseDuration: course?.duration ?? null,
  };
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

  return typeof value === 'string' ? value.trim() : value;
}
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    gender: 'Male',
    category: 'GEN',
    religion: 'Hindu',
    address: 'Bhopal',
    mobile: '9876543210',
    admissionDate: '2024-07-01',
    courseShortCode: sampleCourse.shortCode,
    branch: sampleCourse.branch || '',
    batch: '2024-27',
    previousSchool: '',
    status: 'Studying',
  });

  return workbook.xlsx.writeBuffer();
}

// Import Students from Excel
export async function importStudents(req) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(req.file.buffer);

  const sheet = workbook.getWorksheet('Students') || workbook.worksheets[0];

  if (!sheet || sheet.rowCount < 2) {
    return {
      totalRows: 0,
      imported: 0,
      failed: 0,
      errors: [],
    };
  }

  const headers = sheet.getRow(1).values.slice(1);
  const missingHeaders = COLUMNS.filter((column) => !headers.includes(column));

  if (missingHeaders.length) {
    return {
      totalRows: 0,
      imported: 0,
      failed: 0,
      errors: [
        {
          row: 1,
          message: `Missing columns: ${missingHeaders.join(', ')}`,
        },
      ],
    };
  }

  const errors = [];
  const imported = [];
  const scholarNumbers = new Set();
  const enrollmentNumbers = new Set();

  let totalRows = 0;

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
    const row = sheet.getRow(rowNumber);
    const data = {};

    COLUMNS.forEach((column) => {
      const columnIndex = headers.indexOf(column) + 1;
      data[column] = getCellValue(row.getCell(columnIndex).value);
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

    try {
      // Check that the selected course belongs to this institute
      const courseFilter = {
        ...scoped(req),
        shortCode: new RegExp(`^${escapeRegex(studentData.courseShortCode)}$`, 'i'),
      };
      // Use branch to distinguish courses having the same short code
      if (studentData.branch) {
        courseFilter.branch = studentData.branch;
      }

      const matchingCourses = await Course.find(courseFilter)
        .populate({
          path: 'affiliationId',
          match: {
            tenantId: req.scope.tenantId,
            instituteId: req.scope.instituteId,
          },
        })
        .limit(2)
        .lean();

      const validCourses = matchingCourses.filter((course) => course.affiliationId);

      if (validCourses.length === 0) {
        errors.push({
          row: rowNumber,
          messages: [`Invalid course short code or branch: ${studentData.courseShortCode}`],
        });
        continue;
      }

      if (validCourses.length > 1) {
        errors.push({
          row: rowNumber,
          messages: [
            `Course short code ${studentData.courseShortCode} is ambiguous. Enter the matching branch in the branch column.`,
          ],
        });
        continue;
      }

      const course = validCourses[0];

      // Automatically convert short code into MongoDB Course ID
      studentData.courseId = course._id;
      delete studentData.courseShortCode;

      const universityId = course.affiliationId.universityId;

      const existingScholar = await Student.findOne({
        ...scoped(req),
        scholarNo: studentData.scholarNo,
      }).lean();

      if (existingScholar) {
        errors.push({
          row: rowNumber,
          messages: ['Scholar number already exists in this institute'],
        });
        continue;
      }

      if (studentData.enrollmentNo) {
        const existingEnrollment = await Student.findOne({
          tenantId: req.scope.tenantId,
          universityId,
          enrollmentNo: studentData.enrollmentNo,
        }).lean();

        if (existingEnrollment) {
          errors.push({
            row: rowNumber,
            messages: ['Enrollment number already exists in this university'],
          });
          continue;
        }
      }

      const student = await withTransaction(async (session) => {
        const [createdStudent] = await Student.create(
          [
            {
              ...studentData,
              universityId,
              ...scoped(req),
              createdBy: req.user.id,
              updatedBy: req.user.id,
            },
          ],
          { session, ordered: true },
        );

        await audit(
          req,
          AUDIT_ACTIONS.CREATE,
          'student',
          createdStudent._id,
          null,
          createdStudent,
          session,
        );

        return createdStudent;
      });

      imported.push(student);
      scholarNumbers.add(scholarKey);

      if (enrollmentKey) {
        enrollmentNumbers.add(enrollmentKey);
      }
    } catch (err) {
      if (err.code === 11000) {
        errors.push({
          row: rowNumber,
          messages: ['Duplicate student record'],
        });
        continue;
      }

      throw err;
    }
  }

  return {
    totalRows,
    imported: imported.length,
    failed: errors.filter((item) => item.row !== 1).length,
    errors,
  };
}

// Yahan importStudents() function close ho gaya hai.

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

// Create a new student
export async function create(req, data) {
  const { universityId, course } = await checkCourse(req, data.courseId);
  const semester = validateSemesterForCourse(course, data.semester);

  const existingScholar = await Student.exists({
    ...scoped(req),
    scholarNo: data.scholarNo,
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
      enrollmentNo: data.enrollmentNo,
    });

    if (existingEnrollment) {
      throw ApiError.conflict('Enrollment number already exists', [
        { field: 'enrollmentNo', message: 'Already exists' },
      ]);
    }
  }

  const student = await Student.create({
    ...data,
    semester,
    universityId,
    ...scoped(req),
    createdBy: req.user.id,
    updatedBy: req.user.id,
  });

  await audit(req, AUDIT_ACTIONS.CREATE, ENTITY, student._id, null, student);

  return student;
}
// PATCH /api/v1/students/:id
export async function update(req, studentId, data) {
  // Verify student exists, belongs to the selected institute and is active.
  const existingStudent = await getActiveStudent(req, studentId);

  // Verify the selected course belongs to this institute and validate semester.
  const { universityId, course } = await checkCourse(
    req,
    data.courseId ?? existingStudent.courseId,
  );

  const changes = { ...data };
  if (course.pattern === COURSE_PATTERNS.YEAR) {
    changes.semester = validateSemesterForCourse(course, data.semester);
  } else {
    const semesterToKeep = Object.prototype.hasOwnProperty.call(changes, 'semester')
      ? changes.semester
      : existingStudent.semester;
    changes.semester = validateSemesterForCourse(course, semesterToKeep);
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
      scholarNo,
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
        enrollmentNo,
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

    await student.save({ session });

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
// DELETE /api/v1/students/:id
export async function remove(req, studentId) {
  // Verify institute scope and active student.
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

    // Block deletion while a TC application is active or has been issued.
    const blockingTC = await TC.exists({
      ...scoped(req),
      studentId: student._id,
      status: { $ne: 'rejected' },
    }).session(session);

    if (blockingTC) {
      throw ApiError.conflict(
        'Student cannot be deleted because a TC application is in process or has been issued.',
      );
    }

    const oldStudent = student.toObject();

    // Soft delete only. Never permanently delete the document.
    student.deletedAt = new Date();
    student.deletedBy = req.user.id;
    student.updatedBy = req.user.id;

    await student.save({ session });

    // Maintain audit history in the same transaction.
    await audit(
      req,
      AUDIT_ACTIONS.DELETE,
      ENTITY,
      student._id,
      oldStudent,
      student.toObject(),
      session,
    );

    return {
      id: student._id,
      deletedAt: student.deletedAt,
      deletedBy: student.deletedBy,
    };
  });
}
// Update existing student's status
export async function updateStatus(req, studentId, status) {
  const student = await getActiveStudent(req, studentId);

  if (!student) {
    throw ApiError.notFound('Student not found');
  }

  const oldStudent = student.toObject();

  student.status = status;
  student.updatedBy = req.user.id;

  await student.save();

  await audit(req, AUDIT_ACTIONS.UPDATE, ENTITY, student._id, oldStudent, student.toObject());

  return student;
}

// Upload or update student's photo
// PATCH /api/v1/students/:id/photo
export async function uploadPhoto(req, studentId, uploaded) {
  if (!uploaded) {
    throw ApiError.badRequest('Please upload a student photo');
  }

  // Check student scope and prevent photo updates on deleted students.
  await getActiveStudent(req, studentId);

  // Save new photo first.
  const newFile = await storage.save(req, uploaded);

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

  // Delete old photo only after the new reference and audit are committed.
  if (oldPhoto) {
    await storage.remove(oldPhoto);
  }

  return updatedStudent;
}
