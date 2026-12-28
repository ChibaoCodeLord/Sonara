import dns from 'dns';
dns.setServers(['1.1.1.1', '8.8.8.8']);

import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

const INDEXED_JSON = path.resolve(
  process.env.QBH_DATA_DIR || 'E:/HOCKY7/PBL6/SORANA-CODE/Sonara_Outside/qbh_data',
  'catalog_library/indexed_tracks_997.json',
);

async function main() {
  const data = JSON.parse(fs.readFileSync(INDEXED_JSON, 'utf8'));
  const items = data.items || [];
  if (!items.length) throw new Error('No indexed items found in indexed_tracks_997.json');
  console.log(`[LOAD] ${items.length} verified V8-indexed catalog tracks.`);

  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 12000 });
  const db = mongoose.connection.db;
  const now = new Date();

  const ops = items.map((it) => ({
    updateOne: {
      filter: { _id: new mongoose.Types.ObjectId(it.track_id), deleted_at: null },
      update: {
        $set: {
          qbh_indexed: true,
          qbh_indexed_at: now,
          qbh_model_code: 'qbh_v8',
          qbh_source_file: it.filename,
        },
      },
    },
  }));

  const bulkRes = await db.collection('tracks').bulkWrite(ops, { ordered: false });
  const indexedTrue = await db.collection('tracks').countDocuments({ deleted_at: null, qbh_indexed: true });
  const indexedFalse = await db.collection('tracks').countDocuments({ deleted_at: null, qbh_indexed: { $ne: true } });

  console.log(`[SYNC] matched=${bulkRes.matchedCount} modified=${bulkRes.modifiedCount}`);
  console.log(`[DB]   qbh_indexed=true: ${indexedTrue} | qbh_indexed=false: ${indexedFalse}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
