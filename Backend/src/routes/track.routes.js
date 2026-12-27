import { Router } from 'express';
import * as trackService from '../services/media/track.service.js';
import { resolveTrackAudio, streamAudioFile } from '../services/media/audioStream.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { respond } from '../utils/respond.js';

const router = Router();

router.get(
  '/',
  respond((r) => trackService.getAllTracks(r.query), 200, 'Lấy danh sách bài hát thành công.'),
);
router.get(
  '/:id',
  respond((r) => trackService.getTrackById(r.params.id), 200, 'Lấy chi tiết bài hát thành công.'),
);
router.get(
  '/:id/stream',
  asyncHandler(async (req, res) => {
    const target = resolveTrackAudio(await trackService.getPublicTrack(req.params.id));
    if (target.url) return res.redirect(target.url);
    await streamAudioFile(target.file, req.headers.range, res);
  }),
);

export default router;
