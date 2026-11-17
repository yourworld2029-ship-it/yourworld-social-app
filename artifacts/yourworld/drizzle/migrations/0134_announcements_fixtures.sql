BEGIN;

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 180),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 12000),
  media_url text,
  media_type text CHECK (media_type IS NULL OR media_type IN ('image', 'video')),
  category text NOT NULL DEFAULT 'announcement'
    CHECK (category IN ('announcement', 'fixture', 'app_update')),
  starts_at timestamptz,
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcements_media_pair_check
    CHECK ((media_url IS NULL AND media_type IS NULL) OR (media_url IS NOT NULL AND media_type IS NOT NULL)),
  CONSTRAINT announcements_expiry_after_start_check
    CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS announcements_active_created_idx
  ON public.announcements (created_at DESC)
  WHERE is_active = true;
CREATE INDEX IF NOT EXISTS announcements_active_start_idx
  ON public.announcements (starts_at ASC NULLS LAST)
  WHERE is_active = true;

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.announcements TO anon, authenticated;
GRANT ALL ON TABLE public.announcements TO service_role;

DROP POLICY IF EXISTS announcements_public_active_read ON public.announcements;
CREATE POLICY announcements_public_active_read
  ON public.announcements
  FOR SELECT
  TO anon, authenticated
  USING (is_active AND (expires_at IS NULL OR expires_at > now()));

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'announcement-media',
  'announcement-media',
  true,
  524288000,
  ARRAY['image/*', 'video/*']::text[]
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS announcement_media_public_read ON storage.objects;
CREATE POLICY announcement_media_public_read
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'announcement-media');

DROP POLICY IF EXISTS announcement_media_admin_insert ON storage.objects;
CREATE POLICY announcement_media_admin_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'announcement-media'
    AND (
      lower(coalesce(auth.jwt() ->> 'email', '')) = 'yourworld2029@gmail.com'
      OR EXISTS (
        SELECT 1
        FROM public.user_roles AS user_role
        WHERE user_role.user_id = auth.uid()
          AND user_role.role = 'admin'
      )
    )
  );

COMMIT;
