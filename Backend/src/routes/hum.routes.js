import { Router } from 'express';
import { protect, optionalAuth } from '../middlewares/auth.middleware.js';
import { receiveHumUpload } from '../middlewares/upload.middleware.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { streamAudioFile } from '../services/audioStream.service.js';
import { resolveDemoAudioFile } from '../services/adminHum.service.js';
import { respond } from './core.routes.js';
import * as hum from '../services/hum.service.js';

const router = Router();

router.get('/health', respond(() => hum.qbhHealth()));
router.get('/demo-audio/:filename', asyncHandler(async (req, res) => {
  const filePath = await resolveDemoAudioFile(req.params.filename);
  await streamAudioFile(filePath, req.headers.range, res);
}));
router.post('/search', optionalAuth, rateLimit({ limit: 30 }), receiveHumUpload, respond(r => hum.searchHum(r.user, r.file, r.body)));
router.post('/logs/:id/feedback', optionalAuth, respond(r => hum.submitHumFeedback(r.user, r.params.id, r.body)));
router.get('/history', protect, respond(r => hum.humHistory(r.user)));
router.delete('/history/:id', protect, respond(r => hum.deleteHumHistory(r.user, r.params.id)));
router.delete('/history', protect, respond(r => hum.deleteHumHistory(r.user)));

export default router;
