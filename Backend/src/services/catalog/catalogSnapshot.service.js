import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Track } from '../../models/track.model.js';
import { ApiError } from '../../utils/apiError.js';
import { pagination, text } from '../../utils/validation.js';
import { validArchiveIdentifier } from './archiveCatalog.service.js';
import { activeCatalogSetting, publicTrackFilter, publicTracks } from './catalogPolicy.service.js';
import { toWebsiteTrack } from './catalogRepository.service.js';
import { localAudioPath, validVideoId } from './youtubeBulk.service.js';

const snapshots = new Map();
const pendingSnapshots = new Map();
const snapshotLifetime = 120000;
const websiteFields =
  'source_key catalog_source catalog_dataset title duration_ms genre cover_url audio_url preview_url synced_lyrics catalog_metadata.artists catalog_metadata.album catalog_metadata.source_url catalog_metadata.region catalog_metadata.license_url catalog_metadata.license_label catalog_metadata.download_allowed catalog_metadata.content_kind catalog_metadata.fetched_at catalog_metadata.source_metadata.collection catalog_metadata.source_metadata.format catalog_metadata.source_metadata.file_name';

async function buildSnapshot(source) {
  const setting = await activeCatalogSetting();
  const filter = { ...publicTrackFilter(setting), ...(source ? { catalog_source: source } : {}) };
  const found = await Track.find(filter)
    .select(websiteFields)
    .sort({ title: 1, _id: 1 })
    .limit(10001)
    .maxTimeMS(15000)
    .lean();
  const docs = [...new Map(found.map((t) => [String(t._id), t])).values()];
  if (docs.length > 10000) throw new ApiError(503, 'Catalog vượt giới hạn tải hiện tại.');
  const token = randomUUID();
  const snapshot = {
    token,
    source,
    created: Date.now(),
    revision: setting?.revision || 0,
    dataset: setting?.dataset || 'local',
    importedAt: setting?.imported_at,
    tracks: docs.map(toWebsiteTrack),
  };
  if (snapshots.size >= 8) snapshots.delete(snapshots.keys().next().value);
  snapshots.set(token, snapshot);
  return snapshot;
}

export async function resolveBulkAudioPath(videoId) {
  if (!validVideoId(videoId)) throw new ApiError(400, 'Video ID không hợp lệ.');
  const track = await Track.findOne({
    ...(await publicTracks()),
    source_key: `youtube:${videoId}`,
    'audio_cache.storage': 'youtube-bulk',
  }).lean();
  if (!track?.audio_cache?.job_id) throw new ApiError(404, 'Không có audio đã xác minh.');
  return localAudioPath(track.audio_cache.job_id);
}

export async function getCatalogSnapshotPage(query = {}) {
  const { page, limit } = pagination(query, 100);
  const source = query.source === undefined ? '' : text(query.source, 'source', { min: 0, max: 40 });
  if (source && !/^[a-z]+$/.test(source)) throw new ApiError(400, 'Nguồn không hợp lệ.');

  const currentSetting = await activeCatalogSetting();
  const currentDataset = currentSetting?.dataset || 'local';
  const revision = currentSetting?.revision || 0;
  for (const [key, value] of snapshots) {
    if (
      Date.now() - value.created > snapshotLifetime ||
      value.dataset !== currentDataset ||
      value.revision !== revision
    ) {
      snapshots.delete(key);
    }
  }

  let token = query.snapshot;
  let snapshot = token ? snapshots.get(token) : null;
  if (token && (!snapshot || snapshot.source !== source)) {
    return { conflict: true };
  }
  if (!snapshot) {
    snapshot = [...snapshots.values()].reverse().find((s) => s.source === source && Date.now() - s.created < 10000);
    if (!snapshot) {
      if (!pendingSnapshots.has(source)) {
        pendingSnapshots.set(
          source,
          buildSnapshot(source).finally(() => pendingSnapshots.delete(source)),
        );
      }
      snapshot = await pendingSnapshots.get(source);
    }
    token = snapshot.token;
  }

  const total = snapshot.tracks.length;
  const tracks = snapshot.tracks.slice((page - 1) * limit, page * limit);
  const visible = await Track.countDocuments({
    ...(await publicTracks()),
    _id: { $in: tracks.map((t) => t.databaseId) },
  });
  if (visible !== tracks.length) {
    snapshots.delete(token);
    return { conflict: true };
  }

  return {
    conflict: false,
    data: {
      dataset: `${snapshot.dataset}:${token}`,
      snapshot: token,
      importedAt: snapshot.importedAt,
      tracks,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    },
  };
}

export async function listCatalogBySource(source, query = {}) {
  const { page, limit } = pagination(query, 50);
  const filter = { ...(await publicTracks()), catalog_source: source };
  if (source === 'archive' && query.collection) {
    if (!validArchiveIdentifier(query.collection)) throw new ApiError(400, 'Collection ID không hợp lệ.');
    filter['archive_metadata.collection'] = query.collection;
  }
  if (query.matched === 'true' || query.playable === 'true') filter['youtube.status'] = 'matched';
  if (query.playable === 'true') filter['youtube.playback_status'] = { $ne: 'blocked' };
  if (['VN', 'INTL'].includes(query.region)) filter[`${source}_metadata.region`] = query.region;
  const [tracks, total] = await Promise.all([
    Track.find(filter)
      .sort({ imported_at: -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Track.countDocuments(filter),
  ]);
  return {
    tracks: tracks.map(toWebsiteTrack),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

export async function getArchiveImportStatus(rawCollection) {
  const collection = rawCollection || 'restingbell';
  if (!validArchiveIdentifier(collection)) throw new ApiError(400, 'Collection ID không hợp lệ.');
  const report = await mongoose.connection.db
    .collection('catalog_imports')
    .findOne(
      { source: 'archive', collection },
      { projection: { _id: 0, complete: 1, collection: 1, reconciliation: 1, finishedAt: 1 } },
    );
  return report || { collection, complete: false };
}
