import fs from 'node:fs/promises';
import path from 'node:path';
import { QbhModel, HumSystemConfig, AdminAuditLog } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { objectId, choice, text } from '../../utils/validation.js';
import {
  QBH_SERVICE_URL,
  VALID_CORPORA,
  VALID_MODES,
  computeFileSha256,
  qbhCheckpointsDir,
  qbhFetch,
  scanCheckpointsOnDisk,
} from './qbhClient.service.js';

export const BUILTIN_MODEL_SPECS = [
  {
    code: 'qbh_final_v8_finetune_best.pth',
    name: 'QBH v8 · HumTrans Finetuned',
    version: '8.0-ft',
    architecture: 'Conformer QBH v8 (256D · 3-Stage: FAISS + DiagShingle + F0-SDTW)',
    description:
      'Bản tinh chỉnh mới nhất trên tập HumTrans. Dùng pipeline 3 giai đoạn V8 SOTA: (1) Lọc thô FAISS K=200 + Multi-Key TTA, (2) Tái xếp hạng Mix+Vocal Diagonal Shingle L=(8,16), (3) Đối sánh cao độ Margin-gated YIN F0-SDTW trên Top-20.',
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
    architecture: 'Conformer QBH v8 (256D · GRL + Multi-Tempo Shingle)',
    description: 'Bản Conformer V8 huấn luyện đa hạt giống (Seed 123), ổn định cao trên tạp âm nền.',
    checkpoint_file: 'qbh_final_v8_seed123_best.pth',
    supported_modes: ['v8_sota', 'cascade', 'embedding', 'hybrid'],
    default_search_mode: 'v8_sota',
    default_cascade_k: 200,
    metrics: { top1_accuracy: 66.2, top5_accuracy: 78.4, validation_mrr: 0.72, avg_latency_ms: 165 },
    status: 'active',
    is_system_default: false,
    is_builtin: true,
  },
  {
    code: 'qbh_final_v8_base_best.pth',
    name: 'QBH v8 · Base Backbone',
    version: '8.0-base',
    architecture: 'Conformer QBH v8 (256D · Pre-Finetune)',
    description: 'Trọng số gốc V8 trước bước tinh chỉnh HumTrans.',
    checkpoint_file: 'qbh_final_v8_base_best.pth',
    supported_modes: ['v8_sota', 'cascade', 'embedding', 'hybrid'],
    default_search_mode: 'v8_sota',
    default_cascade_k: 200,
    metrics: { top1_accuracy: 64.5, top5_accuracy: 76.8, validation_mrr: 0.702, avg_latency_ms: 165 },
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

export async function ensureQbhSetup(options = {}) {
  const diskFiles = await scanCheckpointsOnDisk();
  const backboneDisk = diskFiles.filter((f) => !f.is_cnn);
  const diskByName = new Map(backboneDisk.map((f) => [f.filename, f]));
  const specByCode = new Map(BUILTIN_MODEL_SPECS.map((s) => [s.code, s]));

  const uniqueBackboneByHash = new Map();
  for (const f of backboneDisk) {
    if (f.sha256 && uniqueBackboneByHash.has(f.sha256)) continue;
    uniqueBackboneByHash.set(f.sha256 || f.filename, f);
  }
  const uniqueDiskFiles = Array.from(uniqueBackboneByHash.values());
  const validFilenames = new Set(uniqueDiskFiles.map((f) => f.filename));

  let removedMissing = 0;
  let removedDuplicates = 0;
  let addedCount = 0;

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
        (!exists.supported_modes?.includes('v8_sota') || (exists.default_cascade_k || 20) < 150),
      );
      if (upgradeV8Default) migratedV8Mode = true;
      await QbhModel.updateOne(
        { _id: exists._id },
        {
          $set: {
            ...(exists.is_builtin
              ? {
                  name: spec.name,
                  version: spec.version,
                  architecture: spec.architecture,
                  description: spec.description,
                  supported_modes: spec.supported_modes,
                  ...(upgradeV8Default
                    ? { default_search_mode: spec.default_search_mode, default_cascade_k: spec.default_cascade_k }
                    : {}),
                  metrics: spec.metrics,
                }
              : {}),
            file_size_bytes: diskEntry.size_bytes,
            checkpoint_sha256: diskEntry.sha256,
          },
        },
      );
    }
  }

  const knownFiles = new Set((await QbhModel.find().select('checkpoint_file').lean()).map((m) => m.checkpoint_file));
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

  let defaultModel = options.preferNewest
    ? await QbhModel.findOne({ code: 'qbh_final_v8_finetune_best.pth' }).lean()
    : await QbhModel.findOne({ is_system_default: true }).lean();

  if (options.preferNewest && defaultModel) {
    await QbhModel.updateMany({}, { $set: { is_system_default: false } });
    defaultModel = await QbhModel.findByIdAndUpdate(
      defaultModel._id,
      { $set: { is_system_default: true } },
      { new: true },
    ).lean();
  } else if (!defaultModel) {
    defaultModel =
      (await QbhModel.findOne({ code: 'qbh_final_v8_finetune_best.pth' }).lean()) ||
      (await QbhModel.findOne({ status: { $ne: 'archived' } })
        .sort({ version: -1, created_at: -1 })
        .lean());
    if (defaultModel) {
      defaultModel = await QbhModel.findByIdAndUpdate(
        defaultModel._id,
        { $set: { is_system_default: true } },
        { new: true },
      ).lean();
    }
  }

  let cfg = await HumSystemConfig.findById('default').lean();
  if (!cfg) {
    cfg = (
      await HumSystemConfig.create({
        _id: 'default',
        active_model_code: defaultModel?.code || BUILTIN_MODEL_SPECS[0].code,
        default_search_mode: defaultModel?.default_search_mode || 'v8_sota',
        default_cascade_k: defaultModel?.default_cascade_k || 200,
        default_query_options: { trim_silence: true, bandpass: true, noise_reduction: 0.4 },
      })
    ).toObject();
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

function pickBestModel(models = []) {
  const candidates = models.filter((m) => m.status !== 'archived' && m.checkpoint_available !== false);
  if (!candidates.length) return null;
  const preferredOrder = [
    'qbh_final_v8_finetune_best.pth',
    'qbh_final_v8_seed123_best.pth',
    'qbh_final_v8_base_best.pth',
    'qbh_final_v6_2_best.pth',
    'qbh_final_v7_train_outputs-4.zip',
  ];
  for (const code of preferredOrder) {
    const hit = candidates.find((m) => m.code === code && m.status === 'active');
    if (hit) return hit;
  }
  return [...candidates].sort((a, b) => (b.metrics?.validation_mrr || 0) - (a.metrics?.validation_mrr || 0))[0];
}

export async function listQbhModels() {
  const { config, diskFiles } = await ensureQbhSetup();
  const [models, engineRes] = await Promise.all([
    QbhModel.find().sort({ is_system_default: -1, version: -1, created_at: 1 }).lean(),
    qbhFetch('/api/state', {}, 2500),
  ]);

  const diskMap = new Map(diskFiles.map((f) => [f.filename, f]));
  const formattedModels = models
    .filter((m) => m.checkpoint_file && diskMap.has(m.checkpoint_file))
    .map((m) => ({
      ...m,
      id: String(m._id),
      checkpoint_available: true,
      file_size_bytes: m.file_size_bytes || diskMap.get(m.checkpoint_file)?.size_bytes || 0,
    }));

  const bestModel = pickBestModel(formattedModels);

  return {
    config,
    active_corpus: config.active_corpus || 'catalog',
    recommended_best_code: bestModel?.code || null,
    recommended_best_name: bestModel?.name || null,
    models: formattedModels.map((m) => ({ ...m, is_recommended_best: bestModel ? m.code === bestModel.code : false })),
    cnn_rerankers: diskFiles.filter((f) => f.is_cnn),
    available_checkpoints: diskFiles.filter((f) => !f.is_cnn),
    engine_online: engineRes.ok,
    engine_state: engineRes.ok ? engineRes.data : null,
    engine_indexing: engineRes.ok ? engineRes.data?.indexing || null : null,
    engine_url: QBH_SERVICE_URL,
  };
}

export async function activateBestModel(actor) {
  const { models } = await listQbhModels();
  const best = pickBestModel(models);
  if (!best) throw new ApiError(404, 'Không tìm thấy model khả dụng trên hệ thống.');
  return activateSystemModel(actor, best.id, {
    default_search_mode: best.default_search_mode || 'v8_sota',
    default_cascade_k: best.default_cascade_k || 200,
  });
}

function parseModes(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const filtered = arr.filter((m) => VALID_MODES.includes(m));
  return filtered.length ? [...new Set(filtered)] : ['v8_sota', 'embedding', 'cascade', 'hybrid', 'melody'];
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
    : supported_modes[0] || 'v8_sota';

  const checkpointFile = file?.filename || String(body.checkpoint_file || '').trim();
  const fileSize =
    file?.size ||
    (checkpointFile
      ? (await fs.stat(path.join(qbhCheckpointsDir, path.basename(checkpointFile))).catch(() => null))?.size || 0
      : 0);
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
  if (
    body.metrics ||
    body.top1_accuracy !== undefined ||
    body.top5_accuracy !== undefined ||
    body.validation_mrr !== undefined
  ) {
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
    {
      $set: {
        is_system_default: true,
        default_search_mode: searchMode,
        default_cascade_k: cascadeK,
        updated_by: actor._id,
      },
    },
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
        ...(body.default_query_options
          ? {
              default_query_options: {
                trim_silence: Boolean(queryOptions.trim_silence),
                bandpass: Boolean(queryOptions.bandpass),
                noise_reduction: Number(queryOptions.noise_reduction) || 0,
              },
            }
          : {}),
        updated_by: actor._id,
      },
    },
    { upsert: true, new: true },
  ).lean();

  let engineSynced = false;
  let engineError = null;
  if (model.checkpoint_file) {
    const sync = await qbhFetch(
      '/api/model',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model.checkpoint_file,
          search_mode: searchMode,
          corpus_source: cfg.active_corpus || 'catalog',
          background: true,
        }),
      },
      15000,
    );
    engineSynced = sync.ok;
    if (!sync.ok) engineError = sync.error;
  }

  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'QBH_SYSTEM_MODEL_ACTIVATED',
    target_id: model._id,
    target_type: 'qbh_model',
    after: {
      code: model.code,
      active_corpus: cfg.active_corpus,
      default_search_mode: searchMode,
      default_cascade_k: cascadeK,
      engineSynced,
    },
  });

  return {
    config: cfg,
    active_model: { ...model, id: String(model._id), is_system_default: true },
    engine_synced: engineSynced,
    engine_error: engineError,
  };
}
