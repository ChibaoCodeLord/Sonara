import { createHash, timingSafeEqual } from 'node:crypto';

export const VALID_ADMIN_TIERS = ['super_admin', 'moderator', 'reviewer'];
export const ADMIN_LOCK_MINUTES = 15;

export const isValidAdminTier = (tier) => typeof tier === 'string' && VALID_ADMIN_TIERS.includes(tier);

export const hashAdminSecret = (value) => createHash('sha256').update(String(value)).digest('hex');

export function verifyOtpCode(submittedCode, storedSecret) {
  if (!/^\d{6}$/.test(String(submittedCode || '')) || !storedSecret) return false;
  const candidate = storedSecret.length === 64 ? hashAdminSecret(submittedCode) : String(submittedCode);
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(storedSecret, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
