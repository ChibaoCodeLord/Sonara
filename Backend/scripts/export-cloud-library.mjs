import 'dotenv/config';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const OUT_DIR = path.resolve(
  process.env.QBH_EXTRAS_DIR || 'E:/HOCKY7/PBL6/SORANA-CODE/Sonara_Outside/qbh_extras/library_1000',
);
fs.mkdirSync(OUT_DIR, { recursive: true });

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;

  const tracks = await db.collection('tracks').find({
    deleted_at: null,
    status: 'active',
    audio_url: { $type: 'string', $ne: '' },
  }).sort({ source_key: 1, _id: 1 }).toArray();

  const trackIds = tracks.map((t) => t._id);
  const taRows = await db.collection('track_artists').find({ track_id: { $in: trackIds } }).toArray();
  const artistIds = [...new Set(taRows.map((r) => r.artist_id))];
  const artists = await db.collection('artists').find({ _id: { $in: artistIds } }).project({ name: 1 }).toArray();
  const artistNameById = new Map(artists.map((a) => [String(a._id), a.name]));

  const artistsByTrack = new Map();
  for (const r of taRows) {
    const tid = String(r.track_id);
    const name = artistNameById.get(String(r.artist_id));
    if (!name) continue;
    if (!artistsByTrack.has(tid)) artistsByTrack.set(tid, []);
    artistsByTrack.get(tid).push(name);
  }

  const usedCodes = new Set();
  const rows = tracks.map((t, idx) => {
    const m = /^cloudinary:(song_\d+)$/.exec(t.source_key || '');
    let songCode = m ? m[1] : `track_${String(idx + 1).padStart(4, '0')}`;
    while (usedCodes.has(songCode)) {
      songCode = `${songCode}_dup`;
    }
    usedCodes.add(songCode);

    const artistNames = artistsByTrack.get(String(t._id)) || t.catalog_metadata?.artists || [];
    return {
      track_id: String(t._id),
      song_code: songCode,
      filename: `${songCode}.mp3`,
      source_key: t.source_key || '',
      title: t.title || '',
      artist: Array.isArray(artistNames) ? artistNames.join(', ') : String(artistNames || ''),
      genre: t.genre || '',
      duration_ms: Number(t.duration_ms || 0),
      catalog_dataset: t.catalog_dataset || '',
      audio_url: t.audio_url || '',
    };
  });

  const jsonPath = path.join(OUT_DIR, 'manifest_1000.json');
  const csvPath = path.join(OUT_DIR, 'manifest_1000.csv');

  fs.writeFileSync(jsonPath, JSON.stringify({ total: rows.length, generated_at: new Date().toISOString(), tracks: rows }, null, 2));
  const headers = ['track_id', 'song_code', 'filename', 'source_key', 'title', 'artist', 'genre', 'duration_ms', 'catalog_dataset', 'audio_url'];
  const csvLines = [headers.join(','), ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(','))];
  fs.writeFileSync(csvPath, '\uFEFF' + csvLines.join('\n'), 'utf8');

  console.log(`[EXPORT] Wrote ${rows.length} active tracks to ${jsonPath} and ${csvPath}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
