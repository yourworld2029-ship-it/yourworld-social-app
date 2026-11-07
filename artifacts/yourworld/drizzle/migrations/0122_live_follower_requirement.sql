-- Require 1,000 real followers for live broadcasts, except the app owner.
-- Count canonical follow rows so stale profile counters cannot bypass the gate.
CREATE OR REPLACE FUNCTION public.start_live_stream(_title text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _broadcaster uuid := auth.uid();
  _followers bigint;
  _id uuid;
BEGIN
  IF _broadcaster IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF _title IS NULL OR char_length(btrim(_title)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Title must be between 1 and 200 characters';
  END IF;

  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'yourworld2029@gmail.com' THEN
    SELECT count(*) INTO _followers
    FROM public.follows
    WHERE following_id = _broadcaster;

    IF _followers < 1000 THEN
      RAISE EXCEPTION 'LIVE_FOLLOWER_REQUIREMENT';
    END IF;
  END IF;

  INSERT INTO public.live_streams (broadcaster_id, title)
  VALUES (_broadcaster, btrim(_title))
  RETURNING id INTO _id;
  RETURN _id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Broadcaster already has an active stream';
END;
$$;

REVOKE ALL ON FUNCTION public.start_live_stream(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_live_stream(text) TO authenticated;
