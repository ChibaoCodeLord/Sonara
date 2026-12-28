import mongoose from 'mongoose';
const { Schema } = mongoose;
const user = { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true };
const track = { type: Schema.Types.ObjectId, ref: 'Track', required: true };
const options = { versionKey: false, timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } };
const make = (name, fields, collection, indexes = []) => {
  const schema = new Schema(fields, options);
  for (const [key, opts] of indexes) schema.index(key, opts);
  return mongoose.model(name, schema, collection);
};
export const SearchHistory = make(
  'SearchHistory',
  {
    user_id: user,
    keyword: { type: String, required: true, maxlength: 200 },
    normalized: { type: String, required: true },
    searched_at: { type: Date, default: Date.now },
  },
  'search_history',
  [
    [{ user_id: 1, normalized: 1 }, { unique: true }],
    [{ user_id: 1, searched_at: -1 }, {}],
  ],
);
export const PlaybackSession = make(
  'PlaybackSession',
  {
    user_id: user,
    auth_session_id: { type: Schema.Types.ObjectId, required: true },
    play_id: { type: String, required: true },
    track_id: track,
    duration_ms: { type: Number, required: true },
    last_position_ms: { type: Number, default: 0 },
    last_event_at: { type: Date, required: true },
    paused: { type: Boolean, default: false },
    ended: { type: Boolean, default: false },
    credited_ms: { type: Number, default: 0 },
    segments: { type: [[Number]], default: [] },
    completed: { type: Boolean, default: false },
  },
  'playback_sessions',
  [[{ user_id: 1, play_id: 1 }, { unique: true }]],
);
export const PlaybackEvent = make(
  'PlaybackEvent',
  {
    user_id: user,
    event_id: { type: String, required: true },
    play_id: { type: String, required: true },
    payload_hash: { type: String, required: true },
    result: { type: Schema.Types.Mixed, required: true },
  },
  'playback_events',
  [
    [{ user_id: 1, event_id: 1 }, { unique: true }],
    [{ created_at: 1 }, { expireAfterSeconds: 90 * 86400 }],
  ],
);
export const UserSettings = make(
  'UserSettings',
  {
    user_id: { ...user, unique: true },
    is_spatial_audio: { type: Boolean, default: false },
    is_vocal_separation: { type: Boolean, default: false },
    sensitivity_level: { type: Number, enum: [1, 2, 3], default: 2 },
    streaming_quality: {
      type: String,
      enum: ['STANDARD', 'HIGH', 'LOSSLESS', 'HI_RES_FLAC_24BIT'],
      default: 'STANDARD',
    },
    theme_mode: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    equalizer_profile: { type: String, maxlength: 80, default: 'Flat' },
  },
  'user_acoustic_settings',
);
export const ContentReport = make(
  'ContentReport',
  {
    user_id: user,
    track_id: track,
    reason: {
      type: String,
      required: true,
      enum: ['COPYRIGHT', 'INAPPROPRIATE', 'BROKEN_AUDIO', 'WRONG_METADATA', 'OTHER'],
    },
    description: { type: String, maxlength: 2000, default: '' },
    status: { type: String, enum: ['PENDING', 'RESOLVED', 'REJECTED'], default: 'PENDING' },
    resolution_note: { type: String, maxlength: 2000, default: '' },
    resolved_by: { type: Schema.Types.ObjectId, ref: 'User' },
    resolved_at: Date,
  },
  'content_reports',
  [
    [{ status: 1, created_at: -1 }, {}],
    [
      { user_id: 1, track_id: 1 },
      { unique: true, partialFilterExpression: { status: 'PENDING' } },
    ],
  ],
);
export const CatalogSettings = make(
  'CatalogSettings',
  {
    _id: { type: String, default: 'active' },
    dataset: { type: String, default: 'local-catalog' },
    audio_only: { type: Boolean, default: true },
    tracks: { type: Number, default: 0 },
    revision: { type: Number, default: 0 },
    imported_at: { type: Date, default: Date.now },
  },
  'catalog_settings',
);
export const AdminAuditLog = make(
  'AdminAuditLog',
  {
    actor_id: user,
    action: { type: String, required: true },
    target_id: { type: Schema.Types.ObjectId, required: true },
    target_type: { type: String, required: true },
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
  },
  'admin_audit_logs',
  [[{ created_at: -1, _id: -1 }, {}]],
);
