BEGIN;

-- Gate every new payout_requests row at the database boundary, including
-- direct table inserts and calls to submit_payout_request(). Existing rows,
-- creator_earnings, payout balances, and payout updates are not modified.
CREATE OR REPLACE FUNCTION public.block_non_india_payout_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_country text;
BEGIN
  SELECT country
  INTO v_country
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF lower(trim(COALESCE(v_country, ''))) NOT IN ('india', 'in') THEN
    RAISE EXCEPTION
      'New payout requests for creators outside India are temporarily paused while country-specific tax treatment is verified. Existing balances and submitted requests remain unchanged.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.block_non_india_payout_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payout_requests_pause_non_india_insert
  ON public.payout_requests;
CREATE TRIGGER payout_requests_pause_non_india_insert
  BEFORE INSERT ON public.payout_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.block_non_india_payout_request();

COMMIT;
