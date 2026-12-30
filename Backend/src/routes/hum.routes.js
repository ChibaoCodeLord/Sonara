import { Router } from 'express';
import { protect, optionalAuth } from '../middlewares/auth.middleware.js';
import { receiveHumUpload } from '../middlewares/upload.middleware.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { streamAudioFile } from '../services/media/audioStream.service.js';
import { resolvePublicDemoAudioFile, proxyQbhAudio, verifyHumAudioSignature } from '../services/hum/index.js';
import { ApiError } from '../utils/apiError.js';
import { respond } from '../utils/respond.js';
import * as hum from '../services/hum/hum.service.js';

const router = Router();

router.get('/status', respond(() => hum.humStatus()));

router.get(
  '/health',
  respond(() => hum.qbhHealth()),
);
router.get(
  '/proxy-audio',
  asyncHandler(async (req, res) => {
    const safePath = String(req.query.path || '');
    if (!safePath.startsWith('/query-preview/') && !safePath.startsWith('/clip/')) {
      throw new ApiError(400, 'Đường dẫn nghe lại không hợp lệ.');
    }
    if (!verifyHumAudioSignature(safePath, req.query.exp, req.query.sig)) {
      throw new ApiError(403, 'Chữ ký nghe lại âm thanh đã hết hạn hoặc không hợp lệ.');
    }
    await proxyQbhAudio(safePath, req, res);
  }),
);
router.get(
  '/demo-audio/:filename',
  asyncHandler(async (req, res) => {
    const filePath = await resolvePublicDemoAudioFile(req.params.filename);
    await streamAudioFile(filePath, req.headers.range, res);
  }),
);
router.post(
  '/search',
  optionalAuth,
  rateLimit({ limit: 30 }),
  receiveHumUpload,
  respond((r) => hum.searchHum(r.user, r.file, r.body)),
);
router.post(
  '/logs/:id/feedback',
  optionalAuth,
  respond((r) => hum.submitHumFeedback(r.user, r.params.id, r.body)),
);
router.get(
  '/history',
  protect,
  respond((r) => hum.humHistory(r.user)),
);
router.delete(
  '/history/:id',
  protect,
  respond((r) => hum.deleteHumHistory(r.user, r.params.id)),
);
router.delete(
  '/history',
  protect,
  respond((r) => hum.deleteHumHistory(r.user)),
);

export default router;
