BEGIN;

DROP POLICY IF EXISTS announcements_public_active_read
  ON public.announcements;
CREATE POLICY announcements_public_active_read
  ON public.announcements
  FOR SELECT
  TO anon, authenticated
  USING (
    is_active
    AND (expires_at IS NULL OR expires_at > now())
    AND (
      starts_at IS NULL
      OR category = 'fixture'
      OR starts_at <= now()
    )
  );

COMMIT;
