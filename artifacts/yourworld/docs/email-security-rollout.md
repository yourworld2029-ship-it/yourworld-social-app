# Email security and installer rollout

## Scope and safety

This preserves email codes, not authenticator-app enrollment. **Email recovery
remains an email-possession recovery mechanism. It is not independent,
phishing-resistant AAL2 MFA.** Owner-admin TOTP/AAL2 checks are unchanged.
No payout, account deletion, real-account password/email change or historical
notification resend is part of this rollout.

## What must happen before protection is live

The code alone cannot prevent a client calling Supabase Auth directly. The
**Custom Access Token hook must be enabled in the correct runtime project**.
Until then, do not claim that password-only API sign-in is blocked.

1. Confirm the runtime project from the configured Supabase URL, not a possibly
   different dashboard/management connection.
2. In a controlled staging project, apply
   `drizzle/migrations/0149_email_signin_security.sql`. It is transactional and
   idempotent; it does **not** enable an Auth hook or delete any user.
3. Publish the matching web/server build and install the matching Android
   build. New login/recovery requests use `/email-security` on that hosted
   server. Older APKs will not implement the new challenge protocol.
4. Test the new login, recovery and setup flow using an authorized test inbox.
   Codes are sent by the existing application SMTP sender. This is separate
   from Supabase's dashboard SMTP configuration. The server creates the final
   Auth session only after successful challenge completion.
5. Apply the migration to the confirmed runtime project through the
   owner-authorized SQL deployment path. Do not rerun or alter the earlier
   scheduler migrations.
6. In Supabase Authentication → Hooks, enable the **Custom Access Token**
   Postgres hook `public.yw_email_access_token_hook`.
   Do not replace an existing access-token hook without inspecting and combining
   its behavior first. Do not change the Password Verification hook.
7. With the controlled opted-in account, verify that direct password sign-in
   returns an email-verification-required error **without access/refresh
   tokens**. Complete the app email-code flow and confirm that the final
   session works for both protected data access and provider account operations.
   Verify a non-2FA account and owner-admin TOTP/AAL2 separately.

Do not enable the hook before the matching server and app are available.
Older APKs cannot complete new email-2FA sign-ins after this hook is enabled;
arrange the matching app update before activation. Do not activate while
application SMTP delivery remains unverified.
Existing pre-migration sessions are intentionally allowed to refresh; this is
a bounded rollout compatibility rule, not proof that those sessions passed a
new challenge. New successful email challenges are bound to provider session
IDs and remain valid when that session refreshes.

### Current rollout state

The owner authorized the agent to apply the preparation SQL. It was applied
to the confirmed runtime project through the connected Supabase integration.
Read-only checks confirmed the migration record, six private tables, denied
client schema/table/function access, server-only challenge operations,
Auth-service-only hook execution and the protected settings trigger.
No existing users/content were deleted and the provider hook was **not**
enabled. Application SMTP credentials are present, but actual new-code
delivery is still unverified. The matching server and Testing APK 1.0.500
await user-initiated publication before the controlled live tests.

## How the email gate works

- The provider validates a password/OAuth credential first. For an opted-in
  account, the hook refuses to mint a new unverified token and returns a signed,
  five-minute primary-factor proof instead.
- The server validates the proof using a service-only RPC. It sends a fresh
  six-digit code to the user's confirmed email. Proofs are single-use.
- A random 256-bit challenge is stored on the client; only its hash and the
  salted code hash are persisted in the private database schema.
- Verification expires in ten minutes, is limited to five attempts and has
  an enforced 60-second resend cooldown and three-resend cap. Email/IP
  request limits are database-backed, across application instances.
- Successful atomic completion creates a 30-second one-use provider issuance
  permit. The server generates a non-mailed Auth link and exchanges it
  internally, while the hook records the resulting verified session ID.
- Recovery is a distinct authorized email-possession path. Setup requires the
  same authenticated user/session; direct client changes to the 2FA flag are
  rejected. Disable requires a server-verified permitted session.
- Neither codes, primary-factor proofs, passwords nor auth tokens are logged.
  No service key, challenge hash or internal Auth link is returned to clients.

## Installer deployment

`/app.apk`, `/download-apk` and `/get-my-apk` resolve to the same latest intended
installer instead of independent stale copies. Both the standalone web handler
and API artifact support this; a production deployment no longer depends on
mounting the separate API artifact just to serve its APK.

By default, production accepts **only** timestamped `-release-signed.apk` files produced by
the existing production signing identity. Missing output returns an explicit
503 rather than silently shipping a debug build or the obsolete fixed APK.
Development may serve a versioned Debug APK for internal testing.

The owner explicitly selected a public **Testing APK** for this rollout.
`VITE_APK_CHANNEL=testing` is the explicit build/runtime opt-in: both download
handlers and the build stager select versioned Debug APKs only. The button,
download filename and response channel identify the installer as testing.
The deployment exclusion permits this rollout's exact testing file rather
than every historical Debug APK. This is not permission to rotate or replace
the established production signing identity. To return to official releases,
remove this setting, rebuild, and stage a correctly signed release installer.

The deployment exclusion permits the production-signed APK input, while
excluding other Debug APKs, Android caches and generated internal-test output. Git
still excludes all APK binaries. The web build stages only the highest-version
installer in the selected channel into its public output and strips all APKs from
the Capacitor app's own web bundle.

If signing secrets are absent, use the secure Secrets flow to restore the
existing identity; never generate or substitute a key. Required names:
`ANDROID_RELEASE_KEYSTORE_BASE64`, `ANDROID_RELEASE_KEYSTORE_PASSWORD`,
`ANDROID_RELEASE_KEY_ALIAS`, `ANDROID_RELEASE_KEY_PASSWORD`.
After user-initiated publication, check HTTP status, APK MIME type, version
headers, actual package version, signer certificate and downloaded SHA-256.

## Verification evidence and limits

- Focused Node tests cover password-only withholding, signed proof handling,
  failed settings lookup, invalid OTP, successful session issuance, recovery
  enumeration response, resend cooldown, authenticated setup, disable,
  cross-account password checks, SMTP rejection and CORS.
- A disposable local PostgreSQL suite exercises the actual migration twice,
  hook token denial, successful final-token issuance, proof/code replay,
  expiry, attempt/rate limits, setup-session binding, direct client denial,
  pre-rollout continuity and eight concurrent completions producing one win.
- Installer tests prove canonical aliases choose the highest version, return
  matching bytes/headers and reject debug/stale copies in production.
- Monetization assertions preserve INR/USD KYC/threshold/window requirements
  and test-only advertising disclosures without changing email copy.

**These are isolated checks, not real inbox or device delivery evidence.**
Real signup confirmation, password reset plus new-password login, opted-in
email verification, both-address email change, review/correction notices,
payout status notices and deletion/copyright receipts need controlled inbox
checks. Use synthetic records, never a real payout or customer deletion.
Keep blocked cases marked unverified rather than calling an idle queue a
successful mail-delivery test.

The mocked mobile-browser pass also exercised resend, rejected-code handling,
the specific same-password error and a fresh-challenge successful reset. No
real account or password was changed. As with the previous recovery flow, a
valid email recovery code establishes a session before the password update;
rejecting an unchanged password does not retroactively undo inbox verification.

The application SMTP authentication-only probe did not complete in this
workspace (no email was sent). Do not treat it, or the earlier successful
Supabase SMTP inbox screenshot, as proof that the application's separate SMTP
sender will deliver the new codes. Confirm that sender with the controlled
inbox before enabling the hook in production.
