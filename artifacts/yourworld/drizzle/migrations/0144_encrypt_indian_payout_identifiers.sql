BEGIN;

DO $$
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is required to protect Indian payout identifiers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.creator_payout_profiles
    WHERE terms_accepted_at IS NULL
      AND (
        NULLIF(trim(COALESCE(account_number, '')), '') IS NOT NULL
        OR NULLIF(trim(COALESCE(pan_number, '')), '') IS NOT NULL
      )
  ) THEN
    RAISE EXCEPTION
      'Indian payout identifiers cannot be encrypted for profiles without an accepted payout agreement; review those profiles before retrying this migration';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'yourworld_india_payout_encryption_key'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'yourworld_india_payout_encryption_key',
      'Encryption key for Indian payout bank account and PAN identifiers'
    );
  END IF;
END
$$;

ALTER TABLE public.creator_payout_profiles
  ADD COLUMN IF NOT EXISTS account_number_encrypted bytea,
  ADD COLUMN IF NOT EXISTS pan_number_encrypted bytea;

CREATE OR REPLACE FUNCTION public.india_payout_encryption_key()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  SELECT decrypted_secret
  INTO v_key
  FROM vault.decrypted_secrets
  WHERE name = 'yourworld_india_payout_encryption_key'
  LIMIT 1;

  IF NULLIF(v_key, '') IS NULL THEN
    RAISE EXCEPTION 'Indian payout encryption is not configured';
  END IF;
  RETURN v_key;
END;
$$;
REVOKE ALL ON FUNCTION public.india_payout_encryption_key()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.india_payout_encryption_key() TO postgres;

DO $$
DECLARE
  v_key text := public.india_payout_encryption_key();
BEGIN
  UPDATE public.creator_payout_profiles
  SET account_number_encrypted = CASE
        WHEN NULLIF(trim(COALESCE(account_number, '')), '') IS NOT NULL
          THEN extensions.pgp_sym_encrypt(
            trim(account_number), v_key, 'cipher-algo=aes256'
          )
        ELSE account_number_encrypted
      END,
      pan_number_encrypted = CASE
        WHEN NULLIF(trim(COALESCE(pan_number, '')), '') IS NOT NULL
          THEN extensions.pgp_sym_encrypt(
            upper(trim(pan_number)), v_key, 'cipher-algo=aes256'
          )
        ELSE pan_number_encrypted
      END,
      account_number = '',
      pan_number = ''
  WHERE NULLIF(trim(COALESCE(account_number, '')), '') IS NOT NULL
     OR NULLIF(trim(COALESCE(pan_number, '')), '') IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.encrypt_creator_payout_sensitive_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_key text;
  v_account_number text := trim(COALESCE(NEW.account_number, ''));
  v_pan_number text := upper(trim(COALESCE(NEW.pan_number, '')));
BEGIN
  IF v_account_number <> '' OR v_pan_number <> '' THEN
    v_key := public.india_payout_encryption_key();
  END IF;

  IF v_account_number <> '' THEN
    NEW.account_number_encrypted := extensions.pgp_sym_encrypt(
      v_account_number, v_key, 'cipher-algo=aes256'
    );
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.account_number_encrypted := OLD.account_number_encrypted;
  ELSE
    NEW.account_number_encrypted := NULL;
  END IF;

  IF v_pan_number <> '' THEN
    NEW.pan_number_encrypted := extensions.pgp_sym_encrypt(
      v_pan_number, v_key, 'cipher-algo=aes256'
    );
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.pan_number_encrypted := OLD.pan_number_encrypted;
  ELSE
    NEW.pan_number_encrypted := NULL;
  END IF;

  NEW.account_number := '';
  NEW.pan_number := '';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.encrypt_creator_payout_sensitive_fields()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS zz_creator_payout_sensitive_encryption
  ON public.creator_payout_profiles;
CREATE TRIGGER zz_creator_payout_sensitive_encryption
  BEFORE INSERT OR UPDATE OF
    account_number,
    pan_number,
    account_number_encrypted,
    pan_number_encrypted
  ON public.creator_payout_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.encrypt_creator_payout_sensitive_fields();

ALTER TABLE public.creator_payout_profiles
  DROP CONSTRAINT IF EXISTS creator_payout_plaintext_identifiers_empty_check;
ALTER TABLE public.creator_payout_profiles
  ADD CONSTRAINT creator_payout_plaintext_identifiers_empty_check
  CHECK (account_number = '' AND pan_number = '');

CREATE OR REPLACE FUNCTION public.submit_payout_request()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.creator_payout_profiles%ROWTYPE;
  v_intl_profile public.international_payout_profiles%ROWTYPE;
  v_earning record;
  v_request public.payout_requests%ROWTYPE;
  v_country text;
  v_currency text;
  v_creator_balance numeric(14,2) := 0;
  v_tds numeric(14,2) := 0;
  v_threshold numeric(14,2);
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_window_start date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  IF EXISTS (
    SELECT 1
    FROM public.admin_payout_holds
    WHERE user_id = v_user_id AND status = 'held'
  ) THEN
    RAISE EXCEPTION 'Your payout is on hold pending admin review';
  END IF;

  SELECT country INTO v_country
  FROM public.profiles
  WHERE id = v_user_id;
  v_currency := CASE
    WHEN lower(trim(COALESCE(v_country, ''))) IN ('india', 'in')
      OR NULLIF(trim(COALESCE(v_country, '')), '') IS NULL THEN 'INR'
    ELSE 'USD'
  END;
  v_threshold := CASE WHEN v_currency = 'INR' THEN 5000 ELSE 70 END;

  SELECT * INTO v_profile
  FROM public.creator_payout_profiles
  WHERE user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Save your payout details before requesting a payout';
  END IF;
  IF v_profile.payout_currency IS DISTINCT FROM v_currency THEN
    RAISE EXCEPTION 'Payout currency does not match the country saved on your profile';
  END IF;
  IF v_profile.terms_accepted_at IS NULL THEN
    RAISE EXCEPTION 'Accept the Creator Monetization Terms before requesting a payout';
  END IF;

  IF v_currency = 'INR' THEN
    IF v_profile.kyc_status <> 'verified' THEN
      RAISE EXCEPTION 'KYC verification is required before requesting an INR payout';
    END IF;
    IF v_profile.account_number_encrypted IS NULL
       AND NULLIF(trim(COALESCE(v_profile.upi_id, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Add a bank account or UPI ID before requesting an INR payout';
    END IF;
  ELSE
    SELECT * INTO v_intl_profile
    FROM public.international_payout_profiles
    WHERE user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND
       OR v_intl_profile.review_status <> 'verified'
       OR lower(trim(v_intl_profile.country)) <> lower(trim(COALESCE(v_country, ''))) THEN
      RAISE EXCEPTION 'International payout details must be approved by an admin for your current profile country';
    END IF;
    IF v_intl_profile.payout_method = 'paypal'
       AND v_intl_profile.paypal_email_hash IS NULL THEN
      RAISE EXCEPTION 'Add a PayPal email before requesting a USD payout';
    ELSIF v_intl_profile.payout_method = 'bank'
       AND (
         (v_intl_profile.routing_aba_encrypted IS NULL AND v_intl_profile.iban_encrypted IS NULL)
         OR v_intl_profile.account_number_encrypted IS NULL
           AND v_intl_profile.routing_aba_encrypted IS NOT NULL
         OR v_intl_profile.swift_bic IS NULL
           AND v_intl_profile.iban_encrypted IS NOT NULL
         OR v_intl_profile.bank_name IS NULL
           AND v_intl_profile.iban_encrypted IS NOT NULL
       ) THEN
      RAISE EXCEPTION 'Complete the international bank details before requesting a USD payout';
    END IF;
  END IF;

  FOR v_earning IN
    SELECT source, gross_amount, creator_amount
    FROM public.creator_earnings
    WHERE user_id = v_user_id
      AND currency = v_currency
      AND payout_id IS NULL
      AND payout_request_id IS NULL
      AND moderation_hold_status <> 'held'
    FOR UPDATE
  LOOP
    v_creator_balance := v_creator_balance + COALESCE(
      v_earning.creator_amount,
      public.creator_share_for_source(v_earning.source, v_earning.gross_amount)
    );
  END LOOP;

  v_creator_balance := round(v_creator_balance, 2);
  v_tds := round(v_creator_balance * 0.01, 2);
  IF v_creator_balance < v_threshold THEN
    IF v_currency = 'INR' THEN
      RAISE EXCEPTION 'Minimum available balance to request an INR payout is ₹5,000';
    ELSE
      RAISE EXCEPTION 'Minimum available balance to request a USD payout is $70';
    END IF;
  END IF;

  v_window_start := date_trunc('month', v_today)::date;
  IF extract(day FROM v_today) > 5 THEN
    v_window_start := (v_window_start + interval '1 month')::date;
  END IF;

  INSERT INTO public.payout_requests (
    user_id, amount, net_amount, tds_deducted, status, schedule_type, currency,
    payout_window_start, security_check_required, security_check_passed,
    security_checked_at, security_check_reason
  )
  VALUES (
    v_user_id, v_creator_balance, round(v_creator_balance - v_tds, 2), v_tds,
    'processing', 'monthly_1_5', v_currency, v_window_start, true, true, now(),
    'No active payout hold was found at request submission'
  )
  RETURNING * INTO v_request;

  UPDATE public.creator_earnings
  SET payout_request_id = v_request.id
  WHERE user_id = v_user_id
    AND currency = v_currency
    AND payout_id IS NULL
    AND payout_request_id IS NULL
    AND moderation_hold_status <> 'held';

  RETURN to_jsonb(v_request);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_creator_payout_sensitive_details()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_key text;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required';
  END IF;

  v_key := public.india_payout_encryption_key();
  SELECT jsonb_build_object(
    'accountNumber', CASE
      WHEN account_number_encrypted IS NOT NULL
        THEN extensions.pgp_sym_decrypt(account_number_encrypted, v_key)
    END,
    'panNumber', CASE
      WHEN pan_number_encrypted IS NOT NULL
        THEN extensions.pgp_sym_decrypt(pan_number_encrypted, v_key)
    END
  )
  INTO v_result
  FROM public.creator_payout_profiles
  WHERE user_id = v_user_id;

  RETURN COALESCE(v_result, jsonb_build_object('accountNumber', NULL, 'panNumber', NULL));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_creator_payout_accounts(p_user_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_key text;
  v_result jsonb;
BEGIN
  PERFORM public.require_international_payout_admin();
  v_key := public.india_payout_encryption_key();

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', user_id,
        'accountNumber', CASE
          WHEN account_number_encrypted IS NOT NULL
            THEN extensions.pgp_sym_decrypt(account_number_encrypted, v_key)
        END
      )
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.creator_payout_profiles
  WHERE user_id = ANY(COALESCE(p_user_ids, ARRAY[]::uuid[]));

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_creator_payout_sensitive_details()
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.admin_get_creator_payout_accounts(uuid[])
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_creator_payout_sensitive_details()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_creator_payout_accounts(uuid[])
  TO authenticated;

COMMIT;
