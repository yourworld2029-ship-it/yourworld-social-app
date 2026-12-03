#!/usr/bin/env bash
# Disposable local PostgreSQL only; never uses the app's database connection.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-payout-duplicates.XXXXXX)
cleanup() {
  pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" \
  -o "-k $tmp -p 55471 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55471 -U "$(id -un)" -d postgres)
"${sql[@]}" -f scripts/tests/payout-duplicates-fixture.sql
"${sql[@]}" -f drizzle/migrations/0145_payout_settlement_duplicate_protection.sql
# Reapplying must not rename the safe wrapper or lose the original function.
"${sql[@]}" -f drizzle/migrations/0145_payout_settlement_duplicate_protection.sql
"${sql[@]}" -f scripts/tests/payout-duplicates-assertions.sql
pids=()
for i in {1..8}; do
  "${sql[@]}" -c "SET request.jwt.claim.role='service_role'; SET ROLE service_role;
    SELECT id FROM public.record_video_ad_earning(
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',1000,'INR',NULL,'test-provider','concurrent-1');" \
    >"$tmp/request-$i.log" 2>&1 &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
"${sql[@]}" -c "DO \$\$ BEGIN
  IF (SELECT count(*) FROM public.ad_earning_settlement_receipts WHERE settlement_id='concurrent-1') <> 1
    OR (SELECT count(*) FROM public.creator_earnings) <> 2 THEN
    RAISE EXCEPTION 'Concurrent retries created duplicate earnings';
  END IF;
END \$\$;"
echo "PASS: migrations, retries, 8 concurrent requests, payload conflicts, permissions, split, payout reference and reopen guards"
