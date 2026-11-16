CREATE OR REPLACE FUNCTION public.get_my_referral_history()
RETURNS TABLE (
  referred_user_id uuid,
  username text,
  display_name text,
  invited_at timestamptz,
  status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT
    attribution.referred_user_id,
    invited_profile.username::text,
    coalesce(
      nullif(btrim(invited_profile.display_name), ''),
      nullif(btrim(invited_profile.full_name), ''),
      nullif(btrim(invited_profile.username), ''),
      'YourWorld user'
    )::text AS display_name,
    attribution.created_at AS invited_at,
    CASE
      WHEN invited_account.email_confirmed_at IS NOT NULL
        OR invited_account.phone_confirmed_at IS NOT NULL
      THEN 'verified'
      ELSE 'pending'
    END::text AS status
  FROM public.referral_attributions AS attribution
  JOIN auth.users AS invited_account
    ON invited_account.id = attribution.referred_user_id
  LEFT JOIN public.profiles AS invited_profile
    ON invited_profile.id = attribution.referred_user_id
  WHERE attribution.referrer_user_id = auth.uid()
  ORDER BY attribution.created_at DESC, attribution.referred_user_id;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referral_history() TO authenticated;

NOTIFY pgrst, 'reload schema';
