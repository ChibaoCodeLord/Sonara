import { Router } from 'express';
import { FeatureFlag } from '../models/index.js';
import { protect, restrictTo } from '../middlewares/auth.middleware.js';
import { receiveTrackUpload } from '../middlewares/upload.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/apiError.js';
import { respond } from '../utils/respond.js';
import * as creator from '../services/creator/creator.service.js';
import { cleanupUploads } from '../services/admin/adminUpload.service.js';

const router = Router();
router.use(
  protect,
  asyncHandler(async (req, _res, next) => {
    if (req.user?.role !== 'admin') {
      const flag = await FeatureFlag.findOne({ key: 'creator_studio' }).select('enabled').lean();
      if (flag && flag.enabled === false) {
        throw new ApiError(503, 'Cổng Creator Studio đang tạm bảo trì.');
      }
    }
    next();
  }),
);

// Onboarding & Claim endpoints open to any authenticated listener applying to become a Creator
router.post(
  '/applications',
  respond((r) => creator.submitApplication(r.user, r.body), 201),
);
router.get(
  '/applications/me',
  respond((r) => creator.myApplications(r.user)),
);
router.get(
  '/claims/search',
  respond((r) => creator.searchClaimableArtists(r.query)),
);
router.post(
  '/claims',
  respond((r) => creator.submitClaim(r.user, r.body), 201),
);

// Creator Studio endpoints (creator or admin)
router.use(restrictTo('creator', 'admin'));
router.get(
  '/artists',
  respond((r) => creator.listManagedArtists(r.user)),
);
router.get(
  '/overview',
  respond((r) => creator.creatorOverview(r.user, r.query)),
);
router.get(
  '/tracks',
  respond((r) => creator.creatorTracks(r.user, r.query)),
);
router.get(
  '/tracks/:id',
  respond((r) => creator.getCreatorTrack(r.user, r.params.id)),
);
router.post(
  '/tracks',
  receiveTrackUpload,
  respond(async (r) => {
    try {
      return await creator.createCreatorTrack(r.user, r.body, r.files);
    } catch (e) {
      await cleanupUploads(r.files);
      throw e;
    }
  }, 201),
);
router.patch(
  '/tracks/:id',
  respond((r) => creator.updateCreatorTrack(r.user, r.params.id, r.body)),
);
router.get(
  '/albums',
  respond((r) => creator.creatorAlbums(r.user, r.query)),
);
router.post(
  '/albums',
  respond((r) => creator.saveCreatorAlbum(r.user, null, r.body), 201),
);
router.patch(
  '/albums/:id',
  respond((r) => creator.saveCreatorAlbum(r.user, r.params.id, r.body)),
);
router.get(
  '/analytics',
  respond((r) => creator.creatorAnalytics(r.user, r.query)),
);
router.patch(
  '/profile',
  respond((r) => creator.updateCreatorProfile(r.user, r.body)),
);
router.get(
  '/reports',
  respond((r) => creator.creatorReports(r.user, r.query)),
);
router.post(
  '/reports/:id/counter-notice',
  respond((r) => creator.fileCounterNotice(r.user, r.params.id, r.body)),
);
router.get(
  '/revenue',
  respond((r) => creator.creatorRevenue(r.user, r.query)),
);
router.post(
  '/payouts',
  respond((r) => creator.requestPayout(r.user, r.body), 201),
);
router.put(
  '/team',
  respond((r) => creator.updateCreatorTeam(r.user, r.body)),
);

export default router;
