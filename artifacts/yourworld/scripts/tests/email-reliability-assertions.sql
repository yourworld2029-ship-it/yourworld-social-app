SET request.jwt.claim.role='service_role';
DO $$
DECLARE v_result jsonb; v_id uuid; v_count int; v_token text;
BEGIN
  IF has_table_privilege('authenticated','public.public_deletion_requests','SELECT')
    OR has_table_privilege('anon','public.review_email_outbox','SELECT')
    OR has_function_privilege('authenticated','public.receive_public_deletion_request(text,text,text)','EXECUTE')
    OR has_function_privilege('anon','public.consume_email_worker_tick(text)','EXECUTE')
    OR has_function_privilege('authenticated','public.wake_transactional_email_worker()','EXECUTE')
    OR has_table_privilege('authenticated','public.email_worker_ticks','SELECT') THEN
    RAISE EXCEPTION 'Email/request records or privileged functions are exposed';
  END IF;
  v_result := public.receive_public_deletion_request('requester@example.invalid','creator',repeat('a',64));
  v_id := (v_result->>'id')::uuid;
  IF (SELECT count(*) FROM public.review_email_outbox)<>2 THEN RAISE EXCEPTION 'Receipt/support email not atomic'; END IF;
  BEGIN
    PERFORM public.receive_public_deletion_request('REQUESTER@example.invalid','creator',repeat('b',64));
    RAISE EXCEPTION 'Duplicate request accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'Please wait%' THEN RAISE; END IF;
  END;
  FOR v_count IN 1..4 LOOP
    PERFORM public.receive_public_deletion_request('different'||v_count||'@example.invalid','',repeat('a',64));
  END LOOP;
  BEGIN
    PERFORM public.receive_public_deletion_request('limit@example.invalid','',repeat('a',64));
    RAISE EXCEPTION 'IP request cap bypassed';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Please wait%' THEN RAISE; END IF; END;
  PERFORM public.review_public_deletion_request(v_id,gen_random_uuid(),'reviewing','Ownership verification requested.');
  PERFORM public.review_public_deletion_request(v_id,gen_random_uuid(),'resolved','Request reviewed; contact support for details.');
  BEGIN
    PERFORM public.review_public_deletion_request(v_id,gen_random_uuid(),'reviewing','Reopen request.');
    RAISE EXCEPTION 'Closed request reopened';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Request already closed%' THEN RAISE; END IF; END;
  IF (SELECT count(*) FROM public.admin_action_audit WHERE action='deletion_request_status')<>2 THEN
    RAISE EXCEPTION 'Status audit missing';
  END IF;
  IF NOT EXISTS (SELECT FROM public.review_email_outbox WHERE event_key='deletion-status:'||v_id||':resolved') THEN
    RAISE EXCEPTION 'Status email not queued';
  END IF;
  INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000014');
  INSERT INTO public.copyright_reports(reporter_user_id) VALUES('00000000-0000-4000-8000-000000000014');
  IF (SELECT count(*) FROM public.review_email_outbox WHERE event_key LIKE 'copyright-%')<>2 THEN
    RAISE EXCEPTION 'DMCA acknowledgement/support notice missing';
  END IF;
  SELECT id INTO v_id FROM public.review_email_outbox LIMIT 1;
  UPDATE public.review_email_outbox SET next_attempt_at=now()+interval '1 hour' WHERE id=v_id;
  IF EXISTS(SELECT FROM public.claim_review_email(v_id)) THEN RAISE EXCEPTION 'Retry backoff bypassed'; END IF;
  UPDATE public.review_email_outbox SET next_attempt_at=now()-interval '1 second',attempts=5 WHERE id=v_id;
  IF EXISTS(SELECT FROM public.claim_review_email(v_id)) THEN RAISE EXCEPTION 'Retry limit bypassed'; END IF;
  UPDATE public.review_email_outbox SET attempts=0 WHERE id=v_id;
  IF NOT EXISTS(SELECT FROM public.claim_review_email(v_id)) THEN RAISE EXCEPTION 'Due notice not claimed'; END IF;
  IF EXISTS(SELECT FROM public.claim_review_email(v_id)) THEN RAISE EXCEPTION 'Uncertain delivery retried'; END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname='yourworld-email-recovery')<>1 THEN
    RAISE EXCEPTION 'Cron schedule duplicated';
  END IF;
  PERFORM public.wake_transactional_email_worker();
  PERFORM public.wake_transactional_email_worker();
  IF (SELECT count(*) FROM net.captured_requests)<>1 THEN RAISE EXCEPTION 'Wake-ups not bounded'; END IF;
  SELECT substring(headers->>'Authorization' FROM 8) INTO v_token FROM net.captured_requests LIMIT 1;
  IF NOT public.consume_email_worker_tick(v_token) THEN RAISE EXCEPTION 'Scheduled worker cannot authenticate'; END IF;
  IF public.consume_email_worker_tick(v_token) THEN RAISE EXCEPTION 'Worker token replayed'; END IF;
  IF public.consume_email_worker_tick(repeat('a',64)) THEN RAISE EXCEPTION 'Forged token accepted'; END IF;
  UPDATE public.review_email_outbox SET status='sent';
  PERFORM public.wake_transactional_email_worker();
  IF (SELECT count(*) FROM net.captured_requests)<>1 THEN RAISE EXCEPTION 'Idle queue woke server'; END IF;
  UPDATE public.review_email_outbox SET created_at=now()-interval '31 days';
  PERFORM public.cleanup_transactional_email_records();
  IF EXISTS(SELECT FROM public.review_email_outbox) THEN RAISE EXCEPTION 'Old email bodies not cleaned'; END IF;
  IF NOT EXISTS(SELECT FROM public.public_deletion_requests WHERE status='received') THEN RAISE EXCEPTION 'Open request lost'; END IF;
END;
$$;
SET request.jwt.claim.role='authenticated';
DO $$ BEGIN
  BEGIN
    PERFORM public.receive_public_deletion_request('forbidden@example.invalid','',repeat('a',64));
    RAISE EXCEPTION 'Non-server role submitted a request';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Server access required%' THEN RAISE; END IF; END;
END $$;
