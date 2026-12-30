import mongoose from 'mongoose';

const { Schema } = mongoose;
const options = { versionKey: false, timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } };

const creatorAppSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    artist_name: { type: String, required: true, trim: true, maxlength: 120 },
    genres: { type: [String], default: [] },
    avatar_url: { type: String, default: '' },
    bio: { type: String, default: '', maxlength: 2000 },
    social_links: { type: Schema.Types.Mixed, default: {} },
    verification_method: { type: String, enum: ['identity_doc', 'social_link'], default: 'identity_doc' },
    identity_doc_ref: { type: String, default: '' },
    accepted_terms: { type: Boolean, default: true },
    copyright_declared: { type: Boolean, default: true },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
    review_note: { type: String, default: '' },
    reviewed_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewed_at: { type: Date, default: null },
  },
  options,
);
export const CreatorApplication = mongoose.model('CreatorApplication', creatorAppSchema, 'creator_applications');

const artistClaimSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    artist_id: { type: Schema.Types.ObjectId, ref: 'Artist', required: true, index: true },
    evidence_note: { type: String, required: true, maxlength: 2000 },
    evidence_url: { type: String, default: '' },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
    review_note: { type: String, default: '' },
    reviewed_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewed_at: { type: Date, default: null },
  },
  options,
);
export const ArtistClaim = mongoose.model('ArtistClaim', artistClaimSchema, 'artist_claims');

const dmcaSchema = new Schema(
  {
    track_id: { type: Schema.Types.ObjectId, ref: 'Track', required: true, index: true },
    creator_id: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    claimant_name: { type: String, required: true, maxlength: 150 },
    claimant_email: { type: String, required: true, maxlength: 254 },
    reason: { type: String, required: true, maxlength: 2000 },
    evidence_url: { type: String, default: '' },
    status: { type: String, enum: ['OPEN', 'COUNTER_FILED', 'TAKEDOWN', 'DISMISSED'], default: 'OPEN', index: true },
    counter_notice: { type: String, default: '', maxlength: 3000 },
    counter_filed_at: { type: Date, default: null },
    resolution_note: { type: String, default: '' },
    resolved_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolved_at: { type: Date, default: null },
  },
  options,
);
export const DmcaNotice = mongoose.model('DmcaNotice', dmcaSchema, 'dmca_notices');

const humLogSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    mode: { type: String, enum: ['hum', 'ambient'], default: 'hum' },
    duration_ms: { type: Number, default: 0 },
    matched_track_id: { type: Schema.Types.ObjectId, ref: 'Track', default: null },
    confidence: { type: Number, default: 0 },
    match_offset_ms: { type: Number, default: 0 },
    candidates: { type: [Schema.Types.Mixed], default: [] },
    status: { type: String, enum: ['matched', 'no_match', 'failed'], default: 'matched' },
    feedback: { type: String, enum: ['correct', 'incorrect', 'none'], default: 'none' },
    model_version: { type: String, default: 'qbh_final_v6_2_best.pth' },
    search_mode: { type: String, default: 'hybrid' },
    is_admin_test: { type: Boolean, default: false },
    speaker: { type: String, default: '' },
    feedback_split: { type: String, default: 'train' },
    feedback_note: { type: String, default: '' },
    ranking_diagnostics: { type: Schema.Types.Mixed, default: null },
    latency_ms: { type: Number, default: 0 },
    audio_saved: { type: Boolean, default: false },
    audio_clip_url: { type: String, default: '' },
  },
  options,
);
humLogSchema.index({ created_at: -1 });
export const HumLog = mongoose.model('HumLog', humLogSchema, 'hum_logs');

const qbhModelSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, maxlength: 140 },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    version: { type: String, default: '1.0', trim: true, maxlength: 40 },
    architecture: { type: String, default: 'Conformer QBH', trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 1000 },
    checkpoint_file: { type: String, default: '', trim: true, maxlength: 260 },
    checkpoint_sha256: { type: String, default: '' },
    file_size_bytes: { type: Number, default: 0 },
    supported_modes: {
      type: [String],
      default: ['embedding', 'cascade', 'hybrid', 'melody'],
    },
    default_search_mode: { type: String, default: 'v8_sota' },
    default_cascade_k: { type: Number, default: 200 },
    metrics: {
      top1_accuracy: { type: Number, default: 88.4 },
      top5_accuracy: { type: Number, default: 96.1 },
      validation_mrr: { type: Number, default: 0.892 },
      avg_latency_ms: { type: Number, default: 164 },
    },
    status: { type: String, enum: ['active', 'testing', 'archived'], default: 'active', index: true },
    is_system_default: { type: Boolean, default: false, index: true },
    is_builtin: { type: Boolean, default: false },
    created_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updated_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  options,
);
export const QbhModel = mongoose.model('QbhModel', qbhModelSchema, 'qbh_models');

const humSystemConfigSchema = new Schema(
  {
    _id: { type: String, default: 'default' },
    active_model_code: { type: String, default: 'qbh_final_v8_finetune_best.pth' },
    active_corpus: { type: String, enum: ['catalog', 'demo_library'], default: 'catalog' },
    default_search_mode: { type: String, default: 'v8_sota' },
    default_cascade_k: { type: Number, default: 0 },
    default_query_options: {
      trim_silence: { type: Boolean, default: true },
      bandpass: { type: Boolean, default: true },
      noise_reduction: { type: Number, default: 0.4 },
    },
    updated_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  options,
);
export const HumSystemConfig = mongoose.model('HumSystemConfig', humSystemConfigSchema, 'hum_system_configs');

const planSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    price_vnd: { type: Number, required: true },
    billing_cycle: { type: String, default: 'month' },
    description: { type: String, default: '' },
    features: { type: [String], default: [] },
    active: { type: Boolean, default: true },
  },
  options,
);
export const SubscriptionPlan = mongoose.model('SubscriptionPlan', planSchema, 'subscription_plans');

const txSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    plan_code: { type: String, required: true },
    amount_vnd: { type: Number, required: true },
    discount_vnd: { type: Number, default: 0 },
    promo_code: { type: String, default: '' },
    promo_consumed: { type: Boolean, default: false },
    promo_note: { type: String, default: '' },
    method: { type: String, enum: ['vnpay', 'momo', 'card'], required: true },
    status: { type: String, enum: ['PENDING', 'PAID', 'FAILED', 'REFUNDED'], default: 'PENDING', index: true },
    reference: { type: String, required: true, unique: true },
    provider_tx_id: { type: String, default: null },
    paid_at: { type: Date, default: null },
    webhook_verified_at: { type: Date, default: null },
    refund_reason: { type: String, default: '' },
    refunded_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    refunded_at: { type: Date, default: null },
  },
  options,
);
txSchema.index(
  { provider_tx_id: 1 },
  { unique: true, partialFilterExpression: { provider_tx_id: { $type: 'string' } } },
);
export const Transaction = mongoose.model('Transaction', txSchema, 'transactions');

const promoSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    discount_percent: { type: Number, min: 1, max: 100, required: true },
    max_uses: { type: Number, default: 100 },
    used_count: { type: Number, default: 0 },
    expires_at: { type: Date, default: null },
    active: { type: Boolean, default: true },
  },
  options,
);
export const PromoCode = mongoose.model('PromoCode', promoSchema, 'promo_codes');

const flagSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    label: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    description: { type: String, default: '' },
  },
  options,
);
export const FeatureFlag = mongoose.model('FeatureFlag', flagSchema, 'feature_flags');

const homeLayoutSchema = new Schema(
  {
    _id: { type: String, default: 'default' },
    featured_banner: {
      eyebrow: { type: String, default: 'BIÊN TẬP VIÊN CHỌN' },
      title: { type: String, default: 'Đêm Sài Gòn Không Ngủ' },
      description: { type: String, default: '28 ca khúc Indie, R&B và Pop Việt cho những chuyến xe muộn.' },
      target_href: { type: String, default: '/collection/recommended' },
    },
    sections: {
      type: [
        new Schema(
          {
            id: String,
            title: String,
            enabled: { type: Boolean, default: true },
            order: Number,
          },
          { _id: false },
        ),
      ],
      default: [
        { id: 'continue', title: 'Nghe tiếp', enabled: true, order: 1 },
        { id: 'for_you', title: 'Dành cho bạn', enabled: true, order: 2 },
        { id: 'new_releases', title: 'Mới phát hành', enabled: true, order: 3 },
        { id: 'vn_charts', title: 'Bảng xếp hạng Việt Nam', enabled: true, order: 4 },
        { id: 'artists', title: 'Nghệ sĩ bạn có thể thích', enabled: true, order: 5 },
      ],
    },
  },
  options,
);
export const HomeSectionConfig = mongoose.model('HomeSectionConfig', homeLayoutSchema, 'home_section_configs');

const payoutSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    artist_id: { type: Schema.Types.ObjectId, ref: 'Artist', default: null },
    amount_vnd: { type: Number, required: true },
    bank_name: { type: String, required: true },
    account_number_masked: { type: String, required: true },
    account_holder: { type: String, required: true },
    status: { type: String, enum: ['PENDING', 'PROCESSED', 'REJECTED'], default: 'PENDING' },
  },
  options,
);
export const CreatorPayout = mongoose.model('CreatorPayout', payoutSchema, 'creator_payouts');

const notifSchema = new Schema(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, enum: ['new_release', 'hum_match', 'system', 'creator'], default: 'system' },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    href: { type: String, default: '/' },
    read: { type: Boolean, default: false },
  },
  options,
);
export const UserNotification = mongoose.model('UserNotification', notifSchema, 'user_notifications');
