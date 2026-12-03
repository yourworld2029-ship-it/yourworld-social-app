#!/usr/bin/env bash
# Disposable local PostgreSQL only; never reads app database credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-email-security.XXXXXX)
cleanup() { pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" -o "-k $tmp -p 55475 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55475 -U "$(id -un)" -d postgres)
"${sql[@]}" -f scripts/tests/email-security-fixture.sql
"${sql[@]}" -f drizzle/migrations/0149_email_signin_security.sql
"${sql[@]}" -f drizzle/migrations/0149_email_signin_security.sql
"${sql[@]}" -f scripts/tests/email-security-assertions.sql
# A single code may only be completed once, including concurrent callers.
for i in {1..8}; do
  "${sql[@]}" -tAc "SELECT public.yw_email_complete(repeat('c',64), repeat('d',64)) ? 'user_id'" >"$tmp/result-$i" &
done
wait
test "$(cat "$tmp"/result-* | grep -cx t)" = 1
echo "PASS: email gate, signed proof, replay/expiry/attempt/rate limits, setup/session binding, direct client denial, rollout continuity and 8 concurrent completions"
