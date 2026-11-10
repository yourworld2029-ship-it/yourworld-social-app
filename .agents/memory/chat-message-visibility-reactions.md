---
name: Chat message visibility and reactions
description: Preserve per-user delete-for-me behavior and shared chat-message hearts without mutating message content.
---

Store message hiding as a user-owned record so a participant can remove any message from their own view without deleting the other participant's copy. Store each heart reaction separately by message and reacting user so either participant can see it and each can toggle their own reaction.

**Why:** A message-row delete affects both participants, while message metadata updates can overwrite unrelated chat state. A capped recent-message query cannot prove an older conversation has no visible messages; clearing its cached preview before the exhaustive per-conversation lookup finishes makes valid inbox previews disappear. The managed Supabase Realtime publication is not owned by feature migrations, so clients refresh shared reactions through a bounded chat-only poll instead of modifying that publication.

**How to apply:** Keep “delete for me” and “clear for everyone” separate. Inbox previews are also per-user views: filter hidden message IDs before choosing the latest preview, and never restore a cached preview after an exhaustive per-conversation query confirms no visible message remains. Preserve cached preview data while only a capped recent-message page has been checked or a definitive lookup is still pending/failed. When a legacy DM has no `conversation_id`, retry preview lookup by the authenticated sender/receiver pair and apply the same per-user hidden/deleted filters. Clear the affected preview cache on hide, and broadcast hide events only to sessions belonging to that same user. Use participant-checked RLS for hide/reaction tables and verify the app's Supabase project identity before applying schema changes remotely.
