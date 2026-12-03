-- Preparation only. Publish the matching server/app BEFORE enabling the
-- Custom Access Token hook public.yw_email_access_token_hook in Supabase.
BEGIN;
CREATE SCHEMA IF NOT EXISTS yw_email_security;
REVOKE ALL ON SCHEMA yw_email_security FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS yw_email_security.config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  grandfather_before timestamptz NOT NULL DEFAULT clock_timestamp(),
  proof_key bytea NOT NULL DEFAULT extensions.gen_random_bytes(32)
);
INSERT INTO yw_email_security.config(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS yw_email_security.sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS yw_email_security.challenges (
  id text PRIMARY KEY CHECK (length(id) = 64),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('signin','recovery','setup')),
  session_id uuid,
  code_hash text NOT NULL CHECK (length(code_hash) = 64),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  resends integer NOT NULL DEFAULT 0,
  used boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS yw_email_security.used_proofs (
  proof_hash text PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS yw_email_security.rates (
  id text PRIMARY KEY, until_at timestamptz NOT NULL, attempts integer NOT NULL
);
CREATE TABLE IF NOT EXISTS yw_email_security.permits (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
-- Private schema is not exposed through PostgREST. Also deny direct roles.
REVOKE ALL ON ALL TABLES IN SCHEMA yw_email_security FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.yw_email_session_allowed(_user uuid, _session uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT coalesce((SELECT p.two_factor_enabled FROM public.profiles p WHERE p.id = _user), false)
    OR EXISTS (SELECT 1 FROM yw_email_security.sessions s JOIN auth.sessions a ON a.id=s.session_id
      WHERE s.user_id = _user AND s.session_id = _session AND a.user_id=_user)
    OR EXISTS (
      SELECT 1 FROM auth.sessions s, yw_email_security.config c
      WHERE s.id = _session AND s.user_id = _user AND s.created_at < c.grandfather_before
    );
$$;

-- Provider validates the password/OAuth credential before invoking this hook.
-- A signed short-lived proof contains NO usable access/refresh token. No write
-- is needed on rejection, so Auth rolling back the transaction cannot lose it.
CREATE OR REPLACE FUNCTION public.yw_email_access_token_hook(event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  claims jsonb := event->'claims';
  uid uuid := (event->>'user_id')::uuid;
  sid uuid := (event->'claims'->>'session_id')::uuid;
  method text := event->>'authentication_method';
  payload text;
  signature text;
  permit_found boolean := false;
BEGIN
  IF NOT public.yw_email_session_allowed(uid, sid) THEN
    IF method IN ('magiclink', 'otp') THEN
      DELETE FROM yw_email_security.permits
        WHERE user_id = uid AND expires_at > clock_timestamp()
        RETURNING true INTO permit_found;
    END IF;
    IF permit_found IS TRUE THEN
      INSERT INTO yw_email_security.sessions(session_id, user_id) VALUES(sid, uid)
        ON CONFLICT(session_id) DO NOTHING;
    ELSIF method IN ('password', 'oauth', 'sso/saml') THEN
      payload := uid::text || '.' ||
        (extract(epoch FROM clock_timestamp() + interval '5 minutes')::bigint)::text || '.' ||
        encode(extensions.gen_random_bytes(16), 'hex');
      SELECT encode(extensions.hmac(convert_to(payload, 'UTF8'), c.proof_key, 'sha256'), 'hex')
        INTO signature FROM yw_email_security.config c;
      RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403,
        'message', 'YW_EMAIL_2FA_REQUIRED:' || payload || '.' || signature));
    ELSE
      RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403,
        'message', 'Email verification is required. Open YourWorld and use email sign-in or password recovery.'));
    END IF;
  END IF;
  claims := jsonb_set(claims, '{yw_email_gate_version}', '1'::jsonb);
  RETURN jsonb_build_object('claims', claims);
END;
$$;
REVOKE ALL ON FUNCTION public.yw_email_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.yw_email_access_token_hook(jsonb) TO supabase_auth_admin;

CREATE OR REPLACE FUNCTION public.yw_email_begin(
  _email text, _purpose text, _id text, _code_hash text, _ip_hash text,
  _trusted_user uuid DEFAULT NULL, _session uuid DEFAULT NULL, _proof text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid uuid;
  address text;
  pieces text[];
  expected text;
  payload text;
  expiry bigint;
  key_name text;
  n integer;
BEGIN
  IF _purpose NOT IN ('signin','recovery','setup') OR length(_id) <> 64 OR length(_code_hash) <> 64
    OR _ip_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('error','Invalid verification request');
  END IF;
  -- Two independent limits, shared across application instances. Return errors,
  -- not exceptions, so rejected attempts remain counted.
  FOREACH key_name IN ARRAY ARRAY['ip:' || _ip_hash, 'email:' || encode(extensions.digest(lower(trim(_email)), 'sha256'), 'hex')]
  LOOP
    INSERT INTO yw_email_security.rates(id, until_at, attempts)
      VALUES(key_name, clock_timestamp() + interval '15 minutes', 1)
      ON CONFLICT(id) DO UPDATE SET
        attempts = CASE WHEN yw_email_security.rates.until_at <= clock_timestamp() THEN 1 ELSE yw_email_security.rates.attempts + 1 END,
        until_at = CASE WHEN yw_email_security.rates.until_at <= clock_timestamp() THEN clock_timestamp() + interval '15 minutes' ELSE yw_email_security.rates.until_at END
      RETURNING attempts INTO n;
    IF n > (CASE WHEN key_name LIKE 'ip:%' THEN 30 ELSE 5 END) THEN
      RETURN jsonb_build_object('error','Too many requests. Please try again later.');
    END IF;
  END LOOP;
  IF _proof IS NOT NULL THEN
    pieces := string_to_array(_proof, '.');
    IF array_length(pieces, 1) <> 4 OR pieces[1] !~ '^[0-9a-f-]{36}$'
      OR pieces[2] !~ '^[0-9]{10}$' OR pieces[3] !~ '^[0-9a-f]{32}$' OR pieces[4] !~ '^[0-9a-f]{64}$' THEN
      RETURN jsonb_build_object('error','Sign-in verification expired. Please sign in again.');
    END IF;
    uid := pieces[1]::uuid;
    expiry := pieces[2]::bigint;
    payload := array_to_string(pieces[1:3], '.');
    SELECT encode(extensions.hmac(convert_to(payload,'UTF8'), c.proof_key,'sha256'),'hex')
      INTO expected FROM yw_email_security.config c;
    IF expiry < extract(epoch FROM clock_timestamp()) OR expiry > extract(epoch FROM clock_timestamp() + interval '6 minutes')
      OR extensions.digest(pieces[4],'sha256') <> extensions.digest(expected,'sha256') THEN
      RETURN jsonb_build_object('error','Sign-in verification expired. Please sign in again.');
    END IF;
    INSERT INTO yw_email_security.used_proofs VALUES(encode(extensions.digest(_proof,'sha256'),'hex'), to_timestamp(expiry))
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','Sign-in verification already used. Please sign in again.'); END IF;
  ELSE uid := _trusted_user;
  END IF;
  SELECT u.id, lower(u.email) INTO uid, address FROM auth.users u
    WHERE lower(u.email) = lower(trim(_email)) AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
    AND (_purpose = 'recovery' OR u.id = uid);
  IF uid IS NULL THEN RETURN jsonb_build_object('error','Could not start verification. Check your details and try again.'); END IF;
  IF _purpose = 'setup' AND NOT public.yw_email_session_allowed(uid, _session) THEN
    RETURN jsonb_build_object('error','Verify your sign-in before changing security settings.');
  END IF;
  INSERT INTO yw_email_security.challenges(id,user_id,email,purpose,session_id,code_hash)
    VALUES(_id,uid,address,_purpose,_session,_code_hash);
  -- Bounded maintenance; no delete from auth.users or customer content.
  DELETE FROM yw_email_security.challenges WHERE id IN
    (SELECT id FROM yw_email_security.challenges WHERE expires_at < now() - interval '1 day' LIMIT 100);
  DELETE FROM yw_email_security.used_proofs WHERE proof_hash IN
    (SELECT proof_hash FROM yw_email_security.used_proofs WHERE expires_at < now() - interval '1 day' LIMIT 100);
  DELETE FROM yw_email_security.rates WHERE id IN
    (SELECT id FROM yw_email_security.rates WHERE until_at < now() - interval '1 day' LIMIT 100);
  RETURN jsonb_build_object('email',address,'user_id',uid);
END;
$$;

-- Resolve an OAuth callback's email only AFTER validating its signed proof.
-- Never expose an administrative user-ID lookup to an unauthenticated caller.
CREATE OR REPLACE FUNCTION public.yw_email_proof_email(_proof text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p text[]; payload text; expected text;
BEGIN
  IF _proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[0-9]{10}\.[0-9a-f]{32}\.[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  p := string_to_array(_proof,'.');
  IF p[2]::bigint < extract(epoch FROM clock_timestamp())
    OR p[2]::bigint > extract(epoch FROM clock_timestamp()+interval '6 minutes') THEN RETURN NULL; END IF;
  payload := array_to_string(p[1:3],'.');
  SELECT encode(extensions.hmac(convert_to(payload,'UTF8'),c.proof_key,'sha256'),'hex')
    INTO expected FROM yw_email_security.config c;
  IF extensions.digest(p[4],'sha256') <> extensions.digest(expected,'sha256') THEN RETURN NULL; END IF;
  RETURN (SELECT lower(email) FROM auth.users WHERE id=p[1]::uuid);
END;
$$;

CREATE OR REPLACE FUNCTION public.yw_email_resend(_id text, _code_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c yw_email_security.challenges;
BEGIN
  SELECT * INTO c FROM yw_email_security.challenges WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR c.used OR c.expires_at <= now() OR c.attempts >= 5 OR c.resends >= 3
    OR c.last_sent_at > now() - interval '60 seconds' OR length(_code_hash) <> 64 THEN
    RETURN jsonb_build_object('error','Please wait, or restart verification if your code expired.');
  END IF;
  UPDATE yw_email_security.challenges SET code_hash = _code_hash, last_sent_at = clock_timestamp(),
    resends = resends + 1 WHERE id = _id;
  RETURN jsonb_build_object('email',c.email);
END;
$$;

CREATE OR REPLACE FUNCTION public.yw_email_complete(_id text, _code_hash text, _user uuid DEFAULT NULL, _session uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c yw_email_security.challenges;
BEGIN
  SELECT * INTO c FROM yw_email_security.challenges WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR c.used OR c.expires_at <= now() OR c.attempts >= 5 THEN
    RETURN jsonb_build_object('error','That verification code is invalid or expired.');
  END IF;
  UPDATE yw_email_security.challenges SET attempts = attempts + 1 WHERE id = _id;
  IF c.code_hash <> _code_hash THEN RETURN jsonb_build_object('error','That verification code is invalid or expired.'); END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=c.user_id AND lower(u.email)=c.email
    AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RETURN jsonb_build_object('error','Account details changed. Restart verification.');
  END IF;
  IF c.purpose = 'setup' AND (c.user_id IS DISTINCT FROM _user OR c.session_id IS DISTINCT FROM _session
    OR NOT public.yw_email_session_allowed(_user,_session)) THEN
    RETURN jsonb_build_object('error','Verify using the same account and session that requested this code.');
  END IF;
  UPDATE yw_email_security.challenges SET used=true WHERE id=_id;
  IF c.purpose = 'setup' THEN
    INSERT INTO yw_email_security.sessions(session_id,user_id) VALUES(_session,_user) ON CONFLICT DO NOTHING;
    UPDATE public.profiles SET two_factor_enabled=true WHERE id=_user;
  ELSE
    INSERT INTO yw_email_security.permits(user_id,expires_at) VALUES(c.user_id,clock_timestamp()+interval '30 seconds')
      ON CONFLICT(user_id) DO UPDATE SET expires_at=excluded.expires_at;
  END IF;
  RETURN jsonb_build_object('email',c.email,'user_id',c.user_id,'purpose',c.purpose);
END;
$$;

CREATE OR REPLACE FUNCTION public.yw_email_disable(_user uuid, _session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.yw_email_session_allowed(_user,_session) THEN RETURN false; END IF;
  UPDATE public.profiles SET two_factor_enabled=false WHERE id=_user;
  RETURN FOUND;
END;
$$;

-- During the staged rollout, the hook may not be enabled yet. The trusted
-- server records the provider-verified final session using the same one-use
-- permit, so those completed logins remain valid after hook activation.
CREATE OR REPLACE FUNCTION public.yw_email_finish_session(_user uuid, _session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session AND user_id=_user) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM yw_email_security.sessions WHERE session_id=_session AND user_id=_user) THEN RETURN true; END IF;
  DELETE FROM yw_email_security.permits WHERE user_id=_user AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO yw_email_security.sessions(session_id,user_id) VALUES(_session,_user);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.yw_protect_email_two_factor_flag()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.two_factor_enabled IS DISTINCT FROM OLD.two_factor_enabled
    AND current_user NOT IN ('postgres','supabase_admin')
    AND coalesce(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Change email verification settings through the verified security endpoint';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS yw_protect_email_two_factor_flag ON public.profiles;
CREATE TRIGGER yw_protect_email_two_factor_flag BEFORE UPDATE OF two_factor_enabled ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.yw_protect_email_two_factor_flag();
REVOKE ALL ON FUNCTION public.yw_email_session_allowed(uuid,uuid),
  public.yw_email_begin(text,text,text,text,text,uuid,uuid,text),
  public.yw_email_resend(text,text), public.yw_email_complete(text,text,uuid,uuid),
  public.yw_email_disable(uuid,uuid), public.yw_email_finish_session(uuid,uuid),
  public.yw_email_proof_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.yw_email_session_allowed(uuid,uuid),
  public.yw_email_begin(text,text,text,text,text,uuid,uuid,text),
  public.yw_email_resend(text,text), public.yw_email_complete(text,text,uuid,uuid),
  public.yw_email_disable(uuid,uuid), public.yw_email_finish_session(uuid,uuid),
  public.yw_email_proof_email(text) TO service_role;
COMMIT;
