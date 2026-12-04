import React, { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Capacitor } from "@capacitor/core";
import { emailConfirmationRedirect } from "@/lib/email-confirmation";
import { consumeEmailSignup, rememberEmailSignup } from "@/lib/pending-email-signup";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Lock, Mail, ArrowRight, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { trackEvent } from "@/lib/analytics";
import { PasswordSecurityModal } from "@/components/yw/PasswordSecurityModal";
import { clearAuthReturnTo, getAuthReturnTo } from "@/lib/auth-intents";
import { normalizeReferralCode } from "@/lib/referral-code";
import { getDeviceMinimumSignupAge, type SignupMinimumAge } from "@/lib/age-requirements";
import { emailSecurityRequest, acceptEmailSession, rememberEmailChallenge } from "@/lib/email-security";

type AuthSearch = {
  redirect?: string;
  ref?: string;
  referralSignup?: boolean;
  socialSignup?: boolean;
  nativeCallback?: "pending" | "complete" | "failed";
};

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): AuthSearch => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    ref: normalizeReferralCode(search.ref) ?? undefined,
    referralSignup: search.referral_signup === "1",
    socialSignup: search.social_signup === "1",
    nativeCallback:
      search.nativeCallback === "pending" ||
      search.nativeCallback === "complete" ||
      search.nativeCallback === "failed"
        ? search.nativeCallback
        : undefined,
  }),
  component: AuthPage,
});

const SIGNUP_CONSENT_KEY = "yourworld:pending-social-signup-consent";
const SIGNUP_POLICY_VERSION = "2026-09-22";

function createSignupConsentMetadata(minimumAge: SignupMinimumAge) {
  const acceptedAt = new Date().toISOString();
  return {
    yourworld_terms_accepted_at: acceptedAt,
    yourworld_terms_version: SIGNUP_POLICY_VERSION,
    yourworld_community_guidelines_accepted_at: acceptedAt,
    yourworld_community_guidelines_version: SIGNUP_POLICY_VERSION,
    yourworld_age_confirmed_at: acceptedAt,
    yourworld_age_minimum_confirmed: true,
    yourworld_minimum_age_requirement: minimumAge,
  };
}

function savePendingSocialConsent(minimumAge: SignupMinimumAge) {
  try {
    window.localStorage.setItem(
      SIGNUP_CONSENT_KEY,
      JSON.stringify({
        ...createSignupConsentMetadata(minimumAge),
        createdAt: Date.now(),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function clearPendingSocialConsent() {
  try {
    window.localStorage.removeItem(SIGNUP_CONSENT_KEY);
  } catch {
    // Nothing else is stored here; the callback will fail closed if unavailable.
  }
}

function consumePendingSocialConsent() {
  try {
    const raw = window.localStorage.getItem(SIGNUP_CONSENT_KEY);
    clearPendingSocialConsent();
    if (!raw) return { status: "missing" as const, metadata: null };
    const value = JSON.parse(raw) as Record<string, unknown>;
    const age = Number(value.createdAt);
    if (
      value.yourworld_age_minimum_confirmed !== true ||
      (value.yourworld_minimum_age_requirement !== 13 &&
        value.yourworld_minimum_age_requirement !== 16) ||
      typeof value.yourworld_terms_accepted_at !== "string" ||
      typeof value.yourworld_community_guidelines_accepted_at !== "string" ||
      !Number.isFinite(age) ||
      Date.now() - age > 30 * 60_000
    ) {
      return { status: "invalid" as const, metadata: null };
    }
    const { createdAt: _createdAt, ...metadata } = value;
    return { status: "valid" as const, metadata };
  } catch {
    return { status: "invalid" as const, metadata: null };
  }
}

function signupMetadata(identifier: string, isEmail: boolean) {
  const normalized = identifier.trim().toLowerCase();
  const source = isEmail ? normalized.split("@")[0] : "user";
  const base = source.replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "user";

  // Keep the profile username stable for this identifier while avoiding
  // collisions when two people share the same email local-part.
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).slice(0, 7);
  const username = `${base.slice(0, 24)}_${suffix}`;
  const displayName = isEmail ? (source || "YourWorld user") : "YourWorld user";

  // Existing Supabase profile triggers may read either `username` or the
  // OAuth-style `user_name`, so provide both without changing existing rows.
  return {
    username,
    user_name: username,
    display_name: displayName,
    full_name: displayName,
    name: displayName,
  };
}

function AuthPage() {
  const {
    redirect,
    ref: referralCode,
    referralSignup,
    socialSignup,
    nativeCallback,
  } = Route.useSearch();
  const [mode, setMode] = useState<"signin" | "signup">(
    referralCode ? "signup" : "signin",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmationPending, setConfirmationPending] = useState(false);
  const [confirmationCooldown, setConfirmationCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [nativeCallbackBusy, setNativeCallbackBusy] = useState(false);
  const [passwordRecoveryOpen, setPasswordRecoveryOpen] = useState(false);
  const navigate = useNavigate();
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [confirmedMinimumAge, setConfirmedMinimumAge] = useState(false);
  const [nativePlatform, setNativePlatform] = useState(false);
  const [minimumSignupAge, setMinimumSignupAge] = useState<SignupMinimumAge>(13);
  const consentComplete = acceptedPolicies && confirmedMinimumAge;

  useEffect(() => {
    const isNative = Capacitor.isNativePlatform();
    setNativePlatform(isNative);
    setMinimumSignupAge(getDeviceMinimumSignupAge());
    if (!isNative) setMode("signin");
  }, []);

  const finishAuthentication = async (
    claimReferral = false,
    requireSocialConsent = false,
  ) => {
    const pendingSocialConsent = consumePendingSocialConsent();
    if (
      requireSocialConsent &&
      pendingSocialConsent.status !== "valid"
    ) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      toast.error("Signup consent could not be verified. Please try Google or Apple again.");
      return;
    }
    if (pendingSocialConsent.status === "valid") {
      try {
        const { error } = await supabase.auth.updateUser({ data: pendingSocialConsent.metadata });
        if (error) throw error;
      } catch (error) {
        console.error("[auth] Could not save required social signup consent", error);
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        toast.error("We couldn't save your required consent. Please try signing in again.");
        return;
      }
    }
    const pendingEmailSignup = consumeEmailSignup((await supabase.auth.getSession()).data.session?.user.id);
    const signupReferralCode = pendingEmailSignup?.referralCode || referralCode;
    if (signupReferralCode && (claimReferral || Boolean(pendingEmailSignup))) {
      try {
        const { data, error } = await supabase.rpc(
          "claim_referral_attribution" as never,
          {
            p_referral_code: signupReferralCode,
          } as never,
        );
        if (error) throw error;
        if (data !== true) {
          toast.error("Your account is ready, but this referral could not be recorded.");
        }
      } catch (error) {
        console.error("[referrals] Could not attach verified signup referral.", error);
        toast.error("Your account is ready, but this referral could not be recorded.");
      }
    }
    const destination = getAuthReturnTo(pendingEmailSignup?.redirect || redirect);
    clearAuthReturnTo();
    await navigate({ to: destination as never, replace: true });
  };

  // Supabase persists password and OAuth sessions in the browser.
  useEffect(() => {
    let alive = true;
    if (nativeCallback === "pending") {
      setNativeCallbackBusy(true);
      return () => { alive = false; };
    }
    if (nativeCallback === "failed") {
      setNativeCallbackBusy(false);
      return () => { alive = false; };
    }
    if (nativeCallback === "complete") setNativeCallbackBusy(true);
    void (async () => {
      try {
        const callbackUrl = new URL(window.location.href);
        const fragment = new URLSearchParams(callbackUrl.hash.slice(1));
        const callbackError = fragment.get("error_description") || callbackUrl.searchParams.get("error_description") || "";
        const proof = /YW_EMAIL_2FA_REQUIRED:([0-9a-f-]{36}\.[0-9]{10}\.[0-9a-f]{32}\.[0-9a-f]{64})/.exec(callbackError)?.[1];
        if (proof) {
          callbackUrl.hash = "";
          callbackUrl.searchParams.delete("error");
          callbackUrl.searchParams.delete("error_code");
          callbackUrl.searchParams.delete("error_description");
          window.history.replaceState(null, "", callbackUrl.pathname + callbackUrl.search);
          const response = await emailSecurityRequest({ op: "proof", proof });
          if (!response.challenge || !response.email) throw new Error("Could not continue sign-in.");
          rememberEmailChallenge({ challenge: response.challenge, email: response.email, cooldown: 60 });
          if (alive) await navigate({ to: "/verify-2fa", search: { email: response.email, redirect: getAuthReturnTo(redirect) }, replace: true });
          return;
        }
        const { data } = await supabase.auth.getSession();
        if (alive && data.session) {
          await finishAuthentication(referralSignup, socialSignup);
          if (alive && nativeCallback === "complete") {
            setNativeCallbackBusy(false);
          }
        } else if (alive && nativeCallback === "complete") {
          setNativeCallbackBusy(false);
          toast.error("Google sign-in could not finish. Please try again.");
        }
      } catch (error) {
        console.error("[auth] Could not finish sign in", error);
        if (alive && nativeCallback === "complete") setNativeCallbackBusy(false);
        if (alive) toast.error("We couldn't finish sign in. Please try again.");
      }
    })();
    return () => { alive = false; };
  }, [navigate, redirect, referralCode, referralSignup, socialSignup, nativeCallback]);

  // Social Logins
  const handleSocialLogin = async (provider: "google" | "apple") => {
    if (!nativePlatform) {
      toast.error("Google and Apple sign-in are temporarily unavailable in the browser.");
      return;
    }
    const currentMinimumAge = getDeviceMinimumSignupAge();
    if (currentMinimumAge !== minimumSignupAge) {
      setMinimumSignupAge(currentMinimumAge);
      setConfirmedMinimumAge(false);
      toast.error(
        currentMinimumAge === 16
          ? "Your device settings indicate Australia. Confirm that you are at least 16."
          : "Your device age requirement changed. Please review and confirm it again.",
      );
      return;
    }
    if (!consentComplete) {
      toast.error("Accept the Terms and Community Guidelines and confirm your age to continue.");
      return;
    }
    if (!savePendingSocialConsent(currentMinimumAge)) {
      toast.error("Consent could not be saved on this device. Please enable browser storage and retry.");
      return;
    }
    trackEvent("auth_started", { method: provider, mode });
    setLoading(true);
    try {
      const configuredAppUrl = import.meta.env['VITE_APP_URL'];
      const appOrigin = configuredAppUrl || window.location.origin;
      const callbackUrl = new URL("/auth", appOrigin);
      callbackUrl.searchParams.set("redirect", getAuthReturnTo(redirect));
      callbackUrl.searchParams.set("social_signup", "1");
      if (referralCode) callbackUrl.searchParams.set("ref", referralCode);
      if (referralCode && mode === "signup") {
        callbackUrl.searchParams.set("referral_signup", "1");
      }
      const redirectTo = callbackUrl.toString();
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo },
      });
      if (error) {
        clearPendingSocialConsent();
        toast.error(error.message);
      }
    } catch (error) {
      clearPendingSocialConsent();
      toast.error(error instanceof Error ? error.message : "Could not start sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();

    if (password.length < 6) {
      toast.error("Password must be at least 6 characters.");
      return;
    }

    if (mode === "signup" && password !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    if (mode === "signup" && !nativePlatform) {
      toast.error("New accounts can currently be created only in the YourWorld mobile app.");
      return;
    }
    if (mode === "signup") {
      const currentMinimumAge = getDeviceMinimumSignupAge();
      if (currentMinimumAge !== minimumSignupAge) {
        setMinimumSignupAge(currentMinimumAge);
        setConfirmedMinimumAge(false);
        toast.error(
          currentMinimumAge === 16
            ? "Your device settings indicate Australia. Confirm that you are at least 16."
            : "Your device age requirement changed. Please review and confirm it again.",
        );
        return;
      }
    }
    if (mode === "signup" && !consentComplete) {
      toast.error("Accept the Terms and Community Guidelines and confirm your age to sign up.");
      return;
    }

    setLoading(true);

    try {
      if (mode === "signin") {
        const response = await emailSecurityRequest({ op: "password", email: normalizedEmail, password });
        if (response.challenge && response.email) {
          rememberEmailChallenge({ challenge: response.challenge, email: response.email, cooldown: 60 });
          toast.success("Enter the 6-digit code sent to your email");
          await navigate({
            to: "/verify-2fa",
            search: { email: response.email, redirect: getAuthReturnTo(redirect) },
            replace: true,
          });
          return;
        }
        await acceptEmailSession(response.session);
        trackEvent("auth_completed", { method: "email", mode });
        toast.success("Welcome back.");
        await finishAuthentication();
        return;
      }
      const { data, error } = await supabase.auth.signUp({
            email: normalizedEmail,
            password,
            options: {
              data: {
                ...signupMetadata(normalizedEmail, true),
                ...createSignupConsentMetadata(minimumSignupAge),
              },
              emailRedirectTo: emailConfirmationRedirect(),
            },
          });

      if (error) {
        if (error.message.toLowerCase().includes("email not confirmed")) setConfirmationPending(true);
        toast.error(error.message);
        return;
      }

      if (mode === "signup" && !data.session) {
        setConfirmationPending(true);
        if (data.user?.id) rememberEmailSignup(data.user.id, referralCode, getAuthReturnTo(redirect));
        trackEvent("account_created", {
          method: "email",
          email_confirmation_required: true,
        });
        toast.success("Account created. Check your email to confirm your address.");
        setMode("signin");
        setPassword("");
        setConfirmPassword("");
        return;
      }

      if (mode === "signup") {
        trackEvent("account_created", {
          method: "email",
          email_confirmation_required: false,
        });
      }
      trackEvent("auth_completed", { method: "email", mode });
      toast.success("Welcome back.");
      await finishAuthentication(mode === "signup" && Boolean(referralCode));
    } catch (error) {
      if (error instanceof Error && /email not confirmed/i.test(error.message)) setConfirmationPending(true);
      toast.error(error instanceof Error ? error.message : "Authentication request failed.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (confirmationCooldown <= 0) return;
    const timer = window.setTimeout(() => setConfirmationCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [confirmationCooldown]);

  const resendConfirmation = async () => {
    if (loading || confirmationCooldown > 0 || !email.trim()) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup", email: email.trim().toLowerCase(),
        options: { emailRedirectTo: emailConfirmationRedirect() },
      });
      if (error) throw error;
      setConfirmationCooldown(60);
      toast.success("If confirmation is required, a fresh email has been requested. Check your inbox and spam folder.");
    } catch {
      toast.error("Could not resend confirmation. Check your connection and try again.");
    } finally { setLoading(false); }
  };

  if (
    nativeCallbackBusy ||
    nativeCallback === "pending" ||
    nativeCallback === "complete"
  ) {
    return (
      <div
        className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-slate-950 bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(120,119,198,0.3),rgba(255,255,255,0))] p-4 text-slate-100"
        role="status"
        aria-live="polite"
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-pink-500 to-purple-600 shadow-lg shadow-pink-500/20">
          <LoaderCircle className="h-7 w-7 animate-spin text-white" />
        </div>
        <p className="text-sm text-slate-300">Signing you in to YourWorld…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(120,119,198,0.3),rgba(255,255,255,0))] p-4">
      <Card className="w-full max-w-md bg-slate-900/80 border-slate-800 backdrop-blur-xl shadow-2xl text-slate-100">
        <CardHeader className="text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-gradient-to-tr from-pink-500 to-purple-600 flex items-center justify-center shadow-lg shadow-pink-500/20 mb-2">
            <Lock className="w-6 h-6 text-white" />
          </div>
          <CardTitle className="text-2xl font-bold bg-gradient-to-r from-white via-slate-200 to-slate-400 bg-clip-text text-transparent">
            YourWorld
          </CardTitle>
          <CardDescription className="text-slate-400 text-sm">
            {referralCode
              ? "You were invited to YourWorld. Create an account to join."
              : "Sign in securely with your YourWorld account"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 rounded-lg border border-slate-800 bg-slate-950/40 p-1">
            {(["signin", "signup"] as const).map((authMode) => (
              <button
                key={authMode}
                type="button"
                onClick={() => {
                  if (authMode === "signup" && !nativePlatform) return;
                  setMode(authMode);
                  setPassword("");
                  setConfirmPassword("");
                }}
                disabled={authMode === "signup" && !nativePlatform}
                className={`rounded-md px-3 py-2 text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                  mode === authMode
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-500 hover:text-slate-300"
                }`}
              >
                {authMode === "signin" ? "Sign In" : "Sign Up"}
              </button>
            ))}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
            <p className="text-[11px] leading-4 text-slate-500">
              Required for sign-up and Google/Apple sign-in. Password sign-in is unaffected.
            </p>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-slate-300">
              <input
                type="checkbox"
                checked={acceptedPolicies}
                onChange={(event) => setAcceptedPolicies(event.target.checked)}
                aria-required="true"
                className="mt-1 h-4 w-4 shrink-0 accent-pink-500"
              />
              <span>
                I agree to the{" "}
                <Link
                  to="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-pink-300 underline underline-offset-2"
                >
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link
                  to="/community-guidelines"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-pink-300 underline underline-offset-2"
                >
                  Community Guidelines
                </Link>
                .
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-slate-300">
              <input
                type="checkbox"
                checked={confirmedMinimumAge}
                onChange={(event) => setConfirmedMinimumAge(event.target.checked)}
                aria-required="true"
                className="mt-1 h-4 w-4 shrink-0 accent-pink-500"
              />
              <span>
                {minimumSignupAge === 16
                  ? "I confirm that I am at least 16 years old."
                  : "I confirm that I am at least 13 years old or the higher minimum age required where I live."}
              </span>
            </label>
            {minimumSignupAge === 16 && (
              <p className="pl-6 text-[11px] leading-4 text-amber-200/80">
                Australia was inferred from this device's language or time zone. Device settings can
                be changed and do not verify your age or actual location.
              </p>
            )}
          </div>

          {/* One-Tap Social Logins */}
          <div className="space-y-2">
            {!nativePlatform && (
              <p className="text-center text-xs leading-4 text-amber-200/80">
                Browser account creation and Google/Apple sign-in are temporarily paused. Existing
                email and password sign-in remains available.
              </p>
            )}
            <Button
              onClick={() => handleSocialLogin("google")}
              disabled={!nativePlatform || loading}
              variant="outline"
              className="w-full bg-slate-950/40 border-slate-800 text-white hover:bg-slate-800 transition-all flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24"><path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.8 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.3 9 5 12 5z"/><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"/><path fill="#FBBC05" d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.3s.2-1.6.4-2.3L1.9 7.3C.7 9.7 0 10.8 0 12s.7 2.3 1.9 4.7l3.7-2.9z"/><path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.3-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z"/></svg>
              Continue with Google
            </Button>
            <Button
              onClick={() => handleSocialLogin("apple")}
              disabled={!nativePlatform || loading}
              variant="outline"
              className="w-full bg-slate-950/40 border-slate-800 text-white hover:bg-slate-800 transition-all flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4 fill-current" viewBox="0 0 170 170"><path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.82.13-9.62-1.95-14.42-6.23-3.23-2.82-7.17-7.53-11.83-14.13-6.3-8.91-11.35-18.78-15.15-29.61-3.8-10.83-5.7-21.2-5.7-31.1 0-14.83 3.82-27.17 11.47-37.03 7.65-9.85 17.38-14.88 29.18-15.08 4.7 0 9.87 1.18 15.52 3.53 5.65 2.35 9.58 3.53 11.78 3.53 2.08 0 6.08-1.22 12-3.66 5.92-2.44 11.02-3.56 15.3-3.35 11.53.53 20.82 4.8 27.87 12.82-10.23 6.18-15.22 14.82-14.97 25.92.25 8.7 3.49 16.03 9.72 22 6.23 5.97 13.79 9.17 22.68 9.6-2.58 7.72-5.92 15.33-10.02 22.82zM119.22 31.85c0-6.95 2.52-13.62 7.57-20.02 5.05-6.4 11.45-10.45 19.2-12.15.28 2.03.42 3.88.42 5.55 0 7.07-2.6 13.88-7.8 20.43-5.2 6.55-11.62 10.55-19.27 12-0.08-1.63-0.12-3.23-0.12-4.81z"/></svg>
              Continue with Apple
            </Button>
          </div>

          <div className="relative flex py-2 items-center">
            <div className="flex-grow border-t border-slate-800"></div>
            <span className="flex-shrink mx-4 text-xs text-slate-500 uppercase">Or Continue With Email</span>
            <div className="flex-grow border-t border-slate-800"></div>
          </div>

          <form onSubmit={handlePasswordAuth} className="space-y-3">
            <div className="relative">
              <Mail className="absolute left-3 top-3 h-5 w-5 text-slate-500" />
              <Input
                type="email"
                autoComplete="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 bg-slate-950/50 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-pink-500 transition-all"
                required
              />
            </div>
            <Input
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="bg-slate-950/50 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-pink-500 transition-all"
              minLength={6}
              required
            />
            {mode === "signup" && (
              <Input
                type="password"
                autoComplete="new-password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="bg-slate-950/50 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-pink-500 transition-all"
                minLength={6}
                required
              />
            )}
            <Button
              type="submit"
              disabled={loading || (mode === "signup" && !nativePlatform)}
              className="w-full bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-600 hover:to-purple-700 text-white font-medium py-2 rounded-lg shadow-lg shadow-pink-500/25 transition-all flex items-center justify-center gap-2"
            >
              {loading
                ? mode === "signin" ? "Signing In..." : "Creating Account..."
                : mode === "signin" ? "Sign In" : "Create Account"}
              <ArrowRight className="w-4 h-4" />
            </Button>
            {confirmationPending && mode === "signin" ? (
              <button type="button" onClick={() => void resendConfirmation()}
                disabled={loading || confirmationCooldown > 0}
                className="w-full text-sm text-pink-300 disabled:opacity-50">
                {confirmationCooldown > 0 ? `Resend confirmation in ${confirmationCooldown}s` : "Resend confirmation email"}
              </button>
            ) : null}
            {mode === "signin" && (
              <button
                type="button"
                onClick={() => setPasswordRecoveryOpen(true)}
                className="w-full pt-1 text-center text-xs font-medium text-slate-400 transition-colors hover:text-pink-300"
              >
                Forgot Password?
              </button>
            )}
          </form>
        </CardContent>
      </Card>
      <PasswordSecurityModal
        open={passwordRecoveryOpen}
        onOpenChange={setPasswordRecoveryOpen}
        initialEmail={email}
        initialFlow="forgot"
        onSuccess={() => finishAuthentication()}
      />
    </div>
  );
}
