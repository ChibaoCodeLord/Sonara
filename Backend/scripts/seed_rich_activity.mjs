import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { ENV } from '../src/config/env.js';
import {
  User,
  Track,
  Artist,
  LikedTrack,
  FollowedArtist,
  Playlist,
  PlaylistTrack,
  ListeningHistory,
  SearchHistory,
  UserNotification,
  Transaction,
  ContentReport,
} from '../src/models/index.js';
import { ensureDefaultSeeds } from '../src/services/adminPlatform.service.js';

const DEMO_USERS = [
  { email: 'demo.fullapi@sonara.vn', display_name: 'Xuân Bách (Full API Demo)', plan: 'individual', bio: 'Tài khoản trình diễn chế độ Full API trên Sonara' },
  { email: 'minh.anh@sonara.vn', display_name: 'Nguyễn Minh Anh', plan: 'individual', bio: 'Yêu V-Pop và Indie Việt' },
  { email: 'hoang.nam@sonara.vn', display_name: 'Trần Hoàng Nam', plan: 'student', bio: 'Nghe nhạc mỗi tối khi code' },
  { email: 'thu.ha@sonara.vn', display_name: 'Lê Thu Hà', plan: 'family', bio: 'Ballad & Acoustic' },
  { email: 'quoc.bao@sonara.vn', display_name: 'Phạm Quốc Bảo', plan: 'free', bio: 'EDM & US-UK Pop' },
  { email: 'khanh.linh@sonara.vn', display_name: 'Vũ Khánh Linh', plan: 'individual', bio: 'K-Pop & R&B' },
  { email: 'duc.anh@sonara.vn', display_name: 'Đỗ Đức Anh', plan: 'student', bio: 'Hip-Hop & Chill' },
  { email: 'ngoc.mai@sonara.vn', display_name: 'Bùi Ngọc Mai', plan: 'free', bio: 'Nhạc phim & OST' },
  { email: 'tuan.kiet@sonara.vn', display_name: 'Hoàng Tuấn Kiệt', plan: 'individual', bio: 'Rock & Synthwave' },
  { email: 'phuong.thao@sonara.vn', display_name: 'Đặng Phương Thảo', plan: 'free', bio: 'Playlist cuối tuần' },
  { email: 'gia.huy@sonara.vn', display_name: 'Lý Gia Huy', plan: 'student', bio: 'Lofi & Study beats' },
  { email: 'thuy.duong@sonara.vn', display_name: 'Ngô Thùy Dương', plan: 'individual', bio: 'Top Charts watcher' },
];

const VN_DIACRITICS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

function isVietnameseTrack(track) {
  const meta = track.catalog_metadata || {};
  if (meta.region === 'VN') return true;
  if (meta.region === 'INTL') return false;
  const text = `${track.title || ''} ${meta.genre || ''} ${(meta.artists || []).map(a => a.name).join(' ')}`;
  if (/v-pop|viet|indie việt|nhạc việt/i.test(text)) return true;
  return VN_DIACRITICS.test(text);
}

async function main() {
  await mongoose.connect(ENV.MONGO_URI);
  console.log('Connected to MongoDB:', ENV.MONGO_URI.replace(/\/\/[^@]+@/, '//***@'));

  await ensureDefaultSeeds();

  // 1. Ensure users exist
  const users = [];
  for (const spec of DEMO_USERS) {
    let u = await User.findOne({ email: spec.email });
    if (!u) {
      u = await User.create({
        email: spec.email,
        password_hash: 'Sonara123!',
        display_name: spec.display_name,
        plan: spec.plan,
        bio: spec.bio,
        onboarding_completed: true,
        status: 'active',
        role: 'user',
      });
    }
    users.push(u);
  }
  const showcaseUser = users[0];
  console.log(`Users ready: ${users.length} (showcase: ${showcaseUser.email} / Sonara123!)`);

  // 2. Fetch active public tracks & classify VN vs INTL + mark spotlight
  const allTracks = await Track.find({ status: 'active', deleted_at: null }).limit(1000).lean();
  if (!allTracks.length) {
    throw new Error('No active tracks in MongoDB to seed activity against.');
  }

  const vnTracks = [];
  const intlTracks = [];
  const regionOps = [];
  for (const t of allTracks) {
    const vn = isVietnameseTrack(t);
    const region = vn ? 'VN' : 'INTL';
    if (vn) vnTracks.push(t);
    else intlTracks.push(t);
    if (t.catalog_metadata?.region !== region) {
      regionOps.push({
        updateOne: {
          filter: { _id: t._id },
          update: { $set: { 'catalog_metadata.region': region } },
        },
      });
    }
  }
  if (regionOps.length) {
    await Track.bulkWrite(regionOps);
  }
  console.log(`Classified tracks: VN=${vnTracks.length}, INTL=${intlTracks.length} (updated ${regionOps.length})`);

  // Mark 10 spotlight tracks (5 VN + 5 INTL)
  const spotlightPool = [...vnTracks.slice(0, 5), ...intlTracks.slice(0, 5)];
  if (spotlightPool.length) {
    await Track.updateMany(
      { _id: { $in: spotlightPool.map(t => t._id) } },
      { $set: { 'catalog_metadata.is_spotlight': true } }
    );
  }

  // 3. Seed rich ListeningHistory (idempotent: replace previous seed_rich_* records)
  await ListeningHistory.deleteMany({ play_id: /^seed_rich_/ });

  const now = Date.now();
  const DAY = 86400_000;
  const historyDocs = [];
  const popularityBump = new Map();

  function seedChartGroup(pool, prefix, maxTracks = 30) {
    const selected = pool.slice(0, Math.min(maxTracks, pool.length));
    selected.forEach((track, idx) => {
      // Zipf-like listen distribution so Top 1..30 looks realistic & smooth
      const weekListens = Math.max(4, Math.round(42 * Math.pow(0.89, idx)));
      const monthExtra = Math.max(3, Math.round(25 * Math.pow(0.91, idx)));
      const dur = Math.max(120_000, Number(track.duration_ms) || 210_000);

      for (let k = 0; k < weekListens; k++) {
        const u = users[(idx + k) % users.length];
        const ageMs = Math.floor(((k * 17 + idx * 13) % 160) * 3600_000); // within last 6.6 days
        const ts = new Date(now - ageMs);
        historyDocs.push({
          user_id: u._id,
          track_id: track._id,
          play_id: `seed_rich_${prefix}_w_${idx}_${k}`,
          played_at: ts,
          completed_at: ts,
          listened_ms: Math.round(dur * 0.92),
          completed: true,
          source: k % 3 === 0 ? 'charts' : k % 3 === 1 ? 'library' : 'search',
        });
      }
      for (let k = 0; k < monthExtra; k++) {
        const u = users[(idx * 3 + k) % users.length];
        const ageMs = 8 * DAY + Math.floor(((k * 11 + idx * 7) % 20) * DAY); // 8..28 days ago
        const ts = new Date(now - ageMs);
        historyDocs.push({
          user_id: u._id,
          track_id: track._id,
          play_id: `seed_rich_${prefix}_m_${idx}_${k}`,
          played_at: ts,
          completed_at: ts,
          listened_ms: Math.round(dur * 0.88),
          completed: true,
          source: 'home',
        });
      }
      popularityBump.set(String(track._id), weekListens + monthExtra);
    });
  }

  seedChartGroup(vnTracks, 'vn', 30);
  seedChartGroup(intlTracks, 'intl', 30);

  if (historyDocs.length) {
    await ListeningHistory.insertMany(historyDocs, { ordered: false });
  }
  const popOps = [...popularityBump.entries()].map(([id, count]) => ({
    updateOne: {
      filter: { _id: new mongoose.Types.ObjectId(id) },
      update: { $max: { popularity: count * 120 + 500 } },
    },
  }));
  if (popOps.length) await Track.bulkWrite(popOps);
  console.log(`Seeded ${historyDocs.length} completed ListeningHistory rows across ${users.length} users.`);

  // 4. Seed LikedTracks across users (showcaseUser gets 18 likes: 9 VN + 9 INTL)
  const likeDocs = [];
  const showcaseLikes = [...vnTracks.slice(0, 9), ...intlTracks.slice(0, 9)];
  for (let uIdx = 0; uIdx < users.length; uIdx++) {
    const u = users[uIdx];
    const pool = uIdx === 0 ? showcaseLikes : [...vnTracks.slice(uIdx, uIdx + 6), ...intlTracks.slice(uIdx, uIdx + 6)];
    for (let i = 0; i < pool.length; i++) {
      likeDocs.push({
        updateOne: {
          filter: { user_id: u._id, track_id: pool[i]._id },
          update: { $setOnInsert: { user_id: u._id, track_id: pool[i]._id, added_at: new Date(now - i * 3600_000) } },
          upsert: true,
        },
      });
    }
  }
  if (likeDocs.length) await LikedTrack.bulkWrite(likeDocs);
  console.log(`Seeded LikedTracks (${likeDocs.length} user-track pairs).`);

  // 5. Seed FollowedArtists
  const artists = await Artist.find().limit(25).lean();
  const followOps = [];
  for (let uIdx = 0; uIdx < users.length; uIdx++) {
    const u = users[uIdx];
    const pick = uIdx === 0 ? artists.slice(0, 8) : artists.slice(uIdx % 10, (uIdx % 10) + 5);
    for (const a of pick) {
      followOps.push({
        updateOne: {
          filter: { user_id: u._id, artist_id: a._id },
          update: { $setOnInsert: { user_id: u._id, artist_id: a._id, followed_at: new Date(now - uIdx * DAY) } },
          upsert: true,
        },
      });
    }
  }
  if (followOps.length) await FollowedArtist.bulkWrite(followOps);
  // Update denormalized followers_count
  for (const a of artists) {
    const cnt = await FollowedArtist.countDocuments({ artist_id: a._id });
    await Artist.updateOne({ _id: a._id }, { $set: { followers_count: cnt } });
  }
  console.log(`Seeded FollowedArtists across ${artists.length} artists.`);

  // 6. Seed 3 rich Playlists for showcaseUser
  const playlistSpecs = [
    { name: 'V-Pop Chill Đêm Khuya', description: 'Những bản V-Pop nhẹ nhàng để thư giãn cuối ngày.', is_public: true, tracks: vnTracks.slice(0, 10) },
    { name: 'US-UK Coding Focus', description: 'Nhạc quốc tế giữ nhịp tập trung khi lập trình.', is_public: true, tracks: intlTracks.slice(0, 10) },
    { name: 'Spotlight Sonara 2026', description: 'Tuyển tập những ca khúc nổi bật nhất tuần này.', is_public: false, tracks: spotlightPool.slice(0, 8) },
  ];
  for (const spec of playlistSpecs) {
    let pl = await Playlist.findOne({ owner_id: showcaseUser._id, name: spec.name });
    if (!pl) {
      pl = await Playlist.create({
        owner_id: showcaseUser._id,
        name: spec.name,
        description: spec.description,
        is_public: spec.is_public,
      });
    }
    await PlaylistTrack.deleteMany({ playlist_id: pl._id });
    if (spec.tracks.length) {
      await PlaylistTrack.insertMany(
        spec.tracks.map((t, pos) => ({
          playlist_id: pl._id,
          track_id: t._id,
          added_by: showcaseUser._id,
          position: pos,
        }))
      );
    }
  }
  console.log(`Seeded ${playlistSpecs.length} playlists for ${showcaseUser.email}.`);

  // 7. Seed SearchHistory for showcaseUser
  const keywords = ['Dancing Queen', 'Sơn Tùng', 'Alan Walker', 'Charlie Puth', 'V-Pop Chill', 'Ed Sheeran', 'ERIK'];
  await SearchHistory.deleteMany({ user_id: showcaseUser._id });
  await SearchHistory.insertMany(
    keywords.map((kw, i) => ({
      user_id: showcaseUser._id,
      keyword: kw,
      normalized: kw.normalize('NFC').toLowerCase(),
      searched_at: new Date(now - i * 7200_000),
    }))
  );

  // 8. Seed UserNotifications for showcaseUser
  await UserNotification.deleteMany({ user_id: showcaseUser._id, title: /^\[Sonara\]/ });
  await UserNotification.insertMany([
    {
      user_id: showcaseUser._id,
      category: 'new_release',
      title: '[Sonara] Bảng xếp hạng tuần mới đã cập nhật',
      description: 'Top 50 Việt Nam & Quốc tế tuần này đã sẵn sàng từ dữ liệu lượt nghe thật.',
      href: '/charts',
      read: false,
      created_at: new Date(now - 2 * 3600_000),
    },
    {
      user_id: showcaseUser._id,
      category: 'hum_match',
      title: '[Sonara] Hum Search v7.5 + v8 đã sẵn sàng trên 997 bài',
      description: 'Thử ngân nga 10 giây để trải nghiệm tìm kiếm 2 tầng siêu tốc.',
      href: '/search',
      read: false,
      created_at: new Date(now - 5 * 3600_000),
    },
    {
      user_id: showcaseUser._id,
      category: 'system',
      title: '[Sonara] Đã kích hoạt gói Sonara Cá nhân',
      description: 'Mã giao dịch SNR-DEMO2026 · 59.000đ',
      href: '/settings?tab=billing',
      read: true,
      created_at: new Date(now - 3 * DAY),
    },
  ]);

  // 9. Seed Billing Transactions for showcaseUser
  const existingTx = await Transaction.countDocuments({ user_id: showcaseUser._id });
  if (existingTx === 0) {
    await Transaction.insertMany([
      {
        user_id: showcaseUser._id,
        plan_code: 'individual',
        amount_vnd: 59000,
        discount_vnd: 0,
        promo_code: '',
        method: 'vnpay',
        status: 'PAID',
        reference: 'SNR-DEMO2026',
        created_at: new Date(now - 3 * DAY),
      },
      {
        user_id: showcaseUser._id,
        plan_code: 'student',
        amount_vnd: 29000,
        discount_vnd: 0,
        promo_code: 'SONARA20',
        method: 'momo',
        status: 'PAID',
        reference: 'SNR-DEMO2025',
        created_at: new Date(now - 33 * DAY),
      },
    ]);
  }

  // 10. Seed 2 sample Reports if none exist
  const existingReports = await ContentReport.countDocuments({ description: /^\[Demo\]/ });
  if (existingReports === 0 && vnTracks.length && intlTracks.length) {
    await ContentReport.insertMany([
      {
        reporter_id: users[1]._id,
        track_id: vnTracks[0]._id,
        reason: 'WRONG_METADATA',
        description: '[Demo] Tên nghệ sĩ feat cần bổ sung đầy đủ hơn.',
        status: 'pending',
      },
      {
        reporter_id: users[2]._id,
        track_id: intlTracks[0]._id,
        reason: 'BROKEN_AUDIO',
        description: '[Demo] Đoạn cuối bị nhỏ âm lượng trên bản di động.',
        status: 'pending',
      },
    ]).catch(() => {});
  }

  console.log('\n=== SEED RICH ACTIVITY COMPLETE ===');
  console.log('Demo Full-API Account: demo.fullapi@sonara.vn / Sonara123!');
  await mongoose.disconnect();
}

main().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});
