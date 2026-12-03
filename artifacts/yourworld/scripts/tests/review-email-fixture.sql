CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS
  $$ SELECT current_setting('request.jwt.claim.role', true) $$;
GRANT USAGE ON SCHEMA auth TO service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.profiles(id uuid PRIMARY KEY, country text);
CREATE TABLE public.creator_payout_profiles(
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  payout_currency text, kyc_status text, updated_at timestamptz
);
CREATE TABLE public.admin_action_audit(
  admin_user_id uuid, target_user_id uuid, action text,
  reason text, assurance_level text, metadata jsonb
);
GRANT SELECT ON public.profiles TO service_role;
GRANT SELECT, UPDATE ON public.creator_payout_profiles TO service_role;
GRANT INSERT ON public.admin_action_audit TO service_role;
INSERT INTO auth.users VALUES
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000000001','India');
INSERT INTO public.creator_payout_profiles VALUES
  ('00000000-0000-0000-0000-000000000001','INR','pending','2026-12-01T00:00:00Z');
