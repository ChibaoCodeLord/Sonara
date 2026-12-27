import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STAGING_DIR = path.join(__dirname, 'staging');

const args = process.argv.slice(2);
const getArg = (flag, defVal = null) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : defVal;
};
const HAS_FLAG = (flag) => args.includes(flag);

const MANIFEST_PATH = path.resolve(getArg('--manifest', path.join(STAGING_DIR, 'candidates_for_1000.json')));
const MP3_DIR = path.resolve(getArg('--mp3-dir', path.join(STAGING_DIR, 'mp3')));
const CHECKPOINT_PATH = path.join(STAGING_DIR, 'cloudinary_import_checkpoint.json');
const DRY_RUN = HAS_FLAG('--dry-run');
const LIMIT = Number(getArg('--limit', '1000'));
const CONCURRENCY = Math.max(1, Number(getArg('--concurrency', '4')));
const CLOUDINARY_FOLDER = 'pbl6_music_database';

function norm(s) {
  return (s || '')
    .normalize('NFKD')
    .replace(/[đĐ]/g, 'd')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function stableSourceKey(prefix, text) {
  return `${prefix}:${crypto.createHash('sha256').update(text).digest('hex')}`;
}

async function uploadMp3ToCloudinary(filePath, publicIdShort) {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Thieu CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET trong Backend/.env');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = `folder=${CLOUDINARY_FOLDER}&overwrite=true&public_id=${publicIdShort}&timestamp=${timestamp}`;
  const signature = crypto.createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'audio/mpeg' }), path.basename(filePath));
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', CLOUDINARY_FOLDER);
  form.append('public_id', publicIdShort);
  form.append('overwrite', 'true');
  form.append('signature', signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Cloudinary HTTP ${res.status}: ${JSON.stringify(data)}`);
  }
  return {
    secure_url: data.secure_url,
    public_id: data.public_id,
    duration_ms: data.duration ? Math.round(Number(data.duration) * 1000) : 0,
  };
}

function indexLocalAudioFiles(dir) {
  const byExact = new Map();
  const byNorm = new Map();
  if (!fs.existsSync(dir)) return { byExact, byNorm, count: 0 };
  const exts = new Set(['.mp3', '.m4a', '.wav', '.flac', '.ogg']);
  let count = 0;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!fs.statSync(full).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (!exts.has(ext)) continue;
    const stem = path.basename(name, ext);
    byExact.set(stem.toLowerCase(), full);
    byNorm.set(norm(stem), full);
    count++;
  }
  return { byExact, byNorm, count };
}

function findMatchingMp3(cand, fileIndex) {
  if (fileIndex.byExact.has(cand.song_code.toLowerCase())) {
    return fileIndex.byExact.get(cand.song_code.toLowerCase());
  }
  const qNorm1 = norm(`${cand.title} - ${cand.artist}`);
  const qNorm2 = norm(`${cand.artist} - ${cand.title}`);
  const tNorm = norm(cand.title);
  if (fileIndex.byNorm.has(qNorm1)) return fileIndex.byNorm.get(qNorm1);
  if (fileIndex.byNorm.has(qNorm2)) return fileIndex.byNorm.get(qNorm2);
  if (fileIndex.byNorm.has(tNorm)) return fileIndex.byNorm.get(tNorm);
  return null;
}

async function main() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Khong tim thay manifest: ${MANIFEST_PATH}. Hay chay fetch-catalog-candidates.mjs truoc.`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const candidates = manifest.candidates || [];
  const fileIndex = indexLocalAudioFiles(MP3_DIR);
  console.log(`[INIT] Manifest candidates=${candidates.length} | MP3 files in ${MP3_DIR}=${fileIndex.count} | dry_run=${DRY_RUN}`);

  let checkpoint = {};
  if (fs.existsSync(CHECKPOINT_PATH)) {
    checkpoint = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8'));
  }

  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
  const db = mongoose.connection.db;
  const tracksCol = db.collection('tracks');
  const artistsCol = db.collection('artists');
  const albumsCol = db.collection('albums');
  const taCol = db.collection('track_artists');
  const atCol = db.collection('album_tracks');

  const existingTracks = await tracksCol.find({ deleted_at: null }, { projection: { title: 1, source_key: 1 } }).toArray();
  const existingTitles = new Set(existingTracks.map((t) => norm(t.title)));
  const existingKeys = new Set(existingTracks.map((t) => t.source_key).filter(Boolean));

  let imported = 0, skippedNoMp3 = 0, skippedDup = 0, failed = 0;
  const todo = [];
  for (const cand of candidates) {
    if (todo.length >= LIMIT) break;
    const sourceKey = `cloudinary:${cand.song_code}`;
    if (existingKeys.has(sourceKey) || existingTitles.has(norm(cand.title))) {
      skippedDup++;
      continue;
    }
    const audioPath = findMatchingMp3(cand, fileIndex);
    if (!audioPath) {
      skippedNoMp3++;
      continue;
    }
    if (DRY_RUN) {
      console.log(`[DRY-RUN] Would upload & import ${cand.song_code}: "${cand.title}" - ${cand.artist} <- ${path.basename(audioPath)}`);
      imported++;
      continue;
    }
    todo.push({ cand, sourceKey, audioPath });
  }

  let dbMutex = Promise.resolve();
  const withDbLock = (fn) => {
    const next = dbMutex.then(fn, fn);
    dbMutex = next.catch(() => {});
    return next;
  };

  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= todo.length) break;
      const { cand, sourceKey, audioPath } = todo[idx];
      try {
        let up = checkpoint[cand.song_code];
        if (!up) {
          up = await uploadMp3ToCloudinary(audioPath, cand.song_code);
          await withDbLock(async () => {
            checkpoint[cand.song_code] = up;
            fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(checkpoint, null, 2), 'utf8');
          });
        }
        await withDbLock(async () => {
          const now = new Date();
          const artistKey = stableSourceKey('artist', norm(cand.artist));
          let artistDoc = await artistsCol.findOne({ source_key: artistKey });
          if (!artistDoc) {
            const resA = await artistsCol.insertOne({
              source_key: artistKey,
              name: cand.artist,
              image_url: cand.cover_url || '',
              verified: true,
              biography: `Nghệ sĩ ${cand.artist} trên nền tảng Sonara Music.`,
              followers_count: 1000 + Math.floor(Math.random() * 5000),
              created_at: now,
            });
            artistDoc = { _id: resA.insertedId, name: cand.artist, image_url: cand.cover_url || '' };
          }

          const albumKey = stableSourceKey('album', norm(`${cand.album}|${cand.artist}`));
          let albumDoc = await albumsCol.findOne({ source_key: albumKey });
          if (!albumDoc) {
            const relDate = cand.release_date ? new Date(cand.release_date) : now;
            const resAl = await albumsCol.insertOne({
              source_key: albumKey,
              title: cand.album || cand.title,
              cover_url: cand.cover_url || '',
              album_type: 'album',
              release_date: Number.isNaN(relDate.getTime()) ? now : relDate,
              release_date_precision: 'day',
              label: 'Sonara Music Entertainment',
              created_at: now,
              total_tracks: 1,
            });
            albumDoc = { _id: resAl.insertedId, title: cand.album || cand.title, cover_url: cand.cover_url || '' };
          }

          const durMs = cand.duration_ms || up.duration_ms || 0;
          const resT = await tracksCol.insertOne({
            source_key: sourceKey,
            catalog_dataset: 'cloudinary-pbl6',
            catalog_source: 'cloudinary',
            title: cand.title,
            duration_ms: durMs,
            explicit: false,
            popularity: 50,
            preview_url: up.secure_url,
            audio_url: up.secure_url,
            cover_url: cand.cover_url || '',
            genre: cand.genre || 'Pop',
            synced_lyrics: [],
            status: 'active',
            moderation_status: 'PUBLISHED',
            review_status: 'PUBLISHED',
            imported_at: now,
            deleted_at: null,
            revision: 0,
            lyric_language: cand.language || 'vi',
            catalog_metadata: {
              source_id: cand.song_code,
              cloudinary_public_id: up.public_id,
              full_audio_url: up.secure_url,
              region: cand.region || 'INTL',
              source_provider: cand.source_provider,
              external_id: cand.external_id,
              artists: [{ id: String(artistDoc._id), name: artistDoc.name, image_url: artistDoc.image_url }],
              album: { id: String(albumDoc._id), title: albumDoc.title, cover_url: albumDoc.cover_url },
            },
            hum_index_opt_in: true,
            qbh_indexed: false,
            qbh_indexed_at: null,
            qbh_model_code: '',
            qbh_source_file: '',
          });

          await taCol.insertOne({ track_id: resT.insertedId, artist_id: artistDoc._id, role: 'main_artist' });
          await atCol.insertOne({ album_id: albumDoc._id, track_id: resT.insertedId, track_number: 1, disc_number: 1 });

          existingKeys.add(sourceKey);
          existingTitles.add(norm(cand.title));
          imported++;
          console.log(`[OK ${imported}/${todo.length}] ${cand.song_code}: "${cand.title}" - ${cand.artist}`);
        });
      } catch (err) {
        failed++;
        console.error(`[FAIL] ${cand.song_code} (${cand.title}): ${err.message}`);
      }
    }
  }
  if (todo.length > 0) {
    console.log(`[UPLOAD] Launching ${CONCURRENCY} parallel Cloudinary upload workers for ${todo.length} tracks...`);
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, () => worker()));
  }

  const totalCloud = await tracksCol.countDocuments({ deleted_at: null });
  await mongoose.disconnect();
  console.log(`\n[SUMMARY] Imported=${imported} | SkippedNoMp3=${skippedNoMp3} | SkippedDup=${skippedDup} | Failed=${failed} | TotalCloudTracks=${totalCloud}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
