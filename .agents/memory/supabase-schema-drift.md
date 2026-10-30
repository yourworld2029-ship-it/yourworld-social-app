---
name: Supabase schema drift
description: How to handle mismatches between generated Supabase types, legacy SQL, and the live data-bearing schema.
---

When the live Supabase schema differs from generated types, use narrowly scoped compatibility reads and writes that react only to explicit PostgREST missing-column errors. Do not reset data or assume generated types prove the live schema.

**Why:** The app can retain older column names while locally generated types describe a newer intended schema. Blind migrations or resets risk existing user data, while unconditional new-column queries break otherwise valid rows.

**How to apply:** Prefer the runtime error as evidence, alias legacy columns where semantics are known, remove only fields explicitly reported missing, and keep unrelated database errors visible. Apply remote schema changes only after confirming the management connection targets the runtime project.

Compatibility-aware exact counts must preserve PostgREST error bodies.

**Why:** HEAD requests omit the JSON error body, so a missing optional column cannot be identified and the compatibility retry never runs. Mocked errors can conceal this transport difference.

**How to apply:** Use an exact-count GET with a one-row limit where missing-column fallback is required. Read the total from the count header, not the limited data length, and verify against the runtime endpoint with the public client as well as unit tests.

For call signaling specifically, keep SDP and role-separated ICE candidates inside the verified participant-protected `calls.signal_data` envelope unless top-level columns are confirmed in the runtime schema.

**Why:** The live calls table exposes `signal_data`; writing guessed `offer` or `answer` columns would make call setup fail before WebRTC starts.

**How to apply:** Treat the database record as authoritative and let Realtime only accelerate delivery. Poll participant call rows on a short interval and rehydrate offer, answer, ICE, and terminal status from the envelope.

For social interactions, verify the runtime table inventory before introducing feature-specific tables: YourWorld now has a dedicated `public.moments` table for new Moment writes, with a backfilled compatibility path for legacy `posts.kind = 'moment'` rows; canonical DMs use `messages`, and comments use `public.comments` even though generated types may still describe `post_comments`.

**Why:** Older app code expected standalone Moment tables, legacy direct-message rows, and a generated `post_comments` model. Adding the Moment table without backfilling would make older Moments disappear once the posts fallback stopped triggering.

**How to apply:** Use the dedicated Moment table for new writes and preserve/backfill the posts-backed legacy path, use dedicated interaction/notification tables only when their runtime schema is applied, keep canonical DM writes in `messages`, query comments through the live `comments` compatibility boundary, and sign private Moment media paths before rendering them in notifications.

For optional creator fields such as audience and price, compatibility writes must expose which columns were removed so the UI can fail visibly instead of claiming a restriction was saved.

**Why:** The live posts table may accept the core upload while silently dropping monetization fields; a successful insert alone does not prove access control persisted.

**How to apply:** Keep public publishing available, but reject VIP/paid publishing when the live schema reports the required fields missing; add the schema/RPC before re-enabling those modes.

Cross-table RLS policies must not recursively query each other: when a posts policy checks grants and a grants policy checks post ownership, put the ownership lookup in a tightly scoped `SECURITY DEFINER` helper.

**Why:** PostgreSQL raised `42P17` while loading the public video feed because the two policy subqueries caused recursive evaluation of `posts`.

**How to apply:** Keep the generated live schema authoritative, isolate retired/optional client paths behind an explicit loose compatibility boundary, and use a security-definer ownership helper for cross-table entitlement policies.

For performance DDL, query `information_schema.columns` in the runtime Supabase project before composing indexes; local migrations can mention columns absent from the deployed project.

**Why:** The runtime `posts` table exposed `user_id`, `kind`, and `created_at` but not the status columns suggested by older local assumptions. An initial multi-index migration failed as a batch until it was reduced to confirmed columns.

**How to apply:** Apply only indexes backed by live column metadata, keep the local migration aligned with the successful remote DDL, and treat a failed migration as a transaction to verify rather than assuming any earlier statements applied.

For Reel collaborations, do not assume `public.posts` has `tagged_user_ids` or `audience`; the live schema currently lacks both. Keep invites and acceptance state in a dedicated table and expose only accepted collaborators.

**Why:** Compatibility writes can silently drop an unknown collaborator field, and a query against a missing audience column fails. A separate invite record is also required to ensure a collaborator appears only after accepting.

**How to apply:** Verify live post columns first; create one pending invite through an owner-checked RPC, let only the invited user accept or decline, and read accepted collaborator IDs through a narrowly scoped RPC. Do not attempt a backfill from columns that do not exist.

PL/pgSQL RPCs that use a table `%ROWTYPE` can be recorded as successfully migrated while still failing at runtime if the function body dereferences a column absent from the live table.

**Why:** The collaboration invite RPC was marked applied, but calls failed because its preview-title expression referenced a `posts.title` field that the active schema does not contain.

**How to apply:** Before relying on migration history, compare every row-field reference in critical RPC bodies with `information_schema.columns` for the active project; use a confirmed field or add a deliberate schema migration.

For creator video visibility, the runtime `public.posts` table uses `video_access`; it has no `visibility` or `is_deleted` columns.

**Why:** Live schema inspection for creator watch-hour aggregation confirmed those requested names are absent, so referencing them directly would fail and adding guessed columns would risk schema drift.

**How to apply:** Require `video_access = 'public'` for public creator watch time, and treat deleted rows according to the runtime post deletion behavior rather than introducing guessed flags.

The connected YourWorld production database has `creator_earnings` with an active `creator_earnings_split_trigger` and shared `creator_share_for_source` / `platform_share_for_source` helpers, but does not have `video_purchases` or a `settle_video_purchase_on_payment_success` function.

**Why:** Applying an otherwise relevant purchase-settlement migration failed at function compilation because that relation is absent in the live schema.

**How to apply:** Inspect live functions and tables before changing payout logic; update the existing share helpers for supported earning sources, and do not introduce the missing purchase ledger or settlement flow unless explicitly requested.