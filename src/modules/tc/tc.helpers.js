import { TC } from './tc.model.js';
import { Result } from '../results/result.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { scoped } from '../../utils/scoped.js';
import { findScopedOr404 } from '../../utils/findScoped.js';
import { validateMandatoryClearances } from '../clearance/clearance.service.js';

export function getActorId(req) {
  return req.user?.id;
}

// Super Admin has read-only access to TC operations (consistent with Clearance ADR-018).
export function ensureSuperAdminReadOnly(req) {
  if (req.user?.isSuperAdmin) {
    throw ApiError.forbidden('Super Admin has view-only access to TC operations');
  }
}

export function getClearanceApplicationId(tc) {
  if (!tc.clearanceApplicationId) {
    throw ApiError.badRequest('Clearance application is not linked with this TC');
  }
  return tc.clearanceApplicationId;
}

export async function checkMandatoryClearances(req, tc, session = null) {
  const result = await validateMandatoryClearances(
    req,
    tc.studentId,
    getClearanceApplicationId(tc),
    session,
  );
  if (!result.isEligibleForTCSubmission) {
    throw ApiError.conflict(
      'TC cannot proceed because mandatory department clearances are incomplete',
      { incompleteDepartments: result.incompleteDepartments },
    );
  }
  return result;
}

export async function findTc(req, id, session = null) {
  if (session) {
    const tc = await TC.findOne({ ...scoped(req), _id: id }).session(session);
    if (tc) return tc;
  }
  return findScopedOr404(req, TC, id, 'tc');
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function normalizeYesNo(value) {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'yes') return 'Yes';
  if (normalized === 'no') return 'No';
  return '';
}

export async function ensureBookSerialAvailable(
  req,
  instituteId,
  bookSerial,
  excludeTcId = null,
  session = null,
) {
  if (bookSerial === null || bookSerial === undefined) return;
  const query = {
    tenantId: req.scope.tenantId,
    instituteId,
    bookSerial,
    ...(excludeTcId ? { _id: { $ne: excludeTcId } } : {}),
  };
  const existing = await TC.findOne(query).select('_id bookSerial').session(session).lean();
  if (existing) {
    throw ApiError.conflict(
      `Physical TC number ${bookSerial} is already allocated in this institute`,
    );
  }
}

export async function getLatestStudentResult(req, studentId, instituteId, session = null) {
  const query = Result.findOne({
    tenantId: req.scope.tenantId,
    instituteId,
    studentId,
  })
    .sort({ resultDate: -1, createdAt: -1 })
    .lean();

  if (session) query.session(session);
  const result = await query;
  if (!result) return null;

  const lastExamination = [result.examTerm, result.session ? `(${result.session})` : '']
    .filter(Boolean)
    .join(' ');

  return {
    _id: result._id,
    examTerm: result.examTerm,
    session: result.session,
    lastExamination,
    resultStatus: result.resultStatus || '',
    division: result.division || '',
    cgpa: result.cgpa ?? null,
    resultDate: result.resultDate ?? null,
  };
}

function formatYear(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
  }).format(date);
}

export function buildPdfData(snapshot) {
  const institute = snapshot.institute ?? {};
  const university = snapshot.university ?? {};
  const student = snapshot.student ?? {};
  const course = snapshot.course ?? {};
  const tc = snapshot.tc ?? {};
  const numbering = snapshot.numbering ?? {};
  const result = snapshot.result ?? {};

  const admissionYear =
    formatYear(student.admissionDate) || (student.batch ? String(student.batch) : '');
  const leavingYear = tc.leavingYear || formatYear(snapshot.approvedAt);
  const cgpaText =
    result.cgpa !== null && result.cgpa !== undefined && result.cgpa !== ''
      ? `(CGPA: ${result.cgpa})`
      : '';

  return {
    // Institute details
    instituteName: institute.name,
    instituteAddress: institute.address,
    instituteShortCode: institute.shortCode,
    principalName: institute.principalName,

    // University details
    universityName: university.name,
    universityShortCode: university.shortCode,
    enrollmentLabel: university.enrollmentLabel,

    // Student details
    studentName: student.name,
    fatherName: student.fatherName,
    motherName: student.motherName,
    address: student.address,
    mobile: student.mobile,
    category: student.category,
    enrollmentNo: student.enrollmentNo,
    scholarNo: student.scholarNo,
    rollNo: student.rollNo,
    dob: formatDate(student.dob),
    admissionDate: formatDate(student.admissionDate),

    // Course details
    courseName: course.name,
    branch: student.branch || course.branch,

    // TC & academic details
    reasonForLeaving: tc.reasonForLeaving,
    conduct: tc.conduct,
    refNo: numbering.refNo,
    bookSerial: numbering.bookSerial,
    lastExamination: result.lastExamination || '',
    resultStatus: result.resultStatus || '',
    division: result.division || '',
    cgpa: cgpaText,
    resultDate: formatDate(result.resultDate),
    lastFeesPaid: tc.lastFeesPaid || '',
    lastFeesPaidDate: formatDate(tc.lastFeesPaidDate),
    pendingFees: tc.pendingFees || '',
    admissionYear,
    leavingYear,
    approvedAt: formatDate(snapshot.approvedAt),
  };
}

export function replaceTemplateValues(html, data) {
  let output = html;
  for (const [key, value] of Object.entries(data)) {
    const placeholder = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
    // Function replacement prevents names containing $&, $' or $` being expanded by String.replace.
    output = output.replace(placeholder, () => escapeHtml(value));
  }
  return output;
}
