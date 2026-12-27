import fs from 'node:fs/promises';
import path from 'node:path';
import { Track, Artist, TrackArtist, HumSystemConfig, AdminAuditLog } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { objectId, choice } from '../../utils/validation.js';
import { touchCatalog } from '../admin/moderation.service.js';
import {
  AUDIO_EXTS,
  VALID_CORPORA,
  qbhCatalogDir,
  qbhFetch,
  qbhLibraryDir,
  readCachedCorpusSongs,
  signHumAudioUrl,
} from './qbhClient.service.js';
import { BUILTIN_MODEL_SPECS, ensureQbhSetup } from './qbhModels.service.js';

export async function setSystemCorpus(actor, body = {}) {
  await ensureQbhSetup();
  const corpusSource = choice(body?.corpus_source || 'catalog', 'corpus_source', VALID_CORPORA);
  const cfg = await HumSystemConfig.findOneAndUpdate(
    { _id: 'default' },
    { $set: { active_corpus: corpusSource, updated_by: actor?._id || null } },
    { upsert: true, new: true },
  ).lean();

  const sync = await qbhFetch(
    '/api/corpus',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: corpusSource, background: true }),
    },
    8000,
  );

  if (actor?._id) {
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'QBH_CORPUS_SWITCHED',
      target_id: actor._id,
      target_type: 'qbh_config',
      after: { active_corpus: corpusSource, engine_synced: sync.ok },
    });
  }

  return {
    config: cfg,
    active_corpus: corpusSource,
    engine_synced: sync.ok,
    engine_error: sync.ok ? null : sync.error,
    engine_state: sync.ok ? sync.data : null,
  };
}

export async function listDemoLibraryFiles() {
  try {
    const entries = await fs.readdir(qbhLibraryDir, { withFileTypes: true });
    const files = [];
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      const fullPath = path.join(qbhLibraryDir, ent.name);
      const st = await fs.stat(fullPath);
      files.push({
        filename: ent.name,
        title: ent.name.slice(0, -ext.length),
        ext: ext.slice(1).toUpperCase(),
        size_bytes: st.size,
      });
    }
    return files.sort((a, b) => a.filename.localeCompare(b.filename, 'vi'));
  } catch {
    return [];
  }
}

export async function getLibraryPool(query = {}) {
  const source = choice(query.source || 'catalog', 'source', ['catalog', 'demo_library']);
  const status = choice(query.status || 'all', 'status', ['all', 'indexed', 'unindexed']);
  const search = String(query.q || '')
    .trim()
    .toLowerCase();
  const catalogFilter = String(query.catalog_source || '')
    .trim()
    .toLowerCase();
  const genreFilter = String(query.genre || '')
    .trim()
    .toLowerCase();
  const modelFilter = String(query.model || '')
    .trim()
    .toLowerCase();
  const sortOrder = choice(query.sort || 'seq_asc', 'sort', [
    'seq_asc',
    'seq_desc',
    'title_asc',
    'duration_desc',
    'indexed_desc',
  ]);
  const limit = Math.max(10, Math.min(200, Number(query.limit) || 50));
  const jumpSeq = Number(query.jump_seq) || 0;
  let page = Math.max(1, Number(query.page) || 1);

  const applySortAndFilter = (allRows) => {
    const sourcesFacet = Array.from(new Set(allRows.map((r) => r.source).filter(Boolean))).sort();
    const genresFacet = Array.from(new Set(allRows.map((r) => r.genre).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'vi'),
    );
    const modelsFacet = Array.from(new Set(allRows.map((r) => r.qbh_model_code).filter(Boolean))).sort();

    let filtered = allRows;
    if (status === 'indexed') filtered = filtered.filter((r) => r.qbh_indexed);
    if (status === 'unindexed') filtered = filtered.filter((r) => !r.qbh_indexed);
    if (catalogFilter) filtered = filtered.filter((r) => String(r.source || '').toLowerCase() === catalogFilter);
    if (genreFilter) filtered = filtered.filter((r) => String(r.genre || '').toLowerCase() === genreFilter);
    if (modelFilter) filtered = filtered.filter((r) => String(r.qbh_model_code || '').toLowerCase() === modelFilter);
    if (search) {
      filtered = filtered.filter((r) =>
        `${r.seq} #${r.seq} ${r.title} ${r.artist} ${r.source} ${r.genre || ''} ${r.qbh_model_code || ''} ${r.filename || ''}`
          .toLowerCase()
          .includes(search),
      );
    }

    if (sortOrder === 'seq_desc') {
      filtered = [...filtered].sort((a, b) => b.seq - a.seq);
    } else if (sortOrder === 'title_asc') {
      filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    } else if (sortOrder === 'duration_desc') {
      filtered = [...filtered].sort((a, b) => (b.duration_ms || 0) - (a.duration_ms || 0));
    } else if (sortOrder === 'indexed_desc') {
      filtered = [...filtered].sort(
        (a, b) =>
          new Date(b.qbh_indexed_at || 0).getTime() - new Date(a.qbh_indexed_at || 0).getTime() || a.seq - b.seq,
      );
    }

    if (jumpSeq > 0) {
      const idx = filtered.findIndex((r) => r.seq >= jumpSeq);
      if (idx >= 0) page = Math.floor(idx / limit) + 1;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / limit));
    page = Math.min(page, totalPages);
    const items = filtered.slice((page - 1) * limit, page * limit);
    return {
      items,
      filteredTotal: filtered.length,
      totalPages,
      facets: { sources: sourcesFacet, genres: genresFacet, models: modelsFacet },
    };
  };

  if (source === 'demo_library') {
    const [files, syncedTracks, engineState] = await Promise.all([
      listDemoLibraryFiles(),
      Track.find({ deleted_at: null, qbh_source_file: { $ne: '' }, source_key: /^demo_library:/ })
        .select('title genre qbh_source_file qbh_indexed qbh_model_code qbh_indexed_at')
        .lean(),
      qbhFetch('/api/state', {}, 2500),
    ]);

    const byFilename = new Map(syncedTracks.map((t) => [t.qbh_source_file, t]));
    const liveDemoSongs =
      engineState.ok && engineState.data?.corpus_source === 'demo_library'
        ? engineState.data?.songs || []
        : await readCachedCorpusSongs('demo_library');
    const engineSongs = new Map(liveDemoSongs.map((s) => [s.title.toLowerCase(), s]));

    let indexedTotal = 0;
    let firstUnindexedSeq = null;
    const allRows = files.map((f, idx) => {
      const seq = idx + 1;
      const dbTrack = byFilename.get(f.filename);
      const engineSong = engineSongs.get(f.title.toLowerCase());
      const isIndexed = Boolean(dbTrack?.qbh_indexed || engineSong);
      if (isIndexed) indexedTotal++;
      else if (firstUnindexedSeq === null) firstUnindexedSeq = seq;

      return {
        seq,
        id: f.filename,
        filename: f.filename,
        title: f.title,
        artist: f.title.includes(' - ') ? f.title.split(' - ')[0] : 'Demo Library',
        source: f.ext || 'MP3',
        source_group: 'demo_library',
        genre: dbTrack?.genre || '',
        ext: f.ext,
        size_bytes: f.size_bytes,
        duration_ms: engineSong ? Math.round((engineSong.duration || 0) * 1000) : 0,
        has_audio: true,
        qbh_indexed: isIndexed,
        in_catalog: Boolean(dbTrack),
        qbh_model_code: dbTrack?.qbh_model_code || (engineSong ? engineState.data?.model?.checkpoint || '' : ''),
        qbh_indexed_at: dbTrack?.qbh_indexed_at || null,
        audio_url: signHumAudioUrl(
          `/api/v1/admin/hum/demo-audio/${encodeURIComponent(f.filename)}`,
          `demo:${f.filename}`,
        ),
        engine_song_id: engineSong?.song_id || null,
      };
    });

    const { items, filteredTotal, totalPages, facets } = applySortAndFilter(allRows);
    return {
      source,
      items,
      facets,
      summary: {
        total_all: allRows.length,
        total_indexed: indexedTotal,
        total_unindexed: allRows.length - indexedTotal,
        next_unindexed_seq: firstUnindexedSeq || allRows.length + 1,
        filtered_total: filteredTotal,
      },
      pagination: { page, limit, total: filteredTotal, totalPages },
    };
  }

  const allTracks = await Track.find({ deleted_at: null })
    .sort({ _id: 1 })
    .select(
      'title artist genre catalog_source catalog_metadata duration_ms qbh_indexed qbh_indexed_at qbh_model_code audio_url preview_url cover_url review_status status',
    )
    .lean();

  let indexedTotal = 0;
  let firstUnindexedSeq = null;
  const allRows = allTracks.map((t, idx) => {
    const seq = idx + 1;
    const isIndexed = Boolean(t.qbh_indexed);
    if (isIndexed) indexedTotal++;
    else if (firstUnindexedSeq === null) firstUnindexedSeq = seq;

    const artists = (t.catalog_metadata?.artists || []).map((a) => a.name).join(', ') || t.artist || 'Nghệ sĩ';
    return {
      seq,
      id: String(t._id),
      title: t.title,
      artist: artists,
      genre: t.genre || '',
      source: t.catalog_source || 'local',
      source_group: 'catalog',
      cover_url: t.cover_url || '/images/catalog-placeholder.svg',
      duration_ms: t.duration_ms || 0,
      has_audio: Boolean(t.audio_url || t.preview_url),
      audio_url: t.audio_url || t.preview_url || '',
      qbh_indexed: isIndexed,
      qbh_model_code: t.qbh_model_code || '',
      qbh_indexed_at: t.qbh_indexed_at || null,
      review_status: t.review_status || 'PUBLISHED',
    };
  });

  const { items, filteredTotal, totalPages, facets } = applySortAndFilter(allRows);
  return {
    source,
    items,
    facets,
    summary: {
      total_all: allRows.length,
      total_indexed: indexedTotal,
      total_unindexed: allRows.length - indexedTotal,
      next_unindexed_seq: firstUnindexedSeq || allRows.length + 1,
      filtered_total: filteredTotal,
    },
    pagination: { page, limit, total: filteredTotal, totalPages },
  };
}

async function readCatalogManifest() {
  try {
    const raw = await fs.readFile(path.join(qbhCatalogDir, 'catalog_manifest.json'), 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeCatalogManifest(manifest) {
  await fs.mkdir(qbhCatalogDir, { recursive: true });
  const tmp = path.join(qbhCatalogDir, 'catalog_manifest.json.tmp');
  const dest = path.join(qbhCatalogDir, 'catalog_manifest.json');
  await fs.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf-8');
  await fs.rename(tmp, dest);
}

function guessAudioExt(url) {
  const clean = String(url || '')
    .split('?')[0]
    .toLowerCase();
  const ext = path.extname(clean);
  return ['.mp3', '.wav', '.flac', '.ogg', '.m4a'].includes(ext) ? ext : '.mp3';
}

async function downloadCatalogTracksAudio(tracks) {
  await fs.mkdir(qbhCatalogDir, { recursive: true });
  const manifest = await readCatalogManifest();
  const verifiedIds = [];
  const failed = [];
  let downloadedCount = 0;
  let reusedCount = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < tracks.length) {
      const idx = cursor++;
      const t = tracks[idx];
      const id = String(t._id);
      const audioUrl = String(t.audio_url || t.preview_url || '').trim();
      const artist = (t.catalog_metadata?.artists || []).map((a) => a.name).join(', ') || t.artist || '';
      const ext = guessAudioExt(audioUrl);
      const filename = `${id}${ext}`;
      const targetPath = path.join(qbhCatalogDir, filename);

      try {
        const existing = await fs.stat(targetPath).catch(() => null);
        if (existing && existing.size > 1024) {
          reusedCount++;
          verifiedIds.push(t._id);
          manifest[id] = { track_id: id, title: t.title, artist, audio_url: audioUrl, filename };
          continue;
        }
        if (!audioUrl) {
          failed.push({ id, title: t.title, reason: 'Bài hát không có audio_url' });
          continue;
        }
        const res = await fetch(audioUrl, { signal: AbortSignal.timeout(25000) });
        if (!res.ok) {
          failed.push({ id, title: t.title, reason: `HTTP ${res.status}` });
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length <= 1024) {
          failed.push({ id, title: t.title, reason: 'File audio rỗng hoặc bị lỗi' });
          continue;
        }
        const tmpPath = `${targetPath}.tmp`;
        await fs.writeFile(tmpPath, buf);
        await fs.rename(tmpPath, targetPath);
        downloadedCount++;
        verifiedIds.push(t._id);
        manifest[id] = { track_id: id, title: t.title, artist, audio_url: audioUrl, filename };
      } catch (err) {
        failed.push({ id, title: t.title, reason: err?.message || 'Lỗi tải audio' });
      }
    }
  }

  const workers = Array.from({ length: Math.min(8, tracks.length) }, () => worker());
  await Promise.all(workers);
  await writeCatalogManifest(manifest);
  return { verifiedIds, downloadedCount, reusedCount, failed };
}

async function removeCatalogTracksAudio(trackIds) {
  const manifest = await readCatalogManifest();
  for (const rawId of trackIds) {
    const id = String(rawId);
    const meta = manifest[id];
    const candidates = [meta?.filename, `${id}.mp3`, `${id}.wav`, `${id}.flac`, `${id}.ogg`, `${id}.m4a`].filter(
      Boolean,
    );
    for (const file of candidates) {
      await fs.unlink(path.join(qbhCatalogDir, file)).catch(() => {});
    }
    delete manifest[id];
  }
  await writeCatalogManifest(manifest);
}

export async function indexBatch(actor, body = {}) {
  const { config } = await ensureQbhSetup();
  const source = choice(body.source || 'catalog', 'source', ['catalog', 'demo_library']);
  const mode = choice(body.mode || 'batch', 'mode', ['selected', 'batch', 'range', 'unindex']);
  const modelCode = config.active_model_code || BUILTIN_MODEL_SPECS[0].code;
  const now = new Date();

  if (source === 'demo_library') {
    const files = await listDemoLibraryFiles();
    const byName = new Map(files.map((f, i) => [f.filename, { ...f, seq: i + 1 }]));
    const synced = await Track.find({
      deleted_at: null,
      qbh_source_file: { $ne: '' },
      source_key: /^demo_library:/,
    })
      .select('qbh_source_file qbh_indexed')
      .lean();
    const syncedMap = new Map(synced.map((s) => [s.qbh_source_file, s]));

    let targets;
    if (mode === 'selected') {
      const names = Array.isArray(body.ids) ? body.ids : Array.isArray(body.filenames) ? body.filenames : [];
      targets = names.map((n) => byName.get(String(n))).filter(Boolean);
    } else if (mode === 'range') {
      const fromSeq = Math.max(1, Number(body.from_seq) || 1);
      const toSeq = Math.max(fromSeq, Number(body.to_seq) || fromSeq);
      targets = files.map((f, i) => ({ ...f, seq: i + 1 })).filter((f) => f.seq >= fromSeq && f.seq <= toSeq);
    } else {
      const count = Math.max(1, Math.min(1000, Number(body.count) || 50));
      const startSeq = Math.max(1, Number(body.start_seq) || 1);
      const onlyUnindexed = body.only_unindexed !== false;
      const pool = files.map((f, i) => ({ ...f, seq: i + 1 })).filter((f) => f.seq >= startSeq);
      targets = (onlyUnindexed ? pool.filter((f) => !syncedMap.get(f.filename)?.qbh_indexed) : pool).slice(0, count);
    }

    if (!targets.length) {
      throw new ApiError(400, 'Không có bài hát nào phù hợp để nạp trong phạm vi đã chọn.');
    }

    let importedCount = 0;
    for (const item of targets) {
      const exists = syncedMap.get(item.filename);
      const audioUrl = `/api/v1/hum/demo-audio/${encodeURIComponent(item.filename)}`;
      if (exists) {
        await Track.updateOne(
          { _id: exists._id },
          { $set: { qbh_indexed: true, qbh_indexed_at: now, qbh_model_code: modelCode, hum_index_opt_in: true } },
        );
      } else {
        const artistName = item.title.includes(' - ') ? item.title.split(' - ')[0].trim() : 'Sonara Demo Library';
        const trackTitle = item.title.includes(' - ')
          ? item.title.split(' - ').slice(1).join(' - ').trim() || item.title
          : item.title;
        let artist = await Artist.findOne({ name: artistName });
        if (!artist) artist = await Artist.create({ name: artistName, verified: false });
        const track = await Track.create({
          title: trackTitle,
          catalog_source: 'local',
          source_key: `demo_library:${item.filename}`,
          catalog_metadata: { artists: [{ id: String(artist._id), name: artist.name }] },
          audio_url: audioUrl,
          genre: 'V-Pop',
          status: 'active',
          moderation_status: 'PUBLISHED',
          review_status: 'PUBLISHED',
          hum_index_opt_in: true,
          qbh_indexed: true,
          qbh_indexed_at: now,
          qbh_model_code: modelCode,
          qbh_source_file: item.filename,
        });
        await TrackArtist.updateOne(
          { track_id: track._id, artist_id: artist._id },
          { $setOnInsert: { role: 'main_artist' } },
          { upsert: true },
        );
        importedCount++;
      }
    }
    if (importedCount > 0) await touchCatalog();

    await HumSystemConfig.updateOne({ _id: 'default' }, { $set: { active_corpus: 'demo_library' } });
    const py = await qbhFetch(
      '/api/corpus',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ corpus_source: 'demo_library', background: true }),
      },
      8000,
    );
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'QBH_DEMO_LIBRARY_INDEXED',
      target_id: actor._id,
      target_type: 'qbh_index',
      after: {
        count: targets.length,
        importedCount,
        seqs: [targets[0].seq, targets[targets.length - 1].seq],
        modelCode,
      },
    });

    const poolAfter = await getLibraryPool({ source: 'demo_library', limit: 10 });
    return {
      source: 'demo_library',
      indexed_now: targets.length,
      imported_to_catalog: importedCount,
      seq_range: [targets[0].seq, targets[targets.length - 1].seq],
      next_unindexed_seq: poolAfter.summary.next_unindexed_seq,
      summary: poolAfter.summary,
      engine_synced: py.ok,
    };
  }

  const allTracks = await Track.find({ deleted_at: null })
    .sort({ _id: 1 })
    .select('_id title artist catalog_metadata audio_url preview_url qbh_indexed')
    .lean();
  const seqById = new Map(allTracks.map((t, i) => [String(t._id), i + 1]));

  let targetTracks;
  if (mode === 'selected' || mode === 'unindex') {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map((id) => objectId(id, 'Track ID'));
    const idSet = new Set(ids.map(String));
    targetTracks = allTracks.filter((t) => idSet.has(String(t._id)));
  } else if (mode === 'range') {
    const fromSeq = Math.max(1, Number(body.from_seq) || 1);
    const toSeq = Math.max(fromSeq, Number(body.to_seq) || fromSeq);
    targetTracks = allTracks.slice(fromSeq - 1, toSeq);
  } else {
    const count = Math.max(1, Math.min(2000, Number(body.count) || 50));
    const startSeq = Math.max(1, Number(body.start_seq) || 1);
    const onlyUnindexed = body.only_unindexed !== false;
    const slice = allTracks.slice(startSeq - 1);
    targetTracks = (onlyUnindexed ? slice.filter((t) => !t.qbh_indexed) : slice).slice(0, count);
  }

  if (!targetTracks.length) {
    throw new ApiError(400, 'Không có bài hát nào phù hợp để cập nhật chỉ mục.');
  }

  const nextFlag = mode !== 'unindex';
  let downloadStats = { verifiedIds: targetTracks.map((t) => t._id), downloadedCount: 0, reusedCount: 0, failed: [] };

  if (nextFlag) {
    downloadStats = await downloadCatalogTracksAudio(targetTracks);
    if (!downloadStats.verifiedIds.length) {
      const sampleErr = downloadStats.failed[0]?.reason || 'Không tải được file audio';
      throw new ApiError(400, `Không nạp được bài hát nào từ DB sang QBH (${sampleErr}).`);
    }
    await Promise.all(
      downloadStats.verifiedIds.map((id) =>
        Track.updateOne(
          { _id: id },
          {
            $set: {
              qbh_indexed: true,
              qbh_indexed_at: now,
              qbh_model_code: modelCode,
              qbh_source_file: `${String(id)}.mp3`,
              hum_index_opt_in: true,
            },
          },
        ),
      ),
    );
    await HumSystemConfig.updateOne({ _id: 'default' }, { $set: { active_corpus: 'catalog' } });
  } else {
    await removeCatalogTracksAudio(targetTracks.map((t) => t._id));
    await Track.updateMany(
      { _id: { $in: targetTracks.map((t) => t._id) } },
      { $set: { qbh_indexed: false, qbh_indexed_at: null, qbh_model_code: '', qbh_source_file: '' } },
    );
  }

  const py = await qbhFetch(
    '/api/corpus',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: 'catalog', background: true }),
    },
    8000,
  );

  const affectedIds = nextFlag ? downloadStats.verifiedIds : targetTracks.map((t) => t._id);
  const seqs = affectedIds.map((id) => seqById.get(String(id))).filter(Boolean);
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: nextFlag ? 'QBH_BATCH_INDEXED' : 'QBH_BATCH_UNINDEXED',
    target_id: affectedIds[0] || actor._id,
    target_type: 'qbh_index',
    after: {
      mode,
      count: affectedIds.length,
      downloadedCount: downloadStats.downloadedCount,
      reusedCount: downloadStats.reusedCount,
      failedCount: downloadStats.failed.length,
      seq_range: seqs.length ? [seqs[0], seqs[seqs.length - 1]] : [],
      modelCode,
    },
  });

  const poolAfter = await getLibraryPool({ source: 'catalog', limit: 10 });
  return {
    source: 'catalog',
    indexed_now: affectedIds.length,
    downloaded_now: downloadStats.downloadedCount,
    reused_cached: downloadStats.reusedCount,
    failed_count: downloadStats.failed.length,
    failed: downloadStats.failed.slice(0, 10),
    seq_range: seqs.length ? [seqs[0], seqs[seqs.length - 1]] : [],
    next_unindexed_seq: poolAfter.summary.next_unindexed_seq,
    summary: poolAfter.summary,
    engine_synced: py.ok,
  };
}

export async function uploadDemoSongs(actor, files = [], body = {}) {
  if (!files?.length) throw new ApiError(400, 'Vui lòng chọn ít nhất 1 tệp audio hợp lệ.');
  const { config } = await ensureQbhSetup();
  const now = new Date();
  const created = [];

  for (const file of files) {
    const ext = path.extname(file.originalname || file.filename).toLowerCase();
    const cleanTitle = path.basename(file.originalname || file.filename, ext);
    let track = null;
    if (body.add_to_catalog !== 'false') {
      const artist = await Artist.findOneAndUpdate(
        { name: 'Sonara Demo Library' },
        { $setOnInsert: { name: 'Sonara Demo Library', verified: false } },
        { upsert: true, new: true },
      );
      track = await Track.create({
        title: cleanTitle,
        catalog_source: 'local',
        source_key: `demo_library:${file.filename}`,
        catalog_metadata: { artists: [{ id: String(artist._id), name: artist.name }] },
        audio_url: `/api/v1/hum/demo-audio/${encodeURIComponent(file.filename)}`,
        genre: 'V-Pop',
        status: 'active',
        moderation_status: 'PUBLISHED',
        review_status: 'PUBLISHED',
        hum_index_opt_in: true,
        qbh_indexed: true,
        qbh_indexed_at: now,
        qbh_model_code: config.active_model_code,
        qbh_source_file: file.filename,
      });
      await TrackArtist.updateOne(
        { track_id: track._id, artist_id: artist._id },
        { $setOnInsert: { role: 'main_artist' } },
        { upsert: true },
      );
    }
    created.push({ filename: file.filename, title: cleanTitle, track_id: track ? String(track._id) : null });
  }

  if (created.some((c) => c.track_id)) await touchCatalog();
  const py = await qbhFetch(
    '/api/corpus',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: 'demo_library', background: true }),
    },
    8000,
  );
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_AUDIO_FILES_UPLOADED',
    target_id: actor._id,
    target_type: 'qbh_index',
    after: { count: created.length, files: created.map((c) => c.filename) },
  });
  return { uploaded: created, engine_synced: py.ok };
}
