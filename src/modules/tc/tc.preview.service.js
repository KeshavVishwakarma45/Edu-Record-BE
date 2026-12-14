import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ApiError } from '../../utils/ApiError.js';
import { ERROR_CODES } from '../../utils/errorCodes.js';
import { scoped } from '../../utils/scoped.js';
import { File } from '../files/file.model.js';
import { getStream } from '../../utils/storage.js';

import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { Institute } from '../institutes/institute.model.js';
import { Affiliation } from '../institutes/affiliation.model.js';
import { University } from '../institutes/university.model.js';

import { TC_STATUSES } from '../../constants/tcStatuses.js';

import { findTc, buildPdfData, replaceTemplateValues } from './tc.helpers.js';

const TC_PREVIEW_TEMPLATE_BY_INSTITUTE = Object.freeze({
  SSISM: 'tc-ssism.html',
  SSEC: 'tc-ssec.html',
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function getLogoDataUri(req, logoId) {
  if (!logoId) return '';

  const file = await File.findOne({
    ...scoped(req),
    _id: logoId,
  })
    .select('_id storageKey mimeType')
    .lean();

  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimeType)) {
    return '';
  }

  const chunks = [];

  for await (const chunk of getStream(file)) {
    chunks.push(chunk);
  }

  const imageBuffer = Buffer.concat(chunks);

  if (!imageBuffer.length) return '';

  return `data:${file.mimeType};base64,${imageBuffer.toString('base64')}`;
}

export async function previewTc(req, id) {
  const tc = await findTc(req, id);

  if (![TC_STATUSES.PENDING_APPROVAL, TC_STATUSES.SUBMITTED].includes(tc.status)) {
    throw ApiError.conflict('Template preview is available only for pending TC applications');
  }

  const student = await Student.findOne({
    ...scoped(req),
    _id: tc.studentId,
    deletedAt: null,
  }).lean();

  if (!student) {
    throw ApiError.notFound('Student associated with this TC was not found');
  }

  const course = await Course.findOne({
    ...scoped(req),
    _id: student.courseId,
  }).lean();

  if (!course) {
    throw ApiError.notFound('Student course was not found');
  }

  const institute = await Institute.findOne({
    tenantId: req.scope.tenantId,
    _id: req.scope.instituteId,
  }).lean();

  if (!institute) {
    throw ApiError.notFound('Institute not found');
  }

  const templateName =
    TC_PREVIEW_TEMPLATE_BY_INSTITUTE[String(institute.shortCode || '').toUpperCase()];

  if (!templateName) {
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      `No TC preview template is configured for institute ${institute.shortCode || '(missing short code)'}`,
    );
  }

  const affiliation = await Affiliation.findOne({
    ...scoped(req),
    _id: course.affiliationId,
  }).lean();

  if (!affiliation) {
    throw ApiError.notFound('Course affiliation was not found');
  }

  const university = await University.findById(affiliation.universityId).lean();

  if (!university) {
    throw ApiError.notFound('Affiliated university was not found');
  }

  const templatePath = path.join(__dirname, '../../templates', templateName);

  let templateHtml;

  try {
    templateHtml = await fs.readFile(templatePath, 'utf8');
  } catch {
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      `Required TC preview template is missing: ${templateName}`,
    );
  }

  const snapshot = {
    institute,
    university,
    student,
    course,
    tc: {
      reasonForLeaving: tc.reasonForLeaving,
      conduct: tc.conduct,
    },
    numbering: {
      // Official reference and serial are generated only during approval.
      refNo: '',
      bookSerial: '',
    },
    // Approval date is intentionally blank before approval.
    approvedAt: null,
  };

  const pdfData = {
    ...buildPdfData(snapshot),
    logoDataUri: await getLogoDataUri(req, institute.logo),
  };

  return replaceTemplateValues(templateHtml, pdfData);
}
