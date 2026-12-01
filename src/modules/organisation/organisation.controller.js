import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import * as organisationService from './organisation.service.js';

export const overview = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.overview(req));
});

export const universities = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.universities());
});

export const createInstitute = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.createInstitute(req, req.body), 201);
});

export const updateInstitute = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.updateInstitute(req, req.params.id, req.body));
});

export const previewCombine = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.previewCombine(req, req.body));
});

export const combine = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.combine(req, req.body), 201);
});

export const renameUnit = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.renameUnit(req, req.params.id, req.body));
});
export const getUnitById = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.getUnitById(req, req.params.id));
});
export const previewJoin = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.previewJoin(req, req.params.id, req.body));
});

export const joinUnit = asyncHandler(async (req, res) => {
  await organisationService.joinUnit(req, req.params.id, req.body);
  sendSuccess(res, { id: req.params.id });
});

export const removeFromUnit = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.removeFromUnit(req, req.params.id, req.body));
});

export const separate = asyncHandler(async (req, res) => {
  await organisationService.separate(req, req.params.id);
  sendSuccess(res, { id: req.params.id });
});

// Institute assets
export const uploadAsset = asyncHandler(async (req, res) => {
  sendSuccess(
    res,
    await organisationService.uploadAsset(req, req.params.id, req.params.asset, req.file),
  );
});

export const deleteAsset = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.deleteAsset(req, req.params.id, req.params.asset));
});

// Institute departments
export const listDepartments = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.listDepartments(req, req.params.id));
});

export const createDepartment = asyncHandler(async (req, res) => {
  sendSuccess(res, await organisationService.createDepartment(req, req.params.id, req.body), 201);
});

export const updateDepartment = asyncHandler(async (req, res) => {
  sendSuccess(
    res,
    await organisationService.updateDepartment(
      req,
      req.params.id,
      req.params.departmentId,
      req.body,
    ),
  );
});

export const deleteDepartment = asyncHandler(async (req, res) => {
  await organisationService.deleteDepartment(req, req.params.id, req.params.departmentId);
  sendSuccess(res, { id: req.params.departmentId });
});
