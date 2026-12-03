CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE supabase_auth_admin;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$
  SELECT nullif(current_setting('request.jwt.claim.role',true),'');
$$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.profiles(id uuid PRIMARY KEY,two_factor_enabled boolean DEFAULT false);
INSERT INTO auth.users VALUES
 ('00000000-0000-0000-0000-000000000001','enabled@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000002','normal@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000003','setup@example.test',now(),null);
INSERT INTO public.profiles VALUES
 ('00000000-0000-0000-0000-000000000001',true),
 ('00000000-0000-0000-0000-000000000002',false),
 ('00000000-0000-0000-0000-000000000003',false);
INSERT INTO auth.sessions VALUES
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',now()-interval '1 day');
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT,UPDATE ON public.profiles TO authenticated;
