import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendList } from '../../utils/response.js';
import * as resultService from './result.service.js';

// Controllers only read the request, call the service and send the response.

export const list = asyncHandler(async (req, res) => {
  const { rows, meta } = await resultService.list(req);
  sendList(res, rows, meta);
});

export const getById = asyncHandler(async (req, res) => {
  sendSuccess(res, await resultService.getById(req, req.params.id));
});

export const create = asyncHandler(async (req, res) => {
  sendSuccess(res, await resultService.create(req, req.body), 201);
});

export const update = asyncHandler(async (req, res) => {
  sendSuccess(res, await resultService.update(req, req.params.id, req.body));
});

export const getStudentResult = asyncHandler(async (req, res) => {
  const { examTerm, session } = req.query;

  sendSuccess(
    res,
    await resultService.getStudentResult(req, req.params.studentId, {
      examTerm,
      session,
    }),
  );
});

export const getSummary = asyncHandler(async (req, res) => {
  sendSuccess(res, await resultService.getSummary(req));
});
