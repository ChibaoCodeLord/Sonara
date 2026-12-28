import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = fileURLToPath(new URL('../../', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

const isVercel = Boolean(process.env.VERCEL);
const outsideRoot = path.resolve(repoRoot, '..', 'Sonara_Outside');
const externalQbhData = path.join(outsideRoot, 'qbh_data');
const qbhDataRoot = isVercel
  ? path.join(os.tmpdir(), 'sonara-qbh')
  : process.env.QBH_DATA_DIR
    ? path.resolve(process.env.QBH_DATA_DIR)
    : fs.existsSync(externalQbhData)
      ? externalQbhData
      : path.join(repoRoot, 'qbh_ai');

export const PATHS = {
  backendRoot,
  repoRoot,
  uploadRoot: isVercel ? path.join(os.tmpdir(), 'sonara-uploads') : path.join(backendRoot, 'uploads'),
  catalogAudioRoot: isVercel
    ? path.join(os.tmpdir(), 'sonara-catalog-audio')
    : path.join(backendRoot, 'temp', 'catalog-audio-library'),
  mediaLibraryRoot: isVercel
    ? path.join(os.tmpdir(), 'sonara-media-library')
    : path.join(backendRoot, 'temp', 'media-library'),
  snippetCacheRoot: isVercel ? path.join(os.tmpdir(), 'sonara-snippets') : path.join(backendRoot, 'temp', 'snippets'),
  youtubeBulkRoot: isVercel
    ? path.join(os.tmpdir(), 'sonara-youtube-bulk')
    : path.join(backendRoot, 'temp', 'youtube-bulk-library'),
  youtubeBulkStateFile: path.join(outsideRoot, 'music_crawl', 'youtube_bulk', 'state.json'),
  qbhRoot: isVercel ? path.join(os.tmpdir(), 'sonara-qbh') : path.join(repoRoot, 'qbh_ai'),
  qbhDataRoot,
};

export const qbhCheckpointsDir = path.join(PATHS.qbhDataRoot, 'checkpoints');
export const qbhLibraryDir = path.join(PATHS.qbhDataRoot, 'library');
export const qbhLibraryUnindexedDir = path.join(PATHS.qbhDataRoot, 'library_unindexed');
export const qbhCatalogDir = path.join(PATHS.qbhDataRoot, 'catalog_library');
export const qbhCacheDir = path.join(PATHS.qbhDataRoot, '.cache');
