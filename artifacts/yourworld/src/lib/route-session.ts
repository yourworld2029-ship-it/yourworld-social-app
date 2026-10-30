import type { Session, User } from "@supabase/supabase-js";

type RouteAuth = {
  getSession: () => Promise<{
    data: { session: Session | null };
    error: unknown;
  }>;
  getUser: () => Promise<{
    data: { user: User | null };
    error: unknown;
  }>;
};

// This is a client-side rendering gate, not an authorization boundary.
// Supabase still validates every request through the existing RLS policies.
export async function resolveRouteSessionUser(
  auth: RouteAuth,
  now = Date.now(),
): Promise<User | null> {
  const { data, error } = await auth.getSession();
  if (error || !data.session) return null;
  const { session } = data;
  if (session.expires_at && session.expires_at * 1000 > now) {
    return session.user;
  }

  // Never treat an expired/unverifiable local session as a usable session.
  const verified = await auth.getUser();
  return verified.error ? null : verified.data.user;
}
