import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ApiError } from '../../utils/ApiError.js';
import { ERROR_CODES } from '../../utils/errorCodes.js';
import { File } from '../files/file.model.js';
import { getStream } from '../../utils/storage.js';

import { Student } from '../students/student.model.js';
import { Course } from '../courses/course.model.js';
import { Institute } from '../institutes/institute.model.js';
import { Affiliation } from '../institutes/affiliation.model.js';
import { University } from '../institutes/university.model.js';
import { ClearanceApplication } from '../clearance/clearanceApplication.model.js';

import { TC_STATUSES } from '../../constants/tcStatuses.js';

import {
  findTc,
  buildPdfData,
  replaceTemplateValues,
  getLatestStudentResult,
} from './tc.helpers.js';

const TC_PREVIEW_TEMPLATE_BY_INSTITUTE = Object.freeze({
  SSISM: 'tc-ssism.html',
  SSEC: 'tc-ssec.html',
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function getLogoDataUri(req, instituteId, logoId) {
  if (!logoId) return '';

  const file = await File.findOne({
    tenantId: req.scope.tenantId,
    instituteId,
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

  if (tc.status === TC_STATUSES.CANCELLED) {
    throw ApiError.conflict('Template preview is not available for cancelled TCs');
  }

  let snapshot = null;

  if ([TC_STATUSES.APPROVED, TC_STATUSES.ISSUED].includes(tc.status) && tc.snapshot) {
    snapshot = tc.snapshot;
  } else {
    const instituteFilter = {
      tenantId: req.scope.tenantId,
      instituteId: tc.instituteId,
    };

    const student = await Student.findOne({
      ...instituteFilter,
      _id: tc.studentId,
      deletedAt: null,
    }).lean();

    if (!student) {
      throw ApiError.notFound('Student associated with this TC was not found');
    }

    const course = await Course.findOne({
      ...instituteFilter,
      _id: student.courseId,
    }).lean();

    if (!course) {
      throw ApiError.notFound('Student course was not found');
    }

    const institute = await Institute.findOne({
      tenantId: req.scope.tenantId,
      _id: tc.instituteId,
    }).lean();

    if (!institute) {
      throw ApiError.notFound('Institute not found');
    }

    const affiliation = await Affiliation.findOne({
      ...instituteFilter,
      _id: course.affiliationId,
    }).lean();

    if (!affiliation) {
      throw ApiError.notFound('Course affiliation was not found');
    }

    const university = await University.findById(affiliation.universityId).lean();

    if (!university) {
      throw ApiError.notFound('Affiliated university was not found');
    }

    const latestResult = await getLatestStudentResult(req, student._id, tc.instituteId);
    const clearanceApp = tc.clearanceApplicationId
      ? await ClearanceApplication.findOne({
          ...instituteFilter,
          _id: tc.clearanceApplicationId,
        })
          .select('leavingYear courseCompletionStatus')
          .lean()
      : null;

    snapshot = {
      institute,
      university,
      student,
      course,
      result: latestResult,
      tc: {
        reasonForLeaving: tc.reasonForLeaving,
        conduct: tc.conduct,
        leavingYear: clearanceApp?.leavingYear || '',
        courseCompletionStatus: clearanceApp?.courseCompletionStatus || null,
        lastFeesPaid: tc.lastFeesPaid ?? '',
        lastFeesPaidDate: tc.lastFeesPaidDate ?? null,
        pendingFees: tc.pendingFees ?? '',
      },
      numbering: {
        refNo: tc.refNo || '',
        bookSerial: tc.bookSerial || '',
      },
      approvedAt: tc.approvedAt || null,
    };
  }

  const shortCode = String(snapshot.institute?.shortCode || '').toUpperCase();
  const templateName = TC_PREVIEW_TEMPLATE_BY_INSTITUTE[shortCode];

  if (!templateName) {
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      `No TC preview template is configured for institute ${snapshot.institute?.shortCode || '(missing short code)'}`,
    );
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

  const logoDataUri = await getLogoDataUri(req, tc.instituteId, snapshot.institute?.logo);

  const pdfData = {
    ...buildPdfData(snapshot),
    logoDataUri,
  };

  const templateBaseUrl = pathToFileURL(
    `${path.join(__dirname, '../../templates')}${path.sep}`,
  ).href;

  let renderedHtml = replaceTemplateValues(templateHtml, pdfData).replace(
    '<head>',
    `<head><base href="${templateBaseUrl}">`,
  );

  if (!logoDataUri) {
    renderedHtml = renderedHtml.replace(
      /<img class="logo" src="" alt="Institute logo" \/>/g,
      '<img class="logo" src="" alt="Institute logo" style="display:none" />',
    );
  }

  return renderedHtml;
}
