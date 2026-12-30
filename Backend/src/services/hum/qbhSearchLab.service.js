import { HumLog, QbhModel, AdminAuditLog } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { choice } from '../../utils/validation.js';
import { VALID_CORPORA, VALID_MODES, qbhFetch, labFetch, signHumAudioUrl } from './qbhClient.service.js';
import { resolveHumRanking, queryHumEngine } from './hum.service.js';
import { ensureQbhSetup } from './qbhModels.service.js';

function labRanking(formatted, sources, corpusSource) {
  return formatted.map((track, i) => {
    const source = sources[i];
    return {
      ...source,
      ...track,
      corpus_source: corpusSource,
      catalog_track_id: track.isDemoTrack ? null : track.id,
      excerpt_url: source.excerpt_url
        ? signHumAudioUrl(
            `/api/v1/admin/hum/proxy-audio?lab=1&path=${encodeURIComponent(source.excerpt_url)}`,
            `lab:${source.excerpt_url}`,
          )
        : track.audioUrl || '',
    };
  });
}

async function resolveCheckpoint(modelCode) {
  const model = await QbhModel.findOne({ $or: [{ code: modelCode }, { checkpoint_file: modelCode }] }).lean();
  if (!model?.checkpoint_file) throw new ApiError(409, 'Không tìm thấy checkpoint đã chọn.');
  return model.checkpoint_file;
}

async function prepareLab(checkpoint, corpus) {
  if (!process.env.QBH_LAB_URL) return {};
  const [state, serving] = await Promise.all([labFetch('/health', {}, 5000), qbhFetch('/health', {}, 5000)]);
  if (!state.ok) throw new ApiError(503, 'Engine Workbench chưa sẵn sàng.');
  const reference = serving.data;
  const sameConfig = reference?.model?.checkpoint === checkpoint && reference?.corpus_source === corpus;
  const revision = sameConfig ? reference.model.index_revision : null;
  const expected = revision ? { 'X-Expected-Index': revision } : {};
  if (sameConfig && (reference.indexing?.active || !revision))
    throw new ApiError(409, 'Chỉ mục phục vụ người nghe chưa sẵn sàng để đối chiếu.');
  if (state.data?.indexing?.active) throw new ApiError(409, 'Workbench đang lập chỉ mục.');
  const refresh = Boolean(revision && state.data?.model?.index_revision !== revision);
  if (!refresh && state.data?.model?.checkpoint === checkpoint && state.data?.corpus_source === corpus) return expected;
  const result = await labFetch(
    '/api/lab-prepare',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: checkpoint, corpus_source: corpus, refresh_index: refresh, background: true }),
    },
    120000,
  );
  if (!result.ok) throw new ApiError(result.status || 503, result.error || 'Không thể chuẩn bị engine Workbench.');
  if (result.data?.indexing?.active || (revision && result.data?.model?.index_revision !== revision))
    throw new ApiError(409, 'Workbench đang đồng bộ chỉ mục. Thử lại khi hoàn tất.');
  return expected;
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
  const searchMode = VALID_MODES.includes(body.search_mode) ? body.search_mode : 'v8_sota';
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

  const checkpoint = await resolveCheckpoint(modelCode);
  const expected = await prepareLab(checkpoint, corpusSource);
  const defaults = config.default_query_options || { trim_silence: true, bandpass: true, noise_reduction: 0.4 };
  const pyResp = await queryHumEngine(
    file.buffer,
    searchMode,
    cascadeK,
    { ...defaults, ...queryOptions },
    checkpoint,
    corpusSource,
    labFetch,
    expected,
  );

  if (!pyResp.ok && (pyResp.status === 400 || pyResp.status === 409)) {
    throw new ApiError(pyResp.status, pyResp.error || 'Không thể xử lý đoạn thu âm.');
  }

  if (pyResp.ok && pyResp.data?.results) {
    const pyData = pyResp.data;
    const { formatted, sources, best, minScore, topCandidate } = await resolveHumRanking(pyData);
    const rewrittenTop20 = labRanking(formatted, sources, corpusSource);
    const rewrittenResults = rewrittenTop20.slice(0, 5);
    const status = best ? 'matched' : 'no_match';
    const durationMs = Math.round((pyData.query_seconds || 8) * 1000);
    const log = await HumLog.create({
      user_id: actor._id,
      mode: 'hum',
      duration_ms: durationMs,
      matched_track_id: best && !best.isDemoTrack ? best.id : null,
      confidence: topCandidate?.confidence ?? 0,
      match_offset_ms: best?.match_offset_ms ?? 0,
      candidates: formatted.map((r) => ({
        id: r.id,
        title: r.title,
        artist: r.artist,
        confidence: r.confidence,
        raw_score: r.raw_score,
        is_demo_track: Boolean(r.isDemoTrack),
      })),
      status,
      model_version: pyData.checkpoint,
      search_mode: pyData.search_mode || searchMode,
      is_admin_test: true,
      ranking_diagnostics: pyData.ranking_diagnostics || null,
      latency_ms: Date.now() - startedAt,
      audio_saved: false,
    });

    return {
      ...pyData,
      status,
      best_match: best,
      match_threshold: minScore,
      model_version: pyData.checkpoint,
      corpus_source: pyData.corpus_source || corpusSource,
      engine_source: 'python_qbh_live',
      log_id: String(log._id),
      results: rewrittenResults,
      top20_results: rewrittenTop20,
      processed_audio_url: pyData.processed_audio_url
        ? signHumAudioUrl(
            `/api/v1/admin/hum/proxy-audio?lab=1&path=${encodeURIComponent(pyData.processed_audio_url)}`,
            `lab:${pyData.processed_audio_url}`,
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

  const checkpoint = await resolveCheckpoint(body?.model_code || config.active_model_code);
  const expected = await prepareLab(checkpoint, corpusSource);
  const py = await labFetch(
    '/api/self-test',
    {
      method: 'POST',
      headers: { ...expected, 'X-Expected-Corpus': corpusSource, 'X-Expected-Checkpoint': checkpoint },
    },
    20000,
  );
  if (py.ok && py.data) {
    const { formatted, sources, best, minScore } = await resolveHumRanking(py.data);
    const rewrittenTop20 = labRanking(formatted, sources, corpusSource);
    return {
      ...py.data,
      status: best ? 'matched' : 'no_match',
      best_match: best,
      match_threshold: minScore,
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
    const py = await labFetch(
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
