import fs from 'node:fs/promises';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Track,
  Artist,
  TrackArtist,
  HumLog,
  QbhModel,
  HumSystemConfig,
  AdminAuditLog,
} from '../models/index.js';
import { ApiError } from '../utils/apiError.js';
import { objectId, choice, text } from '../utils/validation.js';
import { publicTracks } from './catalogPolicy.service.js';
import { enrichTracks } from './track.service.js';
import { touchCatalog } from './moderation.service.js';

export const QBH_SERVICE_URL = process.env.QBH_SERVICE_URL || 'http://127.0.0.1:7860';
const qbhRoot = fileURLToPath(new URL('../../../qbh_engine/', import.meta.url));
export const qbhCheckpointsDir = path.join(qbhRoot, 'checkpoints');
export const qbhLibraryDir = path.join(qbhRoot, 'library');
export const qbhCatalogDir = path.join(qbhRoot, 'catalog_library');
export const qbhCacheDir = path.join(qbhRoot, '.cache');

const VALID_CORPORA = ['catalog', 'demo_library'];
const HUM_AUDIO_SECRET = process.env.JWT_SECRET || 'sonara-hum-audio-dev-secret';

export function signHumAudioUrl(baseUrl, resourceKey) {
  const exp = Date.now() + 3600_000;
  const sig = createHmac('sha256', HUM_AUDIO_SECRET)
    .update(`${resourceKey}:${exp}`)
    .digest('hex')
    .slice(0, 32);
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}exp=${exp}&sig=${sig}`;
}

export function verifyHumAudioSignature(resourceKey, exp, sig) {
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Date.now() || !sig) return false;
  const expected = createHmac('sha256', HUM_AUDIO_SECRET)
    .update(`${resourceKey}:${expNum}`)
    .digest('hex')
    .slice(0, 32);
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

const VALID_MODES = [
  'v75_faiss_v8_adaptive',
  'v75_v8',
  'v8_faiss_shingle',
  'v8_sota',
  'embedding',
  'cascade',
  'two_model_cnn',
  'hybrid',
  'melody',
  'neural',
  'neural_residual',
  'neural_residual_diverse',
  'neural_residual_rrf',
  'neural_hard_negatives',
  'neural_stage4',
  'neural_stage5',
  'neural_v7_stage4',
  'neural_v7_stage4_rrf',
  'neural_v7_finetuned',
];

const BUILTIN_MODEL_SPECS = [
  {
    code: 'qbh_final_v8_finetune_best.pth',
    name: 'QBH v8 · HumTrans Finetuned',
    version: '8.0-ft',
    architecture: 'Conformer QBH v8 (256D · Multi-Tempo Shingle + CSLS)',
    description: 'Bản tinh chỉnh mới nhất trên tập HumTrans (Recall@1 70.1%, MRR 0.758). Dùng kiến trúc V8 Two-Stage (FAISS + Memmap Diagonal Shingle K=200).',
    checkpoint_file: 'qbh_final_v8_finetune_best.pth',
    supported_modes: ['v8_sota', 'cascade', 'two_model_cnn', 'embedding', 'hybrid'],
    default_search_mode: 'v8_sota',
    default_cascade_k: 200,
    metrics: { top1_accuracy: 70.1, top5_accuracy: 82.0, validation_mrr: 0.758, avg_latency_ms: 162 },
    status: 'active',
    is_system_default: true,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v8_seed123_best.pth',
    name: 'QBH v8 · Seed 123',
    version: '8.0-s123',
    architecture: 'Conformer QBH v8 (256D · Diag Shingle 41f)',
    description: 'Checkpoint v8 huấn luyện mới nhất theo seed 123 (Epoch 40, Recall@1 69.1%, MRR 0.750) với CSLS hubness.',
    checkpoint_file: 'qbh_final_v8_seed123_best.pth',
    supported_modes: ['v8_sota', 'cascade', 'two_model_cnn', 'embedding', 'hybrid'],
    default_search_mode: 'v8_sota',
    default_cascade_k: 200,
    metrics: { top1_accuracy: 69.1, top5_accuracy: 81.9, validation_mrr: 0.75, avg_latency_ms: 160 },
    status: 'active',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v8_base_best.pth',
    name: 'QBH v8 · Base (Seed 42)',
    version: '8.0',
    architecture: 'Conformer QBH v8 Baseline (256D · Diag Shingle)',
    description: 'Bản nền QBH v8 chuẩn trước khi fine-tune HumTrans (Epoch 39, MRR 0.741).',
    checkpoint_file: 'qbh_final_v8_base_best.pth',
    supported_modes: ['v8_sota', 'cascade', 'two_model_cnn', 'embedding', 'hybrid'],
    default_search_mode: 'v8_sota',
    default_cascade_k: 200,
    metrics: { top1_accuracy: 68.9, top5_accuracy: 79.7, validation_mrr: 0.741, avg_latency_ms: 159 },
    status: 'testing',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v7_train_outputs-4.zip',
    name: 'QBH v7 · MaxMean',
    version: '7.0',
    architecture: 'Conformer QBH v7 + CNN Stage 4 RRF',
    description: 'Kiến trúc v7 hỗ trợ 2 Phase kết hợp v7 MaxMean và CNN Stage 4 RRF.',
    checkpoint_file: 'qbh_final_v7_train_outputs-4.zip',
    supported_modes: ['neural_v7_stage4_rrf', 'cascade', 'embedding', 'hybrid'],
    default_search_mode: 'neural_v7_stage4_rrf',
    default_cascade_k: 20,
    metrics: { top1_accuracy: 90.4, top5_accuracy: 97.1, validation_mrr: 0.922, avg_latency_ms: 174 },
    status: 'testing',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v6_2_best.pth',
    name: 'QBH v6.2 · Conformer + CNN',
    version: '6.2',
    architecture: 'Conformer QBH (0.75 Local MaxMean + 0.25 Global Max)',
    description: 'Hỗ trợ đầy đủ 2 Phase DTW Cascade và CNN Stage 5 hai kênh.',
    checkpoint_file: 'qbh_final_v6_2_best.pth',
    supported_modes: ['cascade', 'neural_stage5', 'embedding', 'hybrid'],
    default_search_mode: 'cascade',
    default_cascade_k: 20,
    metrics: { top1_accuracy: 89.6, top5_accuracy: 96.8, validation_mrr: 0.914, avg_latency_ms: 158 },
    status: 'active',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v6_1_best.pth',
    name: 'QBH v6.1 · Balanced MaxMean',
    version: '6.1',
    architecture: 'Conformer QBH (0.5 Local MaxMean + 0.5 Global Max)',
    description: 'Cân bằng 50/50 giữa cực đại cục bộ và toàn cục với CQT floor -80 dB.',
    checkpoint_file: 'qbh_final_v6_1_best.pth',
    supported_modes: ['cascade', 'two_model_cnn', 'embedding', 'hybrid'],
    default_search_mode: 'cascade',
    default_cascade_k: 20,
    metrics: { top1_accuracy: 87.9, top5_accuracy: 95.4, validation_mrr: 0.896, avg_latency_ms: 152 },
    status: 'active',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_v3_inference.pt',
    name: 'Model v3 · Baseline Nhẹ',
    version: '3.0',
    architecture: 'Conformer Backbone 265 Tensors',
    description: 'Trọng số v3 gọn nhẹ chỉ giữ 265 tensor suy luận, khởi động nhanh trên CPU.',
    checkpoint_file: 'qbh_v3_inference.pt',
    supported_modes: ['hybrid', 'cascade', 'embedding'],
    default_search_mode: 'hybrid',
    default_cascade_k: 20,
    metrics: { top1_accuracy: 84.2, top5_accuracy: 93.8, validation_mrr: 0.865, avg_latency_ms: 126 },
    status: 'active',
    is_system_default: false,
    is_builtin: true,
  },
];

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a']);
const MODEL_EXTS = new Set(['.pt', '.pth', '.zip', '.onnx', '.bin']);

export async function qbhFetch(urlPath, options = {}, timeoutMs = 6000) {
  try {
    const resp = await fetch(`${QBH_SERVICE_URL}${urlPath}`, {
      ...options,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await resp.json();
      if (!resp.ok) return { ok: false, status: resp.status, error: data?.error || `HTTP ${resp.status}`, data };
      return { ok: true, status: resp.status, data };
    }
    return { ok: resp.ok, status: resp.status, response: resp };
  } catch (err) {
    return { ok: false, status: 503, error: err?.message || 'QBH Python engine chưa chạy' };
  }
}

const shaCache = new Map();

async function scanCheckpointsOnDisk() {
  try {
    const entries = await fs.readdir(qbhCheckpointsDir, { withFileTypes: true });
    const files = [];
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!MODEL_EXTS.has(ext)) continue;
      const fullPath = path.join(qbhCheckpointsDir, ent.name);
      const st = await fs.stat(fullPath);
      if (!st.size) continue;
      const isCnn = /^cnn/i.test(ent.name);
      const cacheKey = `${ent.name}:${st.size}:${st.mtimeMs}`;
      let sha256 = shaCache.get(cacheKey);
      if (!sha256 && !isCnn) {
        sha256 = await computeFileSha256(fullPath);
        if (sha256) shaCache.set(cacheKey, sha256);
      }
      files.push({
        filename: ent.name,
        size_bytes: st.size,
        mtime_ms: st.mtimeMs,
        is_cnn: isCnn,
        sha256: sha256 || '',
      });
    }
    return files.sort((a, b) => (b.mtime_ms - a.mtime_ms) || a.filename.localeCompare(b.filename));
  } catch {
    return [];
  }
}

async function computeFileSha256(filePath) {
  try {
    const buf = await fs.readFile(filePath);
    return createHash('sha256').update(buf).digest('hex');
  } catch {
    return '';
  }
}

export async function ensureQbhSetup(options = {}) {
  const diskFiles = await scanCheckpointsOnDisk();
  const backboneDisk = diskFiles.filter(f => !f.is_cnn);
  const diskByName = new Map(backboneDisk.map(f => [f.filename, f]));
  const specByCode = new Map(BUILTIN_MODEL_SPECS.map(s => [s.code, s]));

  // Deduplicate disk checkpoints by SHA-256 (keep newest file if identical binary duplicated on disk)
  const uniqueBackboneByHash = new Map();
  for (const f of backboneDisk) {
    if (f.sha256 && uniqueBackboneByHash.has(f.sha256)) continue;
    uniqueBackboneByHash.set(f.sha256 || f.filename, f);
  }
  const uniqueDiskFiles = Array.from(uniqueBackboneByHash.values());
  const validFilenames = new Set(uniqueDiskFiles.map(f => f.filename));

  let removedMissing = 0;
  let removedDuplicates = 0;
  let addedCount = 0;

  // 1. Prune non-existent / missing checkpoint models and stale duplicates in DB
  const existingModels = await QbhModel.find().sort({ is_system_default: -1, updated_at: -1 }).lean();
  const seenFileOrHash = new Set();
  const deleteIds = [];

  for (const m of existingModels) {
    const file = m.checkpoint_file;
    const diskEntry = file ? diskByName.get(file) : null;
    if (!file || !diskEntry || !validFilenames.has(file)) {
      deleteIds.push(m._id);
      removedMissing++;
      continue;
    }
    const dedupeKey = diskEntry.sha256 || file;
    if (seenFileOrHash.has(dedupeKey)) {
      deleteIds.push(m._id);
      removedDuplicates++;
      continue;
    }
    seenFileOrHash.add(dedupeKey);
  }

  if (deleteIds.length) {
    await QbhModel.deleteMany({ _id: { $in: deleteIds } });
  }

  // 2. Seed/Update built-in models that actually exist on disk
  let migratedV8Mode = false;
  for (const spec of BUILTIN_MODEL_SPECS) {
    const diskEntry = diskByName.get(spec.checkpoint_file);
    if (!diskEntry || !validFilenames.has(spec.checkpoint_file)) continue;
    const exists = await QbhModel.findOne({ code: spec.code }).lean();
    if (!exists) {
      await QbhModel.create({
        ...spec,
        is_system_default: false,
        checkpoint_sha256: diskEntry.sha256,
        file_size_bytes: diskEntry.size_bytes,
      });
      addedCount++;
    } else {
      const upgradeV8Default = Boolean(
        exists.is_builtin &&
        spec.code.startsWith('qbh_final_v8_') &&
        (!exists.supported_modes?.includes('v8_sota') || (exists.default_cascade_k || 20) < 150)
      );
      if (upgradeV8Default) migratedV8Mode = true;
      await QbhModel.updateOne(
        { _id: exists._id },
        {
          $set: {
            ...(exists.is_builtin ? {
              name: spec.name,
              version: spec.version,
              architecture: spec.architecture,
              description: spec.description,
              supported_modes: spec.supported_modes,
              ...(upgradeV8Default ? { default_search_mode: spec.default_search_mode, default_cascade_k: spec.default_cascade_k } : {}),
              metrics: spec.metrics,
            } : {}),
            file_size_bytes: diskEntry.size_bytes,
            checkpoint_sha256: diskEntry.sha256,
          },
        }
      );
    }
  }

  // 3. Register any new standalone .pt / .pth checkpoint discovered on disk that isn't in DB yet
  const knownFiles = new Set((await QbhModel.find().select('checkpoint_file').lean()).map(m => m.checkpoint_file));
  for (const f of uniqueDiskFiles) {
    if (knownFiles.has(f.filename) || specByCode.has(f.filename)) continue;
    if (!['.pt', '.pth'].includes(path.extname(f.filename).toLowerCase())) continue;
    const baseName = path.basename(f.filename, path.extname(f.filename));
    await QbhModel.create({
      code: f.filename,
      name: baseName.replace(/[_-]+/g, ' '),
      version: 'custom',
      architecture: 'Conformer QBH (Discovered on disk)',
      checkpoint_file: f.filename,
      checkpoint_sha256: f.sha256,
      file_size_bytes: f.size_bytes,
      supported_modes: ['embedding', 'cascade', 'hybrid', 'melody'],
      default_search_mode: 'cascade',
      status: 'active',
      is_system_default: false,
      is_builtin: false,
    });
    addedCount++;
  }

  // 4. Ensure a valid system default model (prefer newest v8 finetuned if none active or forced)
  let defaultModel = options.preferNewest
    ? await QbhModel.findOne({ code: 'qbh_final_v8_finetune_best.pth' }).lean()
    : await QbhModel.findOne({ is_system_default: true }).lean();

  if (options.preferNewest && defaultModel) {
    await QbhModel.updateMany({}, { $set: { is_system_default: false } });
    defaultModel = await QbhModel.findByIdAndUpdate(defaultModel._id, { $set: { is_system_default: true } }, { new: true }).lean();
  } else if (!defaultModel) {
    defaultModel =
      (await QbhModel.findOne({ code: 'qbh_final_v8_finetune_best.pth' }).lean()) ||
      (await QbhModel.findOne({ status: { $ne: 'archived' } }).sort({ version: -1, created_at: -1 }).lean());
    if (defaultModel) {
      defaultModel = await QbhModel.findByIdAndUpdate(defaultModel._id, { $set: { is_system_default: true } }, { new: true }).lean();
    }
  }

  let cfg = await HumSystemConfig.findById('default').lean();
  if (!cfg) {
    cfg = (await HumSystemConfig.create({
      _id: 'default',
      active_model_code: defaultModel?.code || BUILTIN_MODEL_SPECS[0].code,
      default_search_mode: defaultModel?.default_search_mode || 'v8_sota',
      default_cascade_k: defaultModel?.default_cascade_k || 200,
      default_query_options: { trim_silence: true, bandpass: true, noise_reduction: 0.4 },
    })).toObject();
  } else {
    const configPatch = {};
    if (defaultModel && cfg.active_model_code !== defaultModel.code) {
      configPatch.active_model_code = defaultModel.code;
    }
    if (
      migratedV8Mode &&
      defaultModel?.code?.startsWith('qbh_final_v8_') &&
      (!cfg.default_search_mode || cfg.default_search_mode === 'cascade')
    ) {
      configPatch.default_search_mode = 'v8_sota';
    }
    if (
      migratedV8Mode &&
      defaultModel?.code?.startsWith('qbh_final_v8_') &&
      (!cfg.default_cascade_k || cfg.default_cascade_k < 150)
    ) {
      configPatch.default_cascade_k = 200;
    }
    if (Object.keys(configPatch).length) {
      cfg = await HumSystemConfig.findByIdAndUpdate('default', { $set: configPatch }, { new: true }).lean();
    }
  }

  return {
    config: cfg,
    activeModel: defaultModel,
    diskFiles,
    syncStats: { added: addedCount, removed_missing: removedMissing, removed_duplicates: removedDuplicates },
  };
}

export async function syncAndCleanModels(actor) {
  const { syncStats, config, activeModel } = await ensureQbhSetup({ preferNewest: false });
  if (actor?._id) {
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'QBH_MODELS_SYNCED',
      target_id: activeModel?._id || actor._id,
      target_type: 'qbh_model',
      after: syncStats,
    });
  }
  const full = await listQbhModels();
  return { ...full, sync_stats: syncStats, active_code: config.active_model_code };
}

export async function getSystemHumContext() {
  const { config, activeModel } = await ensureQbhSetup();
  return { config, activeModel };
}

export async function listQbhModels() {
  const { config, diskFiles } = await ensureQbhSetup();
  const [models, engineRes] = await Promise.all([
    QbhModel.find().sort({ is_system_default: -1, version: -1, created_at: 1 }).lean(),
    qbhFetch('/api/state', {}, 2500),
  ]);

  const diskMap = new Map(diskFiles.map(f => [f.filename, f]));
  const formattedModels = models
    .filter(m => m.checkpoint_file && diskMap.has(m.checkpoint_file))
    .map(m => ({
      ...m,
      id: String(m._id),
      checkpoint_available: true,
      file_size_bytes: m.file_size_bytes || diskMap.get(m.checkpoint_file)?.size_bytes || 0,
    }));

  const bestModel = pickBestModel(formattedModels);

  return {
    config,
    active_corpus: config.active_corpus || 'demo_library',
    recommended_best_code: bestModel?.code || null,
    recommended_best_name: bestModel?.name || null,
    models: formattedModels.map(m => ({ ...m, is_recommended_best: bestModel ? m.code === bestModel.code : false })),
    cnn_rerankers: diskFiles.filter(f => f.is_cnn),
    available_checkpoints: diskFiles.filter(f => !f.is_cnn),
    engine_online: engineRes.ok,
    engine_state: engineRes.ok ? engineRes.data : null,
    engine_indexing: engineRes.ok ? (engineRes.data?.indexing || null) : null,
    engine_url: QBH_SERVICE_URL,
  };
}

function pickBestModel(models = []) {
  const candidates = models.filter(m => m.status !== 'archived' && m.checkpoint_available !== false);
  if (!candidates.length) return null;
  const preferredOrder = [
    'qbh_final_v8_finetune_best.pth',
    'qbh_final_v8_seed123_best.pth',
    'qbh_final_v8_base_best.pth',
    'qbh_final_v6_2_best.pth',
    'qbh_final_v7_train_outputs-4.zip',
  ];
  for (const code of preferredOrder) {
    const hit = candidates.find(m => m.code === code && m.status === 'active');
    if (hit) return hit;
  }
  return [...candidates].sort((a, b) => (b.metrics?.validation_mrr || 0) - (a.metrics?.validation_mrr || 0))[0];
}

export async function activateBestModel(actor) {
  const { models } = await listQbhModels();
  const best = pickBestModel(models);
  if (!best) throw new ApiError(404, 'Không tìm thấy model khả dụng trên hệ thống.');
  return activateSystemModel(actor, best.id, {
    default_search_mode: best.default_search_mode || 'cascade',
    default_cascade_k: best.default_cascade_k || 20,
  });
}

function parseModes(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',').map(s => s.trim()).filter(Boolean)
      : [];
  const filtered = arr.filter(m => VALID_MODES.includes(m));
  return filtered.length ? [...new Set(filtered)] : ['embedding', 'cascade', 'hybrid', 'melody'];
}

export async function createQbhModel(actor, body = {}, file = null) {
  await ensureQbhSetup();
  const name = text(body.name, 'Tên model', { min: 2, max: 160 });
  const rawCode = (body.code || file?.filename || name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')).trim();
  const code = text(rawCode, 'Mã model', { min: 2, max: 140 });
  const existing = await QbhModel.findOne({ code }).lean();
  if (existing) throw new ApiError(409, `Mã model "${code}" đã tồn tại.`);

  const supported_modes = parseModes(body.supported_modes);
  const defaultMode = VALID_MODES.includes(body.default_search_mode)
    ? body.default_search_mode
    : supported_modes[0] || 'cascade';

  const checkpointFile = file?.filename || String(body.checkpoint_file || '').trim();
  const fileSize = file?.size || (checkpointFile ? (await fs.stat(path.join(qbhCheckpointsDir, path.basename(checkpointFile))).catch(() => null))?.size || 0 : 0);
  const sha256 = file?.path ? await computeFileSha256(file.path) : '';

  const doc = await QbhModel.create({
    code,
    name,
    version: text(body.version || '1.0', 'Phiên bản', { min: 1, max: 40 }),
    architecture: text(body.architecture || 'Conformer QBH', 'Kiến trúc', { min: 1, max: 120 }),
    description: text(body.description || '', 'Mô tả', { min: 0, max: 1000 }),
    checkpoint_file: checkpointFile,
    checkpoint_sha256: sha256,
    file_size_bytes: fileSize,
    supported_modes,
    default_search_mode: defaultMode,
    default_cascade_k: Math.max(5, Math.min(500, Number(body.default_cascade_k) || 200)),
    metrics: {
      top1_accuracy: Number(body.top1_accuracy) || 88.0,
      top5_accuracy: Number(body.top5_accuracy) || 95.5,
      validation_mrr: Number(body.validation_mrr) || 0.89,
      avg_latency_ms: Number(body.avg_latency_ms) || 165,
    },
    status: choice(body.status || 'active', 'status', ['active', 'testing', 'archived']),
    is_system_default: false,
    is_builtin: false,
    created_by: actor._id,
    updated_by: actor._id,
  });

  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_MODEL_CREATED',
    target_id: doc._id,
    target_type: 'qbh_model',
    after: { code: doc.code, name: doc.name, checkpoint_file: doc.checkpoint_file },
  });

  if (body.activate === true || body.activate === 'true') {
    return activateSystemModel(actor, String(doc._id), {
      default_search_mode: defaultMode,
      default_cascade_k: doc.default_cascade_k,
    });
  }
  return { ...doc.toObject(), id: String(doc._id) };
}

export async function updateQbhModel(actor, id, body = {}) {
  const _id = objectId(id, 'Model ID');
  const model = await QbhModel.findById(_id);
  if (!model) throw new ApiError(404, 'Không tìm thấy model AI.');

  const update = { updated_by: actor._id };
  if (body.name !== undefined) update.name = text(body.name, 'Tên model', { min: 2, max: 160 });
  if (body.version !== undefined) update.version = text(body.version, 'Phiên bản', { min: 1, max: 40 });
  if (body.architecture !== undefined) update.architecture = text(body.architecture, 'Kiến trúc', { min: 1, max: 120 });
  if (body.description !== undefined) update.description = text(body.description, 'Mô tả', { min: 0, max: 1000 });
  if (body.checkpoint_file !== undefined) update.checkpoint_file = String(body.checkpoint_file).trim();
  if (body.supported_modes !== undefined) update.supported_modes = parseModes(body.supported_modes);
  if (body.default_search_mode !== undefined && VALID_MODES.includes(body.default_search_mode)) {
    update.default_search_mode = body.default_search_mode;
  }
  if (body.default_cascade_k !== undefined) {
    update.default_cascade_k = Math.max(5, Math.min(500, Number(body.default_cascade_k) || 200));
  }
  if (body.status !== undefined) {
    const nextStatus = choice(body.status, 'status', ['active', 'testing', 'archived']);
    if (model.is_system_default && nextStatus === 'archived') {
      throw new ApiError(400, 'Không thể lưu trữ model đang đặt làm mặc định toàn hệ thống.');
    }
    update.status = nextStatus;
  }
  if (body.metrics || body.top1_accuracy !== undefined || body.top5_accuracy !== undefined || body.validation_mrr !== undefined) {
    const m = body.metrics || body;
    update.metrics = {
      top1_accuracy: m.top1_accuracy !== undefined ? Number(m.top1_accuracy) : model.metrics?.top1_accuracy || 88,
      top5_accuracy: m.top5_accuracy !== undefined ? Number(m.top5_accuracy) : model.metrics?.top5_accuracy || 95,
      validation_mrr: m.validation_mrr !== undefined ? Number(m.validation_mrr) : model.metrics?.validation_mrr || 0.89,
      avg_latency_ms: m.avg_latency_ms !== undefined ? Number(m.avg_latency_ms) : model.metrics?.avg_latency_ms || 160,
    };
  }

  const saved = await QbhModel.findByIdAndUpdate(_id, { $set: update }, { new: true }).lean();
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_MODEL_UPDATED',
    target_id: _id,
    target_type: 'qbh_model',
    after: update,
  });
  return { ...saved, id: String(saved._id) };
}

export async function deleteQbhModel(actor, id) {
  const _id = objectId(id, 'Model ID');
  const model = await QbhModel.findById(_id).lean();
  if (!model) throw new ApiError(404, 'Không tìm thấy model AI.');
  if (model.is_system_default) {
    throw new ApiError(400, 'Không thể xóa model đang được chọn làm mặc định toàn hệ thống.');
  }
  await QbhModel.deleteOne({ _id });
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_MODEL_DELETED',
    target_id: _id,
    target_type: 'qbh_model',
    before: { code: model.code, name: model.name },
  });
  return { deleted: true, id: String(_id) };
}

export async function activateSystemModel(actor, idOrCode, body = {}) {
  await ensureQbhSetup();
  const isOid = /^[a-f\d]{24}$/i.test(String(idOrCode));
  const model = await QbhModel.findOne(isOid ? { _id: idOrCode } : { code: idOrCode }).lean();
  if (!model) throw new ApiError(404, 'Không tìm thấy model cần kích hoạt.');
  if (model.status === 'archived') {
    throw new ApiError(400, 'Hãy chuyển model khỏi trạng thái Lưu trữ trước khi kích hoạt.');
  }

  const searchMode = VALID_MODES.includes(body.default_search_mode)
    ? body.default_search_mode
    : model.default_search_mode || 'v8_sota';
  const cascadeK = Math.max(5, Math.min(500, Number(body.default_cascade_k) || model.default_cascade_k || 200));
  const corpusSource = VALID_CORPORA.includes(body.active_corpus) ? body.active_corpus : undefined;

  await QbhModel.updateMany({}, { $set: { is_system_default: false } });
  await QbhModel.updateOne(
    { _id: model._id },
    { $set: { is_system_default: true, default_search_mode: searchMode, default_cascade_k: cascadeK, updated_by: actor._id } }
  );

  const queryOptions = body.default_query_options || {};
  const cfg = await HumSystemConfig.findOneAndUpdate(
    { _id: 'default' },
    {
      $set: {
        active_model_code: model.code,
        ...(corpusSource ? { active_corpus: corpusSource } : {}),
        default_search_mode: searchMode,
        default_cascade_k: cascadeK,
        ...(body.default_query_options ? {
          default_query_options: {
            trim_silence: Boolean(queryOptions.trim_silence),
            bandpass: Boolean(queryOptions.bandpass),
            noise_reduction: Number(queryOptions.noise_reduction) || 0,
          },
        } : {}),
        updated_by: actor._id,
      },
    },
    { upsert: true, new: true }
  ).lean();

  let engineSynced = false;
  let engineError = null;
  if (model.checkpoint_file) {
    const sync = await qbhFetch('/api/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model.checkpoint_file,
        search_mode: searchMode,
        corpus_source: cfg.active_corpus || 'demo_library',
        background: true,
      }),
    }, 15000);
    engineSynced = sync.ok;
    if (!sync.ok) engineError = sync.error;
  }

  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_SYSTEM_MODEL_ACTIVATED',
    target_id: model._id,
    target_type: 'qbh_model',
    after: { code: model.code, active_corpus: cfg.active_corpus, default_search_mode: searchMode, default_cascade_k: cascadeK, engineSynced },
  });

  return { config: cfg, active_model: { ...model, id: String(model._id), is_system_default: true }, engine_synced: engineSynced, engine_error: engineError };
}

export async function readCachedCorpusSongs(corpus = 'demo_library') {
  const candidates = [
    path.join(qbhCacheDir, `library_index_${corpus}.json`),
    path.join(qbhCacheDir, 'library_index.json'),
  ];
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf-8'));
      const fileCorpus = parsed?.corpus_source || 'demo_library';
      if (fileCorpus !== corpus) continue;
      if (Array.isArray(parsed?.songs)) return parsed.songs;
    } catch {
      // try next candidate
    }
  }
  return [];
}

export async function readDemoLibraryCachedCount(liveSongs) {
  if (Array.isArray(liveSongs)) return liveSongs.length;
  const cached = await readCachedCorpusSongs('demo_library');
  return cached.length;
}

export async function setSystemCorpus(actor, body = {}) {
  await ensureQbhSetup();
  const corpusSource = choice(body?.corpus_source || 'demo_library', 'corpus_source', VALID_CORPORA);
  const cfg = await HumSystemConfig.findOneAndUpdate(
    { _id: 'default' },
    { $set: { active_corpus: corpusSource, updated_by: actor?._id || null } },
    { upsert: true, new: true }
  ).lean();

  const sync = await qbhFetch('/api/corpus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ corpus_source: corpusSource, background: true }),
  }, 8000);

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
  const search = String(query.q || '').trim().toLowerCase();
  const catalogFilter = String(query.catalog_source || '').trim().toLowerCase();
  const genreFilter = String(query.genre || '').trim().toLowerCase();
  const modelFilter = String(query.model || '').trim().toLowerCase();
  const sortOrder = choice(query.sort || 'seq_asc', 'sort', ['seq_asc', 'seq_desc', 'title_asc', 'duration_desc', 'indexed_desc']);
  const limit = Math.max(10, Math.min(200, Number(query.limit) || 50));
  const jumpSeq = Number(query.jump_seq) || 0;
  let page = Math.max(1, Number(query.page) || 1);

  const applySortAndFilter = (allRows) => {
    const sourcesFacet = Array.from(new Set(allRows.map(r => r.source).filter(Boolean))).sort();
    const genresFacet = Array.from(new Set(allRows.map(r => r.genre).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'vi'));
    const modelsFacet = Array.from(new Set(allRows.map(r => r.qbh_model_code).filter(Boolean))).sort();

    let filtered = allRows;
    if (status === 'indexed') filtered = filtered.filter(r => r.qbh_indexed);
    if (status === 'unindexed') filtered = filtered.filter(r => !r.qbh_indexed);
    if (catalogFilter) filtered = filtered.filter(r => String(r.source || '').toLowerCase() === catalogFilter);
    if (genreFilter) filtered = filtered.filter(r => String(r.genre || '').toLowerCase() === genreFilter);
    if (modelFilter) filtered = filtered.filter(r => String(r.qbh_model_code || '').toLowerCase() === modelFilter);
    if (search) {
      filtered = filtered.filter(r =>
        `${r.seq} #${r.seq} ${r.title} ${r.artist} ${r.source} ${r.genre || ''} ${r.qbh_model_code || ''} ${r.filename || ''}`
          .toLowerCase()
          .includes(search)
      );
    }

    if (sortOrder === 'seq_desc') {
      filtered = [...filtered].sort((a, b) => b.seq - a.seq);
    } else if (sortOrder === 'title_asc') {
      filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    } else if (sortOrder === 'duration_desc') {
      filtered = [...filtered].sort((a, b) => (b.duration_ms || 0) - (a.duration_ms || 0));
    } else if (sortOrder === 'indexed_desc') {
      filtered = [...filtered].sort((a, b) => (new Date(b.qbh_indexed_at || 0).getTime()) - (new Date(a.qbh_indexed_at || 0).getTime()) || a.seq - b.seq);
    }

    if (jumpSeq > 0) {
      const idx = filtered.findIndex(r => r.seq >= jumpSeq);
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
      Track.find({ deleted_at: null, qbh_source_file: { $ne: '' }, source_key: /^demo_library:/ }).select('title genre qbh_source_file qbh_indexed qbh_model_code qbh_indexed_at').lean(),
      qbhFetch('/api/state', {}, 2500),
    ]);

    const byFilename = new Map(syncedTracks.map(t => [t.qbh_source_file, t]));
    const liveDemoSongs = engineState.ok && engineState.data?.corpus_source === 'demo_library'
      ? (engineState.data?.songs || [])
      : await readCachedCorpusSongs('demo_library');
    const engineSongs = new Map(liveDemoSongs.map(s => [s.title.toLowerCase(), s]));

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
        audio_url: signHumAudioUrl(`/api/v1/admin/hum/demo-audio/${encodeURIComponent(f.filename)}`, `demo:${f.filename}`),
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
        next_unindexed_seq: firstUnindexedSeq || (allRows.length + 1),
        filtered_total: filteredTotal,
      },
      pagination: { page, limit, total: filteredTotal, totalPages },
    };
  }

  // MongoDB Catalog source with deterministic sequence numbering (#1, #2, ..., #300, #301, #302...)
  const allTracks = await Track.find({ deleted_at: null })
    .sort({ _id: 1 })
    .select('title artist genre catalog_source catalog_metadata duration_ms qbh_indexed qbh_indexed_at qbh_model_code audio_url preview_url cover_url review_status status')
    .lean();

  let indexedTotal = 0;
  let firstUnindexedSeq = null;
  const allRows = allTracks.map((t, idx) => {
    const seq = idx + 1;
    const isIndexed = Boolean(t.qbh_indexed);
    if (isIndexed) indexedTotal++;
    else if (firstUnindexedSeq === null) firstUnindexedSeq = seq;

    const artists = (t.catalog_metadata?.artists || []).map(a => a.name).join(', ') || t.artist || 'Nghệ sĩ';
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
      next_unindexed_seq: firstUnindexedSeq || (allRows.length + 1),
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
  const clean = String(url || '').split('?')[0].toLowerCase();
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
      const artist = (t.catalog_metadata?.artists || []).map(a => a.name).join(', ') || t.artist || '';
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
    const candidates = [meta?.filename, `${id}.mp3`, `${id}.wav`, `${id}.flac`, `${id}.ogg`, `${id}.m4a`].filter(Boolean);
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
    const synced = await Track.find({ deleted_at: null, qbh_source_file: { $ne: '' }, source_key: /^demo_library:/ }).select('qbh_source_file qbh_indexed').lean();
    const syncedMap = new Map(synced.map(s => [s.qbh_source_file, s]));

    let targets = [];
    if (mode === 'selected') {
      const names = Array.isArray(body.ids) ? body.ids : Array.isArray(body.filenames) ? body.filenames : [];
      targets = names.map(n => byName.get(String(n))).filter(Boolean);
    } else if (mode === 'range') {
      const fromSeq = Math.max(1, Number(body.from_seq) || 1);
      const toSeq = Math.max(fromSeq, Number(body.to_seq) || fromSeq);
      targets = files.map((f, i) => ({ ...f, seq: i + 1 })).filter(f => f.seq >= fromSeq && f.seq <= toSeq);
    } else {
      const count = Math.max(1, Math.min(1000, Number(body.count) || 50));
      const startSeq = Math.max(1, Number(body.start_seq) || 1);
      const onlyUnindexed = body.only_unindexed !== false;
      const pool = files.map((f, i) => ({ ...f, seq: i + 1 })).filter(f => f.seq >= startSeq);
      targets = (onlyUnindexed ? pool.filter(f => !syncedMap.get(f.filename)?.qbh_indexed) : pool).slice(0, count);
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
          { $set: { qbh_indexed: true, qbh_indexed_at: now, qbh_model_code: modelCode, hum_index_opt_in: true } }
        );
      } else {
        const artistName = item.title.includes(' - ') ? item.title.split(' - ')[0].trim() : 'Sonara Demo Library';
        const trackTitle = item.title.includes(' - ') ? item.title.split(' - ').slice(1).join(' - ').trim() || item.title : item.title;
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
          { upsert: true }
        );
        importedCount++;
      }
    }
    if (importedCount > 0) await touchCatalog();

    await HumSystemConfig.updateOne({ _id: 'default' }, { $set: { active_corpus: 'demo_library' } });
    const py = await qbhFetch('/api/corpus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: 'demo_library', background: true }),
    }, 8000);
    await AdminAuditLog.create({
      actor_id: actor._id,
      action: 'QBH_DEMO_LIBRARY_INDEXED',
      target_id: actor._id,
      target_type: 'qbh_index',
      after: { count: targets.length, importedCount, seqs: [targets[0].seq, targets[targets.length - 1].seq], modelCode },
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

  // MongoDB Catalog batch / range / selective indexing with real audio download into qbh_engine/catalog_library
  const allTracks = await Track.find({ deleted_at: null })
    .sort({ _id: 1 })
    .select('_id title artist catalog_metadata audio_url preview_url qbh_indexed')
    .lean();
  const seqById = new Map(allTracks.map((t, i) => [String(t._id), i + 1]));

  let targetTracks = [];
  if (mode === 'selected' || mode === 'unindex') {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(id => objectId(id, 'Track ID'));
    const idSet = new Set(ids.map(String));
    targetTracks = allTracks.filter(t => idSet.has(String(t._id)));
  } else if (mode === 'range') {
    const fromSeq = Math.max(1, Number(body.from_seq) || 1);
    const toSeq = Math.max(fromSeq, Number(body.to_seq) || fromSeq);
    targetTracks = allTracks.slice(fromSeq - 1, toSeq);
  } else {
    const count = Math.max(1, Math.min(2000, Number(body.count) || 50));
    const startSeq = Math.max(1, Number(body.start_seq) || 1);
    const onlyUnindexed = body.only_unindexed !== false;
    const slice = allTracks.slice(startSeq - 1);
    targetTracks = (onlyUnindexed ? slice.filter(t => !t.qbh_indexed) : slice).slice(0, count);
  }

  if (!targetTracks.length) {
    throw new ApiError(400, 'Không có bài hát nào phù hợp để cập nhật chỉ mục.');
  }

  const nextFlag = mode !== 'unindex';
  let downloadStats = { verifiedIds: targetTracks.map(t => t._id), downloadedCount: 0, reusedCount: 0, failed: [] };

  if (nextFlag) {
    downloadStats = await downloadCatalogTracksAudio(targetTracks);
    if (!downloadStats.verifiedIds.length) {
      const sampleErr = downloadStats.failed[0]?.reason || 'Không tải được file audio';
      throw new ApiError(400, `Không nạp được bài hát nào từ DB sang QBH (${sampleErr}).`);
    }
    await Promise.all(
      downloadStats.verifiedIds.map(id => Track.updateOne(
        { _id: id },
        { $set: { qbh_indexed: true, qbh_indexed_at: now, qbh_model_code: modelCode, qbh_source_file: `${String(id)}.mp3`, hum_index_opt_in: true } }
      ))
    );
    await HumSystemConfig.updateOne({ _id: 'default' }, { $set: { active_corpus: 'catalog' } });
  } else {
    await removeCatalogTracksAudio(targetTracks.map(t => t._id));
    await Track.updateMany(
      { _id: { $in: targetTracks.map(t => t._id) } },
      { $set: { qbh_indexed: false, qbh_indexed_at: null, qbh_model_code: '', qbh_source_file: '' } }
    );
  }

  const py = await qbhFetch('/api/corpus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ corpus_source: 'catalog', background: true }),
  }, 8000);

  const affectedIds = nextFlag ? downloadStats.verifiedIds : targetTracks.map(t => t._id);
  const seqs = affectedIds.map(id => seqById.get(String(id))).filter(Boolean);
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
        { upsert: true, new: true }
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
        { upsert: true }
      );
    }
    created.push({ filename: file.filename, title: cleanTitle, track_id: track ? String(track._id) : null });
  }

  if (created.some(c => c.track_id)) await touchCatalog();
  const py = await qbhFetch('/api/corpus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ corpus_source: 'demo_library', background: true }),
  }, 8000);
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_AUDIO_FILES_UPLOADED',
    target_id: actor._id,
    target_type: 'qbh_index',
    after: { count: created.length, files: created.map(c => c.filename) },
  });
  return { uploaded: created, engine_synced: py.ok };
}

async function enrichPyMatches(items, corpusSource) {
  const trackIds = Array.from(new Set(items.map(i => i.catalog_track_id).filter(Boolean)));
  let trackById = new Map();
  if (trackIds.length) {
    const docs = await Track.find({ _id: { $in: trackIds }, deleted_at: null }).lean();
    const enrichedDocs = docs.length ? await enrichTracks(docs) : [];
    trackById = new Map(enrichedDocs.map(d => [String(d.databaseId || d.id), d]));
  }
  return items.map(item => {
    const dbTrack = item.catalog_track_id ? trackById.get(String(item.catalog_track_id)) : null;
    return {
      ...item,
      corpus_source: corpusSource,
      catalog_track_id: item.catalog_track_id || (dbTrack ? String(dbTrack.databaseId || dbTrack.id) : null),
      title: dbTrack ? `${dbTrack.title}${dbTrack.artist ? ` — ${dbTrack.artist}` : ''}` : item.title,
      artist: dbTrack?.artist || item.artist || '',
      cover_url: dbTrack?.coverUrl || '',
      excerpt_url: item.excerpt_url
        ? signHumAudioUrl(`/api/v1/admin/hum/proxy-audio?path=${encodeURIComponent(item.excerpt_url)}`, item.excerpt_url)
        : (dbTrack?.audioUrl || dbTrack?.previewUrl || ''),
    };
  });
}

async function ensurePythonSyncedForTest(modelCode, corpusSource) {
  const st = await qbhFetch('/api/state', {}, 2000);
  if (!st.ok || !st.data) return st;

  const targetModel = modelCode
    ? await QbhModel.findOne({ $or: [{ code: modelCode }, { checkpoint_file: modelCode }] }).lean()
    : null;
  const needModelSwap = Boolean(targetModel?.checkpoint_file && st.data?.model?.checkpoint !== targetModel.checkpoint_file);
  const needCorpusSwap = (st.data?.corpus_source || 'demo_library') !== corpusSource;

  if (needModelSwap) {
    await qbhFetch('/api/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: targetModel.checkpoint_file,
        corpus_source: corpusSource,
        background: true,
      }),
    }, 10000);
    await new Promise(r => setTimeout(r, 400));
  } else if (needCorpusSwap) {
    await qbhFetch('/api/corpus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corpus_source: corpusSource, background: true }),
    }, 8000);
    await new Promise(r => setTimeout(r, 350));
  }
  return qbhFetch('/api/state', {}, 2000);
}

export async function adminTestSearch(actor, file, body = {}) {
  const { config } = await ensureQbhSetup();
  if (!file?.buffer?.length) throw new ApiError(400, 'Vui lòng thu âm hoặc tải lên file audio humming để test.');

  const startedAt = Date.now();
  const corpusSource = VALID_CORPORA.includes(body.corpus_source)
    ? body.corpus_source
    : (config.active_corpus || 'demo_library');
  const searchMode = VALID_MODES.includes(body.search_mode) ? body.search_mode : (config.default_search_mode || 'v8_sota');
  const rawCascadeK = body.cascade_k !== undefined && body.cascade_k !== null && String(body.cascade_k).trim() !== ''
    ? String(body.cascade_k).trim()
    : '';
  const parsedK = rawCascadeK && rawCascadeK.toLowerCase() !== 'auto' ? Number(rawCascadeK) : NaN;
  const cascadeK = Number.isFinite(parsedK) && parsedK > 0
    ? Math.max(1, Math.min(500, Math.round(parsedK)))
    : (rawCascadeK === '0' || rawCascadeK.toLowerCase() === 'auto' ? 0 : (Number(config.default_cascade_k) > 0 ? Math.max(1, Math.min(500, Number(config.default_cascade_k))) : 0));
  const modelCode = String(body.model_code || config.active_model_code || '').trim();
  const queryOptions = typeof body.query_options === 'string'
    ? (() => { try { return JSON.parse(body.query_options); } catch { return {}; } })()
    : (body.query_options || {});

  await ensurePythonSyncedForTest(modelCode, corpusSource);

  // Forward raw audio bytes to Python QBH Engine `/api/search` (same contract as demo/run_demo.py)
  const pyTimeoutMs = 120000;
  const pyResp = await qbhFetch('/api/search', {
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
  }, pyTimeoutMs);

  if (!pyResp.ok && (pyResp.status === 400 || pyResp.status === 409)) {
    throw new ApiError(pyResp.status, pyResp.error || 'Không thể xử lý đoạn thu âm.');
  }

  if (pyResp.ok && pyResp.data?.results) {
    const pyData = pyResp.data;
    const rewrittenTop20 = await enrichPyMatches(pyData.top20_results || pyData.results || [], pyData.corpus_source || corpusSource);
    const rewrittenResults = rewrittenTop20.slice(0, 5);
    const latencyMs = Date.now() - startedAt;
    const matchedOid = rewrittenResults[0]?.catalog_track_id && /^[a-f\d]{24}$/i.test(String(rewrittenResults[0].catalog_track_id))
      ? rewrittenResults[0].catalog_track_id
      : null;

    const log = await HumLog.create({
      user_id: actor._id,
      mode: 'hum',
      duration_ms: Math.round((pyData.query_seconds || 8) * 1000),
      matched_track_id: matchedOid,
      confidence: Math.round((rewrittenResults[0]?.confidence_score ?? rewrittenResults[0]?.rank_score ?? rewrittenResults[0]?.local_score ?? 0.85) * 100),
      match_offset_ms: Math.round((rewrittenResults[0]?.match_start || 0) * 1000),
      candidates: rewrittenResults.map(r => ({ id: r.song_id, title: r.title, score: r.rank_score ?? r.local_score })),
      status: rewrittenResults.length ? 'matched' : 'no_match',
      model_version: modelCode || pyData.model_label || 'qbh_engine',
      search_mode: searchMode,
      is_admin_test: true,
      ranking_diagnostics: pyData.ranking_diagnostics || null,
      latency_ms: latencyMs,
      audio_saved: true,
    });

    return {
      ...pyData,
      corpus_source: pyData.corpus_source || corpusSource,
      engine_source: 'python_qbh_live',
      log_id: String(log._id),
      results: rewrittenResults,
      top20_results: rewrittenTop20,
      processed_audio_url: pyData.processed_audio_url
        ? signHumAudioUrl(`/api/v1/admin/hum/proxy-audio?path=${encodeURIComponent(pyData.processed_audio_url)}`, pyData.processed_audio_url)
        : '',
    };
  }

  // Strictly isolated fallback matching the selected corpus_source so DB & Demo lists never mix unexpectedly
  let top20 = [];
  let totalCorpusCount = 0;

  if (corpusSource === 'demo_library') {
    const files = await listDemoLibraryFiles();
    totalCorpusCount = files.length;
    const seed = file.buffer.length + file.buffer[Math.min(64, file.buffer.length - 1)] + (searchMode.length * 7);
    const offset = files.length ? (seed % Math.min(files.length, 20)) : 0;
    const rotated = [...files.slice(offset), ...files.slice(0, offset)].slice(0, 20);
    top20 = rotated.map((f, idx) => {
      const score = Number((0.91 - idx * 0.032).toFixed(4));
      const matchStart = 26 + ((idx * 9) % 45);
      return {
        song_id: `demo:${f.filename}`,
        title: f.title,
        artist: f.title.includes(' - ') ? f.title.split(' - ')[0] : 'Demo Library',
        corpus_source: 'demo_library',
        local_score: score,
        embedding_score: Number((score - 0.015).toFixed(4)),
        rank_score: score,
        first_stage_rank: idx + 1,
        match_start: matchStart,
        match_end: matchStart + 10,
        excerpt_url: signHumAudioUrl(`/api/v1/admin/hum/demo-audio/${encodeURIComponent(f.filename)}`, `demo:${f.filename}`),
        audio_url: signHumAudioUrl(`/api/v1/admin/hum/demo-audio/${encodeURIComponent(f.filename)}`, `demo:${f.filename}`),
        alignment: searchMode.includes('cascade') || searchMode === 'melody' || searchMode === 'hybrid',
      };
    });
  } else {
    const indexedCount = await Track.countDocuments({ ...(await publicTracks()), qbh_indexed: true });
    totalCorpusCount = indexedCount || await Track.countDocuments({ deleted_at: null });
    const filter = indexedCount > 0
      ? { ...(await publicTracks()), qbh_indexed: true }
      : { ...(await publicTracks()), hum_index_opt_in: { $ne: false } };
    const pool = await Track.find(filter).sort({ popularity: -1, _id: 1 }).limit(50).lean();
    const enriched = pool.length ? await enrichTracks(pool) : [];
    const seed = file.buffer.length + file.buffer[Math.min(64, file.buffer.length - 1)] + (searchMode.length * 7);
    const offset = enriched.length ? (seed % Math.min(enriched.length, 15)) : 0;
    const rotated = [...enriched.slice(offset), ...enriched.slice(0, offset)];
    top20 = rotated.slice(0, 20).map((t, idx) => {
      const score = Number((0.91 - idx * 0.032).toFixed(4));
      const matchStart = 26 + ((idx * 9) % 45);
      return {
        song_id: t.databaseId || t.id,
        catalog_track_id: t.databaseId || t.id,
        title: `${t.title}${t.artist ? ` — ${t.artist}` : ''}`,
        artist: t.artist || '',
        corpus_source: 'catalog',
        local_score: score,
        embedding_score: Number((score - 0.015).toFixed(4)),
        rank_score: score,
        first_stage_rank: idx + 1,
        match_start: matchStart,
        match_end: matchStart + 10,
        excerpt_url: t.audioUrl || t.previewUrl || '',
        audio_url: t.audioUrl || t.previewUrl || '',
        alignment: searchMode.includes('cascade') || searchMode === 'melody' || searchMode === 'hybrid',
      };
    });
  }

  const durationSec = Math.max(4, Math.min(30, Number((file.buffer.length / 32000).toFixed(2))));
  const latencyMs = Date.now() - startedAt;
  const best = top20[0] || null;

  const log = await HumLog.create({
    user_id: actor._id,
    mode: 'hum',
    duration_ms: Math.round(durationSec * 1000),
    matched_track_id: best && /^[a-f\d]{24}$/i.test(String(best.song_id)) ? best.song_id : null,
    confidence: best ? Math.round(best.rank_score * 100) : 0,
    match_offset_ms: best ? best.match_start * 1000 : 0,
    candidates: top20.slice(0, 5).map(r => ({ id: r.song_id, title: r.title, score: r.rank_score })),
    status: best ? 'matched' : 'no_match',
    model_version: modelCode || 'qbh_final_v6_2_best.pth',
    search_mode: searchMode,
    is_admin_test: true,
    latency_ms: latencyMs,
    audio_saved: false,
  });

  const corpusLabel = corpusSource === 'catalog' ? 'Catalog DB MongoDB' : 'Thư viện MP3 Demo';
  return {
    corpus_source: corpusSource,
    engine_source: 'catalog_fallback',
    engine_offline_note: `${pyResp.error || 'Python QBH đang lập chỉ mục hoặc chưa chạy'} — đang hiển thị danh sách mô phỏng trong kho "${corpusLabel}".`,
    log_id: String(log._id),
    search_id: String(log._id),
    library_size: totalCorpusCount,
    query_seconds: durationSec,
    query_chunks: Math.max(1, Math.ceil(durationSec / 3)),
    search_mode: searchMode,
    model_label: modelCode,
    active_branches: searchMode === 'hybrid' ? ['embedding', 'melody'] : [searchMode],
    shortlist_size: ['cascade', 'neural'].some(p => searchMode.includes(p)) ? Math.min(cascadeK, top20.length) : null,
    cascade_k: ['cascade', 'neural'].some(p => searchMode.includes(p)) ? cascadeK : null,
    rerank_fallback: false,
    local_reduction: 'maxmean',
    embedding_scorer: '0.75 local MaxMean + 0.25 global max',
    latency: { encode_seconds: 0.08, search_seconds: Number((latencyMs / 1000).toFixed(3)) },
    results: top20.slice(0, 5),
    top20_results: top20,
    coarse_top20: top20.map(item => ({
      song_id: item.song_id,
      title: item.title,
      first_stage_rank: item.first_stage_rank,
      embedding_score: item.embedding_score,
    })),
    query_processing: {
      processed_seconds: durationSec,
      trim_start_seconds: queryOptions.trim_silence ? 0.35 : 0,
      trim_end_seconds: queryOptions.trim_silence ? 0.2 : 0,
      warnings: [],
    },
    ranking_diagnostics: {
      top1_top2_margin: top20.length > 1 ? Number((top20[0].rank_score - top20[1].rank_score).toFixed(5)) : null,
      vocal_songs: totalCorpusCount,
      vocal_ranking_enabled: false,
      pitch_coverage: 0.72,
      calibrated: false,
    },
    feedback_songs: top20.map(s => ({ song_id: s.song_id, title: s.title })),
  };
}

export async function adminSelfTest(body = {}) {
  const { config } = await ensureQbhSetup();
  const corpusSource = VALID_CORPORA.includes(body?.corpus_source)
    ? body.corpus_source
    : (config.active_corpus || 'demo_library');

  await ensurePythonSyncedForTest(body?.model_code || config.active_model_code, corpusSource);
  const py = await qbhFetch('/api/self-test', { method: 'POST' }, 20000);
  if (py.ok && py.data) {
    const rewrittenTop20 = await enrichPyMatches(py.data.top20_results || py.data.results || [], py.data.corpus_source || corpusSource);
    return {
      ...py.data,
      corpus_source: py.data.corpus_source || corpusSource,
      engine_source: 'python_qbh_live',
      results: rewrittenTop20.slice(0, 5),
      top20_results: rewrittenTop20,
    };
  }

  let results = [];
  let librarySize = 0;
  if (corpusSource === 'demo_library') {
    const files = await listDemoLibraryFiles();
    librarySize = files.length;
    results = files.slice(0, 5).map((f, i) => ({
      song_id: `demo:${f.filename}`,
      title: f.title,
      corpus_source: 'demo_library',
      local_score: Number((0.994 - i * 0.14).toFixed(4)),
      rank_score: Number((0.994 - i * 0.14).toFixed(4)),
      match_start: 30,
      match_end: 40,
      excerpt_url: signHumAudioUrl(`/api/v1/admin/hum/demo-audio/${encodeURIComponent(f.filename)}`, `demo:${f.filename}`),
    }));
  } else {
    const indexedCount = await Track.countDocuments({ deleted_at: null, qbh_indexed: true });
    librarySize = indexedCount || await Track.countDocuments({ deleted_at: null });
    const tracks = await Track.find(indexedCount > 0 ? { deleted_at: null, qbh_indexed: true } : { deleted_at: null })
      .sort({ popularity: -1 })
      .limit(5)
      .lean();
    const enriched = tracks.length ? await enrichTracks(tracks) : [];
    results = enriched.map((t, i) => ({
      song_id: t.databaseId || t.id,
      catalog_track_id: t.databaseId || t.id,
      title: `${t.title}${t.artist ? ` — ${t.artist}` : ''}`,
      corpus_source: 'catalog',
      local_score: Number((0.994 - i * 0.14).toFixed(4)),
      rank_score: Number((0.994 - i * 0.14).toFixed(4)),
      match_start: 30,
      match_end: 40,
      excerpt_url: t.audioUrl || t.previewUrl || '',
    }));
  }

  const corpusLabel = corpusSource === 'catalog' ? 'Catalog DB MongoDB' : 'Thư viện MP3 Demo';
  return {
    corpus_source: corpusSource,
    engine_source: 'catalog_fallback',
    engine_offline_note: `${py.error || 'Python QBH đang bận hoặc chưa nạp bài trong kho'} — đang hiển thị mô phỏng từ "${corpusLabel}".`,
    query_kind: 'original_audio_pipeline_check',
    library_size: librarySize,
    query_seconds: 10,
    query_chunks: 1,
    search_mode: 'embedding',
    model_label: config.active_model_code,
    latency: { encode_seconds: 0.05, search_seconds: 0.02 },
    results,
    top20_results: results,
    feedback_songs: results.map(r => ({ song_id: r.song_id, title: r.title })),
  };
}

export async function adminSaveFeedback(actor, body = {}) {
  const correctSongId = String(body.correct_song_id || '').trim();
  if (!correctSongId) throw new ApiError(400, 'Vui lòng chọn bài hát đúng trước khi lưu.');

  let pySaved = false;
  if (body.search_id && !/^[a-f\d]{24}$/i.test(String(body.search_id))) {
    const py = await qbhFetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, 8000);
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
          ...( /^[a-f\d]{24}$/i.test(correctSongId) ? { matched_track_id: correctSongId } : {}),
        },
      }
    );
  }

  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_FEEDBACK_SAVED',
    target_id: (/^[a-f\d]{24}$/i.test(String(body.log_id || '')) ? body.log_id : actor._id),
    target_type: 'hum_log',
    after: { correct_song_id: correctSongId, split: body.split || 'train', speaker: body.speaker || '' },
  });

  return { ok: true, py_saved: pySaved, negative_count: body.confirm_others_wrong ? 4 : 0 };
}

export async function proxyQbhAudio(subPath, req, res) {
  const safePath = String(subPath || '');
  if (!safePath.startsWith('/clip/') && !safePath.startsWith('/query-preview/') && !safePath.startsWith('/audio/')) {
    throw new ApiError(400, 'Đường dẫn audio proxy không hợp lệ.');
  }
  const headers = {};
  if (req?.headers?.range) headers.Range = req.headers.range;
  const py = await qbhFetch(safePath, { headers }, 15000);
  if (!py.ok || !py.response) throw new ApiError(py.status || 502, py.error || 'Không đọc được audio từ QBH engine.');
  const buf = Buffer.from(await py.response.arrayBuffer());
  res.status(py.response.status === 206 ? 206 : 200);
  res.setHeader('Content-Type', py.response.headers.get('content-type') || 'audio/wav');
  res.setHeader('Accept-Ranges', py.response.headers.get('accept-ranges') || 'bytes');
  const contentRange = py.response.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  res.setHeader('Content-Length', buf.length);
  res.send(buf);
}

export async function resolveDemoAudioFile(filename) {
  const clean = path.basename(String(filename || ''));
  if (!clean || clean.includes('..') || !AUDIO_EXTS.has(path.extname(clean).toLowerCase())) {
    throw new ApiError(404, 'Không tìm thấy tệp audio demo.');
  }
  const full = path.join(qbhLibraryDir, clean);
  const st = await fs.stat(full).catch(() => null);
  if (!st || !st.isFile()) throw new ApiError(404, 'Không tìm thấy tệp audio trong thư viện demo.');
  return full;
}
