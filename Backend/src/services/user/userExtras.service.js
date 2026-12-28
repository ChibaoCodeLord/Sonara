import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  User,
  SubscriptionPlan,
  Transaction,
  PromoCode,
  UserNotification,
  FeatureFlag,
  HomeSectionConfig,
} from '../../models/index.js';
import { ENV } from '../../config/env.js';
import { ApiError } from '../../utils/apiError.js';
import { transaction } from '../../utils/transaction.js';
import { choice, objectId, text } from '../../utils/validation.js';
import { ensureDefaultSeeds } from '../admin/adminPlatform.service.js';

export function signPaymentWebhook(rawBody, secret = ENV.PAYMENT_WEBHOOK_SECRET) {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function verifyWebhookSignature(rawBody, signatureHeader) {
  if (!ENV.PAYMENT_WEBHOOK_SECRET) {
    throw new ApiError(503, 'Cổng xác minh thanh toán chưa được cấu hình bí mật webhook.');
  }
  if (!rawBody || !signatureHeader || typeof signatureHeader !== 'string') {
    throw new ApiError(401, 'Thiếu chữ ký xác thực từ cổng thanh toán.');
  }
  const cleanSig = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[a-f0-9]{64}$/i.test(cleanSig)) {
    throw new ApiError(401, 'Chữ ký xác thực không hợp lệ.');
  }
  const expected = Buffer.from(signPaymentWebhook(rawBody, ENV.PAYMENT_WEBHOOK_SECRET), 'hex');
  const provided = Buffer.from(cleanSig, 'hex');
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new ApiError(401, 'Chữ ký webhook thanh toán không khớp.');
  }
}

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
  const checkoutFlag = await FeatureFlag.findOne({ key: 'premium_checkout' }).lean();
  if (checkoutFlag && checkoutFlag.enabled === false) {
    throw new ApiError(503, 'Tính năng thanh toán Premium đang tạm bảo trì.');
  }
  const planCode = choice(body.plan_code || 'individual', 'plan_code', ['individual', 'family', 'student']);
  const method = choice(body.method || 'vnpay', 'method', ['vnpay', 'momo', 'card']);
  const plan = await SubscriptionPlan.findOne({ code: planCode, active: true }).lean();
  if (!plan) throw new ApiError(404, 'Không tìm thấy gói đăng ký.');

  let discount = 0;
  let promoCode = '';
  const now = new Date();
  if (body.promo_code !== undefined && String(body.promo_code).trim() !== '') {
    const normalizedCode = String(body.promo_code).trim().toUpperCase();
    const promo = await PromoCode.findOne({
      code: normalizedCode,
      active: true,
      $or: [{ expires_at: null }, { expires_at: { $gt: now } }],
      $expr: { $lt: ['$used_count', '$max_uses'] },
    }).lean();
    if (!promo) {
      throw new ApiError(400, 'Mã giảm giá không hợp lệ, đã hết hạn hoặc đã hết lượt sử dụng.');
    }
    discount = Math.round(plan.price_vnd * (promo.discount_percent / 100));
    promoCode = promo.code;
  }

  const amount = Math.max(0, plan.price_vnd - discount);
  const tx = await Transaction.create({
    user_id: user._id,
    plan_code: planCode,
    amount_vnd: amount,
    discount_vnd: discount,
    promo_code: promoCode,
    promo_consumed: false,
    method,
    status: 'PENDING',
    reference: `SNR-${randomUUID().slice(0, 8).toUpperCase()}`,
  });

  return {
    id: String(tx._id),
    reference: tx.reference,
    status: tx.status,
    plan_code: planCode,
    plan_name: plan.name,
    amount_vnd: amount,
    discount_vnd: discount,
    promo_code: promoCode,
    method,
    created_at: tx.created_at,
  };
}

export async function confirmPaymentWebhook(provider, rawBody, signatureHeader, body = {}) {
  const validProvider = choice(String(provider || '').toLowerCase(), 'provider', ['vnpay', 'momo', 'card']);
  verifyWebhookSignature(rawBody, signatureHeader);

  const reference = text(body.reference, 'reference', { min: 3, max: 80 }).toUpperCase();
  const providerTxId = text(body.provider_tx_id, 'provider_tx_id', { min: 1, max: 120 });
  const nextStatus = choice(body.status, 'status', ['PAID', 'FAILED']);
  const amountVnd = Number(body.amount_vnd);
  if (!Number.isSafeInteger(amountVnd) || amountVnd < 0) {
    throw new ApiError(400, 'amount_vnd không hợp lệ.');
  }

  return transaction(async (session) => {
    const existing = await Transaction.findOne({ reference, method: validProvider }).session(session);
    if (!existing) throw new ApiError(404, 'Không tìm thấy đơn hàng thanh toán.');
    if (existing.amount_vnd !== amountVnd) {
      throw new ApiError(409, 'Số tiền xác nhận không khớp với giá trị đơn hàng.');
    }

    // Idempotent handling for repeated provider notifications
    if (existing.status !== 'PENDING') {
      if (existing.provider_tx_id && existing.provider_tx_id !== providerTxId) {
        throw new ApiError(409, 'Đơn hàng đã được xử lý với mã giao dịch khác.');
      }
      return {
        id: String(existing._id),
        reference: existing.reference,
        status: existing.status,
        idempotent: true,
      };
    }

    const now = new Date();
    const updated = await Transaction.findOneAndUpdate(
      { _id: existing._id, status: 'PENDING', amount_vnd: amountVnd },
      {
        $set: {
          status: nextStatus,
          provider_tx_id: providerTxId,
          webhook_verified_at: now,
          ...(nextStatus === 'PAID' ? { paid_at: now } : {}),
        },
      },
      { new: true, session },
    );
    if (!updated) {
      const latest = await Transaction.findById(existing._id).session(session).lean();
      return {
        id: String(existing._id),
        reference: existing.reference,
        status: latest?.status || existing.status,
        idempotent: true,
      };
    }

    if (nextStatus === 'PAID') {
      if (updated.promo_code) {
        const consumedPromo = await PromoCode.findOneAndUpdate(
          {
            code: updated.promo_code,
            active: true,
            $or: [{ expires_at: null }, { expires_at: { $gt: now } }],
            $expr: { $lt: ['$used_count', '$max_uses'] },
          },
          { $inc: { used_count: 1 } },
          { new: true, session },
        );
        if (consumedPromo) {
          updated.promo_consumed = true;
          await updated.save({ session });
        } else {
          updated.promo_note = 'exhausted_at_capture';
          await updated.save({ session });
        }
      }

      const plan = await SubscriptionPlan.findOne({ code: updated.plan_code }).session(session).lean();
      await User.updateOne({ _id: updated.user_id }, { $set: { plan: updated.plan_code } }, { session });
      await UserNotification.create(
        [
          {
            user_id: updated.user_id,
            category: 'system',
            title: `Đã kích hoạt gói Sonara ${plan?.name || updated.plan_code}`,
            description: `Mã giao dịch ${updated.reference} · ${updated.amount_vnd.toLocaleString('vi-VN')}đ`,
            href: '/settings?tab=billing',
          },
        ],
        { session },
      );
    }

    return {
      id: String(updated._id),
      reference: updated.reference,
      status: updated.status,
      idempotent: false,
    };
  });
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
