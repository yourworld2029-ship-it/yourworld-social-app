-- Preserve private connection-list visibility without recursively invoking
-- the follows SELECT policy from its own approved-follower lookup.
CREATE OR REPLACE FUNCTION public.can_read_follow_connection(
  _follower_id uuid,
  _following_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.profiles private_profile
    WHERE private_profile.id IN (_follower_id, _following_id)
      AND private_profile.is_private IS TRUE
      AND private_profile.id <> auth.uid()
      AND NOT EXISTS (
        SELECT 1
        FROM public.follows approved
        WHERE approved.follower_id = auth.uid()
          AND approved.following_id = private_profile.id
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_read_follow_connection(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_follow_connection(uuid, uuid) TO authenticated;

-- Keep RLS enabled and change only the failing read predicate. Insert/delete
-- authorization and the list_follows RPC are intentionally unchanged.
ALTER POLICY follows_read_connections ON public.follows
  USING (public.can_read_follow_connection(follower_id, following_id));
