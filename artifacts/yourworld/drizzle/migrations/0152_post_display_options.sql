-- Restore post display settings used by the profile post options menu.
-- Existing posts keep their current behavior with false defaults.
BEGIN;

ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS hide_like_count boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS hide_share_count boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS comments_off boolean NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';

COMMIT;
