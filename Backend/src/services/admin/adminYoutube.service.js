import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PATHS, qbhCatalogDir, qbhLibraryDir } from '../../config/paths.js';
import { Track, Artist, TrackArtist, HumSystemConfig, AdminAuditLog } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { choice } from '../../utils/validation.js';
import { touchCatalog } from './moderation.service.js';
import { MediaImports, runCommand } from '../media/mediaImport.service.js';
import { ensureQbhSetup } from '../hum/qbhModels.service.js';
import { qbhFetch, signHumAudioUrl } from '../hum/qbhClient.service.js';

function resolveVenvPython() {
  const candidates = [
    path.join(PATHS.qbhRoot, '.venv', 'Scripts', 'python.exe'),
    path.join(PATHS.qbhRoot, '.venv', 'bin', 'python'),
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

const venvPython = process.env.YTDLP_PATH ? null : resolveVenvPython();
const ytdlpBin = process.env.YTDLP_PATH || (venvPython ? `${venvPython} -m yt_dlp` : 'yt-dlp');

const youtubeRunner = (command, args, opts) => {
  if (venvPython && command === ytdlpBin) {
    return runCommand(venvPython, ['-m', 'yt_dlp', ...args], opts);
  }
  return runCommand(command, args, opts);
};

const manager = new MediaImports({
  root: PATHS.mediaLibraryRoot,
  runner: youtubeRunner,
  ytdlp: ytdlpBin,
  ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
  maxFiles: 50,
  maxConcurrent: 2,
  reuseMetadata: true,
});

let initPromise = null;
function ensureInit() {
  if (!initPromise) {
    initPromise = manager.init().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function serializeJob(job) {
  if (!job) return null;
  const isReady = job.status === 'ready';
  const audioUrl = isReady
    ? signHumAudioUrl(`/api/v1/admin/youtube/jobs/${job.id}/audio`, `yt:${job.id}`)
    : '';
  const downloadUrl = isReady
    ? signHumAudioUrl(`/api/v1/admin/youtube/jobs/${job.id}/audio?download=1`, `yt:${job.id}`)
    : '';
  return {
    id: job.id,
    url: job.url,
    status: job.status,
    progress: Number(job.progress || 0),
    title: job.title || '',
    artist: job.artist || '',
    duration: Number(job.duration || 0),
    cover_url: job.metadata?.thumbnail || '/images/catalog-placeholder.svg',
    error: job.error || null,
    failure_kind: job.failureKind || null,
    created_at: job.createdAt,
    audio_url: audioUrl,
    download_url: downloadUrl,
    embedded_track_id: job.embeddedTrackId || null,
    embedded_corpus: job.embeddedCorpus || null,
  };
}

export async function getYoutubeAdminStatus() {
  await ensureInit();
  const health = await manager.health();
  const jobs = [...manager.jobs.values()]
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .map(serializeJob);
  return {
    health: {
      ...health,
      ytdlp_path: ytdlpBin,
      max_files: manager.maxFiles,
      max_concurrent: manager.maxConcurrent,
    },
    jobs,
    ready_count: jobs.filter((j) => j.status === 'ready').length,
    active_count: jobs.filter((j) => ['metadata', 'downloading', 'converting'].includes(j.status)).length,
  };
}

export async function createYoutubeJob(actor, body = {}) {
  await ensureInit();
  const rawUrl = String(body.url || '').trim();
  if (!rawUrl || rawUrl.length > 2048) {
    throw new ApiError(400, 'Vui lòng nhập liên kết YouTube hợp lệ.');
  }
  let job;
  try {
    job = await manager.create(rawUrl);
  } catch (err) {
    throw new ApiError(err.status || 400, err.message || 'Không thể khởi tạo tác vụ chuyển đổi.');
  }
  if (actor?._id) {
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'YOUTUBE_MP3_JOB_CREATED',
      target_id: actor._id,
      target_type: 'youtube_media',
      after: { job_id: job.id, url: job.url },
    });
  }
  return serializeJob(job);
}

export async function getYoutubeJob(id) {
  await ensureInit();
  const job = manager.get(id);
  if (!job) throw new ApiError(404, 'Không tìm thấy tác vụ chuyển đổi.');
  return serializeJob(job);
}

export async function removeYoutubeJob(actor, id) {
  await ensureInit();
  const existing = manager.get(id);
  if (!existing) throw new ApiError(404, 'Không tìm thấy tác vụ chuyển đổi.');
  const removed = await manager.remove(id);
  if (removed && actor?._id) {
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'YOUTUBE_MP3_JOB_DELETED',
      target_id: actor._id,
      target_type: 'youtube_media',
      after: { job_id: id, title: existing.title || '' },
    });
  }
  return { deleted: removed, id };
}

function safeFileBase(raw, maxLen = 100) {
  return (
    [...String(raw || 'youtube-audio')]
      .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
      .join('')
      .trim()
      .slice(0, maxLen) || 'youtube-audio'
  );
}

export async function resolveYoutubeAudioFile(id) {
  await ensureInit();
  const job = manager.get(id);
  if (!job || job.status !== 'ready') {
    throw new ApiError(404, 'Tệp MP3 chưa sẵn sàng hoặc đã bị xóa.');
  }
  const filePath = manager.audioPath(id);
  const st = await fsp.stat(filePath).catch(() => null);
  if (!st?.isFile()) throw new ApiError(404, 'Không tìm thấy tệp MP3 trên đĩa.');
  return { filePath, filename: `${safeFileBase(job.title, 100)}.mp3` };
}

async function readManifest() {
  try {
    const raw = await fsp.readFile(path.join(qbhCatalogDir, 'catalog_manifest.json'), 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeManifest(manifest) {
  await fsp.mkdir(qbhCatalogDir, { recursive: true });
  const tmp = path.join(qbhCatalogDir, 'catalog_manifest.json.tmp');
  const dest = path.join(qbhCatalogDir, 'catalog_manifest.json');
  await fsp.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf-8');
  await fsp.rename(tmp, dest);
}

async function triggerEmbed(corpusSource, filename) {
  const res = await qbhFetch(
    '/api/embed-files',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: corpusSource, filenames: [filename], background: true }),
    },
    8000,
  );
  if (res.ok || res.status !== 404) return res;
  return qbhFetch(
    '/api/corpus',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: corpusSource, background: true }),
    },
    8000,
  );
}

export async function sendYoutubeJobToEmbedding(actor, id, body = {}) {
  await ensureInit();
  const job = manager.get(id);
  if (!job || job.status !== 'ready') {
    throw new ApiError(400, 'Chỉ có thể đẩy bài hát đã chuyển đổi sang MP3 thành công.');
  }
  const targetCorpus = choice(body.target_corpus || 'catalog', 'target_corpus', ['catalog', 'demo_library']);
  const title = String(body.title || job.title || 'YouTube audio').trim().slice(0, 200);
  const artistName = String(body.artist || job.artist || 'YouTube').trim().slice(0, 120);
  const genre = String(body.genre || 'V-Pop').trim() || 'V-Pop';
  const srcFile = manager.audioPath(id);
  const srcStat = await fsp.stat(srcFile).catch(() => null);
  if (!srcStat?.isFile()) throw new ApiError(404, 'Không tìm thấy tệp MP3 nguồn.');

  const { config } = await ensureQbhSetup();
  const now = new Date();
  const artist = await Artist.findOneAndUpdate(
    { name: artistName },
    { $setOnInsert: { name: artistName, verified: false } },
    { upsert: true, new: true },
  );

  let track;
  let destFilename;
  if (targetCorpus === 'catalog') {
    await fsp.mkdir(qbhCatalogDir, { recursive: true });
    track = await Track.create({
      title,
      catalog_source: 'local',
      source_key: `hum_upload:yt_${job.id}.mp3`,
      catalog_metadata: { artists: [{ id: String(artist._id), name: artist.name }] },
      cover_url: job.metadata?.thumbnail || '/images/catalog-placeholder.svg',
      duration_ms: Math.round(Number(job.duration || 0) * 1000),
      genre,
      status: 'active',
      moderation_status: 'PUBLISHED',
      review_status: 'PUBLISHED',
      hum_index_opt_in: true,
      qbh_indexed: true,
      qbh_indexed_at: now,
      qbh_model_code: config.active_model_code,
      qbh_source_file: '',
    });
    const trackId = String(track._id);
    destFilename = `${trackId}.mp3`;
    await fsp.copyFile(srcFile, path.join(qbhCatalogDir, destFilename));
    const publicAudioUrl = `/api/v1/hum/demo-audio/${encodeURIComponent(destFilename)}`;
    await Track.updateOne(
      { _id: track._id },
      { $set: { source_key: `hum_upload:${destFilename}`, qbh_source_file: destFilename, audio_url: publicAudioUrl } },
    );
    const manifest = await readManifest();
    manifest[trackId] = { track_id: trackId, title, artist: artistName, audio_url: publicAudioUrl, filename: destFilename };
    await writeManifest(manifest);
    await HumSystemConfig.updateOne({ _id: 'default' }, { $set: { active_corpus: 'catalog' } });
  } else {
    await fsp.mkdir(qbhLibraryDir, { recursive: true });
    const safeStem = safeFileBase(title, 80).replace(/\s+/g, ' ');
    destFilename = `${safeStem}-${job.id.slice(0, 8)}.mp3`;
    await fsp.copyFile(srcFile, path.join(qbhLibraryDir, destFilename));
    track = await Track.create({
      title,
      catalog_source: 'local',
      source_key: `demo_library:${destFilename}`,
      catalog_metadata: { artists: [{ id: String(artist._id), name: artist.name }] },
      cover_url: job.metadata?.thumbnail || '/images/catalog-placeholder.svg',
      audio_url: `/api/v1/hum/demo-audio/${encodeURIComponent(destFilename)}`,
      duration_ms: Math.round(Number(job.duration || 0) * 1000),
      genre,
      status: 'active',
      moderation_status: 'PUBLISHED',
      review_status: 'PUBLISHED',
      hum_index_opt_in: true,
      qbh_indexed: true,
      qbh_indexed_at: now,
      qbh_model_code: config.active_model_code,
      qbh_source_file: destFilename,
    });
  }

  await TrackArtist.updateOne(
    { track_id: track._id, artist_id: artist._id },
    { $setOnInsert: { role: 'main_artist' } },
    { upsert: true },
  );
  await touchCatalog();
  const py = await triggerEmbed(targetCorpus, destFilename);

  job.embeddedTrackId = String(track._id);
  job.embeddedCorpus = targetCorpus;
  await manager.persist(job);

  if (actor?._id) {
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'YOUTUBE_MP3_SENT_TO_EMBEDDING',
      target_id: track._id,
      target_type: 'qbh_index',
      after: { job_id: job.id, target_corpus: targetCorpus, filename: destFilename, engine_synced: py.ok },
    });
  }

  return {
    job: serializeJob(job),
    track_id: String(track._id),
    filename: destFilename,
    target_corpus: targetCorpus,
    engine_synced: py.ok,
  };
}
