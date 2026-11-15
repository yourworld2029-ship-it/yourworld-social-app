import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type FollowCounts = {
  followers: number | null;
  following: number | null;
  unavailable: boolean;
  error: string | null;
};

export type FollowUser = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  createdAt: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRealUserId = (id: string) => UUID.test(id);

const EMPTY_COUNTS: FollowCounts = {
  followers: null,
  following: null,
  unavailable: false,
  error: null,
};
const FOLLOW_COUNT_CHANGE_EVENT = "yourworld:follow-count-change";

type FollowCountChange = {
  followers?: number;
  following?: number;
  followersDelta?: number;
  followingDelta?: number;
};

export function applyFollowCountChange(
  current: FollowCounts,
  change: FollowCountChange,
): FollowCounts {
  const apply = (
    value: number | null,
    exact: number | undefined,
    delta: number | undefined,
  ) => {
    if (typeof exact === "number" && Number.isFinite(exact)) {
      return Math.max(0, Math.trunc(exact));
    }
    if (value !== null && typeof delta === "number" && Number.isFinite(delta)) {
      return Math.max(0, value + Math.trunc(delta));
    }
    return value;
  };

  return {
    ...current,
    followers: apply(current.followers, change.followers, change.followersDelta),
    following: apply(current.following, change.following, change.followingDelta),
  };
}

export function announceFollowCountChange(
  userId: string,
  change: FollowCountChange,
) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(FOLLOW_COUNT_CHANGE_EVENT, { detail: { userId, change } }),
  );
}

/** Ids the signed-in user currently follows. */
export async function fetchMyFollowing(): Promise<string[]> {
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user.id;
  if (!uid) return [];
  const { data, error } = await (supabase as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: string) => PromiseLike<{
          data: Array<{ following_id: string }> | null;
          error: { message: string } | null;
        }>;
      };
    };
  }).from("follows").select("following_id").eq("follower_id", uid);
  if (error) throw error;
  return (data ?? []).map((row) => row.following_id);
}

/** Read whether the current user (or an explicitly supplied user) follows a target. */
export async function fetchIsFollowing(targetId: string, followerId?: string | null): Promise<boolean> {
  const { data: s } = await supabase.auth.getSession();
  const uid = followerId ?? s.session?.user.id;
  if (!uid || !isRealUserId(targetId) || uid === targetId) return false;

  const { data, error } = await supabase
    .from("follows")
    .select("id")
    .eq("follower_id", uid)
    .eq("following_id", targetId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** Follow / unfollow a real user with an idempotent row mutation. */
export async function setFollow(targetId: string, on: boolean) {
  const { data: s } = await supabase.auth.getSession();
  const uid = s.session?.user.id;
  if (!uid) throw new Error("Sign in to follow people");
  if (uid === targetId) throw new Error("You can't follow yourself");
  if (!isRealUserId(targetId)) throw new Error("Invalid user");

  // Use the database's atomic follow operation: it avoids direct-table RLS
  // mismatches and keeps profile follow counters in sync with the relationship.
  const { data, error } = await supabase.rpc("set_follow", {
    _following_id: targetId,
    _on: on,
  });
  if (error) throw new Error(error.message || "Couldn't update follow");

  const result = data?.[0];
  if (!result) throw new Error("Follow update returned no result");

  const followers = Number(result.followers ?? 0);
  const following = Number(result.following_count ?? 0);
  announceFollowCountChange(targetId, { followers });
  announceFollowCountChange(uid, { following });
  return {
    following: Boolean(result.following),
    followers,
    following_count: following,
  };
}

export async function removeFollower(ownerId: string, followerId: string) {
  const { data: session } = await supabase.auth.getSession();
  if (!session.session?.user.id || session.session.user.id !== ownerId) {
    throw new Error("Only the account owner can remove a follower");
  }
  const { data, error } = await supabase
    .from("follows")
    .delete()
    .eq("follower_id", followerId)
    .eq("following_id", ownerId)
    .select("id");
  if (error) throw error;
  return Boolean(data?.length);
}

/** Live follower / following counts for a user, kept fresh via realtime. */
export function useFollowCounts(userId: string | null) {
  const [data, setData] = useState<FollowCounts>(EMPTY_COUNTS);
  const requestGeneration = useRef(0);

  const reload = useCallback(async () => {
    const generation = ++requestGeneration.current;
    if (!userId || !isRealUserId(userId)) {
      setData({ ...EMPTY_COUNTS, unavailable: Boolean(userId), error: userId ? "Invalid user id" : null });
      return;
    }
    setData((current) => ({ ...current, unavailable: false, error: null }));
    const { data: rows, error } = await (supabase as unknown as {
      rpc: (name: string, args: { ids: string[] }) => PromiseLike<{
        data: Array<{ id: string; followers: number; following: number }> | null;
        error: { message: string } | null;
      }>;
    }).rpc("get_follow_counts", { ids: [userId] });
    if (generation !== requestGeneration.current) return;
    if (error) {
      setData((current) => ({ ...current, unavailable: false, error: error.message }));
      return;
    }
    const row = rows?.[0];
    setData({
      followers: Number(row?.followers ?? 0),
      following: Number(row?.following ?? 0),
      unavailable: false,
      error: null,
    });
  }, [userId]);

  useEffect(() => {
    setData(EMPTY_COUNTS);
    void reload();
    const onCountChange = (event: Event) => {
      const detail = (event as CustomEvent<{
        userId?: string;
        change?: FollowCountChange;
      }>).detail;
      if (!userId || detail?.userId !== userId || !detail.change) return;
      setData((current) => applyFollowCountChange(current, detail.change!));
    };
    window.addEventListener(FOLLOW_COUNT_CHANGE_EVENT, onCountChange);
    const channel = supabase
      .channel(`follow-counts-${userId ?? "none"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "follows" }, () => void reload())
      .subscribe();
    return () => {
      window.removeEventListener(FOLLOW_COUNT_CHANGE_EVENT, onCountChange);
      void supabase.removeChannel(channel);
    };
  }, [userId, reload]);

  return { ...data, reload };
}

/** People who follow `userId`, or people `userId` follows. */
export function useFollowList(
  userId: string | null,
  kind: "followers" | "following",
  open: boolean,
  reloadKey = 0,
) {
  const [users, setUsers] = useState<FollowUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !userId || !isRealUserId(userId)) {
      setUsers([]);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      const { data: rows, error: rowsError } = await (supabase as unknown as {
        rpc: (name: string, args: { _user_id: string; _kind: string; _limit: number }) => PromiseLike<{
          data: Array<{ id: string; created_at?: string | null }> | null;
          error: { message: string } | null;
        }>;
      }).rpc("list_follows", { _user_id: userId, _kind: kind, _limit: 500 });
      if (rowsError) throw rowsError;
      const orderedRows = rows ?? [];
      const ids = orderedRows.map((row) => row.id);
      if (!ids.length) {
        if (!cancelled) {
          setUsers([]);
          setLoading(false);
        }
        return;
      }
      const { data: profiles, error: profileError } = await supabase.rpc("get_public_profiles", { ids });
      if (profileError) throw profileError;
      const profileById = new Map(((profiles ?? []) as Array<{
        id: string;
        username?: string | null;
        display_name?: string | null;
        avatar_url?: string | null;
      }>).map((profile) => [profile.id, profile]));
      const next = orderedRows.flatMap((row) => {
        const profile = profileById.get(row.id);
        return profile
          ? [{
              id: profile.id,
              username: profile.username ?? "user",
              display_name: profile.display_name ?? profile.username ?? "YourWorld user",
              avatar_url: profile.avatar_url ?? null,
              createdAt: row.created_at ?? null,
            }]
          : [];
      });
      if (!cancelled) {
        setUsers(next);
        setLoading(false);
      }
    })().catch((cause: unknown) => {
      if (!cancelled) {
        setUsers([]);
        setLoading(false);
        setError(cause instanceof Error ? cause.message : "Couldn't load follows");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId, kind, open, reloadKey]);

  return { users, loading, error };
}
