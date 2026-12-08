CREATE OR REPLACE FUNCTION public.admin_verified_referral_leaderboard(p_limit integer DEFAULT 100)
RETURNS TABLE (
  user_id uuid,
  username text,
  display_name text,
  verified_referral_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  RETURN QUERY
  SELECT
    owner_profile.id,
    owner_profile.username::text,
    coalesce(owner_profile.display_name, owner_profile.full_name, owner_profile.username)::text,
    count(attribution.referred_user_id)::bigint
  FROM public.referral_attributions AS attribution
  JOIN auth.users AS invited_account
    ON invited_account.id = attribution.referred_user_id
  JOIN public.profiles AS owner_profile
    ON owner_profile.id = attribution.referrer_user_id
  WHERE invited_account.email_confirmed_at IS NOT NULL
     OR invited_account.phone_confirmed_at IS NOT NULL
  GROUP BY owner_profile.id, owner_profile.username, owner_profile.display_name, owner_profile.full_name
  ORDER BY count(attribution.referred_user_id) DESC, owner_profile.username ASC, owner_profile.id ASC
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500));
END;
$$;

-- The database ACL is the authorization boundary for this SECURITY DEFINER function.
-- Reassert it here rather than relying on a JWT claim that may be absent for newer
-- Supabase server keys.
REVOKE ALL ON FUNCTION public.admin_verified_referral_leaderboard(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_verified_referral_leaderboard(integer)
  TO service_role;
