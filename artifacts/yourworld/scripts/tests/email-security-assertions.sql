-- No network, no real users, no mail. Tests execute actual migration functions.
SET request.jwt.claim.role = 'service_role';
DO $$
DECLARE
 uid uuid := '00000000-0000-0000-0000-000000000001';
 normal_id uuid := '00000000-0000-0000-0000-000000000002';
 setup_id uuid := '00000000-0000-0000-0000-000000000003';
 sid uuid := '10000000-0000-0000-0000-000000000002';
 event jsonb;
 reply jsonb;
 proof text;
 r jsonb;
 i integer;
BEGIN
 INSERT INTO auth.sessions VALUES(sid,uid,clock_timestamp()+interval '1 second');
 event := jsonb_build_object('user_id',uid,'authentication_method','password',
   'claims',jsonb_build_object('sub',uid,'session_id',sid,'aal','aal1'));
 reply := public.yw_email_access_token_hook(event);
 IF reply->'error'->>'message' NOT LIKE 'YW_EMAIL_2FA_REQUIRED:%' THEN RAISE EXCEPTION 'password-only token was issued'; END IF;
 proof := substring(reply->'error'->>'message' FROM length('YW_EMAIL_2FA_REQUIRED:')+1);
 IF public.yw_email_proof_email(proof) <> 'enabled@example.test'
   OR public.yw_email_proof_email(left(proof,-1)||CASE WHEN right(proof,1)='0' THEN '1' ELSE '0' END) IS NOT NULL
   OR public.yw_email_proof_email(repeat('-',36)||'.1796300000.'||repeat('a',32)||'.'||repeat('b',64)) IS NOT NULL
 THEN RAISE EXCEPTION 'proof resolver exposed identity for an invalid proof'; END IF;
 r := public.yw_email_begin('enabled@example.test','signin',repeat('1',64),repeat('2',64),repeat('3',64),null,null,proof);
 IF r->>'user_id' <> uid::text THEN RAISE EXCEPTION 'signed primary-factor proof rejected: %',r; END IF;
 r := public.yw_email_begin('enabled@example.test','signin',repeat('4',64),repeat('2',64),repeat('3',64),null,null,proof);
 IF NOT r ? 'error' THEN RAISE EXCEPTION 'primary proof replay allowed'; END IF;
 r := public.yw_email_begin('enabled@example.test','signin',repeat('5',64),repeat('2',64),repeat('3',64),null,null,left(proof,-1)||'x');
 IF NOT r ? 'error' THEN RAISE EXCEPTION 'forged proof allowed'; END IF;
 IF NOT (public.yw_email_complete(repeat('1',64),repeat('0',64)) ? 'error') THEN RAISE EXCEPTION 'wrong code accepted'; END IF;
 IF (SELECT attempts FROM yw_email_security.challenges WHERE id=repeat('1',64)) <> 1 THEN RAISE EXCEPTION 'wrong attempts rolled back'; END IF;
 r := public.yw_email_complete(repeat('1',64),repeat('2',64));
 IF r->>'user_id' <> uid::text THEN RAISE EXCEPTION 'valid code rejected'; END IF;
 IF NOT (public.yw_email_complete(repeat('1',64),repeat('2',64)) ? 'error') THEN RAISE EXCEPTION 'code replay allowed'; END IF;
 -- Even an active permit must not allow a PASSWORD token.
 reply := public.yw_email_access_token_hook(event);
 IF NOT reply ? 'error' THEN RAISE EXCEPTION 'permit used with password'; END IF;
 reply := public.yw_email_access_token_hook(jsonb_set(event,'{authentication_method}','"magiclink"'));
 IF reply ? 'error' THEN RAISE EXCEPTION 'verified final token rejected'; END IF;
 IF EXISTS(SELECT 1 FROM yw_email_security.permits WHERE user_id=uid) THEN RAISE EXCEPTION 'permit not consumed'; END IF;
 IF NOT public.yw_email_session_allowed(uid,sid) THEN RAISE EXCEPTION 'verified session not permitted'; END IF;
 reply := public.yw_email_access_token_hook(jsonb_set(event,'{authentication_method}','"token_refresh"'));
 IF reply ? 'error' THEN RAISE EXCEPTION 'verified refresh rejected'; END IF;
 -- Cannot use an email-link grant for another unverified session.
 event := jsonb_set(event,'{claims,session_id}','"10000000-0000-0000-0000-000000000099"');
 IF NOT (public.yw_email_access_token_hook(jsonb_set(event,'{authentication_method}','"magiclink"')) ? 'error')
   THEN RAISE EXCEPTION 'email-only login bypassed challenge'; END IF;
 IF public.yw_email_disable(uid,'10000000-0000-0000-0000-000000000099') THEN RAISE EXCEPTION 'unverified session disabled 2FA'; END IF;
 event := jsonb_set(event,'{claims,session_id}','"10000000-0000-0000-0000-000000000001"');
 IF public.yw_email_access_token_hook(event) ? 'error' THEN RAISE EXCEPTION 'authorized pre-rollout session lost'; END IF;
 event := jsonb_set(jsonb_set(event,'{user_id}',to_jsonb(normal_id::text)),'{claims,session_id}','"20000000-0000-0000-0000-000000000001"');
 IF public.yw_email_access_token_hook(event) ? 'error' THEN RAISE EXCEPTION 'normal account login changed'; END IF;
 IF has_function_privilege('authenticated','public.yw_email_complete(text,text,uuid,uuid)','execute')
   OR has_function_privilege('anon','public.yw_email_begin(text,text,text,text,text,uuid,uuid,text)','execute')
   OR has_schema_privilege('authenticated','yw_email_security','usage')
   THEN RAISE EXCEPTION 'client can mint verification'; END IF;
 -- Expiry, attempt exhaustion, resend cooldown and session-bound setup.
 INSERT INTO yw_email_security.challenges(id,user_id,email,purpose,code_hash,expires_at)
 VALUES(repeat('a',64),uid,'enabled@example.test','recovery',repeat('b',64),now()-interval '1 second');
 IF NOT (public.yw_email_complete(repeat('a',64),repeat('b',64)) ? 'error') THEN RAISE EXCEPTION 'expired code accepted'; END IF;
 UPDATE yw_email_security.challenges SET expires_at=now()+interval '10 minutes' WHERE id=repeat('a',64);
 FOR i IN 1..5 LOOP PERFORM public.yw_email_complete(repeat('a',64),repeat('0',64)); END LOOP;
 IF NOT (public.yw_email_complete(repeat('a',64),repeat('b',64)) ? 'error') THEN RAISE EXCEPTION 'attempt limit bypassed'; END IF;
 INSERT INTO auth.sessions VALUES('30000000-0000-0000-0000-000000000001',setup_id,clock_timestamp());
 r := public.yw_email_begin('setup@example.test','setup',repeat('e',64),repeat('f',64),repeat('6',64),setup_id,'30000000-0000-0000-0000-000000000001');
 IF r ? 'error' THEN RAISE EXCEPTION 'setup could not start: %',r; END IF;
 IF NOT (public.yw_email_resend(repeat('e',64),repeat('9',64)) ? 'error') THEN RAISE EXCEPTION 'resend cooldown ignored'; END IF;
 IF NOT (public.yw_email_complete(repeat('e',64),repeat('f',64),setup_id,sid) ? 'error') THEN RAISE EXCEPTION 'setup accepted wrong session'; END IF;
 r := public.yw_email_complete(repeat('e',64),repeat('f',64),setup_id,'30000000-0000-0000-0000-000000000001');
 IF r ? 'error' OR NOT (SELECT two_factor_enabled FROM public.profiles WHERE id=setup_id) THEN RAISE EXCEPTION 'setup failed'; END IF;
 FOR i IN 1..6 LOOP
   r := public.yw_email_begin('normal@example.test','recovery',md5(i::text)||md5(i::text),repeat('b',64),repeat('7',64));
 END LOOP;
 IF r->>'error' NOT LIKE 'Too many%' THEN RAISE EXCEPTION 'email rate limit not enforced'; END IF;
 -- Prepare an unused challenge for the parallel completion test.
 INSERT INTO yw_email_security.challenges(id,user_id,email,purpose,code_hash)
 VALUES(repeat('c',64),uid,'enabled@example.test','recovery',repeat('d',64));
END;
$$;
SET ROLE authenticated;
SET request.jwt.claim.role = 'authenticated';
DO $$
BEGIN
  BEGIN
    UPDATE public.profiles SET two_factor_enabled=false WHERE id='00000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'client changed protected setting';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'client changed protected setting' THEN RAISE; END IF;
  END;
END;
$$;
RESET ROLE;
