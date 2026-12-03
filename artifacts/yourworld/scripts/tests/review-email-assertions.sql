SET request.jwt.claim.role = 'service_role';
SET ROLE service_role;
SELECT public.reject_indian_payout_documents(
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  'PAN document is unreadable.', '2026-12-01T00:00:00Z'
);
RESET ROLE;
DO $$
BEGIN
  IF (SELECT kyc_status FROM public.creator_payout_profiles LIMIT 1) <> 'rejected'
    OR (SELECT count(*) FROM public.review_email_outbox) <> 1
    OR (SELECT count(*) FROM public.admin_action_audit) <> 1 THEN
    RAISE EXCEPTION 'Review, audit and email were not saved together';
  END IF;
  BEGIN
    PERFORM public.reject_indian_payout_documents(
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
      'PAN document is unreadable.', '2026-12-01T00:00:00Z'
    );
    RAISE EXCEPTION 'stale review was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Details changed.%' THEN RAISE; END IF;
  END;
  IF has_table_privilege('authenticated','public.review_email_outbox','SELECT')
    OR has_function_privilege('authenticated','public.claim_review_email(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.reject_indian_payout_documents(uuid,uuid,text,timestamptz)','EXECUTE') THEN
    RAISE EXCEPTION 'Client can access a private review function or email';
  END IF;
END $$;
-- Test that the existing guard still treats ordinary client updates as pending.
SET request.jwt.claim.role = 'authenticated';
UPDATE public.creator_payout_profiles SET kyc_status = 'verified';
DO $$ BEGIN
  IF (SELECT kyc_status FROM public.creator_payout_profiles LIMIT 1) <> 'pending' THEN
    RAISE EXCEPTION 'Existing KYC guard was broken';
  END IF;
END $$;
