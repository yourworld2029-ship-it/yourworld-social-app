import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { dmThreadId, resolveMediaUrl, type DbPost } from "@/lib/social-data";
import { fetchIsFollowing, isRealUserId, useFollowCounts } from "@/lib/follow-data";
import { countProfileMediaRows, fetchCompleteProfilePosts, fetchProfilePostsPage } from "@/lib/profile-posts";
import { isPostDeleted } from "@/lib/post-deletion";
import { historyBackOr } from "@/lib/navigation";
import { canViewConnections } from "@/lib/connections-policy";
import { useYw } from "@/lib/yw-store";
import { useAuth, useResumeAuthAction } from "@/lib/auth-store";
import { getOrCreateSportsProfile } from "@/components/yw/SportsProfile";
import { ProfileTemplate } from "@/components/yw/ProfileTemplate";

const PUBLIC_PROFILE_MEDIA_PAGE_SIZE = 12;

export const Route = createFileRoute("/u/$userId")({
  head: () => ({
    meta: [
      { title: "Creator Profile — YourWorld" },
      {
        name: "description",
        content:
          "View a YourWorld creator profile: their posts, reels, long videos, followers and following.",
      },
      { property: "og:title", content: "Creator Profile — YourWorld" },
      {
        property: "og:description",
        content: "Posts, reels and videos from a YourWorld creator.",
      },
      { property: "og:type", content: "profile" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PublicProfilePage,
});

type PublicProfile = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  category: string;
  normal_categories: string[];
  location: string;
  website: string;
  avatar_url: string | null;
  cover_url: string | null;
  is_verified: boolean;
  verification_requested: boolean;
  is_private: boolean;
};

function PublicProfilePage() {
  const { userId: routeParam } = Route.useParams();
  const search = Route.useSearch() as Record<string, unknown>;
  const selectedTab =
    search.tab === "reels" || search.tab === "live" || search.tab === "videos"
      ? search.tab
      : undefined;
  const selectedReplayId =
    typeof search.replay === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(search.replay)
      ? search.replay
      : undefined;
  const userId = normalizeProfileRouteParam(routeParam);
  const navigate = useNavigate();
  const { user: authUser, requestAuthAction } = useAuth();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [avatarSrc, setAvatarSrc] = useState<string | null>(null);
  const [posts, setPosts] = useState<DbPost[]>([]);
  const [postCount, setPostCount] = useState<number | null>(null);
  const [hasMoreMedia, setHasMoreMedia] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [listTab, setListTab] = useState<"followers" | "following">("followers");
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(null);
  const [privacyCheckFailed, setPrivacyCheckFailed] = useState(false);
  const [viewerFollowsProfile, setViewerFollowsProfile] = useState(false);
  const [profileFollowsViewer, setProfileFollowsViewer] = useState(false);
  const [followRelationshipLoaded, setFollowRelationshipLoaded] = useState(false);

  const counts = useFollowCounts(resolvedUserId);
  const { following, toggleFollow } = useYw();
  const me = authUser?.id ?? null;
  const isOwnProfile = Boolean(me && resolvedUserId && me === resolvedUserId);
  const loadRequestRef = useRef(0);
  const mediaLoadInFlightRef = useRef(false);

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setMediaLoading(true);
    setLoadError(null);
    setMediaError(null);
    setProfile(null);
    setPosts([]);
    setPostCount(null);
    setHasMoreMedia(false);
    mediaLoadInFlightRef.current = false;
    setAvatarSrc(null);
    setResolvedUserId(null);
    setPrivacyCheckFailed(false);
    setViewerFollowsProfile(false);
    setProfileFollowsViewer(false);
    setFollowRelationshipLoaded(false);

    try {
      const targetId = await resolvePublicProfileId(userId);
      if (!targetId) throw new Error("PROFILE_NOT_FOUND");

      const [profileResult, privacyResult] = await Promise.all([
        supabase.rpc("get_public_profiles", { ids: [targetId] }),
        supabase.from("profiles").select("is_private").eq("id", targetId).maybeSingle(),
      ]);
      if (profileResult.error) throw profileResult.error;
      const privacyCheckFailed = Boolean(privacyResult.error || !privacyResult.data);
      if (privacyResult.error) {
        console.error("[PublicProfilePage] unable to check connection privacy", privacyResult.error);
      }

      const row = (profileResult.data ?? [])[0] as
        | {
            id: string;
            username: string | null;
            display_name: string | null;
            avatar_url: string | null;
            bio?: string | null;
            category?: string | null;
            normal_categories?: string[] | null;
            is_verified?: boolean | null;
          }
        | undefined;
      if (!row) throw new Error("PROFILE_NOT_FOUND");

      const next: PublicProfile = {
        id: targetId,
        username: row.username ?? `user${targetId.slice(0, 4)}`,
        display_name: row.display_name ?? row.username ?? "YourWorld user",
        bio: row.bio ?? "",
        category: row?.category ?? "",
        normal_categories: Array.isArray(row?.normal_categories) ? row.normal_categories : [],
        location: "",
        website: "",
        avatar_url: row.avatar_url ?? null,
        cover_url: null,
        is_verified: row?.is_verified === true,
        verification_requested: false,
        // Fail closed if privacy metadata cannot be read.
        is_private: privacyCheckFailed || privacyResult.data?.is_private === true,
      };

      let viewerFollows = false;
      let profileFollows = false;
      if (me && me !== targetId) {
        try {
          [viewerFollows, profileFollows] = await Promise.all([
            fetchIsFollowing(targetId, me),
            fetchIsFollowing(me, targetId),
          ]);
        } catch (cause) {
          console.warn("[PublicProfilePage] unable to load follow relationships", cause);
        }
      }
      if (requestId !== loadRequestRef.current) return;
      setViewerFollowsProfile(viewerFollows);
      setProfileFollowsViewer(profileFollows);
      setFollowRelationshipLoaded(true);
      setPrivacyCheckFailed(privacyCheckFailed);
      setResolvedUserId(targetId);
      setProfile(next);
      setAvatarSrc(null);
      setLoading(false);
      if (next.avatar_url) {
        void resolveMediaUrl(next.avatar_url, "avatars")
          .then((resolved) => {
            if (requestId === loadRequestRef.current) {
              setAvatarSrc(resolved || next.avatar_url);
            }
          })
          .catch(() => {
            if (requestId === loadRequestRef.current) {
              // A missing private avatar must not hide the public profile shell.
              setAvatarSrc(next.avatar_url);
            }
          });
      }

      const privateMediaLocked =
        next.is_private && targetId !== me && !viewerFollows;
      if (privateMediaLocked) {
        setPosts([]);
        setHasMoreMedia(false);
        setMediaLoading(false);
        return;
      }

      try {
        const firstPage = await fetchCompleteProfilePosts(targetId);
        if (requestId !== loadRequestRef.current) return;
        setPosts(firstPage);
        setHasMoreMedia(false);
        setPostCount(countProfileMediaRows(firstPage));
      } catch (error) {
        if (requestId !== loadRequestRef.current) return;
        console.error("[PublicProfilePage] unable to load profile media", error);
        setMediaError("Posts are temporarily unavailable.");
      } finally {
        if (requestId === loadRequestRef.current) setMediaLoading(false);
      }
    } catch (error) {
      if (requestId !== loadRequestRef.current) return;
      console.error("[PublicProfilePage] unable to load profile", error);
      setLoadError(error instanceof Error && error.message === "PROFILE_NOT_FOUND"
        ? "This profile could not be found."
        : "This profile could not be loaded.");
      setMediaLoading(false);
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [me, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMoreMedia = useCallback(async () => {
    if (
      !resolvedUserId ||
      (profile?.is_private && !isOwnProfile && !viewerFollowsProfile) ||
      !hasMoreMedia ||
      mediaLoading ||
      mediaLoadInFlightRef.current
    ) {
      return;
    }

    const requestId = loadRequestRef.current;
    const offset = posts.length;
    mediaLoadInFlightRef.current = true;
    setMediaLoading(true);
    setMediaError(null);
    try {
      const nextPage = await fetchPublicPostsPage(resolvedUserId, offset);
      if (requestId !== loadRequestRef.current) return;
      setPosts((current) => [
        ...current,
        ...nextPage.slice(0, PUBLIC_PROFILE_MEDIA_PAGE_SIZE),
      ]);
      setHasMoreMedia(nextPage.length > PUBLIC_PROFILE_MEDIA_PAGE_SIZE);
    } catch (error) {
      if (requestId !== loadRequestRef.current) return;
      console.error("[PublicProfilePage] unable to load more profile media", error);
      setMediaError("More posts are temporarily unavailable.");
    } finally {
      if (requestId === loadRequestRef.current) {
        mediaLoadInFlightRef.current = false;
        setMediaLoading(false);
      }
    }
  }, [
    hasMoreMedia,
    isOwnProfile,
    mediaLoading,
    posts.length,
    profile?.is_private,
    resolvedUserId,
    viewerFollowsProfile,
  ]);

  const refreshPostCount = useCallback(() => {
    if (!resolvedUserId) return;
    const requestId = loadRequestRef.current;
    void fetchCompleteProfilePosts(resolvedUserId)
      .then((nextPosts) => {
        if (requestId === loadRequestRef.current) {
          const active = nextPosts.filter((post) => !isPostDeleted(post.id));
          setPosts(active);
          setPostCount(countProfileMediaRows(active));
        }
      })
      .catch((error) => {
        console.warn("[PublicProfilePage] exact media count refresh unavailable", error);
      });
  }, [resolvedUserId]);

  useEffect(() => {
    if (!isOwnProfile) return;
    void navigate({ to: "/profile", replace: true });
  }, [isOwnProfile, navigate]);

  const grid = useMemo(
    () =>
      posts.filter(
        (post) =>
          post.kind === "video" ||
          (post.kind !== "reel" && post.media_type?.startsWith("video")),
      ),
    [posts],
  );
  const reels = useMemo(() => posts.filter((post) => post.kind === "reel"), [posts]);
  const sportsProfile = useMemo(
    () =>
      profile
        ? getOrCreateSportsProfile({
            ...profile,
            username: profile.username,
            displayName: profile.display_name,
          })
        : null,
    [profile],
  );
  const isVerifiedSports = Boolean(sportsProfile?.verified);

  const onFollow = async () => {
    if (isOwnProfile) return;
    if (!authUser) {
      if (resolvedUserId) {
        requestAuthAction({ type: "follow-user", targetId: resolvedUserId });
      }
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      if (!resolvedUserId) return;
      const wasFollowing = viewerFollowsProfile;
      const changed = await toggleFollow(resolvedUserId);
      if (!changed) return;
      setViewerFollowsProfile(!wasFollowing);
      void counts.reload();
      if (profile?.is_private && wasFollowing) {
        setPosts([]);
        setHasMoreMedia(false);
        setMediaLoading(false);
      } else if (profile?.is_private && !wasFollowing) {
        const requestId = loadRequestRef.current;
        setMediaLoading(true);
        setMediaError(null);
        void fetchCompleteProfilePosts(resolvedUserId)
          .then((nextPosts) => {
            if (requestId !== loadRequestRef.current) return;
            setPosts(nextPosts);
            setPostCount(countProfileMediaRows(nextPosts));
            setHasMoreMedia(false);
          })
          .catch((error) => {
            if (requestId !== loadRequestRef.current) return;
            console.error("[PublicProfilePage] unable to load followed private profile media", error);
            setMediaError("Posts are temporarily unavailable.");
          })
          .finally(() => {
            if (requestId === loadRequestRef.current) setMediaLoading(false);
          });
      }
      toast.success(wasFollowing ? "Unfollowed" : `Following @${profile?.username}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update follow");
    } finally {
      setBusy(false);
    }
  };

  const onMessage = () => {
    if (!resolvedUserId || isOwnProfile) return;
    if (!authUser) {
      requestAuthAction({
        type: "profile-message",
        targetId: resolvedUserId,
      });
      return;
    }
    void navigate({
      to: "/chat/$threadId",
      params: { threadId: dmThreadId(authUser.id, resolvedUserId) },
    });
  };

  useResumeAuthAction("follow-user", resolvedUserId, () => onFollow());
  useResumeAuthAction("follow-user", "*", (action) => {
    void toggleFollow(action.targetId);
  });
  useResumeAuthAction("profile-message", resolvedUserId, () => {
    if (!authUser || !resolvedUserId) return;
    void navigate({
      to: "/chat/$threadId",
      params: { threadId: dmThreadId(authUser.id, resolvedUserId) },
    });
  });

  const openViewer = (post: DbPost) => {
    const id = typeof post.id === "string" ? post.id.trim() : "";
    if (!id) {
      toast.error("This media is unavailable.");
      return;
    }
    void navigate({
      to: "/reels",
      search: {
        reelId: undefined,
        userId: post.user_id,
        initialVideoId: id,
        returnTo: "public",
      },
    });
  };

  const onBack = () => historyBackOr(() => void navigate({ to: "/" }));
  const privateMediaLocked =
    profile?.is_private === true &&
    !isOwnProfile &&
    !viewerFollowsProfile;
  const privateMediaMessage =
    "This account is private. Follow to see their photos and videos.";
  const connectionAccessAllowed = canViewConnections({
    isPrivate: profile?.is_private === true,
    isOwner: isOwnProfile,
    approvedFollower: viewerFollowsProfile,
  });
  const connectionAccessMessage = privacyCheckFailed
    ? "This account’s privacy could not be checked. Its connections are hidden for now."
    : !followRelationshipLoaded && profile?.is_private
      ? "Checking account privacy…"
      : "This account is private. Follow to see their connections.";

  if (loading) {
    return <PublicProfileLoading onBack={onBack} />;
  }

  if (!profile || !resolvedUserId) {
    return (
      <PublicProfileError
        message={loadError ?? "This profile could not be loaded."}
        onBack={onBack}
        onRetry={() => void load()}
      />
    );
  }

  return (
    <ProfileTemplate
      profile={profile}
      avatarSrc={avatarSrc}
      coverSrc={null}
      userId={resolvedUserId}
      posts={posts}
      grid={grid}
      reels={reels}
      totalPostCount={postCount}
      mediaLoading={mediaLoading}
      hasMoreMedia={hasMoreMedia}
      onLoadMoreMedia={loadMoreMedia}
      counts={counts}
      sportsProfile={sportsProfile}
      isVerifiedSports={isVerifiedSports}
      isOwner={false}
      following={Boolean(following[resolvedUserId])}
      followsViewer={profileFollowsViewer}
      privateAccount={profile.is_private}
      canViewConnections={connectionAccessAllowed}
      connectionsLockedMessage={connectionAccessMessage}
      followBusy={busy}
      onFollowersClick={() => {
        setListTab("followers");
        setListOpen(true);
      }}
      onFollowingClick={() => {
        setListTab("following");
        setListOpen(true);
      }}
      listOpen={listOpen}
      listTab={listTab}
      onListOpenChange={setListOpen}
      onListTabChange={setListTab}
      onFollow={onFollow}
      onMessage={onMessage}
      onBack={onBack}
      onOpen={openViewer}
      onPostDeleted={refreshPostCount}
      emptyVideos={privateMediaLocked
        ? privateMediaMessage
        : mediaError ?? (mediaLoading ? "Loading posts…" : "No posts yet.")}
      emptyReels={privateMediaLocked
        ? privateMediaMessage
        : mediaError ?? (mediaLoading ? "Loading reels…" : "No posts yet.")}
      selectedTab={selectedTab}
      selectedReplayId={selectedReplayId}
      onTabChange={(tab) => {
        void navigate({
          to: "/u/$userId",
          params: { userId: routeParam },
          search: { tab, replay: selectedReplayId },
          replace: true,
        });
      }}
    />
  );
}

function normalizeProfileRouteParam(value: string) {
  try {
    return decodeURIComponent(value).trim().replace(/^@+/, "");
  } catch {
    return value.trim().replace(/^@+/, "");
  }
}

async function resolvePublicProfileId(routeParam: string) {
  if (!routeParam) return null;
  if (isRealUserId(routeParam)) return routeParam;

  const { data, error } = await supabase.rpc("search_profiles", { search: routeParam });
  if (error) throw error;
  const rows = (data ?? []) as Array<{ id: string; username: string | null }>;
  const exact = rows.find(
    (row) => typeof row.username === "string" && row.username.toLowerCase() === routeParam.toLowerCase(),
  );
  return exact?.id ?? rows[0]?.id ?? null;
}

async function fetchPublicPostsPage(targetId: string, offset: number) {
  return fetchProfilePostsPage(
    targetId,
    offset,
    PUBLIC_PROFILE_MEDIA_PAGE_SIZE + 1,
  );
}

function PublicProfileLoading({ onBack }: { onBack: () => void }) {
  return (
    <main className="min-h-[100dvh] bg-background px-4 pb-8">
      <header className="flex items-center gap-3 border-b border-border py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          data-testid="button-profile-back"
          className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-white/[0.04]"
        >
          ←
        </button>
        <span className="text-sm font-semibold">Loading profile…</span>
      </header>
      <section className="mx-auto max-w-4xl animate-pulse pt-8">
        <div className="flex items-center gap-4">
          <div className="h-24 w-24 rounded-full bg-secondary" />
          <div className="space-y-3">
            <div className="h-5 w-40 rounded bg-secondary" />
            <div className="h-3 w-28 rounded bg-secondary" />
          </div>
        </div>
        <div className="mt-6 h-12 rounded-xl bg-secondary" />
        <div className="mt-6 grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((item) => (
            <div key={item} className="aspect-square rounded-lg bg-secondary" />
          ))}
        </div>
      </section>
    </main>
  );
}

function PublicProfileError({
  message,
  onBack,
  onRetry,
}: {
  message: string;
  onBack: () => void;
  onRetry: () => void;
}) {
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-background px-6 text-center">
      <div>
        <button
          type="button"
          onClick={onBack}
          data-testid="button-profile-back"
          className="mb-6 rounded-full border border-white/10 bg-white/[0.05] px-4 py-2 text-sm"
        >
          ← Back
        </button>
        <p data-testid="status-profile-error" className="text-sm text-muted-foreground">{message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded-full bg-foreground px-5 py-2 text-xs font-semibold text-background"
        >
          Try again
        </button>
      </div>
    </main>
  );
}