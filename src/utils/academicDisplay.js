import { COURSE_PATTERNS } from '../constants/coursePatterns.js';

const FALLBACK_DISPLAY = '—';

/**
 * Parse a value into a positive integer (1..12), or return null if invalid/missing.
 */
function toPositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < 1) return null;
  return num;
}

/**
 * Format a positive integer as an ordinal string (1 -> '1st', 2 -> '2nd', 3 -> '3rd', 4 -> '4th', ...).
 */
export function formatOrdinal(value) {
  const num = toPositiveInt(value);
  if (num === null) return null;

  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;

  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function normalizePattern(student, course) {
  const raw = course?.pattern ?? student?.coursePattern ?? null;
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === COURSE_PATTERNS.SEMESTER || normalized === COURSE_PATTERNS.YEAR) {
    return normalized;
  }
  return null;
}

/**
 * Resolve the numeric academic year for a student given their course pattern.
 * Never fabricates a year when reliable semester/year data is missing.
 */
export function resolveAcademicYear(student, course) {
  const pattern = normalizePattern(student, course);
  const semester = toPositiveInt(student?.semester);
  const explicitYear = toPositiveInt(
    student?.academicYear ?? student?.year ?? student?.currentYear,
  );

  if (pattern === COURSE_PATTERNS.SEMESTER) {
    if (semester !== null) return Math.ceil(semester / 2);
    return explicitYear;
  }

  if (pattern === COURSE_PATTERNS.YEAR) {
    return explicitYear;
  }

  return explicitYear;
}

/**
 * Format the Year / Semester display label for Student List and Student Detail.
 * - Semester-wise with semester: '<Year> / <Semester>' (e.g. '2nd / 3rd')
 * - Semester-wise without semester: '<Year>' if reliable year exists, else '—'
 * - Year-wise: '<Year>' (ignores any unrelated semester value), else '—'
 * - Missing/unknown course pattern: '<Year>' if reliable year exists, else '—'
 */
export function formatYearSemesterDisplay(student, course) {
  const pattern = normalizePattern(student, course);
  const semester = toPositiveInt(student?.semester);
  const academicYear = resolveAcademicYear(student, course);

  if (pattern === COURSE_PATTERNS.SEMESTER) {
    if (semester !== null) {
      return `${formatOrdinal(academicYear)} / ${formatOrdinal(semester)}`;
    }
    return academicYear !== null ? formatOrdinal(academicYear) : FALLBACK_DISPLAY;
  }

  if (pattern === COURSE_PATTERNS.YEAR) {
    return academicYear !== null ? formatOrdinal(academicYear) : FALLBACK_DISPLAY;
  }

  return academicYear !== null ? formatOrdinal(academicYear) : FALLBACK_DISPLAY;
}

/**
 * Enrich a student object with consistent course pattern/duration and academic display fields
 * for both Student List and Student Detail API responses.
 */
export function enrichStudentAcademicFields(student, course) {
  const pattern = course?.pattern ?? null;
  const duration = course?.duration ?? null;

  return {
    ...student,
    track: student.track ?? '',
    semester: student.semester ?? null,
    academicYear: resolveAcademicYear(student, course),
    yearSemesterDisplay: formatYearSemesterDisplay(student, course),
    coursePattern: pattern,
    courseDuration: duration,
    course: course ? { pattern, duration } : null,
  };
}
