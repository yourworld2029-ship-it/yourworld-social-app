-- Keep Reel collaboration invites compatible with the live posts schema,
-- which stores the display title in caption rather than a separate title field.
CREATE OR REPLACE FUNCTION public.create_reel_collaboration_invite(
  p_post_id uuid,
  p_collaborator_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_creator_id uuid := auth.uid();
  v_post public.posts%ROWTYPE;
  v_invite_id uuid;
  v_creator_name text;
  v_thread_id text;
  v_conversation_id uuid;
  v_metadata jsonb;
BEGIN
  IF v_creator_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to invite a collaborator';
  END IF;
  IF p_collaborator_id IS NULL OR p_collaborator_id = v_creator_id THEN
    RAISE EXCEPTION 'Choose a different user as collaborator';
  END IF;

  SELECT *
  INTO v_post
  FROM public.posts
  WHERE id = p_post_id
    AND user_id = v_creator_id
    AND kind = 'reel'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Reel is not owned by your account';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles profile WHERE profile.id = p_collaborator_id
  ) THEN
    RAISE EXCEPTION 'The selected collaborator does not exist';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.reel_collaboration_invites active_invite
    WHERE active_invite.post_id = p_post_id
      AND active_invite.status IN ('pending', 'accepted')
      AND active_invite.collaborator_id <> p_collaborator_id
  ) THEN
    RAISE EXCEPTION 'A Reel can have at most one active collaborator';
  END IF;

  SELECT COALESCE(
    NULLIF(profile.display_name, ''),
    NULLIF(profile.full_name, ''),
    NULLIF(profile.username, ''),
    'A creator'
  )
  INTO v_creator_name
  FROM public.profiles profile
  WHERE profile.id = v_creator_id;

  INSERT INTO public.reel_collaboration_invites (
    post_id, creator_id, collaborator_id, status, responded_at
  )
  VALUES (p_post_id, v_creator_id, p_collaborator_id, 'pending', NULL)
  ON CONFLICT (post_id, collaborator_id) DO UPDATE
    SET status = 'pending',
        updated_at = now(),
        responded_at = NULL
  RETURNING id INTO v_invite_id;

  INSERT INTO public.notifications (
    recipient_id, actor_id, kind, title, body, entity_type, entity_id, metadata
  )
  VALUES (
    p_collaborator_id,
    v_creator_id,
    'collaboration',
    v_creator_name || ' invited you to collaborate on a Reel',
    'Review the Reel preview and accept or decline the invitation.',
    'reel',
    p_post_id,
    jsonb_build_object(
      'source', 'reel_collaboration_invite',
      'invite_id', v_invite_id,
      'post_id', p_post_id,
      'status', 'pending',
      'thumbnail_url', v_post.thumbnail_url,
      'media_url', COALESCE(v_post.video_url, v_post.media_url),
      'stream_id', COALESCE(v_post.cloudflare_stream_uid, v_post.cloudflare_stream_id)
    )
  );

  v_thread_id := 'dm_' ||
    least(v_creator_id::text, p_collaborator_id::text) || '_' ||
    greatest(v_creator_id::text, p_collaborator_id::text);
  INSERT INTO public.conversations (
    thread_id, participant_one_id, participant_two_id, auto_delete_setting
  )
  VALUES (
    v_thread_id,
    least(v_creator_id, p_collaborator_id),
    greatest(v_creator_id, p_collaborator_id),
    'off'
  )
  ON CONFLICT (thread_id) DO NOTHING;

  SELECT conversation.id
  INTO v_conversation_id
  FROM public.conversations conversation
  WHERE conversation.thread_id = v_thread_id
  LIMIT 1;

  v_metadata := jsonb_build_object(
    'type', 'reel_collaboration_invite',
    'source', 'reel_collaboration_invite',
    'invite_id', v_invite_id,
    'post_id', p_post_id,
    'creator_id', v_creator_id,
    'status', 'pending',
    'thumbnail_url', v_post.thumbnail_url,
    'media_url', COALESCE(v_post.video_url, v_post.media_url),
    'stream_id', COALESCE(v_post.cloudflare_stream_uid, v_post.cloudflare_stream_id),
    'shared_media', jsonb_build_object(
      'id', p_post_id,
      'kind', 'reel',
      'title', COALESCE(NULLIF(v_post.caption, ''), 'Reel collaboration invite'),
      'thumbnail_url', v_post.thumbnail_url,
      'thumbnail_bucket', 'reels'
    )
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.messages message
    WHERE message.sender_id = v_creator_id
      AND message.receiver_id = p_collaborator_id
      AND message.metadata ->> 'source' = 'reel_collaboration_invite'
      AND message.metadata ->> 'invite_id' = v_invite_id::text
  ) THEN
    INSERT INTO public.messages (
      sender_id,
      receiver_id,
      content,
      media_url,
      metadata,
      conversation_id,
      is_system_message,
      auto_delete_setting,
      auto_delete_mode
    )
    VALUES (
      v_creator_id,
      p_collaborator_id,
      v_creator_name || ' invited you to collaborate on a Reel',
      NULL,
      v_metadata,
      v_conversation_id,
      false,
      'off',
      'off'
    );
  END IF;

  RETURN jsonb_build_object('invite_id', v_invite_id, 'status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.create_reel_collaboration_invite(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_reel_collaboration_invite(uuid, uuid)
  TO authenticated;
