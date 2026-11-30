CREATE OR REPLACE FUNCTION public.get_social_feed_page(
  p_kind text,
  p_user_id uuid DEFAULT NULL,
  p_page integer DEFAULT 0,
  p_page_size integer DEFAULT 12,
  p_apply_personal_filters boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  WITH args AS (
    SELECT
      auth.uid() AS viewer_id,
      GREATEST(COALESCE(p_page, 0), 0) AS page_number,
      LEAST(GREATEST(COALESCE(p_page_size, 12), 1), 30) AS page_size
  ),
  selected AS (
    SELECT posts.*
    FROM public.posts AS posts
    CROSS JOIN args
    WHERE (
        (p_kind = 'creator-media' AND posts.kind IN ('reel', 'video'))
        OR (p_kind <> 'creator-media' AND posts.kind = p_kind)
      )
      AND (p_user_id IS NULL OR posts.user_id = p_user_id)
      AND LOWER(COALESCE(TO_JSONB(posts) ->> 'review_status', '')) IN ('', 'approved')
      AND (
        p_kind <> 'reel'
        OR TO_JSONB(posts) ->> 'kind' = 'reel'
      )
      AND (
        NOT COALESCE(p_apply_personal_filters, false)
        OR args.viewer_id IS NULL
        OR (
          NOT EXISTS (
            SELECT 1
            FROM public.user_post_preferences AS preference
            WHERE preference.user_id = args.viewer_id
              AND preference.post_id = posts.id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.user_muted_creators AS muted
            WHERE muted.user_id = args.viewer_id
              AND muted.creator_id = posts.user_id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.user_hidden_creators AS hidden
            WHERE hidden.user_id = args.viewer_id
              AND hidden.creator_id = posts.user_id
          )
        )
      )
    ORDER BY posts.created_at DESC, posts.id DESC
    OFFSET (SELECT page_number * page_size FROM args)
    LIMIT (SELECT page_size + 1 FROM args)
  ),
  enriched AS (
    SELECT
      selected.*,
      ROW_NUMBER() OVER (ORDER BY selected.created_at DESC, selected.id DESC) AS ordinal,
      profile.profile_json,
      CASE
        WHEN selected.kind = 'reel'
          THEN GREATEST(COALESCE(NULLIF(TO_JSONB(selected) ->> 'likes_count', '')::bigint, 0), 0)
        ELSE COALESCE((
          SELECT COUNT(*)::bigint
          FROM public.likes AS likes
          WHERE likes.post_id = selected.id
        ), 0)
      END AS feed_like_count,
      CASE
        WHEN selected.kind = 'reel'
          THEN GREATEST(COALESCE(NULLIF(TO_JSONB(selected) ->> 'comments_count', '')::bigint, 0), 0)
        ELSE COALESCE((
          SELECT COUNT(*)::bigint
          FROM public.comments AS comments
          WHERE comments.post_id = selected.id
        ), 0)
      END AS feed_comment_count,
      COALESCE((
        SELECT TRUE
        FROM public.likes AS my_like
        WHERE my_like.post_id = selected.id
          AND my_like.user_id = args.viewer_id
        LIMIT 1
      ), false) AS liked_by_me
    FROM selected
    CROSS JOIN args
    LEFT JOIN LATERAL (
      SELECT TO_JSONB(public_profile) AS profile_json
      FROM public.get_public_profiles(ARRAY[selected.user_id]) AS public_profile
      LIMIT 1
    ) AS profile ON true
  )
  SELECT JSONB_BUILD_OBJECT(
    'posts',
    COALESCE(
      JSONB_AGG(
        JSONB_BUILD_OBJECT(
          'post', TO_JSONB(enriched) - 'ordinal' - 'profile_json' - 'feed_like_count' - 'feed_comment_count' - 'liked_by_me',
          'profile', enriched.profile_json,
          'likeCount', enriched.feed_like_count,
          'commentCount', enriched.feed_comment_count,
          'likedByMe', enriched.liked_by_me
        )
        ORDER BY enriched.created_at DESC, enriched.id DESC
      ) FILTER (WHERE enriched.ordinal <= args.page_size),
      '[]'::jsonb
    ),
    'currentUserId', args.viewer_id,
    'hasMore', COUNT(*) > args.page_size
  )
  FROM enriched
  CROSS JOIN args
  GROUP BY args.viewer_id, args.page_size;
$function$;

REVOKE ALL ON FUNCTION public.get_social_feed_page(text, uuid, integer, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_social_feed_page(text, uuid, integer, integer, boolean) TO anon, authenticated;

-- The RPC is SECURITY INVOKER. Anonymous callers need table-level SELECT
-- privileges for the conditional subqueries to be planned; existing RLS
-- owner-only policies still return no rows to anon.
GRANT SELECT ON public.user_post_preferences TO anon;
GRANT SELECT ON public.user_muted_creators TO anon;
GRANT SELECT ON public.user_hidden_creators TO anon;
