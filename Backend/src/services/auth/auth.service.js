import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { User, UserSession, LikedTrack, Track } from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { ENV } from '../../config/env.js';
import {
  email as parseEmail,
  password as parsePassword,
  text,
  sanitizeText,
  safeMediaUrl,
} from '../../utils/validation.js';
import { transaction } from '../../utils/transaction.js';
import { ADMIN_LOCK_MINUTES, isValidAdminTier, verifyOtpCode } from '../../utils/adminAuth.js';
import { publicTracks } from '../catalog/catalogPolicy.service.js';
const digest = (value) => createHash('sha256').update(value).digest('hex');
export const userDTO = (user) => ({
  id: String(user._id),
  name: user.display_name || user.name,
  email: user.email,
  role: user.role || 'user',
  admin_tier: user.role === 'admin' && isValidAdminTier(user.admin_tier) ? user.admin_tier : null,
  plan: user.plan || 'free',
  onboarding_completed: !!user.onboarding_completed,
  favorite_genres: user.favorite_genres || [],
  hum_history_opt_in: user.hum_history_opt_in !== false,
  two_factor_enabled: !!user.two_factor_enabled,
  status: user.status || 'active',
  avatar: user.avatar_url || '',
  avatar_url: user.avatar_url || '',
  bio: user.bio || '',
  country: user.country || 'VN',
});
const assertActive = (user) => {
  if (user.status && user.status.toLowerCase() !== 'active')
    throw new ApiError(403, 'Tài khoản đã bị khóa hoặc tạm ngưng.');
};
function deviceFields(body) {
  return Object.fromEntries(
    ['device_id', 'device_name'].map((key) => [
      key,
      body[key] === undefined ? '' : text(body[key], key, { min: 0, max: 150 }),
    ]),
  );
}
async function issueSession(user, device, session, family = randomUUID(), authScope = 'user') {
  const refresh = randomBytes(32).toString('hex'),
    id = new mongoose.Types.ObjectId();
  await UserSession.create(
    [
      {
        _id: id,
        user_id: user._id,
        refresh_token_hash: digest(refresh),
        family_id: family,
        auth_scope: authScope,
        expires_at: new Date(Date.now() + ENV.REFRESH_TOKEN_DAYS * 86400000),
        ...device,
      },
    ],
    { session },
  );
  const token = jwt.sign(
    { id: String(user._id), sid: String(id), version: user.token_version || 0, scope: authScope },
    ENV.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: ENV.JWT_EXPIRES_IN,
    },
  );
  const decoded = jwt.decode(token);
  return {
    user: userDTO(user),
    token,
    refresh_token: refresh,
    expires_in: decoded.exp - decoded.iat,
    token_type: 'Bearer',
  };
}
export async function register(body = {}) {
  const name = sanitizeText(text(body.name ?? body.display_name, 'Tên hiển thị', { max: 50 }));
  const email = parseEmail(body.email);
  const password = parsePassword(body.password);
  const device = deviceFields(body);
  return transaction(async (session) => {
    if (await User.exists({ email }).session(session)) {
      throw new ApiError(400, 'Địa chỉ email này đã được sử dụng.');
    }
    const user = new User({ display_name: name, email, password_hash: password });
    await user.save({ session });
    return issueSession(user, device, session);
  });
}

export async function verifyPasswordCredentials(body = {}) {
  const email = parseEmail(body.email);
  if (typeof body.password !== 'string' || !body.password || Buffer.byteLength(body.password, 'utf8') > 72) {
    throw new ApiError(400, 'Mật khẩu không hợp lệ.');
  }
  const user = await User.findOne({ email }).select('+password_hash +token_version');
  if (!user || !(await user.comparePassword(body.password))) {
    throw new ApiError(401, 'Email hoặc mật khẩu không chính xác.');
  }
  assertActive(user);
  return user;
}

export async function createSessionForUser(user, body = {}, authScope = 'user') {
  return transaction((session) => issueSession(user, deviceFields(body), session, randomUUID(), authScope));
}

export async function login(body = {}) {
  const email = parseEmail(body.email);
  if (typeof body.password !== 'string' || !body.password || Buffer.byteLength(body.password, 'utf8') > 72) {
    throw new ApiError(400, 'Mật khẩu không hợp lệ.');
  }
  const user = await User.findOne({ email }).select(
    '+password_hash +token_version +failed_admin_attempts +admin_locked_until +two_factor_enabled +two_factor_secret',
  );
  if (user?.role === 'admin') {
    if (user.admin_locked_until && user.admin_locked_until > new Date()) {
      const mins = Math.ceil((user.admin_locked_until.getTime() - Date.now()) / 60000);
      throw new ApiError(429, `Tài khoản quản trị tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau ${mins} phút.`);
    }
    if (!(await user.comparePassword(body.password))) {
      const attempts = (user.failed_admin_attempts || 0) + 1;
      const lock = attempts >= 5 ? new Date(Date.now() + ADMIN_LOCK_MINUTES * 60000) : null;
      await User.updateOne({ _id: user._id }, { $set: { failed_admin_attempts: attempts, admin_locked_until: lock } });
      throw new ApiError(401, 'Email hoặc mật khẩu không chính xác.');
    }
    assertActive(user);
    if (!isValidAdminTier(user.admin_tier)) {
      throw new ApiError(403, 'Tài khoản quản trị chưa được gán cấp quyền hợp lệ.');
    }
    if (user.two_factor_enabled) {
      const code = String(body.otp_code || '').trim();
      if (!code) return { requires_2fa: true, email: user.email, role: 'admin' };
      if (!verifyOtpCode(code, user.two_factor_secret)) {
        const attempts = (user.failed_admin_attempts || 0) + 1;
        const lock = attempts >= 5 ? new Date(Date.now() + ADMIN_LOCK_MINUTES * 60000) : null;
        await User.updateOne({ _id: user._id }, { $set: { failed_admin_attempts: attempts, admin_locked_until: lock } });
        throw new ApiError(401, 'Mã xác thực 2 lớp (6 số) không chính xác.');
      }
    }
    await User.updateOne({ _id: user._id }, { $set: { failed_admin_attempts: 0, admin_locked_until: null } });
    return createSessionForUser(user, body, 'admin');
  }
  if (!user || !(await user.comparePassword(body.password))) {
    throw new ApiError(401, 'Email hoặc mật khẩu không chính xác.');
  }
  assertActive(user);
  return createSessionForUser(user, body, 'user');
}
export async function getProfile(userId) {
  const user = await User.findById(userId).lean();
  if (!user) throw new ApiError(404, 'Không tìm thấy người dùng.');
  assertActive(user);
  const likes = await LikedTrack.find({ user_id: userId }).select('track_id').lean();
  const tracks = likes.length
    ? await Track.find({ ...(await publicTracks()), _id: { $in: likes.map((r) => r.track_id) } })
        .select('_id')
        .lean()
    : [];
  return {
    ...userDTO(user),
    favoriteSongs: tracks.map((t) => String(t._id)),
    likedTrackIds: tracks.map((t) => String(t._id)),
  };
}
export async function refresh(body = {}) {
  const token = text(body.refresh_token, 'refresh_token', { min: 64, max: 64 });
  if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError(401, 'Refresh token không hợp lệ.');
  const tokenHash = digest(token);
  const old = await UserSession.findOne({ refresh_token_hash: tokenHash });
  if (!old || old.expires_at <= new Date()) throw new ApiError(401, 'Refresh token không hợp lệ hoặc đã hết hạn.');
  if (old.revoked_at) {
    await UserSession.updateMany(
      { user_id: old.user_id, family_id: old.family_id, revoked_at: null },
      { $set: { revoked_at: new Date() } },
    );
    throw new ApiError(401, 'Phiên đã bị thu hồi. Hãy đăng nhập lại.');
  }
  const user = await User.findById(old.user_id).select('+token_version');
  if (!user) throw new ApiError(401, 'Tài khoản không còn tồn tại.');
  assertActive(user);
  // Rotate refresh_token_hash in place on the existing session ID so other open tabs keep a valid sid.
  const nextRefresh = randomBytes(32).toString('hex');
  const updated = await UserSession.findOneAndUpdate(
    { _id: old._id, refresh_token_hash: tokenHash, revoked_at: null, expires_at: { $gt: new Date() } },
    {
      $set: {
        refresh_token_hash: digest(nextRefresh),
        expires_at: new Date(Date.now() + ENV.REFRESH_TOKEN_DAYS * 86400000),
      },
    },
    { new: true },
  );
  if (!updated) {
    await UserSession.updateMany(
      { user_id: old.user_id, family_id: old.family_id, revoked_at: null },
      { $set: { revoked_at: new Date() } },
    );
    throw new ApiError(401, 'Refresh token đã được sử dụng. Hãy đăng nhập lại.');
  }
  const scope = old.auth_scope || 'user';
  const access = jwt.sign(
    { id: String(user._id), sid: String(old._id), version: user.token_version || 0, scope },
    ENV.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: ENV.JWT_EXPIRES_IN },
  );
  const decoded = jwt.decode(access);
  return {
    user: userDTO(user),
    token: access,
    refresh_token: nextRefresh,
    expires_in: decoded.exp - decoded.iat,
    token_type: 'Bearer',
  };
}
export async function logout(userId, sessionId) {
  await UserSession.updateOne(
    { _id: sessionId, user_id: userId, revoked_at: null },
    { $set: { revoked_at: new Date() } },
  );
}
export async function updateProfile(userId, body = {}) {
  const update = {};
  if (body.name !== undefined || body.display_name !== undefined)
    update.display_name = sanitizeText(text(body.name ?? body.display_name, 'Tên hiển thị', { max: 50 }));
  if (body.bio !== undefined) update.bio = sanitizeText(text(body.bio, 'Giới thiệu', { min: 0, max: 300 }));
  if (body.avatar_url !== undefined) {
    update.avatar_url = safeMediaUrl(body.avatar_url, 'avatar_url', { allowDataImage: true, maxDataLength: 350000 });
  }
  if (body.hum_history_opt_in !== undefined) update.hum_history_opt_in = Boolean(body.hum_history_opt_in);
  if (body.country !== undefined) {
    const country = text(body.country, 'country', { min: 2, max: 2 }).toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw new ApiError(400, 'country không hợp lệ.');
    update.country = country;
  }
  if (!Object.keys(update).length) throw new ApiError(400, 'Chưa có trường hồ sơ hợp lệ để cập nhật.');
  const user = await User.findByIdAndUpdate(userId, { $set: update }, { new: true, runValidators: true });
  if (!user) throw new ApiError(404, 'Không tìm thấy người dùng.');
  return userDTO(user);
}
export async function completeOnboarding(userId, body = {}) {
  const genres = Array.isArray(body.favorite_genres)
    ? body.favorite_genres
        .slice(0, 20)
        .map((g) => String(g).trim())
        .filter(Boolean)
    : [];
  const artists = Array.isArray(body.favorite_artists)
    ? body.favorite_artists.filter((id) => /^[a-f\d]{24}$/i.test(String(id))).slice(0, 30)
    : [];
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { onboarding_completed: true, favorite_genres: genres, favorite_artists: artists } },
    { new: true },
  );
  if (!user) throw new ApiError(404, 'Không tìm thấy người dùng.');
  return userDTO(user);
}
export async function changePassword(userId, body = {}) {
  const next = parsePassword(body.new_password, 'Mật khẩu mới');
  if (
    typeof body.current_password !== 'string' ||
    !body.current_password ||
    Buffer.byteLength(body.current_password, 'utf8') > 72
  )
    throw new ApiError(400, 'Mật khẩu hiện tại không hợp lệ.');
  return transaction(async (session) => {
    const user = await User.findById(userId).select('+password_hash +token_version').session(session);
    if (!user || !(await user.comparePassword(body.current_password))) {
      throw new ApiError(400, 'Mật khẩu hiện tại không chính xác.');
    }
    if (await user.comparePassword(next)) {
      throw new ApiError(400, 'Mật khẩu mới phải khác mật khẩu hiện tại.');
    }
    user.password_hash = next;
    user.token_version = (user.token_version || 0) + 1;
    await user.save({ session });
    await UserSession.updateMany(
      { user_id: userId, revoked_at: null },
      { $set: { revoked_at: new Date() } },
      { session },
    );
  });
}
