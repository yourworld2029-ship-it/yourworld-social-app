CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS
$$ SELECT current_setting('request.jwt.claim.role', true) $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.posts(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000001');
INSERT INTO public.posts VALUES ('00000000-0000-0000-0000-000000000002');
CREATE TABLE public.creator_earnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, source_post_id uuid,
  gross_amount numeric(14,2), currency text, creator_amount numeric(14,2),
  platform_share numeric(14,2)
);
CREATE TABLE public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, amount numeric,
  net_amount numeric, currency text, status text, admin_payment_reference text
);
-- Stand-in for the existing protected settlement RPC and 70/30 trigger.
CREATE FUNCTION public.record_video_ad_earning(
  p_user_id uuid, p_post_id uuid, p_base_amount numeric,
  p_currency text, p_description text DEFAULT NULL
) RETURNS public.creator_earnings LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_earning public.creator_earnings;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.posts WHERE id=p_post_id) THEN
    RAISE EXCEPTION 'Ineligible post';
  END IF;
  INSERT INTO public.creator_earnings
    (user_id,source_post_id,gross_amount,currency,creator_amount,platform_share)
  VALUES (p_user_id,p_post_id,p_base_amount,p_currency,round(p_base_amount*.7,2),round(p_base_amount*.3,2))
  RETURNING * INTO v_earning;
  RETURN v_earning;
END;
$$;
GRANT EXECUTE ON FUNCTION public.record_video_ad_earning(uuid,uuid,numeric,text,text) TO service_role;
