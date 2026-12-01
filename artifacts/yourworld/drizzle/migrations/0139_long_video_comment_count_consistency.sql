-- Long Video fast-feed cards read posts.comments_count. Keep that cached
-- counter aligned with the actual comments table without changing other kinds.
CREATE OR REPLACE FUNCTION public.sync_long_video_comment_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  affected_post_id uuid;
  delta integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    affected_post_id := OLD.post_id;
    delta := -1;
  ELSE
    affected_post_id := NEW.post_id;
    delta := 1;
  END IF;

  UPDATE public.posts
     SET comments_count = GREATEST(0, COALESCE(comments_count, 0) + delta)
   WHERE id = affected_post_id
     AND kind = 'video';

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_long_video_comment_count()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_long_video_comments_count ON public.comments;
CREATE TRIGGER sync_long_video_comments_count
  AFTER INSERT OR DELETE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.sync_long_video_comment_count();

-- Repair only stale Long Video counters; all other post kinds remain untouched.
UPDATE public.posts AS p
   SET comments_count = (
     SELECT count(*)::bigint
     FROM public.comments AS c
     WHERE c.post_id = p.id
   )
 WHERE p.kind = 'video'
   AND p.comments_count IS DISTINCT FROM (
     SELECT count(*)::bigint
     FROM public.comments AS c
     WHERE c.post_id = p.id
   );
