import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ApiError } from '../../utils/ApiError.js';
import { ERROR_CODES } from '../../utils/errorCodes.js';
import { audit } from '../../utils/audit.js';
import { AUDIT_ACTIONS } from '../../constants/auditActions.js';
import { TC_STATUSES } from '../../constants/tcStatuses.js';
import { TC } from './tc.model.js';
import {
  findTc,
  buildPdfData,
  replaceTemplateValues,
  getActorId,
  ensureSuperAdminReadOnly,
} from './tc.helpers.js';
import { File } from '../files/file.model.js';
import { getStream } from '../../utils/storage.js';
import { scoped } from '../../utils/scoped.js';

const ENTITY = 'tc';

async function getLogoDataUri(req, snapshot) {
  const logoId = snapshot.institute?.logo;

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

const TC_PDF_TEMPLATE_BY_INSTITUTE = Object.freeze({
  SSISM: 'tc-ssism.html',
  SSEC: 'tc-ssec.html',
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Reuse Chromium and cap concurrent PDF work to avoid one browser per request.
let pdfBrowserPromise = null;
const PDF_CONCURRENCY = 2;
const PDF_QUEUE_LIMIT = 10;
let activePdfJobs = 0;
const pdfWaiters = [];

async function acquirePdfSlot() {
  const queued = activePdfJobs >= PDF_CONCURRENCY;
  if (queued) {
    if (pdfWaiters.length >= PDF_QUEUE_LIMIT) {
      throw new ApiError(
        429,
        ERROR_CODES.TOO_MANY_REQUESTS,
        'Too many TC PDF requests are already queued. Please try again shortly.',
      );
    }
    await new Promise((resolve) => pdfWaiters.push(resolve));
  } else {
    activePdfJobs += 1;
  }
  return () => {
    const next = pdfWaiters.shift();
    if (next) next();
    else activePdfJobs -= 1;
  };
}

async function getPdfBrowser() {
  if (!pdfBrowserPromise) {
    pdfBrowserPromise = import('puppeteer')
      .then(async ({ default: puppeteer }) => {
        const browser = await puppeteer.launch({
          headless: 'shell',
          args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });
        browser.once('disconnected', () => {
          pdfBrowserPromise = null;
        });
        return browser;
      })
      .catch((error) => {
        pdfBrowserPromise = null;
        throw error;
      });
  }
  const browser = await pdfBrowserPromise;
  if (browser.connected === false) {
    pdfBrowserPromise = null;
    return getPdfBrowser();
  }
  return browser;
}

async function buildRenderedHtml(req, tc, snapshot) {
  const shortCode = snapshot.institute?.shortCode;
  const templateName = TC_PDF_TEMPLATE_BY_INSTITUTE[shortCode];
  if (!templateName) {
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      `No TC PDF template is configured for institute ${shortCode || '(missing short code)'}`,
    );
  }

  const templatePath = path.join(__dirname, '../../templates', templateName);

  let html;

  try {
    html = await fs.readFile(templatePath, 'utf8');
  } catch {
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      `Required TC PDF template is missing: ${templateName}`,
    );
  }

  const logoDataUri = await getLogoDataUri(req, snapshot);

  const pdfData = {
    ...buildPdfData(snapshot),
    logoDataUri,
  };
  const templateBaseUrl = pathToFileURL(
    `${path.join(__dirname, '../../templates')}${path.sep}`,
  ).href;
  let finalHtml = replaceTemplateValues(html, pdfData).replace(
    '<head>',
    `<head><base href="${templateBaseUrl}">`,
  );

  if (!logoDataUri) {
    finalHtml = finalHtml.replace(
      /<img class="logo" src="" alt="Institute logo" \/>/g,
      '<img class="logo" src="" alt="Institute logo" style="display:none" />',
    );
  }

  return finalHtml;
}

async function renderPdfBuffer(finalHtml) {
  let releasePdfSlot;
  let page;

  try {
    releasePdfSlot = await acquirePdfSlot();
    const browser = await getPdfBrowser();
    page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.setDefaultTimeout(15000);
    page.on('request', (request) => {
      const protocol = request.url().split(':', 1)[0] + ':';
      const action = ['data:', 'file:'].includes(protocol) ? request.continue() : request.abort();
      action.catch(() => {});
    });

    await page.setContent(finalHtml, { waitUntil: 'networkidle0', timeout: 20000 });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '8mm', right: '8mm', bottom: '8mm', left: '8mm' },
      timeout: 30000,
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      500,
      ERROR_CODES.INTERNAL_ERROR,
      'TC PDF renderer is unavailable or failed to render the template',
    );
  } finally {
    await page?.close().catch(() => {});
    releasePdfSlot?.();
  }
}

export async function generatePdf(req, id) {
  ensureSuperAdminReadOnly(req);
  const tc = await findTc(req, id);

  if (![TC_STATUSES.APPROVED, TC_STATUSES.ISSUED].includes(tc.status)) {
    throw ApiError.conflict('PDF can only be generated for approved or issued TC');
  }

  if (!tc.snapshot) {
    throw ApiError.conflict('Approved TC snapshot is not available');
  }

  const finalHtml = await buildRenderedHtml(req, tc, tc.snapshot);

  // Atomically claim the single official PDF print slot before rendering.
  const printedAt = new Date();
  const actorUserId = getActorId(req);
  const claimedTc = await TC.findOneAndUpdate(
    {
      ...scoped(req),
      _id: tc._id,
      status: { $in: [TC_STATUSES.APPROVED, TC_STATUSES.ISSUED] },
      pdfPrintedAt: null,
    },
    {
      $set: {
        pdfPrintedAt: printedAt,
        pdfPrintedBy: actorUserId,
        updatedBy: actorUserId,
      },
      $push: {
        printVersions: {
          version: 1,
          type: 'ORIGINAL',
          requestedBy: actorUserId,
          printedBy: actorUserId,
          printedAt,
          reason: null,
          snapshot: tc.snapshot,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!claimedTc) {
    throw ApiError.conflict(
      'Official TC PDF has already been printed. Use Audited Reprint if a reprint is required.',
    );
  }

  try {
    const pdfBuffer = await renderPdfBuffer(finalHtml);

    await audit(req, AUDIT_ACTIONS.TC_PDF_GENERATED, ENTITY, tc._id, null, {
      status: tc.status,
      refNo: tc.refNo,
      version: 1,
      generatedAt: printedAt,
    });

    return pdfBuffer;
  } catch (error) {
    await TC.updateOne(
      { ...scoped(req), _id: tc._id, pdfPrintedAt: printedAt },
      { $set: { pdfPrintedAt: null, pdfPrintedBy: null }, $pop: { printVersions: 1 } },
    ).catch(() => {});
    throw error;
  }
}

export async function reprintPdf(req, id, reason) {
  ensureSuperAdminReadOnly(req);

  const trimmedReason = String(reason ?? '').trim();
  if (!trimmedReason) {
    throw ApiError.badRequest('Reprint reason is required');
  }

  const tc = await findTc(req, id);

  if (![TC_STATUSES.APPROVED, TC_STATUSES.ISSUED].includes(tc.status)) {
    throw ApiError.conflict('Reprint is only available for approved or issued TCs');
  }

  if (!tc.snapshot) {
    throw ApiError.conflict('Approved TC snapshot is not available');
  }

  const finalHtml = await buildRenderedHtml(req, tc, tc.snapshot);
  const reprintedAt = new Date();
  const actorUserId = getActorId(req);
  const nextVersion = (tc.printVersions?.length || (tc.pdfPrintedAt ? 1 : 0)) + 1;

  const updatedTc = await TC.findOneAndUpdate(
    {
      ...scoped(req),
      _id: tc._id,
      status: { $in: [TC_STATUSES.APPROVED, TC_STATUSES.ISSUED] },
    },
    {
      $inc: { reprintCount: 1 },
      $set: {
        updatedBy: actorUserId,
        ...(tc.pdfPrintedAt ? {} : { pdfPrintedAt: reprintedAt, pdfPrintedBy: actorUserId }),
      },
      $push: {
        printVersions: {
          version: nextVersion,
          type: 'REPRINT',
          requestedBy: actorUserId,
          printedBy: actorUserId,
          printedAt: reprintedAt,
          reason: trimmedReason,
          snapshot: tc.snapshot,
        },
      },
    },
    { returnDocument: 'after' },
  );

  if (!updatedTc) {
    throw ApiError.conflict('Unable to record TC reprint');
  }

  try {
    const pdfBuffer = await renderPdfBuffer(finalHtml);

    await audit(
      req,
      AUDIT_ACTIONS.TC_REPRINTED,
      ENTITY,
      tc._id,
      { reprintCount: tc.reprintCount ?? 0 },
      {
        status: tc.status,
        refNo: tc.refNo,
        bookSerial: tc.bookSerial,
        version: nextVersion,
        reason: trimmedReason,
        reprintedAt,
      },
    );

    return pdfBuffer;
  } catch (error) {
    await TC.updateOne(
      { ...scoped(req), _id: tc._id },
      { $inc: { reprintCount: -1 }, $pop: { printVersions: 1 } },
    ).catch(() => {});
    throw error;
  }
}

export async function closePdfBrowser() {
  if (!pdfBrowserPromise) return;
  const browser = await pdfBrowserPromise.catch(() => null);
  pdfBrowserPromise = null;
  await browser?.close().catch(() => {});
}

// --------------------------------------------------
