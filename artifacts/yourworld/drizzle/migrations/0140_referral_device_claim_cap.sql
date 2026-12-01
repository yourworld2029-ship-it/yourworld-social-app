BEGIN;

-- Store only a stable, app-scoped device token and its claim timestamp. No
-- account identifier is retained, so this history survives account deletion.
CREATE TABLE IF NOT EXISTS public.referral_device_claims (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_fingerprint text NOT NULL
    CHECK (device_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS referral_device_claims_device_idx
  ON public.referral_device_claims (device_fingerprint);

ALTER TABLE public.referral_device_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.referral_device_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.referral_device_claims TO service_role;

-- Remove the old one-argument RPC so clients cannot bypass the device check.
DROP FUNCTION IF EXISTS public.claim_referral_attribution(text);

CREATE FUNCTION public.claim_referral_attribution(
  p_referral_code text,
  p_device_fingerprint text
)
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
  device_claim_count bigint;
BEGIN
  IF current_user_id IS NULL
     OR p_referral_code IS NULL
     OR p_referral_code !~ '^[A-Za-z0-9]{12}$'
     OR p_device_fingerprint IS NULL
     OR p_device_fingerprint !~ '^[0-9a-f]{64}$' THEN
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

  -- Serialize claims for a device so concurrent signups cannot exceed the cap.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('referral-device:' || p_device_fingerprint, 0)
  );

  SELECT count(*)
    INTO device_claim_count
  FROM public.referral_device_claims AS claim
  WHERE claim.device_fingerprint = p_device_fingerprint;

  IF device_claim_count >= 2 THEN
    RETURN false;
  END IF;

  INSERT INTO public.referral_attributions (referred_user_id, referrer_user_id)
  VALUES (current_user_id, referring_user_id)
  ON CONFLICT (referred_user_id) DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count <> 1 THEN
    RETURN false;
  END IF;

  INSERT INTO public.referral_device_claims (device_fingerprint)
  VALUES (p_device_fingerprint);

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_referral_attribution(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_attribution(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
