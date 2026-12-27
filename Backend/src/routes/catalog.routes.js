import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import audioRoutes from './catalogAudio.routes.js';
import { streamAudioFile } from '../services/media/audioStream.service.js';
import { bulkCrawlStatus } from '../services/catalog/youtubeBulk.service.js';
import {
  getArchiveImportStatus,
  getCatalogSnapshotPage,
  listCatalogBySource,
  resolveBulkAudioPath,
} from '../services/catalog/catalogSnapshot.service.js';

const router = Router();

router.use('/audio', audioRoutes);
router.get(
  '/crawl-status',
  asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ data: await bulkCrawlStatus() });
  }),
);
router.get(
  '/local-audio/:videoId',
  asyncHandler(async (req, res) => {
    const filePath = await resolveBulkAudioPath(req.params.videoId);
    await streamAudioFile(filePath, req.headers.range, res);
  }),
);
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const result = await getCatalogSnapshotPage(req.query);
    if (result.conflict) {
      return res.status(409).json({ code: 'CATALOG_CHANGED', message: 'Catalog vừa cập nhật. Hãy tải lại.' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ data: result.data });
  }),
);

const getCatalog = (source) =>
  asyncHandler(async (req, res) => {
    res.json({ data: await listCatalogBySource(source, req.query) });
  });

router.get('/spotify', getCatalog('spotify'));
router.get('/musicbrainz', getCatalog('musicbrainz'));
router.get('/audius', getCatalog('audius'));
router.get('/archive', getCatalog('archive'));
router.get(
  '/archive/status',
  asyncHandler(async (req, res) => {
    res.json({ data: await getArchiveImportStatus(req.query.collection) });
  }),
);

export default router;
