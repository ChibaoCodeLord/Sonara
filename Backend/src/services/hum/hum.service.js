import { Track, HumLog, FeatureFlag } from '../../models/index.js';
import { ENV } from '../../config/env.js';
import { ApiError } from '../../utils/apiError.js';
import { objectId, choice } from '../../utils/validation.js';
import { publicTracks } from '../catalog/catalogPolicy.service.js';
import { enrichTracks } from '../media/track.service.js';
import { getSystemHumContext, qbhFetch, signHumAudioUrl } from './index.js';

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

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
  if (clean.includes(' — ')) {
    const [left, ...rest] = clean.split(' — ');
    return { title: left.trim() || clean, artist: rest.join(' — ').trim() || '' };
  }
  if (clean.includes(' - ')) {
    const [left, ...rest] = clean.split(' - ');
    return { artist: left.trim() || '', title: rest.join(' - ').trim() || clean };
  }
  return { artist: '', title: clean || 'Không rõ tên' };
}

function primaryArtistKey(track) {
  const fromMeta = track?.catalog_metadata?.artists?.[0]?.name;
  return normalizeSongKey(fromMeta || track?.artist || '');
}

export async function queryHumEngine(
  fileBuffer,
  searchMode,
  cascadeK,
  queryOptions,
  checkpoint,
  corpus,
  fetchEngine = qbhFetch,
  expectedHeaders = {},
) {
  const mode = searchMode || 'v8_sota';
  const timeoutMs = 120000;
  const kHeader = Number(cascadeK) > 0 ? String(Math.min(500, Math.round(Number(cascadeK)))) : 'auto';
  const request = (options) =>
    fetchEngine(
      '/api/search',
      {
        method: 'POST',
        headers: {
          ...expectedHeaders,
          'Content-Type': 'application/octet-stream',
          'X-Search-Mode': mode,
          'X-Expected-Checkpoint': checkpoint,
          'X-Expected-Corpus': corpus,
          'X-Cascade-K': kHeader,
          'X-Query-Options': JSON.stringify({
            trim_silence: Boolean(options?.trim_silence),
            bandpass: Boolean(options?.bandpass),
            noise_reduction: Math.max(0, Math.min(1, Number(options?.noise_reduction) || 0)),
          }),
        },
        body: fileBuffer,
      },
      timeoutMs,
    );
  let response = await request(queryOptions);
  if (response.status === 400 && queryOptions.trim_silence)
    response = await request({ ...queryOptions, trim_silence: false });
  if (response.ok && (response.data?.checkpoint !== checkpoint || response.data?.corpus_source !== corpus)) {
    throw new ApiError(409, 'Engine trả kết quả từ model hoặc kho khác.');
  }
  return response;
}

export async function humStatus() {
  const health = await qbhFetch('/api/indexing-status', {}, 3000);
  const index = health.data?.indexing;
  return {
    online: health.ok,
    active: Boolean(index?.active),
    failed: Boolean(index?.error),
    done: Number(index?.done || 0),
    total: Number(index?.total || 0),
  };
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
    default_search_mode: 'v8_sota',
    default_cascade_k: Number(config.default_cascade_k) > 0 ? Number(config.default_cascade_k) : null,
    default_query_options: config.default_query_options || { trim_silence: true, bandpass: true, noise_reduction: 0.4 },
    indexed_tracks: indexedTracks,
    total_tracks: totalTracks,
    engine_label: health.ok ? health.data?.model?.label : null,
  };
}

export async function searchHum(user, file, body = {}) {
  if (!file?.buffer?.length) throw new ApiError(400, 'Vui lòng gửi đoạn thu âm.');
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
  // Production main flow uses V8 3-Stage (v8_sota: FAISS + DiagShingle + Margin-gated YIN F0-SDTW).
  const systemSearchMode = 'v8_sota';
  const rawK = Number(config.default_cascade_k);
  const systemCascadeK = Number.isFinite(rawK) && rawK > 0 ? Math.min(500, Math.round(rawK)) : 0;
  const baseQueryOptions = config.default_query_options || { trim_silence: true, bandpass: true, noise_reduction: 0.4 };
  const effectiveQueryOptions =
    mode === 'ambient' ? { ...baseQueryOptions, trim_silence: false, noise_reduction: 0 } : baseQueryOptions;

  const pyResp = await queryHumEngine(
    file.buffer,
    systemSearchMode,
    systemCascadeK,
    effectiveQueryOptions,
    activeModel?.checkpoint_file || config.active_model_code,
    config.active_corpus || 'catalog',
  );
  if (!pyResp.ok) {
    if (pyResp.status === 504) throw new ApiError(504, 'Nhận diện quá thời gian chờ. Hãy thử lại với đoạn ngắn hơn.');
    if ([400, 409].includes(pyResp.status)) {
      throw new ApiError(pyResp.status, pyResp.error || 'Không thể xử lý đoạn thu âm.');
    }
    throw new ApiError(503, 'Dịch vụ nhận diện giai điệu tạm thời không khả dụng.');
  }
  const pyResult = pyResp.data;
  const { formatted, best, topCandidate, minScore, isRecognized, corpusSource } = await resolveHumRanking(pyResult);
  const modelVersion = pyResult.checkpoint;
  const latency_ms = Date.now() - startedAt;
  const isObjectId = (id) => typeof id === 'string' && OBJECT_ID_RE.test(id);

  const log = await HumLog.create({
    user_id: user?._id || null,
    mode,
    duration_ms: durationMs,
    matched_track_id: best && isObjectId(best.id) ? best.id : null,
    confidence: topCandidate ? topCandidate.confidence : 0,
    match_offset_ms: best ? best.match_offset_ms : 0,
    candidates: formatted.map((c) => ({
      id: c.id,
      title: c.title,
      artist: c.artist,
      confidence: c.confidence,
      raw_score: c.raw_score,
      is_demo_track: Boolean(c.isDemoTrack),
    })),
    status: isRecognized ? 'matched' : 'no_match',
    model_version: modelVersion,
    search_mode: systemSearchMode,
    latency_ms,
    audio_saved: Boolean(user?.hum_history_opt_in !== false && body.save_audio === 'true'),
  });

  const processedAudioUrl = pyResult?.processed_audio_url
    ? signHumAudioUrl(
        `/api/v1/hum/proxy-audio?path=${encodeURIComponent(pyResult.processed_audio_url)}`,
        pyResult.processed_audio_url,
      )
    : '';

  return {
    log_id: String(log._id),
    status: log.status,
    engine_used: true,
    fallback_reason: null,
    match_threshold: minScore,
    corpus_source: corpusSource,
    model_version: modelVersion,
    model_name: activeModel?.name || modelVersion,
    search_mode: systemSearchMode,
    latency_ms,
    indexed_count: pyResult.library_size ?? null,
    processed_audio_url: processedAudioUrl,
    query_processing: pyResult?.query_processing || null,
    best_match: best,
    alternatives: isRecognized ? formatted.slice(1, 20) : formatted.slice(0, 20),
    top20_results: formatted,
  };
}

export async function submitHumFeedback(user, logId, body = {}) {
  const _id = objectId(logId, 'Hum Log ID');
  const feedback = choice(body.feedback, 'feedback', ['correct', 'incorrect']);
  const log = await HumLog.findById(_id);
  if (!log) throw new ApiError(404, 'Không tìm thấy kết quả nhận diện.');
  if (log.user_id && (!user || String(log.user_id) !== String(user._id))) {
    throw new ApiError(403, 'Không có quyền phản hồi bản ghi này.');
  }
  log.feedback = feedback;
  await log.save();
  return { id: String(log._id), feedback: log.feedback };
}

export async function humHistory(user) {
  const logs = await HumLog.find({ user_id: user._id })
    .populate('matched_track_id', 'title cover_url duration_ms catalog_metadata status deleted_at hum_index_opt_in')
    .sort({ created_at: -1 })
    .limit(50)
    .lean();
  return logs.map((l) => {
    const topCandidate = l.candidates?.[0];
    const mt = l.matched_track_id;
    const trackVisible = Boolean(mt && mt.status === 'active' && !mt.deleted_at && mt.hum_index_opt_in !== false);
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
      track: trackVisible
        ? {
            id: String(mt._id),
            title: mt.title,
            cover_url: mt.cover_url,
            artist: mt.catalog_metadata?.artists?.[0]?.name || 'Nghệ sĩ',
          }
        : l.status === 'matched' && topCandidate?.is_demo_track === true && topCandidate?.title
          ? {
              id: String(topCandidate.id || ''),
              title: topCandidate.title,
              cover_url: '/images/catalog-placeholder.svg',
              artist: topCandidate.artist || 'Thư viện Demo QBH',
              is_demo_track: true,
            }
          : null,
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

export async function resolveHumRanking(pyResult) {
  const ranking = pyResult?.top20_results ?? pyResult?.results;
  if (!Array.isArray(ranking)) {
    throw new ApiError(502, 'Dịch vụ nhận diện trả về kết quả không hợp lệ.');
  }

  const corpusSource = pyResult?.corpus_source === 'demo_library' ? 'demo_library' : 'catalog';
  const isDemoCorpus = corpusSource === 'demo_library';
  let candidates = [];
  const rawPyCandidates = ranking.slice(0, 20);
  if (
    rawPyCandidates.some(
      (r) =>
        !r ||
        !(r.catalog_track_id || r.song_id || r.title) ||
        !Number.isFinite(r.rank_score ?? r.local_score ?? r.confidence_score),
    )
  ) {
    throw new ApiError(502, 'Dịch vụ nhận diện trả về ứng viên không hợp lệ.');
  }

  if (rawPyCandidates.length) {
    const needsCatalog = !isDemoCorpus || rawPyCandidates.some((r) => r.catalog_track_id);
    const publicFilter = needsCatalog ? await publicTracks() : {};
    const eligibleFilter = { ...publicFilter, hum_index_opt_in: { $ne: false } };

    const directIds = [
      ...new Set(
        rawPyCandidates
          .map((r) => (r.catalog_track_id ? String(r.catalog_track_id).trim() : ''))
          .filter((id) => OBJECT_ID_RE.test(id)),
      ),
    ];
    const directTracks = directIds.length
      ? await Track.find({ ...eligibleFilter, _id: { $in: directIds } }).lean()
      : [];
    const byId = new Map(directTracks.map((t) => [String(t._id), t]));

    const missingIdCandidates = rawPyCandidates.filter((r) => !r.catalog_track_id);
    const bySourceFile = new Map();
    const byUniqueTitleArtist = new Map();
    if (missingIdCandidates.length && !isDemoCorpus) {
      const filenames = [...new Set(missingIdCandidates.map((r) => String(r.filename || '').trim()).filter(Boolean))];
      if (filenames.length) {
        const fileTracks = await Track.find({ ...eligibleFilter, qbh_source_file: { $in: filenames } }).lean();
        for (const t of fileTracks) {
          const key = String(t.qbh_source_file || '').trim();
          if (!key) continue;
          if (bySourceFile.has(key)) bySourceFile.set(key, null);
          else bySourceFile.set(key, t);
        }
      }
      const needExactMeta = missingIdCandidates.some((r) => !bySourceFile.get(String(r.filename || '').trim()));
      if (needExactMeta) {
        const pool = await Track.find({ ...eligibleFilter, qbh_indexed: true }).lean();
        for (const t of pool) {
          const titleKey = normalizeSongKey(t.title);
          const artistKey = primaryArtistKey(t);
          if (!titleKey || !artistKey) continue;
          const pairKey = `${titleKey}::${artistKey}`;
          if (byUniqueTitleArtist.has(pairKey)) byUniqueTitleArtist.set(pairKey, null);
          else byUniqueTitleArtist.set(pairKey, t);
        }
      }
    }

    for (let idx = 0; idx < rawPyCandidates.length; idx++) {
      const r = rawPyCandidates[idx];
      const hasCatalogId = Boolean(r.catalog_track_id);
      const rawTitle = String(r.title || '');
      const parsed = splitArtistTitle(rawTitle);
      const rawScore = Number(r.rank_score ?? r.local_score ?? r.confidence_score);
      const clampedRawScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(1, rawScore)) : 0;
      const startSec = Number.isFinite(Number(r.match_start)) ? Math.max(0, Number(r.match_start)) : 0;
      const confidence = Math.max(0, Math.min(99, Math.round(clampedRawScore * 100)));
      const match_offset_ms = Math.round(startSec * 1000);

      if (hasCatalogId) {
        const catalogId = String(r.catalog_track_id).trim();
        const matched = OBJECT_ID_RE.test(catalogId) ? byId.get(catalogId) : null;
        // Drop catalog candidates that are hidden, banned, deleted, or opted out of hum search
        if (!matched) continue;
        candidates.push({ source: r, track: matched, confidence, raw_score: clampedRawScore, match_offset_ms });
        continue;
      }

      if (!isDemoCorpus) {
        const fname = String(r.filename || '').trim();
        const fromFile = fname ? bySourceFile.get(fname) : null;
        const pairKey =
          parsed.title && parsed.artist ? `${normalizeSongKey(parsed.title)}::${normalizeSongKey(parsed.artist)}` : '';
        const fromUniqueMeta = pairKey ? byUniqueTitleArtist.get(pairKey) : null;
        const matched = fromFile || fromUniqueMeta || null;
        if (!matched) continue;
        candidates.push({ source: r, track: matched, confidence, raw_score: clampedRawScore, match_offset_ms });
        continue;
      }

      // Demo corpus only: explicitly marked as demo data
      candidates.push({
        source: r,
        directItem: {
          id: String(r.song_id || `demo_${idx}`),
          title: parsed.title,
          artist: parsed.artist || 'Thư viện Demo QBH',
          coverUrl: '/images/catalog-placeholder.svg',
          audioUrl: r.filename ? `/api/v1/hum/demo-audio/${encodeURIComponent(r.filename)}` : null,
          duration: Math.round((Number(r.duration) || 0) * 1000),
          isDemoTrack: true,
        },
        confidence,
        raw_score: clampedRawScore,
        match_offset_ms,
      });
    }
  }

  const dbTracks = candidates.map((c) => c.track).filter(Boolean);
  const enrichedDb = dbTracks.length ? await enrichTracks(dbTracks) : [];
  let dbCursor = 0;
  const formatted = candidates.map((c) => {
    const base = c.track ? enrichedDb[dbCursor++] : c.directItem;
    return {
      ...base,
      confidence: c.confidence,
      raw_score: Number(c.raw_score.toFixed(4)),
      match_offset_ms: c.match_offset_ms,
      match_end_ms: Math.round(Number(c.source.match_end || 0) * 1000),
      excerpt_url: c.source.excerpt_url?.startsWith('/clip/')
        ? signHumAudioUrl('/api/v1/hum/proxy-audio?path=' + encodeURIComponent(c.source.excerpt_url), c.source.excerpt_url)
        : null,
    };
  });

  const topCandidate = formatted[0] || null;
  const minScore = ENV.HUM_MATCH_MIN_SCORE;
  const isRecognized = Boolean(topCandidate && topCandidate.raw_score >= minScore);
  const best = isRecognized ? topCandidate : null;
  return {
    formatted,
    sources: candidates.map((c) => c.source),
    best,
    topCandidate,
    minScore,
    isRecognized,
    corpusSource,
  };
}
