import { STUDENT_STATUSES } from '../src/constants/statuses.js';
import { GENDERS } from '../src/constants/genders.js';
import { CATEGORIES } from '../src/constants/categories.js';
import {
  updateStudentSchema,
  updateStudentStatusSchema,
  studentImportRowSchema,
} from '../src/modules/students/student.validation.js';

test('student profile PATCH cannot set status directly', () => {
  const result = updateStudentSchema.validate({ status: STUDENT_STATUSES.TC_ISSUED });
  expect(result.error).toBeDefined();
});

test('manual status route rejects TC_ISSUED', () => {
  const result = updateStudentStatusSchema.validate({ status: STUDENT_STATUSES.TC_ISSUED });
  expect(result.error).toBeDefined();
});

test('student import rejects TC_ISSUED', () => {
  const result = studentImportRowSchema.validate({
    scholarNo: 'S-001',
    name: 'Test Student',
    fatherName: 'Parent Name',
    dob: '2005-01-01',
    gender: GENDERS.MALE,
    category: CATEGORIES.GEN,
    admissionDate: '2023-07-01',
    courseShortCode: 'BCA',
    status: STUDENT_STATUSES.TC_ISSUED,
  });
  expect(result.error?.details.some((detail) => detail.path[0] === 'status')).toBe(true);
});

test.each(['=HYPERLINK("https://example.com")', '+SUM(1,1)', '-1+2', '@SUM(1,1)'])(
  'student name validation rejects spreadsheet formula prefix %s',
  (name) => {
    const result = studentImportRowSchema.validate({
      scholarNo: 'S-002',
      name,
      fatherName: 'Parent Name',
      dob: '2005-01-01',
      gender: GENDERS.MALE,
      category: CATEGORIES.GEN,
      admissionDate: '2023-07-01',
      courseShortCode: 'BCA',
    });
    expect(result.error).toBeDefined();
  },
);
