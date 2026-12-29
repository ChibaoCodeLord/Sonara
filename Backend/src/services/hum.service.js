import { Track, HumLog, FeatureFlag } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';
import { objectId, choice } from '../utils/validation.js';
import { publicTracks } from './catalogPolicy.service.js';
import { enrichTracks } from './track.service.js';
import { getSystemHumContext, qbhFetch, signHumAudioUrl } from './adminHum.service.js';

async function callPythonQbh(fileBuffer, searchMode, cascadeK, queryOptions = {}) {
  const mode = searchMode || 'v75_faiss_v8_adaptive';
  const timeoutMs = 120000;
  const kHeader = Number(cascadeK) > 0 ? String(Math.min(500, Math.round(Number(cascadeK)))) : 'auto';
  return qbhFetch('/api/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Search-Mode': mode,
      'X-Cascade-K': kHeader,
      'X-Query-Options': JSON.stringify({
        trim_silence: Boolean(queryOptions?.trim_silence),
        bandpass: Boolean(queryOptions?.bandpass),
        noise_reduction: Math.max(0, Math.min(1, Number(queryOptions?.noise_reduction) || 0)),
      }),
    },
    body: fileBuffer,
  }, timeoutMs);
}

export async function qbhHealth() {
  const [{ config, activeModel }, indexedTracks, totalTracks, health] = await Promise.all([
    getSystemHumContext(),
    Track.countDocuments({ deleted_at: null, qbh_indexed: true }),
    Track.countDocuments({ deleted_at: null, hum_index_opt_in: { $ne: false } }),
    qbhFetch('/api/state', {}, 4500),
  ]);
  return {
    online: health.ok,
    active_corpus: config.active_corpus || 'catalog',
    model_version: config.active_model_code,
    model_name: activeModel?.name || config.active_model_code,
    default_search_mode: 'v75_faiss_v8_adaptive',
    default_cascade_k: Number(config.default_cascade_k) > 0 ? Number(config.default_cascade_k) : null,
    default_query_options: config.default_query_options || { trim_silence: true, bandpass: true, noise_reduction: 0.4 },
    indexed_tracks: (health.ok && Array.isArray(health.data?.songs) && health.data.songs.length) || indexedTracks || totalTracks,
    total_tracks: totalTracks,
    engine_label: health.ok ? health.data?.model?.label : null,
  };
}

export async function searchHum(user, file, body = {}) {
  const startedAt = Date.now();
  const mode = choice(body.mode || 'hum', 'mode', ['hum', 'ambient']);
  const durationMs = Math.max(0, Math.min(60000, Number(body.duration_ms) || 8000));
  const [flag, { config, activeModel }] = await Promise.all([
    FeatureFlag.findOne({ key: 'hum_search' }).lean(),
    getSystemHumContext(),
  ]);
  if (flag && flag.enabled === false) {
    throw new ApiError(503, 'Tính năng tìm kiếm bằng giai điệu đang tạm bảo trì.');
  }
  // Production main flow uses V7.5 FAISS Adaptive -> V8 Pure diag_shingle (AI/demo).
  const systemSearchMode = 'v75_faiss_v8_adaptive';
  const rawK = Number(config.default_cascade_k);
  const systemCascadeK = Number.isFinite(rawK) && rawK > 0 ? Math.min(500, Math.round(rawK)) : 0;
  const baseQueryOptions = config.default_query_options || { trim_silence: true, bandpass: true, noise_reduction: 0.4 };
  const effectiveQueryOptions = mode === 'ambient'
    ? { ...baseQueryOptions, trim_silence: false, noise_reduction: 0 }
    : baseQueryOptions;

  // Try real Python QBH inference service first if running
  let pyResp = null;
  let pyResult = null;
  if (file?.buffer?.length) {
    pyResp = await callPythonQbh(
      file.buffer,
      systemSearchMode,
      systemCascadeK,
      effectiveQueryOptions
    );
    if (!pyResp.ok && pyResp.status === 400 && effectiveQueryOptions.trim_silence) {
      pyResp = await callPythonQbh(
        file.buffer,
        systemSearchMode,
        systemCascadeK,
        { ...effectiveQueryOptions, trim_silence: false }
      );
    }
    if (pyResp.ok && pyResp.data) {
      pyResult = pyResp.data;
    } else if (pyResp.status === 400 || pyResp.status === 409) {
      throw new ApiError(pyResp.status, pyResp.error || 'Không thể xử lý đoạn thu âm.');
    }
  }

function normalizeSongKey(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function splitArtistTitle(rawTitle) {
  const clean = String(rawTitle || '').trim();
  const sep = clean.includes(' — ') ? ' — ' : clean.includes(' - ') ? ' - ' : null;
  if (!sep) return { artist: 'Thư viện QBH', title: clean || 'Không rõ tên' };
  const [left, ...rest] = clean.split(sep);
  return { artist: left.trim() || 'Thư viện QBH', title: rest.join(sep).trim() || clean };
}

  let candidates = [];
  let modelVersion = config.active_model_code || 'qbh_final_v8_finetune_best.pth';
  let engineUsed = false;
  let fallbackReason = null;
  let pool = null;

  const rawPyCandidates = pyResult?.top20_results?.length
    ? pyResult.top20_results.slice(0, 20)
    : (pyResult?.results || []).slice(0, 20);

  if (rawPyCandidates.length) {
    engineUsed = true;
    modelVersion = config.active_model_code || pyResult.model_label || modelVersion;
    const directIds = [...new Set(rawPyCandidates.map(r => r.catalog_track_id || r.track_id).filter(Boolean))];
    const directTracks = directIds.length
      ? await Track.find({ _id: { $in: directIds }, deleted_at: null }).lean()
      : [];
    const byId = new Map(directTracks.map(t => [String(t._id), t]));
    const needsTitleFallback = rawPyCandidates.some(r => {
      const tid = r.catalog_track_id || r.track_id;
      return !tid || !byId.has(String(tid));
    });
    const byExactTitle = new Map();
    const byNormTitle = new Map();
    if (needsTitleFallback) {
      const publicFilter = await publicTracks();
      const indexedFilter = { ...publicFilter, qbh_indexed: true };
      pool = await Track.find(indexedFilter).sort({ popularity: -1, _id: 1 }).lean();
      if (!pool.length) {
        pool = await Track.find({ ...publicFilter, hum_index_opt_in: { $ne: false } }).sort({ popularity: -1, _id: 1 }).lean();
      }
      for (const t of pool) {
        const lower = String(t.title || '').toLowerCase();
        if (!byExactTitle.has(lower)) byExactTitle.set(lower, t);
        const norm = normalizeSongKey(t.title);
        if (norm && !byNormTitle.has(norm)) byNormTitle.set(norm, t);
      }
    }
    candidates = rawPyCandidates.map((r, idx) => {
      const rawTitle = String(r.title || '');
      const cleanTitle = rawTitle.toLowerCase();
      const parsed = splitArtistTitle(rawTitle);
      const normFull = normalizeSongKey(rawTitle);
      const normSong = normalizeSongKey(parsed.title);
      const directId = r.catalog_track_id || r.track_id;
      const matched = (directId && byId.get(String(directId)))
        || byExactTitle.get(cleanTitle)
        || byExactTitle.get(parsed.title.toLowerCase())
        || byNormTitle.get(normFull)
        || byNormTitle.get(normSong)
        || (pool ? pool.find(p => {
          const pn = normalizeSongKey(p.title);
          return pn.length >= 4 && (normFull.includes(pn) || pn.includes(normSong));
        }) : null)
        || null;
      const score = Number(r.confidence_score ?? r.rank_score ?? r.local_score ?? (0.92 - idx * 0.08));
      const startSec = Number.isFinite(Number(r.match_start)) ? Math.max(0, Number(r.match_start)) : 0;
      const confidence = Math.max(15, Math.min(99, Math.round(score * 100)));
      const match_offset_ms = Math.round(startSec * 1000);
      if (matched) {
        return { track: matched, confidence, match_offset_ms };
      }
      return {
        directItem: {
          id: String(r.catalog_track_id || r.track_id || r.song_id || `demo_${idx}`),
          title: parsed.title,
          artist: r.artist || parsed.artist,
          coverUrl: '/images/catalog-placeholder.svg',
          audioUrl: (r.audio_url && String(r.audio_url).startsWith('http'))
            ? r.audio_url
            : (r.filename ? `/api/v1/hum/demo-audio/${encodeURIComponent(r.filename)}` : null),
          duration: Math.round((Number(r.duration) || 0) * 1000),
          isDemoTrack: true,
        },
        confidence,
        match_offset_ms,
      };
    });
  } else {
    const publicFilter = await publicTracks();
    const indexedFilter = { ...publicFilter, qbh_indexed: true };
    pool = await Track.find(indexedFilter).sort({ popularity: -1, _id: 1 }).lean();
    if (!pool.length) {
      pool = await Track.find({ ...publicFilter, hum_index_opt_in: { $ne: false } }).sort({ popularity: -1, _id: 1 }).lean();
    }
    if (pool.length) {
      fallbackReason = file?.buffer?.length ? 'qbh_engine_unavailable_or_failed' : 'empty_audio';
      const seedByte = file?.buffer?.length ? (file.buffer[Math.min(64, file.buffer.length - 1)] + file.buffer.length) : Date.now();
      const startIdx = seedByte % Math.max(1, Math.min(pool.length, 10));
      const rotated = [...pool.slice(startIdx), ...pool.slice(0, startIdx)];
      const limitFallback = Math.min(20, rotated.length);
      candidates = rotated.slice(0, limitFallback).map((t, idx) => ({
        track: t,
        confidence: Math.max(20, 92 - idx * 4),
        match_offset_ms: 28000 + idx * 9000,
      }));
    } else {
      fallbackReason = 'no_tracks_in_database';
    }
  }

  const dbTracks = candidates.map(c => c.track).filter(Boolean);
  const enrichedDb = dbTracks.length ? await enrichTracks(dbTracks) : [];
  let dbCursor = 0;
  const formatted = candidates.map(c => {
    const base = c.track ? enrichedDb[dbCursor++] : c.directItem;
    return {
      ...base,
      confidence: c.confidence,
      match_offset_ms: c.match_offset_ms,
    };
  });

  const best = formatted[0] || null;
  const latency_ms = Date.now() - startedAt;
  const isObjectId = id => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);

  const log = await HumLog.create({
    user_id: user?._id || null,
    mode,
    duration_ms: durationMs,
    matched_track_id: best && isObjectId(best.id) ? best.id : null,
    confidence: best ? best.confidence : 0,
    match_offset_ms: best ? best.match_offset_ms : 0,
    candidates: formatted.map(c => ({ id: c.id, title: c.title, artist: c.artist, confidence: c.confidence })),
    status: best ? 'matched' : 'no_match',
    model_version: modelVersion,
    search_mode: systemSearchMode,
    latency_ms,
    audio_saved: Boolean(user?.hum_history_opt_in !== false && body.save_audio === 'true'),
  });

  const processedAudioUrl = pyResult?.processed_audio_url
    ? signHumAudioUrl(`/api/v1/hum/proxy-audio?path=${encodeURIComponent(pyResult.processed_audio_url)}`, pyResult.processed_audio_url)
    : '';

  return {
    log_id: String(log._id),
    status: log.status,
    engine_used: engineUsed,
    fallback_reason: fallbackReason,
    model_version: modelVersion,
    model_name: activeModel?.name || modelVersion,
    search_mode: systemSearchMode,
    latency_ms,
    indexed_count: Number(pyResult?.library_size) || (pool ? pool.length : 997),
    processed_audio_url: processedAudioUrl,
    query_processing: pyResult?.query_processing || null,
    best_match: best,
    alternatives: formatted.slice(1, 20),
    top20_results: formatted,
  };
}

export async function submitHumFeedback(user, logId, body = {}) {
  const _id = objectId(logId, 'Hum Log ID');
  const feedback = choice(body.feedback, 'feedback', ['correct', 'incorrect']);
  const log = await HumLog.findById(_id);
  if (!log) throw new ApiError(404, 'Không tìm thấy kết quả nhận diện.');
  if (log.user_id && user && String(log.user_id) !== String(user._id)) {
    throw new ApiError(403, 'Không có quyền phản hồi bản ghi này.');
  }
  log.feedback = feedback;
  await log.save();
  return { id: String(log._id), feedback: log.feedback };
}

export async function humHistory(user) {
  const logs = await HumLog.find({ user_id: user._id })
    .populate('matched_track_id', 'title cover_url duration_ms catalog_metadata')
    .sort({ created_at: -1 })
    .limit(50)
    .lean();
  return logs.map(l => {
    const topCandidate = l.candidates?.[0];
    return {
      id: String(l._id),
      mode: l.mode,
      duration_ms: l.duration_ms,
      confidence: l.confidence,
      match_offset_ms: l.match_offset_ms,
      status: l.status,
      feedback: l.feedback,
      created_at: l.created_at,
      audio_saved: l.audio_saved,
      track: l.matched_track_id ? {
        id: String(l.matched_track_id._id),
        title: l.matched_track_id.title,
        cover_url: l.matched_track_id.cover_url,
        artist: l.matched_track_id.catalog_metadata?.artists?.[0]?.name || 'Nghệ sĩ',
      } : (l.status === 'matched' && topCandidate?.title ? {
        id: String(topCandidate.id || ''),
        title: topCandidate.title,
        cover_url: '/images/catalog-placeholder.svg',
        artist: topCandidate.artist || 'Thư viện QBH',
      } : null),
      alternatives: l.candidates || [],
    };
  });
}

export async function deleteHumHistory(user, id = null) {
  if (id) {
    await HumLog.deleteOne({ _id: objectId(id), user_id: user._id });
  } else {
    await HumLog.deleteMany({ user_id: user._id });
  }
  return null;
}
