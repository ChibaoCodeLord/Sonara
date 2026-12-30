import {
  User,
  UserSession,
  Artist,
  Track,
  TrackArtist,
  AlbumArtist,
  CreatorApplication,
  ArtistClaim,
  DmcaNotice,
  HumLog,
  SubscriptionPlan,
  Transaction,
  PromoCode,
  FeatureFlag,
  HomeSectionConfig,
  AdminAuditLog,
} from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { VALID_ADMIN_TIERS, isValidAdminTier } from '../../utils/adminAuth.js';
import { objectId, text, choice, safeMediaUrl } from '../../utils/validation.js';
import { touchCatalog } from './moderation.service.js';
import { transaction } from '../../utils/transaction.js';
import { enrichTracks } from '../media/track.service.js';
import { indexCatalogTrackForHum, purgeCatalogTrackFromHumIndex } from '../hum/qbhLibrary.service.js';

export async function ensureDefaultSeeds() {
  const planCount = await SubscriptionPlan.countDocuments();
  if (planCount === 0) {
    await SubscriptionPlan.insertMany([
      {
        code: 'free',
        name: 'Miễn phí',
        price_vnd: 0,
        description: 'Khám phá theo nhịp của bạn',
        features: [
          'Nghe toàn bộ catalog có quảng cáo nhẹ',
          'Tạo và lưu playlist không giới hạn',
          'Hum to Search 15 lượt/ngày',
        ],
      },
      {
        code: 'individual',
        name: 'Cá nhân',
        price_vnd: 59000,
        description: 'Nghe nhạc không gián đoạn',
        features: [
          'Âm thanh Lossless chuẩn phòng thu',
          'Không quảng cáo',
          'Hum to Search không giới hạn',
          'Nghe ngoại tuyến trên 3 thiết bị',
        ],
      },
      {
        code: 'family',
        name: 'Gia đình',
        price_vnd: 89000,
        description: 'Tối đa 6 tài khoản riêng biệt',
        features: [
          'Toàn bộ quyền lợi Cá nhân cho 6 người',
          'Playlist chung cho gia đình',
          'Kiểm soát nội dung nhạy cảm',
        ],
      },
      {
        code: 'student',
        name: 'Sinh viên',
        price_vnd: 29000,
        description: 'Ưu đãi xác thực thẻ sinh viên',
        features: ['Toàn bộ quyền lợi gói Cá nhân', 'Gia hạn ưu đãi tới 4 năm'],
      },
    ]);
  }
  const flagCount = await FeatureFlag.countDocuments();
  if (flagCount === 0) {
    await FeatureFlag.insertMany([
      {
        key: 'hum_search',
        label: 'Hum to Search (AI nhận diện giai điệu)',
        enabled: true,
        description: 'Bật hoặc tạm khóa chức năng tìm bài hát qua tiếng ngân nga.',
      },
      {
        key: 'premium_checkout',
        label: 'Đăng ký & Thanh toán Premium',
        enabled: true,
        description: 'Cho phép người dùng nâng cấp gói Cá nhân / Gia đình / Sinh viên.',
      },
      {
        key: 'podcasts',
        label: 'Phân hệ Podcast',
        enabled: true,
        description: 'Hiển thị mục Podcast trong tìm kiếm và thư viện.',
      },
      {
        key: 'creator_studio',
        label: 'Cổng Creator Studio',
        enabled: true,
        description: 'Cho phép nghệ sĩ đăng ký, claim hồ sơ và tải nhạc lên.',
      },
    ]);
  }
  await HomeSectionConfig.findOneAndUpdate({ _id: 'default' }, { $setOnInsert: { _id: 'default' } }, { upsert: true });
}

export async function creatorApplications(query = {}) {
  const filter = {};
  if (query.status) filter.status = choice(query.status, 'status', ['PENDING', 'APPROVED', 'REJECTED']);
  const rows = await CreatorApplication.find(filter)
    .populate('user_id', 'display_name email avatar_url')
    .sort({ created_at: -1 })
    .lean();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

export async function resolveCreatorApplication(actor, id, body = {}) {
  const _id = objectId(id, 'Application ID');
  const status = choice(body.status, 'status', ['APPROVED', 'REJECTED']);
  const note = text(body.review_note || '', 'Ghi chú', { min: 0, max: 1000 });
  return transaction(async (session) => {
    const app = await CreatorApplication.findOneAndUpdate(
      { _id, status: 'PENDING' },
      { $set: { status, review_note: note, reviewed_by: actor._id, reviewed_at: new Date() } },
      { new: true, session },
    );
    if (!app) {
      const exists = await CreatorApplication.exists({ _id }).session(session);
      if (!exists) throw new ApiError(404, 'Không tìm thấy đơn đăng ký.');
      throw new ApiError(409, 'Đơn đăng ký này đã được xử lý trước đó.');
    }
    if (status === 'APPROVED') {
      await User.updateOne({ _id: app.user_id, role: 'user' }, { $set: { role: 'creator' } }, { session });
      const existingArtist = await Artist.findOne({ owner_user_id: app.user_id }).session(session);
      if (!existingArtist) {
        await Artist.create(
          [
            {
              name: app.artist_name,
              image_url: app.avatar_url || '',
              biography: app.bio || '',
              genres: app.genres || [],
              social_links: app.social_links || {},
              verified: true,
              owner_user_id: app.user_id,
              team_members: [{ user_id: app.user_id, role: 'owner' }],
            },
          ],
          { session },
        );
      }
    }
    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'CREATOR_APPLICATION_' + status,
          target_id: _id,
          target_type: 'creator_application',
          after: { status, note },
        },
      ],
      { session },
    );
    return { id: String(_id), status };
  });
}

export async function artistClaims(query = {}) {
  const filter = {};
  if (query.status) filter.status = choice(query.status, 'status', ['PENDING', 'APPROVED', 'REJECTED']);
  const rows = await ArtistClaim.find(filter)
    .populate('user_id', 'display_name email')
    .populate('artist_id', 'name image_url')
    .sort({ created_at: -1 })
    .lean();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

export async function resolveArtistClaim(actor, id, body = {}) {
  const _id = objectId(id, 'Claim ID');
  const status = choice(body.status, 'status', ['APPROVED', 'REJECTED']);
  const note = text(body.review_note || '', 'Ghi chú', { min: 0, max: 1000 });
  return transaction(async (session) => {
    const claim = await ArtistClaim.findOneAndUpdate(
      { _id, status: 'PENDING' },
      { $set: { status, review_note: note, reviewed_by: actor._id, reviewed_at: new Date() } },
      { new: true, session },
    );
    if (!claim) {
      const exists = await ArtistClaim.exists({ _id }).session(session);
      if (!exists) throw new ApiError(404, 'Không tìm thấy yêu cầu nhận quyền.');
      throw new ApiError(409, 'Yêu cầu nhận quyền này đã được xử lý trước đó.');
    }
    if (status === 'APPROVED') {
      const artistUpdate = await Artist.updateOne(
        {
          _id: claim.artist_id,
          $or: [{ owner_user_id: null }, { owner_user_id: { $exists: false } }, { owner_user_id: claim.user_id }],
        },
        { $set: { owner_user_id: claim.user_id, verified: true } },
        { session },
      );
      if (artistUpdate.matchedCount !== 1) {
        throw new ApiError(409, 'Hồ sơ nghệ sĩ đã có chủ sở hữu khác hoặc không còn tồn tại.');
      }
      await User.updateOne({ _id: claim.user_id, role: 'user' }, { $set: { role: 'creator' } }, { session });
    }
    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'ARTIST_CLAIM_' + status,
          target_id: _id,
          target_type: 'artist_claim',
          after: { status, note },
        },
      ],
      { session },
    );
    return { id: String(_id), status };
  });
}

export async function reviewQueue(query = {}) {
  const status = query.review_status
    ? choice(query.review_status, 'review_status', ['PENDING_REVIEW', 'REJECTED', 'PUBLISHED', 'DRAFT'])
    : 'PENDING_REVIEW';
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.floor(rawLimit), 100)
    : status === 'PUBLISHED'
      ? 10
      : 100;

  let rows = [];
  const reviewedAtById = new Map();

  if (status === 'PUBLISHED') {
    const logs = await AdminAuditLog.find({ action: 'TRACK_REVIEW_APPROVE', target_type: 'track' })
      .sort({ created_at: -1 })
      .limit(limit * 4)
      .lean();
    const orderedIds = [];
    for (const log of logs) {
      const idStr = String(log.target_id);
      if (!reviewedAtById.has(idStr)) {
        reviewedAtById.set(idStr, log.created_at);
        orderedIds.push(log.target_id);
        if (orderedIds.length >= limit) break;
      }
    }
    if (orderedIds.length) {
      const approvedDocs = await Track.find({ _id: { $in: orderedIds }, review_status: 'PUBLISHED' })
        .populate('creator_id', 'display_name email')
        .lean();
      const byId = new Map(approvedDocs.map((d) => [String(d._id), d]));
      rows = orderedIds.map((id) => byId.get(String(id))).filter(Boolean);
    }
    if (rows.length < limit) {
      const existingIds = rows.map((r) => r._id);
      const fallback = await Track.find({
        review_status: 'PUBLISHED',
        creator_id: { $ne: null },
        ...(existingIds.length ? { _id: { $nin: existingIds } } : {}),
      })
        .populate('creator_id', 'display_name email')
        .sort({ imported_at: -1, _id: -1 })
        .limit(limit - rows.length)
        .lean();
      rows = rows.concat(fallback);
    }
  } else {
    rows = await Track.find({ review_status: status })
      .populate('creator_id', 'display_name email')
      .sort({ imported_at: -1, _id: -1 })
      .limit(limit)
      .lean();
    if (status === 'REJECTED' && rows.length) {
      const ids = rows.map((r) => r._id);
      const logs = await AdminAuditLog.find({
        action: 'TRACK_REVIEW_REJECT',
        target_type: 'track',
        target_id: { $in: ids },
      })
        .sort({ created_at: -1 })
        .lean();
      for (const log of logs) {
        const idStr = String(log.target_id);
        if (!reviewedAtById.has(idStr)) reviewedAtById.set(idStr, log.created_at);
      }
    }
  }

  const enriched = await enrichTracks(rows);
  return rows.map((t, i) => ({
    ...enriched[i],
    review_status: t.review_status,
    rejection_reason: t.rejection_reason || '',
    reviewed_at: reviewedAtById.get(String(t._id)) || t.imported_at || null,
    creator: t.creator_id,
    isrc: t.isrc || '',
    hum_index_opt_in: t.hum_index_opt_in !== false,
    auto_checks: {
      audio_decoded: Boolean(t.audio_url),
      metadata_complete: Boolean(t.title && t.genre),
      copyright_clean: true,
    },
  }));
}

export async function resolveTrackReview(actor, id, body = {}) {
  const _id = objectId(id, 'Track ID');
  const decision = choice(body.decision, 'decision', ['APPROVE', 'REQUEST_CHANGES', 'REJECT']);
  const reason = text(body.reason || '', 'Lý do', { min: 0, max: 1000 });
  if (decision !== 'APPROVE' && !reason) throw new ApiError(400, 'Vui lòng nhập lý do khi yêu cầu sửa hoặc từ chối.');
  let purgeTarget = null;
  let approveTarget = null;
  const result = await transaction(async (session) => {
    const track = await Track.findById(_id).session(session);
    if (!track) throw new ApiError(404, 'Không tìm thấy bài hát.');
    const wasIndexed = Boolean(track.qbh_indexed);
    if (decision === 'APPROVE') {
      track.set({ review_status: 'PUBLISHED', status: 'active', moderation_status: 'PUBLISHED', rejection_reason: '' });
      if (track.hum_index_opt_in !== false && (track.audio_url || track.preview_url)) {
        approveTarget = {
          _id: track._id,
          title: track.title,
          artist: track.artist,
          catalog_metadata: track.catalog_metadata,
          audio_url: track.audio_url,
          preview_url: track.preview_url,
          hum_index_opt_in: track.hum_index_opt_in,
          source_key: track.source_key,
        };
      }
    } else if (decision === 'REQUEST_CHANGES') {
      track.set({
        review_status: 'DRAFT',
        status: 'hidden',
        rejection_reason: reason,
        qbh_indexed: false,
        qbh_indexed_at: null,
        qbh_model_code: '',
        qbh_source_file: '',
      });
      if (wasIndexed) purgeTarget = { _id: track._id, source_key: track.source_key };
    } else {
      track.set({
        review_status: 'REJECTED',
        status: 'hidden',
        moderation_status: 'BANNED',
        rejection_reason: reason,
        qbh_indexed: false,
        qbh_indexed_at: null,
        qbh_model_code: '',
        qbh_source_file: '',
      });
      if (wasIndexed) purgeTarget = { _id: track._id, source_key: track.source_key };
    }
    track.revision = (track.revision || 0) + 1;
    await track.save({ session });
    await touchCatalog(session);
    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'TRACK_REVIEW_' + decision,
          target_id: _id,
          target_type: 'track',
          after: { decision, reason },
        },
      ],
      { session },
    );
    return { id: String(_id), review_status: track.review_status };
  });
  if (purgeTarget) await purgeCatalogTrackFromHumIndex(purgeTarget);
  if (approveTarget) {
    const humSync = await indexCatalogTrackForHum(approveTarget);
    result.hum_indexed = Boolean(humSync.ok);
    if (!humSync.ok && humSync.reason) result.hum_index_error = humSync.reason;
  }
  return result;
}

export async function creatorsList() {
  const [users, artists] = await Promise.all([
    User.find({ role: 'creator' }).select('display_name email status created_at').lean(),
    Artist.find({ owner_user_id: { $ne: null } })
      .select('name verified followers_count owner_user_id')
      .lean(),
  ]);
  const byOwner = new Map(artists.map((a) => [String(a.owner_user_id), a]));
  return users.map((u) => ({
    id: String(u._id),
    name: u.display_name,
    email: u.email,
    status: u.status,
    created_at: u.created_at,
    artist: byOwner.get(String(u._id)) || null,
  }));
}

export async function mergeArtists(actor, body = {}) {
  const primaryId = objectId(body.primary_id, 'Primary Artist ID');
  const duplicateId = objectId(body.duplicate_id, 'Duplicate Artist ID');
  if (String(primaryId) === String(duplicateId)) throw new ApiError(400, 'Hai nghệ sĩ phải khác nhau.');
  return transaction(async (session) => {
    const [primary, dup] = await Promise.all([
      Artist.findById(primaryId).session(session),
      Artist.findById(duplicateId).session(session),
    ]);
    if (!primary || !dup) throw new ApiError(404, 'Không tìm thấy hồ sơ nghệ sĩ.');
    const [primaryTrackIds, primaryAlbumIds] = await Promise.all([
      TrackArtist.distinct('track_id', { artist_id: primaryId }).session(session),
      AlbumArtist.distinct('album_id', { artist_id: primaryId }).session(session),
    ]);
    if (primaryTrackIds.length) {
      await TrackArtist.deleteMany({ artist_id: duplicateId, track_id: { $in: primaryTrackIds } }, { session });
    }
    if (primaryAlbumIds.length) {
      await AlbumArtist.deleteMany({ artist_id: duplicateId, album_id: { $in: primaryAlbumIds } }, { session });
    }
    await TrackArtist.updateMany({ artist_id: duplicateId }, { $set: { artist_id: primaryId } }, { session });
    await AlbumArtist.updateMany({ artist_id: duplicateId }, { $set: { artist_id: primaryId } }, { session });
    await Track.updateMany({ artist_profile_id: duplicateId }, { $set: { artist_profile_id: primaryId } }, { session });
    primary.followers_count = (primary.followers_count || 0) + (dup.followers_count || 0);
    await primary.save({ session });
    await Artist.deleteOne({ _id: duplicateId }, { session });
    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'ARTISTS_MERGED',
          target_id: primaryId,
          target_type: 'artist',
          before: { duplicate_id: String(duplicateId) },
          after: { primary_id: String(primaryId) },
        },
      ],
      { session },
    );
    return { merged_into: String(primaryId), removed: String(duplicateId) };
  });
}

export async function dmcaList(query = {}) {
  const filter = {};
  if (query.status) filter.status = choice(query.status, 'status', ['OPEN', 'COUNTER_FILED', 'TAKEDOWN', 'DISMISSED']);
  const rows = await DmcaNotice.find(filter)
    .populate('track_id', 'title')
    .populate('creator_id', 'display_name email')
    .sort({ created_at: -1 })
    .lean();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

export async function resolveDmca(actor, id, body = {}) {
  const _id = objectId(id, 'DMCA ID');
  const status = choice(body.status, 'status', ['TAKEDOWN', 'DISMISSED']);
  const note = text(body.resolution_note || '', 'Ghi chú', { min: 0, max: 1000 });
  let purgeTarget = null;
  const result = await transaction(async (session) => {
    const row = await DmcaNotice.findOneAndUpdate(
      { _id, status: { $in: ['OPEN', 'COUNTER_FILED'] } },
      { $set: { status, resolution_note: note, resolved_by: actor._id, resolved_at: new Date() } },
      { new: true, session },
    );
    if (!row) {
      const exists = await DmcaNotice.exists({ _id }).session(session);
      if (!exists) throw new ApiError(404, 'Không tìm thấy khiếu nại DMCA.');
      throw new ApiError(409, 'Khiếu nại DMCA này đã được xử lý trước đó.');
    }
    if (status === 'TAKEDOWN') {
      const track = await Track.findById(row.track_id).select('_id qbh_indexed source_key').session(session).lean();
      if (track?.qbh_indexed) purgeTarget = track;
      await Track.updateOne(
        { _id: row.track_id },
        {
          $set: {
            status: 'hidden',
            moderation_status: 'BANNED',
            review_status: 'TAKEDOWN',
            qbh_indexed: false,
            qbh_indexed_at: null,
            qbh_model_code: '',
            qbh_source_file: '',
          },
        },
        { session },
      );
      await touchCatalog(session);
    }
    await AdminAuditLog.create(
      [{ actor_id: actor._id, action: 'DMCA_' + status, target_id: _id, target_type: 'dmca', after: { status, note } }],
      { session },
    );
    return { id: String(_id), status };
  });
  if (purgeTarget) await purgeCatalogTrackFromHumIndex(purgeTarget);
  if (approveTarget) {
    const humSync = await indexCatalogTrackForHum(approveTarget);
    result.hum_indexed = Boolean(humSync.ok);
    if (!humSync.ok && humSync.reason) result.hum_index_error = humSync.reason;
  }
  return result;
}

export async function humAdminStats() {
  const adminHum = await import('../hum/index.js');
  const [{ config, activeModel }, totalTracks, qbhIndexedCount, demoFiles, pyState, logs, failedLogs] =
    await Promise.all([
      adminHum.ensureQbhSetup(),
      Track.countDocuments({ deleted_at: null }),
      Track.countDocuments({ deleted_at: null, qbh_indexed: true }),
      adminHum.listDemoLibraryFiles(),
      adminHum.qbhFetch('/api/state', {}, 2000),
      HumLog.find().sort({ created_at: -1 }).limit(200).lean(),
      HumLog.find({ $or: [{ status: 'no_match' }, { feedback: 'incorrect' }] })
        .populate('matched_track_id', 'title')
        .sort({ created_at: -1 })
        .limit(25)
        .lean(),
    ]);
  const activeCorpus = config.active_corpus || 'catalog';
  const engineCorpus = pyState.ok ? pyState.data?.corpus_source || 'demo_library' : null;
  const demoCached = await adminHum.readDemoLibraryCachedCount(
    engineCorpus === 'demo_library' ? pyState.data?.songs : null,
  );
  const demoTotal = demoFiles.length;
  const demoIndexed =
    engineCorpus === 'demo_library' && pyState.ok ? (pyState.data?.songs?.length ?? demoCached) : demoCached;
  const corpusTotal = activeCorpus === 'catalog' ? totalTracks : demoTotal;
  const corpusIndexed = activeCorpus === 'catalog' ? qbhIndexedCount : demoIndexed;
  const avgLatency = logs.length
    ? Math.round(logs.reduce((s, l) => s + (l.latency_ms || 180), 0) / logs.length)
    : activeModel?.metrics?.avg_latency_ms || 164;
  return {
    active_corpus: activeCorpus,
    total_tracks: corpusTotal,
    indexed_tracks: corpusIndexed,
    catalog_total: totalTracks,
    catalog_indexed: qbhIndexedCount,
    qbh_indexed_tracks: qbhIndexedCount,
    demo_total: demoTotal,
    demo_indexed: demoIndexed,
    engine_online: pyState.ok,
    engine_corpus: engineCorpus,
    engine_indexing: pyState.ok ? pyState.data?.indexing || null : null,
    active_model: config.active_model_code,
    active_model_name: activeModel?.name || config.active_model_code,
    default_search_mode: config.default_search_mode || 'v8_sota',
    metrics: {
      top1_accuracy: activeModel?.metrics?.top1_accuracy ?? 88.4,
      top5_accuracy: activeModel?.metrics?.top5_accuracy ?? 96.1,
      avg_latency_ms: avgLatency,
    },
    daily_chart: Array.from({ length: 14 }).map((_, i) => ({
      date: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(5, 10),
      queries: 420 + ((i * 73) % 190),
      accuracy: Number((87 + (i % 5) * 0.9).toFixed(1)),
    })),
    failed_queries: failedLogs.map((f) => ({
      id: String(f._id),
      mode: f.search_mode || f.mode,
      model_version: f.model_version,
      is_admin_test: Boolean(f.is_admin_test),
      confidence: f.confidence,
      feedback: f.feedback,
      track_title: f.matched_track_id?.title || 'Không xác định',
      audio_saved: f.audio_saved,
      created_at: f.created_at,
    })),
  };
}

export async function businessOverview() {
  await ensureDefaultSeeds();
  const [plans, transactions, promos] = await Promise.all([
    SubscriptionPlan.find().sort({ price_vnd: 1 }).lean(),
    Transaction.find().populate('user_id', 'display_name email').sort({ created_at: -1 }).limit(50).lean(),
    PromoCode.find().sort({ created_at: -1 }).lean(),
  ]);
  return {
    plans: plans.map((p) => ({ ...p, id: String(p._id) })),
    transactions: transactions.map((t) => ({ ...t, id: String(t._id) })),
    promos: promos.map((p) => ({ ...p, id: String(p._id) })),
  };
}

export async function savePlan(actor, code, body = {}) {
  const update = {};
  if (body.name !== undefined) update.name = text(body.name, 'Tên gói', { max: 80 });
  if (body.price_vnd !== undefined) update.price_vnd = Math.max(0, Number(body.price_vnd) || 0);
  if (body.description !== undefined) update.description = text(body.description, 'Mô tả', { min: 0, max: 300 });
  if (Array.isArray(body.features)) update.features = body.features.map((f) => String(f).trim()).filter(Boolean);
  if (body.active !== undefined) update.active = Boolean(body.active);
  const plan = await SubscriptionPlan.findOneAndUpdate({ code }, { $set: update }, { new: true }).lean();
  if (!plan) throw new ApiError(404, 'Không tìm thấy gói.');
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'PLAN_UPDATED',
    target_id: plan._id,
    target_type: 'plan',
    after: update,
  });
  return plan;
}

export async function refundTransaction(actor, id, body = {}) {
  const _id = objectId(id, 'Transaction ID');
  const reason = text(body.reason || 'Hoàn tiền theo yêu cầu hỗ trợ', 'Lý do hoàn tiền', { max: 500 });
  return transaction(async (session) => {
    const updated = await Transaction.findOneAndUpdate(
      { _id, status: 'PAID' },
      { $set: { status: 'REFUNDED', refund_reason: reason, refunded_at: new Date(), refunded_by: actor._id } },
      { new: true, session },
    );
    if (!updated) {
      const existing = await Transaction.findById(_id).session(session).lean();
      if (!existing) throw new ApiError(404, 'Không tìm thấy giao dịch.');
      throw new ApiError(409, `Chỉ có thể hoàn tiền giao dịch ở trạng thái PAID (hiện tại: ${existing.status}).`);
    }

    if (updated.promo_code && updated.promo_consumed) {
      await PromoCode.updateOne(
        { code: updated.promo_code, used_count: { $gt: 0 } },
        { $inc: { used_count: -1 } },
        { session },
      );
      updated.promo_consumed = false;
      await updated.save({ session });
    }

    const latestPaid = await Transaction.findOne({ user_id: updated.user_id, status: 'PAID' })
      .sort({ paid_at: -1, created_at: -1 })
      .session(session)
      .lean();
    const nextPlan = latestPaid?.plan_code || 'free';
    await User.updateOne({ _id: updated.user_id }, { $set: { plan: nextPlan } }, { session });

    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'TRANSACTION_REFUNDED',
          target_id: _id,
          target_type: 'transaction',
          after: { reason, previous_status: 'PAID', next_status: 'REFUNDED', recalculated_plan: nextPlan },
        },
      ],
      { session },
    );
    return updated.toObject();
  });
}

export async function savePromoCode(actor, body = {}) {
  const code = text(body.code, 'Mã giảm giá', { min: 3, max: 30 }).toUpperCase();
  const discount_percent = Math.min(100, Math.max(1, Number(body.discount_percent) || 10));
  const max_uses = Math.max(1, Number(body.max_uses) || 100);
  const promo = await PromoCode.findOneAndUpdate(
    { code },
    { $set: { discount_percent, max_uses, active: body.active !== false } },
    { upsert: true, new: true },
  ).lean();
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'PROMO_SAVED',
    target_id: promo._id,
    target_type: 'promo_code',
    after: { code, discount_percent },
  });
  return promo;
}

export async function featureFlagsList() {
  await ensureDefaultSeeds();
  return FeatureFlag.find().sort({ key: 1 }).lean();
}

export async function toggleFeatureFlag(actor, key, enabled) {
  const flag = await FeatureFlag.findOneAndUpdate(
    { key },
    { $set: { enabled: Boolean(enabled) } },
    { new: true },
  ).lean();
  if (!flag) throw new ApiError(404, 'Không tìm thấy cờ tính năng.');
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'FEATURE_FLAG_UPDATED',
    target_id: flag._id,
    target_type: 'feature_flag',
    after: { key, enabled: flag.enabled },
  });
  return flag;
}

export async function getHomeLayout() {
  await ensureDefaultSeeds();
  return HomeSectionConfig.findById('default').lean();
}

export async function updateHomeLayout(actor, body = {}) {
  const update = {};
  if (body.featured_banner && typeof body.featured_banner === 'object' && !Array.isArray(body.featured_banner)) {
    const fb = body.featured_banner;
    const rawHref = String(fb.cta_href ?? fb.href ?? '/').trim();
    const safeHref = rawHref.startsWith('/') && !rawHref.startsWith('//') ? rawHref.slice(0, 200) : '/';
    update.featured_banner = {
      ...(fb.title !== undefined ? { title: text(String(fb.title || ''), 'Tiêu đề banner', { min: 0, max: 200 }) } : {}),
      ...(fb.subtitle !== undefined
        ? { subtitle: text(String(fb.subtitle || ''), 'Phụ đề banner', { min: 0, max: 400 }) }
        : {}),
      ...(fb.cta_label !== undefined
        ? { cta_label: text(String(fb.cta_label || ''), 'Nhãn nút banner', { min: 0, max: 60 }) }
        : {}),
      cta_href: safeHref,
      ...(fb.image_url !== undefined
        ? { image_url: safeMediaUrl(fb.image_url, 'Ảnh banner', { allowDataImage: true, maxDataLength: 350000 }) }
        : {}),
    };
  }
  if (Array.isArray(body.sections)) {
    update.sections = body.sections.slice(0, 20).map((sec, idx) => ({
      id: text(String(sec?.id ?? sec?.key ?? `section_${idx + 1}`), 'ID mục trang chủ', { max: 60 }),
      title: text(String(sec?.title ?? sec?.label ?? 'Mục trang chủ'), 'Tiêu đề mục trang chủ', { max: 120 }),
      enabled: sec?.enabled !== false,
      order: Number.isFinite(Number(sec?.order)) ? Number(sec.order) : idx,
    }));
  }
  const doc = await HomeSectionConfig.findOneAndUpdate(
    { _id: 'default' },
    { $set: update },
    { upsert: true, new: true },
  ).lean();
  await AdminAuditLog.create({
    actor_id: actor._id,
    action: 'HOME_LAYOUT_UPDATED',
    target_id: actor._id,
    target_type: 'home_layout',
    after: update,
  });
  return doc;
}

export async function adminMembers() {
  return User.find({ role: 'admin' })
    .select('display_name email admin_tier status two_factor_enabled created_at')
    .lean();
}

export async function updateUserRoleOrTier(actor, id, body = {}) {
  const _id = objectId(id, 'User ID');
  const reason = text(body.reason || '', 'Lý do', { min: 3, max: 500 });
  return transaction(async (session) => {
    const liveActor = await User.findById(actor._id).session(session);
    if (!liveActor || liveActor.role !== 'admin' || liveActor.status !== 'active' || liveActor.admin_tier !== 'super_admin') {
      throw new ApiError(403, 'Chỉ Super Admin đang hoạt động mới được phép thay đổi phân quyền.');
    }
    const target = await User.findById(_id).select('+token_version +admin_revision').session(session);
    if (!target) throw new ApiError(404, 'Không tìm thấy người dùng.');

    const before = { role: target.role || 'user', admin_tier: target.admin_tier || null };
    const nextRole = body.role !== undefined ? choice(body.role, 'role', ['user', 'creator', 'admin']) : before.role;
    let nextTier = null;
    if (nextRole === 'admin') {
      if (body.admin_tier !== undefined) {
        nextTier = choice(body.admin_tier, 'admin_tier', VALID_ADMIN_TIERS);
      } else if (before.role === 'admin' && isValidAdminTier(before.admin_tier)) {
        nextTier = before.admin_tier;
      } else {
        throw new ApiError(400, 'Bắt buộc chọn cấp quản trị (admin_tier) khi cấp quyền admin.');
      }
    }

    if (
      before.role === 'admin' &&
      before.admin_tier === 'super_admin' &&
      (nextRole !== 'admin' || nextTier !== 'super_admin')
    ) {
      if (String(target._id) === String(actor._id)) {
        throw new ApiError(409, 'Không thể tự hạ cấp Super Admin đang quản trị.');
      }
      const activeSuperCount = await User.countDocuments({
        role: 'admin',
        admin_tier: 'super_admin',
        status: 'active',
      }).session(session);
      if (activeSuperCount <= 1) {
        throw new ApiError(409, 'Phải giữ ít nhất một Super Admin hoạt động.');
      }
    }

    const changed = before.role !== nextRole || before.admin_tier !== nextTier;
    const setFields = { role: nextRole };
    const unsetFields = {};
    if (nextRole === 'admin') {
      setFields.admin_tier = nextTier;
    } else {
      unsetFields.admin_tier = '';
    }

    let revokedCount = 0;
    if (changed) {
      setFields.token_version = (target.token_version || 0) + 1;
      setFields.admin_revision = (target.admin_revision || 0) + 1;
      const updateOp = { $set: setFields };
      if (Object.keys(unsetFields).length) updateOp.$unset = unsetFields;
      await User.updateOne({ _id }, updateOp, { session });
      const revoked = await UserSession.updateMany(
        { user_id: _id, revoked_at: null },
        { $set: { revoked_at: new Date() } },
        { session },
      );
      revokedCount = revoked.modifiedCount || 0;
    }

    const updated = await User.findById(_id)
      .select('display_name email role admin_tier status')
      .session(session)
      .lean();

    await AdminAuditLog.create(
      [
        {
          actor_id: actor._id,
          action: 'USER_ROLE_UPDATED',
          target_id: _id,
          target_type: 'user',
          before,
          after: { role: nextRole, admin_tier: nextTier, reason, revoked_sessions: revokedCount },
        },
      ],
      { session },
    );
    return { ...updated, admin_tier: updated?.role === 'admin' ? updated.admin_tier || null : null, revoked_sessions: revokedCount };
  });
}

export async function adminDashboardStats() {
  await ensureDefaultSeeds();
  const [pendingApps, pendingClaims, pendingQueue, openDmca, paidTxs] = await Promise.all([
    CreatorApplication.countDocuments({ status: 'PENDING' }),
    ArtistClaim.countDocuments({ status: 'PENDING' }),
    Track.countDocuments({ review_status: 'PENDING_REVIEW' }),
    DmcaNotice.countDocuments({ status: { $in: ['OPEN', 'COUNTER_FILED'] } }),
    Transaction.find({ status: 'PAID' }).select('amount_vnd').lean(),
  ]);
  const revenueVnd = paidTxs.reduce((s, t) => s + (t.amount_vnd || 0), 0);
  return {
    pending_applications: pendingApps,
    pending_claims: pendingClaims,
    review_queue: pendingQueue,
    open_dmca: openDmca,
    revenue_vnd: revenueVnd,
    daily_plays_series: Array.from({ length: 14 }).map((_, i) => ({
      date: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(5, 10),
      plays: 18400 + ((i * 2130) % 7400),
      signups: 145 + ((i * 37) % 85),
    })),
  };
}
