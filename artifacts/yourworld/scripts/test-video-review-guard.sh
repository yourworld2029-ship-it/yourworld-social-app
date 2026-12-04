#!/usr/bin/env bash
# Isolated PostgreSQL fixture; no application credentials or live data.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/yw-video-review.XXXXXX)
cleanup() { pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
initdb -D "$tmp/data" --auth=trust --no-locale >/dev/null
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" -o "-k $tmp -p 55477 -c listen_addresses=''" start >/dev/null
sql=(psql -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55477 -U "$(id -un)" -d postgres)
"${sql[@]}" <<'SQL'
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
CREATE TABLE public.posts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  media_type text,
  duration_seconds integer,
  media_url text,
  video_url text
);
INSERT INTO public.posts VALUES
 ('00000000-0000-0000-0000-000000000010',
  '00000000-0000-0000-0000-000000000001',
  'video','video',30,'old-video','old-source');
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.posts TO anon, authenticated;
CREATE POLICY posts_select_public_or_entitled ON public.posts
  FOR SELECT TO public USING (true);
CREATE POLICY posts_insert_owner ON public.posts
  FOR INSERT TO public WITH CHECK (user_id = auth.uid());
CREATE POLICY posts_update_owner ON public.posts
  FOR UPDATE TO public USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
SQL
"${sql[@]}" -f drizzle/migrations/0151_video_review_guard_compat.sql
"${sql[@]}" <<'SQL'
DO $$ BEGIN
 IF (SELECT review_status FROM public.posts
     WHERE id='00000000-0000-0000-0000-000000000010') <> 'approved'
 THEN RAISE EXCEPTION 'Existing post was not preserved as approved'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.role','authenticated',false);
INSERT INTO public.posts(id,user_id,kind,media_type,duration_seconds,media_url,video_url,review_status)
VALUES ('00000000-0000-0000-0000-000000000020',
 '00000000-0000-0000-0000-000000000001','video','video',20,'new-video','new-source','approved');
DO $$ BEGIN
 IF (SELECT review_status FROM public.posts
     WHERE id='00000000-0000-0000-0000-000000000020') <> 'pending_review'
 THEN RAISE EXCEPTION 'New video did not enter review'; END IF;
END $$;
-- An owner cannot self-approve through a direct update.
UPDATE public.posts SET review_status='approved'
WHERE id='00000000-0000-0000-0000-000000000020';
DO $$ BEGIN
 IF (SELECT review_status FROM public.posts
     WHERE id='00000000-0000-0000-0000-000000000020') <> 'pending_review'
 THEN RAISE EXCEPTION 'Client self-approval was not blocked'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
SELECT set_config('request.jwt.claim.role','authenticated',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.posts) <> 1
 THEN RAISE EXCEPTION 'Pending video was visible to another user'; END IF;
END $$;
RESET ROLE;
-- Trusted moderation server may approve after a clean scan.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.role','service_role',false);
UPDATE public.posts SET review_status='approved', review_note=NULL
WHERE id='00000000-0000-0000-0000-000000000020';
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
SELECT set_config('request.jwt.claim.role','authenticated',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.posts) <> 2
 THEN RAISE EXCEPTION 'Approved video did not become visible'; END IF;
END $$;
RESET ROLE;
SQL
echo "PASS: existing posts stay approved, new videos wait for review, owners cannot self-approve, other users cannot see pending videos, service review approval restores visibility"
