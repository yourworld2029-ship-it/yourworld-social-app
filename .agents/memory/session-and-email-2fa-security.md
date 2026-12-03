---
name: Session and email OTP security
description: Durable rules for YourWorld multi-device sessions and email-based 2FA.
---

Use the Supabase Auth `session_id` claim as the key for one device login. A remote-session removal must mark that session's refresh-token family revoked and set `auth.sessions.not_after` before deleting the app-level session row. The browser-side AuthProvider must poll the app session RPC because an already-issued access token can remain valid until expiry; on a negative result it signs out locally and shows the exact user-facing message required by the product.

The user chose **“Email code hi rakho”** rather than authenticator-app MFA. Preserve the email-code experience; do not substitute TOTP or SMS without a separate decision.

**Why:** The user explicitly selected email codes when the backend-enforcement tradeoff was explained.

**How to apply:** Email-backed recovery is intentionally still available, so do not describe this as independent or phishing-resistant AAL2 MFA. Keep owner-admin TOTP/AAL2 separate. Client-side removal of a password session is not sufficient enforcement: the provider must refuse new unverified tokens, and that protection must not be called live until the provider hook is enabled. See the email security rollout document for activation prerequisites.

**Why:** Supabase does not expose a remote device's JWT to the browser that initiated revocation, and refresh-token revocation alone does not instantly invalidate an already-issued access token.

**How to apply:** Keep session management server-authoritative through authenticated SECURITY DEFINER RPCs, explicitly deny `anon` execution, and keep passwords/OTP values out of persistence and logs.

Do not treat a populated `email_confirmed_at` as proof of inbox ownership without checking whether Auth required email confirmation when the account was created. Enabling confirmation does not retroactively verify older automatically confirmed accounts.

**Why:** The live Auth configuration allowed automatic email confirmation despite application rules referring to verified accounts. Changing that setting can secure future signups but cannot establish historical verification.

**How to apply:** Verify provider settings and templates separately from application SMTP. Any historical-account reverification needs an explicitly approved rollout; do not bulk-reset confirmation flags or unexpectedly lock existing users out.