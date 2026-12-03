const KEY = "yw.pending-email-signup";
type PendingSignup = { userId: string; referralCode?: string; redirect: string; expiresAt: number };

export function rememberEmailSignup(userId: string, referralCode: string | undefined, redirect: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ userId, referralCode, redirect, expiresAt: Date.now() + 86_400_000 }));
  } catch { /* Signup must not fail when local storage is unavailable. */ }
}

export function consumeEmailSignup(userId: string | undefined): PendingSignup | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingSignup;
    if (!value || typeof value.userId !== "string" || typeof value.redirect !== "string" ||
      !Number.isFinite(value.expiresAt) || value.expiresAt < Date.now()) {
      localStorage.removeItem(KEY);
      return null;
    }
    if (!userId || value.userId !== userId) return null;
    localStorage.removeItem(KEY);
    return { ...value, referralCode: typeof value.referralCode === "string" ? value.referralCode : undefined };
  } catch { return null; }
}
