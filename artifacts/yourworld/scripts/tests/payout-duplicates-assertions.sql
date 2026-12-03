SET request.jwt.claim.role='service_role';
SET ROLE service_role;
SELECT id FROM public.record_video_ad_earning(
 '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
 1000,'INR',NULL,'TEST-PROVIDER',' event-1 ');
SELECT id FROM public.record_video_ad_earning(
 '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
 1000,'INR',NULL,'test-provider','event-1');
DO $$
BEGIN
  BEGIN
    PERFORM public.record_video_ad_earning(
      '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
      2000,'INR',NULL,'test-provider','event-1');
    RAISE EXCEPTION 'FAIL: changed amount accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Settlement ID already belongs%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_video_ad_earning(
      '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
      1000,'INR',NULL);
    RAISE EXCEPTION 'FAIL: unkeyed call accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Ad settlement requires%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.record_video_ad_earning_unkeyed_internal(
      '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
      1000,'INR',NULL);
    RAISE EXCEPTION 'FAIL: internal bypass allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.record_video_ad_earning(
      '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000099',
      1000,'INR',NULL,'test-provider','invalid-post');
    RAISE EXCEPTION 'FAIL: original validation skipped';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Ineligible post' THEN RAISE; END IF;
  END;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.creator_earnings) <> 1
    OR (SELECT count(*) FROM public.ad_earning_settlement_receipts) <> 1 THEN
    RAISE EXCEPTION 'Retry or rollback safety failed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.creator_earnings WHERE creator_amount=700 AND platform_share=300) THEN
    RAISE EXCEPTION '70/30 split changed';
  END IF;
  IF has_function_privilege('authenticated',
    'public.record_video_ad_earning(uuid,uuid,numeric,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated user can create ad money';
  END IF;
  IF has_table_privilege('service_role','public.ad_earning_settlement_receipts','INSERT') THEN
    RAISE EXCEPTION 'Receipts can be forged outside keyed RPC';
  END IF;
END;
$$;
INSERT INTO public.payout_requests(user_id,amount,net_amount,currency,status,admin_payment_reference)
VALUES ('00000000-0000-0000-0000-000000000001',700,693,'INR','completed',' BANK-001 ');
DO $$
BEGIN
  BEGIN
    INSERT INTO public.payout_requests(amount,net_amount,currency,status,admin_payment_reference)
      VALUES(700,693,'INR','completed','bank-001');
    RAISE EXCEPTION 'FAIL: duplicate bank reference accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.payout_requests SET status='processing' WHERE status='completed';
    RAISE EXCEPTION 'FAIL: completed payout reopened';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'A completed payout cannot be reopened%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.payout_requests(amount,net_amount,currency,status)
      VALUES(700,693,'INR','completed');
    RAISE EXCEPTION 'FAIL: missing reference accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'A completed payout requires%' THEN RAISE; END IF;
  END;
END;
$$;
