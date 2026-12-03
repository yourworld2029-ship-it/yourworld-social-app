-- Apply in Supabase SQL Editor as the database owner.
-- Does not transfer funds, recalculate earnings, or change existing split/tax rules.
BEGIN;

-- Refuse to guess which historical payment should be kept.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payout_requests
    WHERE status = 'completed'
      AND NULLIF(btrim(admin_payment_reference), '') IS NOT NULL
    GROUP BY lower(btrim(admin_payment_reference))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate completed bank references already exist. Review them before applying this migration; no data has been changed.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS payout_completed_transfer_reference_unique
  ON public.payout_requests (lower(btrim(admin_payment_reference)))
  WHERE status = 'completed'
    AND NULLIF(btrim(admin_payment_reference), '') IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_completed_payout_transfer()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' AND (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.net_amount IS DISTINCT FROM OLD.net_amount
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.admin_payment_reference IS DISTINCT FROM OLD.admin_payment_reference
  ) THEN
    RAISE EXCEPTION 'A completed payout cannot be reopened or its transfer details changed';
  END IF;
  IF NEW.status = 'completed'
     AND NULLIF(btrim(NEW.admin_payment_reference), '') IS NULL THEN
    RAISE EXCEPTION 'A completed payout requires a unique bank transfer reference';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payout_completed_transfer_guard ON public.payout_requests;
CREATE TRIGGER payout_completed_transfer_guard
  BEFORE INSERT OR UPDATE ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_completed_payout_transfer();

-- Each provider key identifies ONE creator/video revenue allocation.
-- Use the same stable key on retries, never a fresh random ID per request.
CREATE TABLE IF NOT EXISTS public.ad_earning_settlement_receipts (
  provider text NOT NULL,
  settlement_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  base_amount numeric(14,2) NOT NULL CHECK (base_amount > 0),
  currency text NOT NULL CHECK (currency IN ('INR', 'USD')),
  earning_id uuid NOT NULL UNIQUE REFERENCES public.creator_earnings(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, settlement_id)
);
ALTER TABLE public.ad_earning_settlement_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_earning_settlement_receipts FROM PUBLIC, anon, authenticated, service_role;

-- Keep the existing settlement implementation and all of its eligibility
-- checks/triggers, but remove direct access to the unkeyed implementation.
DO $$
BEGIN
  IF to_regprocedure('public.record_video_ad_earning_unkeyed_internal(uuid,uuid,numeric,text,text)') IS NULL THEN
    ALTER FUNCTION public.record_video_ad_earning(uuid, uuid, numeric, text, text)
      RENAME TO record_video_ad_earning_unkeyed_internal;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_video_ad_earning_unkeyed_internal(uuid,uuid,numeric,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

-- No silent fallback: callers without a stable settlement key must upgrade.
CREATE OR REPLACE FUNCTION public.record_video_ad_earning(
  p_user_id uuid, p_post_id uuid, p_base_amount numeric,
  p_currency text, p_description text DEFAULT NULL
)
RETURNS public.creator_earnings LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Ad settlement requires p_provider and p_settlement_id; use the seven-argument RPC';
END;
$$;
REVOKE ALL ON FUNCTION public.record_video_ad_earning(uuid,uuid,numeric,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_video_ad_earning(uuid,uuid,numeric,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_video_ad_earning(
  p_user_id uuid, p_post_id uuid, p_base_amount numeric,
  p_currency text, p_description text,
  p_provider text, p_settlement_id text
)
RETURNS public.creator_earnings LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_provider text := lower(btrim(p_provider));
  v_key text := btrim(p_settlement_id);
  v_receipt public.ad_earning_settlement_receipts%ROWTYPE;
  v_earning public.creator_earnings;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the settlement service can record ad earnings';
  END IF;
  IF p_user_id IS NULL OR p_post_id IS NULL
     OR p_base_amount IS NULL
     OR p_base_amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR round(p_base_amount, 2) <= 0
     OR p_currency IS NULL OR p_currency NOT IN ('INR', 'USD')
     OR v_provider IS NULL OR length(v_provider) NOT BETWEEN 1 AND 80
     OR v_key IS NULL OR length(v_key) NOT BETWEEN 1 AND 240 THEN
    RAISE EXCEPTION 'Valid provider, stable settlement ID, creator, video, amount and currency are required';
  END IF;
  -- Serialize retries for this provider/key, including simultaneous requests.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('yourworld-ad-settlement', v_provider, v_key)::text, 0
  ));
  SELECT * INTO v_receipt FROM public.ad_earning_settlement_receipts
  WHERE provider = v_provider AND settlement_id = v_key;
  IF FOUND THEN
    IF v_receipt.user_id IS DISTINCT FROM p_user_id
       OR v_receipt.post_id IS DISTINCT FROM p_post_id
       OR v_receipt.base_amount IS DISTINCT FROM round(p_base_amount, 2)
       OR v_receipt.currency IS DISTINCT FROM p_currency THEN
      RAISE EXCEPTION 'Settlement ID already belongs to different earning details';
    END IF;
    SELECT * INTO STRICT v_earning FROM public.creator_earnings
    WHERE id = v_receipt.earning_id;
    RETURN v_earning;
  END IF;
  SELECT * INTO v_earning FROM public.record_video_ad_earning_unkeyed_internal(
    p_user_id, p_post_id, round(p_base_amount, 2), p_currency, p_description
  );
  INSERT INTO public.ad_earning_settlement_receipts
    (provider, settlement_id, user_id, post_id, base_amount, currency, earning_id)
  VALUES
    (v_provider, v_key, p_user_id, p_post_id, round(p_base_amount, 2), p_currency, v_earning.id);
  RETURN v_earning;
END;
$$;
REVOKE ALL ON FUNCTION public.record_video_ad_earning(uuid,uuid,numeric,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_video_ad_earning(uuid,uuid,numeric,text,text,text,text)
  TO service_role;

COMMIT;
