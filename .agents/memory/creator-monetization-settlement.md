---
name: Creator monetization settlement
description: Server-authoritative creator revenue splits, buyer surcharge, payout TDS, and agreement gating.
---

## YourWorld Social ownership

The user states that YourWorld Social is their sole proprietorship and that the enterprise has Udyam registration under the YourWorld Social name.

**Why:** AdMob and payout setup must distinguish the app's trade name from the individual's verified legal payee name.

**How to apply:** Do not assume the Udyam trade name means a separate company or partnership. Keep Google payment identity aligned with the selected AdMob account type and verified bank beneficiary.

Direct Course/VIP earnings use the base price as the settlement base: buyers pay an additional 2% gateway surcharge, creators receive 80%, and the platform receives 20%. Ads and view revenue use a 70% creator / 30% platform split. Payout requests use the creator share as the threshold balance and deduct 1% TDS under Section 194-O exactly once.

**Why:** Creator-facing balances must not expose platform cuts or accidentally reduce the creator share with buyer gateway fees or duplicate TDS.

**How to apply:** Keep the database earning trigger/RPC authoritative for settlement, preserve creator-facing net-only labels, and require `terms_accepted_at` for both payout requests and payout-detail writes.

## Ad-provider choice

The user chose Google AdMob as the starting ad provider for YourWorld. Start with official test ads; estimated/client impression revenue must not directly become withdrawable earnings.

**Why:** The user approved AdMob after being told that real serving, bank receipts and automatic disbursements require separate provider approvals and verification.

**How to apply:** Preserve the 70/30 ad split. Do not represent an app bank-account form as completing AdMob payee verification, or claim automatic creator transfers without a separately approved payout integration.

AdMob is currently test-only: keep Google's demo IDs behind the owner-admin MFA screen, initialize only for an explicit test request after the UMP consent check, and do not load ads in ordinary app use. No real AdMob account, live ad unit, revenue import, or automated payout is connected.

**Why:** The user has not opened an AdMob account or completed Google's app, identity, payment, and readiness reviews.

**How to apply:** Do not replace demo IDs or enable general-user ad placements until the provider account is approved, app-wide consent/privacy requirements are implemented, and the user explicitly authorizes live ads.

## Creator payout statement presentation

For now, use a simple payout email without a PDF, tax breakdown or platform share. Do not say the account was credited merely because an admin marked a manual transfer complete: say the payout was sent and bank processing may take time. Reserve credited wording for bank/provider-confirmed receipt.

**Why:** After reviewing the PDF and tax implications, the user chose simple transfer notifications instead. An admin's manual completion is not evidence of bank credit.

**How to apply:** Keep tax calculations and statutory obligations separate from email presentation. If PDF statements are requested again, show the platform share as a percentage only, not a currency amount.

## Country-specific payout currency and manual USD processing

Ad-revenue retry keys must identify a stable provider-specific creator/video allocation, not a fresh request or random attempt. A retry with different money, creator, video or currency must fail instead of crediting again.

**Why:** The user requested protection against duplicate earnings and double payouts. A provider report can cover multiple creators/videos, so a whole-report ID alone is not necessarily a unique earning allocation.

**How to apply:** Future ad-provider imports must use the keyed settlement path and preserve existing eligibility/split checks. Do not equate database duplicate protection with preventing a human from sending two separate manual bank transfers.

Payout currency follows the saved profile country: India uses INR, non-India uses USD, and the wallet shows only the profile's currency. Earnings in another currency are not mixed into the displayed balance or silently converted. Payout requests use the fixed monthly 1st–5th window. USD transfers remain manual; an MFA-protected admin records an external transfer reference. No Stripe or automatic USD transfer provider is connected.

**Why:** The user chose actual USD balances and dismissed connecting a payment integration, so the app must not imply automatic USD transfers or hide FX conversions.

**How to apply:** Keep currency attached to each earning and payout request, derive it server-side from the saved country, filter wallet totals and thresholds to that currency, and use MFA-protected manual settlement until the user explicitly selects a transfer provider.

## International payout KYC

For non-Indian creators, keep tax IDs, bank numbers, and PayPal email encrypted with a Vault-held key and inaccessible through direct client table reads. Creators can retrieve only their own details; admin decryption and KYC decisions require MFA and an audit record. Normalize PayPal email before enforcing one-account uniqueness. Require approved KYC before a USD request, then keep the payout itself in the existing manual-review flow. The India payout path stays separate.

**Why:** International payout details include sensitive tax and banking data, and the app has no approved automatic USD transfer provider.

**How to apply:** Keep country validation, encryption, PayPal uniqueness, and KYC state checks in the database; expose owner-scoped form RPCs and audited AAL2 admin review only.

Confirmed copyright/fraud findings may hold unpaid earnings linked to the content for a 7-day dispute period. If unresolved after that, the amount remains held until an admin reviews it; do not automatically forfeit or transfer it to platform revenue. The day-27 payout check evaluates existing active payout holds only, and transfers remain manually processed in the 1–5 window.

**Why:** The user explicitly chose continued hold and admin review instead of automatic forfeiture, and limited the scheduled monthly check to existing payout holds.

**How to apply:** Keep held creator shares out of available balance and payout requests, show them separately in the wallet, require an audited admin release, and preserve the current manual payout flow.

Paid-video purchases use an 80% creator / 20% platform split, with the actual gateway charge or 2.36% fallback estimate deducted from the creator remainder. Video-ad settlements are recorded as source `ads` and use the 70% creator / 30% platform split, including eligible saved Live replay posts.

**Why:** Keep paid-video commission distinct from ad revenue, and preserve the confirmed 70/30 ad share for saved Live replay earnings.

**How to apply:** Keep the database earning-share helpers authoritative; classify ad settlements as `ads`, paid-video purchases as `video`, and deduct gateway fees only according to each flow's existing rule.

In-app playback must not bypass paid/VIP access checks: only resolve a restricted video's media URL after confirming the creator or an active user-specific access grant. Feed autoplay and poster-frame extraction are limited to public, free videos.

**Why:** A direct video route or an inline preview can bypass the controls shown on a card if it receives a restricted media source before access is confirmed.

**How to apply:** Gate the shared-player activation before URL resolution, and do not register non-public or priced media as feed autoplay candidates.

Creator monetization watch time counts only authenticated views of public-access videos while the creator account is public. Preserve account privacy transitions so watch time accrued during private periods remains excluded after the account becomes public again; for minute-bucketed live watch events, exclude any minute that overlaps a private period.

**Why:** Private periods must pause monetization eligibility without erasing valid public-period watch time or counting time that overlaps a privacy change.

**How to apply:** Use the persisted `profiles.is_private` status and its history in both the long-video and saved-live watch-hour aggregates; do not reset privacy history when the account is made public.