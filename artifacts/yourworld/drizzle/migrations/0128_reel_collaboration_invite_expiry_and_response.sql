-- Reel collaboration invitations are valid for 48 hours. Expire stale pending
-- rows, keep their notification/chat records visibly closed, and sweep on a
-- short schedule so expiration does not depend on a user opening the app.

CREATE INDEX IF NOT EXISTS reel_collaboration_invites_pending_created_at_idx
  ON public.reel_collaboration_invites (created_at)
  WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.expire_reel_collaboration_invites()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite_ids uuid[];
  v_expired_count integer := 0;
BEGIN
  SELECT array_agg(stale.id)
  INTO v_invite_ids
  FROM (
    SELECT invite.id
    FROM public.reel_collaboration_invites invite
    WHERE invite.status = 'pending'
      AND invite.created_at <= now() - interval '48 hours'
    FOR UPDATE SKIP LOCKED
  ) stale;

  IF COALESCE(array_length(v_invite_ids, 1), 0) = 0 THEN
    RETURN 0;
  END IF;

  UPDATE public.notifications notification
  SET read = true,
      metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
        jsonb_build_object('status', 'expired', 'expired_at', now())
  WHERE notification.metadata ->> 'source' = 'reel_collaboration_invite'
    AND notification.metadata ->> 'invite_id' IN (
      SELECT expired.id::text
      FROM unnest(v_invite_ids) AS expired(id)
    );

  UPDATE public.messages message
  SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
        jsonb_build_object('status', 'expired', 'expired_at', now())
  WHERE message.metadata ->> 'source' = 'reel_collaboration_invite'
    AND message.metadata ->> 'invite_id' IN (
      SELECT expired.id::text
      FROM unnest(v_invite_ids) AS expired(id)
    );

  DELETE FROM public.reel_collaboration_invites invite
  WHERE invite.id = ANY (v_invite_ids)
    AND invite.status = 'pending';
  GET DIAGNOSTICS v_expired_count = ROW_COUNT;

  RETURN v_expired_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_reel_collaboration_invites()
  FROM PUBLIC, anon, authenticated;

-- Remove any already-expired pending invitations and close their linked cards.
SELECT public.expire_reel_collaboration_invites();

CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $schedule$
DECLARE
  v_job_id bigint;
BEGIN
  FOR v_job_id IN
    SELECT jobid
    FROM cron.job
    WHERE jobname = 'expire-reel-collaboration-invites'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'expire-reel-collaboration-invites',
    '*/5 * * * *',
    'SELECT public.expire_reel_collaboration_invites();'
  );
END
$schedule$;

CREATE OR REPLACE FUNCTION public.respond_to_reel_collaboration_invite(
  p_invite_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_invite public.reel_collaboration_invites%ROWTYPE;
  v_next_status text;
  v_has_owned_reference boolean := false;
  v_post_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to respond to this collaboration invite';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose accept or decline';
  END IF;

  SELECT *
  INTO v_invite
  FROM public.reel_collaboration_invites
  WHERE id = p_invite_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT
      EXISTS (
        SELECT 1
        FROM public.notifications notification
        WHERE notification.recipient_id = v_user_id
          AND notification.metadata ->> 'invite_id' = p_invite_id::text
          AND notification.metadata ->> 'source' = 'reel_collaboration_invite'
      )
      OR EXISTS (
        SELECT 1
        FROM public.messages message
        WHERE message.receiver_id = v_user_id
          AND message.metadata ->> 'invite_id' = p_invite_id::text
          AND message.metadata ->> 'source' = 'reel_collaboration_invite'
      )
    INTO v_has_owned_reference;

    IF NOT v_has_owned_reference THEN
      RAISE EXCEPTION 'This collaboration invite is not available to you';
    END IF;

    UPDATE public.notifications notification
    SET read = true,
        metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE notification.recipient_id = v_user_id
      AND notification.metadata ->> 'invite_id' = p_invite_id::text
      AND notification.metadata ->> 'source' = 'reel_collaboration_invite';

    UPDATE public.messages message
    SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE message.receiver_id = v_user_id
      AND message.metadata ->> 'invite_id' = p_invite_id::text
      AND message.metadata ->> 'source' = 'reel_collaboration_invite';

    RETURN jsonb_build_object(
      'invite_id', p_invite_id,
      'post_id', NULL,
      'status', 'expired'
    );
  END IF;

  IF v_invite.collaborator_id <> v_user_id THEN
    RAISE EXCEPTION 'This collaboration invite is not available to you';
  END IF;

  IF v_invite.status <> 'pending' THEN
    UPDATE public.notifications notification
    SET read = true,
        metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', v_invite.status)
    WHERE notification.recipient_id = v_user_id
      AND notification.metadata ->> 'invite_id' = p_invite_id::text
      AND notification.metadata ->> 'source' = 'reel_collaboration_invite';

    UPDATE public.messages message
    SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', v_invite.status)
    WHERE message.metadata ->> 'invite_id' = p_invite_id::text
      AND message.metadata ->> 'source' = 'reel_collaboration_invite';

    RETURN jsonb_build_object(
      'invite_id', p_invite_id,
      'post_id', v_invite.post_id,
      'status', v_invite.status
    );
  END IF;

  IF v_invite.created_at <= now() - interval '48 hours' THEN
    UPDATE public.notifications notification
    SET read = true,
        metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE notification.recipient_id = v_user_id
      AND notification.metadata ->> 'invite_id' = p_invite_id::text
      AND notification.metadata ->> 'source' = 'reel_collaboration_invite';

    UPDATE public.messages message
    SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE message.metadata ->> 'invite_id' = p_invite_id::text
      AND message.metadata ->> 'source' = 'reel_collaboration_invite';

    DELETE FROM public.reel_collaboration_invites
    WHERE id = p_invite_id;

    RETURN jsonb_build_object(
      'invite_id', p_invite_id,
      'post_id', v_invite.post_id,
      'status', 'expired'
    );
  END IF;

  SELECT post.id
  INTO v_post_id
  FROM public.posts post
  WHERE post.id = v_invite.post_id
    AND post.kind = 'reel'
    AND post.user_id = v_invite.creator_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    UPDATE public.notifications notification
    SET read = true,
        metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE notification.recipient_id = v_user_id
      AND notification.metadata ->> 'invite_id' = p_invite_id::text
      AND notification.metadata ->> 'source' = 'reel_collaboration_invite';

    UPDATE public.messages message
    SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
          jsonb_build_object('status', 'expired', 'expired_at', now())
    WHERE message.metadata ->> 'invite_id' = p_invite_id::text
      AND message.metadata ->> 'source' = 'reel_collaboration_invite';

    DELETE FROM public.reel_collaboration_invites
    WHERE id = p_invite_id;

    RETURN jsonb_build_object(
      'invite_id', p_invite_id,
      'post_id', v_invite.post_id,
      'status', 'expired'
    );
  END IF;

  v_next_status := CASE WHEN p_action = 'accept' THEN 'accepted' ELSE 'declined' END;
  UPDATE public.reel_collaboration_invites
  SET status = v_next_status,
      updated_at = now(),
      responded_at = now()
  WHERE id = p_invite_id;

  UPDATE public.notifications notification
  SET read = true,
      metadata = COALESCE(notification.metadata, '{}'::jsonb) ||
        jsonb_build_object('status', v_next_status, 'responded_at', now())
  WHERE notification.recipient_id = v_user_id
    AND notification.metadata ->> 'invite_id' = p_invite_id::text
    AND notification.metadata ->> 'source' = 'reel_collaboration_invite';

  UPDATE public.messages message
  SET metadata = COALESCE(message.metadata, '{}'::jsonb) ||
        jsonb_build_object('status', v_next_status, 'responded_at', now())
  WHERE message.metadata ->> 'invite_id' = p_invite_id::text
    AND message.metadata ->> 'source' = 'reel_collaboration_invite';

  RETURN jsonb_build_object(
    'invite_id', p_invite_id,
    'post_id', v_invite.post_id,
    'status', v_next_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_reel_collaboration_invite(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_reel_collaboration_invite(uuid, text)
  TO authenticated;
