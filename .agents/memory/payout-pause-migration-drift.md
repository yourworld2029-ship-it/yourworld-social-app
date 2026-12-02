---
name: Payout pause migration drift
description: Live Supabase state for the non-India payout request pause.
---

The non-India payout request trigger is enabled in the live YourWorld Supabase project, but the local migration that defines it is absent from Supabase migration history.

**Why:** The pause was applied to production outside the tracked migration sequence; relying on migration history alone would incorrectly suggest that non-India requests are open.

**How to apply:** Before retrying or reapplying this migration, inspect the live trigger and function. Preserve the active gate and reconcile migration tracking deliberately rather than duplicating or removing the live protection.
