import { Router } from 'express';
import { protect, restrictTo, restrictAdminTier } from '../middlewares/auth.middleware.js';
import {
  receiveTrackUpload,
  receivePlaylistCover,
  receiveHumUpload,
  receiveQbhModelUpload,
  receiveQbhSongsUpload,
} from '../middlewares/upload.middleware.js';
import { createUploadedTrack, cleanupUploads } from '../services/admin/adminUpload.service.js';
import { enrichTrackDetails } from '../services/media/track.service.js';
import * as moderation from '../services/admin/moderation.service.js';
import { respond } from '../utils/respond.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';
import * as session from '../services/admin/adminSession.service.js';
import * as read from '../services/admin/adminRead.service.js';
import * as entities from '../services/admin/adminEntities.service.js';
import * as users from '../services/admin/adminUsers.service.js';
import * as ops from '../services/admin/adminOps.service.js';
import * as platform from '../services/admin/adminPlatform.service.js';
import * as adminHum from '../services/hum/index.js';
import * as adminYoutube from '../services/admin/adminYoutube.service.js';
import { streamAudioFile } from '../services/media/audioStream.service.js';
import { previewSession, streamPreview } from '../services/admin/adminMedia.service.js';
import { inspectCover } from '../services/admin/adminMetadata.service.js';
const router = Router();
router.post(
  '/session',
  session.adminClient,
  rateLimit({ limit: 5, failedOnly: true }),
  asyncHandler(async (req, res) => res.json({ data: await session.loginAdmin(req, res) })),
);
router.post(
  '/session/refresh',
  session.adminClient,
  rateLimit({ limit: 60 }),
  asyncHandler(async (req, res) => res.json({ data: await session.refreshAdmin(req, res) })),
);
router.post(
  '/session/logout',
  session.adminClient,
  asyncHandler(async (req, res) => res.json({ data: await session.logoutAdmin(req, res) })),
);
router.get('/media/:token', rateLimit({ limit: 300 }), asyncHandler(streamPreview));
router.get(
  '/hum/proxy-audio',
  asyncHandler((req, res) => {
    const lab = req.query.lab === '1';
    if (
      !adminHum.verifyHumAudioSignature(lab ? `lab:${req.query.path}` : req.query.path, req.query.exp, req.query.sig)
    ) {
      return res.status(401).json({ success: false, message: 'Liên kết audio đã hết hạn hoặc không hợp lệ.' });
    }
    return adminHum.proxyQbhAudio(req.query.path, req, res, lab);
  }),
);
router.get(
  '/hum/demo-audio/:filename',
  asyncHandler(async (req, res) => {
    if (!adminHum.verifyHumAudioSignature(`demo:${req.params.filename}`, req.query.exp, req.query.sig)) {
      return res.status(401).json({ success: false, message: 'Liên kết audio demo đã hết hạn hoặc không hợp lệ.' });
    }
    return streamAudioFile(await adminHum.resolveDemoAudioFile(req.params.filename), req.headers.range, res);
  }),
);
router.get(
  '/youtube/jobs/:id/audio',
  asyncHandler(async (req, res) => {
    if (!adminHum.verifyHumAudioSignature(`yt:${req.params.id}`, req.query.exp, req.query.sig)) {
      return res.status(401).json({ success: false, message: 'Liên kết audio đã hết hạn hoặc không hợp lệ.' });
    }
    const { filePath, filename } = await adminYoutube.resolveYoutubeAudioFile(req.params.id);
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    }
    return streamAudioFile(filePath, req.headers.range, res);
  }),
);
router.use(protect, restrictTo('admin'));
router.get(
  '/overview',
  respond((r) => read.overview(r.query)),
);
router.get(
  '/songs',
  respond((r) => read.songs(r.query)),
);
router.get(
  '/songs/:id',
  respond((r) => read.songDetail(r.params.id)),
);
router.post(
  '/songs',
  restrictAdminTier('super_admin', 'moderator'),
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
      return enrichTrackDetails(track);
    },
    201,
    'Đã tải bài hát lên.',
  ),
);
router.patch(
  '/songs/:id',
  restrictAdminTier('super_admin', 'moderator'),
  receivePlaylistCover,
  respond(async (r) => {
    const files = { cover: r.file ? [r.file] : [] };
    try {
      if (['true', 'false'].includes(r.body.explicit)) r.body.explicit = r.body.explicit === 'true';
      const coverUrl = await inspectCover(files);
      return await moderation.editTrack(r.user, r.params.id, r.body, false, { coverUrl });
    } catch (e) {
      await cleanupUploads(files);
      throw e;
    }
  }),
);
router.delete(
  '/songs/:id',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => moderation.editTrack(r.user, r.params.id, r.body || {}, true)),
);
router.post(
  '/songs/:id/preview-session',
  respond((r) => previewSession(r.user, r.auth.sessionId, r.params.id)),
);
router.get(
  '/reports',
  respond((r) => moderation.reports(r.query)),
);
router.get(
  '/reports/:id',
  respond((r) => read.reportDetail(r.params.id)),
);
router.patch(
  '/reports/:id',
  respond((r) => moderation.resolveReport(r.user, r.params.id, r.body)),
);
router.get(
  '/audit-logs',
  respond((r) => moderation.auditLogs(r.query)),
);
for (const [path, kind] of [
  ['artists', 'artist'],
  ['albums', 'album'],
]) {
  router.get(
    '/' + path,
    respond((r) => entities.entities(kind, r.query)),
  );
  router.post(
    '/' + path,
    restrictAdminTier('super_admin', 'moderator'),
    respond((r) => entities.editEntity(r.user, kind, null, r.body), 201),
  );
  router.get(
    '/' + path + '/:id',
    respond((r) => entities.entityDetail(kind, r.params.id, r.query)),
  );
  router.patch(
    '/' + path + '/:id',
    restrictAdminTier('super_admin', 'moderator'),
    respond((r) => entities.editEntity(r.user, kind, r.params.id, r.body)),
  );
}
router.get(
  '/genres',
  respond(() => entities.genreList()),
);
router.post(
  '/genres',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => entities.editGenre(r.user, null, r.body), 201),
);
router.patch(
  '/genres/:slug',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => entities.editGenre(r.user, r.params.slug, r.body)),
);
router.get(
  '/users',
  respond((r) => users.users(r.query)),
);
router.get(
  '/users/:id',
  respond((r) => users.userDetail(r.params.id)),
);
router.patch(
  '/users/:id',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => users.mutateUser(r.user, r.params.id, r.body)),
);
router.post(
  '/users/:id/revoke-sessions',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => users.mutateUser(r.user, r.params.id, r.body, true)),
);
router.get(
  '/ingestion',
  respond(() => ops.ingestion()),
);
router.get(
  '/audio-audits',
  respond(() => ops.audits()),
);
router.post(
  '/audio-audits',
  restrictAdminTier('super_admin', 'moderator'),
  rateLimit({ limit: 5 }),
  respond((r) => ops.startAudit(r.user, r.body), 202),
);
router.get(
  '/audio-audits/:id',
  respond((r) => ops.auditDetail(r.params.id)),
);
router.get(
  '/system',
  respond(() => ops.system()),
);
router.get(
  '/dashboard-stats',
  respond(() => platform.adminDashboardStats()),
);
router.get(
  '/creator-applications',
  respond((r) => platform.creatorApplications(r.query)),
);
router.patch(
  '/creator-applications/:id',
  respond((r) => platform.resolveCreatorApplication(r.user, r.params.id, r.body)),
);
router.get(
  '/creator-claims',
  respond((r) => platform.artistClaims(r.query)),
);
router.patch(
  '/creator-claims/:id',
  respond((r) => platform.resolveArtistClaim(r.user, r.params.id, r.body)),
);
router.get(
  '/review-queue',
  respond((r) => platform.reviewQueue(r.query)),
);
router.patch(
  '/review-queue/:id',
  respond((r) => platform.resolveTrackReview(r.user, r.params.id, r.body)),
);
router.get(
  '/creators',
  respond(() => platform.creatorsList()),
);
router.post(
  '/artists/merge',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => platform.mergeArtists(r.user, r.body)),
);
router.get(
  '/dmca',
  respond((r) => platform.dmcaList(r.query)),
);
router.patch(
  '/dmca/:id',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => platform.resolveDmca(r.user, r.params.id, r.body)),
);
router.get(
  '/hum/status',
  respond(() => platform.humAdminStats()),
);
router.get(
  '/hum/models',
  respond(() => adminHum.listQbhModels()),
);
router.post(
  '/hum/models/sync',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.syncAndCleanModels(r.user)),
);
router.post(
  '/hum/models/activate-best',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.activateBestModel(r.user)),
);
router.post(
  '/hum/models',
  restrictAdminTier('super_admin'),
  receiveQbhModelUpload,
  respond((r) => adminHum.createQbhModel(r.user, r.body, r.file), 201),
);
router.patch(
  '/hum/models/:id',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.updateQbhModel(r.user, r.params.id, r.body)),
);
router.delete(
  '/hum/models/:id',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.deleteQbhModel(r.user, r.params.id)),
);
router.post(
  '/hum/models/:id/activate',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.activateSystemModel(r.user, r.params.id, r.body)),
);
router.post(
  '/hum/corpus',
  restrictAdminTier('super_admin'),
  respond((r) => adminHum.setSystemCorpus(r.user, r.body)),
);
router.get(
  '/hum/library-pool',
  respond((r) => adminHum.getLibraryPool(r.query)),
);
router.get(
  '/hum/indexing-status',
  respond(() => adminHum.getIndexingStatus()),
);
router.post(
  '/hum/index-batch',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => adminHum.indexBatch(r.user, r.body)),
);
router.post(
  '/hum/remove-embedding',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => adminHum.indexBatch(r.user, { ...r.body, mode: 'unindex' })),
);
router.post(
  '/hum/songs/upload',
  restrictAdminTier('super_admin', 'moderator'),
  receiveQbhSongsUpload,
  respond((r) => adminHum.uploadDemoSongs(r.user, r.files, r.body), 201),
);
router.post(
  '/hum/reindex',
  restrictAdminTier('super_admin', 'moderator'),
  respond(() => adminHum.qbhFetch('/api/reindex', { method: 'POST' }, 25000)),
);
router.post(
  '/hum/test-search',
  receiveHumUpload,
  respond((r) => adminHum.adminTestSearch(r.user, r.file, r.body)),
);
router.post(
  '/hum/self-test',
  respond((r) => adminHum.adminSelfTest(r.body)),
);
router.post(
  '/hum/feedback',
  respond((r) => adminHum.adminSaveFeedback(r.user, r.body)),
);
router.get(
  '/youtube/status',
  respond(() => adminYoutube.getYoutubeAdminStatus()),
);
router.post(
  '/youtube/jobs',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => adminYoutube.createYoutubeJob(r.user, r.body), 202),
);
router.get(
  '/youtube/jobs/:id',
  respond((r) => adminYoutube.getYoutubeJob(r.params.id)),
);
router.delete(
  '/youtube/jobs/:id',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => adminYoutube.removeYoutubeJob(r.user, r.params.id)),
);
router.post(
  '/youtube/jobs/:id/send-to-embedding',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => adminYoutube.sendYoutubeJobToEmbedding(r.user, r.params.id, r.body)),
);
router.get(
  '/business',
  respond(() => platform.businessOverview()),
);
router.patch(
  '/plans/:code',
  restrictAdminTier('super_admin'),
  respond((r) => platform.savePlan(r.user, r.params.code, r.body)),
);
router.post(
  '/transactions/:id/refund',
  restrictAdminTier('super_admin'),
  respond((r) => platform.refundTransaction(r.user, r.params.id, r.body)),
);
router.post(
  '/promo-codes',
  restrictAdminTier('super_admin'),
  respond((r) => platform.savePromoCode(r.user, r.body)),
);
router.get(
  '/feature-flags',
  respond(() => platform.featureFlagsList()),
);
router.patch(
  '/feature-flags/:key',
  restrictAdminTier('super_admin'),
  respond((r) => platform.toggleFeatureFlag(r.user, r.params.key, r.body.enabled)),
);
router.get(
  '/home-layout',
  respond(() => platform.getHomeLayout()),
);
router.patch(
  '/home-layout',
  restrictAdminTier('super_admin', 'moderator'),
  respond((r) => platform.updateHomeLayout(r.user, r.body)),
);
router.get(
  '/admins',
  restrictAdminTier('super_admin'),
  respond(() => platform.adminMembers()),
);
router.patch(
  '/users/:id/role',
  restrictAdminTier('super_admin'),
  respond((r) => platform.updateUserRoleOrTier(r.user, r.params.id, r.body)),
);
router.post(
  '/account/2fa',
  respond((r) => session.toggleTwoFactor(r.user._id, r.body)),
);
export default router;
