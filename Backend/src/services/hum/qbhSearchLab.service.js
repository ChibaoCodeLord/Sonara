import { Track, HumLog, QbhModel, AdminAuditLog } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { choice } from '../../utils/validation.js';
import { enrichTracks } from '../media/track.service.js';
import { VALID_CORPORA, VALID_MODES, qbhFetch, signHumAudioUrl } from './qbhClient.service.js';
import { ensureQbhSetup } from './qbhModels.service.js';

async function enrichPyMatches(items, corpusSource) {
  const trackIds = Array.from(new Set(items.map((i) => i.catalog_track_id).filter(Boolean)));
  let trackById = new Map();
  if (trackIds.length) {
    const docs = await Track.find({ _id: { $in: trackIds }, deleted_at: null }).lean();
    const enrichedDocs = docs.length ? await enrichTracks(docs) : [];
    trackById = new Map(enrichedDocs.map((d) => [String(d.databaseId || d.id), d]));
  }
  return items.map((item) => {
    const dbTrack = item.catalog_track_id ? trackById.get(String(item.catalog_track_id)) : null;
    return {
      ...item,
      corpus_source: corpusSource,
      catalog_track_id: item.catalog_track_id || (dbTrack ? String(dbTrack.databaseId || dbTrack.id) : null),
      title: dbTrack ? `${dbTrack.title}${dbTrack.artist ? ` — ${dbTrack.artist}` : ''}` : item.title,
      artist: dbTrack?.artist || item.artist || '',
      cover_url: dbTrack?.coverUrl || '',
      excerpt_url: item.excerpt_url
        ? signHumAudioUrl(
            `/api/v1/admin/hum/proxy-audio?path=${encodeURIComponent(item.excerpt_url)}`,
            item.excerpt_url,
          )
        : dbTrack?.audioUrl || dbTrack?.previewUrl || '',
    };
  });
}

async function ensurePythonSyncedForTest(modelCode, corpusSource) {
  const st = await qbhFetch('/api/state', {}, 2000);
  if (!st.ok || !st.data) return st;

  const targetModel = modelCode
    ? await QbhModel.findOne({ $or: [{ code: modelCode }, { checkpoint_file: modelCode }] }).lean()
    : null;
  const needModelSwap = Boolean(
    targetModel?.checkpoint_file && st.data?.model?.checkpoint !== targetModel.checkpoint_file,
  );
  const needCorpusSwap = (st.data?.corpus_source || 'catalog') !== corpusSource;

  if (needModelSwap) {
    await qbhFetch(
      '/api/model',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel.checkpoint_file,
          corpus_source: corpusSource,
          background: true,
        }),
      },
      10000,
    );
    await new Promise((r) => setTimeout(r, 400));
  } else if (needCorpusSwap) {
    await qbhFetch(
      '/api/corpus',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ corpus_source: corpusSource, background: true }),
      },
      8000,
    );
    await new Promise((r) => setTimeout(r, 350));
  }
  return qbhFetch('/api/state', {}, 2000);
}

export async function adminTestSearch(actor, file, body = {}) {
  const { config } = await ensureQbhSetup();
  if (!file?.buffer?.length) {
    throw new ApiError(400, 'Vui lòng thu âm hoặc tải lên file audio humming để test.');
  }

  const startedAt = Date.now();
  const corpusSource = VALID_CORPORA.includes(body.corpus_source)
    ? body.corpus_source
    : config.active_corpus || 'catalog';
  const searchMode = VALID_MODES.includes(body.search_mode)
    ? body.search_mode
    : config.default_search_mode || 'v8_sota';
  const rawCascadeK =
    body.cascade_k !== undefined && body.cascade_k !== null && String(body.cascade_k).trim() !== ''
      ? String(body.cascade_k).trim()
      : '';
  const parsedK = rawCascadeK && rawCascadeK.toLowerCase() !== 'auto' ? Number(rawCascadeK) : NaN;
  const cascadeK =
    Number.isFinite(parsedK) && parsedK > 0
      ? Math.max(1, Math.min(500, Math.round(parsedK)))
      : rawCascadeK === '0' || rawCascadeK.toLowerCase() === 'auto'
        ? 0
        : Number(config.default_cascade_k) > 0
          ? Math.max(1, Math.min(500, Number(config.default_cascade_k)))
          : 0;
  const modelCode = String(body.model_code || config.active_model_code || '').trim();
  const queryOptions =
    typeof body.query_options === 'string'
      ? (() => {
          try {
            return JSON.parse(body.query_options);
          } catch {
            return {};
          }
        })()
      : body.query_options || {};

  await ensurePythonSyncedForTest(modelCode, corpusSource);

  const pyTimeoutMs = 120000;
  const pyResp = await qbhFetch(
    '/api/search',
    {
      method: 'POST',
      headers: {
        'Content-Type': file.mimetype || 'application/octet-stream',
        'X-Search-Mode': searchMode,
        'X-Cascade-K': cascadeK > 0 ? String(cascadeK) : 'auto',
        'X-Query-Options': JSON.stringify({
          trim_silence: Boolean(queryOptions.trim_silence),
          bandpass: Boolean(queryOptions.bandpass),
          noise_reduction: Number(queryOptions.noise_reduction) || 0,
        }),
      },
      body: file.buffer,
    },
    pyTimeoutMs,
  );

  if (!pyResp.ok && (pyResp.status === 400 || pyResp.status === 409)) {
    throw new ApiError(pyResp.status, pyResp.error || 'Không thể xử lý đoạn thu âm.');
  }

  if (pyResp.ok && pyResp.data?.results) {
    const pyData = pyResp.data;
    const rewrittenTop20 = await enrichPyMatches(
      pyData.top20_results || pyData.results || [],
      pyData.corpus_source || corpusSource,
    );
    const rewrittenResults = rewrittenTop20.slice(0, 5);
    const top1 = rewrittenResults[0] || null;
    const durationMs = Math.round((pyData.query_seconds || 8) * 1000);
    const log = await HumLog.create({
      user_id: actor._id,
      mode: 'hum',
      duration_ms: durationMs,
      matched_track_id: top1?.catalog_track_id || null,
      confidence: top1 ? Math.round(top1.confidence_score ?? (top1.rank_score ?? 0) * 100) : 0,
      match_offset_ms: top1 ? Math.round((top1.match_start || 0) * 1000) : 0,
      candidates: rewrittenResults.map((r) => ({ id: r.song_id, title: r.title, score: r.rank_score })),
      status: rewrittenResults.length ? 'matched' : 'no_match',
      model_version: modelCode,
      search_mode: pyData.search_mode || searchMode,
      is_admin_test: true,
      ranking_diagnostics: pyData.ranking_diagnostics || null,
      latency_ms: Date.now() - startedAt,
      audio_saved: false,
    });

    return {
      ...pyData,
      corpus_source: pyData.corpus_source || corpusSource,
      engine_source: 'python_qbh_live',
      log_id: String(log._id),
      results: rewrittenResults,
      top20_results: rewrittenTop20,
      processed_audio_url: pyData.processed_audio_url
        ? signHumAudioUrl(
            `/api/v1/admin/hum/proxy-audio?path=${encodeURIComponent(pyData.processed_audio_url)}`,
            pyData.processed_audio_url,
          )
        : '',
    };
  }

  const statusCode = pyResp.status && pyResp.status >= 400 ? pyResp.status : 503;
  throw new ApiError(
    statusCode,
    pyResp.error || 'Dịch vụ nhận diện giai điệu (Python QBH) tạm thời không khả dụng hoặc đang lập chỉ mục.',
  );
}

export async function adminSelfTest(body = {}) {
  const { config } = await ensureQbhSetup();
  const corpusSource = VALID_CORPORA.includes(body?.corpus_source)
    ? body.corpus_source
    : config.active_corpus || 'catalog';

  await ensurePythonSyncedForTest(body?.model_code || config.active_model_code, corpusSource);
  const py = await qbhFetch('/api/self-test', { method: 'POST' }, 20000);
  if (py.ok && py.data) {
    const rewrittenTop20 = await enrichPyMatches(
      py.data.top20_results || py.data.results || [],
      py.data.corpus_source || corpusSource,
    );
    return {
      ...py.data,
      corpus_source: py.data.corpus_source || corpusSource,
      engine_source: 'python_qbh_live',
      results: rewrittenTop20.slice(0, 5),
      top20_results: rewrittenTop20,
    };
  }

  const statusCode = py.status && py.status >= 400 ? py.status : 503;
  throw new ApiError(
    statusCode,
    py.error || 'Python QBH đang bận hoặc chưa nạp bài trong kho — không thể chạy self-test.',
  );
}

export async function adminSaveFeedback(actor, body = {}) {
  const correctSongId = String(body.correct_song_id || '').trim();
  if (!correctSongId) throw new ApiError(400, 'Vui lòng chọn bài hát đúng trước khi lưu.');

  let pySaved = false;
  if (body.search_id && !/^[a-f\d]{24}$/i.test(String(body.search_id))) {
    const py = await qbhFetch(
      '/api/feedback',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      8000,
    );
    pySaved = py.ok;
  }

  if (body.log_id && /^[a-f\d]{24}$/i.test(String(body.log_id))) {
    await HumLog.updateOne(
      { _id: body.log_id },
      {
        $set: {
          feedback: body.confirm_others_wrong ? 'incorrect' : 'correct',
          speaker: String(body.speaker || '').slice(0, 80),
          feedback_split: choice(body.split || 'train', 'split', ['train', 'holdout']),
          feedback_note: String(body.note || '').slice(0, 1000),
          ...(/^[a-f\d]{24}$/i.test(correctSongId) ? { matched_track_id: correctSongId } : {}),
        },
      },
    );
  }

  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_FEEDBACK_SAVED',
    target_id: /^[a-f\d]{24}$/i.test(String(body.log_id || '')) ? body.log_id : actor._id,
    target_type: 'hum_log',
    after: { correct_song_id: correctSongId, split: body.split || 'train', speaker: body.speaker || '' },
  });

  return { ok: true, py_saved: pySaved, negative_count: body.confirm_others_wrong ? 4 : 0 };
}
