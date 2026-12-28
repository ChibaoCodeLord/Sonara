import 'dotenv/config';
import { connectDB } from '../src/config/db.js';
import {
  User, Artist, Album, Track, TrackArtist, AlbumTrack, AlbumArtist,
  Playlist, PlaylistTrack, LikedTrack, FollowedArtist, Genre, ContentReport,
  CreatorApplication, ArtistClaim, DmcaNotice, HumLog, Transaction,
  PromoCode, CreatorPayout, UserNotification, AdminAuditLog
} from '../src/models/index.js';
import { ensureDefaultSeeds } from '../src/services/admin/adminPlatform.service.js';

async function upsertUser({ email, password, display_name, role, admin_tier, plan = 'free', bio = '' }) {
  let user = await User.findOne({ email });
  if (!user) {
    user = new User({ email, display_name, role, ...(role === 'admin' ? { admin_tier: admin_tier || 'super_admin' } : {}), plan, bio, status: 'active', onboarding_completed: true, password_hash: password });
  } else {
    user.display_name = display_name;
    user.role = role;
    user.admin_tier = role === 'admin' ? (admin_tier || 'super_admin') : undefined;
    user.plan = plan;
    user.bio = bio;
    user.status = 'active';
    user.onboarding_completed = true;
    user.password_hash = password;
  }
  await user.save();
  return user;
}

try {
  await connectDB();
  await ensureDefaultSeeds();

  // 1. Seed Users for all 3 roles + 1 pending creator applicant
  const listener = await upsertUser({
    email: 'user@sonara.vn',
    password: 'Sonara@123',
    display_name: 'Minh Anh',
    role: 'user',
    plan: 'individual',
    bio: 'Thích Indie Việt, Acoustic và hay tìm nhạc bằng Hum.',
  });

  const creator = await upsertUser({
    email: 'creator@sonara.vn',
    password: 'Sonara@123',
    display_name: 'Trần Minh Khôi',
    role: 'creator',
    plan: 'individual',
    bio: 'Nhạc sĩ & Producer độc lập tại TP. Hồ Chí Minh.',
  });

  const applicant = await upsertUser({
    email: 'applicant@sonara.vn',
    password: 'Sonara@123',
    display_name: 'Lâm Bảo Ngọc',
    role: 'user',
    plan: 'free',
    bio: 'Ca sĩ trẻ dòng nhạc Ballad & Pop.',
  });

  const admin = await upsertUser({
    email: 'admin@sonara.vn',
    password: 'Admin@123456',
    display_name: 'Quản trị viên Sonara',
    role: 'admin',
    admin_tier: 'super_admin',
    plan: 'individual',
  });

  await upsertUser({
    email: 'moderator@sonara.vn',
    password: 'Admin@123456',
    display_name: 'Kiểm duyệt viên Hương',
    role: 'admin',
    admin_tier: 'moderator',
  });

  // 2. Seed Genres
  const genreSeeds = [
    { name: 'V-Pop', slug: 'v-pop', active: true },
    { name: 'Indie Việt', slug: 'indie-viet', active: true },
    { name: 'Ballad', slug: 'ballad', active: true },
    { name: 'Rap / Hip-Hop', slug: 'rap-hip-hop', active: true },
    { name: 'R&B', slug: 'r-and-b', active: true },
    { name: 'Acoustic', slug: 'acoustic', active: true },
  ];
  for (const g of genreSeeds) {
    await Genre.updateOne({ slug: g.slug }, { $set: g }, { upsert: true });
  }

  // 3. Seed Managed Artist Profiles for Creator
  const artist1 = await Artist.findOneAndUpdate(
    { source_key: 'seed:artist:tran_minh_khoi' },
    {
      $set: {
        name: 'Trần Minh Khôi',
        biography: 'Nghệ sĩ Indie Pop & Acoustic tại TP. Hồ Chí Minh với các ca khúc mang âm hưởng phố thị.',
        image_url: '/images/sonara_ai_mix.jpg',
        verified: true,
        followers_count: 12480,
        owner_user_id: creator._id,
        genres: ['Indie Việt', 'Acoustic'],
        social_links: { instagram: 'https://instagram.com/tranminhkhoi.music' },
        team_members: [
          { user_id: creator._id, email: creator.email, name: creator.display_name, role: 'owner' },
        ],
      },
    },
    { upsert: true, new: true }
  );

  const artist2 = await Artist.findOneAndUpdate(
    { source_key: 'seed:artist:nhom_gio_bac' },
    {
      $set: {
        name: 'Nhóm Gió Bắc',
        biography: 'Ban nhạc Indie/Ambient từ Hà Nội.',
        image_url: '/images/bau_troi_moi.jpg',
        verified: false,
        followers_count: 4310,
        owner_user_id: creator._id,
        genres: ['Indie Việt', 'Ambient'],
        team_members: [
          { user_id: creator._id, email: creator.email, name: creator.display_name, role: 'owner' },
        ],
      },
    },
    { upsert: true, new: true }
  );

  // 4. Seed Creator Tracks across all review statuses (PUBLISHED, PENDING_REVIEW, DRAFT, REJECTED)
  const trackSpecs = [
    {
      source_key: 'seed:track:ca_phe_da',
      title: 'Cà Phê Đá Không Đường (Acoustic Session)',
      genre: 'Indie Việt',
      duration_ms: 194000,
      audio_url: '/audio/acoustic.wav',
      cover_url: '/images/sonara_ai_mix.jpg',
      status: 'active',
      moderation_status: 'PUBLISHED',
      review_status: 'PUBLISHED',
      play_count: 14820,
      popularity: 92,
      isrc: 'VN-SNR-26-00101',
      synced_lyrics: [
        { time_ms: 0, text: 'Sáng thứ bảy ngồi bên cửa sổ kính mờ' },
        { time_ms: 6500, text: 'Ly cà phê nhỏ giọt chậm rãi như lời hứa' },
        { time_ms: 13200, text: 'Phố vẫn đông người qua mà lòng chợt yên' },
      ],
    },
    {
      source_key: 'seed:track:nang_co_mang_em_ve',
      title: 'Nắng Có Mang Em Về (feat. Lâm Bảo Ngọc)',
      genre: 'V-Pop',
      duration_ms: 227000,
      audio_url: '/audio/bau_troi_moi.wav',
      cover_url: '/images/bau_troi_moi.jpg',
      status: 'active',
      moderation_status: 'PUBLISHED',
      review_status: 'PUBLISHED',
      play_count: 28490,
      popularity: 96,
      isrc: 'VN-SNR-26-00102',
      synced_lyrics: [
        { time_ms: 0, text: 'Chiều buông nghiêng qua mái ngói cũ' },
        { time_ms: 7000, text: 'Nắng có mang em về qua ngõ nhỏ hôm nào' },
      ],
    },
    {
      source_key: 'seed:track:tin_hieu_tang_thuong',
      title: 'Tín Hiệu Từ Tầng Thượng (Midnight Mix)',
      genre: 'R&B',
      duration_ms: 218000,
      audio_url: '/audio/lofi.wav',
      cover_url: '/images/sonara_ai_mix.jpg',
      status: 'unreleased',
      moderation_status: 'UNRELEASED',
      review_status: 'PENDING_REVIEW',
      play_count: 0,
      isrc: 'VN-SNR-26-00103',
    },
    {
      source_key: 'seed:track:mua_thang_muoi_demo',
      title: 'Mưa Tháng Mười (Demo)',
      genre: 'Ballad',
      duration_ms: 185000,
      audio_url: '/audio/ambient.wav',
      cover_url: '/images/bau_troi_moi.jpg',
      status: 'hidden',
      moderation_status: 'BANNED',
      review_status: 'REJECTED',
      rejection_reason: 'Audio có đoạn nhiễu ở 01:12 và ảnh bìa chưa đạt 3000×3000px.',
      play_count: 0,
      isrc: 'VN-SNR-26-00104',
    },
  ];

  const seededTracks = [];
  for (const spec of trackSpecs) {
    const tr = await Track.findOneAndUpdate(
      { source_key: spec.source_key },
      {
        $set: {
          ...spec,
          catalog_source: 'creator',
          catalog_dataset: 'creator-studio',
          creator_id: creator._id,
          artist_profile_id: artist1._id,
          hum_index_opt_in: true,
          imported_at: new Date(),
          credits: { writer: 'Trần Minh Khôi', producer: 'Khang Minh Studio' },
          royalty_splits: [{ name: 'Trần Minh Khôi', percent: 100 }],
          catalog_metadata: {
            region: 'VN',
            artists: [{ id: String(artist1._id), name: artist1.name, image_url: artist1.image_url }],
            album: 'Góc Quán Quen',
          },
        },
      },
      { upsert: true, new: true }
    );
    await TrackArtist.updateOne(
      { track_id: tr._id, artist_id: artist1._id },
      { $setOnInsert: { role: 'main_artist' } },
      { upsert: true }
    );
    seededTracks.push(tr);
  }

  // 5. Seed Album for Creator
  const album = await Album.findOneAndUpdate(
    { source_key: 'seed:album:goc_quan_quen' },
    {
      $set: {
        title: 'Góc Quán Quen',
        album_type: 'ep',
        cover_url: '/images/sonara_ai_mix.jpg',
        release_date: new Date('2026-11-28'),
        label: 'Sonara Indie Collective',
        total_tracks: 2,
        creator_id: creator._id,
        artist_profile_id: artist1._id,
      },
    },
    { upsert: true, new: true }
  );
  await AlbumArtist.updateOne({ album_id: album._id, artist_id: artist1._id }, { $setOnInsert: { role: 'main_artist' } }, { upsert: true });
  await AlbumTrack.updateOne({ album_id: album._id, track_id: seededTracks[0]._id }, { $set: { disc_number: 1, track_number: 1 } }, { upsert: true });
  await AlbumTrack.updateOne({ album_id: album._id, track_id: seededTracks[1]._id }, { $set: { disc_number: 1, track_number: 2 } }, { upsert: true });

  // 6. Seed Listener Data (Playlists, Liked, Followed, Notifications, HumLog, Transaction)
  const playlist = await Playlist.findOneAndUpdate(
    { owner_id: listener._id, name: 'Đêm Sài Gòn Chill' },
    {
      $set: {
        description: 'Những bản Acoustic & Indie nhẹ nhàng cuối ngày.',
        is_public: true,
        image_url: '/images/sonara_ai_mix.jpg',
      },
    },
    { upsert: true, new: true }
  );
  await PlaylistTrack.updateOne({ playlist_id: playlist._id, track_id: seededTracks[0]._id }, { $set: { position: 0 } }, { upsert: true });
  await PlaylistTrack.updateOne({ playlist_id: playlist._id, track_id: seededTracks[1]._id }, { $set: { position: 1 } }, { upsert: true });
  await LikedTrack.updateOne({ user_id: listener._id, track_id: seededTracks[0]._id }, { $setOnInsert: { liked_at: new Date() } }, { upsert: true });
  await FollowedArtist.updateOne({ user_id: listener._id, artist_id: artist1._id }, { $setOnInsert: { followed_at: new Date() } }, { upsert: true });

  if (await UserNotification.countDocuments({ user_id: listener._id }) === 0) {
    await UserNotification.insertMany([
      { user_id: listener._id, category: 'new_release', title: 'Trần Minh Khôi vừa phát hành bản mới', description: 'Nghe ngay "Cà Phê Đá Không Đường (Acoustic Session)"', href: `/track/${seededTracks[0]._id}` },
      { user_id: listener._id, category: 'hum_match', title: 'Lịch sử Hum đã được đồng bộ', description: 'Bạn có thể nghe lại hoặc xóa bản hum bất cứ lúc nào.', href: '/library?tab=hum' },
    ]);
  }

  if (await HumLog.countDocuments({ user_id: listener._id }) === 0) {
    await HumLog.create({
      user_id: listener._id,
      mode: 'hum',
      duration_ms: 8400,
      matched_track_id: seededTracks[1]._id,
      confidence: 94,
      match_offset_ms: 34000,
      status: 'matched',
      feedback: 'correct',
      latency_ms: 158,
      audio_saved: true,
    });
  }

  // 7. Seed Creator Applications, Claims, Reports, DMCA, Payouts, Promos, Transactions
  if (await CreatorApplication.countDocuments({ user_id: applicant._id }) === 0) {
    await CreatorApplication.create({
      user_id: applicant._id,
      artist_name: 'Lâm Bảo Ngọc',
      genres: ['V-Pop', 'Ballad'],
      bio: 'Ca sĩ trẻ hoạt động tại Hà Nội.',
      verification_method: 'social_link',
      identity_doc_ref: 'https://youtube.com/@lambaongoc.official',
      status: 'PENDING',
    });
  }

  if (await ArtistClaim.countDocuments({ user_id: applicant._id }) === 0) {
    await ArtistClaim.create({
      user_id: applicant._id,
      artist_id: artist2._id,
      evidence_note: 'Tôi là thành viên sáng lập ban nhạc Gió Bắc, có email quản trị kênh phân phối.',
      evidence_url: 'https://open.spotify.com/artist/demo',
      status: 'PENDING',
    });
  }

  if (await DmcaNotice.countDocuments({ track_id: seededTracks[0]._id }) === 0) {
    await DmcaNotice.create({
      track_id: seededTracks[0]._id,
      creator_id: creator._id,
      claimant_name: 'Đơn vị bản quyền XYZ',
      claimant_email: 'legal@xyzmusic.vn',
      reason: 'Yêu cầu xác minh quyền sử dụng đoạn hòa âm acoustic ở 0:30.',
      status: 'OPEN',
    });
  }

  if (await ContentReport.countDocuments({ track_id: seededTracks[1]._id, user_id: listener._id }) === 0) {
    await ContentReport.create({
      user_id: listener._id,
      track_id: seededTracks[1]._id,
      reason: 'WRONG_METADATA',
      description: 'Tên nghệ sĩ góp giọng cần ghi đầy đủ dấu.',
      status: 'PENDING',
    });
  }

  if (await CreatorPayout.countDocuments({ user_id: creator._id }) === 0) {
    await CreatorPayout.create({
      user_id: creator._id,
      artist_id: artist1._id,
      amount_vnd: 3500000,
      bank_name: 'Vietcombank',
      account_number_masked: '•••• 4812',
      account_holder: 'TRAN MINH KHOI',
      status: 'PROCESSED',
    });
  }

  await PromoCode.updateOne({ code: 'SONARA20' }, { $set: { code: 'SONARA20', discount_percent: 20, max_uses: 500, active: true } }, { upsert: true });
  await PromoCode.updateOne({ code: 'TET2027' }, { $set: { code: 'TET2027', discount_percent: 35, max_uses: 200, active: true } }, { upsert: true });

  if (await Transaction.countDocuments({ user_id: listener._id }) === 0) {
    await Transaction.create({
      user_id: listener._id,
      plan_code: 'individual',
      amount_vnd: 59000,
      method: 'vnpay',
      status: 'PAID',
      reference: 'SNR-SEED2026',
    });
  }

  await AdminAuditLog.create({
    actor_id: admin._id,
    action: 'SEED_DATA_INITIALIZED',
    target_id: creator._id,
    target_type: 'user',
    after: { seeded_at: new Date().toISOString() },
  });

  console.log('\n=== SEED DỮ LIỆU SONARA THÀNH CÔNG ===');
  console.log('1. Người nghe (User):       user@sonara.vn      / Sonara@123');
  console.log('2. Nhà sáng tạo (Creator):  creator@sonara.vn   / Sonara@123');
  console.log('3. Quản trị viên (Admin):   admin@sonara.vn     / Admin@123456');
  console.log('4. Moderator (Admin):       moderator@sonara.vn / Admin@123456');
  console.log('5. User chờ duyệt Creator:  applicant@sonara.vn / Sonara@123');
  console.log('Mã giảm giá test checkout:  SONARA20 (20%), TET2027 (35%)');
  process.exit(0);
} catch (err) {
  console.error('Lỗi seed dữ liệu:', err);
  process.exit(1);
}
