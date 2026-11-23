BEGIN;

-- Public video posts and Reels must stay hidden until the authenticated server moderation
-- function (service role) explicitly approves them. Client inserts and
-- client attempts to change review_status cannot mark a video as approved.
CREATE OR REPLACE FUNCTION public.keep_video_posts_pending_until_server_review()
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

DROP TRIGGER IF EXISTS posts_keep_video_pending_until_server_review
  ON public.posts;
CREATE TRIGGER posts_keep_video_pending_until_server_review
  BEFORE INSERT OR UPDATE OF kind, media_type, duration_seconds, media_url, video_url, review_status
  ON public.posts
  FOR EACH ROW
  EXECUTE FUNCTION public.keep_video_posts_pending_until_server_review();

-- Direct table reads remain compatible with existing feeds, but cannot expose
-- pending or rejected media to anyone except its owner.
DROP POLICY IF EXISTS posts_review_visibility_guard ON public.posts;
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
