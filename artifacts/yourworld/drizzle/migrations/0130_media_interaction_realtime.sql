-- Keep Long Video like totals exact and broadcast count invalidations without
-- exposing interaction rows or changing Supabase-managed Realtime publication.
CREATE OR REPLACE FUNCTION public.sync_long_video_like_count()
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
     SET likes_count = GREATEST(0, COALESCE(likes_count, 0) + delta)
   WHERE id = affected_post_id
     AND kind = 'video';

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_long_video_like_count()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_long_video_likes_count ON public.likes;
CREATE TRIGGER sync_long_video_likes_count
  AFTER INSERT OR DELETE ON public.likes
  FOR EACH ROW EXECUTE FUNCTION public.sync_long_video_like_count();

UPDATE public.posts AS p
   SET likes_count = (
     SELECT count(*) FROM public.likes AS l WHERE l.post_id = p.id
   )
 WHERE p.kind = 'video'
   AND p.likes_count IS DISTINCT FROM (
     SELECT count(*) FROM public.likes AS l WHERE l.post_id = p.id
   );

CREATE OR REPLACE FUNCTION public.broadcast_media_interaction_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  affected_post_id uuid;
  affected_kind text;
BEGIN
  IF TG_TABLE_NAME = 'posts' THEN
    IF NEW.kind NOT IN ('video', 'reel') THEN
      RETURN NEW;
    END IF;

    IF NEW.views_count IS NOT DISTINCT FROM OLD.views_count
       AND NEW.likes_count IS NOT DISTINCT FROM OLD.likes_count THEN
      RETURN NEW;
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN
      affected_post_id := OLD.post_id;
    ELSE
      affected_post_id := NEW.post_id;
    END IF;

    SELECT p.kind
      INTO affected_kind
      FROM public.posts AS p
     WHERE p.id = affected_post_id;

    IF affected_kind IS NULL
       OR affected_kind NOT IN ('video', 'reel')
       OR (TG_TABLE_NAME = 'post_dislikes' AND affected_kind <> 'video') THEN
      RETURN NULL;
    END IF;
  END IF;

  -- A public topic carries only a generic invalidation hint; clients must
  -- reload authoritative, RLS/RPC-protected counts before rendering values.
  PERFORM realtime.send(
    '{"kind":"media-interaction"}'::jsonb,
    'media_interaction_changed',
    'media-interactions',
    false
  );

  IF TG_TABLE_NAME = 'posts' THEN
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.broadcast_media_interaction_change()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS broadcast_media_post_interactions ON public.posts;
CREATE TRIGGER broadcast_media_post_interactions
  AFTER UPDATE OF views_count, likes_count ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_media_interaction_change();

DROP TRIGGER IF EXISTS broadcast_media_dislikes ON public.post_dislikes;
CREATE TRIGGER broadcast_media_dislikes
  AFTER INSERT OR DELETE ON public.post_dislikes
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_media_interaction_change();
