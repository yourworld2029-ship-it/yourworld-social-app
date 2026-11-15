-- Keep stored profile counters equal to the relationship rows, including
-- follower removals performed directly through the authorized table policy.
CREATE OR REPLACE FUNCTION public.sync_profile_follow_counts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  affected_profile_ids uuid[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    affected_profile_ids := ARRAY[
      OLD.follower_id,
      OLD.following_id,
      NEW.follower_id,
      NEW.following_id
    ];
  ELSIF TG_OP = 'DELETE' THEN
    affected_profile_ids := ARRAY[OLD.follower_id, OLD.following_id];
  ELSE
    affected_profile_ids := ARRAY[NEW.follower_id, NEW.following_id];
  END IF;

  -- Serialize concurrent changes involving either account before recounting.
  PERFORM profile.id
  FROM public.profiles AS profile
  WHERE profile.id = ANY(affected_profile_ids)
  ORDER BY profile.id
  FOR UPDATE;

  UPDATE public.profiles AS profile
  SET followers_count = (
        SELECT count(*)::integer
        FROM public.follows AS follow_row
        WHERE follow_row.following_id = profile.id
      ),
      following_count = (
        SELECT count(*)::integer
        FROM public.follows AS follow_row
        WHERE follow_row.follower_id = profile.id
      )
  WHERE profile.id = ANY(affected_profile_ids);

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_profile_follow_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_profile_follow_counts() TO service_role;

DROP TRIGGER IF EXISTS profiles_sync_follow_counts ON public.follows;
CREATE TRIGGER profiles_sync_follow_counts
AFTER INSERT OR UPDATE OR DELETE ON public.follows
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_follow_counts();

-- The OUT column following_count shadows an unqualified profiles column in
-- older versions of this function. Let the recount trigger own stored totals.
CREATE OR REPLACE FUNCTION public.set_follow(
  _following_id uuid,
  _on boolean
)
RETURNS TABLE (
  following boolean,
  followers integer,
  following_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  target_followers integer := 0;
  actor_following integer := 0;
  is_now_following boolean := false;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF _following_id IS NULL OR _following_id = actor THEN
    RAISE EXCEPTION 'You cannot follow yourself';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM auth.users AS account
    WHERE account.id = _following_id
  ) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  IF coalesce(_on, false) THEN
    INSERT INTO public.follows AS existing_follow (follower_id, following_id)
    VALUES (actor, _following_id)
    ON CONFLICT (follower_id, following_id) DO NOTHING;
  ELSE
    DELETE FROM public.follows AS existing_follow
    WHERE existing_follow.follower_id = actor
      AND existing_follow.following_id = _following_id;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.follows AS follow_row
    WHERE follow_row.follower_id = actor
      AND follow_row.following_id = _following_id
  )
  INTO is_now_following;

  SELECT count(*)::integer
  INTO target_followers
  FROM public.follows AS follow_row
  WHERE follow_row.following_id = _following_id;

  SELECT count(*)::integer
  INTO actor_following
  FROM public.follows AS follow_row
  WHERE follow_row.follower_id = actor;

  RETURN QUERY
  SELECT is_now_following, target_followers, actor_following;
END;
$$;

REVOKE ALL ON FUNCTION public.set_follow(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_follow(uuid, boolean) TO authenticated;

-- Repair any historical counter drift in one aggregated pass.
WITH incoming_counts AS (
  SELECT follow_row.following_id AS user_id, count(*)::integer AS count
  FROM public.follows AS follow_row
  GROUP BY follow_row.following_id
),
outgoing_counts AS (
  SELECT follow_row.follower_id AS user_id, count(*)::integer AS count
  FROM public.follows AS follow_row
  GROUP BY follow_row.follower_id
),
exact_counts AS (
  SELECT
    profile.id,
    coalesce(incoming.count, 0)::integer AS followers_count,
    coalesce(outgoing.count, 0)::integer AS following_count
  FROM public.profiles AS profile
  LEFT JOIN incoming_counts AS incoming ON incoming.user_id = profile.id
  LEFT JOIN outgoing_counts AS outgoing ON outgoing.user_id = profile.id
)
UPDATE public.profiles AS profile
SET followers_count = exact_counts.followers_count,
    following_count = exact_counts.following_count
FROM exact_counts
WHERE profile.id = exact_counts.id
  AND (
    profile.followers_count IS DISTINCT FROM exact_counts.followers_count
    OR profile.following_count IS DISTINCT FROM exact_counts.following_count
  );
