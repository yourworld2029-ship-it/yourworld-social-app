BEGIN;

-- Store a bounded rolling 60-second window per account and action type.
-- The array never grows beyond the configured action limit.
CREATE TABLE IF NOT EXISTS public.social_interaction_rate_state (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (action_type IN ('follow', 'like')),
  recent_events timestamptz[] NOT NULL DEFAULT '{}'::timestamptz[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, action_type)
);

ALTER TABLE public.social_interaction_rate_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.social_interaction_rate_state
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_verified_social_interaction_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_actor_id uuid;
  v_action_type text;
  v_action_limit integer;
  v_email_confirmed_at timestamptz;
  v_phone_confirmed_at timestamptz;
  v_recent_events timestamptz[];
  v_now timestamptz := clock_timestamp();
BEGIN
  IF TG_TABLE_NAME = 'follows' THEN
    v_actor_id := NEW.follower_id;
    v_action_type := 'follow';
    v_action_limit := 15;
  ELSIF TG_TABLE_NAME IN ('likes', 'post_likes', 'comment_likes', 'moment_likes') THEN
    v_actor_id := NEW.user_id;
    v_action_type := 'like';
    v_action_limit := 30;
  ELSE
    RAISE EXCEPTION 'Unsupported social interaction table'
      USING ERRCODE = '22023';
  END IF;

  IF v_actor_id IS NULL OR v_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT account.email_confirmed_at, account.phone_confirmed_at
    INTO v_email_confirmed_at, v_phone_confirmed_at
  FROM auth.users AS account
  WHERE account.id = v_actor_id;

  IF NOT FOUND
     OR (v_email_confirmed_at IS NULL AND v_phone_confirmed_at IS NULL) THEN
    RAISE EXCEPTION 'Verify your email or phone number before following or liking.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.social_interaction_rate_state (user_id, action_type)
  VALUES (v_actor_id, v_action_type)
  ON CONFLICT (user_id, action_type) DO NOTHING;

  -- Lock this account/action row so concurrent requests share one strict
  -- rolling-window count instead of each observing a stale count.
  SELECT state.recent_events
    INTO v_recent_events
  FROM public.social_interaction_rate_state AS state
  WHERE state.user_id = v_actor_id
    AND state.action_type = v_action_type
  FOR UPDATE;

  SELECT COALESCE(
           array_agg(event_row.occurred_at ORDER BY event_row.occurred_at),
           '{}'::timestamptz[]
         )
    INTO v_recent_events
  FROM unnest(COALESCE(v_recent_events, '{}'::timestamptz[]))
       AS event_row(occurred_at)
  WHERE event_row.occurred_at > v_now - interval '1 minute';

  IF cardinality(v_recent_events) >= v_action_limit THEN
    IF v_action_type = 'follow' THEN
      RAISE EXCEPTION 'Please wait a minute before following more accounts.'
        USING ERRCODE = 'P0001';
    ELSE
      RAISE EXCEPTION 'Please wait a minute before liking more content.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.social_interaction_rate_state AS state
  SET recent_events = array_append(v_recent_events, v_now),
      updated_at = v_now
  WHERE state.user_id = v_actor_id
    AND state.action_type = v_action_type;

  -- This is an AFTER INSERT trigger; returning NULL does not cancel the row.
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_verified_social_interaction_limit()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_verified_social_interaction_limit
  ON public.follows;
CREATE TRIGGER enforce_verified_social_interaction_limit
  AFTER INSERT ON public.follows
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_social_interaction_limit();

DROP TRIGGER IF EXISTS enforce_verified_social_interaction_limit
  ON public.likes;
CREATE TRIGGER enforce_verified_social_interaction_limit
  AFTER INSERT ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_social_interaction_limit();

DROP TRIGGER IF EXISTS enforce_verified_social_interaction_limit
  ON public.comment_likes;
CREATE TRIGGER enforce_verified_social_interaction_limit
  AFTER INSERT ON public.comment_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_social_interaction_limit();

DROP TRIGGER IF EXISTS enforce_verified_social_interaction_limit
  ON public.moment_likes;
CREATE TRIGGER enforce_verified_social_interaction_limit
  AFTER INSERT ON public.moment_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_social_interaction_limit();

-- post_likes is absent from some current schemas; protect it when present.
DO $$
BEGIN
  IF to_regclass('public.post_likes') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS enforce_verified_social_interaction_limit ON public.post_likes';
    EXECUTE '
      CREATE TRIGGER enforce_verified_social_interaction_limit
      AFTER INSERT ON public.post_likes
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_verified_social_interaction_limit()
    ';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
