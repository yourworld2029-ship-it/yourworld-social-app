-- Apply AFTER 0147. Uses existing Supabase cron/HTTP extensions, no external
-- email service. It wakes the published server only when a notice is due.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.wake_transactional_email_worker()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_token text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('yourworld-email-worker-tick',0));
  DELETE FROM public.email_worker_ticks WHERE expires_at<=now();
  IF EXISTS(SELECT 1 FROM public.email_worker_ticks) THEN RETURN; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.review_email_outbox
    WHERE status IN ('pending','failed') AND auto_retry AND attempts<5
      AND next_attempt_at<=now()) THEN RETURN; END IF;
  v_token := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  INSERT INTO public.email_worker_ticks(token_hash,expires_at)
    VALUES(encode(sha256(convert_to(v_token,'UTF8')),'hex'),now()+interval '5 minutes');
  PERFORM net.http_post(
    url:='https://your-world-social-app--yourworld2029.replit.app/internal/email-worker',
    headers:=jsonb_build_object('Authorization','Bearer '||v_token,'Content-Type','application/json'),
    body:='{}'::jsonb,
    timeout_milliseconds:=120000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.wake_transactional_email_worker() FROM PUBLIC,anon,authenticated;

DO $$
DECLARE v_job bigint;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname='yourworld-email-recovery'
    LOOP PERFORM cron.unschedule(v_job); END LOOP;
  PERFORM cron.schedule('yourworld-email-recovery','* * * * *',
    'SELECT public.wake_transactional_email_worker();');
END;
$$;
COMMIT;
