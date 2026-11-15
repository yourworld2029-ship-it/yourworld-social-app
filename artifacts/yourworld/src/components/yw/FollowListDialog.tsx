import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Ban, MessageCircle, MoreVertical, Search, UserMinus, VolumeX, X } from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProfileAvatar } from "@/components/yw/ProfileAvatar";
import {
  announceFollowCountChange,
  removeFollower,
  useFollowList,
  type FollowCounts,
  type FollowUser,
} from "@/lib/follow-data";
import { sortFollowUsers, type FollowListSort } from "@/lib/connections-policy";
import { setUserBlock, dmThreadId } from "@/lib/social-data";
import { announceVideoCreatorMuted, muteVideoCreator } from "@/lib/video-context-actions";
import { useYw } from "@/lib/yw-store";
import { useAuth } from "@/lib/auth-store";
import { SportsIdentityMark } from "@/components/yw/SportsIdentityBadge";

export function FollowListDialog({
  open,
  onOpenChange,
  userId,
  tab,
  onTabChange,
  counts,
  canViewConnections,
  lockedMessage,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  userId: string | null;
  tab: "followers" | "following";
  onTabChange: (t: "followers" | "following") => void;
  counts: Pick<FollowCounts, "followers" | "following">;
  canViewConnections: boolean;
  lockedMessage?: string;
}) {
  const [value, setValue] = useState(tab);
  const [searchQuery, setSearchQuery] = useState("");
  const [sort, setSort] = useState<FollowListSort>("default");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => setValue(tab), [tab]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm p-0">
        <DialogHeader className="px-5 pt-5">
          <DialogTitle className="font-display">Connections</DialogTitle>
        </DialogHeader>
        <Tabs
          value={value}
          onValueChange={(next) => {
            const nextTab = next as "followers" | "following";
            setValue(nextTab);
            onTabChange(nextTab);
          }}
        >
          <TabsList className="mx-5 grid w-[calc(100%-2.5rem)] grid-cols-2 rounded-full">
            <TabsTrigger value="followers" className="rounded-full">
              Followers ({counts.followers?.toLocaleString() ?? "—"})
            </TabsTrigger>
            <TabsTrigger value="following" className="rounded-full">
              Following ({counts.following?.toLocaleString() ?? "—"})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="followers" className="mt-0">
            <List
              userId={userId}
              kind="followers"
              open={open && value === "followers"}
              canViewConnections={canViewConnections}
              lockedMessage={lockedMessage}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              sort={sort}
              onSortChange={setSort}
              reloadKey={reloadKey}
              onRefresh={() => setReloadKey((revision) => revision + 1)}
            />
          </TabsContent>
          <TabsContent value="following" className="mt-0">
            <List
              userId={userId}
              kind="following"
              open={open && value === "following"}
              canViewConnections={canViewConnections}
              lockedMessage={lockedMessage}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              sort={sort}
              onSortChange={setSort}
              reloadKey={reloadKey}
              onRefresh={() => setReloadKey((revision) => revision + 1)}
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function List({
  userId,
  kind,
  open,
  canViewConnections,
  lockedMessage,
  searchQuery,
  onSearchChange,
  sort,
  onSortChange,
  reloadKey,
  onRefresh,
}: {
  userId: string | null;
  kind: "followers" | "following";
  open: boolean;
  canViewConnections: boolean;
  lockedMessage?: string;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sort: FollowListSort;
  onSortChange: (sort: FollowListSort) => void;
  reloadKey: number;
  onRefresh: () => void;
}) {
  const { users, loading, error } = useFollowList(
    userId,
    kind,
    open && canViewConnections,
    reloadKey,
  );
  const { following, toggleFollow } = useYw();
  const { user: viewer, requestAuthAction } = useAuth();
  const navigate = useNavigate();
  const [optimisticallyRemovedIds, setOptimisticallyRemovedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const isMyConnections = Boolean(viewer?.id && userId === viewer.id);
  const sortedUsers = useMemo(
    () => sortFollowUsers(users, kind === "followers" ? sort : "default"),
    [users, kind, sort],
  );
  const normalizedSearch = searchQuery.trim().replace(/^@+/, "").toLowerCase();
  const visibleUsers = useMemo(
    () => sortedUsers.filter((user) => {
      if (optimisticallyRemovedIds.has(user.id)) return false;
      if (!normalizedSearch) return true;
      return (
        user.display_name.toLowerCase().includes(normalizedSearch) ||
        user.username.toLowerCase().includes(normalizedSearch)
      );
    }),
    [normalizedSearch, optimisticallyRemovedIds, sortedUsers],
  );

  const openMessage = (targetId: string) => {
    if (!viewer) {
      requestAuthAction({ type: "profile-message", targetId });
      return;
    }
    void navigate({
      to: "/chat/$threadId",
      params: { threadId: dmThreadId(viewer.id, targetId) },
    });
  };

  const followUser = async (target: FollowUser) => {
    if (!viewer) {
      requestAuthAction({ type: "follow-user", targetId: target.id });
      return;
    }
    setOptimisticallyRemovedIds((current) => {
      if (!current.has(target.id)) return current;
      const next = new Set(current);
      next.delete(target.id);
      return next;
    });
    const changed = await toggleFollow(target.id);
    if (changed) onRefresh();
  };

  const removeUserFollower = async (target: FollowUser) => {
    if (!viewer || !userId || !isMyConnections) return;
    setOptimisticallyRemovedIds((current) => new Set(current).add(target.id));
    announceFollowCountChange(userId, { followersDelta: -1 });
    announceFollowCountChange(target.id, { followingDelta: -1 });
    try {
      const removed = await removeFollower(userId, target.id);
      if (!removed) {
        announceFollowCountChange(userId, { followersDelta: 1 });
        announceFollowCountChange(target.id, { followingDelta: 1 });
        setOptimisticallyRemovedIds((current) => {
          const next = new Set(current);
          next.delete(target.id);
          return next;
        });
        onRefresh();
        return;
      }
      toast.success("Follower removed");
      onRefresh();
    } catch (cause) {
      announceFollowCountChange(userId, { followersDelta: 1 });
      announceFollowCountChange(target.id, { followingDelta: 1 });
      setOptimisticallyRemovedIds((current) => {
        const next = new Set(current);
        next.delete(target.id);
        return next;
      });
      toast.error(cause instanceof Error ? cause.message : "Couldn't remove follower");
    }
  };

  const unfollowUser = async (target: FollowUser) => {
    if (!viewer) return;
    if (following[target.id]) {
      setOptimisticallyRemovedIds((current) => new Set(current).add(target.id));
      const changed = await toggleFollow(target.id);
      if (changed) {
        toast.success("Unfollowed");
        onRefresh();
      } else {
        setOptimisticallyRemovedIds((current) => {
          const next = new Set(current);
          next.delete(target.id);
          return next;
        });
      }
    }
  };

  const muteUser = async (target: FollowUser) => {
    if (!viewer) return;
    try {
      await muteVideoCreator(viewer.id, target.id);
      announceVideoCreatorMuted(target.id);
      toast.success(`Muted @${target.username}`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn't mute account");
    }
  };

  const blockUser = async (target: FollowUser) => {
    if (!viewer) return;
    const error = await setUserBlock(viewer.id, target.id, true);
    if (error) {
      toast.error(error);
      return;
    }
    if (following[target.id]) await toggleFollow(target.id);
    toast.success(`Blocked @${target.username}`);
    onRefresh();
  };

  if (!canViewConnections) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        {lockedMessage || "This account is private. Follow to see their connections."}
      </p>
    );
  }

  return (
    <div className="px-3 pb-3">
      <label className="relative mt-3 block px-2">
        <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={`Search ${kind}`}
          aria-label={`Search ${kind}`}
          className="h-10 w-full rounded-full border border-border bg-muted/50 pl-10 pr-4 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/50 focus:ring-2 focus:ring-primary/15"
        />
      </label>
      {kind === "followers" ? (
        <label className="flex items-center justify-between gap-3 px-3 pt-3 text-xs text-muted-foreground">
          <span>Sort</span>
          <select
            value={sort}
            onChange={(event) => onSortChange(event.target.value as FollowListSort)}
            aria-label="Sort followers"
            className="rounded-full border border-border bg-background px-3 py-1.5 text-xs text-foreground outline-none"
          >
            <option value="default">Default</option>
            <option value="latest">Latest</option>
            <option value="earliest">Earliest</option>
          </select>
        </label>
      ) : null}
      {loading ? (
        <ul className="space-y-2 px-2 py-4">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-12 animate-pulse rounded-2xl bg-secondary" />
          ))}
        </ul>
      ) : error ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">{error}</p>
      ) : !visibleUsers.length ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">
          {normalizedSearch ? "No matching connections." : "No connections yet."}
        </p>
      ) : (
        <ul className="max-h-[48vh] space-y-1 overflow-y-auto py-3">
          {visibleUsers.map((person: FollowUser, index) => (
            <li
              key={person.id}
              className="animate-rise flex min-w-0 items-center gap-2 rounded-2xl px-2 py-2"
              style={{ animationDelay: `${index * 20}ms` }}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
                onClick={() =>
                  void navigate({ to: "/u/$userId", params: { userId: person.id } })
                }
              >
                <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-secondary">
                  <ProfileAvatar
                    user={{
                      full_name: person.display_name,
                      username: person.username,
                      avatar_url: person.avatar_url,
                    }}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 truncate text-sm font-medium">
                    <span className="truncate">{person.display_name}</span>
                    <SportsIdentityMark userId={person.id} />
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{person.username}
                  </span>
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-1">
                {isMyConnections && kind === "followers" ? (
                  following[person.id] ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 rounded-full px-3 text-xs"
                        onClick={() => openMessage(person.id)}
                      >
                        Message
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 rounded-full text-muted-foreground"
                        aria-label={`Remove ${person.display_name} as a follower`}
                        title="Remove follower"
                        onClick={() => void removeUserFollower(person)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        className="h-8 rounded-full px-3 text-xs"
                        onClick={() => void followUser(person)}
                      >
                        Follow back
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 rounded-full text-muted-foreground"
                        aria-label={`Remove ${person.display_name} as a follower`}
                        title="Remove follower"
                        onClick={() => void removeUserFollower(person)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </>
                  )
                ) : isMyConnections && kind === "following" ? (
                  following[person.id] ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 rounded-full px-3 text-xs"
                        onClick={() => openMessage(person.id)}
                      >
                        <MessageCircle className="mr-1 h-3.5 w-3.5" />
                        Message
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 rounded-full"
                            aria-label={`More options for ${person.display_name}`}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => void unfollowUser(person)}>
                            <UserMinus className="h-4 w-4" />
                            Unfollow
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void muteUser(person)}>
                            <VolumeX className="h-4 w-4" />
                            Mute
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => void blockUser(person)}
                          >
                            <Ban className="h-4 w-4" />
                            Block
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      className="h-8 rounded-full px-3 text-xs"
                      onClick={() => void followUser(person)}
                    >
                      Follow
                    </Button>
                  )
                ) : (
                  <Button
                    size="sm"
                    variant={following[person.id] ? "secondary" : "default"}
                    className="h-8 rounded-full px-3 text-xs"
                    onClick={() => void followUser(person)}
                  >
                    {following[person.id] ? "Following" : "Follow"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
