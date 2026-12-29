/**
 * Lossless MongoDB Checkpoint (Backup & Rollback) using EJSON (preserves ObjectId, Date, etc.).
 *
 * Usage:
 *   Backup:   node scripts/db_checkpoint.mjs --backup
 *   Restore:  node scripts/db_checkpoint.mjs --restore backups/checkpoint_<timestamp>
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { ENV } from '../src/config/env.js';

const { EJSON } = mongoose.mongo.BSON;
const BACKEND_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BACKUPS_ROOT = path.join(BACKEND_ROOT, 'backups');

async function backup() {
  await mongoose.connect(ENV.MONGO_URI);
  const db = mongoose.connection.db;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(BACKUPS_ROOT, `checkpoint_${stamp}`);
  await fs.mkdir(outDir, { recursive: true });

  const collections = await db.listCollections().toArray();
  const manifest = {
    created_at: new Date().toISOString(),
    db_name: db.databaseName,
    collections: [],
  };

  for (const col of collections) {
    if (col.name.startsWith('system.')) continue;
    const docs = await db.collection(col.name).find({}).toArray();
    const outPath = path.join(outDir, `${col.name}.ejson`);
    await fs.writeFile(outPath, EJSON.stringify(docs, { relaxed: false }), 'utf8');
    manifest.collections.push({ name: col.name, count: docs.length, file: `${col.name}.ejson` });
    console.log(`  [BACKUP] ${col.name}: ${docs.length} docs`);
  }

  await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\nCHECKPOINT SAVED: ${outDir}`);
  console.log(`To rollback later: node scripts/db_checkpoint.mjs --restore "${outDir}"`);
  await mongoose.disconnect();
}

async function restore(targetDir) {
  const dir = path.isAbsolute(targetDir) ? targetDir : path.resolve(BACKEND_ROOT, targetDir);
  const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  await mongoose.connect(ENV.MONGO_URI);
  const db = mongoose.connection.db;
  console.log(`Restoring checkpoint from ${dir} (${manifest.collections.length} collections)...`);

  for (const entry of manifest.collections) {
    const raw = await fs.readFile(path.join(dir, entry.file), 'utf8');
    const docs = EJSON.parse(raw);
    const col = db.collection(entry.name);
    await col.deleteMany({});
    if (docs.length > 0) {
      await col.insertMany(docs, { ordered: false });
    }
    console.log(`  [RESTORED] ${entry.name}: ${docs.length} docs`);
  }

  console.log('\nROLLBACK COMPLETE! Database restored to checkpoint.');
  await mongoose.disconnect();
}

const args = process.argv.slice(2);
if (args.includes('--restore')) {
  const idx = args.indexOf('--restore');
  const dir = args[idx + 1];
  if (!dir) {
    console.error('Usage: node scripts/db_checkpoint.mjs --restore <checkpoint_dir>');
    process.exit(1);
  }
  restore(dir).catch(err => { console.error('Restore failed:', err); process.exit(1); });
} else {
  backup().catch(err => { console.error('Backup failed:', err); process.exit(1); });
}
