BEGIN;

-- Only review notices are queued here. No bank/PAN identifiers or attachments.
CREATE TABLE IF NOT EXISTS public.review_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subject text NOT NULL,
  body text NOT NULL,
  html text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.review_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_email_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.review_email_outbox TO service_role;
CREATE INDEX IF NOT EXISTS review_email_outbox_pending_idx
  ON public.review_email_outbox(created_at) WHERE status IN ('pending', 'failed');

-- Atomic claim prevents two admins sending the same pending notice concurrently.
-- Do NOT automatically reclaim 'sending': SMTP may have accepted a message even
-- if the process died before saving 'sent'. Such rows require investigation.
CREATE OR REPLACE FUNCTION public.claim_review_email(p_id uuid)
RETURNS SETOF public.review_email_outbox
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.review_email_outbox
  SET status = 'sending', attempts = attempts + 1, updated_at = now()
  WHERE id = p_id AND status IN ('pending', 'failed')
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_review_email(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_review_email(uuid) TO service_role;

ALTER TABLE public.creator_payout_profiles
  ADD COLUMN IF NOT EXISTS kyc_review_reason text;

-- Called only by the MFA-protected server after the owner/admin check.
-- Keep the existing KYC/encryption triggers; service_role already has the
-- existing trigger's explicit review permission.
CREATE OR REPLACE FUNCTION public.reject_indian_payout_documents(
  p_user_id uuid, p_admin_id uuid, p_reason text, p_expected_updated_at timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_profile public.creator_payout_profiles;
  v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server review access required';
  END IF;
  IF length(trim(p_reason)) < 3 OR length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'A review reason of 3–2000 characters is required';
  END IF;
  SELECT cp.* INTO v_profile
  FROM public.creator_payout_profiles cp
  JOIN public.profiles p ON p.id = cp.user_id
  WHERE cp.user_id = p_user_id AND lower(trim(p.country)) IN ('india', 'in')
    AND cp.payout_currency = 'INR'
  FOR UPDATE OF cp;
  IF NOT FOUND THEN RAISE EXCEPTION 'Indian payout profile not found'; END IF;
  IF v_profile.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Details changed. Refresh before reviewing.';
  END IF;
  IF v_profile.kyc_status = 'rejected' THEN
    RAISE EXCEPTION 'Already rejected. Retry its email instead of repeating the review.';
  END IF;

  UPDATE public.creator_payout_profiles
  SET kyc_status = 'rejected', kyc_review_reason = trim(p_reason), updated_at = now()
  WHERE user_id = p_user_id;

  INSERT INTO public.admin_action_audit
    (admin_user_id, target_user_id, action, reason, assurance_level, metadata)
  VALUES (p_admin_id, p_user_id, 'india_payout_kyc_rejected', trim(p_reason), 'aal2', '{}'::jsonb);

  INSERT INTO public.review_email_outbox(event_key, user_id, subject, body)
  VALUES (
    'india-kyc:' || p_user_id || ':' || gen_random_uuid(),
    p_user_id, 'Action needed for your YourWorld bank/PAN details',
    'Your Indian payout bank/PAN documents need correction. Reviewer note: '
      || trim(p_reason) || E'\n\nOpen Monetization & Wallet in YourWorld, correct the requested details and resubmit.\n\n— YourWorld Creator Admin'
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_indian_payout_documents(uuid, uuid, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_indian_payout_documents(uuid, uuid, text, timestamptz)
  TO service_role;

COMMIT;
