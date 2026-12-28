import { ApiResponse } from './apiResponse.js';
import { asyncHandler } from './asyncHandler.js';

export const respond = (work, status = 200, message = 'Thành công.') =>
  asyncHandler(async (req, res) => res.status(status).json(new ApiResponse(status, await work(req), message)));
