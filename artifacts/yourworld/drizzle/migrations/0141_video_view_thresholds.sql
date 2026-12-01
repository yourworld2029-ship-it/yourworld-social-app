BEGIN;

CREATE OR REPLACE FUNCTION public.record_valid_video_view(
  p_video_id uuid,
  p_user_id uuid,
  p_device_fingerprint text,
  p_watch_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_session public.video_view_validation_sessions%ROWTYPE;
  v_owner_id uuid;
  v_kind text;
  v_video_access text;
  v_duration_seconds integer;
  v_required_seconds integer;
  v_verified_seconds integer;
  v_ledger_id uuid;
BEGIN
  IF p_video_id IS NULL
     OR p_user_id IS DISTINCT FROM v_actor_id
     OR p_device_fingerprint IS NULL
     OR p_device_fingerprint !~ '^[0-9a-f]{64}$'
     OR p_watch_seconds IS NULL
     OR p_watch_seconds < 1
     OR p_watch_seconds > 3600 THEN
    RETURN false;
  END IF;

  SELECT p.user_id, p.kind, p.video_access, p.duration_seconds
    INTO v_owner_id, v_kind, v_video_access, v_duration_seconds
  FROM public.posts AS p
  WHERE p.id = p_video_id;

  IF NOT FOUND
     OR v_kind IS NULL
     OR v_kind NOT IN ('video', 'reel')
     OR (v_actor_id IS NOT NULL AND v_owner_id = v_actor_id) THEN
    RETURN false;
  END IF;

  IF v_kind = 'reel' THEN
    -- Reels shorter than 3 seconds require at least their full stored duration.
    v_required_seconds := CASE
      WHEN v_duration_seconds > 0 AND v_duration_seconds < 3
        THEN greatest(1, v_duration_seconds)
      ELSE 3
    END;
  ELSE
    v_required_seconds := CASE
      WHEN v_duration_seconds > 30 * 60 THEN 30
      ELSE 12
    END;
  END IF;

  IF p_watch_seconds < v_required_seconds THEN
    RETURN false;
  END IF;

  SELECT s.*
    INTO v_session
  FROM public.video_view_validation_sessions AS s
  WHERE s.video_id = p_video_id
    AND s.user_id IS NOT DISTINCT FROM v_actor_id
    AND s.device_fingerprint = p_device_fingerprint
    AND s.is_active
    AND s.continuous_seconds >= v_required_seconds
    AND s.last_heartbeat_at >= now() - interval '5 seconds'
  ORDER BY s.started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_kind = 'video'
     AND v_video_access <> 'public'
     AND v_owner_id IS DISTINCT FROM v_actor_id
     AND NOT EXISTS (
       SELECT 1
       FROM public.video_access_grants AS g
       WHERE g.post_id = p_video_id
         AND g.user_id = v_actor_id
         AND g.access_type = v_video_access
         AND (g.expires_at IS NULL OR g.expires_at > now())
     ) THEN
    UPDATE public.video_view_validation_sessions
    SET is_active = false
    WHERE id = v_session.id;
    RETURN false;
  END IF;

  v_verified_seconds := least(
    p_watch_seconds,
    v_session.continuous_seconds,
    3600
  );
  IF v_verified_seconds < v_required_seconds THEN
    RETURN false;
  END IF;

  INSERT INTO public.video_view_ledger (
    video_id,
    user_id,
    device_fingerprint,
    watched_duration_seconds
  )
  VALUES (
    p_video_id,
    v_actor_id,
    p_device_fingerprint,
    v_verified_seconds
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_ledger_id;

  UPDATE public.video_view_validation_sessions
  SET is_active = false
  WHERE id = v_session.id;

  IF v_ledger_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.posts
  SET views_count = COALESCE(views_count, 0) + 1
  WHERE id = p_video_id
    AND kind IN ('video', 'reel');

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.record_valid_video_view(uuid, uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_valid_video_view(uuid, uuid, text, integer)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
