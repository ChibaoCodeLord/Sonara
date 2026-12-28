import { Router } from 'express';
import { protect, optionalAuth } from '../middlewares/auth.middleware.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';
import { respond } from '../utils/respond.js';
import * as catalog from '../services/catalog/catalogBrowse.service.js';
import * as playlist from '../services/user/playlist.service.js';
import * as library from '../services/user/library.service.js';
import * as playback from '../services/user/playback.service.js';
import * as profile from '../services/user/profile.service.js';
import * as charts from '../services/catalog/charts.service.js';
import * as extras from '../services/user/userExtras.service.js';
import { submitReport } from '../services/admin/moderation.service.js';
import { receivePlaylistCover } from '../middlewares/upload.middleware.js';
import { cleanupUploads } from '../services/admin/adminUpload.service.js';
const router = Router();
router.get(
  '/capabilities',
  respond(() => extras.publicCapabilities()),
);
router.get(
  '/home-layout',
  respond(() => extras.publicHomeLayout()),
);
router.get(
  '/plans',
  respond(() => extras.listPlans()),
);
router.post(
  '/checkout/orders',
  protect,
  rateLimit({ limit: 20 }),
  respond((r) => extras.createCheckoutOrder(r.user, r.body), 201),
);
router.post(
  '/checkout/webhooks/:provider',
  rateLimit({ limit: 120 }),
  respond((r) => extras.confirmPaymentWebhook(r.params.provider, r.rawBody, r.get('x-sonara-signature'), r.body)),
);
router.get(
  '/billing/history',
  protect,
  respond((r) => extras.userBillingHistory(r.user)),
);
router.get(
  '/notifications',
  protect,
  respond((r) => extras.listNotifications(r.user)),
);
router.patch(
  '/notifications/:id/read',
  protect,
  respond((r) => extras.markNotificationRead(r.user, r.params.id)),
);
router.get(
  '/artists',
  respond((r) => catalog.listEntities('artist', r.query)),
);
router.get(
  '/artists/:id',
  respond((r) => catalog.artistDetail(r.params.id)),
);
router.get(
  '/artists/:id/top-tracks',
  respond((r) => catalog.artistTracks(r.params.id)),
);
router.post(
  '/artists/:id/follow',
  protect,
  respond((r) => library.followArtist(r.user, r.params.id)),
);
router.put(
  '/artists/:id/follow',
  protect,
  respond((r) => library.followArtist(r.user, r.params.id, true)),
);
router.delete(
  '/artists/:id/follow',
  protect,
  respond((r) => library.followArtist(r.user, r.params.id, false)),
);
router.get(
  '/albums',
  respond((r) => catalog.listEntities('album', r.query)),
);
router.get(
  '/albums/:id',
  respond((r) => catalog.albumDetail(r.params.id)),
);
router.get(
  '/genres',
  respond(() => catalog.genres()),
);
router.get(
  '/charts/vn',
  respond((r) => charts.chart('VN', r.query)),
);
router.get(
  '/charts/global',
  respond((r) => charts.chart('INTL', r.query)),
);
router.get(
  '/charts/spotlight',
  respond(() => charts.spotlight()),
);
router.get(
  '/charts/genres/:slug',
  respond((r) => catalog.genreTracks(r.params.slug, r.query)),
);
router.get(
  '/search/suggestions',
  respond((r) => catalog.suggestions(r.query)),
);
router.get(
  '/search/history',
  protect,
  respond((r) => catalog.getSearchHistory(r.user._id)),
);
router.delete(
  '/search/history',
  protect,
  respond((r) => catalog.clearSearchHistory(r.user._id, r.query.keyword)),
);
router.get(
  '/search',
  optionalAuth,
  respond((r) => catalog.search(r.query, r.user)),
);
router.post(
  '/playlists',
  protect,
  respond((r) => playlist.createPlaylist(r.user, r.body), 201),
);
router.get(
  '/playlists/:id',
  optionalAuth,
  respond((r) => playlist.playlistDetail(r.params.id, r.user, r.query)),
);
router.patch(
  '/playlists/:id',
  protect,
  receivePlaylistCover,
  respond(async (r) => {
    try {
      return await playlist.mutatePlaylist(r.user, r.params.id, 'update', r.body, { cover: r.file });
    } catch (e) {
      await cleanupUploads({ cover: r.file ? [r.file] : [] });
      throw e;
    }
  }),
);
router.delete(
  '/playlists/:id',
  protect,
  respond((r) => playlist.mutatePlaylist(r.user, r.params.id, 'delete')),
);
router.post(
  '/playlists/:id/tracks',
  protect,
  respond((r) => playlist.mutatePlaylist(r.user, r.params.id, 'add', r.body)),
);
router.delete(
  '/playlists/:id/tracks/:songId',
  protect,
  respond((r) => playlist.mutatePlaylist(r.user, r.params.id, 'remove', { ...r.body, song_id: r.params.songId })),
);
router.put(
  '/playlists/:id/reorder',
  protect,
  respond((r) => playlist.mutatePlaylist(r.user, r.params.id, 'reorder', r.body)),
);
router.get(
  '/library/overview',
  protect,
  respond((r) => library.libraryOverview(r.user)),
);
router.get(
  '/library/liked-songs',
  protect,
  respond((r) => library.likedSongs(r.user, r.query)),
);
router.get(
  '/library/following-artists',
  protect,
  respond((r) => library.followingArtists(r.user, r.query)),
);
router.get(
  '/library/playlists',
  protect,
  respond((r) => playlist.listPlaylists(r.user, r.query)),
);
// Heartbeats are independently bounded; normal API limit must not interrupt playback.
router.post(
  '/playback/events',
  protect,
  rateLimit({ limit: 300 }),
  respond((r) => playback.recordEvent(r.user, r.auth.sessionId, r.body)),
);
router.get(
  '/playback/history',
  protect,
  respond((r) => playback.history(r.user, r.query)),
);
router.get(
  '/playback/queue',
  protect,
  respond((r) => playback.getQueue(r.user)),
);
router.put(
  '/playback/queue',
  protect,
  respond((r) => playback.setQueue(r.user, r.body)),
);
router.get(
  '/users/stats',
  protect,
  respond((r) => profile.stats(r.user)),
);
router.get(
  '/users/acoustic-settings',
  protect,
  respond((r) => profile.getSettings(r.user)),
);
router.patch(
  '/users/acoustic-settings',
  protect,
  respond((r) => profile.updateSettings(r.user, r.body)),
);
router.post(
  '/songs/:id/reports',
  protect,
  rateLimit({ limit: 5 }),
  respond((r) => submitReport(r.user, r.params.id, r.body), 201),
);
export default router;
