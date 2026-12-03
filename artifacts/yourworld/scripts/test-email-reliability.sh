#!/usr/bin/env bash
# Fully isolated PostgreSQL. Never connects to Supabase or sends an email.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-email-reliability.XXXXXX)
cleanup() {
  pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" \
  -o "-k $tmp -p 55473 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55473 -U "$(id -un)" -d postgres)
"${sql[@]}" -f scripts/tests/review-email-fixture.sql
"${sql[@]}" -f drizzle/migrations/0010_secure_payout_profile_kyc.sql
"${sql[@]}" -f drizzle/migrations/0146_review_email_recovery.sql
"${sql[@]}" -c "CREATE TABLE public.copyright_reports(id uuid DEFAULT gen_random_uuid(),reporter_user_id uuid);"
"${sql[@]}" -f drizzle/migrations/0147_transactional_email_reliability.sql
"${sql[@]}" -f drizzle/migrations/0147_transactional_email_reliability.sql
"${sql[@]}" -f scripts/tests/email-cron-fixture.sql
# Local substitutes capture requests without network access. The actual
# extension installation must also succeed in the user's Supabase project.
sed '/^CREATE EXTENSION /d' drizzle/migrations/0148_schedule_email_recovery.sql | "${sql[@]}"
sed '/^CREATE EXTENSION /d' drizzle/migrations/0148_schedule_email_recovery.sql | "${sql[@]}"
"${sql[@]}" -f scripts/tests/email-reliability-assertions.sql
echo "PASS: email queue retry limits, private permissions, durable deletion tracking/rate limits/statuses, DMCA receipts, cron wake-up authentication, replay protection and cleanup"
