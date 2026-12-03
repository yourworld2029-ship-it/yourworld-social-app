BEGIN;

-- Extends 0146 without changing payment, tax or KYC decision rules.
ALTER TABLE public.review_email_outbox
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS recipient_email text,
  ADD COLUMN IF NOT EXISTS reply_to text,
  ADD COLUMN IF NOT EXISTS auto_retry boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS transactional_email_due_idx
  ON public.review_email_outbox(next_attempt_at)
  WHERE status IN ('pending', 'failed') AND auto_retry;

CREATE OR REPLACE FUNCTION public.claim_review_email(p_id uuid)
RETURNS SETOF public.review_email_outbox
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.review_email_outbox
  SET status='sending', attempts=attempts+1, updated_at=now()
  WHERE id=p_id AND status IN ('pending','failed') AND attempts < 5
    AND next_attempt_at <= now()
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_review_email(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_review_email(uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.public_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  username text NOT NULL DEFAULT '',
  ip_hash text NOT NULL,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','reviewing','resolved','declined')),
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.public_deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_deletion_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.public_deletion_requests TO service_role;
CREATE INDEX IF NOT EXISTS public_deletion_requests_email_idx
  ON public.public_deletion_requests(email,created_at);
CREATE INDEX IF NOT EXISTS public_deletion_requests_ip_idx
  ON public.public_deletion_requests(ip_hash,created_at);

CREATE OR REPLACE FUNCTION public.receive_public_deletion_request(
  p_email text, p_username text, p_ip_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_email text := lower(trim(p_email));
  v_id uuid;
  v_support uuid;
  v_ack uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server access required';
  END IF;
  IF v_email IS NULL OR length(v_email)>254 OR position('@' in v_email)<2
    OR v_email ~ E'[\\r\\n]' OR length(coalesce(p_username,''))>80
    OR coalesce(p_ip_hash,'') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid deletion request';
  END IF;
  -- Same lock order for all instances. Never query accounts or reveal existence.
  PERFORM pg_advisory_xact_lock(hashtextextended('deletion-ip:'||p_ip_hash,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('deletion-email:'||v_email,0));
  IF EXISTS (SELECT 1 FROM public.public_deletion_requests
    WHERE email=v_email AND created_at>now()-interval '5 minutes')
    OR (SELECT count(*) FROM public.public_deletion_requests
      WHERE ip_hash=p_ip_hash AND created_at>now()-interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Please wait before submitting another request, or email support directly.';
  END IF;
  INSERT INTO public.public_deletion_requests(email,username,ip_hash)
    VALUES(v_email,trim(coalesce(p_username,'')),p_ip_hash) RETURNING id INTO v_id;
  INSERT INTO public.review_email_outbox(event_key,recipient_email,reply_to,subject,body)
    VALUES('deletion-support:'||v_id,'Yourworld2029@gmail.com',v_email,
      'YourWorld account deletion request',
      'Request reference: '||v_id||E'\nContact email: '||v_email||
      E'\nUsername: '||trim(coalesce(p_username,''))||
      E'\nVerify account ownership before taking action. Review this request in the admin email panel.')
    RETURNING id INTO v_support;
  -- At most one acknowledgement to an unauthenticated address per 24 hours.
  IF NOT EXISTS(SELECT 1 FROM public.review_email_outbox
    WHERE recipient_email=v_email AND event_key LIKE 'deletion-ack:%'
      AND created_at>now()-interval '24 hours') THEN
  INSERT INTO public.review_email_outbox(event_key,recipient_email,subject,body)
    VALUES('deletion-ack:'||v_id,v_email,'YourWorld deletion request received',
      'We received a deletion request with this contact email. Reference: '||v_id||
      E'\nWe will verify account ownership before taking action. No account has been deleted by submitting this form.'||
      E'\nIf you did not submit this request, no action is required. Contact Yourworld2029@gmail.com with questions.')
    RETURNING id INTO v_ack;
  END IF;
  RETURN jsonb_build_object('id',v_id,'noticeIds',jsonb_build_array(v_support,v_ack));
END;
$$;
REVOKE ALL ON FUNCTION public.receive_public_deletion_request(text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.receive_public_deletion_request(text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.review_public_deletion_request(
  p_id uuid,p_admin_id uuid,p_status text,p_note text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_request public.public_deletion_requests; v_notice uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required'; END IF;
  IF p_status NOT IN ('reviewing','resolved','declined') OR p_status IS NULL
    OR length(trim(coalesce(p_note,''))) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'A valid request status and explanatory note are required';
  END IF;
  SELECT * INTO v_request FROM public.public_deletion_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_request.status=p_status THEN RAISE EXCEPTION 'Status already saved; retry the email instead'; END IF;
  IF v_request.status IN ('resolved','declined') THEN RAISE EXCEPTION 'Request already closed'; END IF;
  UPDATE public.public_deletion_requests SET status=p_status,review_note=trim(p_note),updated_at=now()
    WHERE id=p_id;
  INSERT INTO public.admin_action_audit(admin_user_id,target_user_id,action,reason,assurance_level,metadata)
    VALUES(p_admin_id,NULL,'deletion_request_status',trim(p_note),'aal2',
      jsonb_build_object('requestId',p_id,'status',p_status));
  INSERT INTO public.review_email_outbox(event_key,recipient_email,subject,body)
    VALUES('deletion-status:'||p_id||':'||p_status,v_request.email,
      'Update on your YourWorld deletion request',
      'Request reference: '||p_id||E'\nRequest status: '||p_status||
      E'\nReviewer note: '||trim(p_note)||
      E'\nThis is a request-status update, not automatic confirmation that an account was deleted. Contact Yourworld2029@gmail.com for help.')
    RETURNING id INTO v_notice;
  RETURN v_notice;
END;
$$;
REVOKE ALL ON FUNCTION public.review_public_deletion_request(uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_public_deletion_request(uuid,uuid,text,text) TO service_role;

-- A DMCA submission receives an acknowledgement through the same private queue.
CREATE OR REPLACE FUNCTION public.queue_copyright_report_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF NEW.reporter_user_id IS NOT NULL THEN
    INSERT INTO public.review_email_outbox(event_key,user_id,subject,body)
      VALUES('copyright-receipt:'||NEW.id,NEW.reporter_user_id,
        'YourWorld copyright report received',
        'We received your copyright report. Reference: '||NEW.id||
        E'\nIt is awaiting review. Submission alone does not mean a takedown has been approved. Contact Yourworld2029@gmail.com for help.')
      ON CONFLICT(event_key) DO NOTHING;
  END IF;
  INSERT INTO public.review_email_outbox(event_key,recipient_email,subject,body)
    VALUES('copyright-support:'||NEW.id,'Yourworld2029@gmail.com',
      'New YourWorld copyright report',
      'A copyright report is awaiting admin review. Reference: '||NEW.id)
    ON CONFLICT(event_key) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_copyright_report_receipt() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS copyright_report_email_receipt ON public.copyright_reports;
CREATE TRIGGER copyright_report_email_receipt AFTER INSERT ON public.copyright_reports
  FOR EACH ROW EXECUTE FUNCTION public.queue_copyright_report_receipt();

-- The worker removes old message content instead of retaining it indefinitely.
CREATE OR REPLACE FUNCTION public.cleanup_transactional_email_records()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$
  DELETE FROM public.review_email_outbox WHERE created_at < now()-interval '30 days';
  DELETE FROM public.public_deletion_requests WHERE status IN ('resolved','declined')
    AND updated_at < now()-interval '30 days';
$$;
REVOKE ALL ON FUNCTION public.cleanup_transactional_email_records() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_transactional_email_records() TO service_role;

-- Short-lived single-use wake-up tokens: no SMTP/service-role secret in cron.
CREATE TABLE IF NOT EXISTS public.email_worker_ticks(
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.email_worker_ticks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_worker_ticks FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.consume_email_worker_tick(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_hash text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required'; END IF;
  IF coalesce(p_token,'') !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  DELETE FROM public.email_worker_ticks
    WHERE token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') AND expires_at>now()
    RETURNING token_hash INTO v_hash;
  RETURN v_hash IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_email_worker_tick(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.consume_email_worker_tick(text) TO service_role;
COMMIT;
