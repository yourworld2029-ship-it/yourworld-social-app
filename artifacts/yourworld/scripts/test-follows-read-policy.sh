#!/usr/bin/env bash
# Isolated PostgreSQL fixtures only; no application credentials or live writes.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-follows-policy.XXXXXX)
cleanup() { pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" -o "-k $tmp -p 55476 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55476 -U "$(id -un)" -d postgres)
"${sql[@]}" <<'SQL'
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
CREATE TABLE public.profiles (id uuid PRIMARY KEY, is_private boolean);
CREATE TABLE public.follows (id int PRIMARY KEY, follower_id uuid, following_id uuid);
INSERT INTO public.profiles VALUES
 ('00000000-0000-0000-0000-000000000001', false),
 ('00000000-0000-0000-0000-000000000002', false),
 ('00000000-0000-0000-0000-000000000003', true),
 ('00000000-0000-0000-0000-000000000004', false);
INSERT INTO public.follows VALUES
 (1,'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002'),
 (2,'00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002'),
 (3,'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003');
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.follows TO authenticated;
CREATE POLICY follows_read_connections ON public.follows FOR SELECT TO authenticated USING (false);
SQL
"${sql[@]}" -f drizzle/migrations/0150_fix_follows_read_recursion.sql
"${sql[@]}" -f drizzle/migrations/0150_fix_follows_read_recursion.sql
"${sql[@]}" <<'SQL'
SET ROLE authenticated;
-- Unapproved viewer sees only the public/public relationship.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false) IS NOT NULL;
DO $$ BEGIN
 IF (SELECT array_agg(id ORDER BY id) FROM public.follows) IS DISTINCT FROM ARRAY[1]
 THEN RAISE EXCEPTION 'Private connection leaked to an unapproved viewer'; END IF;
END $$;
-- Approved follower sees all three; the nested lookup must not recurse.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false) IS NOT NULL;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.follows) <> 3
 THEN RAISE EXCEPTION 'Approved follower access broken'; END IF;
END $$;
-- Private account owner retains access to their connections.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false) IS NOT NULL;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.follows) <> 3
 THEN RAISE EXCEPTION 'Private account owner access broken'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','',false) IS NOT NULL;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.follows)
 THEN RAISE EXCEPTION 'Missing identity granted access'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_table_privilege('anon','public.follows','SELECT')
 OR has_function_privilege('anon','public.can_read_follow_connection(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Anonymous access granted'; END IF;
END $$;
SQL
echo "PASS: nonrecursive reads, private/public visibility, approved follower, owner, missing identity, anonymous denial, repeat migration"
