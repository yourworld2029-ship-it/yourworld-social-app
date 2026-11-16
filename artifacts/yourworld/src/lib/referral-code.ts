const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{12}$/;

export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return REFERRAL_CODE_PATTERN.test(normalized) ? normalized : null;
}

export function buildReferralAuthPath(value: unknown): string | null {
  const code = normalizeReferralCode(value);
  if (!code) return null;
  return `/auth?ref=${encodeURIComponent(code)}`;
}
