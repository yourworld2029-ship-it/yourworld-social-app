-- Private-account connection lists are visible only to the owner and approved followers.
-- Keep the existing public list behavior for public accounts.
CREATE OR REPLACE FUNCTION public.list_follows(
  _user_id uuid,
  _kind text,
  _limit integer DEFAULT 500
)
RETURNS TABLE (id uuid, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    CASE WHEN _kind = 'following' THEN f.following_id ELSE f.follower_id END,
    f.created_at
  FROM public.follows f
  JOIN public.profiles profile ON profile.id = _user_id
  WHERE CASE
    WHEN _kind = 'following' THEN f.follower_id = _user_id
    ELSE f.following_id = _user_id
  END
    AND (
      profile.is_private IS NOT TRUE
      OR auth.uid() = _user_id
      OR EXISTS (
        SELECT 1
        FROM public.follows approved
        WHERE approved.follower_id = auth.uid()
          AND approved.following_id = _user_id
      )
    )
  ORDER BY f.created_at DESC
  LIMIT greatest(1, least(coalesce(_limit, 500), 1000));
$$;

REVOKE ALL ON FUNCTION public.list_follows(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_follows(uuid, text, integer) TO anon, authenticated;

-- Direct table reads must not bypass the privacy check in list_follows.
DROP POLICY IF EXISTS follows_read_public ON public.follows;
DROP POLICY IF EXISTS follows_read_authenticated ON public.follows;
DROP POLICY IF EXISTS follows_read_connections ON public.follows;
CREATE POLICY follows_read_connections ON public.follows
  FOR SELECT TO authenticated
  USING (
    NOT EXISTS (
      SELECT 1
      FROM public.profiles private_profile
      WHERE private_profile.id IN (follower_id, following_id)
        AND private_profile.is_private IS TRUE
        AND private_profile.id <> auth.uid()
        AND NOT EXISTS (
          SELECT 1
          FROM public.follows approved
          WHERE approved.follower_id = auth.uid()
            AND approved.following_id = private_profile.id
        )
    )
  );
REVOKE SELECT ON public.follows FROM anon;
GRANT SELECT ON public.follows TO authenticated;

-- Let an account owner remove an incoming follower without granting access to
-- delete relationships between other users.
DROP POLICY IF EXISTS follows_delete_own ON public.follows;
CREATE POLICY follows_delete_own ON public.follows
  FOR DELETE TO authenticated
  USING (follower_id = auth.uid() OR following_id = auth.uid());
