-- The live posts table predates the review columns used by the client and
-- moderation flow. Keep existing posts approved, then enforce review on new
-- or changed public video media without replacing any existing policy.
BEGIN;

ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'approved';
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS review_note text;

DO $$
BEGIN
  IF to_regprocedure('public.keep_video_posts_pending_until_server_review()') IS NOT NULL THEN
    RAISE EXCEPTION 'Video review trigger function already exists; inspect it before changing production.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'posts'
      AND policyname = 'posts_review_visibility_guard'
  ) THEN
    RAISE EXCEPTION 'Video review visibility policy already exists; inspect it before changing production.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.posts'::regclass
      AND NOT tgisinternal
      AND tgname = 'posts_keep_video_pending_until_server_review'
  ) THEN
    RAISE EXCEPTION 'Video review trigger already exists; inspect it before changing production.';
  END IF;
END;
$$;

CREATE FUNCTION public.keep_video_posts_pending_until_server_review()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      IF lower(coalesce(NEW.kind, '')) IN ('video', 'reel')
         OR (
           lower(coalesce(NEW.kind, '')) <> 'moment'
           AND lower(coalesce(NEW.media_type, '')) LIKE 'video%'
         ) THEN
        NEW.review_status := 'pending_review';
        NEW.review_note := coalesce(
          nullif(NEW.review_note, ''),
          'Waiting for automated safety review.'
        );
      END IF;
    ELSIF (
      lower(coalesce(OLD.kind, '')) IN ('video', 'reel')
      OR (
        lower(coalesce(OLD.kind, '')) <> 'moment'
        AND lower(coalesce(OLD.media_type, '')) LIKE 'video%'
      )
      OR lower(coalesce(NEW.kind, '')) IN ('video', 'reel')
      OR (
        lower(coalesce(NEW.kind, '')) <> 'moment'
        AND lower(coalesce(NEW.media_type, '')) LIKE 'video%'
      )
    ) AND (
      NEW.review_status IS DISTINCT FROM OLD.review_status
      OR NEW.kind IS DISTINCT FROM OLD.kind
      OR NEW.media_type IS DISTINCT FROM OLD.media_type
      OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
      OR NEW.media_url IS DISTINCT FROM OLD.media_url
      OR NEW.video_url IS DISTINCT FROM OLD.video_url
    ) THEN
      NEW.review_status := 'pending_review';
      NEW.review_note := coalesce(
        nullif(NEW.review_note, ''),
        'Waiting for automated safety review.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER posts_keep_video_pending_until_server_review
  BEFORE INSERT OR UPDATE OF kind, media_type, duration_seconds, media_url, video_url, review_status
  ON public.posts
  FOR EACH ROW
  EXECUTE FUNCTION public.keep_video_posts_pending_until_server_review();

-- Restrictive policy composes with existing post policies; it does not replace
-- or loosen them. Existing rows retain the approved default.
CREATE POLICY posts_review_visibility_guard
  ON public.posts
  AS RESTRICTIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    coalesce(review_status, 'approved') IN ('approved', 'published', 'accepted', 'active')
    OR user_id = auth.uid()
  );

COMMIT;
