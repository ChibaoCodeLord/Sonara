import mongoose from 'mongoose';
import { ApiError } from './apiError.js';

export function text(value, field, { min = 1, max = 200 } = {}) {
  if (typeof value !== 'string') throw new ApiError(400, `${field} phải là chuỗi.`);
  const result = value.trim();
  if (result.length < min || result.length > max) throw new ApiError(400, `${field} phải dài ${min}–${max} ký tự.`);
  return result;
}
export const sanitizeText = (value) =>
  typeof value === 'string'
    ? value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
    : value;
export function email(value) {
  const normalized = text(value, 'Email', { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new ApiError(400, 'Email không hợp lệ.');
  return normalized;
}
export function password(value, field = 'Mật khẩu') {
  if (typeof value !== 'string' || value.length < 8 || Buffer.byteLength(value, 'utf8') > 72)
    throw new ApiError(400, `${field} cần ít nhất 8 ký tự và tối đa 72 byte UTF-8.`);
  return value;
}
export function objectId(value, field = 'ID') {
  if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value)) throw new ApiError(400, `${field} không hợp lệ.`);
  return new mongoose.Types.ObjectId(value);
}
export function integer(value, field, { fallback, min = 1, max = 100 } = {}) {
  if (value === undefined) return fallback;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value)))
    throw new ApiError(400, `${field} phải là số nguyên.`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    throw new ApiError(400, `${field} phải trong khoảng ${min}–${max}.`);
  return number;
}
export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function pagination(query = {}, defaultLimit = 20) {
  return {
    page: integer(query.page, 'page', { fallback: 1, max: 10000 }),
    limit: integer(query.limit, 'limit', { fallback: defaultLimit, max: 100 }),
  };
}
export function boolean(value, field) {
  if (typeof value !== 'boolean') throw new ApiError(400, `${field} phải là boolean.`);
  return value;
}
export function choice(value, field, allowed) {
  if (!allowed.includes(value)) throw new ApiError(400, `${field} không hợp lệ.`);
  return value;
}
export function idList(value, field = 'song_ids', max = 200) {
  if (!Array.isArray(value) || value.length > max) throw new ApiError(400, `${field} phải là mảng tối đa ${max} ID.`);
  const ids = value.map((id) => objectId(id, field));
  if (new Set(ids.map(String)).size !== ids.length) throw new ApiError(400, `${field} không được trùng ID.`);
  return ids;
}
export function safeHttpsUrl(value, field = 'URL', { allowEmpty = true, max = 500 } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (allowEmpty) return '';
    throw new ApiError(400, `${field} là bắt buộc.`);
  }
  const raw = text(String(value), field, { min: 1, max });
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ApiError(400, `${field} phải là đường dẫn HTTPS hợp lệ.`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new ApiError(400, `${field} chỉ chấp nhận giao thức https://.`);
  }
  return parsed.href;
}
export function safeMediaUrl(value, field = 'URL hình ảnh', { allowDataImage = false, maxDataLength = 350000 } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  if (typeof value !== 'string') throw new ApiError(400, `${field} phải là chuỗi.`);
  const raw = value.trim();
  if (raw.startsWith('/uploads/') || raw.startsWith('/images/')) {
    if (raw.length > 300 || raw.includes('..') || /[<>"'\s]/.test(raw)) {
      throw new ApiError(400, `${field} nội bộ không hợp lệ.`);
    }
    return raw;
  }
  if (allowDataImage && raw.startsWith('data:image/')) {
    if (raw.length > maxDataLength || !/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(raw)) {
      throw new ApiError(400, `${field} dạng ảnh nhúng không hợp lệ hoặc vượt kích thước cho phép.`);
    }
    return raw;
  }
  return safeHttpsUrl(raw, field, { allowEmpty: false, max: 1000 });
}
export function safeSocialLinks(value, field = 'social_links') {
  if (value === undefined || value === null || value === '') return {};
  let obj = value;
  if (typeof value === 'string') {
    try {
      obj = JSON.parse(value);
    } catch {
      throw new ApiError(400, `${field} phải là đối tượng JSON hợp lệ.`);
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ApiError(400, `${field} phải là đối tượng key-value.`);
  }
  const entries = Object.entries(obj).slice(0, 10);
  const out = {};
  for (const [rawKey, rawVal] of entries) {
    const k = String(rawKey || '')
      .trim()
      .replace(/[^a-z0-9_-]/gi, '')
      .slice(0, 32);
    if (!k || rawVal === undefined || rawVal === null || String(rawVal).trim() === '') continue;
    out[k] = safeHttpsUrl(String(rawVal), `${field}.${k}`, { allowEmpty: false, max: 500 });
  }
  return out;
}
export function safeJsonObject(value, field = 'Dữ liệu') {
  if (value === undefined || value === null || value === '') return {};
  let obj = value;
  if (typeof value === 'string') {
    try {
      obj = JSON.parse(value);
    } catch {
      throw new ApiError(400, `${field} phải là JSON hợp lệ.`);
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ApiError(400, `${field} phải là đối tượng JSON.`);
  }
  return obj;
}
