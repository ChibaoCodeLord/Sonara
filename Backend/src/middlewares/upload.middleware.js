import multer from 'multer';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError } from '../utils/apiError.js';
import { qbhCheckpointsDir, qbhLibraryDir } from '../config/paths.js';
import { uploadRoot } from '../services/media/audioStream.service.js';
import { cleanupUploads } from '../services/admin/adminUpload.service.js';
export { qbhCheckpointsDir, qbhLibraryDir };
fs.mkdirSync(uploadRoot, { recursive: true });
fs.mkdirSync(qbhCheckpointsDir, { recursive: true });
fs.mkdirSync(qbhLibraryDir, { recursive: true });
const extensions = {
  audio: {
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/mp4': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.aac',
    'audio/flac': '.flac',
    'audio/x-flac': '.flac',
    'audio/ogg': '.ogg',
  },
  cover: { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' },
};
export const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadRoot),
    filename: (_req, file, cb) =>
      cb(null, file.fieldname + '-' + randomUUID() + extensions[file.fieldname][file.mimetype]),
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 2, fields: 20, fieldSize: 65536 },
  fileFilter: (_req, file, cb) =>
    extensions[file.fieldname]?.[file.mimetype]
      ? cb(null, true)
      : cb(new ApiError(400, 'Định dạng file không phù hợp với trường audio/cover.')),
});
const receiver = upload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'cover', maxCount: 1 },
]);
export const receiveTrackUpload = (req, res, next) =>
  receiver(req, res, (error) => {
    if (error) cleanupUploads(req.files).then(() => next(error), next);
    else next();
  });
const coverReceiver = multer({
  storage: upload.storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 20, fieldSize: 65536 },
  fileFilter: (_req, file, cb) =>
    extensions.cover[file.mimetype] ? cb(null, true) : cb(new ApiError(400, 'Ảnh bìa phải là JPEG, PNG hoặc WebP.')),
}).single('cover');
export const receivePlaylistCover = (req, res, next) =>
  coverReceiver(req, res, (error) => {
    const fail = (e) => cleanupUploads({ cover: req.file ? [req.file] : [] }).then(() => next(e), next);
    if (error) return fail(error);
    try {
      if (req.is('multipart/form-data')) {
        for (const key of ['is_public', 'collaborative'])
          if (['true', 'false'].includes(req.body[key])) req.body[key] = req.body[key] === 'true';
        if (typeof req.body.collaborator_ids === 'string')
          req.body.collaborator_ids = JSON.parse(req.body.collaborator_ids);
      }
      next();
    } catch {
      return fail(new ApiError(400, 'Metadata multipart không hợp lệ.'));
    }
  });
const humAudioExts = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.webm', '.aac', '.opus']);
const humReceiver = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const ok =
      file.mimetype.startsWith('audio/') ||
      file.mimetype === 'application/octet-stream' ||
      file.mimetype === 'video/webm' ||
      file.mimetype === 'video/mp4' ||
      humAudioExts.has(ext);
    return ok ? cb(null, true) : cb(new ApiError(400, 'Tệp âm thanh hum không hợp lệ.'));
  },
}).single('audio');
export const receiveHumUpload = (req, res, next) => humReceiver(req, res, (error) => (error ? next(error) : next()));

const qbhModelExts = new Set(['.pt', '.pth', '.zip', '.onnx', '.bin']);
const qbhModelReceiver = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, qbhCheckpointsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const base =
        path
          .basename(file.originalname || 'model', ext)
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .replace(/^\.+/, '') || 'model';
      cb(null, `${base}-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024, files: 1, fields: 20, fieldSize: 65536 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    return qbhModelExts.has(ext)
      ? cb(null, true)
      : cb(new ApiError(400, 'File checkpoint phải có định dạng .pt, .pth, .zip, .onnx hoặc .bin.'));
  },
}).single('checkpoint');
export const receiveQbhModelUpload = (req, res, next) =>
  qbhModelReceiver(req, res, (error) => (error ? next(error) : next()));

const qbhAudioExts = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a']);
const qbhSongsReceiver = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, qbhLibraryDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const base =
        path
          .basename(file.originalname || 'song', ext)
          .replace(/[\\/:*?"<>|]/g, '_')
          .trim() || 'song';
      cb(null, `${base}-${randomUUID().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 50, fields: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    return qbhAudioExts.has(ext)
      ? cb(null, true)
      : cb(new ApiError(400, 'Audio thư viện phải là MP3, WAV, FLAC, OGG hoặc M4A.'));
  },
}).array('songs', 50);
export const receiveQbhSongsUpload = (req, res, next) =>
  qbhSongsReceiver(req, res, (error) => (error ? next(error) : next()));
