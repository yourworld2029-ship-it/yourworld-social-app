-- Trigger functions must be callable by PostgreSQL triggers, not through RPC.
REVOKE ALL ON FUNCTION public.sync_private_account_dm_policy()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_private_account_dm_policy()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.route_social_dm_request()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_pending_dm_request_receipts()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
