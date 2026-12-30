import { Router } from 'express';
import { protect, restrictTo } from '../middlewares/auth.middleware.js';
import { receiveTrackUpload } from '../middlewares/upload.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { respond } from '../utils/respond.js';
import * as songService from '../services/media/song.service.js';
import * as trackService from '../services/media/track.service.js';
import { resolveTrackAudio, streamAudioFile } from '../services/media/audioStream.service.js';
import { snippet } from '../services/media/snippet.service.js';
import { createUploadedTrack, cleanupUploads } from '../services/admin/adminUpload.service.js';

const router = Router();

router.get(
  '/',
  respond((r) => songService.getAllSongs(r.query), 200, 'Lấy danh sách bài hát thành công.'),
);
router.get(
  '/:id',
  respond((r) => songService.getSongById(r.params.id), 200, 'Lấy chi tiết bài hát thành công.'),
);
router.get(
  '/:id/stream',
  asyncHandler(async (req, res) => {
    const target = resolveTrackAudio(await trackService.getPublicTrack(req.params.id));
    if (target.url) return res.redirect(target.url);
    await streamAudioFile(target.file, req.headers.range, res);
  }),
);
router.get(
  '/:id/lyrics',
  respond(async (r) => {
    const track = await trackService.getPublicTrack(r.params.id);
    return { track_id: track.id || String(track._id), lines: track.synced_lyrics || [], time_unit: 'milliseconds' };
  }),
);
router.get(
  '/:id/snippet',
  asyncHandler((req, res) => snippet(req.params.id, req.headers.range, res)),
);
router.post(
  '/:id/like',
  protect,
  respond((r) => songService.toggleLike(r.user._id, r.params.id), 200, 'Đã cập nhật yêu thích.'),
);
router.put(
  '/:id/like',
  protect,
  respond((r) => songService.setLiked(r.user._id, r.params.id, true), 200, 'Đã cập nhật yêu thích.'),
);
router.delete(
  '/:id/like',
  protect,
  respond((r) => songService.setLiked(r.user._id, r.params.id, false), 200, 'Đã cập nhật yêu thích.'),
);
router.post(
  '/',
  protect,
  restrictTo('admin'),
  receiveTrackUpload,
  respond(
    async (r) => {
      let track;
      try {
        track = await createUploadedTrack(r.body, r.files, r.user._id);
      } catch (error) {
        await cleanupUploads(r.files);
        throw error;
      }
      return trackService.toLegacySong(await trackService.enrichTrackDetails(track));
    },
    201,
    'Đã tải bài hát lên.',
  ),
);

export default router;
