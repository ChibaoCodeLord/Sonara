import { randomUUID } from 'node:crypto';
import {
  User,
  SubscriptionPlan,
  Transaction,
  PromoCode,
  UserNotification,
  FeatureFlag,
  HomeSectionConfig,
} from '../../models/index.js';
import { ApiError } from '../../utils/apiError.js';
import { choice, objectId } from '../../utils/validation.js';
import { ensureDefaultSeeds } from '../admin/adminPlatform.service.js';

export async function publicCapabilities() {
  await ensureDefaultSeeds();
  const flags = await FeatureFlag.find().lean();
  const map = Object.fromEntries(flags.map((f) => [f.key, f.enabled]));
  return {
    playlist: true,
    library: true,
    playback: true,
    search: true,
    catalog_browse: true,
    moderation: true,
    hum_search: map.hum_search !== false,
    creator_studio: map.creator_studio !== false,
    premium_checkout: map.premium_checkout !== false,
    podcasts: map.podcasts !== false,
  };
}

export async function listPlans() {
  await ensureDefaultSeeds();
  return SubscriptionPlan.find({ active: true }).sort({ price_vnd: 1 }).lean();
}

export async function createCheckoutOrder(user, body = {}) {
  await ensureDefaultSeeds();
  const planCode = choice(body.plan_code || 'individual', 'plan_code', ['individual', 'family', 'student']);
  const method = choice(body.method || 'vnpay', 'method', ['vnpay', 'momo', 'card']);
  const plan = await SubscriptionPlan.findOne({ code: planCode, active: true }).lean();
  if (!plan) throw new ApiError(404, 'Không tìm thấy gói đăng ký.');

  let discount = 0;
  let promoCode = '';
  if (body.promo_code) {
    const promo = await PromoCode.findOne({ code: String(body.promo_code).trim().toUpperCase(), active: true });
    if (promo && promo.used_count < promo.max_uses) {
      discount = Math.round(plan.price_vnd * (promo.discount_percent / 100));
      promoCode = promo.code;
      promo.used_count += 1;
      await promo.save();
    }
  }

  const simulateFail = body.simulate_status === 'failed';
  const amount = Math.max(0, plan.price_vnd - discount);
  const tx = await Transaction.create({
    user_id: user._id,
    plan_code: planCode,
    amount_vnd: amount,
    discount_vnd: discount,
    promo_code: promoCode,
    method,
    status: simulateFail ? 'FAILED' : 'PAID',
    reference: `SNR-${randomUUID().slice(0, 8).toUpperCase()}`,
  });

  if (!simulateFail) {
    await User.updateOne({ _id: user._id }, { $set: { plan: planCode } });
    await UserNotification.create({
      user_id: user._id,
      category: 'system',
      title: `Đã kích hoạt gói Sonara ${plan.name}`,
      description: `Mã giao dịch ${tx.reference} · ${amount.toLocaleString('vi-VN')}đ`,
      href: '/settings?tab=billing',
    });
  }

  return {
    id: String(tx._id),
    reference: tx.reference,
    status: tx.status,
    plan_code: planCode,
    plan_name: plan.name,
    amount_vnd: amount,
    discount_vnd: discount,
    method,
    created_at: tx.created_at,
  };
}

export async function userBillingHistory(user) {
  const rows = await Transaction.find({ user_id: user._id }).sort({ created_at: -1 }).limit(20).lean();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

export async function listNotifications(user) {
  const rows = await UserNotification.find({ user_id: user._id }).sort({ created_at: -1 }).limit(30).lean();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

export async function markNotificationRead(user, id) {
  if (id === 'all') {
    await UserNotification.updateMany({ user_id: user._id, read: false }, { $set: { read: true } });
    return { updated: true };
  }
  await UserNotification.updateOne({ _id: objectId(id), user_id: user._id }, { $set: { read: true } });
  return { updated: true };
}

export async function publicHomeLayout() {
  await ensureDefaultSeeds();
  return HomeSectionConfig.findById('default').lean();
}
