import fs from 'node:fs/promises';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { ENV } from '../../config/env.js';
import {
  qbhCacheDir,
  qbhCatalogDir,
  qbhCheckpointsDir,
  qbhLibraryDir,
  qbhLibraryUnindexedDir,
} from '../../config/paths.js';
import { Track, HumSystemConfig } from '../../models/index.js';
import { publicTracks } from '../catalog/catalogPolicy.service.js';
import { ApiError } from '../../utils/apiError.js';

export const QBH_SERVICE_URL = process.env.QBH_SERVICE_URL || 'http://127.0.0.1:7860';
export { qbhCheckpointsDir, qbhLibraryDir, qbhLibraryUnindexedDir, qbhCatalogDir, qbhCacheDir };

export const VALID_CORPORA = ['catalog', 'demo_library'];
export const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a']);
export const MODEL_EXTS = new Set(['.pt', '.pth', '.zip', '.onnx', '.bin']);

export const VALID_MODES = [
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

export function signHumAudioUrl(baseUrl, resourceKey) {
  const exp = Date.now() + 3600_000;
  const sig = createHmac('sha256', ENV.JWT_SECRET).update(`${resourceKey}:${exp}`).digest('hex').slice(0, 32);
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}exp=${exp}&sig=${sig}`;
}

export function verifyHumAudioSignature(resourceKey, exp, sig) {
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Date.now() || !sig) return false;
  const expected = createHmac('sha256', ENV.JWT_SECRET).update(`${resourceKey}:${expNum}`).digest('hex').slice(0, 32);
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const labFetch = (urlPath, options, timeoutMs) =>
  qbhFetch(urlPath, options, timeoutMs, process.env.QBH_LAB_URL || QBH_SERVICE_URL);

export async function qbhFetch(urlPath, options = {}, timeoutMs = 6000, baseUrl = QBH_SERVICE_URL) {
  try {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      ...options,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await resp.json();
      if (!resp.ok) {
        return { ok: false, status: resp.status, error: data?.error || `HTTP ${resp.status}`, data };
      }
      return { ok: true, status: resp.status, data };
    }
    return { ok: resp.ok, status: resp.status, response: resp };
  } catch (err) {
    const code = err?.cause?.code || err?.code || '';
    const msg = String(err?.message || '');
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
      return { ok: false, status: 504, error: 'AI QBH Engine phản hồi quá thời gian chờ. Vui lòng thử lại hoặc rút ngắn đoạn thu.' };
    }
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ENOTFOUND' || msg === 'fetch failed') {
      return {
        ok: false,
        status: 503,
        error: `Không kết nối được tới AI QBH Engine (${baseUrl}) — dịch vụ đang khởi động hoặc chưa chạy. Vui lòng đợi vài giây rồi thử lại.`,
      };
    }
    return { ok: false, status: 503, error: msg || 'QBH Python engine chưa chạy.' };
  }
}

const shaCache = new Map();

export async function computeFileSha256(filePath) {
  try {
    const buf = await fs.readFile(filePath);
    return createHash('sha256').update(buf).digest('hex');
  } catch {
    return '';
  }
}

export async function scanCheckpointsOnDisk() {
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
    return files.sort((a, b) => b.mtime_ms - a.mtime_ms || a.filename.localeCompare(b.filename));
  } catch {
    return [];
  }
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

export async function proxyQbhAudio(subPath, req, res, lab = false) {
  const safePath = String(subPath || '');
  if (!safePath.startsWith('/clip/') && !safePath.startsWith('/query-preview/') && !safePath.startsWith('/audio/')) {
    throw new ApiError(400, 'Đường dẫn audio proxy không hợp lệ.');
  }
  const headers = {};
  if (req?.headers?.range) headers.Range = req.headers.range;
  const py = await (lab ? labFetch : qbhFetch)(safePath, { headers }, 15000);
  if (!py.ok || !py.response) {
    throw new ApiError(py.status || 502, py.error || 'Không đọc được audio từ QBH engine.');
  }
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
  for (const dir of [qbhLibraryDir, qbhLibraryUnindexedDir, qbhCatalogDir]) {
    const full = path.join(dir, clean);
    const st = await fs.stat(full).catch(() => null);
    if (st && st.isFile()) return full;
  }
  throw new ApiError(404, 'Không tìm thấy tệp audio trong thư viện demo.');
}

export async function resolvePublicDemoAudioFile(filename) {
  const clean = path.basename(String(filename || ''));
  if (!clean || clean.includes('..') || !AUDIO_EXTS.has(path.extname(clean).toLowerCase())) {
    throw new ApiError(404, 'Không tìm thấy tệp audio công khai.');
  }
  const encodedUrl = `/api/v1/hum/demo-audio/${encodeURIComponent(clean)}`;
  const rawUrl = `/api/v1/hum/demo-audio/${clean}`;
  const publicFilter = await publicTracks();
  const hasPublicTrack = await Track.exists({
    ...publicFilter,
    $or: [{ audio_url: { $in: [encodedUrl, rawUrl] } }, { qbh_source_file: clean }],
  });
  if (hasPublicTrack) {
    for (const dir of [qbhCatalogDir, qbhLibraryDir]) {
      const full = path.join(dir, clean);
      const st = await fs.stat(full).catch(() => null);
      if (st && st.isFile()) return full;
    }
  }
  const cfg = await HumSystemConfig.findById('default').select('active_corpus').lean();
  if (cfg?.active_corpus === 'demo_library') {
    const demoFull = path.join(qbhLibraryDir, clean);
    const st = await fs.stat(demoFull).catch(() => null);
    if (st && st.isFile()) return demoFull;
  }
  throw new ApiError(404, 'Không tìm thấy tệp audio công khai.');
}
