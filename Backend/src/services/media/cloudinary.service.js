import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../../utils/apiError.js';

function resolveCredentials() {
  let cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  let apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  let apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  if ((!cloudName || !apiKey || !apiSecret) && process.env.CLOUDINARY_URL) {
    try {
      const parsed = new URL(process.env.CLOUDINARY_URL.trim());
      if (parsed.protocol === 'cloudinary:') {
        cloudName = cloudName || parsed.hostname;
        apiKey = apiKey || decodeURIComponent(parsed.username);
        apiSecret = apiSecret || decodeURIComponent(parsed.password);
      }
    } catch {
      // Ignore malformed CLOUDINARY_URL
    }
  }

  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured() {
  const { cloudName, apiKey, apiSecret } = resolveCredentials();
  return Boolean(cloudName && apiKey && apiSecret);
}

const MIME_BY_EXT = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export async function uploadFileToCloudinary(
  filePath,
  { resourceType = 'auto', folder = 'pbl6_music_database', publicId, mimeType } = {},
) {
  const { cloudName, apiKey, apiSecret } = resolveCredentials();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(503, 'Chưa cấu hình Cloudinary (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET).');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signParams = {
    folder,
    overwrite: 'true',
    ...(publicId ? { public_id: publicId } : {}),
    timestamp: String(timestamp),
  };
  const paramsToSign = Object.keys(signParams)
    .sort()
    .map((k) => `${k}=${signParams[k]}`)
    .join('&');
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  const ext = path.extname(filePath).toLowerCase();
  const type = mimeType || MIME_BY_EXT[ext] || 'application/octet-stream';
  const buf = await readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([buf], { type }), path.basename(filePath));
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('overwrite', 'true');
  if (publicId) form.append('public_id', publicId);
  form.append('signature', signature);

  let res;
  try {
    res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    throw new ApiError(502, `Không thể kết nối Cloudinary để tải file lên: ${err?.message || 'timeout'}`);
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    // Non-JSON response
  }
  if (!res.ok || !data?.secure_url) {
    const detail = data?.error?.message || `HTTP ${res.status}`;
    throw new ApiError(502, `Tải file lên Cloudinary thất bại: ${detail}`);
  }

  return {
    secure_url: data.secure_url,
    public_id: data.public_id || '',
    bytes: Number(data.bytes || buf.length),
    format: data.format || '',
    duration_ms: data.duration ? Math.round(Number(data.duration) * 1000) : 0,
  };
}
