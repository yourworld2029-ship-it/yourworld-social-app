#!/usr/bin/env bash
# Isolated local PostgreSQL only. Does not use the app's live connection.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-review-emails.XXXXXX)
cleanup() {
  pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" \
  -o "-k $tmp -p 55472 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55472 -U "$(id -un)" -d postgres)
"${sql[@]}" -f scripts/tests/review-email-fixture.sql
"${sql[@]}" -f drizzle/migrations/0010_secure_payout_profile_kyc.sql
"${sql[@]}" -f drizzle/migrations/0146_review_email_recovery.sql
"${sql[@]}" -f drizzle/migrations/0146_review_email_recovery.sql
"${sql[@]}" -f scripts/tests/review-email-assertions.sql
for i in {1..8}; do
  "${sql[@]}" -c "SET request.jwt.claim.role='service_role'; SET ROLE service_role;
    SELECT id FROM public.claim_review_email((SELECT id FROM public.review_email_outbox LIMIT 1));" \
    >"$tmp/claim-$i.log" 2>&1 &
done
wait
"${sql[@]}" -c "DO \$\$ BEGIN
  IF (SELECT attempts FROM public.review_email_outbox LIMIT 1) <> 1 THEN
    RAISE EXCEPTION 'Concurrent requests claimed the same email';
  END IF;
  IF EXISTS (SELECT * FROM public.claim_review_email((SELECT id FROM public.review_email_outbox LIMIT 1))) THEN
    RAISE EXCEPTION 'Uncertain/sending notice was blindly retried';
  END IF;
END \$\$;
UPDATE public.review_email_outbox SET status='failed';
SELECT id FROM public.claim_review_email((SELECT id FROM public.review_email_outbox LIMIT 1));
DO \$\$ BEGIN
  IF (SELECT attempts FROM public.review_email_outbox LIMIT 1) <> 2 THEN
    RAISE EXCEPTION 'Confirmed-failed email cannot be retried';
  END IF;
END \$\$;"
echo "PASS: atomic rejection/audit/email, stale guard, existing KYC trigger, permissions, 8 concurrent claims and safe retry"
