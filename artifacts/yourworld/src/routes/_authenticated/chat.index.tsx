import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ChatOpeningPending } from "@/components/yw/ChatOpeningShell";
import { useState, useEffect, useRef } from "react";
import { Search, SquarePen, MessageSquare, X, Check, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-store";
import { supabase } from "@/integrations/supabase/client";
import {
  cleanupChatRealtimeChannel,
  resolveThreadPeer,
  dmThreadId,
  primeChatThreadMessages,
  primeChatThreadOpen,
} from "@/lib/social-data";
import { cacheGet, cacheSet } from "@/lib/local-cache";
import { deleteDirectThreads, hiddenThreadIds, loadHiddenDirectThreads } from "@/lib/chat-delete";
import { useChatNames } from "@/lib/chat-names";
import { useSecretChats } from "@/lib/secret-chats";
import { ProfileAvatar } from "@/components/yw/ProfileAvatar";
import {
  LocalDemoAd,
  useDebugLocalDemoAdsEnabled,
} from "@/components/yw/LocalDemoAd";
import { SendToYourWorldChatSheet } from "@/components/yw/SendToYourWorldChatSheet";
import { ProtectedCanvasText } from "@/components/yw/ProtectedCanvasContent";
import { formatChatRelativeTime } from "@/lib/chat-time";
import {
  acceptSocialMessageRequest,
  declineSocialMessageRequest,
  type SocialMessageRequest,
} from "@/lib/social-message-requests";
import { CHAT_ROUTE_PENDING_MS, chatConversationHintKey } from "@/lib/chat-entry-loading";
import {
  conversationInboxEntries,
  countUnreadMessagesByPeer,
  latestVisibleChatPreview,
  latestVisibleChatPairPreview,
  resolveChatPreview,
  sortChatThreadsByActivity,
} from "@/lib/chat-inbox";
import { AndroidShareIntent, isAndroidShareTargetAvailable, disposeIncomingSharedContent } from "@/lib/android-share-intent";
import {
  cancelIncomingShare,
  setIncomingShareSelection,
  startIncomingShareSend,
  useIncomingShareSnapshot,
} from "@/lib/incoming-share-store";

export const Route = createFileRoute("/_authenticated/chat/")({
  pendingComponent: ChatOpeningPending,
  pendingMs: CHAT_ROUTE_PENDING_MS,
  pendingMinMs: 0,
  component: ChatListPage,
});

interface ChatThread {
  id: string;
  name: string;
  peerId?: string | null;
  lastMessage: string;
  lastMessageAt?: string;
  lastMessageId?: string;
  unreadCount?: number;
  avatar_url?: string | null;
  conversationId?: string;
  requestId?: string;
}

interface DiscoverProfile {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url?: string | null;
  profile_pic?: string | null;
  profile_image?: string | null;
}

function normalizeChatThreads(value: unknown): ChatThread[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ChatThread[] => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) return [];
    const rawLastMessageAt = row.lastMessageAt;
    let lastMessageAt: string | undefined;
    if (typeof rawLastMessageAt === "string" && Number.isFinite(Date.parse(rawLastMessageAt))) {
      lastMessageAt = rawLastMessageAt;
    } else if (typeof rawLastMessageAt === "number" && Number.isFinite(rawLastMessageAt)) {
      const milliseconds =
        rawLastMessageAt < 1_000_000_000_000
          ? rawLastMessageAt * 1000
          : rawLastMessageAt;
      const date = new Date(milliseconds);
      if (Number.isFinite(date.getTime())) lastMessageAt = date.toISOString();
    }
    return [{
      id: row.id,
      name: typeof row.name === "string" ? row.name : "Chat",
      peerId: typeof row.peerId === "string" ? row.peerId : null,
      lastMessage: typeof row.lastMessage === "string" ? row.lastMessage : "",
      lastMessageAt,
      lastMessageId: typeof row.lastMessageId === "string" ? row.lastMessageId : undefined,
      unreadCount:
        typeof row.unreadCount === "number" && Number.isFinite(row.unreadCount)
          ? Math.max(0, row.unreadCount)
          : 0,
      avatar_url: typeof row.avatar_url === "string" ? row.avatar_url : null,
    }];
  });
}

function chatThreadsCacheKey(userId: string) {
  return `chat-threads:${userId}`;
}

function localHiddenMessageIds(ownerId: string, threadId: string): Set<string> {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(`yourworld:chat-hidden-message-ids:${ownerId}:${threadId}`) ?? "[]",
    );
    return new Set(
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function cacheChatThreads(userId: string | null, threads: ChatThread[]) {
  if (!userId) return;
  cacheSet(chatThreadsCacheKey(userId), threads);
  cacheSet("chat-threads-owner", userId);
}

function ChatListPage() {
  return <NativeChatListPage />;
}

function NativeChatListPage() {
  const { user } = useAuth();
  const demoAdsEnabled = useDebugLocalDemoAdsEnabled();
  const authUserId = user?.id ?? null;
  // Paint the cached list immediately, then refresh from the network.
  const [threadsOwnerId, setThreadsOwnerId] = useState<string | null>(() => {
    const owner = cacheGet<unknown>("chat-threads-owner");
    return typeof owner === "string" && owner === authUserId ? owner : null;
  });
  const threadsOwnerRef = useRef(threadsOwnerId);
  const [threads, setThreads] = useState<ChatThread[]>(() => {
    const owner = cacheGet<unknown>("chat-threads-owner");
    return typeof owner === "string" && owner === authUserId
      ? normalizeChatThreads(cacheGet<unknown>(chatThreadsCacheKey(owner)))
      : [];
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRevision, setSearchRevision] = useState(0);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [people, setPeople] = useState<DiscoverProfile[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(authUserId);
  const navigate = useNavigate();
  const router = useRouter();
  const warmedChatRouteOwner = useRef<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>(() => hiddenThreadIds());
  const [deleting, setDeleting] = useState(false);
  const [inboxFolder, setInboxFolder] = useState<"chats" | "requests">("chats");
  const [messageRequests, setMessageRequests] = useState<ChatThread[]>([]);
  const [requestsLoadError, setRequestsLoadError] = useState<string | null>(null);
  const [requestActionId, setRequestActionId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [relativeNow, setRelativeNow] = useState(() => Date.now());
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const pendingHiddenRef = useRef(new Set<string>());
  const { nameFor } = useChatNames();
  const incomingShareState = useIncomingShareSnapshot();
  const { isHidden, revealed, ready: secretChatsReady } = useSecretChats(
    searchQuery,
    searchRevision,
    authUserId,
  );

  useEffect(() => {
    setMe(authUserId);
    if (threadsOwnerRef.current === authUserId) return;
    threadsOwnerRef.current = authUserId;
    setThreadsOwnerId(authUserId);
    setThreads(
      authUserId
        ? normalizeChatThreads(cacheGet<unknown>(chatThreadsCacheKey(authUserId)))
        : [],
    );
  }, [authUserId]);

  useEffect(() => {
    const timer = window.setInterval(() => setRelativeNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const toggleSelect = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const exitSelect = () => {
    setSelecting(false);
    setSelected([]);
  };


  useEffect(() => {
    let requestGeneration = 0;
    let alive = true;

    async function loadThreads() {
      if (!alive) return;
      const generation = ++requestGeneration;
      const isCurrent = () => alive && generation === requestGeneration;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const me = sessionData.session?.user.id ?? null;
        if (!isCurrent()) return;
        setMe(me);

        if (!me) {
          setThreads([]);
          threadsOwnerRef.current = null;
          setThreadsOwnerId(null);
          setLoadError("Sign in to view your chats.");
          return;
        }
        if (threadsOwnerRef.current !== me) {
          threadsOwnerRef.current = me;
          setThreadsOwnerId(me);
          setThreads(normalizeChatThreads(cacheGet<unknown>(chatThreadsCacheKey(me))));
        }
        const hiddenRead = loadHiddenDirectThreads(me).then(
          (ids) => ({ ids, error: null as string | null }),
          (cause: unknown) => ({
            ids: hiddenThreadIds(),
            error: cause instanceof Error ? cause.message : "Could not sync deleted chats.",
          }),
        );
        const [
          { ids: syncedHiddenIds, error: hiddenLoadError },
          [conversationResult, recentMessageResult, requestResult, unreadMessageResult],
        ] = await Promise.all([
          hiddenRead,
          Promise.all([
            supabase
              .from("conversations" as never)
              .select("id,thread_id,participant_one_id,participant_two_id" as never)
              .or(`participant_one_id.eq.${me},participant_two_id.eq.${me}`),
            supabase
              .from("messages" as never)
              .select("id,sender_id,receiver_id,conversation_id,content,media_url,voice_note_url,is_read,is_deleted,created_at" as never)
              .or(`sender_id.eq.${me},receiver_id.eq.${me}`)
              .order("created_at", { ascending: false })
              .limit(50),
            supabase
              .from("social_message_requests" as never)
              .select("conversation_id,requester_id,recipient_id,status,created_at,updated_at,accepted_at" as never)
              .eq("recipient_id" as never, me as never)
              .eq("status" as never, "pending" as never)
              .order("created_at" as never, { ascending: false }),
            supabase
              .from("messages" as never)
              .select("sender_id,receiver_id,is_read" as never)
              .eq("receiver_id" as never, me as never)
              .eq("is_read" as never, false),
          ]),
        ]);

        if (!isCurrent()) return;
        const hiddenForUser = [...new Set([
          ...syncedHiddenIds,
          ...pendingHiddenRef.current,
        ])];
        setHidden(hiddenForUser);
        const { data: conversations, error: conversationError } = conversationResult;
        let { data: messages, error: messageError } = recentMessageResult;
        const requestRows = requestResult.error
          ? []
          : (requestResult.data ?? []) as unknown as SocialMessageRequest[];
        if (requestResult.error) {
          console.warn("[chat-list] message requests could not be loaded", requestResult.error);
          setRequestsLoadError("Message requests are temporarily unavailable.");
        } else {
          setRequestsLoadError(null);
        }
        if (conversationError) throw conversationError;
        if (messageError) {
          // Older production schemas may not expose newer chat metadata
          // columns. Retry the inbox's required fields so one optional column
          // cannot hide every conversation preview and timestamp.
          const basicRecentMessages = await supabase
            .from("messages" as never)
            .select("id,sender_id,receiver_id,conversation_id,content,media_url,is_read,created_at" as never)
            .or(`sender_id.eq.${me},receiver_id.eq.${me}`)
            .order("created_at", { ascending: false })
            .limit(50);
          messages = basicRecentMessages.data;
          messageError = basicRecentMessages.error;
        }
        if (!isCurrent()) return;

        const unreadCountByPeer = unreadMessageResult.error
          ? null
          : countUnreadMessagesByPeer(unreadMessageResult.data, me);
        if (unreadMessageResult.error) {
          console.warn("[chat-list] unread counts could not be loaded", unreadMessageResult.error);
        }

        const latestByThread = new Map<string, ChatThread>();
        const messageRows = Array.isArray(messages)
          ? (messages as unknown as Array<Record<string, unknown>>)
          : [];
        const requestConversationIds = new Set(requestRows.map((request) => request.conversation_id));
        const entries = conversationInboxEntries(conversations, me)
          .filter((entry) =>
            !hiddenForUser.includes(entry.threadId) &&
            !requestConversationIds.has(entry.conversationId),
          );
        if (requestRows.length) {
          const requesterIds = [...new Set(requestRows.map((request) => request.requester_id))];
          const { data: requestProfiles, error: requestProfilesError } = await supabase.rpc(
            "get_public_profiles",
            { ids: requesterIds },
          );
          if (!isCurrent()) return;
          if (requestProfilesError) {
            console.warn("[chat-list] message request profiles could not be loaded", requestProfilesError);
          }
          const profileById = new Map(
            ((requestProfiles ?? []) as DiscoverProfile[]).map((profile) => [profile.id, profile]),
          );
          setMessageRequests(requestRows.map((request) => {
            const profile = profileById.get(request.requester_id);
            const displayName = profile?.display_name?.trim() || profile?.username?.trim() || "Message request";
            return {
              id: dmThreadId(me, request.requester_id),
              peerId: request.requester_id,
              name: displayName,
              lastMessage: "Message request",
              lastMessageAt: request.created_at,
              unreadCount: unreadCountByPeer?.get(request.requester_id) ?? 0,
              avatar_url: profile?.avatar_url ?? profile?.profile_pic ?? profile?.profile_image ?? null,
              conversationId: request.conversation_id,
              requestId: request.conversation_id,
            };
          }));
        } else {
          setMessageRequests([]);
        }
        const recentMessageIds = messageRows
          .map((message) => message.id)
          .filter((id): id is string => typeof id === "string" && id.length > 0);
        const hiddenRecentIds = new Set<string>();
        let hiddenRecentQuerySucceeded = true;
        if (!messageError && recentMessageIds.length) {
          const { data: hiddenRows, error: hiddenError } = await supabase
            .from("chat_message_hides" as never)
            .select("message_id" as never)
            .eq("user_id" as never, me as never)
            .in("message_id" as never, recentMessageIds as never);
          if (hiddenError) {
            hiddenRecentQuerySucceeded = false;
            console.warn("[chat-list] hidden message preview filter failed", hiddenError);
          } else {
            ((hiddenRows ?? []) as unknown as Array<{ message_id: string }>).forEach((row) => {
              if (typeof row.message_id === "string") hiddenRecentIds.add(row.message_id);
            });
          }
        }
        if (!isCurrent()) return;
        const canUseServerPreview = !messageError;
        if (canUseServerPreview && hiddenRecentQuerySucceeded) {
          messageRows.forEach((msg) => {
            if (typeof msg.sender_id !== "string" || typeof msg.receiver_id !== "string") return;
            if (
              typeof msg.id !== "string" ||
              hiddenRecentIds.has(msg.id) ||
              msg.is_deleted === true
            ) return;
            const senderId = msg.sender_id;
            const receiverId = msg.receiver_id;
            if (!senderId || !receiverId) return;
            const peerId = senderId === me ? receiverId : senderId;
            const id = dmThreadId(me, peerId);
            if (localHiddenMessageIds(me, id).has(msg.id)) return;
            const existing = latestByThread.get(id);
            if (!existing && typeof msg.conversation_id === "string") {
              const hintKey = chatConversationHintKey(id, me);
              if (hintKey) cacheSet(hintKey, msg.conversation_id);
            }
            const unread =
              (existing?.unreadCount ?? 0) + (msg.is_read === false && senderId !== me ? 1 : 0);
            if (!existing) {
              latestByThread.set(id, {
                id,
                name: "Chat",
                peerId,
                lastMessage:
                  (typeof msg.content === "string" && msg.content) ||
                  (msg.voice_note_url ? "Voice note" : msg.media_url ? "Media file" : "Message"),
                lastMessageAt: typeof msg.created_at === "string" ? msg.created_at : undefined,
                lastMessageId: msg.id,
                unreadCount: unread,
              });
            } else {
              existing.unreadCount = unread;
            }
          });
        }

        const cachedById = new Map(
          normalizeChatThreads(cacheGet<unknown>(chatThreadsCacheKey(me))).map((thread) => [
            thread.id,
            thread,
          ]),
        );
        const base = entries.map((entry) => {
          const cached = cachedById.get(entry.threadId);
          const latest = latestByThread.get(entry.threadId);
          // The recent-message query is capped; no result here does not prove
          // that an older thread has no visible message. Keep its cached preview
          // until the per-conversation lookup finishes.
          const preview = resolveChatPreview(latest, cached, false);
          return {
            ...cached,
            ...latest,
            id: entry.threadId,
            peerId: entry.peerId,
            name: latest?.name ?? cached?.name ?? "Chat",
            lastMessage: preview.lastMessage,
            lastMessageAt: preview.lastMessageAt,
            lastMessageId: preview.lastMessageId,
            unreadCount:
              unreadCountByPeer?.get(entry.peerId) ??
              latest?.unreadCount ??
              cached?.unreadCount ??
              0,
            avatar_url: cached?.avatar_url ?? null,
          };
        });
        setLoadError(hiddenLoadError);
        // Keep the cached order on screen until previews and participant names
        // are resolved together. Publishing this partial, unsorted list first
        // makes the top conversations jump during refresh.
        setThreads((prev) => {
          if (!prev.length) return sortChatThreadsByActivity(base);
          const baseById = new Map(base.map((thread) => [thread.id, thread]));
          const previousIds = new Set(prev.map((thread) => thread.id));
          const retained = prev.flatMap((known) => {
            const thread = baseById.get(known.id);
            return thread
              ? [{
                  ...thread,
                  name: known.name,
                  avatar_url: known.avatar_url ?? thread.avatar_url,
                }]
              : [];
          });
          return [
            ...retained,
            ...base.filter((thread) => !previousIds.has(thread.id)),
          ];
        });

        // Older conversations remain in the inbox even when they fall outside
        // the recent-message window. Fetch a preview only when neither the
        // recent page nor this device's cache has one.
        const needsPreview = entries.filter((entry) => {
          const cached = cachedById.get(entry.threadId);
          return !latestByThread.has(entry.threadId) &&
            (canUseServerPreview || !cached?.lastMessageAt);
        });
        const previewByThread = new Map<
          string,
          { lastMessage: string; lastMessageAt?: string; lastMessageId?: string }
        >();
        const confirmedEmptyPreviews = new Set<string>();
        for (let offset = 0; offset < needsPreview.length; offset += 8) {
          const batch = needsPreview.slice(offset, offset + 8);
          const conversationIds = batch.map((entry) => entry.conversationId);
          const { data: batchHiddenRows, error: batchHiddenError } = await supabase
            .from("chat_message_hides" as never)
            .select("conversation_id,message_id" as never)
            .eq("user_id" as never, me as never)
            .in("conversation_id" as never, conversationIds as never);
          if (batchHiddenError) {
            console.warn("[chat-list] older hidden-message preview filter failed", batchHiddenError);
          }
          const hiddenByConversation = new Map<string, Set<string>>();
          ((batchHiddenRows ?? []) as unknown as Array<{
            conversation_id: string;
            message_id: string;
          }>).forEach((row) => {
            if (!row.conversation_id || !row.message_id) return;
            let hidden = hiddenByConversation.get(row.conversation_id);
            if (!hidden) {
              hidden = new Set<string>();
              hiddenByConversation.set(row.conversation_id, hidden);
            }
            hidden.add(row.message_id);
          });
          const previews = await Promise.all(batch.map(async (entry) => {
            const hiddenIds = new Set([
              ...(hiddenByConversation.get(entry.conversationId) ?? new Set<string>()),
              ...localHiddenMessageIds(me, entry.threadId),
            ]);
            let visibleConversationMessage: Record<string, unknown> | null = null;
            for (let pageOffset = 0; !batchHiddenError && pageOffset < 600; pageOffset += 30) {
              const pageQuery = (columns: string) => supabase
                .from("messages" as never)
                .select(columns as never)
                .eq("conversation_id" as never, entry.conversationId as never)
                .order("created_at", { ascending: false })
                .range(pageOffset, pageOffset + 29);
              let pageResult = await pageQuery("id,content,media_url,voice_note_url,created_at,is_deleted");
              if (pageResult.error) {
                pageResult = await pageQuery("id,content,media_url,created_at,is_deleted");
              }
              if (pageResult.error) {
                pageResult = await pageQuery("id,content,media_url,created_at");
              }
              if (pageResult.error) {
                console.warn("[chat-list] conversation timestamp lookup failed", pageResult.error);
                break;
              }
              const page = pageResult.data;
              if (!page?.length) break;
              visibleConversationMessage = latestVisibleChatPreview(
                (page as unknown as Array<Record<string, unknown>>)
                  .filter((row) => row.is_deleted !== true),
                hiddenIds,
              );
              if (visibleConversationMessage) break;
              if (page.length < 30) {
                break;
              }
            }
            if (visibleConversationMessage) {
              return {
                status: "found" as const,
                threadId: entry.threadId,
                lastMessage:
                  (typeof visibleConversationMessage.content === "string" && visibleConversationMessage.content) ||
                  (visibleConversationMessage.voice_note_url ? "Voice note" : visibleConversationMessage.media_url ? "Media file" : "Message"),
                lastMessageAt: typeof visibleConversationMessage.created_at === "string"
                  ? visibleConversationMessage.created_at
                  : undefined,
                lastMessageId: typeof visibleConversationMessage.id === "string"
                  ? visibleConversationMessage.id
                  : undefined,
              };
            }

            // Older messages can still be attached to a direct sender/receiver
            // pair without the canonical conversation_id. The chat screen
            // already supports that legacy history, so use the same fallback
            // to keep its inbox preview and timestamp visible.
            const [senderId, receiverId] = [me, entry.peerId];
            const pairQuery = (columns: string) => supabase
              .from("messages" as never)
              .select(columns as never)
              .or(
                `and(sender_id.eq.${senderId},receiver_id.eq.${receiverId}),and(sender_id.eq.${receiverId},receiver_id.eq.${senderId})`,
              )
              .order("created_at", { ascending: false })
              .limit(100);
            let pairResult = await pairQuery(
              "id,sender_id,receiver_id,content,media_url,voice_note_url,created_at,is_deleted",
            );
            if (pairResult.error) {
              pairResult = await pairQuery(
                "id,sender_id,receiver_id,content,media_url,created_at,is_deleted",
              );
            }
            if (pairResult.error) {
              pairResult = await pairQuery(
                "id,sender_id,receiver_id,content,media_url,created_at",
              );
            }
            if (pairResult.error) {
              console.warn("[chat-list] legacy pair preview lookup failed", pairResult.error);
              return { threadId: entry.threadId, status: "error" as const };
            }
            const pairMessageRows = (pairResult.data ?? []) as unknown as Array<Record<string, unknown>>;
            const pairMessageIds = pairMessageRows
              .map((row) => row.id)
              .filter((id): id is string => typeof id === "string" && id.length > 0);
            const { data: pairHiddenRows, error: pairHiddenError } = pairMessageIds.length
              ? await supabase
                  .from("chat_message_hides" as never)
                  .select("message_id" as never)
                  .eq("user_id" as never, me as never)
                  .in("message_id" as never, pairMessageIds as never)
              : { data: [], error: null };
            if (pairHiddenError) {
              console.warn("[chat-list] legacy hidden preview lookup failed", pairHiddenError);
            }
            const pairHiddenIds = new Set([
              ...localHiddenMessageIds(me, entry.threadId),
              ...(
                pairHiddenError
                  ? []
                  : ((pairHiddenRows ?? []) as unknown as Array<{ message_id: string }>)
                      .map((row) => row.message_id)
                      .filter((id): id is string => typeof id === "string")
              ),
            ]);
            const visiblePairMessage = latestVisibleChatPairPreview(
              pairMessageRows,
              [senderId, receiverId],
              pairHiddenIds,
            );
            if (!visiblePairMessage) return { threadId: entry.threadId, status: "empty" as const };
            return {
              status: "found" as const,
              threadId: entry.threadId,
              lastMessage:
                (typeof visiblePairMessage.content === "string" && visiblePairMessage.content) ||
                (visiblePairMessage.voice_note_url ? "Voice note" : visiblePairMessage.media_url ? "Media file" : "Message"),
              lastMessageAt: typeof visiblePairMessage.created_at === "string"
                ? visiblePairMessage.created_at
                : undefined,
              lastMessageId: typeof visiblePairMessage.id === "string"
                ? visiblePairMessage.id
                : undefined,
            };
          }));
          if (!isCurrent()) return;
          previews.forEach((preview) => {
            if (preview.status === "found") {
              previewByThread.set(preview.threadId, {
                lastMessage: preview.lastMessage,
                lastMessageAt: preview.lastMessageAt,
                lastMessageId: preview.lastMessageId,
              });
            } else if (preview.status === "empty") {
              confirmedEmptyPreviews.add(preview.threadId);
            }
          });
        }

        const resolved = await Promise.all(
          base.map(async (thread) => {
            try {
              const peer = await resolveThreadPeer(thread.id, me);
              const preview = previewByThread.get(thread.id);
              return {
                ...thread,
                name: typeof peer.peerName === "string" ? peer.peerName : thread.name,
                peerId: typeof peer.peerId === "string" ? peer.peerId : thread.peerId,
                avatar_url: typeof peer.avatarUrl === "string" ? peer.avatarUrl : thread.avatar_url ?? null,
                ...(preview
                  ? {
                      lastMessage: preview.lastMessage,
                      lastMessageAt: preview.lastMessageAt,
                      lastMessageId: preview.lastMessageId,
                    }
                  : confirmedEmptyPreviews.has(thread.id)
                    ? { lastMessage: "", lastMessageAt: undefined, lastMessageId: undefined }
                  : {}),
              };
            } catch (cause) {
              console.warn("[chat-list] could not resolve participant", cause);
              return thread;
            }
          }),
        );
        if (!isCurrent()) return;
        const safeResolved = normalizeChatThreads(resolved);
        const sortedResolved = sortChatThreadsByActivity(safeResolved);
        setThreads(sortedResolved);
        cacheChatThreads(me, sortedResolved);
      } catch (cause) {
        if (!isCurrent()) return;
        // Keep the last good inbox/cache visible if a refresh fails. A
        // transient network or query error must not make conversations vanish.
        setLoadError(cause instanceof Error ? cause.message : "Couldn't load your chats.");
      }
    }

    void loadThreads();

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retry: number | null = null;
    let retryCount = 0;
    const scheduleRetry = () => {
      if (!alive || retry) return;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(retryCount, 4));
      retryCount += 1;
      retry = window.setTimeout(() => {
        retry = null;
        subscribe();
      }, delay);
    };
    const subscribe = () => {
      if (!alive) return;
      try {
        const nextChannel = supabase
          .channel(`chat-list-${Math.random().toString(36).slice(2)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => {
            if (!alive || channel !== nextChannel) return;
            try {
              void loadThreads();
            } catch (cause) {
              console.error("[chat-list] realtime refresh failed", cause);
            }
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "social_message_requests" }, () => {
            if (!alive || channel !== nextChannel) return;
            void loadThreads();
          });
        channel = nextChannel;
        nextChannel.subscribe((status) => {
          if (!alive || channel !== nextChannel) return;
          try {
            if (status === "SUBSCRIBED") {
              retryCount = 0;
              void loadThreads();
              return;
            }
            if (!["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) return;
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "chat list reconnect");
            scheduleRetry();
          } catch (cause) {
            console.error("[chat-list] realtime status handler failed", cause);
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "chat list status failure");
            scheduleRetry();
          }
        });
      } catch (cause) {
        console.error("[chat-list] realtime subscription setup failed", cause);
        const failed = channel;
        channel = null;
        if (failed) cleanupChatRealtimeChannel(failed, "chat list setup failure");
        scheduleRetry();
      }
    };
    subscribe();
    const resyncOnVisible = () => {
      if (alive && document.visibilityState === "visible") void loadThreads();
    };
    const resyncOnOnline = () => {
      if (alive) void loadThreads();
    };
    const resyncOnRequestChange = () => {
      if (alive) void loadThreads();
    };
    document.addEventListener("visibilitychange", resyncOnVisible);
    window.addEventListener("online", resyncOnOnline);
    window.addEventListener("yw:chat-inbox-refresh", resyncOnRequestChange);
    return () => {
      alive = false;
      requestGeneration += 1;
      if (retry) window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", resyncOnVisible);
      window.removeEventListener("online", resyncOnOnline);
      window.removeEventListener("yw:chat-inbox-refresh", resyncOnRequestChange);
      if (channel) cleanupChatRealtimeChannel(channel, "chat list cleanup");
      channel = null;
    };
  }, []);

  // Load real registered accounts for the "new chat" picker.
  useEffect(() => {
    if (!newChatOpen) return;
    let alive = true;
    setPeopleLoading(true);
    setPeopleError(null);
    const t = setTimeout(async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const uid = sessionData.session?.user.id ?? null;
        if (alive) setMe(uid);

        const term = peopleQuery.trim();
        const { data, error } = await supabase.rpc("search_profiles", { search: term });
        if (!alive) return;
        if (error) throw error;
        setPeople(((data ?? []) as DiscoverProfile[]).filter((p) => p.id !== uid));
      } catch (cause) {
        if (!alive) return;
        setPeople([]);
        setPeopleError(cause instanceof Error ? cause.message : "Couldn't search accounts.");
      } finally {
        if (alive) setPeopleLoading(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [newChatOpen, peopleQuery]);

  const revealedPeers = new Set(revealed);
  const normalizedQuery = searchQuery.toLocaleLowerCase();
  const visibleThreads = secretChatsReady && me && threadsOwnerId === me
    ? threads.filter((thread) => !hidden.includes(thread.id))
    : [];
  const visiblePeers = new Set(
    visibleThreads.flatMap((thread) => thread.peerId ? [thread.peerId] : []),
  );
  const firstVisibleThreadId = visibleThreads[0]?.id;
  useEffect(() => {
    if (!me || !firstVisibleThreadId || warmedChatRouteOwner.current === me) return;
    warmedChatRouteOwner.current = me;
    // Warm shared conversation code while the inbox is visible. Preloading does
    // not mount the conversation, read protected caches, or run entry cleanup.
    void router.preloadRoute({
      to: "/chat/$threadId",
      params: { threadId: firstVisibleThreadId },
    }).catch(() => {
      if (warmedChatRouteOwner.current === me) warmedChatRouteOwner.current = null;
    });
  }, [firstVisibleThreadId, me, router]);
  const missingRevealedThreads: ChatThread[] = secretChatsReady && me && threadsOwnerId === me
    ? revealed
        .filter((peerId) => !visiblePeers.has(peerId))
        .map((peerId) => ({
          id: dmThreadId(me, peerId),
          name: "Secret Chat",
          peerId,
          lastMessage: "",
        }))
        .filter((thread) => !hidden.includes(thread.id))
    : [];
  const revealedThreads = [
    ...missingRevealedThreads,
    ...visibleThreads.filter(
      (thread) => !!thread.peerId && revealedPeers.has(thread.peerId),
    ),
  ];
  const matchingThreads = visibleThreads.filter((thread) => {
    if (thread.peerId && revealedPeers.has(thread.peerId)) return false;
    if (isHidden(thread.peerId)) return false;
    const name = typeof thread.name === "string" ? thread.name : "";
    const lastMessage = typeof thread.lastMessage === "string" ? thread.lastMessage : "";
    return (
      name.toLocaleLowerCase().includes(normalizedQuery) ||
      lastMessage.toLocaleLowerCase().includes(normalizedQuery)
    );
  });
  // An exact Secret Code match is always the first result. A query change
  // removes it synchronously because revealed is keyed to the exact query.
  const filteredThreads = [...revealedThreads, ...matchingThreads];
  const filteredRequests = messageRequests.filter((request) => {
    if (request.peerId && isHidden(request.peerId)) return false;
    if (!normalizedQuery) return true;
    return request.name.toLocaleLowerCase().includes(normalizedQuery);
  });
  const displayedThreads = inboxFolder === "requests" ? filteredRequests : filteredThreads;
  const shareRecipients = visibleThreads
    .filter((thread) =>
      !!thread.peerId &&
      !isHidden(thread.peerId) &&
      !revealedPeers.has(thread.peerId) &&
      thread.name !== "Secret Chat",
    )
    .map((thread) => ({
      id: thread.id,
      name: nameFor(thread.peerId!, thread.name),
      avatarUrl: thread.avatar_url ?? null,
    }));
  const shareShortcutPayload = JSON.stringify(
    shareRecipients.slice(0, 4).map(({ id, ...recipient }) => ({
      threadId: id,
      ...recipient,
    })),
  );

  useEffect(() => {
    if (!isAndroidShareTargetAvailable()) return;
    let shortcuts: Array<{ threadId: string; name: string; avatarUrl: string | null }> = [];
    try {
      shortcuts = JSON.parse(shareShortcutPayload) as typeof shortcuts;
    } catch {
      shortcuts = [];
    }
    void AndroidShareIntent.setDirectShareShortcuts({ shortcuts }).catch((error) => {
      console.warn("[android-share] could not refresh recent-chat shortcuts", error);
    });
  }, [authUserId, secretChatsReady, shareShortcutPayload]);

  const allSelected = filteredThreads.length > 0 && selected.length === filteredThreads.length;

  const handleMessageRequest = async (chat: ChatThread, action: "accept" | "decline") => {
    if (!chat.requestId || requestActionId) return;
    setRequestActionId(chat.requestId);
    const result = action === "accept"
      ? await acceptSocialMessageRequest(chat.requestId)
      : await declineSocialMessageRequest(chat.requestId);
    setRequestActionId(null);
    if (result.error || !result.completed) {
      toast.error(result.error?.message ?? "Could not update this message request.");
      return;
    }
    setMessageRequests((previous) => previous.filter((item) => item.requestId !== chat.requestId));
    window.dispatchEvent(new Event("yw:chat-inbox-refresh"));
    if (action === "accept" && me && chat.conversationId) {
      const hintKey = chatConversationHintKey(chat.id, me);
      if (hintKey) cacheSet(hintKey, chat.conversationId);
      primeChatThreadOpen(chat.id, me);
      document.documentElement.classList.add("yw-chat-fixed-open");
      navigate({ to: "/chat/$threadId", params: { threadId: chat.id } });
    }
  };

  const removeSelected = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    const removedThreads = threads.filter((thread) => ids.includes(thread.id));
    ids.forEach((id) => pendingHiddenRef.current.add(id));
    setDeleting(true);
    setHidden((prev) => [...prev, ...ids]);
    setThreads((prev) => {
      const next = prev.filter((t) => !ids.includes(t.id));
      cacheChatThreads(me, next);
      return next;
    });
    const result = await deleteDirectThreads(ids);
    if (result.error) setLoadError(result.error);
    if (!result.persisted) {
      ids.forEach((id) => pendingHiddenRef.current.delete(id));
      setHidden((prev) => prev.filter((id) => !ids.includes(id)));
      setThreads((prev) => {
        const restored = [...prev, ...removedThreads];
        restored.sort((a, b) => Date.parse(b.lastMessageAt ?? "") - Date.parse(a.lastMessageAt ?? ""));
        cacheChatThreads(me, restored);
        return restored;
      });
    }
    setDeleting(false);
    exitSelect();
  };

  const startPress = (id: string) => {
    longPressed.current = false;
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      setSelecting(true);
      setSelected([id]);
    }, 400);
  };
  const cancelPress = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };

  return (
    <div
      className="flex h-screen flex-col bg-black text-white p-4"
      style={{ paddingTop: "max(env(safe-area-inset-top), 36px)" }}
    >
      {/* Top Header */}
      <div className="flex items-center justify-between mb-4">
        {selecting ? (
          <>
            <div className="flex items-center gap-2">
              <button
                onClick={exitSelect}
                aria-label="Cancel selection"
                className="rounded-full p-2 hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
              <h1 className="text-lg font-bold">{selected.length} selected</h1>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  setSelected(allSelected ? [] : filteredThreads.map((t) => t.id))
                }
                className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-800"
              >
                {allSelected ? "Clear all" : "Select all"}
              </button>
              <button
                onClick={() => void removeSelected()}
                disabled={!selected.length || deleting}
                aria-label="Delete selected chats"
                className="rounded-full bg-red-600 p-2 disabled:opacity-40"
              >
                <Trash2 className="h-5 w-5" />
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold">Chats</h1>
            <div className="flex items-center gap-1">
              {inboxFolder === "chats" && filteredThreads.length > 0 ? (
                <button
                  onClick={() => setSelecting(true)}
                  className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-800"
                >
                  Select
                </button>
              ) : null}
              <button
                onClick={() => setNewChatOpen(true)}
                aria-label="Start a new chat"
                className="p-2 hover:bg-zinc-800 rounded-full"
              >
                <SquarePen className="h-6 w-6" />
              </button>
            </div>
          </>
        )}
      </div>

      {demoAdsEnabled && !selecting ? (
        <LocalDemoAd placement="chat-banner" />
      ) : null}

      <div className="mb-3 flex gap-2 border-b border-zinc-800">
        {([
          ["chats", "Chats"],
          ["requests", `Requests${messageRequests.length ? ` (${messageRequests.length})` : ""}`],
        ] as const).map(([folder, label]) => (
          <button
            key={folder}
            type="button"
            onClick={() => {
              if (selecting) exitSelect();
              setInboxFolder(folder);
            }}
            aria-pressed={inboxFolder === folder}
            className={`border-b-2 px-3 pb-2 text-sm font-medium ${
              inboxFolder === folder
                ? "border-pink-500 text-white"
                : "border-transparent text-zinc-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Search Bar */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchRevision((revision) => revision + 1);
          }}
          placeholder="Search messages or enter Secret Code"
          className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-9 pr-4 py-2 text-sm focus:outline-none focus:border-zinc-700"
        />
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto space-y-2">
         {loadError ? <p role="alert" className="rounded-xl border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">{loadError}</p> : null}
        {inboxFolder === "requests" && requestsLoadError ? (
          <p role="alert" className="rounded-xl border border-amber-900 bg-amber-950/30 p-3 text-xs text-amber-200">
            {requestsLoadError}
          </p>
        ) : null}
        {!secretChatsReady || !me ? null : displayedThreads.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-500">
            <MessageSquare className="h-10 w-10 mb-2 opacity-50" />
            <p className="text-sm">
              {inboxFolder === "requests"
                ? "No message requests."
                : "No chats found. Click top icon to start!"}
            </p>
          </div>
        ) : (
          displayedThreads.map((chat) => {
            const isSel = selected.includes(chat.id);
            const body = (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {selecting ? (
                    <span
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
                        isSel ? "border-pink-500 bg-pink-600" : "border-zinc-600"
                      }`}
                    >
                      {isSel ? <Check className="h-3 w-3" /> : null}
                    </span>
                  ) : null}
                   <div className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-tr from-purple-500 to-pink-500 flex items-center justify-center font-bold text-lg">
                    <ProfileAvatar user={{ full_name: chat.name, avatar_url: chat.avatar_url }} />
                  </div>
                   <div className="min-w-0 flex-1">
                     <h4 className="truncate font-semibold text-sm">{nameFor(chat.peerId, chat.name)}</h4>
                    <p className="text-xs text-gray-400 line-clamp-1">
                      <ProtectedCanvasText text={chat.lastMessage} maxLines={1} />
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-[10px] text-gray-500">
                    {chat.lastMessageAt
                      ? formatChatRelativeTime(chat.lastMessageAt, relativeNow)
                      : ""}
                  </span>
                  {chat.unreadCount && chat.unreadCount > 0 ? (
                    <span className="bg-pink-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                      {chat.unreadCount}
                    </span>
                  ) : null}
                </div>
              </>
            );

            if (selecting) {
              return (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => toggleSelect(chat.id)}
                  aria-pressed={isSel}
                  className={`flex w-full items-center justify-between rounded-xl p-3 text-left transition-colors ${
                    isSel ? "bg-zinc-800" : "hover:bg-zinc-900"
                  }`}
                >
                  {body}
                </button>
              );
            }

            if (inboxFolder === "requests") {
              return (
                <div key={chat.id} className="rounded-xl border border-zinc-800 bg-zinc-950">
                  <Link
                    to="/chat/$threadId"
                    params={{ threadId: chat.id }}
                    preload="intent"
                    data-tab-swipe-ignore="true"
                    onClick={() => {
                      if (me && chat.conversationId) {
                        const hintKey = chatConversationHintKey(chat.id, me);
                        if (hintKey) cacheSet(hintKey, chat.conversationId);
                        primeChatThreadOpen(chat.id, me);
                        document.documentElement.classList.add("yw-chat-fixed-open");
                        window.dispatchEvent(
                          new CustomEvent("yw:chat-thread-opened", { detail: { threadId: chat.id } }),
                        );
                      }
                    }}
                    className="flex items-center justify-between p-3"
                  >
                    {body}
                  </Link>
                  <div className="flex justify-end gap-2 px-3 pb-3">
                    <button
                      type="button"
                      disabled={requestActionId === chat.requestId}
                      onClick={() => void handleMessageRequest(chat, "decline")}
                      className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-50"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={requestActionId === chat.requestId}
                      onClick={() => void handleMessageRequest(chat, "accept")}
                      className="rounded-full bg-pink-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Accept
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <Link
                key={chat.id}
                to="/chat/$threadId"
                params={{ threadId: chat.id }}
                preload="intent"
                data-tab-swipe-ignore="true"
                onPointerDown={() => {
                  startPress(chat.id);
                  if (!selecting && me) {
                    primeChatThreadMessages(chat.id, me);
                    void router.preloadRoute({
                      to: "/chat/$threadId",
                      params: { threadId: chat.id },
                    }).catch(() => undefined);
                  }
                }}
                onPointerUp={cancelPress}
                onPointerLeave={cancelPress}
                onClick={(e) => {
                  if (longPressed.current) {
                    e.preventDefault();
                    longPressed.current = false;
                    return;
                  }
                  if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    if (me) primeChatThreadOpen(chat.id, me);
                    document.documentElement.classList.add("yw-chat-fixed-open");
                    setThreads((prev) => {
                      const next = prev.map((thread) =>
                        thread.id === chat.id ? { ...thread, unreadCount: 0 } : thread,
                      );
                      cacheChatThreads(me, next);
                      return next;
                    });
                    window.dispatchEvent(
                      new CustomEvent("yw:chat-thread-opened", { detail: { threadId: chat.id } }),
                    );
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelecting(true);
                  setSelected([chat.id]);
                }}
                className="flex items-center justify-between p-3 rounded-xl hover:bg-zinc-900 transition-colors"
              >
                {body}
              </Link>
            );
          })
        )}
      </div>

      {newChatOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">New chat</h2>
            <button
              onClick={() => setNewChatOpen(false)}
              aria-label="Close"
              className="rounded-full p-2 hover:bg-zinc-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="relative mb-4">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <input
              autoFocus
              value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)}
              placeholder="Search people by name or username"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2 pl-9 pr-4 text-sm focus:border-zinc-700 focus:outline-none"
            />
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto">
            {peopleLoading ? (
              <p className="py-6 text-center text-sm text-gray-500">Searching…</p>
            ) : peopleError ? (
              <p className="py-6 text-center text-sm text-red-300">{peopleError}</p>
            ) : people.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">No accounts found.</p>
            ) : (
              people.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={async () => {
                    const uid =
                      me ?? (await supabase.auth.getSession()).data.session?.user.id ?? null;
                    if (!uid) return;
                    setNewChatOpen(false);
                    void navigate({
                      to: "/chat/$threadId",
                      params: { threadId: dmThreadId(uid, p.id) },
                    });
                  }}
                  className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-zinc-900"
                >
                  <div className="h-11 w-11 rounded-full bg-gradient-to-tr from-purple-500 to-pink-500">
                    <ProfileAvatar
                      user={{
                        full_name: p.display_name,
                        username: p.username,
                        avatar_url: p.avatar_url,
                        profile_pic: p.profile_pic,
                        profile_image: p.profile_image,
                      }}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {nameFor(p.id, p.display_name || p.username || `User ${p.id.slice(0, 6)}`)}
                    </p>
                    {p.username ? (
                      <p className="truncate text-xs text-gray-400">@{p.username}</p>
                    ) : null}
                  </div>
                </button>

              ))
            )}
          </div>
        </div>
      ) : null}

      {incomingShareState.pending ? (
        <SendToYourWorldChatSheet
          key={incomingShareState.pending.id}
          share={incomingShareState.pending}
          recipients={shareRecipients}
          selectedThreadIds={incomingShareState.selectedThreadIds}
          onSelectionChange={setIncomingShareSelection}
          onCancel={() => {
            const cancelled = cancelIncomingShare();
            if (cancelled) void disposeIncomingSharedContent(cancelled);
          }}
          onSend={() => {
            const threadId = startIncomingShareSend(incomingShareState.selectedThreadIds);
            if (!threadId) return;
            document.documentElement.classList.add("yw-chat-fixed-open");
            void navigate({
              to: "/chat/$threadId",
              params: { threadId },
            }).catch((error) => {
              const cancelled = cancelIncomingShare();
              if (cancelled) void disposeIncomingSharedContent(cancelled);
              toast.error("Couldn't open that chat.");
              console.error("[android-share] recipient navigation failed", error);
            });
          }}
        />
      ) : null}
    </div>
  );
}
