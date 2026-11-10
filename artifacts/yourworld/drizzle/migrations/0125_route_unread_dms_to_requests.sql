-- Keep incoming messages in the request folder whenever they do not meet the
-- recipient's direct-message preference, including conversations with history.

CREATE OR REPLACE FUNCTION public.can_start_social_message(
  p_sender_id uuid,
  p_receiver_id uuid,
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.social_message_requests;
  v_policy text;
  v_private boolean := false;
BEGIN
  IF p_sender_id IS NULL
     OR p_receiver_id IS NULL
     OR p_sender_id = p_receiver_id
     OR p_sender_id <> auth.uid()
     OR public.is_social_blocked(p_sender_id, p_receiver_id) THEN
    RETURN false;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    SELECT * INTO v_request
    FROM public.social_message_requests
    WHERE conversation_id = p_conversation_id;
    IF FOUND THEN
      IF v_request.status = 'accepted' THEN RETURN true; END IF;
      IF v_request.status = 'pending' THEN
        RETURN v_request.requester_id = p_sender_id;
      END IF;
      RETURN false;
    END IF;
  END IF;

  SELECT COALESCE(profile.is_private, false)
    INTO v_private
  FROM public.profiles profile
  WHERE profile.id = p_receiver_id;

  SELECT settings.who_can_message
    INTO v_policy
  FROM public.user_settings settings
  WHERE settings.user_id = p_receiver_id;
  v_policy := CASE WHEN v_private THEN 'followers' ELSE COALESCE(v_policy, 'everyone') END;

  -- The insert trigger decides whether a message is direct or a request.
  RETURN v_policy IN ('everyone', 'followers', 'following');
END;
$$;

REVOKE ALL ON FUNCTION public.can_start_social_message(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_start_social_message(uuid, uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.route_social_dm_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.social_message_requests;
  v_policy text;
  v_private boolean := false;
  v_direct_allowed boolean := false;
BEGIN
  IF NEW.conversation_id IS NULL
     OR COALESCE(NEW.is_system_message, false)
     OR NEW.sender_id IS NULL
     OR NEW.receiver_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.conversations
  WHERE id = NEW.conversation_id
  FOR UPDATE;

  SELECT * INTO v_request
  FROM public.social_message_requests
  WHERE conversation_id = NEW.conversation_id;
  IF FOUND THEN
    IF v_request.status = 'accepted' THEN RETURN NEW; END IF;
    IF v_request.status = 'pending'
       AND v_request.requester_id = NEW.sender_id THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'This message request must be accepted before replying';
  END IF;

  SELECT COALESCE(profile.is_private, false)
    INTO v_private
  FROM public.profiles profile
  WHERE profile.id = NEW.receiver_id;

  SELECT settings.who_can_message
    INTO v_policy
  FROM public.user_settings settings
  WHERE settings.user_id = NEW.receiver_id;
  v_policy := CASE WHEN v_private THEN 'followers' ELSE COALESCE(v_policy, 'everyone') END;

  IF v_policy = 'everyone' THEN RETURN NEW; END IF;

  IF v_policy = 'followers' THEN
    v_direct_allowed := EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = NEW.sender_id
        AND following_id = NEW.receiver_id
    );
  ELSIF v_policy = 'following' THEN
    v_direct_allowed := EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = NEW.receiver_id
        AND following_id = NEW.sender_id
    );
  END IF;

  IF v_direct_allowed THEN RETURN NEW; END IF;

  INSERT INTO public.social_message_requests (
    conversation_id, requester_id, recipient_id, status
  ) VALUES (
    NEW.conversation_id, NEW.sender_id, NEW.receiver_id, 'pending'
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.route_social_dm_request()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.can_start_social_call(
  p_caller_id uuid,
  p_receiver_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conversation_id uuid;
  v_request public.social_message_requests;
  v_private boolean := false;
  v_policy text;
BEGIN
  IF auth.uid() IS NULL
     OR p_caller_id IS DISTINCT FROM auth.uid()
     OR p_receiver_id IS NULL
     OR p_receiver_id = p_caller_id
     OR public.is_social_blocked(p_caller_id, p_receiver_id) THEN
    RETURN false;
  END IF;

  SELECT id INTO v_conversation_id
  FROM public.conversations
  WHERE thread_id = public.dm_thread_id(p_caller_id, p_receiver_id);

  IF v_conversation_id IS NOT NULL THEN
    SELECT * INTO v_request FROM public.social_message_requests
    WHERE conversation_id = v_conversation_id;
    IF FOUND THEN
      IF v_request.status = 'pending' OR v_request.status = 'declined' THEN
        RETURN false;
      END IF;
      IF v_request.status = 'accepted' THEN RETURN true; END IF;
    END IF;
  END IF;

  SELECT COALESCE(profile.is_private, false)
    INTO v_private
  FROM public.profiles profile
  WHERE profile.id = p_receiver_id;
  SELECT settings.who_can_message
    INTO v_policy
  FROM public.user_settings settings
  WHERE settings.user_id = p_receiver_id;
  v_policy := CASE WHEN v_private THEN 'followers' ELSE COALESCE(v_policy, 'everyone') END;

  IF v_policy = 'everyone' THEN RETURN true; END IF;
  IF v_policy = 'followers' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = p_caller_id
        AND following_id = p_receiver_id
    );
  END IF;
  IF v_policy = 'following' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = p_receiver_id
        AND following_id = p_caller_id
    );
  END IF;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_start_social_call(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_start_social_call(uuid, uuid)
  TO authenticated;

-- Repair eligible unread messages already delivered in legacy threads.
WITH eligible_incoming AS (
  SELECT DISTINCT ON (message.conversation_id)
    message.conversation_id,
    message.sender_id AS requester_id,
    message.receiver_id AS recipient_id
  FROM public.messages message
  JOIN public.profiles profile ON profile.id = message.receiver_id
  LEFT JOIN public.user_settings settings ON settings.user_id = message.receiver_id
  WHERE message.conversation_id IS NOT NULL
    AND message.sender_id IS NOT NULL
    AND message.receiver_id IS NOT NULL
    AND message.sender_id <> message.receiver_id
    AND COALESCE(message.is_deleted, false) = false
    AND COALESCE(message.is_read, false) = false
    AND COALESCE(message.is_system_message, false) = false
    AND NOT EXISTS (
      SELECT 1 FROM public.social_message_requests request
      WHERE request.conversation_id = message.conversation_id
    )
    AND (
      (
        (profile.is_private IS TRUE OR COALESCE(settings.who_can_message, 'everyone') = 'followers')
        AND NOT EXISTS (
          SELECT 1 FROM public.follows
          WHERE follower_id = message.sender_id
            AND following_id = message.receiver_id
        )
      )
      OR (
        profile.is_private IS NOT TRUE
        AND COALESCE(settings.who_can_message, 'everyone') = 'following'
        AND NOT EXISTS (
          SELECT 1 FROM public.follows
          WHERE follower_id = message.receiver_id
            AND following_id = message.sender_id
        )
      )
    )
  ORDER BY message.conversation_id, message.created_at DESC, message.id DESC
)
INSERT INTO public.social_message_requests (
  conversation_id, requester_id, recipient_id, status
)
SELECT conversation_id, requester_id, recipient_id, 'pending'
FROM eligible_incoming
ON CONFLICT (conversation_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
