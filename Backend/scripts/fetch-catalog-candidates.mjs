import 'dotenv/config';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STAGING_DIR = path.join(__dirname, 'staging');
fs.mkdirSync(STAGING_DIR, { recursive: true });

const args = process.argv.slice(2);
const getArg = (flag, defVal = null) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : defVal;
};
const TARGET_TOTAL = Number(getArg('--target-total', '1000'));
const EXTRA_BUFFER = Number(getArg('--buffer', '50'));

function norm(s) {
  return (s || '')
    .normalize('NFKD')
    .replace(/[đĐ]/g, 'd')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

const NOISE_RE = /\b(karaoke|instrumental|beat|remix|sped up|speed up|slowed|reverb|nightcore|lo-fi|lofi|8d|cover|live at|acoustic ver|ringtone)\b/i;

const ARTIST_QUERIES = [
  // === VIET NAM (V-Pop, Ballad, Indie, Gen Z) -> muc tieu ~250+ bai moi ===
  { q: 'Hà Anh Tuấn', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Phan Mạnh Quỳnh', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Vũ.', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Trung Quân', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Thùy Chi', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Bùi Anh Tuấn', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Hương Tràm', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Noo Phước Thịnh', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Đức Phúc', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Erik', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Quân A.P', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Hoàng Dũng', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Thịnh Suy', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'Sơn Tùng M-TP', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'HIEUTHUHAI', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Wren Evans', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'tlinh', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'GREY D', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'Tăng Duy Tân', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'Văn Mai Hương', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Hòa Minzy', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Đen', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Da LAB', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Ngọt', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Chillies', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'AMEE', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'SOOBIN', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Mỹ Tâm', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Đen', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 25 },
  { q: 'Da LAB', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Ngọt', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Chillies', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'AMEE', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'SOOBIN', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 20 },
  { q: 'Trúc Nhân', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'Bảo Anh', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'Tóc Tiên', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'MIN', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },
  { q: 'JustaTee', country: 'VN', genre: 'V-Pop', region: 'VN', limit: 15 },

  // === QUOC TE (US-UK, K-Pop, J-Pop, C-Pop) -> muc tieu ~250+ bai moi ===
  { q: 'Taylor Swift', country: 'US', genre: 'Pop', region: 'INTL', limit: 25 },
  { q: 'Ed Sheeran', country: 'US', genre: 'Pop', region: 'INTL', limit: 20 },
  { q: 'Adele', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Bruno Mars', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Billie Eilish', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'The Weeknd', country: 'US', genre: 'R&B/Soul', region: 'INTL', limit: 20 },
  { q: 'Charlie Puth', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Dua Lipa', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Coldplay', country: 'US', genre: 'Alternative', region: 'INTL', limit: 15 },
  { q: 'Maroon 5', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Justin Bieber', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'Olivia Rodrigo', country: 'US', genre: 'Pop', region: 'INTL', limit: 15 },
  { q: 'BTS', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 20 },
  { q: 'BLACKPINK', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'IU', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 20 },
  { q: 'NewJeans', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'aespa', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'TAEYEON', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'TWICE', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'SEVENTEEN', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'IVE', country: 'US', genre: 'K-Pop', region: 'INTL', limit: 15 },
  { q: 'YOASOBI', country: 'JP', genre: 'J-Pop', region: 'INTL', limit: 20 },
  { q: 'Kenshi Yonezu', country: 'JP', genre: 'J-Pop', region: 'INTL', limit: 15 },
  { q: 'Ado', country: 'JP', genre: 'J-Pop', region: 'INTL', limit: 15 },
  { q: 'Official HIGE DANDism', country: 'JP', genre: 'J-Pop', region: 'INTL', limit: 15 },
  { q: 'Mrs. GREEN APPLE', country: 'JP', genre: 'J-Pop', region: 'INTL', limit: 15 },
  { q: 'Jay Chou', country: 'TW', genre: 'C-Pop', region: 'INTL', limit: 20 },
  { q: 'JJ Lin', country: 'TW', genre: 'C-Pop', region: 'INTL', limit: 15 },
  { q: 'G.E.M.', country: 'HK', genre: 'C-Pop', region: 'INTL', limit: 15 },
];

async function searchItunes(term, country = 'VN', limit = 25) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&entity=song&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map((r) => ({
    title: r.trackName || '',
    artist: r.artistName || '',
    album: r.collectionName || '',
    duration_ms: Number(r.trackTimeMillis || 0),
    cover_url: (r.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
    release_date: r.releaseDate || null,
    genre_raw: r.primaryGenreName || '',
    preview_url: r.previewUrl || '',
    source_provider: 'itunes',
    external_id: String(r.trackId || ''),
  }));
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
  const db = mongoose.connection.db;
  const existing = await db.collection('tracks').find({ deleted_at: null }, { projection: { title: 1, duration_ms: 1, source_key: 1 } }).toArray();
  await mongoose.disconnect();

  const existingCount = existing.length;
  const needed = Math.max(0, TARGET_TOTAL - existingCount) + EXTRA_BUFFER;
  console.log(`[DB] Existing cloud tracks: ${existingCount} | Target total: ${TARGET_TOTAL} -> Collecting ${needed} new candidates (incl. +${EXTRA_BUFFER} buffer)...`);

  let maxSongNum = 0;
  const seenNorm = new Set();
  for (const t of existing) {
    seenNorm.add(norm(t.title));
    const m = /^cloudinary:song_(\d+)$/.exec(t.source_key || '');
    if (m) maxSongNum = Math.max(maxSongNum, Number(m[1]));
  }

  const candidates = [];
  const maxVn = Math.ceil(needed * 0.52);
  let vnAddedTotal = 0;
  for (const spec of ARTIST_QUERIES) {
    if (candidates.length >= needed) break;
    if (spec.region === 'VN' && vnAddedTotal >= maxVn) continue;
    const rows = await searchItunes(spec.q, spec.country, spec.limit);
    let added = 0;
    for (const r of rows) {
      if (spec.region === 'VN' && vnAddedTotal >= maxVn) break;
      if (!r.title || !r.artist || r.duration_ms < 60000 || r.duration_ms > 480000) continue;
      if (NOISE_RE.test(r.title) || NOISE_RE.test(r.album)) continue;
      const nk = norm(r.title);
      if (!nk || seenNorm.has(nk)) continue;
      seenNorm.add(nk);

      maxSongNum += 1;
      const songCode = `song_${String(maxSongNum).padStart(4, '0')}`;
      candidates.push({
        song_code: songCode,
        title: r.title.trim(),
        artist: r.artist.trim(),
        album: (r.album || r.title).trim(),
        duration_ms: r.duration_ms,
        genre: spec.genre,
        region: spec.region,
        language: spec.region === 'VN' ? 'vi' : (spec.country === 'KR' ? 'ko' : spec.country === 'JP' ? 'ja' : spec.country === 'TW' || spec.country === 'HK' ? 'zh' : 'en'),
        cover_url: r.cover_url,
        release_date: r.release_date,
        source_provider: r.source_provider,
        external_id: r.external_id,
        itunes_preview_url: r.preview_url,
      });
      added++;
      if (spec.region === 'VN') vnAddedTotal++;
      if (candidates.length >= needed) break;
    }
    console.log(`  + ${spec.q} (${spec.genre}): +${added} | total=${candidates.length}/${needed}`);
    await new Promise((res) => setTimeout(res, 250));
  }

  const outJson = path.join(STAGING_DIR, 'candidates_for_1000.json');
  const outCsv = path.join(STAGING_DIR, 'candidates_for_1000.csv');
  fs.writeFileSync(outJson, JSON.stringify({ existing_count: existingCount, target_total: TARGET_TOTAL, candidates }, null, 2), 'utf8');

  const csvLines = ['song_code,region,genre,title,artist,album,duration_ms,language,search_query'];
  for (const c of candidates) {
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    csvLines.push([c.song_code, c.region, c.genre, esc(c.title), esc(c.artist), esc(c.album), c.duration_ms, c.language, esc(`${c.title} - ${c.artist}`)].join(','));
  }
  fs.writeFileSync(outCsv, '\uFEFF' + csvLines.join('\n'), 'utf8');

  const vnCount = candidates.filter((c) => c.region === 'VN').length;
  const intlCount = candidates.filter((c) => c.region !== 'VN').length;
  console.log(`\n[DONE] Saved ${candidates.length} candidates (VN=${vnCount}, INTL=${intlCount}) to:\n  - ${outJson}\n  - ${outCsv}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
