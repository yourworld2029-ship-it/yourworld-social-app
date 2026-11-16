BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS referral_code text;

UPDATE public.profiles
SET referral_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
WHERE referral_code IS NULL OR btrim(referral_code) = '';

ALTER TABLE public.profiles
  ALTER COLUMN referral_code
  SET DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));

ALTER TABLE public.profiles
  ALTER COLUMN referral_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_referral_code_unique
  ON public.profiles (referral_code);

CREATE TABLE IF NOT EXISTS public.referral_attributions (
  referred_user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  referrer_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_attributions_no_self_referral
    CHECK (referred_user_id <> referrer_user_id)
);

CREATE INDEX IF NOT EXISTS referral_attributions_referrer_idx
  ON public.referral_attributions (referrer_user_id, created_at DESC);

ALTER TABLE public.referral_attributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.referral_attributions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.referral_attributions TO service_role;

CREATE OR REPLACE FUNCTION public.claim_referral_attribution(p_referral_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  email_confirmed_at timestamptz;
  phone_confirmed_at timestamptz;
  referring_user_id uuid;
  inserted_count integer;
BEGIN
  IF current_user_id IS NULL OR p_referral_code IS NULL
     OR p_referral_code !~ '^[A-Za-z0-9]{12}$' THEN
    RETURN false;
  END IF;

  SELECT account.email_confirmed_at, account.phone_confirmed_at
    INTO email_confirmed_at, phone_confirmed_at
  FROM auth.users AS account
  WHERE account.id = current_user_id;

  IF email_confirmed_at IS NULL AND phone_confirmed_at IS NULL THEN
    RETURN false;
  END IF;

  SELECT profile.id
    INTO referring_user_id
  FROM public.profiles AS profile
  WHERE profile.referral_code = upper(p_referral_code);

  IF referring_user_id IS NULL OR referring_user_id = current_user_id THEN
    RETURN false;
  END IF;

  INSERT INTO public.referral_attributions (referred_user_id, referrer_user_id)
  VALUES (current_user_id, referring_user_id)
  ON CONFLICT (referred_user_id) DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_referral_attribution(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_attribution(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_referral_summary()
RETURNS TABLE (referral_code text, verified_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT
    owner_profile.referral_code,
    count(attribution.referred_user_id) FILTER (
      WHERE invited_account.id IS NOT NULL
        AND (
          invited_account.email_confirmed_at IS NOT NULL
          OR invited_account.phone_confirmed_at IS NOT NULL
        )
    )::bigint AS verified_count
  FROM public.profiles AS owner_profile
  LEFT JOIN public.referral_attributions AS attribution
    ON attribution.referrer_user_id = owner_profile.id
  LEFT JOIN auth.users AS invited_account
    ON invited_account.id = attribution.referred_user_id
  WHERE owner_profile.id = auth.uid()
  GROUP BY owner_profile.id, owner_profile.referral_code;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referral_summary() TO authenticated;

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
  IF coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;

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

REVOKE ALL ON FUNCTION public.admin_verified_referral_leaderboard(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_verified_referral_leaderboard(integer) TO service_role;

COMMIT;
