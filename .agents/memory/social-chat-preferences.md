---
name: Social Chat preferences
description: Distinguish participant-private chat options from settings shared by both conversation members.
---

Social Chat stores private controls and secret-lock material in each participant's conversation preference row. Auto-delete and capture protection are shared conversation settings so both participants follow the same policy. The participant who enables capture protection owns its off-switch.

**Why:** Auto-delete must not diverge between participants, and the user explicitly requires chat capture protection enabled by either participant to apply on both devices.

**How to apply:** Keep unrelated controls participant-scoped. Persist shared policy on the conversation row, deliver it through realtime, and enforce any owner-only switch behavior in a database trigger rather than relying on UI state alone.

Settings-level message access, read receipts, daily app usage/limits, and notification categories are user-scoped Supabase preferences. In “Only People You Follow” mode, people the recipient follows can message directly; other senders go to Requests, including when a conversation already exists. Read-receipt enforcement must not block View Once/after-view open tracking. Notification categories filter in-app events and message/call pushes; unrelated device-local preferences stay local.

**Why:** The user explicitly requested these settings be persisted and enforced across the backend, not just stored on one device.

**How to apply:** Keep these controls user-scoped, enforce message access and read receipts at the database boundary, and suppress pushes before delivery. Preserve the distinction between incoming-message access and shared conversation controls.

Private accounts use Followers message routing: approved followers enter the primary inbox, while non-follower conversations require acceptance in Message Requests. Existing conversation history must not bypass the current routing rule. Unaccepted requests must not expose read/open receipts or permit audio/video calls. Everyone remains direct.

**Why:** The user explicitly requested private-account routing, chose Requests for non-followers even in “Only People You Follow” mode, and required pending-request privacy while preserving ordinary read-receipt behavior elsewhere.

**How to apply:** Keep private-account and DM preferences synchronized, enforce acceptance server-side, backfill eligible unread legacy messages to Requests, and restore ordinary receipt preferences only after acceptance.