BEGIN;

-- Restore the original per-account claim checks without limiting claims
-- based on a device. Contact verification is read from auth.users.
CREATE OR REPLACE FUNCTION public.claim_referral_attribution(p_referral_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  account_created_at timestamptz;
  email_confirmed_at timestamptz;
  phone_confirmed_at timestamptz;
  referring_user_id uuid;
  inserted_count integer;
BEGIN
  IF current_user_id IS NULL
     OR p_referral_code IS NULL
     OR p_referral_code !~ '^[A-Za-z0-9]{12}$' THEN
    RETURN false;
  END IF;

  SELECT account.created_at, account.email_confirmed_at, account.phone_confirmed_at
    INTO account_created_at, email_confirmed_at, phone_confirmed_at
  FROM auth.users AS account
  WHERE account.id = current_user_id;

  IF account_created_at IS NULL
     OR account_created_at < now() - interval '24 hours'
     OR (email_confirmed_at IS NULL AND phone_confirmed_at IS NULL) THEN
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

REVOKE ALL ON FUNCTION public.claim_referral_attribution(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_attribution(text)
  TO authenticated;

-- Keep the two-argument RPC available for already-installed app versions.
-- The device fingerprint is intentionally ignored; the one-argument
-- function above remains the authority for all claim rules.
CREATE OR REPLACE FUNCTION public.claim_referral_attribution(
  p_referral_code text,
  p_device_fingerprint text
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT public.claim_referral_attribution(p_referral_code);
$$;

REVOKE ALL ON FUNCTION public.claim_referral_attribution(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_attribution(text, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
