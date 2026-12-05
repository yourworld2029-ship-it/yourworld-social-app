import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { ChatViewport } from "@/components/yw/ChatViewport";
import { createChatBottomAnchor } from "@/lib/chat-bottom-anchor";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { ChatOpeningShell, ChatOpeningPending } from "@/components/yw/ChatOpeningShell";
import { CHAT_ROUTE_PENDING_MS } from "@/lib/chat-entry-loading";
import { AppLauncher } from "@capacitor/app-launcher";
import { Capacitor } from "@capacitor/core";
import {
  ArrowLeft, Phone, Video, MoreVertical, ChevronRight, Palette, Image as ImageIcon,
  Mic, Send, Smile, Play, Pause, X,
  Pencil, Lock, EyeOff, Clock, Camera, BellOff, UserX, Flag, Shield, Maximize2,
  Trash2, CheckCheck, Check, Crop, Type, Sparkles, Repeat2, Copy, Forward, Languages, Search
} from "lucide-react";
import {
  PHOTO_FILTERS, TEXT_COLORS, STICKER_EMOJIS, cropImage, renderPhoto,
  type Overlay,
} from "@/components/yw/chat/photo-editor";
import { needsProtectionWarning, PLATFORM_PROTECTION_WARNING_TITLE, PLATFORM_PROTECTION_WARNING_BODY } from "@/lib/chat-compliance";
import { LazyImage } from "@/components/yw/LazyImage";
import { ChatCameraCapture } from "@/components/yw/ChatCameraCapture";
import { ChatMediaZoomSurface } from "@/components/yw/ChatMediaZoomSurface";
import { ChatVideoPlayer } from "@/components/yw/ChatVideoPlayer";
import {
  ChatVideoBubbleThumbnail,
  generateChatVideoPoster,
} from "@/components/yw/ChatVideoBubbleThumbnail";
import { ProfileAvatar } from "@/components/yw/ProfileAvatar";
import {
  ProtectedCanvasImage,
  ProtectedCanvasText,
} from "@/components/yw/ProtectedCanvasContent";
import { ChatMessageText } from "@/components/yw/ChatRichLinkCard";
import { ChatMessageErrorBoundary } from "@/components/yw/ChatMessageErrorBoundary";
import { compressImageDataUrl, compressImageFile } from "@/lib/image-compress";
import {
  CHAT_VIDEO_AUDIO_BITRATE,
  compressVideoBlobToBudget,
  getChatVideoOptimizationProfile,
} from "@/lib/video-compression";
import {
  getCompactVideoInputSizeError,
  MAX_CHAT_VIDEO_INPUT_BYTES,
} from "@/lib/video-upload-limits";
import {
  compressNativeVideoBlob,
  supportsNativeVideoOptimization,
} from "@/lib/native-video-optimization";
import { useMyProfile } from "@/lib/profile-data";
import { useAuth } from "@/lib/auth-store";
import {
  cleanupChatRealtimeChannel,
  useThreadMessages,
  useThreadPeer,
  dmThreadId,
  resolveThreadPeer,
  reportSocialUser,
  resolveMediaUrl,
} from "@/lib/social-data";
import { supabase } from "@/integrations/supabase/client";
import { mediaApiUrl } from "@/lib/media-api-url";
import { useThreadPresence } from "@/lib/presence";
import { registerActiveChatView } from "@/lib/active-chat";
import { useCall } from "@/lib/call-store";
import { fetchMomentById, type NewMoment } from "@/lib/moment-store";
import { useMoments } from "@/lib/moment-context";
import { formatChatRelativeTime } from "@/lib/chat-time";
import { clearChatPreviewForThread } from "@/lib/chat-inbox";
import { cacheGet, cacheSet } from "@/lib/local-cache";
import { useChatNames, setChatNameLocal } from "@/lib/chat-names";
import { setAndroidActiveChatConversation } from "@/lib/call-push-native";
import { disposeIncomingSharedContent } from "@/lib/android-share-intent";
import { sendIncomingShareToChat } from "@/lib/chat-external-share";
import {
  completeIncomingShareForThread,
  getIncomingShareForThread,
} from "@/lib/incoming-share-store";
import { useChatSettings } from "@/lib/chat-settings";
import {
  getThreadCachePolicy,
  setThreadCacheProtection,
} from "@/lib/chat-cache-security";
import {
  consumeSecretChatUnlock,
  hasSecretChatUnlock,
  hashPin,
  isValidSecretCode,
  randomPinSalt,
  verifyPin,
} from "@/lib/secret-chats";
import { PinDialog } from "@/components/yw/PinDialog";
import { toast } from "sonner";
import { isChatMediaDoubleTap } from "@/lib/chat-media-gestures";
import { CHILD_SAFETY_REPORT_REASON } from "@/lib/moderation-policy";
import {
  acceptSocialMessageRequest,
  declineSocialMessageRequest,
  loadSocialMessageRequest,
  type SocialMessageRequest,
} from "@/lib/social-message-requests";
import {
  AUTO_DELETE_OPTIONS,
  VANISH_TIMER_OPTIONS,
  autoDeleteLabel,
  formatVanishCountdown,
  normalizeAutoDeleteSetting,
  vanishDelaySecondsFromMetadata,
} from "@/lib/auto-delete";
import { useAppLanguage, type AppLanguage } from "@/lib/app-language";
import { translateComment } from "@/lib/translate-comment";
import {
  isChatProtectionDecisionReady,
  isNativeAndroid,
  listenForAndroidCaptureEvents,
  shouldHideAndroidChatUntilSecure,
  useAndroidChatSecureFlag,
} from "@/lib/native-privacy";
import {
  STORAGE_BUCKETS,
  uploadSourceWithProgress,
  uploadWithProgress,
} from "@/lib/storage-upload";

export const Route = createFileRoute("/_authenticated/chat/$threadId")({
  pendingComponent: ChatOpeningPending,
  pendingMs: CHAT_ROUTE_PENDING_MS,
  pendingMinMs: 0,
  component: ChatThreadPage,
  errorComponent: ChatThreadErrorFallback,
});

type Message = {
  id: string;
  text?: string;
  image?: string;
  audio?: string;
  mediaKind?: "image" | "video" | "audio";
  mediaMimeType?: string;
  sharedMedia?: SharedMediaPreview;
  collaborationInvite?: {
    inviteId: string;
    postId: string;
    status: "pending" | "accepted" | "declined" | "removed" | "expired";
  };
  reelTag?: {
    postId: string;
    taggedUserId: string;
    status: "active" | "removed";
  };
  sender: "me" | "them";
  system?: boolean;
  captureEventId?: string;
  time: string;
  ts: number;
  local?: boolean;
  uploadProgress?: number;
  localPosterUrl?: string;
  read?: boolean;
  viewOnce?: boolean;
  opened?: boolean;
  isMomentReply?: boolean;
  isMomentMention?: boolean;
  momentId?: string;
  momentMediaUrl?: string;
  momentThumbnailUrl?: string;
  momentCreatedAt?: string;
  momentExpiresAt?: string;
  momentKind?: "photo" | "video" | "text";
  deletingAt?: number;
  replyTo?: ReplyPreview;
};

const recentPlainChatMessages = new Map<string, Message[]>();

function plainChatMessageCacheKey(userId: string, threadId: string) {
  return `${userId}:${threadId}`;
}

const SOCIAL_USER_REPORT_REASONS = [
  "Spam",
  "Harassment",
  "Inappropriate Content",
  "Scams",
  CHILD_SAFETY_REPORT_REASON,
] as const;

type ReplyPreview = {
  id: string;
  author?: string;
  text?: string;
  mediaKind?: "image" | "video" | "audio";
};

type ForwardPayload = {
  content: string;
  media_url?: string | null;
  voice_note_url?: string | null;
  metadata?: Record<string, unknown> | null;
};

type ForwardRecipient = {
  id: string;
  threadId: string;
  name: string;
  avatarUrl: string | null;
};

type MessageTranslationState = {
  language: AppLanguage;
  text: string;
  loading: boolean;
  visible: boolean;
  alreadyInTargetLanguage?: boolean;
};

const pendingChatForwards = new Map<string, ForwardPayload>();

function readHiddenMessageIds(storageKey: string | null): string[] {
  if (!storageKey) return [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

type SharedMessageReaction = { messageId: string; userId: string };
type MessageReactionOverrides = Record<string, boolean>;

function readLikedMessageIds(storageKey: string | null): string[] {
  return readHiddenMessageIds(storageKey);
}

function readMessageReactionOverrides(storageKey: string | null): MessageReactionOverrides {
  if (!storageKey) return {};
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, boolean] =>
        typeof entry[0] === "string" && typeof entry[1] === "boolean",
      ),
    );
  } catch {
    return {};
  }
}

function applyMessageReactionOverrides(
  rows: SharedMessageReaction[],
  userId: string,
  overrides: MessageReactionOverrides,
): SharedMessageReaction[] {
  const merged = new Map<string, SharedMessageReaction>(
    rows.map((row) => [`${row.userId}:${row.messageId}`, row]),
  );
  for (const [messageId, liked] of Object.entries(overrides)) {
    const key = `${userId}:${messageId}`;
    if (liked) merged.set(key, { messageId, userId });
    else merged.delete(key);
  }
  return [...merged.values()];
}

type ChatBubbleThemeId = "sunset-rose" | "ocean-breeze" | "midnight-amethyst";
type ChatBubbleThemeState = {
  storageKey: string | null;
  theme: ChatBubbleThemeId | null;
};

const CHAT_BUBBLE_THEMES: Array<{
  id: ChatBubbleThemeId;
  label: string;
  swatchClass: string;
  bubbleClass: string;
}> = [
  {
    id: "sunset-rose",
    label: "Sunset Rose",
    swatchClass: "bg-gradient-to-r from-pink-500 to-violet-400",
    bubbleClass: "bg-gradient-to-br from-pink-500 via-fuchsia-500 to-violet-400",
  },
  {
    id: "ocean-breeze",
    label: "Ocean Breeze",
    swatchClass: "bg-gradient-to-r from-cyan-400 to-blue-700",
    bubbleClass: "bg-gradient-to-br from-cyan-400 via-sky-500 to-blue-700",
  },
  {
    id: "midnight-amethyst",
    label: "Midnight Amethyst",
    swatchClass: "bg-gradient-to-r from-violet-950 to-fuchsia-400",
    bubbleClass: "bg-gradient-to-br from-violet-950 via-purple-800 to-fuchsia-400",
  },
];

function isChatBubbleThemeId(value: string | null): value is ChatBubbleThemeId {
  return CHAT_BUBBLE_THEMES.some((theme) => theme.id === value);
}

function isRenderableChatMessage(value: unknown): value is Message {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<Message>;
  return (
    typeof message.id === "string" &&
    message.id.trim().length > 0 &&
    (message.sender === "me" || message.sender === "them") &&
    typeof message.ts === "number" &&
    Number.isFinite(message.ts)
  );
}

type MomentReplyMoment = {
  id: string;
  kind?: "photo" | "video" | "text";
  media?: unknown;
  archived: boolean;
  expiresAt?: number;
};

type MomentReplyPreview = {
  available: boolean;
  mediaUrl: string | null;
  posterUrl: string | null;
  kind?: "photo" | "video" | "text";
};

function safeMomentMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (!url) return null;
  if (
    /^https?:\/\//i.test(url) ||
    /^blob:/i.test(url) ||
    /^data:(?:image|video)\//i.test(url) ||
    url.startsWith("/storage/v1/object/") ||
    (!/^[a-z][a-z\d+.-]*:/i.test(url) && !url.startsWith("/") && !url.startsWith("//"))
  ) {
    return url;
  }
  return null;
}

function resolveMomentReplyPreview(
  message: Message,
  moments: readonly MomentReplyMoment[],
  now = Date.now(),
): MomentReplyPreview {
  const moment = message.momentId
    ? moments.find((candidate) => candidate.id === message.momentId)
    : undefined;
  const snapshotExpiresAt = message.momentExpiresAt
    ? Date.parse(message.momentExpiresAt)
    : Number.NaN;
  const expiresAt = moment?.expiresAt;
  const mediaUrl =
    safeMomentMediaUrl(message.momentMediaUrl) ??
    safeMomentMediaUrl(moment?.media);
  const kind = message.momentKind ?? moment?.kind;
  const activeMoment = moment
    ? !moment.archived &&
      typeof expiresAt === "number" &&
      Number.isFinite(expiresAt) &&
      expiresAt > now
    : message.isMomentMention &&
      Number.isFinite(snapshotExpiresAt) &&
      snapshotExpiresAt > now;
  const available = Boolean(activeMoment && (mediaUrl || kind === "text"));

  return {
    available,
    mediaUrl: available ? mediaUrl : null,
    posterUrl: available
      ? safeMomentMediaUrl(message.momentThumbnailUrl)
      : null,
    kind,
  };
}

function MomentReplyCard({
  message,
  preview,
  onOpen,
  onReshare,
  resharing,
}: {
  message: Message;
  preview: MomentReplyPreview;
  onOpen: (message: Message) => void;
  onReshare?: (message: Message) => void;
  resharing?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [renderedMediaUrl, setRenderedMediaUrl] = useState<string | null>(
    preview.mediaUrl,
  );
  const [renderedPosterUrl, setRenderedPosterUrl] = useState<string | null>(
    preview.posterUrl,
  );
  useEffect(() => {
    let active = true;
    setFailedUrl(null);
    if (!message.isMomentMention) {
      setRenderedMediaUrl(preview.mediaUrl);
      setRenderedPosterUrl(null);
      return () => {
        active = false;
      };
    }
    setRenderedMediaUrl(
      preview.mediaUrl &&
        (/^[a-z][a-z\d+.-]*:/i.test(preview.mediaUrl) ||
          preview.mediaUrl.startsWith("/"))
        ? preview.mediaUrl
        : null,
    );
    setRenderedPosterUrl(
      preview.posterUrl &&
        (/^[a-z][a-z\d+.-]*:/i.test(preview.posterUrl) ||
          preview.posterUrl.startsWith("/"))
        ? preview.posterUrl
        : null,
    );
    if (preview.mediaUrl) {
      void resolveMediaUrl(preview.mediaUrl, "moments")
        .then((url) => {
          if (active) setRenderedMediaUrl(url);
        })
        .catch(() => {
          if (active) setRenderedMediaUrl(preview.mediaUrl);
        });
    }
    if (preview.posterUrl) {
      void resolveMediaUrl(preview.posterUrl, "moments")
        .then((url) => {
          if (active) setRenderedPosterUrl(url);
        })
        .catch(() => {
          if (active) setRenderedPosterUrl(preview.posterUrl);
        });
    }
    return () => {
      active = false;
    };
  }, [message.isMomentMention, preview.mediaUrl, preview.posterUrl]);

  const canOpen =
    preview.available &&
    (Boolean(renderedMediaUrl) || preview.kind === "text") &&
    failedUrl !== (renderedMediaUrl ?? preview.mediaUrl);
  const canReshare =
    Boolean(message.isMomentMention && message.sender === "them" && preview.available && onReshare);

  if (!message.isMomentMention) {
    return (
      <button
        type="button"
        disabled={!canOpen}
        onClick={(event) => {
          event.stopPropagation();
          if (canOpen) onOpen(message);
        }}
        data-testid="moment-reply-strip"
        className={`group mb-2 flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.06] p-1.5 text-left focus:outline-none focus:ring-2 focus:ring-white/60 ${
          canOpen
            ? "transition hover:border-white/20 hover:bg-white/[0.09]"
            : "cursor-default opacity-80"
        }`}
        aria-label={canOpen ? "Open replied Moment" : "Moment unavailable"}
      >
        <span className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-zinc-900 text-[9px] text-zinc-400 ring-1 ring-white/15">
          {canOpen && renderedMediaUrl ? (
            preview.kind === "video" ? (
              <video
                src={renderedMediaUrl}
                muted
                playsInline
                preload="none"
                onError={() => setFailedUrl(preview.mediaUrl)}
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={renderedMediaUrl}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setFailedUrl(preview.mediaUrl)}
                className="h-full w-full object-cover"
              />
            )
          ) : (
            <span aria-hidden="true">Unavailable</span>
          )}
          {canOpen && (
            <span className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/10 to-transparent" />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-white/90">
          {canOpen
            ? `Replying to ${
                preview.kind === "video" ? "video" : preview.kind === "photo" ? "photo" : ""
              } Moment`.replace("  ", " ")
            : "Moment unavailable"}
        </span>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/55 transition group-hover:translate-x-0.5 group-hover:text-white/80">
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      </button>
    );
  }

  return (
    <div
      data-testid="moment-reply-strip"
      className="mb-2 w-full min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/45 shadow-lg shadow-black/25 backdrop-blur-xl"
    >
      <button
        type="button"
        disabled={!canOpen}
        onClick={(event) => {
          event.stopPropagation();
          if (canOpen) onOpen(message);
        }}
        className={`group relative block aspect-[4/5] w-full overflow-hidden bg-zinc-900 text-left focus:outline-none focus:ring-2 focus:ring-white/70 ${
          canOpen
            ? "cursor-pointer"
            : "cursor-default"
        }`}
        aria-label={canOpen ? "Open mentioned Moment" : "Moment unavailable"}
      >
        <span className="absolute inset-0 grid place-items-center bg-zinc-900 text-xs text-zinc-400">
          {canOpen && renderedMediaUrl ? (
            preview.kind === "video" ? (
              <video
                src={renderedMediaUrl}
                poster={renderedPosterUrl ?? undefined}
                muted
                playsInline
                preload="metadata"
                onError={() =>
                  setFailedUrl(renderedMediaUrl ?? preview.mediaUrl)
                }
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
              />
            ) : (
              <img
                src={renderedPosterUrl ?? renderedMediaUrl}
                alt="Moment preview"
                loading="lazy"
                decoding="async"
                onError={() =>
                  setFailedUrl(renderedMediaUrl ?? preview.mediaUrl)
                }
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
              />
            )
          ) : canOpen && preview.kind === "text" ? (
            <span className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-fuchsia-950 via-violet-950 to-zinc-950 px-6 text-center text-white">
              <Type size={24} aria-hidden="true" />
              <span className="line-clamp-4 text-sm font-medium leading-6">
                Text Moment
              </span>
            </span>
          ) : (
            <span aria-hidden="true">Moment unavailable</span>
          )}
        </span>
        {canOpen && (
          <>
            <span className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/55" />
            <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/20 bg-black/30 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-white/90 shadow-sm backdrop-blur-md">
              Moment
            </span>
            <span className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 text-left text-xs font-semibold text-white drop-shadow">
              <span>Open moment</span>
              <ChevronRight size={16} aria-hidden="true" />
            </span>
          </>
        )}
        <span className="sr-only">
          {canOpen ? "Open the Moment shared with you" : "Moment unavailable"}
        </span>
      </button>
      {canReshare ? (
        <div className="border-t border-white/10 bg-white/[0.035] p-2.5">
          <button
            type="button"
            disabled={resharing}
            onClick={(event) => {
              event.stopPropagation();
              onReshare?.(message);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-bold text-zinc-950 shadow-md shadow-black/20 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            data-testid="button-add-mentioned-moment"
          >
            <Repeat2 size={15} strokeWidth={2.5} aria-hidden="true" />
            {resharing ? "Adding…" : "Add to your moment"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ChatThreadErrorFallback({
  error,
  reset,
}: {
  error: unknown;
  reset: () => void;
}) {
  const navigate = useNavigate();
  console.error("[chat] conversation view failed", error);
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background p-6 text-foreground">
      <section
        aria-labelledby="chat-error-title"
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-xl"
        role="alert"
      >
        <h1 id="chat-error-title" className="text-lg font-semibold">
          Chat couldn’t be opened
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This conversation hit a display problem. Your messages have not been changed.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            className="rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            onClick={reset}
            type="button"
          >
            Try again
          </button>
          <button
            className="rounded-xl border border-border px-4 py-2 text-sm font-medium"
            onClick={() => {
              if (window.history.length > 1) window.history.back();
              else void navigate({ to: "/" });
            }}
            type="button"
          >
            Go back
          </button>
        </div>
      </section>
    </main>
  );
}

async function sendCaptureAlertSafely(
  channel: ReturnType<typeof supabase.channel>,
  event: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  try {
    const status = await channel.send({ type: "broadcast", event, payload });
    if (status !== "ok") {
      console.warn("[chat-capture] broadcast was not accepted", status);
      return false;
    }
    return true;
  } catch (cause) {
    console.warn("[chat-capture] broadcast threw", cause);
    return false;
  }
}

async function sendCaptureAlertPushSafely(payload: Record<string, unknown>) {
  try {
    const { data, error } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (error || !accessToken) return;
    const response = await fetch(mediaApiUrl("/api/capture-alerts/push"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conversationId: payload.chatId,
        kind: payload.kind,
        eventId: payload.eventId,
      }),
      keepalive: true,
    });
    if (!response.ok) {
      console.warn("[chat-capture] background alert delivery is pending");
    }
  } catch (cause) {
    console.warn("[chat-capture] could not request background alert delivery", cause);
  }
}

type SharedMediaPreview = {
  id: string;
  kind: "video" | "reel";
  title: string;
  thumbnailUrl: string | null;
  thumbnailBucket: "reels" | "videos" | "thumbnails";
};

function sharedMediaFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): SharedMediaPreview | undefined {
  const raw = metadata?.shared_media;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.id !== "string" ||
    !/^[a-zA-Z0-9-]+$/.test(value.id) ||
    (value.kind !== "video" && value.kind !== "reel")
  ) {
    return undefined;
  }

  const thumbnailUrl =
    typeof value.thumbnail_url === "string" &&
    !/^(?:javascript|data|vbscript):/i.test(value.thumbnail_url.trim())
      ? value.thumbnail_url
      : null;
  const thumbnailBucket =
    value.thumbnail_bucket === "reels" ||
    value.thumbnail_bucket === "videos" ||
    value.thumbnail_bucket === "thumbnails"
      ? value.thumbnail_bucket
      : value.kind === "reel"
        ? "reels"
        : "videos";

  return {
    id: value.id,
    kind: value.kind,
    title:
      typeof value.title === "string" && value.title.trim()
        ? value.title.trim()
        : value.kind === "reel"
          ? "YourWorld Reel"
          : "YourWorld video",
    thumbnailUrl,
    thumbnailBucket,
  };
}

function SharedMediaMessageCard({
  media,
  onOpen,
}: {
  media: SharedMediaPreview;
  onOpen: (media: SharedMediaPreview) => void;
}) {
  const [poster, setPoster] = useState<string | null>(null);
  const posterRetryRef = useRef(0);

  useEffect(() => {
    let alive = true;
    posterRetryRef.current = 0;
    setPoster(null);
    if (!media.thumbnailUrl) {
      return () => {
        alive = false;
      };
    }
    void resolveMediaUrl(media.thumbnailUrl, media.thumbnailBucket)
      .then((url) => {
        if (alive) setPoster(url || null);
      })
      .catch(() => {
        if (alive) setPoster(media.thumbnailUrl);
      });
    return () => {
      alive = false;
    };
  }, [media.thumbnailBucket, media.thumbnailUrl]);

  return (
    <button
      type="button"
      data-testid="shared-media-card"
      aria-label={`Play ${media.kind === "reel" ? "Reel" : "video"}: ${media.title}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(media);
      }}
      className="group mt-2.5 block w-full max-w-[280px] overflow-hidden rounded-2xl border border-white/10 bg-[#090a0e] text-left shadow-lg transition-transform active:scale-[0.99]"
    >
      <span className="relative block aspect-video w-full overflow-hidden bg-zinc-950">
        {poster ? (
          <img
            src={poster}
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="async"
            onError={() => {
              if (posterRetryRef.current > 0) {
                setPoster(null);
                return;
              }
              posterRetryRef.current += 1;
              const thumbnailUrl = media.thumbnailUrl;
              if (!thumbnailUrl) {
                setPoster(null);
                return;
              }
              void resolveMediaUrl(
                thumbnailUrl,
                media.thumbnailBucket,
                true,
              )
                .then((freshUrl) => {
                  setPoster(freshUrl && freshUrl !== poster ? freshUrl : null);
                })
                .catch(() => setPoster(null));
            }}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <span className="absolute inset-0 grid place-items-center bg-gradient-to-br from-violet-950/70 via-zinc-950 to-fuchsia-950/40">
            <Play className="h-8 w-8 fill-white/20 text-white/75" />
          </span>
        )}
        <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent" />
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-11 w-11 place-items-center rounded-full border border-white/35 bg-white/15 text-white shadow-xl backdrop-blur-md transition-transform group-hover:scale-105">
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          </span>
        </span>
      </span>
      <span className="block min-w-0 px-3 py-2.5 text-left">
        <span className="block truncate text-sm font-semibold leading-5 text-white">
          {media.title}
        </span>
        <span className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
          <span>{media.kind === "reel" ? "Reel" : "Video"}</span>
          <span aria-hidden="true" className="text-zinc-600">·</span>
          <span>YourWorld</span>
        </span>
      </span>
    </button>
  );
}

const MISSED_CALL_PATTERN = /^Missed(?: (Audio|Voice|Video))? Call$/i;
const CALL_LOG_PATTERN =
  /^(?:Missed(?: (?:Audio|Voice|Video))? Call|(?:Audio|Video) Call ended • \d{2}:\d{2})$/i;

function missedCallTypeFromText(text: string | undefined): "audio" | "video" | null {
  if (!text) return null;
  const match = MISSED_CALL_PATTERN.exec(text.trim());
  if (!match) return null;
  return match[1]?.toLowerCase() === "video" ? "video" : "audio";
}

function formatVoiceNoteDuration(duration: number): string {
  const totalSeconds = Math.ceil(duration);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function MissedCallPill({
  text,
  timestamp,
  now,
}: {
  text: string | undefined;
  timestamp: number;
  now: number;
}) {
  const callType = missedCallTypeFromText(text);
  if (!callType) return null;
  const CallIcon = callType === "video" ? Video : Phone;

  return (
    <p
      data-testid={`missed-${callType}-call-pill`}
      className="mx-auto flex w-fit max-w-[90%] items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.045] px-2.5 py-1 text-[10px] font-medium text-zinc-300 shadow-sm"
    >
      <CallIcon size={13} aria-hidden="true" className="shrink-0 text-zinc-400" />
      <span className="whitespace-nowrap">Missed {callType} call</span>
      <span aria-hidden="true" className="text-zinc-600">·</span>
      <time dateTime={new Date(timestamp).toISOString()} className="whitespace-nowrap text-zinc-500">
        {formatChatRelativeTime(timestamp, now)}
      </time>
    </p>
  );
}

function mediaKindFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
  mediaUrl?: string | null,
  audioUrl?: string | null,
): Message["mediaKind"] {
  if (audioUrl) return "audio";
  const declared = [metadata?.media_type, metadata?.mime_type, metadata?.content_type]
    .find((value): value is string => typeof value === "string")
    ?.toLowerCase();
  if (declared?.startsWith("video")) return "video";
  if (declared?.startsWith("audio")) return "audio";
  if (declared?.startsWith("image")) return "image";
  if (mediaUrl && /\.(mp4|m4v|mov|webm)(?:[?#]|$)/i.test(mediaUrl)) return "video";
  return mediaUrl ? "image" : undefined;
}

function mediaMimeTypeFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
  mediaUrl?: string | null,
) {
  const declared = [metadata?.media_type, metadata?.mime_type, metadata?.content_type]
    .find((value): value is string => typeof value === "string")
    ?.toLowerCase();
  if (declared?.startsWith("video/")) return declared;
  if (mediaUrl && /\.mp4(?:[?#]|$)/i.test(mediaUrl)) return "video/mp4";
  if (mediaUrl && /\.webm(?:[?#]|$)/i.test(mediaUrl)) return "video/webm";
  if (mediaUrl && /\.mov(?:[?#]|$)/i.test(mediaUrl)) return "video/quicktime";
  if (mediaUrl && /\.m4v(?:[?#]|$)/i.test(mediaUrl)) return "video/x-m4v";
  return undefined;
}

function messageAttachmentKind(message: Message): "image" | "video" {
  return message.mediaKind === "video" ||
    Boolean(message.image && /\.(mp4|m4v|mov|webm)(?:[?#]|$)/i.test(message.image))
    ? "video"
    : "image";
}

function replyPreviewFromMetadata(metadata: Record<string, unknown> | null | undefined): ReplyPreview | undefined {
  const raw = metadata?.reply_to;
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || !value.id) return undefined;
  const mediaKind =
    value.mediaKind === "image" || value.mediaKind === "video" || value.mediaKind === "audio"
      ? value.mediaKind
      : undefined;
  return {
    id: value.id,
    author: typeof value.author === "string" ? value.author : undefined,
    text: typeof value.text === "string" ? value.text : undefined,
    mediaKind,
  };
}

function replyPreviewLabel(reply: ReplyPreview) {
  if (reply.text?.trim()) return reply.text;
  if (reply.mediaKind === "video") return "Video";
  if (reply.mediaKind === "audio") return "Voice note";
  if (reply.mediaKind === "image") return "Image";
  return "Message";
}

function ReplyQuote({
  reply,
  className = "",
}: {
  reply: ReplyPreview;
  className?: string;
}) {
  return (
    <div className={`border-l-2 border-white/50 bg-black/15 px-2.5 py-1.5 text-left ${className}`}>
      <span className="block truncate text-[10px] font-bold text-white/65">
        {reply.author || "Reply"}
      </span>
      <span className="mt-0.5 block truncate text-xs text-white/90">
        <ProtectedCanvasText text={replyPreviewLabel(reply)} maxLines={1} />
      </span>
    </div>
  );
}

function MenuItem({
  icon, label, onClick, state, danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  state?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={state}
      className={`w-full text-left px-3 py-2.5 text-xs font-semibold rounded-xl flex items-center gap-3 ${
        danger ? "text-red-400 hover:bg-red-950/40" : "text-zinc-200 hover:bg-zinc-800/80"
      }`}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {state !== undefined && (
        <span className={`h-4 w-7 rounded-full transition-colors ${state ? "bg-purple-600" : "bg-zinc-700"} relative`}>
          <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${state ? "left-3.5" : "left-0.5"}`} />
        </span>
      )}
    </button>
  );
}

function ChatThreadPage() {
  return <NativeChatThreadPage />;
}

function NativeChatThreadPage() {
  const { user: authUser } = useAuth();
  const { language } = useAppLanguage();
  const { profile: myProfile } = useMyProfile();
  const { moments, addMoment } = useMoments();
  const currentUserName = myProfile.display_name || myProfile.username || "YourWorld user";
  const watermarkUsername = myProfile.username?.trim().replace(/^@+/, "") || "user";
  const navigate = useNavigate();
  const router = useRouter();
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const cameraCapturedPhotoRef = useRef<File | null>(null);
  const cameraCapturedPhotoPreviewRef = useRef<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [recordedVideo, setRecordedVideo] = useState<{
    file: File;
    url: string;
    posterUrl: string | null;
  } | null>(null);
  const [isSendingCameraPhoto, setIsSendingCameraPhoto] = useState(false);
  const [isSendingCameraVideo, setIsSendingCameraVideo] = useState(false);
  const [resharingMomentId, setResharingMomentId] = useState<string | null>(null);
  const cameraPhotoSendInFlightRef = useRef(false);
  const cameraVideoSendInFlightRef = useRef(false);
  const momentReshareInFlightRef = useRef<string | null>(null);
  const [protectionWarning, setProtectionWarning] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [isHD, setIsHD] = useState(true);
  const [selectedFilter, setSelectedFilter] = useState("normal");
  const [showFilters, setShowFilters] = useState(false);

  const filters = PHOTO_FILTERS;

  // Editor tools
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [activeTool, setActiveTool] = useState<null | "crop" | "emoji" | "text">(null);
  const [textColor, setTextColor] = useState(TEXT_COLORS[0]);
  const [textDraft, setTextDraft] = useState("");
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const cropStart = useRef<{ x: number; y: number } | null>(null);
  const dragId = useRef<string | null>(null);
  const imageBoxRef = useRef<HTMLDivElement>(null);
  const [openedOnce, setOpenedOnce] = useState<string[]>([]);
  const [viewOnceOpen, setViewOnceOpen] = useState<{
    id: string;
    url: string;
    kind: "image" | "video" | "audio";
    revokeUrl: boolean;
    mimeType?: string;
  } | null>(null);
  const [sentMediaViewer, setSentMediaViewer] = useState<{
    messageId: string;
    url: string;
    kind: "image" | "video";
    mimeType?: string;
    posterUrl?: string;
  } | null>(null);
  const [openingViewOnceId, setOpeningViewOnceId] = useState<string | null>(null);
  const [savingDisplayName, setSavingDisplayName] = useState(false);

  const handleClosePreview = () => {
    if (selectedImage?.startsWith("blob:")) { URL.revokeObjectURL(selectedImage); }
    cameraCapturedPhotoRef.current = null;
    cameraCapturedPhotoPreviewRef.current = null;
    setSelectedImage(null);
    setCaption("");
    setSelectedFilter("normal");
    setShowFilters(false);
    setOverlays([]);
    setActiveTool(null);
    setCropRect(null);
    setTextDraft("");
  };
  const { threadId } = Route.useParams();

  // Legacy links used the peer's user id as the thread id, which split the
  // conversation in two. Send those straight to the shared canonical thread.
  useEffect(() => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(threadId)) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user.id;
      if (!alive || !uid || uid === threadId) return;
      void navigate({
        to: "/chat/$threadId",
        params: { threadId: dmThreadId(uid, threadId) },
        replace: true,
      });
    }).catch((cause) => {
      if (alive) console.warn("[chat-route] could not validate thread route", cause);
    });
    return () => {
      alive = false;
    };
  }, [threadId, navigate]);

  const { startCall, clearCallHistory } = useCall();
  const {
    messages: dbMessages,
    currentUserId,
    send: sendToDb,
    conversationId,
    remove: removeFromDb,
    notifyHidden,
    clearForEveryone,
    markRead,
    markThreadRead,
    consumeViewOnce,
    purgeViewedMedia,
    loading: messagesLoading,
    loadingMore,
    hasMore,
    loadOlder,
  } = useThreadMessages(threadId, {
    staleTime: Infinity,
    initialUserId: authUser?.id ?? null,
  });
  const externalShareJobRef = useRef<string | null>(null);
  useEffect(() => {
    const queued = getIncomingShareForThread(threadId);
    if (!queued || !currentUserId || !conversationId || messagesLoading) return;
    const jobKey = `${queued.share.id}:${queued.index}:${threadId}`;
    if (externalShareJobRef.current === jobKey) return;
    externalShareJobRef.current = jobKey;

    void sendIncomingShareToChat(queued.share, currentUserId, threadId, sendToDb)
      .then(() => {
        const result = completeIncomingShareForThread(threadId, true);
        if (result.nextThreadId) {
          void navigate({
            to: "/chat/$threadId",
            params: { threadId: result.nextThreadId },
          });
          return;
        }
        if (!result.done || !result.share) return;
        void disposeIncomingSharedContent(result.share);
        document.documentElement.classList.remove("yw-chat-fixed-open");
        if (result.failedCount > 0) {
          toast.error(`Shared to ${result.sentCount} chats; ${result.failedCount} could not be sent.`);
        } else {
          toast.success(`Shared to ${result.sentCount} ${result.sentCount === 1 ? "chat" : "chats"}.`);
        }
        void navigate({ to: "/chat" });
      })
      .catch((error) => {
        console.error("[android-share] sending shared content failed", error);
        const result = completeIncomingShareForThread(threadId, false);
        if (result.nextThreadId) {
          void navigate({
            to: "/chat/$threadId",
            params: { threadId: result.nextThreadId },
          });
          return;
        }
        if (!result.done || !result.share) return;
        void disposeIncomingSharedContent(result.share);
        document.documentElement.classList.remove("yw-chat-fixed-open");
        toast.error(`Shared to ${result.sentCount} chats; ${result.failedCount} could not be sent.`);
        void navigate({ to: "/chat" });
      });
  }, [
    conversationId,
    currentUserId,
    messagesLoading,
    navigate,
    sendToDb,
    threadId,
  ]);
  const [messageRequest, setMessageRequest] = useState<SocialMessageRequest | null>(null);
  const [messageRequestLoading, setMessageRequestLoading] = useState(false);
  const [messageRequestAction, setMessageRequestAction] = useState<"accept" | "decline" | null>(null);
  useEffect(() => {
    if (!conversationId || !currentUserId) {
      setMessageRequest(null);
      setMessageRequestLoading(false);
      return;
    }
    let alive = true;
    setMessageRequestLoading(true);
    const refreshRequest = async () => {
      const result = await loadSocialMessageRequest(conversationId);
      if (!alive) return;
      if (result.error) {
        console.warn("[social-chat] request status could not be loaded", result.error);
      }
      setMessageRequest(result.data);
      setMessageRequestLoading(false);
    };
    void refreshRequest();
    const channel = supabase
      .channel(`social-dm-request-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "social_message_requests",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => void refreshRequest(),
      )
      .subscribe();
    return () => {
      alive = false;
      cleanupChatRealtimeChannel(channel, "message request status cleanup");
    };
  }, [conversationId, currentUserId]);
  const isPendingRequestRecipient =
    messageRequest?.status === "pending" &&
    messageRequest.recipient_id === currentUserId;
  const isPendingRequestSender =
    messageRequest?.status === "pending" &&
    messageRequest.requester_id === currentUserId;
  const isUnacceptedRequestRecipient =
    messageRequest !== null &&
    messageRequest.status !== "accepted" &&
    messageRequest.recipient_id === currentUserId;
  const isUnacceptedRequestSender =
    messageRequest !== null &&
    messageRequest.status !== "accepted" &&
    messageRequest.requester_id === currentUserId;
  const callsBlockedByMessageRequest =
    messageRequestLoading || isUnacceptedRequestRecipient || isUnacceptedRequestSender;
  const respondToMessageRequest = async (action: "accept" | "decline") => {
    if (!conversationId || !isPendingRequestRecipient || messageRequestAction) return;
    setMessageRequestAction(action);
    const result = action === "accept"
      ? await acceptSocialMessageRequest(conversationId)
      : await declineSocialMessageRequest(conversationId);
    setMessageRequestAction(null);
    if (result.error || !result.completed) {
      toast.error(result.error?.message ?? "Could not update this message request.");
      return;
    }
    if (action === "accept") {
      setMessageRequest((previous) => previous ? {
        ...previous,
        status: "accepted",
        accepted_at: new Date().toISOString(),
      } : previous);
      window.dispatchEvent(new Event("yw:chat-inbox-refresh"));
      toast.success("Message request accepted.");
      return;
    }
    setMessageRequest(null);
    window.dispatchEvent(new Event("yw:chat-inbox-refresh"));
    navigate({ to: "/chat" });
  };
  const cachedFirstUnreadId = currentUserId
    ? dbMessages.find(
        (message) =>
          message.receiver_id === currentUserId &&
          message.sender_id !== currentUserId &&
          message.is_read !== true &&
          message.is_system_message !== true,
      )?.id ?? null
    : null;
  const initialUnreadMessageRef = useRef<{
    threadId: string;
    messageId: string | null;
  } | null>({
    threadId,
    messageId: cachedFirstUnreadId,
  });
  const [initialUnreadReadyKey, setInitialUnreadReadyKey] = useState<string | null>(() =>
    currentUserId ? `${threadId}:${currentUserId}` : null,
  );
  const [, setInitialUnreadTargetRevision] = useState(0);
  const openViewOnce = useCallback(async (message: Message) => {
    if (
      !message.viewOnce ||
      message.sender !== "them" ||
      message.opened ||
      openedOnce.includes(message.id) ||
      openingViewOnceId !== null ||
      viewOnceOpen !== null
    ) {
      return;
    }
    const kind = message.audio
      ? "audio"
      : message.image
        ? messageAttachmentKind(message)
        : null;
    const source = message.audio ?? message.image;
    if (!kind || !source) {
      toast.error("This view-once media is unavailable.");
      return;
    }

    setOpeningViewOnceId(message.id);
    let localUrl: string | null = null;
    try {
      // Load the complete media locally before consuming the one-time view.
      // This prevents the server's five-second expiry from deleting a video
      // before Android's media player has buffered its first frame.
      const mediaResponse = await fetch(source, {
        cache: "no-store",
      });
      if (!mediaResponse.ok) {
        throw new Error("This media could not be loaded. Ask the sender to send it again.");
      }
      const mediaBlob = await mediaResponse.blob();
      if (mediaBlob.size === 0) {
        throw new Error("This media is empty or unavailable. Ask the sender to send it again.");
      }
      localUrl = URL.createObjectURL(mediaBlob);

      const consumed = await consumeViewOnce(message.id);
      if (consumed.error) {
        URL.revokeObjectURL(localUrl);
        localUrl = null;
        toast.error(consumed.error);
        return;
      }
      setOpenedOnce((current) =>
        current.includes(message.id) ? current : [...current, message.id],
      );
      setViewOnceOpen({
        id: message.id,
        url: localUrl,
        kind,
        revokeUrl: true,
        mimeType: kind === "video"
          ? mediaBlob.type || message.mediaMimeType
          : undefined,
      });
      localUrl = null;
      if (kind === "audio") {
        const cleanup = await purgeViewedMedia(message.id);
        if (cleanup.error) {
          toast.error("The voice note opened, but secure media cleanup is retrying.");
        }
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to open this view-once media.",
      );
    } finally {
      if (localUrl) URL.revokeObjectURL(localUrl);
      setOpeningViewOnceId(null);
    }
  }, [consumeViewOnce, openedOnce, openingViewOnceId, purgeViewedMedia, viewOnceOpen]);

  useEffect(() => {
    if (!viewOnceOpen?.revokeUrl) return;
    return () => URL.revokeObjectURL(viewOnceOpen.url);
  }, [viewOnceOpen]);
  useEffect(() => {
    if (!sentMediaViewer) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSentMediaViewer(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sentMediaViewer]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const keepScrollRef = useRef<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const [message, setMessage] = useState("");
  const [collaborationInviteStatuses, setCollaborationInviteStatuses] = useState<
    Record<string, "pending" | "accepted" | "declined" | "removed" | "expired">
  >({});
  const [reelTagStatuses, setReelTagStatuses] = useState<Record<string, "active" | "removed">>({});
  const [removingReelTagPostId, setRemovingReelTagPostId] = useState<string | null>(null);
  const [respondingCollaborationInviteId, setRespondingCollaborationInviteId] =
    useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyPreview | null>(null);
  const [swipeState, setSwipeState] = useState<{ id: string; offset: number } | null>(null);
  const [localMessages, setLocalMessages] = useState<Message[]>([]);
  const [hiddenIds, setHiddenIds] = useState<string[]>(() =>
    readHiddenMessageIds(
      currentUserId
        ? `yourworld:chat-hidden-message-ids:${currentUserId}:${threadId}`
        : null,
    ),
  );
  const [countdownNow, setCountdownNow] = useState(() => Date.now());
  const [relativeNow, setRelativeNow] = useState(() => Date.now());
  const lastIncomingScreenshotAtRef = useRef(0);
  const captureChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const captureChannelReadyRef = useRef(false);
  const pendingCaptureAlertsRef = useRef<Array<{
    event: "send_system_alert" | "USER_SCREENSHOT_TAKEN" | "USER_SCREEN_RECORDING_ALERT";
    payload: Record<string, unknown>;
  }>>([]);

  const fmtTime = (value: unknown) => {
    const timestamp =
      typeof value === "string" || typeof value === "number"
        ? new Date(value).getTime()
        : Number.NaN;
    if (!Number.isFinite(timestamp)) return "—";
    return new Date(timestamp).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  const messages = useMemo<Message[]>(() => {
    const fromDb: Message[] = (Array.isArray(dbMessages) ? dbMessages : []).flatMap(
      (candidate) => {
        if (!candidate || typeof candidate !== "object") return [];
        const m = candidate;
        const id = typeof m?.id === "string" ? m.id.trim() : "";
        const senderId = typeof m?.sender_id === "string" ? m.sender_id : "";
        const timestamp =
          typeof m?.created_at === "string" ? Date.parse(m.created_at) : Number.NaN;
        if (
          !id ||
          !senderId ||
          !currentUserId ||
          (m?.sender_id !== currentUserId && m?.receiver_id !== currentUserId) ||
          !Number.isFinite(timestamp)
        ) {
          return [];
        }
        const text = typeof m?.content === "string" ? m.content : undefined;
        const metadata =
          m?.metadata && typeof m.metadata === "object" && !Array.isArray(m.metadata)
            ? m.metadata
            : null;
        const previewMetadata =
          metadata?.preview &&
          typeof metadata.preview === "object" &&
          !Array.isArray(metadata.preview)
            ? (metadata.preview as Record<string, unknown>)
            : null;
        const expiresAt =
          typeof m?.expires_at === "string" ? Date.parse(m.expires_at) : Number.NaN;
        const vanishDelay = vanishDelaySecondsFromMetadata(metadata);
        const isMomentMention =
          metadata?.type === "moment_mention" ||
          metadata?.source === "moment_mention";
        const inviteId =
          metadata?.source === "reel_collaboration_invite" &&
          typeof metadata.invite_id === "string"
            ? metadata.invite_id
            : null;
        const invitePostId =
          inviteId && typeof metadata?.post_id === "string"
            ? metadata.post_id
            : null;
        const inviteStatus = metadata?.status;
        const reelTagPostId =
          metadata?.source === "reel_tag" && typeof metadata.post_id === "string"
            ? metadata.post_id
            : null;
        const taggedUserId =
          reelTagPostId && typeof metadata?.tagged_user_id === "string"
            ? metadata.tagged_user_id
            : null;
        const reelTagStatus = metadata?.status === "removed" ? "removed" : "active";
        const viewedAt =
          typeof m?.viewed_at === "string" ? Date.parse(m.viewed_at) : Number.NaN;
        const vanishExpiresAt =
          vanishDelay > 0 && Number.isFinite(viewedAt)
            ? viewedAt + vanishDelay * 1000
            : Number.NaN;
        return [
          {
            id,
            text,
            image: typeof m?.media_url === "string" ? m.media_url : undefined,
            audio: typeof m?.voice_note_url === "string" ? m.voice_note_url : undefined,
            mediaKind: mediaKindFromMetadata(metadata, m?.media_url, m?.voice_note_url),
            mediaMimeType: mediaMimeTypeFromMetadata(metadata, m?.media_url),
            sharedMedia: sharedMediaFromMetadata(metadata),
            ...(inviteId && invitePostId
              ? {
                  collaborationInvite: {
                    inviteId,
                    postId: invitePostId,
                    status:
                      inviteStatus === "accepted" ||
                      inviteStatus === "declined" ||
                      inviteStatus === "removed" ||
                      inviteStatus === "expired"
                        ? inviteStatus
                        : "pending",
                  },
                }
              : {}),
            ...(reelTagPostId && taggedUserId
              ? {
                  reelTag: {
                    postId: reelTagPostId,
                    taggedUserId,
                    status: reelTagStatus,
                  },
                }
              : {}),
            sender: m?.sender_id === currentUserId ? "me" : "them",
            system: m?.is_system_message === true || CALL_LOG_PATTERN.test(text ?? ""),
            captureEventId:
              typeof metadata?.capture_event_id === "string"
                ? metadata.capture_event_id
                : undefined,
            time: fmtTime(m?.created_at),
            ts: timestamp,
            read: m?.is_read === true,
            deletingAt:
              m?.auto_delete_mode === "after_view" &&
              m?.is_viewed === true &&
              (Number.isFinite(vanishExpiresAt) || Number.isFinite(expiresAt))
                ? Number.isFinite(vanishExpiresAt) ? vanishExpiresAt : expiresAt
                : undefined,
            viewOnce: metadata?.view_once === true || metadata?.view_once === "true",
            opened: m?.is_viewed === true,
            isMomentReply:
              metadata?.type === "moment_reply" ||
              isMomentMention ||
              typeof m?.moment_id === "string" ||
              typeof m?.moment_media_url === "string",
            isMomentMention,
            momentId:
              typeof m?.moment_id === "string"
                ? m.moment_id
                : typeof metadata?.moment_id === "string"
                  ? metadata.moment_id
                  : undefined,
            momentMediaUrl:
              typeof m?.moment_media_url === "string"
                ? m.moment_media_url
                : typeof metadata?.moment_media_url === "string"
                  ? metadata.moment_media_url
                : typeof previewMetadata?.media_url === "string"
                  ? previewMetadata.media_url
                    : undefined,
            momentThumbnailUrl:
              typeof previewMetadata?.thumbnail_url === "string"
                ? previewMetadata.thumbnail_url
                : undefined,
            momentCreatedAt:
              typeof m?.moment_created_at === "string"
                ? m.moment_created_at
                : typeof metadata?.moment_created_at === "string"
                  ? metadata.moment_created_at
                  : undefined,
            momentExpiresAt:
              typeof metadata?.moment_expires_at === "string"
                ? metadata.moment_expires_at
                : typeof previewMetadata?.expires_at === "string"
                  ? previewMetadata.expires_at
                  : undefined,
            replyTo: replyPreviewFromMetadata(metadata),
            momentKind:
              previewMetadata?.kind === "photo" ||
              previewMetadata?.kind === "video" ||
              previewMetadata?.kind === "text"
                ? previewMetadata.kind
                : undefined,
          },
        ];
      },
    );
    const persistedCaptureIds = new Set(
      fromDb.map((message) => message.captureEventId).filter((id): id is string => Boolean(id)),
    );
    const cachedDuringNetworkRefresh =
      fromDb.length === 0 &&
      localMessages.length === 0 &&
      messagesLoading &&
      currentUserId &&
      getThreadCachePolicy(threadId).phase === "plain"
        ? recentPlainChatMessages.get(plainChatMessageCacheKey(currentUserId, threadId)) ?? []
        : [];
    return [
      ...(fromDb.length ? fromDb : cachedDuringNetworkRefresh),
      ...(Array.isArray(localMessages) ? localMessages : [])
        .filter(isRenderableChatMessage)
        .filter(
          (message) =>
            !message.captureEventId || !persistedCaptureIds.has(message.captureEventId),
        ),
    ]
      .filter(isRenderableChatMessage)
      .filter((m) => !hiddenIds.includes(m.id))
      .filter(
        (m) =>
          !(m.system && /^secret\s+lock\s+(?:enabled|disabled)$/i.test(m.text?.trim() ?? "")),
      )
      .filter((m) => !m.deletingAt || m.deletingAt > countdownNow)
      .sort((a, b) => a.ts - b.ts);
  }, [
    dbMessages,
    localMessages,
    hiddenIds,
    currentUserId,
    countdownNow,
    messagesLoading,
    threadId,
  ]);

  useEffect(() => {
    const timer = window.setInterval(() => setRelativeNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!dbMessages.some((m) =>
      m.auto_delete_mode === "after_view" &&
      m.is_viewed &&
      (Boolean(m.expires_at) ||
        (vanishDelaySecondsFromMetadata(m.metadata) > 0 && Boolean(m.viewed_at))),
    )) {
      return;
    }
    const timer = window.setInterval(() => setCountdownNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [dbMessages]);

  const respondToChatCollaborationInvite = async (
    invite: NonNullable<Message["collaborationInvite"]>,
    action: "accept" | "decline",
  ) => {
    if (respondingCollaborationInviteId) return;
    setRespondingCollaborationInviteId(invite.inviteId);
    try {
      const { data, error } = await supabase.rpc("respond_to_reel_collaboration_invite", {
        p_invite_id: invite.inviteId,
        p_action: action,
      });
      if (error) throw error;
      const response = data && typeof data === "object"
        ? data as { status?: unknown }
        : null;
      const status =
        response?.status === "accepted" ||
        response?.status === "declined" ||
        response?.status === "removed" ||
        response?.status === "expired"
          ? response.status
          : action === "accept"
            ? "accepted"
            : "declined";
      setCollaborationInviteStatuses((current) => ({
        ...current,
        [invite.inviteId]: status,
      }));
      if (status === "expired") {
        toast.message("This collaboration invitation has expired.");
      } else {
        toast.success(
          status === "accepted"
            ? "Collaboration invitation accepted"
            : status === "declined"
              ? "Collaboration invitation declined"
              : "This collaboration invitation is already closed.",
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Couldn't respond to this collaboration invitation",
      );
    } finally {
      setRespondingCollaborationInviteId(null);
    }
  };

  const removeMyReelTag = async (tag: NonNullable<Message["reelTag"]>) => {
    if (!currentUserId || tag.taggedUserId !== currentUserId || removingReelTagPostId) return;
    setRemovingReelTagPostId(tag.postId);
    try {
      const { error } = await supabase.rpc("remove_my_reel_tag", {
        p_post_id: tag.postId,
      });
      if (error) throw error;
      setReelTagStatuses((current) => ({ ...current, [tag.postId]: "removed" }));
      toast.success("Your tag was removed from the Reel");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't remove your Reel tag");
    } finally {
      setRemovingReelTagPostId(null);
    }
  };

  const openMomentReply = (message: Message) => {
    if (!message.momentId || !resolveMomentReplyPreview(message, moments).available) {
      toast.error("This Moment is no longer available.");
      return;
    }
    void navigate({
      to: "/moment/$momentId",
      params: { momentId: message.momentId },
    });
  };

  const addMentionedMomentToMyMoments = async (message: Message) => {
    const momentId = message.momentId;
    if (!message.isMomentMention || !momentId || momentReshareInFlightRef.current) return;
    momentReshareInFlightRef.current = momentId;
    setResharingMomentId(momentId);
    let temporaryMediaUrl: string | null = null;
    try {
      const source =
        moments.find((moment) => moment.id === momentId) ??
        (await fetchMomentById(momentId));
      if (!source || source.archived) {
        throw new Error("This Moment is no longer available to add.");
      }
      if (typeof source.expiresAt === "number" && source.expiresAt <= Date.now()) {
        throw new Error("This Moment has expired and can no longer be added.");
      }

      let media = "";
      let mediaType = source.mediaType;
      if (source.kind !== "text") {
        if (!source.media) throw new Error("This Moment has no media to share.");
        const response = await fetch(source.media);
        if (!response.ok) throw new Error("This Moment is no longer available to add.");
        const blob = await response.blob();
        if (!blob.size) throw new Error("This Moment's media could not be loaded.");
        mediaType ||= blob.type || undefined;
        temporaryMediaUrl = URL.createObjectURL(blob);
        media = temporaryMediaUrl;
      }

      const copy: NewMoment = {
        kind: source.kind,
        media,
        mediaType,
        text: source.text,
        textBg: source.textBg,
        stickers: source.stickers,
        drawing: source.drawing,
        trim: source.trim,
        crop: source.crop,
        mediaTransform: source.mediaTransform,
        visualFilter: source.visualFilter,
        sharedContent: source.sharedContent,
        mentions: [],
        mentionedUserIds: [],
        privacy: "followers",
        recipientUserIds: undefined,
        duration: source.duration,
        effect: source.effect,
        ai: source.ai,
        allowDownload: source.allowDownload,
        screenshotAlert: false,
        allowReactions: source.allowReactions,
        allowReplies: source.allowReplies,
        allowSharing: source.allowSharing,
        showLocation: false,
        saveToArchive: false,
        poll: null,
      };
      const result = await addMoment(copy);
      if (result.error) throw new Error(result.error);
      toast.success("Added to your Moment");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Couldn't add this Moment. It may no longer be available.",
      );
    } finally {
      if (temporaryMediaUrl) URL.revokeObjectURL(temporaryMediaUrl);
      momentReshareInFlightRef.current = null;
      setResharingMomentId(null);
    }
  };

  useEffect(() => {
    if (!currentUserId || messagesLoading) return;
    if (initialUnreadMessageRef.current?.threadId !== threadId) {
      const firstUnread = dbMessages.find(
        (message) =>
          message.receiver_id === currentUserId &&
          message.sender_id !== currentUserId &&
          message.is_read !== true &&
          message.is_system_message !== true,
      );
      initialUnreadMessageRef.current = {
        threadId,
        messageId: firstUnread?.id ?? null,
      };
    }
    // Cached messages can position the reader immediately; the server read
    // sync below corrects this target if a newer unread state is returned.
    setInitialUnreadReadyKey(`${threadId}:${currentUserId}`);
  }, [dbMessages, currentUserId, messagesLoading, threadId]);

  // Read receipts: any visible incoming message is marked read.
  useEffect(() => {
    const readyKey = currentUserId ? `${threadId}:${currentUserId}` : null;
    if (
      !currentUserId ||
      isUnacceptedRequestRecipient ||
      initialUnreadReadyKey !== readyKey
    ) return;
    const unread = dbMessages
      .filter(
        (m) =>
          m.sender_id !== currentUserId &&
          ((!m.is_read &&
            (m.auto_delete_mode !== "after_view" ||
               (m.metadata?.view_once !== true && m.metadata?.view_once !== "true") ||
              m.is_viewed)) ||
            (m.auto_delete_mode === "after_view" &&
              m.metadata?.view_once !== true &&
              m.metadata?.view_once !== "true" &&
              !m.is_viewed)),
      )
      .map((m) => m.id);
    if (unread.length) {
      void Promise.resolve()
        .then(() => markRead(unread))
        .catch((cause) => {
          console.warn("[social-chat] marking messages read failed", cause);
        });
    }
  }, [
    dbMessages,
    currentUserId,
    initialUnreadReadyKey,
    isUnacceptedRequestRecipient,
    markRead,
    threadId,
  ]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("yw:chat-thread-opened", { detail: { threadId } }),
    );
    if (!currentUserId) return;
    const readyKey = `${threadId}:${currentUserId}`;
    if (isUnacceptedRequestRecipient) {
      setInitialUnreadReadyKey(readyKey);
      return;
    }

    let active = true;
    void markThreadRead()
      .then((result) => {
        if (!active) return;
        const previousMessageId =
          initialUnreadMessageRef.current?.threadId === threadId
            ? initialUnreadMessageRef.current.messageId
            : null;
        const firstUnreadMessageId = result.firstUnreadMessageId ?? null;
        initialUnreadMessageRef.current = {
          threadId,
          messageId: firstUnreadMessageId,
        };
        if (previousMessageId !== firstUnreadMessageId) {
          setInitialUnreadTargetRevision((revision) => revision + 1);
        }
        setInitialUnreadReadyKey(readyKey);
      })
      .catch((cause) => {
        if (!active) return;
        console.warn("[social-chat] marking thread read failed", cause);
        if (initialUnreadMessageRef.current?.threadId !== threadId) {
          initialUnreadMessageRef.current = { threadId, messageId: null };
        }
        setInitialUnreadReadyKey(readyKey);
      });
    return () => {
      active = false;
    };
  }, [threadId, currentUserId, isUnacceptedRequestRecipient, markThreadRead]);

  useEffect(() => {
    if (!currentUserId) return;
    return registerActiveChatView(currentUserId, threadId);
  }, [currentUserId, threadId]);

  const [showEmojis, setShowEmojis] = useState(false);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [showChatThemePicker, setShowChatThemePicker] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const activeVoiceAudioRef = useRef<{
    id: string;
    audio: HTMLAudioElement;
  } | null>(null);
  const [audioDurations, setAudioDurations] = useState<Record<string, number>>({});
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [actionSheetId, setActionSheetId] = useState<string | null>(null);
  useEffect(() => {
    return () => {
      activeVoiceAudioRef.current?.audio.pause();
      activeVoiceAudioRef.current = null;
    };
  }, [threadId]);
  const hiddenMessageStorageKey = currentUserId
    ? `yourworld:chat-hidden-message-ids:${currentUserId}:${threadId}`
    : null;
  const reactionStorageKey = currentUserId
    ? `yourworld:chat-message-likes:${currentUserId}:${threadId}`
    : null;
  const reactionOverrideStorageKey = currentUserId
    ? `yourworld:chat-message-like-overrides:${currentUserId}:${threadId}`
    : null;
  const [messageReactions, setMessageReactions] = useState<{
    conversationId: string | null;
    rows: SharedMessageReaction[];
  }>({ conversationId: null, rows: [] });
  const likedMessageIds = messageReactions.conversationId === conversationId
    ? [...new Set(messageReactions.rows.map((row) => row.messageId))]
    : [];
  const [heartPopMessageId, setHeartPopMessageId] = useState<string | null>(null);
  const heartPopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [chatActionNotice, setChatActionNotice] = useState<{
    text: string;
    tone: "success" | "info" | "error";
  } | null>(null);
  const chatActionNoticeTimerRef = useRef<number | null>(null);
  const [messageTranslations, setMessageTranslations] = useState<
    Record<string, MessageTranslationState>
  >({});
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null);
  const [forwardSearch, setForwardSearch] = useState("");
  const [forwardRecipients, setForwardRecipients] = useState<ForwardRecipient[]>([]);
  const [forwardLoading, setForwardLoading] = useState(false);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [forwardSendingTargetId, setForwardSendingTargetId] = useState<string | null>(null);
  const forwardRecipientLoadRef = useRef(0);
  const lastMessageTapRef = useRef<{ id: string; at: number } | null>(null);
  const attachmentTapRef = useRef<{
    messageId: string;
    at: number;
    timer: number;
    viewer: { messageId: string; url: string; kind: "image" | "video"; mimeType?: string };
  } | null>(null);
  const suppressMediaClickRef = useRef<{ messageId: string; until: number } | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    offset: number;
    active: boolean;
  } | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => {
    if (attachmentTapRef.current) window.clearTimeout(attachmentTapRef.current.timer);
    attachmentTapRef.current = null;
  }, []);

  useEffect(() => {
    setHiddenIds(readHiddenMessageIds(hiddenMessageStorageKey));
    if (!currentUserId || !conversationId) return;
    let active = true;
    let warned = false;
    const loadHiddenMessages = async () => {
      const { data, error } = await supabase
        .from("chat_message_hides" as never)
        .select("message_id" as never)
        .eq("conversation_id" as never, conversationId as never)
        .eq("user_id" as never, currentUserId as never);
      if (!active) return;
      if (error) {
        if (!warned) console.warn("[chat] could not load this user's hidden messages", error);
        warned = true;
        return;
      }
      const persistedIds = ((data ?? []) as unknown as Array<{ message_id: string }>)
        .map((row) => row.message_id)
        .filter(Boolean);
      setHiddenIds((previous) => {
        const merged = [...new Set([...previous, ...persistedIds])];
        try {
          if (hiddenMessageStorageKey) {
            window.localStorage.setItem(hiddenMessageStorageKey, JSON.stringify(merged));
          }
        } catch { /* DB state remains authoritative when device storage is unavailable. */ }
        return merged;
      });
    };
    void loadHiddenMessages();
    return () => {
      active = false;
    };
  }, [conversationId, currentUserId, hiddenMessageStorageKey]);

  useEffect(() => {
    if (!currentUserId || !conversationId) {
      setMessageReactions({ conversationId: null, rows: [] });
      return;
    }
    const offlineRows = readLikedMessageIds(reactionStorageKey)
      .map((messageId) => ({ messageId, userId: currentUserId }));
    setMessageReactions({
      conversationId,
      rows: applyMessageReactionOverrides(
        offlineRows,
        currentUserId,
        readMessageReactionOverrides(reactionOverrideStorageKey),
      ),
    });
    let active = true;
    let warned = false;
    const loadReactions = async () => {
      const { data, error } = await supabase
        .from("chat_message_reactions" as never)
        .select("message_id,user_id" as never)
        .eq("conversation_id" as never, conversationId as never);
      if (!active) return;
      if (error) {
        if (!warned) console.warn("[chat] could not load shared message reactions", error);
        warned = true;
        return;
      }
      warned = false;
      const rows = ((data ?? []) as unknown as Array<{ message_id: string; user_id: string }>)
        .filter((row) => row.message_id && row.user_id)
        .map((row) => ({ messageId: row.message_id, userId: row.user_id }));
      setMessageReactions({
        conversationId,
        rows: applyMessageReactionOverrides(
          rows,
          currentUserId,
          readMessageReactionOverrides(reactionOverrideStorageKey),
        ),
      });
    };
    void loadReactions();
    const timer = window.setInterval(() => void loadReactions(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [conversationId, currentUserId, reactionOverrideStorageKey, reactionStorageKey]);

  useEffect(
    () => () => {
      if (heartPopTimerRef.current) clearTimeout(heartPopTimerRef.current);
      if (chatActionNoticeTimerRef.current) window.clearTimeout(chatActionNoticeTimerRef.current);
    },
    [],
  );

  // Peer identity resolved from the thread (never hardcoded)
  const peer = useThreadPeer(threadId, currentUserId);
  useEffect(() => {
    if (!forwardMessageId || !currentUserId) {
      setForwardRecipients([]);
      setForwardError(null);
      setForwardLoading(false);
      return;
    }
    let active = true;
    const requestId = ++forwardRecipientLoadRef.current;
    setForwardLoading(true);
    setForwardError(null);
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("messages" as never)
          .select("sender_id,receiver_id,created_at" as never)
          .or(`sender_id.eq.${currentUserId},receiver_id.eq.${currentUserId}`)
          .order("created_at", { ascending: false })
          .limit(100);
        if (error) throw error;
        const rows = Array.isArray(data) ? (data as unknown as Array<Record<string, unknown>>) : [];
        const seen = new Set<string>();
        const peerIds: string[] = [];
        for (const row of rows) {
          const senderId = typeof row.sender_id === "string" ? row.sender_id : "";
          const receiverId = typeof row.receiver_id === "string" ? row.receiver_id : "";
          if (!senderId || !receiverId) continue;
          const peerId: string = senderId === currentUserId ? receiverId : senderId;
          const peerThreadId = dmThreadId(currentUserId, peerId);
          if (
            peerId === currentUserId ||
            peerThreadId === threadId ||
            seen.has(peerId)
          ) continue;
          seen.add(peerId);
          peerIds.push(peerId);
        }
        const resolved = await Promise.all(
          peerIds.map(async (id): Promise<ForwardRecipient | null> => {
            try {
              const target = await resolveThreadPeer(dmThreadId(currentUserId, id), currentUserId);
              return {
                id,
                threadId: dmThreadId(currentUserId, id),
                name: target.peerName || `User ${id.slice(0, 6)}`,
                avatarUrl: target.avatarUrl ?? null,
              };
            } catch (cause) {
              console.warn("[chat-forward] could not resolve recipient", cause);
              return null;
            }
          }),
        );
        if (!active || requestId !== forwardRecipientLoadRef.current) return;
        setForwardRecipients(resolved.filter((item): item is ForwardRecipient => item !== null));
      } catch (cause) {
        if (!active || requestId !== forwardRecipientLoadRef.current) return;
        setForwardRecipients([]);
        setForwardError(cause instanceof Error ? cause.message : "Couldn't load recent chats.");
      } finally {
        if (active && requestId === forwardRecipientLoadRef.current) setForwardLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [currentUserId, forwardMessageId, threadId]);

  useEffect(() => {
    const pendingForward = pendingChatForwards.get(threadId);
    if (!pendingForward || !currentUserId || !conversationId) return;
    pendingChatForwards.delete(threadId);
    void sendToDb(pendingForward).then((result) => {
      setForwardSendingTargetId(null);
      if (result.error) {
        toast.error(`Could not forward message: ${result.error}`);
      } else {
        toast.success("Message forwarded");
      }
    }).catch((cause) => {
      setForwardSendingTargetId(null);
      toast.error(cause instanceof Error ? cause.message : "Could not forward message.");
    });
  }, [conversationId, currentUserId, sendToDb, threadId]);

  const chatThemeStorageKey =
    currentUserId && peer.peerId
      ? `yourworld:chat-bubble-theme:${currentUserId}:${dmThreadId(currentUserId, peer.peerId)}`
      : null;
  const [chatBubbleThemeState, setChatBubbleThemeState] = useState<ChatBubbleThemeState>({
    storageKey: null,
    theme: null,
  });
  const selectedChatBubbleTheme =
    chatBubbleThemeState.storageKey === chatThemeStorageKey
      ? chatBubbleThemeState.theme
      : null;

  useEffect(() => {
    let theme: ChatBubbleThemeId | null = null;
    if (chatThemeStorageKey) {
      try {
        const savedTheme = window.localStorage.getItem(chatThemeStorageKey);
        if (isChatBubbleThemeId(savedTheme)) theme = savedTheme;
      } catch (cause) {
        console.warn("[chat-theme] Unable to read this device's saved theme", cause);
      }
    }
    setChatBubbleThemeState({ storageKey: chatThemeStorageKey, theme });
  }, [chatThemeStorageKey]);

  useEffect(() => {
    setShowChatThemePicker(false);
  }, [threadId]);

  const chooseChatBubbleTheme = (theme: ChatBubbleThemeId | null) => {
    if (!chatThemeStorageKey) return;
    setChatBubbleThemeState({ storageKey: chatThemeStorageKey, theme });
    try {
      if (theme) window.localStorage.setItem(chatThemeStorageKey, theme);
      else window.localStorage.removeItem(chatThemeStorageKey);
    } catch (cause) {
      console.warn("[chat-theme] Unable to save this device's theme", cause);
      toast.error("This theme is selected for now, but could not be saved on this device.");
    }
  };

  const ownMessageBubbleThemeClass =
    CHAT_BUBBLE_THEMES.find((theme) => theme.id === selectedChatBubbleTheme)?.bubbleClass ??
    "bg-gradient-to-r from-purple-600 to-pink-600";

  // Live presence: online dot + "typing..." indicator.
  const { peerOnline, peerTyping, setTyping } = useThreadPresence(threadId, currentUserId);

  // Chat options persisted per conversation in the backend.
  const {
    settings,
    patch,
    setAutoDeleteSetting,
    ready: chatSettingsReady,
    readyScopeKey: chatSettingsReadyScopeKey,
    protectionReady: chatProtectionReady,
    protectionEnabled: chatProtectionEnabled,
  } = useChatSettings(peer.peerId, conversationId, currentUserId);
  const chatSettingsScopeKey = JSON.stringify([peer.peerId, conversationId]);
  const chatSettingsResolvedForThread =
    chatSettingsReady && chatSettingsReadyScopeKey === chatSettingsScopeKey;
  const protectionResolvedForThread =
    chatProtectionReady && Boolean(conversationId);
  const protectChatEnabled =
    protectionResolvedForThread && chatProtectionEnabled;
  const chatProtectionDecisionReady = isChatProtectionDecisionReady(
    currentUserId,
    peer.peerId,
    conversationId,
    protectionResolvedForThread,
  );
  const chatSecurityScopeKey = JSON.stringify([currentUserId, threadId, conversationId]);
  const chatScreenSecurityReady = useAndroidChatSecureFlag(
    protectChatEnabled,
    chatProtectionDecisionReady,
    chatSecurityScopeKey,
  );
  const hideChatUntilSecure = shouldHideAndroidChatUntilSecure(
    isNativeAndroid(),
    chatProtectionDecisionReady,
    protectChatEnabled,
    chatScreenSecurityReady,
  );
  useEffect(() => {
    if (!currentUserId || !chatProtectionDecisionReady) return;
    void setThreadCacheProtection(threadId, currentUserId, protectChatEnabled);
  }, [chatProtectionDecisionReady, currentUserId, protectChatEnabled, threadId]);
  useEffect(() => {
    if (!currentUserId || !chatProtectionDecisionReady) return;
    const key = plainChatMessageCacheKey(currentUserId, threadId);
    if (protectChatEnabled) {
      recentPlainChatMessages.delete(key);
      return;
    }
    if (getThreadCachePolicy(threadId).phase !== "plain" || messagesLoading) return;
    if (!messages.length) {
      // An authoritative empty response (including Clear Chat) must not
      // restore an older in-memory snapshot on the next open.
      recentPlainChatMessages.delete(key);
      return;
    }
    const snapshot = messages
      .filter(
        (item) =>
          !item.local &&
          !item.image?.startsWith("blob:") &&
          !item.image?.startsWith("data:") &&
          !item.audio?.startsWith("blob:") &&
          !item.audio?.startsWith("data:"),
      )
      .slice(-60);
    if (!snapshot.length) return;
    recentPlainChatMessages.delete(key);
    recentPlainChatMessages.set(key, snapshot);
    while (recentPlainChatMessages.size > 6) {
      const oldestKey = recentPlainChatMessages.keys().next().value;
      if (!oldestKey) break;
      recentPlainChatMessages.delete(oldestKey);
    }
  }, [
    chatProtectionDecisionReady,
    currentUserId,
    messages,
    messagesLoading,
    protectChatEnabled,
    threadId,
  ]);
  const { nameFor } = useChatNames();
  const displayName = nameFor(peer.peerId, settings.displayName ?? peer.peerName ?? "");
  useEffect(() => {
    if (!conversationId) return;
    void setAndroidActiveChatConversation(conversationId).catch((error) => {
      console.debug("[chat-notifications] active conversation sync pending", error);
    });
    return () => {
      void setAndroidActiveChatConversation(null).catch((error) => {
        console.debug("[chat-notifications] active conversation reset pending", error);
      });
    };
  }, [conversationId]);
  const openPeerProfile = {
    preload: () => {
      if (!peer.peerId) return;
      void router.preloadRoute({ to: "/u/$userId", params: { userId: peer.peerId } }).catch(() => {});
    },
    go: () => {
      if (!peer.peerId) return;
      void navigate({ to: "/u/$userId", params: { userId: peer.peerId } });
    },
  };
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const setDisplayName = async (n: string) => {
    const peerId = peer.peerId;
    if (!peerId) {
      toast.error("Chat is still syncing. Try again in a moment.");
      return false;
    }
    const result = await patch({ displayName: n || null });
    if (result.error) {
      toast.error(result.error);
      return false;
    }
    setChatNameLocal(peerId, n || null);
    return true;
  };

  const [securityFallbackThreadId, setSecurityFallbackThreadId] = useState<string | null>(null);
  useEffect(() => {
    setSecurityFallbackThreadId(null);
  }, [threadId]);
  const hasSecretLockMaterial =
    typeof settings.secretPinSalt === "string" &&
    settings.secretPinSalt.length > 0 &&
    typeof settings.secretPinHash === "string" &&
    settings.secretPinHash.length > 0;
  const secretLock =
    securityFallbackThreadId !== threadId &&
    settings.secretLock === true &&
    hasSecretLockMaterial;
  const activeChatKey = currentUserId ? `${currentUserId}:${threadId}` : null;
  const [unlockedChatKey, setUnlockedChatKey] = useState<string | null>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const chatUnlocked =
    (!!activeChatKey && unlockedChatKey === activeChatKey) ||
    hasSecretChatUnlock(currentUserId, peer.peerId);
  useEffect(() => {
    setUnlockedChatKey(null);
    setUnlockError(null);
  }, [activeChatKey]);
  useEffect(() => {
    if (!activeChatKey || !currentUserId || !peer.peerId) return;
    if (consumeSecretChatUnlock(currentUserId, peer.peerId)) {
      setUnlockedChatKey(activeChatKey);
    }
  }, [activeChatKey, currentUserId, peer.peerId]);
  const [pinMode, setPinMode] = useState<"set" | "remove" | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [autoDeleteOpen, setAutoDeleteOpen] = useState(false);

  const toggleSecretLock = () => {
    if (!peer.peerId) {
      pushSystem("Chat is still loading");
      return;
    }
    setPinError(null);
    setPinMode(secretLock ? "remove" : "set");
  };

  const submitPin = async (pin: string): Promise<boolean> => {
    const peerId = peer.peerId;
    if (!peerId) return false;
    try {
      if (pinMode === "remove") {
        const salt = settings.secretPinSalt;
        const hash = settings.secretPinHash;
        if (
          typeof pin !== "string" ||
          !pin ||
          typeof salt !== "string" ||
          !salt ||
          typeof hash !== "string" ||
          !hash ||
          !(await verifyPin(salt, pin, hash))
        ) {
          setPinError("Incorrect PIN");
          return false;
        }
        const result = await patch({ secretLock: false, secretPinSalt: null, secretPinHash: null });
        if (result.error) throw new Error(result.error);
        setUnlockedChatKey(activeChatKey);
        setPinMode(null);
        setPinError(null);
        return true;
      }
      if (!isValidSecretCode(pin)) {
        setPinError("Use 4–8 letters or numbers");
        return false;
      }
      const salt = randomPinSalt();
      const hash = await hashPin(salt, pin);
      if (typeof hash !== "string" || !hash) {
        throw new Error("Chat security verification is unavailable");
      }
      const result = await patch({ secretLock: true, secretPinSalt: salt, secretPinHash: hash });
      if (result.error) throw new Error(result.error);
      setUnlockedChatKey(activeChatKey);
      setPinMode(null);
      setPinError(null);
      return true;
    } catch (err) {
      console.error("[secret-lock] save failed", err);
      setPinError("Couldn't save. Check your connection and try again.");
      return false;
    }
  };

  const verifyUnlockPin = async (pin: string): Promise<boolean> => {
    const salt = settings.secretPinSalt;
    const hash = settings.secretPinHash;
    if (typeof salt !== "string" || !salt || typeof hash !== "string" || !hash) {
      setSecurityFallbackThreadId(threadId);
      setUnlockError(null);
      return true;
    }
    if (!isValidSecretCode(pin)) {
      setUnlockError("Use 4–8 letters or numbers");
      return false;
    }
    try {
      if (!(await verifyPin(salt, pin, hash))) {
        setUnlockError("Incorrect PIN");
        return false;
      }
      setUnlockError(null);
      setUnlockedChatKey(activeChatKey);
      return true;
    } catch (cause) {
      console.error("[secret-lock] unlock verification failed", cause);
      setSecurityFallbackThreadId(threadId);
      setUnlockError(null);
      return true;
    }
  };

  const screenshotAlert = settings.screenshotAlert;
  const recordingAlert = settings.recordingAlert;
  const muted = settings.muted;
  const blocked = settings.blocked;
  const [reported, setReported] = useState(false);
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [blockSubmitting, setBlockSubmitting] = useState(false);
  const [reportUserOpen, setReportUserOpen] = useState(false);
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<(typeof SOCIAL_USER_REPORT_REASONS)[number] | "">("");
  const [reportSubmitting, setReportSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setReported(false);
    if (!currentUserId || !peer.peerId) return;

    void (async () => {
      const { data: existingReport, error: reportError } = await supabase
        .from("user_reports")
        .select("id")
        .eq("reporter_id", currentUserId)
        .eq("reported_user_id", peer.peerId)
        .eq("surface", "social")
        .is("reported_content_id", null)
        .maybeSingle();
      if (!active) return;
      if (reportError) {
        console.error("[chat] Could not load report status", reportError);
      } else {
        setReported(Boolean(existingReport));
      }
    })();

    return () => {
      active = false;
    };
  }, [currentUserId, peer.peerId]);

  const pushSystem = useCallback(async (text: string) => {
    if (currentUserId) {
       const sent = await sendToDb({ content: text, isSystemMessage: true });
      if (sent.error) toast.error(sent.error);
      return;
    }
    toast.error("Sign in to send messages.");
  }, [currentUserId, sendToDb]);

  const appendSecurityNotice = useCallback((text: string, eventId: string) => {
    const now = Date.now();
    setLocalMessages((previous) => [
      ...previous,
      {
        id: `local-capture-${eventId}`,
        text,
        sender: "me",
        system: true,
        captureEventId: eventId,
        time: fmtTime(new Date(now).toISOString()),
        ts: now,
      },
    ]);
  }, []);

  const updateSetting = async (
    next: Parameters<typeof patch>[0],
    successMessage: string,
  ) => {
    const result = await patch(next);
    if (result.error) {
      toast.error(result.error);
      return false;
    }
    toast.success(successMessage);
    return true;
  };

  const confirmBlockUser = async () => {
    if (blockSubmitting) return;
    if (!currentUserId || !peer.peerId) {
      toast.error("Could not identify this user.");
      return;
    }

    setBlockSubmitting(true);
    try {
      const saved = await updateSetting({ blocked: true }, "User blocked");
      if (saved) setBlockConfirmOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not block this user.");
    } finally {
      setBlockSubmitting(false);
    }
  };

  const unblockUser = async () => {
    if (!currentUserId || !peer.peerId) {
      toast.error("Could not identify this user.");
      return;
    }
    try {
      const saved = await updateSetting({ blocked: false }, "User unblocked");
      if (saved) await pushSystem(`${displayName} unblocked`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not unblock this user.");
    }
  };

  const submitUserReport = async () => {
    if (reportSubmitting) return;
    if (!currentUserId || !peer.peerId || !reportReason) {
      toast.error("Choose a reason before submitting the report.");
      return;
    }

    setReportSubmitting(true);
    try {
      const messageId = reportMessageId;
      const error = await reportSocialUser(
        currentUserId,
        peer.peerId,
        threadId,
        reportReason,
        messageId ?? undefined,
      );
      if (error) {
        toast.error(error);
        return;
      }
      if (!messageId) setReported(true);
      setReportUserOpen(false);
      setReportMessageId(null);
      setReportReason("");
      toast.success("Report submitted. Our team will review it.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit the report.");
    } finally {
      setReportSubmitting(false);
    }
  };

  const showChatActionNotice = (
    text: string,
    tone: "success" | "info" | "error" = "info",
  ) => {
    if (chatActionNoticeTimerRef.current) {
      window.clearTimeout(chatActionNoticeTimerRef.current);
    }
    setChatActionNotice({ text, tone });
    chatActionNoticeTimerRef.current = window.setTimeout(() => {
      setChatActionNotice(null);
      chatActionNoticeTimerRef.current = null;
    }, 2800);
  };

  const startLongPress = (id: string) => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = setTimeout(() => setActionSheetId(id), 450);
  };
  const toggleLikeReaction = (id: string) => {
    if (!currentUserId || !conversationId) return;
    const currentRows = messageReactions.conversationId === conversationId
      ? messageReactions.rows
      : [];
    const alreadyLikedByMe = currentRows.some(
      (row) => row.messageId === id && row.userId === currentUserId,
    );
    const nextRows = alreadyLikedByMe
      ? currentRows.filter((row) => !(row.messageId === id && row.userId === currentUserId))
      : [...currentRows, { messageId: id, userId: currentUserId }];
    setMessageReactions({ conversationId, rows: nextRows });
    let savedLocally = false;
    try {
      const ownLikedIds = [...new Set(
        nextRows
          .filter((row) => row.userId === currentUserId)
          .map((row) => row.messageId),
      )];
      if (reactionStorageKey) {
        window.localStorage.setItem(reactionStorageKey, JSON.stringify(ownLikedIds));
      }
      if (reactionOverrideStorageKey) {
        const overrides = readMessageReactionOverrides(reactionOverrideStorageKey);
        overrides[id] = !alreadyLikedByMe;
        window.localStorage.setItem(reactionOverrideStorageKey, JSON.stringify(overrides));
      }
      savedLocally = Boolean(reactionStorageKey && reactionOverrideStorageKey);
    } catch {
      // Keep the optimistic heart visible for this chat session.
    }
    if (!id.startsWith("local-")) {
      void (async () => {
        const result = alreadyLikedByMe
          ? await supabase
              .from("chat_message_reactions" as never)
              .delete()
              .eq("message_id" as never, id as never)
              .eq("user_id" as never, currentUserId as never)
          : await supabase
              .from("chat_message_reactions" as never)
              .upsert(
                {
                  conversation_id: conversationId,
                  message_id: id,
                  user_id: currentUserId,
                } as never,
                { onConflict: "message_id,user_id", ignoreDuplicates: true },
              );
        if (result.error) {
          console.warn("[chat-reaction] shared reaction write failed", result.error);
          showChatActionNotice(
            savedLocally
              ? "Like kept on this device; cloud sync is unavailable."
              : "Couldn't save this like. Please try again.",
            savedLocally ? "info" : "error",
          );
          return;
        }
        if (reactionOverrideStorageKey) {
          try {
            const overrides = readMessageReactionOverrides(reactionOverrideStorageKey);
            delete overrides[id];
            window.localStorage.setItem(reactionOverrideStorageKey, JSON.stringify(overrides));
          } catch {
            // The confirmed server reaction remains available even if cleanup fails.
          }
        }
      })();
    }
    if (heartPopTimerRef.current) clearTimeout(heartPopTimerRef.current);
    setHeartPopMessageId(id);
    heartPopTimerRef.current = setTimeout(() => {
      setHeartPopMessageId((current) => current === id ? null : current);
      heartPopTimerRef.current = null;
    }, 700);
  };
  const handleMessageContentClick = (
    id: string,
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    if (selectMode || !currentUserId) return;
    if (!(event.target instanceof Element) || !event.target.closest("[data-chat-like-target]")) return;
    if (event.target instanceof Element && event.target.closest("a, button, input, textarea")) return;
    const now = Date.now();
    const lastTap = lastMessageTapRef.current;
    if (lastTap?.id === id && now - lastTap.at <= 360) {
      lastMessageTapRef.current = null;
      event.preventDefault();
      toggleLikeReaction(id);
      return;
    }
    lastMessageTapRef.current = { id, at: now };
  };
  const handleAttachmentClick = (
    messageToOpen: Message,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
    if (selectMode) {
      toggleSelect(messageToOpen.id);
      return;
    }

    const now = Date.now();
    const suppressed = suppressMediaClickRef.current;
    if (suppressed?.messageId === messageToOpen.id && now <= suppressed.until) {
      suppressMediaClickRef.current = null;
      event.preventDefault();
      return;
    }
    if (suppressed && now > suppressed.until) suppressMediaClickRef.current = null;

    const previousTap = attachmentTapRef.current;
    if (
      isChatMediaDoubleTap(
        previousTap ? { messageId: previousTap.messageId, at: previousTap.at } : null,
        messageToOpen.id,
        now,
      )
    ) {
      window.clearTimeout(previousTap!.timer);
      attachmentTapRef.current = null;
      toggleLikeReaction(messageToOpen.id);
      return;
    }

    if (previousTap) {
      window.clearTimeout(previousTap.timer);
      setSentMediaViewer(previousTap.viewer);
      attachmentTapRef.current = null;
    }

    const viewer = {
      messageId: messageToOpen.id,
      url: messageToOpen.image!,
      kind: messageAttachmentKind(messageToOpen),
      mimeType: messageToOpen.mediaMimeType,
      posterUrl: messageToOpen.localPosterUrl,
    };
    const timer = window.setTimeout(() => {
      if (attachmentTapRef.current?.messageId !== messageToOpen.id) return;
      attachmentTapRef.current = null;
      setSentMediaViewer(viewer);
    }, 300);
    attachmentTapRef.current = { messageId: messageToOpen.id, at: now, timer, viewer };
  };
  const translateMessage = async (id: string) => {
    const target = messages.find((item) => item.id === id);
    const text = target?.text?.trim();
    if (!text) {
      toast.info("This message has no text to translate.");
      return;
    }
    const cached = messageTranslations[id];
    if (cached?.language === language) {
      if (cached.alreadyInTargetLanguage) {
        toast.info("This message is already in your app language.");
      } else if (!cached.loading) {
        setMessageTranslations((previous) => ({
          ...previous,
          [id]: { ...cached, visible: true },
        }));
      }
      return;
    }
    setMessageTranslations((previous) => ({
      ...previous,
      [id]: { language, text: "", loading: true, visible: true },
    }));
    try {
      const result = await translateComment(text, language, (partial) => {
        setMessageTranslations((previous) => {
          const current = previous[id];
          if (!current || current.language !== language) return previous;
          return { ...previous, [id]: { ...current, text: partial, visible: true } };
        });
      });
      setMessageTranslations((previous) => ({
        ...previous,
        [id]: {
          language,
          text: result.translatedText,
          loading: false,
          visible: !result.alreadyInTargetLanguage,
          alreadyInTargetLanguage: result.alreadyInTargetLanguage,
        },
      }));
      if (result.alreadyInTargetLanguage) {
        toast.info("This message is already in your app language.");
      }
    } catch (cause) {
      setMessageTranslations((previous) => {
        const current = previous[id];
        if (!current || current.language !== language) return previous;
        return { ...previous, [id]: { ...current, loading: false, visible: false } };
      });
      toast.error(cause instanceof Error ? cause.message : "Could not translate this message.");
    }
  };
  const copyMessageText = async (id: string) => {
    const text = messages.find((item) => item.id === id)?.text;
    setActionSheetId(null);
    if (!text?.trim()) {
      toast.error("This message has no text to copy.");
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access isn't available in this app.");
      }
      await navigator.clipboard.writeText(text);
      toast.success("Text copied to clipboard");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn't copy this message.");
    }
  };
  const openForwardSheet = (id: string) => {
    setActionSheetId(null);
    setForwardSearch("");
    setForwardSendingTargetId(null);
    setForwardMessageId(id);
  };
  const sendForwardTo = (recipient: ForwardRecipient) => {
    const source = messages.find((item) => item.id === forwardMessageId);
    if (!source || !currentUserId) {
      toast.error("This message is no longer available to forward.");
      return;
    }
    if (source.viewOnce || source.opened) {
      toast.error("View Once messages can't be forwarded.");
      return;
    }
    const dbMessage = dbMessages.find((item) => item.id === source.id);
    const mediaUrl = dbMessage?.media_url ?? source.image ?? null;
    const voiceNoteUrl = dbMessage?.voice_note_url ?? source.audio ?? null;
    if (mediaUrl?.startsWith("blob:") || voiceNoteUrl?.startsWith("blob:")) {
      toast.error("This media is still uploading and can't be forwarded yet.");
      return;
    }
    const metadata: Record<string, unknown> = { ...(dbMessage?.metadata ?? {}) };
    delete metadata.view_once;
    delete metadata.expiring_media;
    delete metadata.vanish_delay_seconds;
    delete metadata.reply_to;
    delete metadata.capture_event_id;
    metadata.forwarded = true;
    pendingChatForwards.set(recipient.threadId, {
      content: source.text ?? dbMessage?.content ?? "",
      media_url: mediaUrl,
      voice_note_url: voiceNoteUrl,
      metadata,
    });
    setForwardSendingTargetId(recipient.id);
    setForwardMessageId(null);
    void navigate({
      to: "/chat/$threadId",
      params: { threadId: recipient.threadId },
    }).catch((cause) => {
      pendingChatForwards.delete(recipient.threadId);
      setForwardSendingTargetId(null);
      toast.error(cause instanceof Error ? cause.message : "Couldn't open that chat.");
    });
  };
  const matchingForwardRecipients = forwardRecipients.filter((recipient) =>
    recipient.name.toLocaleLowerCase().includes(forwardSearch.trim().toLocaleLowerCase()),
  );
  const cancelLongPress = () => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = null;
  };
  const createReplyPreview = (messageToReply: Message): ReplyPreview => ({
    id: messageToReply.id,
    author: messageToReply.sender === "me" ? currentUserName : displayName,
    text: messageToReply.text?.trim() || undefined,
    mediaKind: messageToReply.mediaKind,
  });
  const startMessageGesture = (messageToReply: Message, event: React.PointerEvent<HTMLDivElement>) => {
    if (selectMode) return;
    startLongPress(messageToReply.id);
    swipeRef.current = {
      id: messageToReply.id,
      startX: event.clientX,
      startY: event.clientY,
      offset: 0,
      active: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const moveMessageGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = swipeRef.current;
    if (!gesture) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.active && Math.max(Math.abs(deltaX), Math.abs(deltaY)) > 8) {
      cancelLongPress();
      if (Math.abs(deltaX) > Math.abs(deltaY)) gesture.active = true;
    }
    if (!gesture.active) return;
    gesture.offset = Math.max(-92, Math.min(92, deltaX));
    setSwipeState({ id: gesture.id, offset: gesture.offset });
  };
  const endMessageGesture = (messageToReply: Message) => {
    const gesture = swipeRef.current;
    cancelLongPress();
    if (gesture?.id === messageToReply.id && gesture.active && Math.abs(gesture.offset) >= 64) {
      setReplyTo(createReplyPreview(messageToReply));
      if (messageToReply.image) {
        suppressMediaClickRef.current = {
          messageId: messageToReply.id,
          until: Date.now() + 500,
        };
      }
      requestAnimationFrame(() => messageInputRef.current?.focus());
    }
    swipeRef.current = null;
    setSwipeState(null);
  };
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const handleMessageUrlClick = (
    url: string,
    messageId: string,
    event: React.MouseEvent<HTMLAnchorElement>,
  ) => {
    event.stopPropagation();
    if (selectMode) {
      event.preventDefault();
      toggleSelect(messageId);
      return;
    }
    if (!Capacitor.isNativePlatform()) return;

    event.preventDefault();
    setShowOptionsMenu(false);
    void AppLauncher.openUrl({ url })
      .then(({ completed }) => {
        if (!completed) window.open(url, "_system", "noopener,noreferrer");
      })
      .catch((cause) => {
        console.warn("[chat] native external link launch failed", cause);
        window.open(url, "_system", "noopener,noreferrer");
      });
  };
  const deleteIds = async (ids: string[]) => {
    const visibleIds = new Set(messages.map((message) => message.id));
    const allowedIds = [...new Set(ids)].filter((id) => visibleIds.has(id));
    if (!allowedIds.length) return;
    const persistedIds = allowedIds.filter((id) => dbMessages.some((message) => message.id === id));

    setHiddenIds((prev) => [...new Set([...prev, ...allowedIds])]);
    if (currentUserId) {
      const cacheKey = `chat-threads:${currentUserId}`;
      const cachedThreads = cacheGet<unknown>(cacheKey);
      if (Array.isArray(cachedThreads)) {
        cacheSet(
          cacheKey,
          clearChatPreviewForThread(cachedThreads as Array<Record<string, unknown>>, threadId),
        );
      }
    }
    let savedOnDevice = false;
    try {
      if (hiddenMessageStorageKey) {
        const nextHiddenIds = [...new Set([
          ...readHiddenMessageIds(hiddenMessageStorageKey),
          ...allowedIds,
        ])];
        window.localStorage.setItem(hiddenMessageStorageKey, JSON.stringify(nextHiddenIds));
        savedOnDevice = true;
      }
    } catch {
      // Keep the current view hidden; report if neither durable store succeeds.
    }
    setSelectedIds([]);
    if (!persistedIds.length) {
      if (savedOnDevice) showChatActionNotice("Message deleted for you.", "success");
      return;
    }
    if (!currentUserId || !conversationId) {
      if (savedOnDevice) {
        showChatActionNotice("Message hidden on this device; cloud sync is unavailable.");
      } else {
        setHiddenIds((prev) => prev.filter((id) => !allowedIds.includes(id)));
        showChatActionNotice("Couldn't save this deletion. Please try again.", "error");
      }
      return;
    }
    const { error } = await supabase
      .from("chat_message_hides" as never)
      .upsert(
        persistedIds.map((messageId) => ({
          conversation_id: conversationId,
          message_id: messageId,
          user_id: currentUserId,
        })) as never,
        { onConflict: "message_id,user_id", ignoreDuplicates: true },
      );
    if (error) {
      console.warn("[chat] per-user message hide failed", error);
      if (savedOnDevice) {
        showChatActionNotice("Message hidden on this device; cloud sync is unavailable.");
      } else {
        setHiddenIds((prev) => prev.filter((id) => !allowedIds.includes(id)));
        showChatActionNotice("Couldn't save this deletion. Please try again.", "error");
      }
      return;
    }
    notifyHidden(persistedIds);
    showChatActionNotice("Message deleted for you.", "success");
  };
  const unsendIds = async (ids: string[]) => {
    const localIds = ids.filter((id) => id.startsWith("local-"));
    const persistedIds = ids.filter((id) =>
      dbMessages.some((message) => message.id === id && message.sender_id === currentUserId),
    );
    const allowedIds = [...new Set([...localIds, ...persistedIds])];
    if (allowedIds.length !== ids.length) {
      showChatActionNotice("You can only unsend messages you sent.", "error");
    }
    if (!allowedIds.length) return;

    setLocalMessages((previous) => previous.filter((message) => !allowedIds.includes(message.id)));
    setHiddenIds((previous) => [...new Set([...previous, ...allowedIds])]);
    if (currentUserId) {
      const cacheKey = `chat-threads:${currentUserId}`;
      const cachedThreads = cacheGet<unknown>(cacheKey);
      if (Array.isArray(cachedThreads)) {
        cacheSet(
          cacheKey,
          clearChatPreviewForThread(cachedThreads as Array<Record<string, unknown>>, threadId),
        );
      }
    }
    setSelectedIds([]);
    if (!persistedIds.length) return;

    const result = await removeFromDb(persistedIds);
    if (result.error) {
      setHiddenIds((previous) => previous.filter((id) => !persistedIds.includes(id)));
      showChatActionNotice(`Message unsend failed: ${result.error}`, "error");
      return;
    }
    showChatActionNotice("Message unsent.", "success");
  };
  const confirmClearForEveryone = async () => {
    const result = await clearForEveryone();
    if (result.error) {
      toast.error(result.error);
      return;
    }
    if (currentUserId) {
      recentPlainChatMessages.delete(plainChatMessageCacheKey(currentUserId, threadId));
    }
    setLocalMessages([]);
    setHiddenIds([]);
    if (peer.peerId) clearCallHistory(peer.peerId);
    exitSelectMode();
    setClearConfirmOpen(false);
    toast.success("Chat cleared for everyone.");
  };
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };

  useEffect(
    () => () => {
      cancelLongPress();
    },
    [],
  );

  const EMOJIS = ["👍", "❤️", "😂", "🔥", "😍", "🥰", "😘", "💋", "💕", "💖", "💗", "💓", "💞", "💝", "💘", "🥺", "👏", "🎉", "😢"];

  const didFirstScroll = useRef(false);
  const didInitialThreadScroll = useRef(false);
  const lastMessageKeyRef = useRef<string | null>(null);
  const lastScrollThreadIdRef = useRef(threadId);
  const scrollToLatest = useCallback((messageId: string | null = null, initial = false) => {
    const target = messagesEndRef.current;
    const container = scrollRef.current;
    if (!target?.isConnected || !container?.isConnected) return;
    try {
      let unreadElement: HTMLElement | null = null;
      if (messageId) {
        for (const element of container.querySelectorAll<HTMLElement>(
          "[data-chat-new-messages-divider]",
        )) {
          if (element.dataset.chatNewMessagesDivider === messageId) {
            unreadElement = element;
            break;
          }
        }
      }
      if (messageId && !unreadElement) {
        for (const element of container.querySelectorAll<HTMLElement>("[data-chat-message-id]")) {
          if (element.dataset.chatMessageId === messageId) {
            unreadElement = element;
            break;
          }
        }
      }
      const top = unreadElement
        ? Math.max(
            0,
            container.scrollTop +
              unreadElement.getBoundingClientRect().top -
              container.getBoundingClientRect().top,
          )
        : container.scrollHeight;
      container.scrollTo({
        top,
        behavior: initial ? "auto" : didFirstScroll.current ? "smooth" : "auto",
      });
      didFirstScroll.current = true;
      if (initial) {
        didInitialThreadScroll.current = true;
      }
    } catch (cause) {
      console.warn("[chat] auto-scroll failed", cause);
    }
  }, []);

  useLayoutEffect(() => {
    const threadChanged = lastScrollThreadIdRef.current !== threadId;
    if (threadChanged) {
      lastScrollThreadIdRef.current = threadId;
      lastMessageKeyRef.current = null;
      didFirstScroll.current = false;
      didInitialThreadScroll.current = false;
      keepScrollRef.current = null;
    }

    // The refs are absent while the capture-protection shell is mounted.
    // Retry on its readiness transition, not only when message data changes.
    if (hideChatUntilSecure || (secretLock && !chatUnlocked)) return;

    const newest = messages[messages.length - 1];
    const nextKey = newest ? `${newest.id}:${newest.ts}` : null;
    const isNewMessage = nextKey !== null && nextKey !== lastMessageKeyRef.current;
    lastMessageKeyRef.current = nextKey;

    if (!didInitialThreadScroll.current) {
      if (!messages.length || loadingMore) return;
      keepScrollRef.current = null;
      scrollToLatest(null, true);
      return;
    }

    // Older pages prepend above — keep the reader anchored instead of jumping down.
    if (!threadChanged && keepScrollRef.current !== null) {
      const container = scrollRef.current;
      const previousHeight = keepScrollRef.current;
      keepScrollRef.current = null;
      if (container?.isConnected) {
        container.scrollTop = container.scrollHeight - previousHeight;
      }
      return;
    }
    if (threadChanged || isNewMessage) {
      scrollToLatest();
    }
  }, [
    hideChatUntilSecure,
    secretLock,
    chatUnlocked,
    loadingMore,
    messages,
    messagesLoading,
    scrollToLatest,
    threadId,
  ]);

  useLayoutEffect(() => {
    if (hideChatUntilSecure || (secretLock && !chatUnlocked)) return;
    const viewport = scrollRef.current;
    const list = messagesEndRef.current?.parentElement;
    if (!viewport || !list) return;
    const anchor = createChatBottomAnchor(viewport);
    const onScroll = () => anchor.onScroll();
    viewport.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(() => anchor.onResize());
    observer.observe(list);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
    };
  }, [threadId, hideChatUntilSecure, secretLock, chatUnlocked]);

  const onScrollMessages = () => {
    const el = scrollRef.current;
    if (!didInitialThreadScroll.current || !el?.isConnected || el.scrollTop > 80 || loadingMore || !hasMore) return;
    keepScrollRef.current = el.scrollHeight;
    void loadOlder();
  };


  const captureChannelName = conversationId ? `social-chat-capture-${conversationId}` : null;

  const handleIncomingCaptureAlert = useCallback(
    (payload: Record<string, unknown>, kind: "screenshot" | "recording") => {
      const senderId = String(payload.senderId ?? "");
      if (!conversationId || payload.chatId !== conversationId || senderId === currentUserId) return;
      if (muted || (kind === "recording" ? !recordingAlert : !screenshotAlert)) return;
      if (kind === "screenshot") {
        const now = Date.now();
        if (now - lastIncomingScreenshotAtRef.current < 3_000) return;
        lastIncomingScreenshotAtRef.current = now;
      }
      const actorName = String(payload.actorName ?? displayName ?? "Someone");
      const text =
        kind === "screenshot"
          ? `${actorName} tried to take a screenshot!`
          : `📹 ${actorName} attempted to take a screen recording`;
      toast.warning(text);
      appendSecurityNotice(text, String(payload.eventId ?? `${kind}-${Date.now()}`));
    },
    [
      appendSecurityNotice,
      conversationId,
      currentUserId,
      displayName,
      muted,
      recordingAlert,
      screenshotAlert,
    ],
  );

  useEffect(() => {
    captureChannelReadyRef.current = false;
    captureChannelRef.current = null;
    pendingCaptureAlertsRef.current = [];
    if (!captureChannelName || !currentUserId) return;
    let alive = true;
    let retry: number | null = null;
    let retryCount = 0;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const scheduleRetry = () => {
      if (!alive || retry !== null) return;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(retryCount, 4));
      retryCount += 1;
      retry = window.setTimeout(() => {
        retry = null;
        subscribe();
      }, delay);
    };
    const receive = (
      nextChannel: ReturnType<typeof supabase.channel>,
      payload: unknown,
      kind: "screenshot" | "recording",
    ) => {
      if (!alive || channel !== nextChannel) return;
      try {
        const value =
          payload && typeof payload === "object"
            ? (payload as Record<string, unknown>)
            : {};
        handleIncomingCaptureAlert(value, kind);
      } catch (cause) {
        console.warn("[chat-capture] incoming alert handler failed", cause);
      }
    };
    const subscribe = () => {
      if (!alive) return;
      try {
        const nextChannel = supabase
          .channel(captureChannelName)
          .on("broadcast", { event: "send_system_alert" }, ({ payload }) => {
            const value =
              payload && typeof payload === "object"
                ? (payload as Record<string, unknown>)
                : {};
            receive(
              nextChannel,
              value,
              value.kind === "recording" ? "recording" : "screenshot",
            );
          })
          .on("broadcast", { event: "USER_SCREENSHOT_TAKEN" }, ({ payload }) => {
            receive(nextChannel, payload, "screenshot");
          })
          .on("broadcast", { event: "USER_SCREEN_RECORDING_ALERT" }, ({ payload }) => {
            receive(nextChannel, payload, "recording");
          });
        channel = nextChannel;
        captureChannelRef.current = nextChannel;
        nextChannel.subscribe((status) => {
          if (!alive || channel !== nextChannel) return;
          try {
            if (status === "SUBSCRIBED") {
              retryCount = 0;
              captureChannelReadyRef.current = true;
              const pending = pendingCaptureAlertsRef.current.splice(0);
              pending.forEach(({ event, payload }) => {
                void sendCaptureAlertSafely(nextChannel, event, payload).then((sent) => {
                  if (!sent && alive) {
                    pendingCaptureAlertsRef.current.push({ event, payload });
                    toast.error("Screenshot alert could not be sent. Check your connection.");
                  }
                });
              });
              return;
            }
            if (!["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) return;
            captureChannelReadyRef.current = false;
            channel = null;
            if (captureChannelRef.current === nextChannel) captureChannelRef.current = null;
            cleanupChatRealtimeChannel(nextChannel, "capture-alert reconnect");
            scheduleRetry();
          } catch (cause) {
            console.warn("[chat-capture] realtime status handler failed", cause);
            captureChannelReadyRef.current = false;
            channel = null;
            if (captureChannelRef.current === nextChannel) captureChannelRef.current = null;
            cleanupChatRealtimeChannel(nextChannel, "capture-alert status failure");
            scheduleRetry();
          }
        });
      } catch (cause) {
        console.warn("[chat-capture] realtime setup failed", cause);
        const failed = channel;
        channel = null;
        captureChannelReadyRef.current = false;
        captureChannelRef.current = null;
        if (failed) cleanupChatRealtimeChannel(failed, "capture-alert setup failure");
        scheduleRetry();
      }
    };
    subscribe();
    return () => {
      alive = false;
      if (retry !== null) window.clearTimeout(retry);
      captureChannelReadyRef.current = false;
      if (captureChannelRef.current === channel) captureChannelRef.current = null;
      pendingCaptureAlertsRef.current = [];
      if (channel) cleanupChatRealtimeChannel(channel, "capture-alert cleanup");
      channel = null;
    };
  }, [captureChannelName, currentUserId, handleIncomingCaptureAlert, recordingAlert, screenshotAlert]);

  useEffect(() => {
    if (!captureChannelName || !conversationId || !currentUserId) return;

    return listenForAndroidCaptureEvents((kind) => {
      const payload = {
        chatId: conversationId,
        senderId: currentUserId,
        actorName: currentUserName,
        kind,
        eventId: `${currentUserId}-${Date.now()}`,
      };
      void sendCaptureAlertPushSafely(payload);
      const channel = captureChannelRef.current;
      if (captureChannelReadyRef.current && channel) {
        void sendCaptureAlertSafely(channel, "send_system_alert", payload).then((sent) => {
          if (!sent) {
            pendingCaptureAlertsRef.current.push({
              event: "send_system_alert",
              payload,
            });
            toast.error("Screenshot alert could not be sent. Check your connection.");
          }
        });
      } else {
        pendingCaptureAlertsRef.current.push({
          event: "send_system_alert",
          payload,
        });
      }
    });
  }, [captureChannelName, conversationId, currentUserId, currentUserName]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    if (isRecording) {
      timer = setInterval(() => setRecordingTime((prev) => prev + 1), 1000);
    } else {
      setRecordingTime(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isRecording]);


  const doSend = (currentMsg: string) => {
    setTyping(false);
    if (currentUserId) {
        void sendToDb({
          content: currentMsg,
          metadata: replyTo ? { reply_to: replyTo } : undefined,
        }).then((sent) => {
        if (sent.error) toast.error(sent.error);
      });
    } else {
      toast.error("Sign in to send messages.");
    }
    setMessage("");
    setReplyTo(null);
    setShowEmojis(false);
  };

  const handleSend = () => {
    if (!message.trim() || blocked) return;
    if (needsProtectionWarning(message)) {
      setProtectionWarning(message);
      return;
    }
    doSend(message);
  };

  useLayoutEffect(() => {
    const input = messageInputRef.current;
    if (!input) return;

    const maxHeight = Math.max(96, Math.min(window.innerHeight * 0.4, 280));
    input.style.height = "42px";
    input.style.height = `${Math.min(input.scrollHeight, maxHeight)}px`;
    input.style.overflowY = input.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [message]);

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (
      file.type.startsWith("video/") ||
      /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(file.name)
    ) {
      setCaption("");
      openRecordedVideo(file);
      return;
    }
    await prepareImageFile(file);
  };

  const openRecordedVideo = (file: File) => {
    const inputSizeError = getCompactVideoInputSizeError("chat", file.size);
    if (inputSizeError) {
      toast.error(inputSizeError);
      return;
    }
    const url = URL.createObjectURL(file);
    setRecordedVideo({ file, url, posterUrl: null });
    void generateChatVideoPoster(file)
      .then((posterUrl) => {
        if (!posterUrl) return;
        setRecordedVideo((current) =>
          current?.url === url ? { ...current, posterUrl } : current,
        );
      })
      .catch((error) => {
        console.warn("[chat-media] preview thumbnail generation failed", error);
      });
  };

  const prepareImageFile = async (file: File) => {
    try {
      cameraCapturedPhotoRef.current = null;
      cameraCapturedPhotoPreviewRef.current = null;
      // Compress on-device first so sending/uploading is near-instant.
      const compressed = await compressImageFile(file, {
        maxDim: 1080,
        quality: 0.8,
        maxBytes: 500_000,
      });
      setCaption("");
      setSelectedFilter("normal");
      setShowFilters(false);
      setSelectedImage(compressed);
    } catch (cause) {
      console.error("[chat-media] image compression failed", cause);
      toast.error("Couldn't prepare that image. Please try another.");
    }
  };

  const handleCapturedPhoto = (file: File) => {
    if (selectedImage?.startsWith("blob:")) URL.revokeObjectURL(selectedImage);
    const previewUrl = URL.createObjectURL(file);
    cameraCapturedPhotoRef.current = file;
    cameraCapturedPhotoPreviewRef.current = previewUrl;
    setCaption("");
    setSelectedFilter("normal");
    setShowFilters(false);
    setOverlays([]);
    setSelectedImage(previewUrl);
  };

  const handleCapturedVideo = (file: File) => {
    setCaption("");
    openRecordedVideo(file);
  };

  useEffect(() => {
    if (!recordedVideo) return;
    return () => URL.revokeObjectURL(recordedVideo.url);
  }, [recordedVideo]);

  const sendCameraPhoto = async () => {
    if (!selectedImage || cameraPhotoSendInFlightRef.current) return;
    cameraPhotoSendInFlightRef.current = true;
    setIsSendingCameraPhoto(true);
    const originalSource = selectedImage;
    const capturedFile =
      cameraCapturedPhotoPreviewRef.current === originalSource
        ? cameraCapturedPhotoRef.current
        : null;
    const uploadSource = capturedFile ? URL.createObjectURL(capturedFile) : originalSource;
    const localPreviewUrl = capturedFile ? URL.createObjectURL(capturedFile) : originalSource;
    const savedCaption = caption.trim();
    const pendingId = `local-camera-image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const createdAt = Date.now();
    const pendingMessage: Message = {
      id: pendingId,
      text: savedCaption || undefined,
      image: localPreviewUrl,
      mediaKind: "image",
      mediaMimeType: capturedFile?.type || "image/jpeg",
      sender: "me",
      time: fmtTime(new Date(createdAt).toISOString()),
      ts: createdAt,
      local: true,
      uploadProgress: 0,
    };
    setLocalMessages((previous) => [...previous, pendingMessage]);
    handleClosePreview();
    let finalImage = uploadSource;
    try {
      const filterCss = filters.find((filter) => filter.id === selectedFilter)?.css ?? "none";
      finalImage = await renderPhoto(
        uploadSource,
        filterCss,
        overlays,
        capturedFile ? { type: "image/jpeg", quality: 0.94 } : undefined,
      );
      finalImage = await compressImageDataUrl(finalImage, {
        maxDim: 1080,
        quality: 0.8,
        maxBytes: 500_000,
      });
      setLocalMessages((previous) =>
        previous.map((item) =>
          item.id === pendingId ? { ...item, image: finalImage } : item,
        ),
      );
      if (currentUserId) {
        const contentType =
          finalImage.match(/^data:(image\/[a-z0-9.+-]+)/i)?.[1]?.toLowerCase() ||
          capturedFile?.type ||
          "image/jpeg";
        const extension =
          contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1] || "jpg";
        const path = `${currentUserId}/${threadId}/image-${Date.now()}.${extension}`;
        const uploaded = await uploadSourceWithProgress(
          STORAGE_BUCKETS.messages,
          path,
          finalImage,
          contentType,
          (percent) => {
            setLocalMessages((previous) =>
              previous.map((item) =>
                item.id === pendingId ? { ...item, uploadProgress: percent } : item,
              ),
            );
          },
        );
        if (uploaded.error || !uploaded.url) {
          setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
          if (localPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(localPreviewUrl);
          setSelectedImage(finalImage);
          setCaption(savedCaption);
          toast.error(uploaded.error ?? "Image upload failed");
          return;
        }
        const sendPromise = sendToDb({
          media_url: uploaded.url,
          content: savedCaption,
          metadata: {
            ...(replyTo ? { reply_to: replyTo } : {}),
            media_bucket: STORAGE_BUCKETS.messages,
            media_path: path,
          },
          viewOnce: settings.viewOnce,
          expiringMedia: settings.viewOnce,
        });
        setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
        const sent = await sendPromise;
        if (sent.error) {
          if (localPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(localPreviewUrl);
          setSelectedImage(finalImage);
          setCaption(savedCaption);
          toast.error(sent.error);
          return;
        }
        setReplyTo(null);
      } else {
        setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
        if (localPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(localPreviewUrl);
        toast.error("Sign in to send messages.");
        setSelectedImage(finalImage);
        setCaption(savedCaption);
        return;
      }
      if (localPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(localPreviewUrl);
      if (uploadSource.startsWith("blob:") && uploadSource !== localPreviewUrl) {
        URL.revokeObjectURL(uploadSource);
      }
    } catch (error) {
      setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
      if (localPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(localPreviewUrl);
      setSelectedImage(finalImage);
      setCaption(savedCaption);
      console.error("[chat-media] camera photo send failed", error);
      toast.error("Couldn't send that photo. Please try again.");
    } finally {
      cameraPhotoSendInFlightRef.current = false;
      setIsSendingCameraPhoto(false);
    }
  };

  const sendRecordedVideo = async () => {
    if (!recordedVideo || cameraVideoSendInFlightRef.current) return;
    const file = recordedVideo.file;
    const posterUrl = recordedVideo.posterUrl;
    const inputSizeError = getCompactVideoInputSizeError("chat", file.size);
    if (inputSizeError) {
      toast.error(inputSizeError);
      return;
    }
    if (!currentUserId) {
      toast.error("Sign in to send messages.");
      return;
    }
    cameraVideoSendInFlightRef.current = true;
    setIsSendingCameraVideo(true);
    const savedCaption = caption.trim();
    const localPreviewUrl = URL.createObjectURL(file);
    const pendingId = `local-camera-video-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const createdAt = Date.now();
    const pendingMessage: Message = {
      id: pendingId,
      text: savedCaption || undefined,
      image: localPreviewUrl,
      mediaKind: "video",
      mediaMimeType: file.type || "video/webm",
      localPosterUrl: posterUrl ?? undefined,
      sender: "me",
      time: fmtTime(new Date(createdAt).toISOString()),
      ts: createdAt,
      local: true,
      uploadProgress: 0,
    };
    setLocalMessages((previous) => [...previous, pendingMessage]);
    setRecordedVideo(null);
    setCaption("");
    try {
      const inputExtension = file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
      const inputVideoFormats: Record<string, { mimeType: string; extension: string }> = {
        mp4: { mimeType: "video/mp4", extension: "mp4" },
        mov: { mimeType: "video/quicktime", extension: "mov" },
        m4v: { mimeType: "video/x-m4v", extension: "m4v" },
        webm: { mimeType: "video/webm", extension: "webm" },
        "3gp": { mimeType: "video/3gpp", extension: "3gp" },
        mkv: { mimeType: "video/x-matroska", extension: "mkv" },
      };
      const inferredFormat = inputExtension ? inputVideoFormats[inputExtension] : undefined;
      const fallbackMimeType = inferredFormat?.mimeType ?? "video/mp4";
      const compressionSource = file.type.startsWith("video/")
        ? file
        : new File([file], file.name || "chat-video.mp4", {
            type: fallbackMimeType,
            lastModified: file.lastModified || Date.now(),
          });
      const profile = await getChatVideoOptimizationProfile(compressionSource);
      const videoBudget = {
        targetTier: "1080p" as const,
        maxBytes: MAX_CHAT_VIDEO_INPUT_BYTES,
        maxVideoBitrate: profile.maxVideoBitrate,
        audioBitrate: CHAT_VIDEO_AUDIO_BITRATE,
        minVideoBitrate: 300_000,
        requireMaxBytes: true,
        ensureFastStart: true,
      };
      let uploadFile: Blob;
      if (profile.alreadyOptimized) {
        // Avoid a slow JS-to-native file copy when the clip already meets the
        // Chat resolution and bitrate profile.
        uploadFile = compressionSource;
      } else if (supportsNativeVideoOptimization()) {
        try {
          uploadFile = await compressNativeVideoBlob(
            compressionSource,
            "chat",
            (percent) => {
              const progress = Math.round(Math.max(0, Math.min(100, percent)) * 0.15);
              setLocalMessages((previous) =>
                previous.map((item) =>
                  item.id === pendingId ? { ...item, uploadProgress: progress } : item,
                ),
              );
            },
          );
        } catch (error) {
          console.warn(
            "Native chat-video compression failed; sending the original within the 100 MB limit.",
            error,
          );
          // Don't block sending with a second software transcode on Android.
          // The selected source passed the input cap and keeps its original quality.
          uploadFile = compressionSource;
        }
      } else {
        uploadFile = await compressVideoBlobToBudget(
          compressionSource,
          videoBudget,
          (percent) => {
            const progress = Math.round(Math.max(0, Math.min(100, percent)) * 0.15);
            setLocalMessages((previous) =>
              previous.map((item) =>
                item.id === pendingId ? { ...item, uploadProgress: progress } : item,
              ),
            );
          },
        );
      }
      if (uploadFile.size > MAX_CHAT_VIDEO_INPUT_BYTES) {
        throw new Error("Chat video must be 100 MB or smaller.");
      }
      const mimeType = uploadFile.type.startsWith("video/")
        ? uploadFile.type.split(";")[0]
        : "video/mp4";
      const extension = mimeType.toLowerCase().includes("webm")
        ? "webm"
        : mimeType.toLowerCase().includes("quicktime")
          ? "mov"
          : mimeType.toLowerCase().includes("x-m4v")
            ? "m4v"
            : mimeType.toLowerCase().includes("3gpp")
              ? "3gp"
              : mimeType.toLowerCase().includes("matroska")
                ? "mkv"
                : "mp4";
      const path = `${currentUserId}/${threadId}/video-${Date.now()}.${extension}`;
      const uploaded = await uploadWithProgress(
        STORAGE_BUCKETS.messages,
        path,
        uploadFile,
        mimeType,
        (percent) => {
          setLocalMessages((previous) =>
            previous.map((item) =>
              item.id === pendingId
                ? {
                    ...item,
                    uploadProgress:
                      15 + Math.round(Math.max(0, Math.min(100, percent)) * 0.85),
                  }
                : item,
            ),
          );
        },
      );
      if (uploaded.error || !uploaded.url) {
        setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
        URL.revokeObjectURL(localPreviewUrl);
        setRecordedVideo({ file, url: URL.createObjectURL(file), posterUrl });
        setCaption(savedCaption);
        toast.error(uploaded.error ?? "Video upload failed.");
        return;
      }
      const sendPromise = sendToDb({
        media_url: uploaded.url,
        content: savedCaption,
        metadata: {
          ...(replyTo ? { reply_to: replyTo } : {}),
          media_bucket: STORAGE_BUCKETS.messages,
          media_path: path,
          media_type: mimeType.split(";")[0],
        },
        viewOnce: settings.viewOnce,
        expiringMedia: settings.viewOnce,
      });
      setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
      const sent = await sendPromise;
      if (sent.error) {
        URL.revokeObjectURL(localPreviewUrl);
        setRecordedVideo({ file, url: URL.createObjectURL(file), posterUrl });
        setCaption(savedCaption);
        toast.error(sent.error);
        return;
      }
      setReplyTo(null);
      URL.revokeObjectURL(localPreviewUrl);
    } catch (error) {
      setLocalMessages((previous) => previous.filter((item) => item.id !== pendingId));
      URL.revokeObjectURL(localPreviewUrl);
      setRecordedVideo({ file, url: URL.createObjectURL(file), posterUrl });
      setCaption(savedCaption);
      toast.error(error instanceof Error ? error.message : "Video upload failed.");
    } finally {
      cameraVideoSendInFlightRef.current = false;
      setIsSendingCameraVideo(false);
    }
  };

  const startRecording = async () => {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const activeStream = stream;
      const recorder = new MediaRecorder(activeStream);
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];

      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        mediaRecorderRef.current = null;
        activeStream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        void (async () => {
          try {
            if (!currentUserId) return;
            const path = `${currentUserId}/${threadId}/voice-${Date.now()}.webm`;
            const uploaded = await uploadWithProgress(
              STORAGE_BUCKETS.voiceNotes,
              path,
              blob,
              "audio/webm",
            );
            if (uploaded.error || !uploaded.url) {
              toast.error(uploaded.error ?? "Voice note upload failed");
              return;
            }
            const sent = await sendToDb({
              voice_note_url: uploaded.url,
              viewOnce: settings.viewOnce,
              expiringMedia: settings.viewOnce,
              metadata: {
                ...(replyTo ? { reply_to: replyTo } : {}),
                media_bucket: STORAGE_BUCKETS.voiceNotes,
                media_path: path,
              },
            });
            if (sent.error) toast.error(sent.error);
            else setReplyTo(null);
          } catch (cause) {
            console.error("[chat-media] voice note send failed", cause);
            toast.error("Couldn't send that voice note. Please try again.");
          }
        })();
      };

      recorder.start();
      setIsRecording(true);
    } catch (err) {
      stream?.getTracks().forEach((track) => track.stop());
      console.error("Microphone error", err);
      toast.error("Couldn't start voice recording. Check microphone permission and try again.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      try {
        mediaRecorderRef.current.stop();
      } catch (cause) {
        console.warn("[chat-media] stopping voice recording failed", cause);
      } finally {
        setIsRecording(false);
      }
    }
  };

  // Fail closed for message content, not for the public header/loading shell.
  if (hideChatUntilSecure) {
    return (
      <ChatOpeningShell
        name={peer.peerName || "Chat"}
        onBack={() => void navigate({ to: "/chat", replace: true })}
      />
    );
  }

  return (
    <ChatViewport>
    <div
      hidden={secretLock && !chatUnlocked}
      data-testid="chat-screen"
      data-chat-fixed-surface
      className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] w-screen flex-col overflow-hidden bg-black font-sans text-white"
    >
      <input type="file" ref={fileInputRef} accept="image/*,video/*" className="hidden" onChange={handleImageSelect} />
      {/* TOP HEADER */}
      <div
        data-testid="chat-header"
        className="chat-header sticky top-0 z-50 flex min-w-0 shrink-0 items-center gap-2 border-b border-zinc-800/80 bg-zinc-950 px-3 pb-3 pt-[max(env(safe-area-inset-top,0px),24px)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            onClick={() => void navigate({ to: "/chat", replace: true })}
            aria-label="Back to Chat"
            className="grid h-9 w-8 shrink-0 place-items-center rounded-full text-zinc-300 hover:text-white"
          >
            <ArrowLeft size={22} />
          </button>
          
          <div
            className="relative h-10 w-10 shrink-0 cursor-pointer"
            onPointerDown={openPeerProfile.preload}
            onClick={openPeerProfile.go}
          >
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-pink-500 to-purple-600 flex items-center justify-center font-bold text-white shadow-md">
              <ProfileAvatar
                user={{ full_name: displayName, avatar_url: peer.avatarUrl }}
              />
            </div>
            <span
              className={`absolute bottom-0 right-0 w-3 h-3 border-2 border-black rounded-full ${
                peerOnline ? "bg-emerald-500" : "bg-zinc-600"
              }`}
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <span
              className="flex min-w-0 items-center gap-1 text-sm font-bold leading-tight text-white cursor-pointer"
              onPointerDown={openPeerProfile.preload}
              onClick={openPeerProfile.go}
            >
              <span className="min-w-0 truncate">{displayName}</span>
              {secretLock && <Lock size={12} className="shrink-0 text-purple-400" />}
              {muted && <BellOff size={12} className="shrink-0 text-zinc-500" />}
            </span>
            <span className="whitespace-nowrap text-[11px] font-medium">
              {blocked ? (
                <span className="text-red-400">Blocked</span>
              ) : peerTyping ? (
                <span className="text-purple-400">typing...</span>
              ) : peerOnline ? (
                <span className="text-emerald-400">Online</span>
              ) : (
                <span className="text-zinc-500">Offline</span>
              )}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 text-zinc-300">
          <button
            disabled={callsBlockedByMessageRequest}
            onClick={() =>
              void startCall({
                threadId,
                peerId: peer.peerId ?? undefined,
                peerName: displayName,
                avatarUrl: peer.avatarUrl ?? null,
                mode: "audio",
              }).catch((cause) => {
                console.error("[social-chat] voice call start failed", cause);
                toast.error("Couldn't start the call. Please try again.");
              })
            }
            aria-label="Voice call"
            title={callsBlockedByMessageRequest ? "Calls are available after the message request is accepted." : "Voice call"}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Phone size={20} />
          </button>
          <button
            disabled={callsBlockedByMessageRequest}
            onClick={() =>
              void startCall({
                threadId,
                peerId: peer.peerId ?? undefined,
                peerName: displayName,
                avatarUrl: peer.avatarUrl ?? null,
                mode: "video",
              }).catch((cause) => {
                console.error("[social-chat] video call start failed", cause);
                toast.error("Couldn't start the call. Please try again.");
              })
            }
            aria-label="Video call"
            title={callsBlockedByMessageRequest ? "Calls are available after the message request is accepted." : "Video call"}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Video size={20} />
          </button>
          <button
            onClick={() => setShowOptionsMenu(!showOptionsMenu)}
            aria-label="Chat options"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10 hover:text-white"
          >
            <MoreVertical size={20} />
          </button>
        </div>

        {/* 3-DOTS OPTIONS DROPDOWN WITH ALL 9 EXACT OPTIONS */}
        {showOptionsMenu && (
          <>
            <div className="fixed inset-0 z-[75]" onClick={() => setShowOptionsMenu(false)} />
            <div className="absolute right-3 top-full z-[80] mt-2 max-h-[calc(100dvh_-_env(safe-area-inset-top,24px)_-_1rem)] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900/95 p-2 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-150">
              <MenuItem
                icon={<Palette size={16} className="text-zinc-400" />}
                label="Chat theme"
                onClick={() => setShowChatThemePicker((open) => !open)}
              />
              {showChatThemePicker && (
                <div
                  data-testid="chat-theme-picker"
                  className="mb-1 rounded-xl border border-zinc-800 bg-black/25 p-2"
                >
                  <p className="px-2 pb-1.5 pt-1 text-[9px] font-bold uppercase tracking-[0.14em] text-zinc-500">
                    Outgoing message color
                  </p>
                  {CHAT_BUBBLE_THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      data-testid={`chat-theme-option-${theme.id}`}
                      aria-pressed={selectedChatBubbleTheme === theme.id}
                      disabled={!chatThemeStorageKey}
                      onClick={() => chooseChatBubbleTheme(theme.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[11px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800/80 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className={`h-5 w-8 shrink-0 rounded-full ${theme.swatchClass}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{theme.label}</span>
                      {selectedChatBubbleTheme === theme.id && (
                        <Check size={14} className="shrink-0 text-emerald-300" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="chat-theme-reset"
                    aria-pressed={selectedChatBubbleTheme === null}
                    disabled={!chatThemeStorageKey}
                    onClick={() => chooseChatBubbleTheme(null)}
                    className="mt-1 flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-[10px] font-medium text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Use original colors
                    {selectedChatBubbleTheme === null && (
                      <Check size={13} className="text-emerald-300" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
              <MenuItem icon={<Pencil size={16} className="text-zinc-400" />} label="Change Display Name" onClick={() => {
                setNameDraft(displayName);
                setNameDialogOpen(true);
                setShowOptionsMenu(false);
              }} />
              <MenuItem icon={<Lock size={16} className="text-zinc-400" />} label="Secret Lock Chat" state={secretLock} onClick={() => {
                void toggleSecretLock();
                setShowOptionsMenu(false);
              }} />
              <MenuItem icon={<EyeOff size={16} className="text-zinc-400" />} label="View Once Media" state={settings.viewOnce} onClick={() => {
                void updateSetting({ viewOnce: !settings.viewOnce }, `View once media ${!settings.viewOnce ? "on" : "off"}`);
                setShowOptionsMenu(false);
              }} />
              <MenuItem icon={<Clock size={16} className="text-zinc-400" />} label={settings.autoDeleteSetting === "off" ? "Auto Delete Messages" : `Auto Delete: ${autoDeleteLabel(settings.autoDeleteSetting)}`} state={settings.autoDeleteSetting !== "off"} onClick={() => {
                setAutoDeleteOpen(true);
                setShowOptionsMenu(false);
              }} />
              <MenuItem
                icon={<Shield size={16} className="text-zinc-400" />}
                label="Protect Chat (Block Screenshots & Recording)"
                state={protectChatEnabled}
                onClick={() => {
                  if (!chatSettingsResolvedForThread) {
                    toast.info("Chat settings are still loading.");
                  } else if (
                    protectChatEnabled &&
                    settings.protectChatEnabledBy &&
                    settings.protectChatEnabledBy !== currentUserId
                  ) {
                    toast.info("Only the user who enabled protection can turn it off.");
                  } else {
                    const next = !settings.protectChatEnabled;
                    void updateSetting(
                      { protectChatEnabled: next },
                      `Chat protection ${next ? "enabled" : "disabled"}`,
                    );
                  }
                  setShowOptionsMenu(false);
                }}
              />
              <MenuItem icon={<BellOff size={16} className="text-zinc-400" />} label="Mute Notifications" state={muted} onClick={() => {
                void updateSetting({ muted: !muted }, `Notifications ${!muted ? "muted" : "unmuted"}`);
                setShowOptionsMenu(false);
              }} />
              <MenuItem icon={<Trash2 size={16} className="text-zinc-400" />} label="Clear Chat" onClick={() => {
                setClearConfirmOpen(true);
                setShowOptionsMenu(false);
              }} />
              <MenuItem
                danger
                icon={<UserX size={16} className="text-red-400" />}
                label={blocked ? "Unblock User" : "Block User"}
                onClick={() => {
                  setShowOptionsMenu(false);
                  if (blocked) void unblockUser();
                  else setBlockConfirmOpen(true);
                }}
              />
              <MenuItem
                danger
                icon={<Flag size={16} className="text-red-400" />}
                label={reported ? "Reported" : "Report User"}
                onClick={() => {
                  setShowOptionsMenu(false);
                  if (reported) {
                    toast.info("You have already reported this user.");
                    return;
                  }
                  setReportMessageId(null);
                  setReportReason("");
                  setReportUserOpen(true);
                }}
              />
            </div>
          </>
        )}
      </div>

      {blockConfirmOpen && (
        <div
          className="fixed inset-0 z-[150] grid place-items-center bg-black/75 px-5"
          onClick={() => !blockSubmitting && setBlockConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="block-user-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
          >
            <h2 id="block-user-title" className="text-base font-bold text-white">
              Are you sure you want to block this user?
            </h2>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setBlockConfirmOpen(false)}
                disabled={blockSubmitting}
                className="flex-1 rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmBlockUser()}
                disabled={blockSubmitting}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {blockSubmitting ? "Blocking…" : "Block"}
              </button>
            </div>
          </div>
        </div>
      )}

      {reportUserOpen && (
        <div
          className="fixed inset-0 z-[150] grid place-items-center bg-black/75 px-5"
          onClick={() => !reportSubmitting && setReportUserOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-user-title"
            onClick={(event) => event.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 id="report-user-title" className="text-base font-bold text-white">
                {reportMessageId ? "Report message" : "Report User"}
              </h2>
              <button
                type="button"
                aria-label="Close report dialog"
                onClick={() => setReportUserOpen(false)}
                disabled={reportSubmitting}
                className="rounded-full p-2 text-zinc-400 hover:bg-zinc-800 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-zinc-400">
              {reportMessageId
                ? "Only the message reference and your reason are sent for review. Do not forward or attach illegal imagery."
                : "Do not forward or attach illegal imagery. Child-safety reports are prioritized."}
            </p>
            <div role="radiogroup" aria-label="Report reason" className="space-y-2">
              {SOCIAL_USER_REPORT_REASONS.map((reason) => {
                const selected = reportReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setReportReason(reason)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left text-sm ${
                      selected
                        ? "border-purple-500 bg-purple-500/10 text-white"
                        : "border-zinc-800 bg-zinc-950/60 text-zinc-200"
                    }`}
                  >
                    <span>{reason}</span>
                    {selected && <Check size={16} className="text-purple-300" />}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void submitUserReport()}
              disabled={reportSubmitting || !reportReason}
              className="mt-4 w-full rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {reportSubmitting ? "Submitting…" : "Submit"}
            </button>
          </div>
        </div>
      )}

      {autoDeleteOpen && (
        <div className="fixed inset-0 z-[130] grid place-items-center bg-black/70 px-6" onClick={() => setAutoDeleteOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="auto-delete-title"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-xs space-y-1 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-4 shadow-2xl"
          >
            <h2 id="auto-delete-title" className="px-2 pb-2 text-sm font-bold text-white">Auto-delete messages</h2>
            {AUTO_DELETE_OPTIONS.map((option) => {
              const isAfterView = option.value === "after_view";
              const selected = isAfterView
                ? normalizeAutoDeleteSetting(settings.autoDeleteSetting) === "after_view"
                : settings.autoDeleteSetting === option.value;
              return (
                <React.Fragment key={option.value}>
                  <button
                    type="button"
                    aria-expanded={isAfterView ? true : undefined}
                    aria-controls={isAfterView ? "vanish-timer-options" : undefined}
                    onClick={() => {
                      if (isAfterView) {
                        const alreadySelected =
                          normalizeAutoDeleteSetting(settings.autoDeleteSetting) === "after_view";
                        if (!alreadySelected) {
                          void setAutoDeleteSetting("after_view").then((result) => {
                            if (result.error) toast.error(result.error);
                            else toast.success("Auto-delete after view: immediately (on exit)");
                          });
                        }
                        return;
                      }
                      void setAutoDeleteSetting(option.value).then((result) => {
                        if (result.error) toast.error(result.error);
                        else {
                          toast.success(`Auto-delete ${option.label.toLowerCase()}`);
                          setAutoDeleteOpen(false);
                        }
                      });
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-zinc-800 ${
                      selected ? "font-bold text-purple-300" : "text-zinc-200"
                    }`}
                  >
                    {option.label}
                    <span className="flex items-center gap-2">
                      {selected && <CheckCheck size={16} />}
                    </span>
                  </button>
                  {isAfterView && (
                    <div
                      id="vanish-timer-options"
                      className="ml-3 space-y-1 border-l border-zinc-700 pl-2"
                    >
                      {VANISH_TIMER_OPTIONS.map((timerOption) => (
                        <button
                          key={timerOption.value}
                          type="button"
                          onClick={() => {
                            void setAutoDeleteSetting(timerOption.value).then((result) => {
                              if (result.error) {
                                toast.error(result.error);
                                return;
                              }
                              toast.success(`Vanish timer: ${timerOption.label.toLowerCase()}`);
                              setAutoDeleteOpen(false);
                            });
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors hover:bg-zinc-800 ${
                            settings.autoDeleteSetting === timerOption.value
                              ? "font-semibold text-purple-300"
                              : "text-zinc-300"
                          }`}
                        >
                          {timerOption.label}
                          {settings.autoDeleteSetting === timerOption.value && (
                            <CheckCheck size={14} />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {protectionWarning !== null && (
        <div className="fixed inset-0 z-[140] grid place-items-center bg-black/70 px-6" onClick={() => setProtectionWarning(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-center">
            <h3 className="text-sm font-bold text-white">{PLATFORM_PROTECTION_WARNING_TITLE}</h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">{PLATFORM_PROTECTION_WARNING_BODY}</p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                onClick={() => { setProtectionWarning(null); void navigate({ to: "/wallet" }); }}
                className="w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground"
              >
                Create Official Sponsorship Deal
              </button>
              <button
                onClick={() => { const text = protectionWarning; setProtectionWarning(null); doSend(text); }}
                className="w-full rounded-xl border border-zinc-700 px-4 py-2.5 text-xs font-semibold text-zinc-300"
              >
                Proceed Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {isPendingRequestRecipient ? (
        <div className="flex shrink-0 items-center gap-3 border-b border-zinc-800 bg-zinc-900 px-4 py-3">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-zinc-300">
            Message request · Accept to reply, share read receipts, or call.
          </p>
          <button
            type="button"
            disabled={messageRequestAction !== null}
            onClick={() => void respondToMessageRequest("decline")}
            className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-50"
          >
            Decline
          </button>
          <button
            type="button"
            disabled={messageRequestAction !== null}
            onClick={() => void respondToMessageRequest("accept")}
            className="rounded-full bg-pink-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {messageRequestAction === "accept" ? "Accepting…" : "Accept"}
          </button>
        </div>
      ) : isPendingRequestSender ? (
        <div className="shrink-0 border-b border-zinc-800 bg-zinc-900 px-4 py-2 text-center text-xs text-zinc-400">
          Message request sent · Calls and read receipts are unavailable until accepted.
        </div>
      ) : isUnacceptedRequestRecipient || isUnacceptedRequestSender ? (
        <div className="shrink-0 border-b border-zinc-800 bg-zinc-900 px-4 py-2 text-center text-xs text-zinc-400">
          This message request was declined.
        </div>
      ) : null}

      {/* MESSAGES AREA */}
      {selectMode && (
        <div className="flex items-center justify-between px-4 py-2 bg-zinc-900 border-b border-zinc-800 shrink-0">
          <button onClick={exitSelectMode} className="text-xs font-semibold text-zinc-300">Cancel</button>
          <span className="text-xs font-bold text-white">{selectedIds.length} selected</span>
          <button
            onClick={() => { deleteIds(selectedIds); setSelectMode(false); }}
            disabled={selectedIds.length === 0}
            className={`text-xs font-bold flex items-center gap-1 ${selectedIds.length ? "text-red-400" : "text-zinc-600"}`}
          >
            <Trash2 size={15} /> Delete
          </button>
        </div>
      )}

      <div
        id="chat-messages-container"
        data-testid="chat-messages"
        role="log"
        aria-label="Chat messages"
        ref={scrollRef}
        onScroll={onScrollMessages}
        className="chat-messages-container-override relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain [-webkit-overflow-scrolling:touch] p-4 bg-zinc-950/50"
        onClick={() => setShowOptionsMenu(false)}
      >
        <div
          className="chat-message-list-override relative min-h-full space-y-3.5"
          style={{ width: "100%", minWidth: "100%" }}
        >
        {messagesLoading && messages.length === 0 ? (
          <div
            className="space-y-4 py-3"
            role="status"
            aria-label="Loading messages"
            aria-busy="true"
            data-testid="chat-loading-skeleton"
          >
            <div className="ml-auto h-10 w-2/3 animate-pulse rounded-2xl bg-zinc-800/80" />
            <div className="h-12 w-3/4 animate-pulse rounded-2xl bg-zinc-800/80" />
            <div className="ml-auto h-9 w-1/2 animate-pulse rounded-2xl bg-zinc-800/80" />
          </div>
        ) : null}
        {loadingMore ? (
          <p className="py-1 text-center text-[11px] text-zinc-500">Loading older messages…</p>
        ) : null}
        {messages.map((m) => (
          <React.Fragment key={`${threadId}:${m.id}`}>
          {initialUnreadReadyKey === `${threadId}:${currentUserId}` &&
          initialUnreadMessageRef.current?.threadId === threadId &&
          initialUnreadMessageRef.current.messageId === m.id ? (
            <div
              data-chat-new-messages-divider={m.id}
              data-testid={`divider-new-messages-${m.id}`}
              className="flex items-center gap-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-pink-300/80"
            >
              <span className="h-px flex-1 bg-pink-400/20" />
              <span>New Messages</span>
              <span className="h-px flex-1 bg-pink-400/20" />
            </div>
          ) : null}
          <ChatMessageErrorBoundary>
          {m.system ? (
          missedCallTypeFromText(m.text) ? (
            <MissedCallPill text={m.text} timestamp={m.ts} now={relativeNow} />
          ) : (
            <p className="mx-auto flex w-fit items-center gap-2 rounded-full bg-zinc-800/70 px-3 py-1 text-center text-[11px] text-zinc-400">
              <span>{m.text}</span>
              <time dateTime={new Date(m.ts).toISOString()} className="text-[10px] text-zinc-500">
                {formatChatRelativeTime(m.ts, relativeNow)}
              </time>
            </p>
          )
        ) : (
          <div
            data-chat-message-id={m.id}
            onPointerDown={(event) => startMessageGesture(m, event)}
            onPointerMove={moveMessageGesture}
            onPointerUp={() => endMessageGesture(m)}
            onPointerCancel={() => endMessageGesture(m)}
            onContextMenu={(e) => { e.preventDefault(); if (!selectMode) setActionSheetId(m.id); }}
            onClick={() => selectMode && toggleSelect(m.id)}
            className={`chat-message-row-override w-full min-w-full flex px-3 my-1 ${
              selectMode && selectedIds.includes(m.id) ? "rounded-2xl bg-purple-500/10 ring-1 ring-purple-500/40" : ""
            } ${m.sender === "me" ? "justify-end" : "justify-start"} ${selectMode ? "cursor-pointer select-none px-1 py-1" : "touch-pan-y"}`}
            style={{
              width: "100%",
              minWidth: "100%",
              display: "flex",
              justifyContent: m.sender === "me" ? "flex-end" : "flex-start",
              transform: swipeState?.id === m.id ? `translateX(${swipeState.offset}px)` : undefined,
              transition: swipeState?.id === m.id ? "none" : "transform 120ms ease-out",
            }}
          >
            {selectMode && (
              <span className={`mb-1 flex h-4 w-4 items-center justify-center rounded-full border ${
                selectedIds.includes(m.id) ? "border-purple-500 bg-purple-600 text-white" : "border-zinc-600"
              }`}>
                {selectedIds.includes(m.id) && <Check size={11} />}
              </span>
            )}
            <div
              onClick={(event) => handleMessageContentClick(m.id, event)}
              className={`relative flex min-w-0 flex-1 flex-col ${
                m.sender === "me" ? "items-end" : "items-start"
              }`}
            >
            {heartPopMessageId === m.id ? (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-8 z-20 text-5xl animate-burst ${
                  m.sender === "me" ? "right-8" : "left-8"
                }`}
              >
                ❤️
              </span>
            ) : null}
            {(m.text || m.isMomentReply || m.momentId || m.sharedMedia) && (
              <div
                data-chat-like-target
                className={`${m.text && !m.sharedMedia && !m.isMomentMention && !m.isMomentReply && !m.momentId ? "chat-text-bubble-override px-4 py-2" : m.isMomentReply || m.momentId || m.isMomentMention ? "w-[78%] min-w-0 px-4 py-2.5" : "max-w-[78%] px-4 py-2.5"} rounded-2xl break-words whitespace-pre-wrap text-sm text-left leading-relaxed ${
                m.sender === "me" ? `${ownMessageBubbleThemeClass} text-white rounded-br-xs` : "bg-zinc-800/90 text-zinc-100 rounded-bl-xs border border-zinc-700/50"
                } ${m.isMomentMention ? "hyphens-none" : ""}`}
                style={
                  m.text && !m.sharedMedia && !m.isMomentMention && !m.isMomentReply && !m.momentId
                    ? undefined
                    : m.isMomentReply || m.momentId || m.isMomentMention
                      ? { width: "78%", maxWidth: "78%" }
                      : { width: "fit-content", maxWidth: "78%" }
                }
              >
                {m.replyTo && <ReplyQuote reply={m.replyTo} className="mb-2 rounded-lg" />}
                {m.isMomentMention && m.text ? (
                  <div className="mb-2 w-full min-w-0 px-1 text-[13px] font-medium leading-5 text-white/95 hyphens-none">
                    <ChatMessageText
                      text={m.text}
                      constrainToParent
                      onOpenLink={(url, event) =>
                        handleMessageUrlClick(url, m.id, event)
                      }
                    />
                  </div>
                ) : null}
                {m.isMomentReply || m.momentId ? (
                  <MomentReplyCard
                    message={m}
                    preview={resolveMomentReplyPreview(m, moments)}
                    onOpen={openMomentReply}
                    onReshare={(message) =>
                      void addMentionedMomentToMyMoments(message)
                    }
                    resharing={Boolean(
                      m.momentId && resharingMomentId === m.momentId,
                    )}
                  />
                ) : null}
                {m.text && !m.sharedMedia && !m.isMomentMention ? (
                  <ChatMessageText
                    text={m.text}
                    onOpenLink={(url, event) =>
                      handleMessageUrlClick(url, m.id, event)
                    }
                  />
                ) : null}
                {m.sharedMedia ? (
                  <SharedMediaMessageCard
                    media={m.sharedMedia}
                    onOpen={(shared) => {
                      if (shared.kind === "reel") {
                        void navigate({ to: "/reels", search: { reelId: shared.id } });
                      } else {
                        void navigate({
                          to: "/video/$videoId",
                          params: { videoId: shared.id },
                        });
                      }
                    }}
                  />
                ) : null}
                {m.collaborationInvite ? (() => {
                  const inviteStatus =
                    collaborationInviteStatuses[m.collaborationInvite!.inviteId] ??
                    m.collaborationInvite!.status;
                  const responding =
                    respondingCollaborationInviteId === m.collaborationInvite!.inviteId;
                  return (
                    <div
                      className="mt-3 rounded-xl border border-violet-300/15 bg-black/20 p-3"
                      data-testid={`chat-collaboration-invite-${m.collaborationInvite!.inviteId}`}
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      {inviteStatus === "pending" && m.sender === "them" ? (
                        <>
                          <p className="mb-2 text-xs text-zinc-300">
                            Review this Reel, then accept or decline the collaboration.
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={responding}
                              data-testid={`chat-collaboration-accept-${m.collaborationInvite!.inviteId}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                void respondToChatCollaborationInvite(
                                  m.collaborationInvite!,
                                  "accept",
                                );
                              }}
                              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-violet-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                            >
                              <Check size={14} />
                              {responding ? "Saving…" : "Accept"}
                            </button>
                            <button
                              type="button"
                              disabled={responding}
                              data-testid={`chat-collaboration-decline-${m.collaborationInvite!.inviteId}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                void respondToChatCollaborationInvite(
                                  m.collaborationInvite!,
                                  "decline",
                                );
                              }}
                              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-white/15 px-3 py-2 text-xs font-medium text-zinc-200 disabled:opacity-60"
                            >
                              <X size={14} />
                              Decline
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs font-medium text-zinc-300">
                          {inviteStatus === "accepted"
                            ? "Collaboration accepted"
                            : inviteStatus === "declined"
                              ? "Collaboration declined"
                              : inviteStatus === "expired"
                                ? "Collaboration invitation expired"
                                : inviteStatus === "removed"
                                  ? "Collaboration ended"
                                  : "Collaboration invitation sent"}
                        </p>
                      )}
                    </div>
                  );
                })() : null}
                {m.reelTag ? (() => {
                  const tagStatus = reelTagStatuses[m.reelTag!.postId] ?? m.reelTag!.status;
                  const canRemoveOwnTag =
                    m.reelTag!.taggedUserId === currentUserId && m.sender === "them";
                  return (
                    <div
                      className="mt-3 rounded-xl border border-violet-300/15 bg-black/20 p-3"
                      data-testid={`chat-reel-tag-${m.reelTag!.postId}`}
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      {tagStatus === "removed" ? (
                        <p className="text-xs text-zinc-400">
                          {canRemoveOwnTag ? "You removed your tag from this Reel." : "The Reel tag was removed."}
                        </p>
                      ) : canRemoveOwnTag ? (
                        <>
                          <p className="mb-2 text-xs text-zinc-300">You were tagged in this Reel.</p>
                          <button
                            type="button"
                            disabled={removingReelTagPostId === m.reelTag!.postId}
                            data-testid={`chat-remove-reel-tag-${m.reelTag!.postId}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              void removeMyReelTag(m.reelTag!);
                            }}
                            className="rounded-full border border-white/15 px-3 py-2 text-xs font-medium text-zinc-200 disabled:opacity-60"
                          >
                            {removingReelTagPostId === m.reelTag!.postId ? "Removing…" : "Remove my tag"}
                          </button>
                        </>
                      ) : (
                        <p className="text-xs text-zinc-400">Reel tag sent in chat.</p>
                      )}
                    </div>
                  );
                })() : null}
              </div>
            )}
            {m.text?.trim()
              ? (() => {
                  const translation = messageTranslations[m.id];
                  if (
                    !translation ||
                    translation.language !== language ||
                    translation.alreadyInTargetLanguage
                  ) return null;
                  return (
                    <div className="mt-1 max-w-[78%] rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-left text-xs text-zinc-200">
                      {translation.visible && translation.text ? (
                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          {translation.text}
                        </p>
                      ) : null}
                      {translation.loading ? (
                        <p className="flex items-center gap-1.5 text-zinc-400">
                          <Languages size={12} className="animate-pulse" />
                          {language === "hi" ? "अनुवाद हो रहा है…" : "Translating…"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setMessageTranslations((previous) => ({
                              ...previous,
                              [m.id]: { ...translation, visible: !translation.visible },
                            }));
                          }}
                          className="mt-1 text-[10px] font-semibold text-emerald-300 hover:text-emerald-200"
                        >
                          {translation.visible
                            ? language === "hi"
                              ? "अनुवादित · मूल देखें"
                              : "Translated · See original"
                            : language === "hi"
                              ? "अनुवाद देखें"
                              : "See translation"}
                        </button>
                      )}
                    </div>
                  );
                })()
              : null}

            {!m.text && m.replyTo && <ReplyQuote reply={m.replyTo} className="mb-1 w-[75%] rounded-lg bg-zinc-800/90" />}

            {m.viewOnce && (m.image || m.audio) ? (
              <span
                className={`mb-1 inline-flex items-center gap-1.5 self-start rounded-full border border-emerald-500/35 bg-emerald-950/70 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 ${
                  m.sender === "me" ? "self-end" : "self-start"
                }`}
              >
                <EyeOff size={12} aria-hidden="true" />
                View once
              </span>
            ) : null}

            {m.image && m.viewOnce && m.sender === "them" && !m.opened && !openedOnce.includes(m.id) ? (
              <button
                type="button"
                disabled={openingViewOnceId === m.id}
                onClick={() => void openViewOnce(m)}
                aria-label={`Tap to view this ${messageAttachmentKind(m)} once`}
                className="max-w-[75%] flex items-center gap-2 rounded-2xl border border-emerald-600/60 bg-emerald-950/30 px-4 py-3 text-xs font-bold text-emerald-400 disabled:opacity-60"
              >
                <span className="w-5 h-5 rounded-full border border-emerald-500 flex items-center justify-center">1</span>
                {openingViewOnceId === m.id
                  ? "Opening…"
                  : `Tap to view ${messageAttachmentKind(m)} once`}
              </button>
            ) : m.image &&
              !m.momentId &&
              !m.isMomentReply &&
              !(m.viewOnce && (m.opened || openedOnce.includes(m.id))) ? (
              <button
                type="button"
                aria-label={`Open ${m.sender === "me" ? "sent " : ""}${messageAttachmentKind(m)} full screen`}
                data-chat-attachment={m.id}
                onClick={(event) => handleAttachmentClick(m, event)}
                className={`group relative block overflow-hidden rounded-2xl border border-zinc-800 text-left shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  messageAttachmentKind(m) === "video" ? "w-[220px] max-w-[75%]" : "max-w-[75%]"
                }`}
              >
                {messageAttachmentKind(m) === "video" ? (
                  <ChatVideoBubbleThumbnail
                    src={m.image!}
                    mimeType={m.mediaMimeType || "video/mp4"}
                    posterUrl={m.localPosterUrl}
                    uploadProgress={m.local ? m.uploadProgress ?? 0 : undefined}
                  />
                ) : (
                  <span className="relative block">
                    <LazyImage
                      src={m.image}
                      alt="Attachment"
                      wrapperClassName="w-full"
                      className="w-full h-auto object-cover max-h-60"
                    />
                  </span>
                )}
                {messageAttachmentKind(m) !== "video" ? (
                  <span className="pointer-events-none absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full border border-white/20 bg-black/65 text-white shadow-lg backdrop-blur-sm">
                    <Maximize2 size={15} aria-hidden="true" />
                  </span>
                ) : null}
              </button>
            ) : null}

            {m.audio && m.viewOnce && m.sender === "them" && !m.opened && !openedOnce.includes(m.id) && (
              <button
                type="button"
                disabled={openingViewOnceId === m.id}
                onClick={() => void openViewOnce(m)}
                aria-label="Tap to listen to this voice note once"
                className="max-w-[75%] flex items-center gap-2 rounded-2xl border border-emerald-600/60 bg-emerald-950/30 px-4 py-3 text-xs font-bold text-emerald-400 disabled:opacity-60"
              >
                <span className="w-5 h-5 rounded-full border border-emerald-500 flex items-center justify-center">1</span>
                {openingViewOnceId === m.id ? "Preparing voice note…" : "Tap to listen once"}
              </button>
            )}

            {m.viewOnce && (m.opened || openedOnce.includes(m.id)) && (
              <div className="max-w-[75%] flex items-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-800/70 px-4 py-3 text-xs font-semibold text-zinc-400">
                <EyeOff size={15} /> {m.sender === "me" ? "Opened by recipient" : "Opened"}
              </div>
            )}

            {m.audio && !(m.viewOnce && (m.sender === "them" || m.opened || openedOnce.includes(m.id))) && (
              <div data-chat-like-target className={`flex items-center gap-3 px-4 py-3 rounded-2xl min-w-[200px] ${
                m.sender === "me" ? `${ownMessageBubbleThemeClass} text-white` : "bg-zinc-800 text-white border border-zinc-700"
              }`}>
                <audio
                  src={m.audio}
                  preload="metadata"
                  className="hidden"
                  aria-hidden="true"
                  onLoadedMetadata={(event) => {
                    const duration = event.currentTarget.duration;
                    if (!Number.isFinite(duration) || duration <= 0) return;
                    const roundedDuration = Math.ceil(duration);
                    setAudioDurations((current) =>
                      current[m.id] === roundedDuration
                        ? current
                        : { ...current, [m.id]: roundedDuration },
                    );
                  }}
                />
                <button
                  onClick={() => {
                    const active = activeVoiceAudioRef.current;
                    if (active?.id === m.id) {
                      if (active.audio.paused) {
                        setPlayingAudioId(m.id);
                        void active.audio.play().catch(() => {
                          if (activeVoiceAudioRef.current !== active) return;
                          activeVoiceAudioRef.current = null;
                          setPlayingAudioId(null);
                        });
                      } else {
                        active.audio.pause();
                        setPlayingAudioId(null);
                      }
                      return;
                    }

                    if (active) {
                      active.audio.pause();
                      active.audio.currentTime = 0;
                    }

                    const audio = new Audio(m.audio);
                    const nextActive = { id: m.id, audio };
                    activeVoiceAudioRef.current = nextActive;
                    audio.onended = () => {
                      if (activeVoiceAudioRef.current !== nextActive) return;
                      activeVoiceAudioRef.current = null;
                      setPlayingAudioId(null);
                    };
                    audio.onerror = () => {
                      if (activeVoiceAudioRef.current !== nextActive) return;
                      activeVoiceAudioRef.current = null;
                      setPlayingAudioId(null);
                    };
                    setPlayingAudioId(m.id);
                    void audio.play().catch(() => {
                      if (activeVoiceAudioRef.current !== nextActive) return;
                      activeVoiceAudioRef.current = null;
                      setPlayingAudioId(null);
                    });
                  }}
                  className="p-2 bg-white/20 rounded-full"
                >
                  {playingAudioId === m.id ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <div className="flex-1 flex flex-col gap-1">
                  <div className="w-full h-1 bg-white/40 rounded-full overflow-hidden">
                    <div className={`h-full bg-white ${playingAudioId === m.id ? 'w-2/3 animate-pulse' : 'w-0'}`} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] opacity-80">
                    <span>Voice Note</span>
                    {audioDurations[m.id] !== undefined && (
                      <span aria-label={`Duration ${audioDurations[m.id]} seconds`}>
                        {formatVoiceNoteDuration(audioDurations[m.id])}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {m.deletingAt && m.deletingAt > countdownNow && (
              <span
                className="mt-1 inline-flex items-center gap-1 px-1 text-[10px] text-zinc-400"
                title={`Self-destructs in ${formatVanishCountdown(m.deletingAt - countdownNow)}`}
                aria-label={`Self-destructs in ${formatVanishCountdown(m.deletingAt - countdownNow)}`}
              >
                <span aria-hidden="true">⏱</span>
                {formatVanishCountdown(m.deletingAt - countdownNow)}
              </span>
            )}
            {likedMessageIds.includes(m.id) ? (
              <span
                aria-label="Liked"
                title="Liked"
                className={`relative z-10 -mt-2 mb-1 rounded-full border border-white/10 bg-zinc-950/90 px-1.5 py-0.5 text-[11px] leading-none shadow-lg ${
                  m.sender === "me" ? "mr-2 self-end" : "ml-2 self-start"
                }`}
              >
                ❤️
              </span>
            ) : null}

            <span className="text-[10px] text-zinc-500 mt-1 px-1 flex items-center gap-1">
              <time
                title={new Date(m.ts).toLocaleString()}
              >
                {m.image || m.audio || m.sharedMedia
                  ? fmtTime(m.ts)
                  : formatChatRelativeTime(m.ts, relativeNow)}
              </time>
              {m.sender === "me" && (
                m.local ? (
                  <span
                    role="status"
                    aria-label={`Sending ${Math.round(m.uploadProgress ?? 0)} percent`}
                    title={`Sending ${Math.round(m.uploadProgress ?? 0)}%`}
                    className="whitespace-nowrap text-[9px] text-zinc-400"
                  >
                    Sending {Math.round(m.uploadProgress ?? 0)}%
                  </span>
                ) : m.read ? (
                  <span role="img" aria-label="Read" title="Read">
                    <CheckCheck size={12} className="text-emerald-500" aria-hidden="true" />
                  </span>
                ) : (
                  <span role="img" aria-label="Sent" title="Sent">
                    <CheckCheck size={12} className="text-zinc-500" aria-hidden="true" />
                  </span>
                )
              )}
            </span>
            {protectChatEnabled && currentUserId ? (
              <span
                className="mt-0.5 max-w-full truncate px-1 text-[8px] leading-3 text-zinc-500/80"
                title={`${currentUserName} · @${watermarkUsername}`}
              >
                {currentUserName} · @{watermarkUsername}
              </span>
            ) : null}
            </div>
          </div>
          )}
          </ChatMessageErrorBoundary>
          </React.Fragment>
        ))}
         {peerTyping ? (
           <div className="flex items-end gap-2" aria-live="polite" aria-label="The other person is typing">
             <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border border-zinc-700/60 bg-zinc-800/90 px-4 py-3">
               {[0, 1, 2].map((delay) => (
                 <span
                   key={delay}
                   className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400"
                   style={{ animationDelay: `${delay * 140}ms` }}
                 />
               ))}
             </div>
           </div>
         ) : null}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* LONG-PRESS ACTION SHEET */}
      {actionSheetId !== null && (
        <div className="fixed inset-0 z-[60] flex items-end bg-black/60 backdrop-blur-sm" onClick={() => setActionSheetId(null)}>
          <div className="w-full rounded-t-3xl border-t border-zinc-800 bg-zinc-900 p-3 pb-6" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-700" />
            {messages.find((message) => message.id === actionSheetId)?.sender === "me" && (
              <button
                onClick={() => { void unsendIds([actionSheetId]); setActionSheetId(null); }}
                className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-red-400 hover:bg-red-950/40"
              >
                <Trash2 size={18} /> Unsend
              </button>
            )}
            <button
              onClick={() => { void deleteIds([actionSheetId]); setActionSheetId(null); }}
              className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-red-400 hover:bg-red-950/40"
            >
              <Trash2 size={18} /> Delete for me
            </button>
            {messages.find((message) => message.id === actionSheetId)?.sender === "them" &&
            currentUserId &&
            peer.peerId ? (
              <button
                type="button"
                onClick={() => {
                  setActionSheetId(null);
                  setReportMessageId(actionSheetId);
                  setReportReason("");
                  setReportUserOpen(true);
                }}
                className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-red-300 hover:bg-red-950/30"
              >
                <Flag size={18} /> Report message
              </button>
            ) : null}
            <button
              onClick={() => { setSelectMode(true); setSelectedIds([actionSheetId]); setActionSheetId(null); }}
              className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              <CheckCheck size={18} /> Select Multiple
            </button>
            {messages.find((message) => message.id === actionSheetId)?.text?.trim() ? (
              <button
                type="button"
                onClick={() => void copyMessageText(actionSheetId)}
                className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800"
              >
                <Copy size={18} /> Copy
              </button>
            ) : null}
            {!messages.find((message) => message.id === actionSheetId)?.viewOnce ? (
              <button
                type="button"
                onClick={() => openForwardSheet(actionSheetId)}
                className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800"
              >
                <Forward size={18} /> Forward
              </button>
            ) : null}
            {messages.find((message) => message.id === actionSheetId)?.text?.trim() ? (
              <button
                type="button"
                onClick={() => {
                  setActionSheetId(null);
                  void translateMessage(actionSheetId);
                }}
                className="w-full flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800"
              >
                <Languages size={18} /> {language === "hi" ? "अनुवाद करें" : "Translate"}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {forwardMessageId !== null ? (
        <div
          className="fixed inset-0 z-[120] flex items-end bg-black/70 backdrop-blur-sm"
          onClick={() => setForwardMessageId(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Forward message"
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[82dvh] w-full flex-col rounded-t-3xl border border-zinc-800 bg-zinc-950 px-4 pt-4 shadow-2xl"
            style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-white">Forward message</h2>
                <p className="mt-1 max-w-[78vw] truncate text-xs text-zinc-400">
                  {messages.find((item) => item.id === forwardMessageId)?.text?.trim() ||
                    (messages.find((item) => item.id === forwardMessageId)?.audio
                      ? "Voice note"
                      : messages.find((item) => item.id === forwardMessageId)?.image
                        ? "Photo or video"
                        : "Shared message")}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close forwarding"
                onClick={() => setForwardMessageId(null)}
                className="rounded-full p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="relative mb-3">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={forwardSearch}
                onChange={(event) => setForwardSearch(event.target.value)}
                placeholder="Search recent chats"
                aria-label="Search recent chats"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-9 pr-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-zinc-600"
              />
            </div>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain">
              {forwardLoading ? (
                <p className="py-8 text-center text-sm text-zinc-400">Loading recent chats…</p>
              ) : forwardError ? (
                <p role="alert" className="py-8 text-center text-sm text-red-300">{forwardError}</p>
              ) : matchingForwardRecipients.length === 0 ? (
                <p className="py-8 text-center text-sm text-zinc-500">
                  {forwardRecipients.length
                    ? "No recent chats match your search."
                    : "No recent chats to forward to yet."}
                </p>
              ) : (
                matchingForwardRecipients.map((recipient) => (
                  <div
                    key={recipient.id}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-zinc-900"
                  >
                    <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-800">
                      <ProfileAvatar
                        user={{ full_name: recipient.name, avatar_url: recipient.avatarUrl }}
                      />
                    </div>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">
                      {recipient.name}
                    </span>
                    <button
                      type="button"
                      disabled={forwardSendingTargetId !== null}
                      onClick={() => sendForwardTo(recipient)}
                      className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-60"
                    >
                      {forwardSendingTargetId === recipient.id ? "Sending…" : "Send"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      ) : null}

      {/* EMOJI PICKER */}
      {showEmojis && (
        <div className="flex gap-2 p-3 bg-zinc-900 border-t border-zinc-800 overflow-x-auto">
          {EMOJIS.map((e) => (
            <button key={e} onClick={() => setMessage((prev) => prev + e)} className="text-2xl p-2 hover:bg-zinc-800 rounded-xl">
              {e}
            </button>
          ))}
        </div>
      )}

      {/* INPUT BAR */}
      <div
        id="chat-input-bar"
        data-testid="chat-input-bar"
        className="relative z-40 mt-auto flex shrink-0 flex-col gap-2 border-t border-zinc-800/80 bg-zinc-950 px-3 pb-[calc(max(env(safe-area-inset-bottom,0px),28px)+0.75rem)] pt-3"
      >
        {replyTo && (
          <div className="flex w-full items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2">
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-purple-300">Replying to</span>
              <ReplyQuote reply={replyTo} className="mt-1 rounded-md bg-black/20" />
            </div>
            <button
              type="button"
              aria-label="Cancel reply"
              onClick={() => setReplyTo(null)}
              className="shrink-0 rounded-full p-1 text-zinc-400 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div className="flex w-full items-end gap-2">
        {blocked ? (
          <p className="flex-1 text-center text-xs font-semibold text-zinc-500 py-2">
            You blocked {displayName}. Unblock from the menu to message.
          </p>
        ) : isUnacceptedRequestRecipient ||
          (messageRequest?.status === "declined" && isUnacceptedRequestSender) ? (
          <p className="flex-1 py-2 text-center text-xs font-semibold text-zinc-500">
            Accept this request before replying.
          </p>
        ) : isRecording ? (
          <div className="flex-1 flex items-center justify-between bg-red-950/40 border border-red-500/50 rounded-full px-4 py-2 text-red-400">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
              <span className="text-xs font-mono font-bold">Recording {recordingTime}s</span>
            </div>
            <button onClick={stopRecording} className="p-1.5 bg-red-600 text-white rounded-full text-xs font-bold">
              Send
            </button>
          </div>
        ) : (
          <>
            {!message.trim() && (
              <button
                type="button"
                aria-label="Choose photo or video"
                title="Gallery"
                onClick={() => fileInputRef.current?.click()}
                className="shrink-0 rounded-full p-2 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white"
              >
                <ImageIcon size={22} />
              </button>
            )}
            <button
              type="button"
              aria-label="Record voice note"
              title="Voice note"
              onClick={startRecording}
              className="shrink-0 p-2 text-zinc-400 hover:text-white"
            >
              <Mic size={22} />
            </button>
            
            <div className="relative flex min-w-0 flex-1 items-end">
              {!message.trim() && (
                <button
                  type="button"
                  aria-label="Open camera"
                  title="Camera"
                  className="mr-1 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-600 text-white"
                  onClick={() => setCameraOpen(true)}
                >
                  <Camera size={18} />
                </button>
              )}
              <textarea
                ref={messageInputRef}
                rows={1}
                value={message}
                aria-label="Message"
                onChange={(e) => {
                  setMessage(e.target.value);
                  setTyping(e.target.value.trim().length > 0);
                }}
                onFocus={() => scrollToLatest()}
                onBlur={() => setTyping(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    setTyping(false);
                    handleSend();
                  }
                }}
                placeholder="Type a message..."
                className="w-full min-w-0 resize-none rounded-[22px] border border-zinc-800 bg-zinc-900 px-4 py-2.5 pr-10 text-sm leading-5 text-white focus:outline-none"
              />
             <button
               type="button"
               aria-label={showEmojis ? "Close emoji picker" : "Open stickers and emoji"}
               aria-expanded={showEmojis}
               title="Stickers and emoji"
               onClick={() => setShowEmojis(!showEmojis)}
               className="absolute bottom-3 right-3 text-zinc-400 hover:text-white"
             >
                <Smile size={18} />
              </button>
            </div>

            <button
              type="button"
              aria-label="Send message"
              title="Send message"
              onPointerDown={(event) => {
                if (document.activeElement === messageInputRef.current) {
                  event.preventDefault();
                }
              }}
              onClick={handleSend}
              className={`p-2.5 rounded-full flex items-center justify-center ${
                message.trim() ? "bg-gradient-to-r from-pink-500 to-purple-600 text-white" : "bg-zinc-800 text-zinc-500 cursor-not-allowed"
              }`}
            >
              <Send size={18} />
            </button>
          </>
        )}
        </div>
      </div>


    </div>
    {cameraOpen && (!secretLock || chatUnlocked) && (
      <ChatCameraCapture
        onClose={() => setCameraOpen(false)}
        onPhoto={handleCapturedPhoto}
        onVideo={handleCapturedVideo}
        onError={(message) => toast.error(message)}
      />
    )}
    {/* WhatsApp / Instagram Style Full Screen Editor */}
{sentMediaViewer && (
  <div
    role="dialog"
    aria-modal="true"
    aria-label={`Full-screen chat ${sentMediaViewer.kind}`}
    onClick={() => setSentMediaViewer(null)}
    className={`fixed inset-0 flex flex-col p-3 text-white ${
      sentMediaViewer.kind === "video" ? "z-[9999] bg-black" : "z-[150] bg-black/95"
    }`}
    style={sentMediaViewer.kind === "video" ? { backgroundColor: "#000", zIndex: 9999 } : undefined}
  >
    <div className="flex items-center justify-between px-1 py-2">
      <span className="text-xs font-semibold uppercase tracking-[0.14em] text-white/60">
        {sentMediaViewer.kind === "video" ? "Video" : "Photo"}
      </span>
      <button
        type="button"
        aria-label="Close media preview"
        onClick={() => setSentMediaViewer(null)}
        className="grid h-10 w-10 place-items-center rounded-full bg-zinc-800/80 text-white transition hover:bg-zinc-700"
      >
        <X size={20} />
      </button>
    </div>
    <div
      className="flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      onClick={(event) => event.stopPropagation()}
    >
      {sentMediaViewer.kind === "video" ? (
        <ChatMediaZoomSurface className="h-full w-full">
          <ChatVideoPlayer
            src={sentMediaViewer.url}
            mimeType={sentMediaViewer.mimeType}
            label="Chat video"
            preload="auto"
            poster={sentMediaViewer.kind === "video" ? sentMediaViewer.posterUrl : undefined}
            className="h-full w-full"
            onError={() => toast.error("This chat video could not be loaded.")}
          />
        </ChatMediaZoomSurface>
      ) : (
        <ChatMediaZoomSurface className="h-full w-full">
          <ProtectedCanvasImage
            src={sentMediaViewer.url}
            alt="Chat photo"
            className="max-h-full max-w-full rounded-lg object-contain"
          />
        </ChatMediaZoomSurface>
      )}
    </div>
  </div>
)}
{viewOnceOpen && (
  <div
    className={`fixed inset-0 flex flex-col bg-black ${
      viewOnceOpen.kind === "video" ? "z-[9999]" : "z-[95]"
    }`}
    style={viewOnceOpen.kind === "video" ? { backgroundColor: "#000", zIndex: 9999 } : undefined}
  >
    <div className="flex items-center justify-between p-4 text-white">
      <span className="text-xs font-bold text-emerald-400 flex items-center gap-2"><EyeOff size={14} /> View once</span>
      <button
        type="button"
        onClick={() => {
          if (viewOnceOpen.kind === "video") {
            void purgeViewedMedia(viewOnceOpen.id).then((cleanup) => {
              if (cleanup.error) toast.error("Media opened, but secure cleanup is retrying.");
            });
          }
          setViewOnceOpen(null);
        }}
        className="p-2 bg-zinc-800/80 rounded-full"
      >
        <X size={20} />
      </button>
    </div>
    <div className="flex-1 flex items-center justify-center p-4">
      {viewOnceOpen.kind === "audio" ? (
        <audio
          src={viewOnceOpen.url}
          controls
          autoPlay
          aria-label="View-once voice note"
          className="w-full max-w-md"
          onEnded={() => setViewOnceOpen(null)}
        />
      ) : viewOnceOpen.kind === "video" ? (
        <ChatVideoPlayer
          src={viewOnceOpen.url}
          mimeType={viewOnceOpen.mimeType}
          label="View-once video"
          autoPlay
          preload="auto"
          className="h-full w-full"
          onError={() => toast.error("This view-once video could not be loaded.")}
          onEnded={() => {
            void purgeViewedMedia(viewOnceOpen.id).then((cleanup) => {
              if (cleanup.error) toast.error("Media opened, but secure cleanup is retrying.");
            });
            setViewOnceOpen(null);
          }}
        />
      ) : (
        <ProtectedCanvasImage
          src={viewOnceOpen.url}
          alt="View once"
          className="max-h-full max-w-full object-contain rounded-lg"
          onLoad={() => {
            void purgeViewedMedia(viewOnceOpen.id).then((cleanup) => {
              if (cleanup.error) {
                toast.error("Media opened, but secure cleanup is retrying.");
              }
            });
          }}
        />
      )}
    </div>
  </div>
)}
{selectedImage && (
  <div className="fixed inset-0 bg-black z-50 flex flex-col justify-between p-4">
    {/* Top Controls */}
    <div className="flex items-center justify-between text-white pt-2 px-2 z-10">
      <button type="button" onClick={handleClosePreview} className="p-2 bg-zinc-800/80 rounded-full hover:bg-zinc-700">
        <X size={20} />
      </button>
      <div className="flex items-center gap-3">
        <button 
          type="button"
          onClick={() => setIsHD(!isHD)} 
          className={`px-2 py-0.5 text-xs font-bold border rounded transition-all ${isHD ? 'border-emerald-500 text-emerald-400 bg-emerald-950/40' : 'border-zinc-600 text-zinc-400'}`}
        >
          HD
        </button>
        <button 
          type="button"
          onClick={() => setShowFilters(!showFilters)} 
          className={`p-2 rounded-full transition-all ${showFilters ? 'bg-emerald-500 text-black' : 'bg-zinc-800/80 text-zinc-200'}`}
        >
          <Sparkles size={18} />
        </button>
        <button
          type="button"
          onClick={() => { setActiveTool((t) => (t === "crop" ? null : "crop")); setCropRect(null); }}
          className={`p-2 rounded-full transition-all ${activeTool === "crop" ? "bg-emerald-500 text-black" : "bg-zinc-800/80 text-zinc-300"}`}
        >
          <Crop size={18} />
        </button>
        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === "emoji" ? null : "emoji"))}
          className={`p-2 rounded-full transition-all ${activeTool === "emoji" ? "bg-emerald-500 text-black" : "bg-zinc-800/80 text-zinc-300"}`}
        >
          <Smile size={18} />
        </button>
        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === "text" ? null : "text"))}
          className={`p-2 rounded-full transition-all ${activeTool === "text" ? "bg-emerald-500 text-black" : "bg-zinc-800/80 text-zinc-300"}`}
        >
          <Type size={18} />
        </button>
      </div>
    </div>

    {/* Center Image */}
    <div
      ref={imageBoxRef}
      className="flex-1 flex items-center justify-center my-2 overflow-hidden relative touch-none"
      onPointerDown={(e) => {
        if (activeTool !== "crop") return;
        const r = imageBoxRef.current!.getBoundingClientRect();
        cropStart.current = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
        setCropRect({ x: cropStart.current.x, y: cropStart.current.y, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        const r = imageBoxRef.current!.getBoundingClientRect();
        const nx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const ny = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        if (activeTool === "crop" && cropStart.current) {
          const s = cropStart.current;
          setCropRect({ x: Math.min(s.x, nx), y: Math.min(s.y, ny), w: Math.abs(nx - s.x), h: Math.abs(ny - s.y) });
          return;
        }
        if (dragId.current) {
          const id = dragId.current;
          setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, x: nx, y: ny } : o)));
        }
      }}
      onPointerUp={() => { cropStart.current = null; dragId.current = null; }}
      onPointerLeave={() => { cropStart.current = null; dragId.current = null; }}
    >
      <img 
        src={selectedImage} 
        alt="Preview" 
        draggable={false}
        className={`max-h-full max-w-full object-contain rounded-lg transition-all duration-300 ${filters.find(f => f.id === selectedFilter)?.class || ''}`} 
      />

      {/* Draggable text / emoji overlays */}
      {overlays.map((o) => (
        <button
          key={o.id}
          type="button"
          onPointerDown={(e) => { e.stopPropagation(); dragId.current = o.id; }}
          onDoubleClick={() => setOverlays((prev) => prev.filter((x) => x.id !== o.id))}
          style={{
            left: `${o.x * 100}%`,
            top: `${o.y * 100}%`,
            color: o.color,
            fontSize: `${o.size * 4}px`,
            textShadow: o.kind === "text" ? "0 1px 4px rgba(0,0,0,0.7)" : undefined,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2 font-bold leading-none cursor-move select-none touch-none"
        >
          {o.value}
        </button>
      ))}

      {/* Crop selection */}
      {activeTool === "crop" && cropRect && cropRect.w > 0.02 && cropRect.h > 0.02 && (
        <div
          className="absolute border-2 border-emerald-400 bg-emerald-400/10 pointer-events-none"
          style={{
            left: `${cropRect.x * 100}%`,
            top: `${cropRect.y * 100}%`,
            width: `${cropRect.w * 100}%`,
            height: `${cropRect.h * 100}%`,
          }}
        />
      )}
    </div>

    {/* Crop actions */}
    {activeTool === "crop" && (
      <div className="flex items-center justify-center gap-3 py-2">
        <span className="text-[11px] text-zinc-400">Drag on the photo to select an area</span>
        <button
          type="button"
          disabled={!cropRect || cropRect.w < 0.02 || cropRect.h < 0.02}
          onClick={async () => {
            if (!selectedImage || !cropRect) return;
            const next = await cropImage(selectedImage, cropRect);
            setSelectedImage(next);
            setCropRect(null);
            setActiveTool(null);
          }}
          className="px-4 py-1.5 rounded-full bg-emerald-500 text-black text-xs font-bold disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          Apply crop
        </button>
      </div>
    )}

    {/* Emoji sticker picker */}
    {activeTool === "emoji" && (
      <div className="flex gap-2 overflow-x-auto py-2 px-1 no-scrollbar">
        {STICKER_EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() =>
              setOverlays((prev) => [
                ...prev,
                { id: `o-${Date.now()}-${Math.random()}`, kind: "emoji", value: e, x: 0.5, y: 0.5, color: "#fff", size: 10 },
              ])
            }
            className="text-2xl p-2 bg-zinc-800 rounded-xl shrink-0"
          >
            {e}
          </button>
        ))}
      </div>
    )}

    {/* Text tool */}
    {activeTool === "text" && (
      <div className="flex flex-col gap-2 py-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={textDraft}
            onChange={(ev) => setTextDraft(ev.target.value)}
            placeholder="Type text..."
            style={{ color: textColor }}
            className="flex-1 bg-zinc-900 border border-zinc-700 rounded-full px-4 py-2 text-sm font-bold focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!textDraft.trim()) return;
              setOverlays((prev) => [
                ...prev,
                { id: `o-${Date.now()}-${Math.random()}`, kind: "text", value: textDraft.trim(), x: 0.5, y: 0.4, color: textColor, size: 8 },
              ]);
              setTextDraft("");
            }}
            className="px-4 py-2 rounded-full bg-emerald-500 text-black text-xs font-bold"
          >
            Add
          </button>
        </div>
        <div className="flex gap-2 px-1">
          {TEXT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setTextColor(c)}
              style={{ background: c }}
              className={`w-6 h-6 rounded-full border-2 ${textColor === c ? "border-emerald-400 scale-110" : "border-zinc-700"}`}
            />
          ))}
        </div>
        <span className="text-[11px] text-zinc-500 px-1">Drag overlays to move, double-tap to remove.</span>
      </div>
    )}

    {/* Filters Carousel */}
    {showFilters && (
      <div className="flex gap-2 overflow-x-auto py-2 px-1 my-1 no-scrollbar justify-start sm:justify-center">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setSelectedFilter(f.id)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
              selectedFilter === f.id 
                ? 'bg-emerald-500 text-black font-bold scale-105' 
                : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
            }`}
          >
            {f.name}
          </button>
        ))}
      </div>
    )}

    {/* Bottom Bar */}
    <div className="flex flex-col gap-3 pb-2 z-10">
      <div className="flex items-center bg-zinc-900 border border-zinc-700/80 rounded-full px-4 py-2 gap-2">
        <ImageIcon size={18} className="text-zinc-400" />
        <input
          type="text"
          placeholder="Add a caption..."
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          className="bg-transparent text-white text-sm flex-1 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-end px-2">
        <button
          type="button"
          aria-label="Send photo"
          disabled={isSendingCameraPhoto}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            void sendCameraPhoto();
          }}
          onKeyDown={(event) => {
            if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            void sendCameraPhoto();
          }}
          className="w-12 h-12 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow-lg active:scale-95 transition-all disabled:opacity-50"
        >
          <Send size={20} className="ml-0.5" />
        </button>
      </div>
    </div>
  </div>
)}
{recordedVideo && (!secretLock || chatUnlocked) && (
  <div
    className="fixed inset-0 z-[9999] flex flex-col bg-black p-4 text-white"
    style={{ backgroundColor: "#000", zIndex: 9999 }}
  >
    <div className="flex items-center justify-between pt-[calc(env(safe-area-inset-top,24px)_+_0.5rem)]">
      <button
        type="button"
        aria-label="Discard recorded video"
        onClick={() => {
          setRecordedVideo(null);
          setCaption("");
        }}
        className="grid h-10 w-10 place-items-center rounded-full bg-zinc-800"
      >
        <X size={20} />
      </button>
      <span className="text-sm font-semibold">Preview video</span>
      {settings.viewOnce ? (
        <span className="rounded-full bg-emerald-950/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
          View once
        </span>
      ) : (
        <span className="w-14" />
      )}
    </div>
    <div className="flex min-h-0 flex-1 items-center justify-center py-5">
      <ChatVideoPlayer
        src={recordedVideo.url}
        mimeType={recordedVideo.file.type}
        label="Recorded chat video preview"
        autoPlay
        preload="auto"
        poster={recordedVideo.posterUrl}
        showLargePlayButton={false}
        className="h-full w-full"
        onError={() => toast.error("The recorded video could not be loaded.")}
      />
    </div>
    <div className="flex flex-col gap-3 pb-[calc(env(safe-area-inset-bottom,16px)_+_0.75rem)]">
      <input
        type="text"
        aria-label="Video caption"
        placeholder="Add a caption..."
        value={caption}
        onChange={(event) => setCaption(event.target.value)}
        className="w-full rounded-full border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-white outline-none"
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-400">
          {settings.viewOnce ? "Disappears after it is viewed once" : "Sent in this chat"}
        </span>
        <button
          type="button"
          aria-label="Send video"
          disabled={isSendingCameraVideo}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            void sendRecordedVideo();
          }}
          onKeyDown={(event) => {
            if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            void sendRecordedVideo();
          }}
          className="grid h-12 w-12 place-items-center rounded-full bg-emerald-500 text-white shadow-lg disabled:opacity-50"
        >
          <Send size={20} />
        </button>
      </div>
    </div>
  </div>
)}
{nameDialogOpen && (!secretLock || chatUnlocked) && (
  <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-6" onClick={() => setNameDialogOpen(false)}>
    <div className="w-full max-w-xs rounded-2xl border border-zinc-800 bg-zinc-900 p-4" onClick={(e) => e.stopPropagation()}>
      <p className="mb-3 text-sm font-semibold text-white">Change Display Name</p>
      <input
        autoFocus
        value={nameDraft}
        onChange={(e) => setNameDraft(e.target.value)}
        placeholder="Display name"
        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white outline-none"
      />
      <div className="mt-4 flex justify-end gap-2">
        <button className="rounded-xl px-3 py-2 text-sm text-zinc-400" onClick={() => setNameDialogOpen(false)}>Cancel</button>
        <button
          disabled={savingDisplayName}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white"
          onClick={() => {
            const next = nameDraft.trim();
            setSavingDisplayName(true);
            void setDisplayName(next).then((saved) => {
              if (!saved) return;
              void pushSystem(
                next
                  ? `Display name changed to ${next}`
                  : "Custom display name removed",
              );
              toast.success(next ? "Display name saved" : "Display name reset");
              setNameDialogOpen(false);
            }).finally(() => setSavingDisplayName(false));
          }}
        >
          {savingDisplayName ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  </div>
)}
{clearConfirmOpen && (!secretLock || chatUnlocked) && (
  <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-6" onClick={() => setClearConfirmOpen(false)}>
    <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <p className="text-base font-semibold text-white">Clear Chat for Everyone?</p>
      <p className="mt-2 text-sm leading-6 text-zinc-400">This will permanently delete all messages in this conversation for both participants.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="rounded-xl px-3 py-2 text-sm text-zinc-400 hover:bg-zinc-800" onClick={() => setClearConfirmOpen(false)}>Cancel</button>
        <button className="rounded-xl bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400" onClick={() => void confirmClearForEveryone()}>Clear for Everyone</button>
      </div>
    </div>
  </div>
)}
    {chatActionNotice && (!secretLock || chatUnlocked) ? (
      <div
        role={chatActionNotice.tone === "error" ? "alert" : "status"}
        aria-live={chatActionNotice.tone === "error" ? "assertive" : "polite"}
        className={`pointer-events-none fixed left-1/2 z-[250] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border px-4 py-3 text-center text-sm font-medium shadow-xl ${
          chatActionNotice.tone === "success"
            ? "border-emerald-500/40 bg-zinc-900 text-white"
            : chatActionNotice.tone === "error"
              ? "border-red-500/40 bg-zinc-900 text-red-100"
              : "border-zinc-700 bg-zinc-900 text-zinc-100"
        }`}
        style={{ bottom: "calc(96px + env(safe-area-inset-bottom, 0px))" }}
      >
        {chatActionNotice.text}
      </div>
    ) : null}
    <PinDialog
      open={pinMode !== null && (!secretLock || chatUnlocked)}
      title={pinMode === "remove" ? "Remove Secret Lock" : "Create Secret Code"}
      description={
        pinMode === "remove"
          ? "Enter the Secret Code for this chat to remove the lock."
          : "Warning: There is no recovery or reset option. If you forget your Secret Code, this conversation cannot be recovered."
      }
      warning={pinMode === "set"}
      confirmLabel={pinMode === "remove" ? "Remove" : "Lock chat"}
      error={pinError}
      onCancel={() => { setPinMode(null); setPinError(null); }}
      onSubmit={submitPin}
    />
    <PinDialog
      open={secretLock && !chatUnlocked}
      title="Secret chat locked"
      description="Enter your Secret Code to open this conversation."
      confirmLabel="Unlock"
      error={unlockError}
      onSubmit={verifyUnlockPin}
    />
    </ChatViewport>

  );
}
