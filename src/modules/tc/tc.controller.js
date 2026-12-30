import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendList } from '../../utils/response.js';

import * as draftsService from './tc.drafts.service.js';
import * as approvalService from './tc.approval.service.js';
import * as workflowService from './tc.workflow.service.js';
import * as pdfService from './tc.pdf.service.js';
import * as previewService from './tc.preview.service.js';

// Eligibility and preview
export const checkEligibility = asyncHandler(async (req, res) => {
  const result = await draftsService.checkEligibility(req, req.params.studentId);
  sendSuccess(res, result);
});

export const getTCData = asyncHandler(async (req, res) => {
  const result = await draftsService.getTCData(req, req.params.studentId);
  sendSuccess(res, result);
});

// Draft APIs
export const createTC = asyncHandler(async (req, res) => {
  const result = await draftsService.createTC(req, req.body);
  sendSuccess(res, result, 201);
});

export const listTCs = asyncHandler(async (req, res) => {
  const result = await draftsService.listTCs(req);
  sendList(res, result.rows, result.meta);
});

export const getTCById = asyncHandler(async (req, res) => {
  const result = await draftsService.getTCById(req, req.params.id);
  sendSuccess(res, result);
});

export const updateTC = asyncHandler(async (req, res) => {
  const result = await draftsService.updateTC(req, req.params.id, req.body);
  sendSuccess(res, result);
});

// Read-only institute-specific template preview
export const preview = asyncHandler(async (req, res) => {
  const html = await previewService.previewTc(req, req.params.id);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  res.status(200).send(html);
});

// TC workflow APIs
export const submit = asyncHandler(async (req, res) => {
  const result = await workflowService.submit(req, req.params.id);
  sendSuccess(res, result);
});

export const approve = asyncHandler(async (req, res) => {
  const result = await approvalService.approve(req, req.params.id);
  sendSuccess(res, result);
});

export const reject = asyncHandler(async (req, res) => {
  const result = await workflowService.reject(req, req.params.id);
  sendSuccess(res, result);
});

export const pdf = asyncHandler(async (req, res) => {
  const pdfBuffer = await pdfService.generatePdf(req, req.params.id);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="TC-${req.params.id}.pdf"`);

  res.status(200).send(pdfBuffer);
});

export const reprint = asyncHandler(async (req, res) => {
  const pdfBuffer = await pdfService.reprintPdf(req, req.params.id, req.body.reason);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="TC-${req.params.id}-reprint.pdf"`);

  res.status(200).send(pdfBuffer);
});

export const issue = asyncHandler(async (req, res) => {
  const result = await workflowService.issue(req, req.params.id);
  sendSuccess(res, result);
});

export const cancel = asyncHandler(async (req, res) => {
  const result = await workflowService.cancel(req, req.params.id, req.body.cancellationReason);
  sendSuccess(res, result);
});

export const history = asyncHandler(async (req, res) => {
  const result = await workflowService.history(req, req.params.id);
  sendSuccess(res, result);
});

export const listSeries = asyncHandler(async (req, res) => {
  const result = await workflowService.listSeries(req);
  sendSuccess(res, result);
});

export const createSeries = asyncHandler(async (req, res) => {
  const result = await workflowService.createSeries(req, req.body);
  sendSuccess(res, result, 201);
});

export const updateSeries = asyncHandler(async (req, res) => {
  const result = await workflowService.updateSeries(req, req.params.id, req.body);
  sendSuccess(res, result);
});
