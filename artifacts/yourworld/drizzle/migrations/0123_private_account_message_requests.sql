-- Route non-follower messages from private/follower-only accounts into an
-- approval queue, without changing ordinary read-receipt behavior.

ALTER TABLE public.user_settings
  DROP CONSTRAINT IF EXISTS user_settings_who_can_message_check;
ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_who_can_message_check
  CHECK (who_can_message IN ('everyone', 'followers', 'following'));

CREATE TABLE IF NOT EXISTS public.social_message_requests (
  conversation_id uuid PRIMARY KEY
    REFERENCES public.conversations(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  CONSTRAINT social_message_requests_distinct_users
    CHECK (requester_id <> recipient_id)
);

CREATE INDEX IF NOT EXISTS social_message_requests_recipient_pending_idx
  ON public.social_message_requests (recipient_id, created_at DESC)
  WHERE status = 'pending';

ALTER TABLE public.social_message_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS social_message_requests_participants_read
  ON public.social_message_requests;
CREATE POLICY social_message_requests_participants_read
  ON public.social_message_requests FOR SELECT TO authenticated
  USING (
    (requester_id = auth.uid() OR recipient_id = auth.uid())
    AND NOT public.is_social_blocked(requester_id, recipient_id)
  );
REVOKE ALL ON public.social_message_requests FROM anon, authenticated;
GRANT SELECT ON public.social_message_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_private_account_dm_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_private IS TRUE THEN
    INSERT INTO public.user_settings (user_id, who_can_message)
    VALUES (NEW.id, 'followers')
    ON CONFLICT (user_id) DO UPDATE
      SET who_can_message = 'followers',
          updated_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_private_account_dm_policy ON public.profiles;
CREATE TRIGGER sync_private_account_dm_policy
  AFTER INSERT OR UPDATE OF is_private ON public.profiles
  FOR EACH ROW
  WHEN (NEW.is_private IS TRUE)
  EXECUTE FUNCTION public.sync_private_account_dm_policy();

UPDATE public.user_settings settings
SET who_can_message = 'followers',
    updated_at = now()
FROM public.profiles profile
WHERE profile.id = settings.user_id
  AND profile.is_private IS TRUE
  AND settings.who_can_message <> 'followers';

CREATE OR REPLACE FUNCTION public.enforce_private_account_dm_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = NEW.user_id AND is_private IS TRUE
  ) THEN
    NEW.who_can_message := 'followers';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_private_account_dm_policy ON public.user_settings;
CREATE TRIGGER enforce_private_account_dm_policy
  BEFORE INSERT OR UPDATE OF who_can_message ON public.user_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_private_account_dm_policy();

-- Keep the existing settings RPC contract and validation, adding only the
-- Followers choice. The row trigger above makes private accounts authoritative.
CREATE OR REPLACE FUNCTION public.save_my_user_settings(p_patch jsonb)
RETURNS public.user_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row public.user_settings;
  v_item record;
  v_limit integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'Settings patch must be an object';
  END IF;

  IF p_patch ? 'who_can_message'
     AND (jsonb_typeof(p_patch->'who_can_message') <> 'string'
       OR p_patch->>'who_can_message' NOT IN ('everyone', 'followers', 'following')) THEN
    RAISE EXCEPTION 'Invalid message permission';
  END IF;
  IF p_patch ? 'read_receipts_enabled'
     AND jsonb_typeof(p_patch->'read_receipts_enabled') <> 'boolean' THEN
    RAISE EXCEPTION 'Invalid read receipts preference';
  END IF;
  IF p_patch ? 'daily_limit_minutes' THEN
    IF jsonb_typeof(p_patch->'daily_limit_minutes') = 'null' THEN
      v_limit := NULL;
    ELSIF jsonb_typeof(p_patch->'daily_limit_minutes') = 'number' THEN
      v_limit := (p_patch->>'daily_limit_minutes')::integer;
      IF v_limit NOT IN (30, 60, 120) THEN
        RAISE EXCEPTION 'Invalid daily limit';
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid daily limit';
    END IF;
  END IF;
  IF p_patch ? 'notification_preferences' THEN
    IF jsonb_typeof(p_patch->'notification_preferences') <> 'object' THEN
      RAISE EXCEPTION 'Notification preferences must be an object';
    END IF;
    FOR v_item IN
      SELECT key, value FROM jsonb_each(p_patch->'notification_preferences')
    LOOP
      IF v_item.key NOT IN
           ('likes', 'comments', 'followers', 'messages', 'calls', 'monetization', 'system')
         OR jsonb_typeof(v_item.value) <> 'boolean' THEN
        RAISE EXCEPTION 'Invalid notification preference';
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.user_settings (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.user_settings
  SET who_can_message = CASE
        WHEN p_patch ? 'who_can_message' THEN p_patch->>'who_can_message'
        ELSE who_can_message
      END,
      read_receipts_enabled = CASE
        WHEN p_patch ? 'read_receipts_enabled'
          THEN (p_patch->>'read_receipts_enabled')::boolean
        ELSE read_receipts_enabled
      END,
      daily_limit_minutes = CASE
        WHEN p_patch ? 'daily_limit_minutes' THEN v_limit::smallint
        ELSE daily_limit_minutes
      END,
      notification_preferences = CASE
        WHEN p_patch ? 'notification_preferences'
          THEN notification_preferences || (p_patch->'notification_preferences')
        ELSE notification_preferences
      END,
      updated_at = now()
  WHERE user_id = v_user_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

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
  v_policy text;
  v_private boolean := false;
  v_request public.social_message_requests;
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

  -- Existing conversations stay usable when privacy preferences change.
  IF EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.sender_id = p_sender_id
      AND m.receiver_id = p_receiver_id
      AND m.is_deleted = false
      AND (p_conversation_id IS NULL OR m.conversation_id = p_conversation_id)
  ) OR EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.sender_id = p_receiver_id
      AND m.receiver_id = p_sender_id
      AND m.is_deleted = false
      AND (p_conversation_id IS NULL OR m.conversation_id = p_conversation_id)
  ) THEN
    RETURN true;
  END IF;

  SELECT COALESCE(profile.is_private, false)
    INTO v_private
  FROM public.profiles profile
  WHERE profile.id = p_receiver_id;

  SELECT settings.who_can_message
    INTO v_policy
  FROM public.user_settings settings
  WHERE settings.user_id = p_receiver_id;
  v_policy := COALESCE(v_policy, 'everyone');

  IF v_private OR v_policy = 'followers' THEN
    -- Followers may enter directly; non-followers are allowed to send a
    -- request, which the insert trigger stores separately.
    RETURN true;
  END IF;

  IF v_policy = 'following' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = p_receiver_id
        AND following_id = p_sender_id
    );
  END IF;

  RETURN v_policy = 'everyone';
END;
$$;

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
BEGIN
  IF NEW.conversation_id IS NULL
     OR COALESCE(NEW.is_system_message, false)
     OR NEW.sender_id IS NULL
     OR NEW.receiver_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Serialize the first insert to prevent two simultaneous initial messages
  -- from creating duplicate request rows for one canonical conversation.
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

  -- Do not convert existing conversations into requests after a settings change.
  IF EXISTS (
    SELECT 1 FROM public.messages
    WHERE conversation_id = NEW.conversation_id
      AND is_deleted = false
  ) THEN
    RETURN NEW;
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

  IF v_policy = 'following' THEN
    IF EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = NEW.receiver_id
        AND following_id = NEW.sender_id
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'This person only accepts messages from people they follow';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = NEW.sender_id
      AND following_id = NEW.receiver_id
  ) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.social_message_requests (
    conversation_id, requester_id, recipient_id, status
  ) VALUES (
    NEW.conversation_id, NEW.sender_id, NEW.receiver_id, 'pending'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS route_social_dm_request ON public.messages;
CREATE TRIGGER route_social_dm_request
  BEFORE INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.route_social_dm_request();

DROP POLICY IF EXISTS messages_participants_read ON public.messages;
CREATE POLICY messages_participants_read
  ON public.messages FOR SELECT TO authenticated
  USING (
    (sender_id = auth.uid() OR receiver_id = auth.uid())
    AND NOT public.is_social_blocked(sender_id, receiver_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.social_message_requests request
      WHERE request.conversation_id = messages.conversation_id
        AND request.status <> 'accepted'
        AND request.requester_id = auth.uid()
        AND messages.sender_id <> auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.accept_social_message_request(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  UPDATE public.social_message_requests
  SET status = 'accepted',
      accepted_at = now(),
      updated_at = now()
  WHERE conversation_id = p_conversation_id
    AND recipient_id = auth.uid()
    AND status = 'pending';
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_social_message_request(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  UPDATE public.social_message_requests
  SET status = 'declined',
      updated_at = now()
  WHERE conversation_id = p_conversation_id
    AND recipient_id = auth.uid()
    AND status = 'pending';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_social_message_request(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decline_social_message_request(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_social_message_request(uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_social_message_request(uuid)
  TO authenticated;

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

  IF EXISTS (
    SELECT 1 FROM public.messages
    WHERE (v_conversation_id IS NULL OR conversation_id = v_conversation_id)
      AND is_deleted = false
      AND (
        (sender_id = p_caller_id AND receiver_id = p_receiver_id)
        OR (sender_id = p_receiver_id AND receiver_id = p_caller_id)
      )
  ) THEN
    RETURN true;
  END IF;

  SELECT COALESCE(profile.is_private, false)
    INTO v_private
  FROM public.profiles profile WHERE profile.id = p_receiver_id;
  SELECT settings.who_can_message
    INTO v_policy
  FROM public.user_settings settings WHERE settings.user_id = p_receiver_id;
  v_policy := CASE WHEN v_private THEN 'followers' ELSE COALESCE(v_policy, 'everyone') END;

  IF v_policy = 'everyone' THEN RETURN true; END IF;
  IF v_policy = 'followers' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.follows
      WHERE follower_id = p_caller_id AND following_id = p_receiver_id
    );
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = p_receiver_id AND following_id = p_caller_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_start_social_call(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_start_social_call(uuid, uuid)
  TO authenticated;

DROP POLICY IF EXISTS calls_caller_insert ON public.calls;
CREATE POLICY calls_caller_insert
  ON public.calls FOR INSERT TO authenticated
  WITH CHECK (
    caller_id = auth.uid()
    AND NOT public.users_blocked(caller_id, receiver_id)
    AND public.can_start_social_call(caller_id, receiver_id)
  );

-- Pending requests never emit read/open receipts. After acceptance, the
-- existing settings-controlled receipt logic applies unchanged.
CREATE OR REPLACE FUNCTION public.guard_pending_dm_request_receipts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() = OLD.receiver_id
     AND OLD.conversation_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.social_message_requests request
       WHERE request.conversation_id = OLD.conversation_id
         AND request.recipient_id = auth.uid()
         AND request.status <> 'accepted'
     ) THEN
    NEW.is_read := OLD.is_read;
    NEW.is_viewed := OLD.is_viewed;
    NEW.viewed_at := OLD.viewed_at;
    NEW.expires_at := OLD.expires_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zz_guard_pending_dm_request_receipts ON public.messages;
CREATE TRIGGER zz_guard_pending_dm_request_receipts
  BEFORE UPDATE OF is_read, is_viewed, viewed_at, expires_at
  ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_pending_dm_request_receipts();

CREATE OR REPLACE FUNCTION public.consume_social_view_once(_message_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR EXISTS (
    SELECT 1 FROM public.messages message
    JOIN public.social_message_requests request
      ON request.conversation_id = message.conversation_id
    WHERE message.id = _message_id
      AND message.receiver_id = auth.uid()
      AND request.status <> 'accepted'
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.messages
  SET is_viewed = true
  WHERE id = _message_id
    AND receiver_id = auth.uid()
    AND COALESCE(is_system_message, false) = false
    AND auto_delete_mode = 'after_view'
    AND COALESCE(metadata ->> 'view_once', 'false') = 'true'
    AND COALESCE(is_viewed, false) = false
    AND COALESCE(is_deleted, false) = false;
  RETURN FOUND;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'social_message_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.social_message_requests;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
