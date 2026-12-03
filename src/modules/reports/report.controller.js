import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendList } from '../../utils/response.js';

import * as reportService from './report.service.js';

// GET /api/v1/reports/not-received
export const getNotReceivedDocuments = asyncHandler(async (req, res) => {
  const { rows, meta } = await reportService.getNotReceivedDocuments(req);

  sendList(res, rows, meta);
});
