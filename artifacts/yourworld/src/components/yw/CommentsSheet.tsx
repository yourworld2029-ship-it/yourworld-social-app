import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { YwAvatar } from "@/components/yw/Avatar";
import type { User } from "@/lib/yw-data";
import { usePostComments, timeAgo, resolveMediaUrl, MAX_PINNED_COMMENTS } from "@/lib/social-data";
import { useMyProfile } from "@/lib/profile-data";
import { ChevronDown, ChevronUp, Flag, Heart, LoaderCircle, Pin, PinOff, Reply, SendHorizonal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth, useResumeAuthAction } from "@/lib/auth-store";
import { commentMatchesUserFilters, useUserPreferences } from "@/lib/user-preferences";
import { commentMayNeedTranslation, useAppLanguage } from "@/lib/app-language";
import { translateComment } from "@/lib/translate-comment";
import { submitPublicContentReport } from "@/lib/video-context-actions";
import { CHILD_SAFETY_REPORT_REASON } from "@/lib/moderation-policy";

type DisplayComment = {
  id: string;
  user: User;
  body: string;
  time: string;
  avatarUrl?: string | null;
  mine: boolean;
  pinned: boolean;
  parentCommentId: string | null;
  likesCount: number;
  likedByMe: boolean;
};

function toUser(username: string, displayName: string, id: string, hue = 200): User {
  return { id, username, name: displayName || username, hue };
}

function CommentAvatar({ user, url }: { user: User; url?: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!url) {
      setSrc(null);
      return;
    }
    void resolveMediaUrl(url, "avatars").then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [url]);

  if (src) {
    return (
      <img
        src={src}
        alt={`@${user.username} avatar`}
        className="h-[34px] w-[34px] shrink-0 rounded-full object-cover"
        loading="lazy"
        decoding="async"
      />
    );
  }
  return <YwAvatar user={user} size={34} />;
}

/**
 * Database-backed comments drawer with optimistic posting, delete-own and
 * realtime sync.
 */
export function CommentsSheet({
  children,
  postId,
  onCountChange,
  commentsDisabled = false,
  initialOpen = false,
  initialCommentId,
}: {
  children: ReactNode;
  postId: string;
  onCountChange?: (count: number) => void;
  commentsDisabled?: boolean;
  initialOpen?: boolean;
  initialCommentId?: string;
}) {
  const real = usePostComments(postId);
  const { profile, userId } = useMyProfile();
  const { user, requestAuthAction } = useAuth();
  const { preferences } = useUserPreferences(user?.id);
  const { language, t } = useAppLanguage();
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [expandedThreads, setExpandedThreads] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(initialOpen);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<DisplayComment | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [commentTranslations, setCommentTranslations] = useState<
    Record<
      string,
      {
        language: "en" | "hi";
        loading: boolean;
        translatedText: string | null;
        alreadyInTargetLanguage: boolean;
        showing: boolean;
      }
    >
  >({});
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handledTargetRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const router = useRouter();

  const scrollToLatest = () => {
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    });
  };

  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const onViewportChange = () => {
      if (document.activeElement === inputRef.current) scrollToLatest();
    };
    viewport.addEventListener("resize", onViewportChange);
    viewport.addEventListener("scroll", onViewportChange);
    return () => {
      viewport.removeEventListener("resize", onViewportChange);
      viewport.removeEventListener("scroll", onViewportChange);
    };
  }, [open]);

  const isRealUser = (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

  // Warm the profile route so the tap feels instant.
  const prefetchProfile = (id: string) => {
    if (!isRealUser(id)) return;
    void router.preloadRoute({ to: "/u/$userId", params: { userId: id } }).catch(() => {});
  };

  const translateOneComment = async (comment: DisplayComment) => {
    const current = commentTranslations[comment.id];
    if (current?.language === language && current.showing) {
      setCommentTranslations((items) => ({
        ...items,
        [comment.id]: { ...current, showing: false },
      }));
      return;
    }
    if (current?.language === language && current.translatedText) {
      setCommentTranslations((items) => ({
        ...items,
        [comment.id]: { ...current, showing: true },
      }));
      return;
    }

    const targetLanguage = language;
    setCommentTranslations((items) => ({
      ...items,
      [comment.id]: {
        language: targetLanguage,
        loading: true,
        translatedText: null,
        alreadyInTargetLanguage: false,
        showing: false,
      },
    }));
    try {
      const result = await translateComment(
        comment.body,
        targetLanguage,
        (translatedText) => {
          setCommentTranslations((items) => {
            const currentTranslation = items[comment.id];
            if (
              !currentTranslation ||
              currentTranslation.language !== targetLanguage ||
              !currentTranslation.loading
            ) {
              return items;
            }
            return {
              ...items,
              [comment.id]: {
                ...currentTranslation,
                translatedText,
                showing: true,
              },
            };
          });
        },
      );
      setCommentTranslations((items) => ({
        ...items,
        [comment.id]: {
          language: targetLanguage,
          loading: false,
          translatedText: result.translatedText,
          alreadyInTargetLanguage: result.alreadyInTargetLanguage,
          showing: !result.alreadyInTargetLanguage,
        },
      }));
    } catch {
      setCommentTranslations((items) => ({
        ...items,
        [comment.id]: {
          language: targetLanguage,
          loading: false,
          translatedText: null,
          alreadyInTargetLanguage: false,
          showing: false,
        },
      }));
      toast.error(t("translationFailed"));
    }
  };

  const currentUser: User = {
    id: userId ?? "",
    username: profile.username,
    name: profile.display_name || profile.username,
    hue: 280,
  };

  const list: DisplayComment[] = real.comments.map((c) => ({
    id: c.id,
    user: toUser(c.username, c.displayName, c.userId),
    body: c.body,
    time: timeAgo(c.createdAt),
    avatarUrl: c.avatarUrl,
    mine: !!real.me && c.userId === real.me,
    pinned: c.pinned,
    parentCommentId: c.parentCommentId,
    likesCount: c.likesCount,
    likedByMe: c.likedByMe,
  }));

  const visibleIds = new Set(
    list
      .filter((comment) => !commentMatchesUserFilters(comment.body, preferences))
      .map((comment) => comment.id),
  );
  const visibleList = list.filter(
    (comment) =>
      visibleIds.has(comment.id) &&
      (!comment.parentCommentId || visibleIds.has(comment.parentCommentId)),
  );
  const count = visibleList.length;
  const repliesByParent = new Map<string, DisplayComment[]>();
  visibleList.forEach((comment) => {
    if (!comment.parentCommentId) return;
    const replies = repliesByParent.get(comment.parentCommentId) ?? [];
    replies.push(comment);
    repliesByParent.set(comment.parentCommentId, replies);
  });

  useEffect(() => {
    if (!open || !initialCommentId || real.loading) return;
    const targetKey = `${postId}:${initialCommentId}`;
    if (handledTargetRef.current === targetKey) return;

    const target = visibleList.find((comment) => comment.id === initialCommentId);
    if (!target) return;
    if (
      target.parentCommentId &&
      !expandedThreads.has(target.parentCommentId)
    ) {
      setExpandedThreads((current) => new Set(current).add(target.parentCommentId!));
      return;
    }

    const timer = window.setTimeout(() => {
      const targetNode = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>("[data-comment-id]") ?? [],
      ).find((node) => node.dataset.commentId === initialCommentId);
      if (!targetNode) return;

      handledTargetRef.current = targetKey;
      targetNode.scrollIntoView({ block: "center", behavior: "smooth" });
      setHighlightedCommentId(initialCommentId);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedCommentId(null);
        highlightTimerRef.current = null;
      }, 1500);
    }, 80);

    return () => window.clearTimeout(timer);
  }, [expandedThreads, initialCommentId, visibleList, open, postId, real.loading]);

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    onCountChange?.(visibleList.length);
  }, [onCountChange, visibleList.length]);

  const send = () => {
    if (commentsDisabled || !draft.trim()) return;
    if (replyingTo) {
      submitReply();
      return;
    }
    const text = draft;
    if (!user) {
      requestAuthAction({
        type: "post-comment",
        targetId: postId,
        payload: { text },
      });
      return;
    }
    setDraft("");
    void real.send(text).then((ok) => {
      if (!ok) {
        setDraft(text);
        toast.error("Comment could not be posted");
      }
    });
  };

  const canModerate = real.isPostOwner;

  useResumeAuthAction("post-comment", postId, async (action) => {
    const text = action.payload?.text ?? "";
    if (commentsDisabled || !text.trim()) return;
    setOpen(true);
    const ok = await real.send(text);
    if (!ok) {
      setDraft(text);
      toast.error("Comment could not be posted");
    }
  });

  useResumeAuthAction("post-reply", postId, async (action) => {
    const text = action.payload?.text ?? "";
    const parentId = action.payload?.parentId;
    if (commentsDisabled || !text.trim() || !parentId) return;
    setOpen(true);
    const ok = await real.sendReply(text, parentId);
    if (!ok) {
      setReplyingTo(parentId);
      setDraft(text);
      toast.error("Reply could not be posted");
    } else {
      setDraft("");
      setReplyingTo(null);
      setExpandedThreads((current) => new Set(current).add(parentId));
    }
  });

  useResumeAuthAction("comment-like", postId, async (action) => {
    const commentId = action.payload?.parentId;
    if (!commentId) return;
    setOpen(true);
    const ok = await real.toggleLike(commentId);
    if (!ok) toast.error("Couldn't update comment like");
  });

  const togglePin = async (c: DisplayComment) => {
    if (!c.pinned && real.pinnedCount >= MAX_PINNED_COMMENTS) {
      toast("You can pin up to 4 comments");
      return;
    }
    const ok = await real.togglePin(c.id);
    if (ok) toast.success(c.pinned ? "Comment unpinned" : "Comment pinned");
    else toast.error("Couldn't update pin");
  };

  const remove = (c: DisplayComment) => {
    void real.remove(c.id);
    toast.success("Comment deleted");
  };

  const submitCommentReport = async () => {
    if (!reportTarget || !user?.id || !reportReason || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitPublicContentReport({
        reporterId: user.id,
        creatorId: reportTarget.user.id,
        contentId: reportTarget.id,
        contentType: "comment",
        reason: reportReason,
      });
      setReportTarget(null);
      setReportReason("");
      toast.success("Report submitted. Our team will review it.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit the report.");
    } finally {
      setReportSubmitting(false);
    }
  };

  const toggleCommentLike = (c: DisplayComment) => {
    if (!user) {
      requestAuthAction({
        type: "comment-like",
        targetId: postId,
        payload: { parentId: c.id },
      });
      return;
    }
    void real.toggleLike(c.id).then((ok) => {
      if (!ok) toast.error("Couldn't update comment like");
    });
  };

  function submitReply() {
    if (!replyingTo || !draft.trim()) return;
    const text = draft;
    const parentId = replyingTo;
    if (!user) {
      requestAuthAction({
        type: "post-reply",
        targetId: postId,
        payload: { text, parentId },
      });
      return;
    }
    setDraft("");
    void real.sendReply(text, parentId).then((ok) => {
      if (!ok) {
        setDraft(text);
        toast.error("Reply could not be posted");
      } else {
        setReplyingTo(null);
        setExpandedThreads((current) => new Set(current).add(parentId));
      }
    });
  }

  const renderComment = (c: DisplayComment, depth = 0): ReactNode => {
    const replies = repliesByParent.get(c.id) ?? [];
    const expanded = expandedThreads.has(c.id);
    const translation =
      commentTranslations[c.id]?.language === language
        ? commentTranslations[c.id]
        : undefined;
    const canOfferTranslation = translation
      ? !translation.alreadyInTargetLanguage
      : commentMayNeedTranslation(c.body, language);
    const displayedBody =
      translation?.showing && translation.translatedText
        ? translation.translatedText
        : c.body;
    return (
      <li
        key={c.id}
        data-comment-id={c.id}
        className={[
          c.pinned ? "rounded-xl bg-secondary/40 p-2" : "",
          highlightedCommentId === c.id
            ? "rounded-xl bg-sky-400/10 shadow-[0_0_0_2px_rgba(56,189,248,0.72),0_0_24px_rgba(56,189,248,0.24)] transition-shadow duration-200"
            : "",
        ].join(" ")}
        style={{ marginLeft: Math.min(depth, 3) * 18 }}
      >
        <div className="flex gap-3">
          {isRealUser(c.user.id) && !c.mine ? (
            <Link
              to="/u/$userId"
              params={{ userId: c.user.id }}
              onClick={() => setOpen(false)}
              onPointerEnter={() => prefetchProfile(c.user.id)}
              onPointerDown={() => prefetchProfile(c.user.id)}
              className="shrink-0"
              aria-label={`Open @${c.user.username} profile`}
            >
              <CommentAvatar user={c.user} url={c.avatarUrl} />
            </Link>
          ) : (
            <CommentAvatar user={c.user} url={c.avatarUrl} />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              {isRealUser(c.user.id) && !c.mine ? (
                <Link
                  to="/u/$userId"
                  params={{ userId: c.user.id }}
                  onClick={() => setOpen(false)}
                  onPointerEnter={() => prefetchProfile(c.user.id)}
                  onPointerDown={() => prefetchProfile(c.user.id)}
                  className="font-semibold text-foreground transition-opacity active:opacity-60"
                >
                  {c.user.name}
                </Link>
              ) : (
                <span className="font-semibold text-foreground">{c.user.name}</span>
              )}{" "}
              · {c.time}
            </p>
            <p className="text-sm">{displayedBody}</p>
            {(canOfferTranslation || translation?.loading) && (
              <button
                type="button"
                onClick={() => void translateOneComment(c)}
                disabled={translation?.loading}
                aria-busy={translation?.loading ?? false}
                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:cursor-wait"
              >
                {translation?.loading ? (
                  <>
                    <LoaderCircle className="h-3 w-3 animate-spin" />
                    {t("translationLoading")}
                  </>
                ) : translation?.showing ? (
                  t("translationSeeOriginal")
                ) : (
                  t("translationSee")
                )}
              </button>
            )}
            {c.pinned && (
              <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
                <Pin className="h-3 w-3" /> Pinned
              </p>
            )}
            <div className="mt-2 flex items-center gap-3 text-[11px] text-muted-foreground">
              <button
                type="button"
                onClick={() => toggleCommentLike(c)}
                className={`inline-flex items-center gap-1 transition-colors ${c.likedByMe ? "font-semibold text-rose-500" : "hover:text-foreground"}`}
                aria-label={c.likedByMe ? "Unlike comment" : "Like comment"}
              >
                <Heart className="h-3.5 w-3.5" fill={c.likedByMe ? "currentColor" : "none"} />
                {c.likesCount > 0 ? c.likesCount : "Like"}
              </button>
              {!commentsDisabled && (
                <button
                  type="button"
                  onClick={() => {
                    setReplyingTo(c.id);
                    setDraft(`@${c.user.username} `);
                    setExpandedThreads((current) => new Set(current).add(c.id));
                    requestAnimationFrame(() => {
                      const input = inputRef.current;
                      if (!input) return;
                      input.focus();
                      input.setSelectionRange(input.value.length, input.value.length);
                      scrollToLatest();
                    });
                  }}
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <Reply className="h-3.5 w-3.5" /> Reply
                </button>
              )}
              {replies.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedThreads((current) => {
                      const next = new Set(current);
                      if (next.has(c.id)) next.delete(c.id);
                      else next.add(c.id);
                      return next;
                    })
                  }
                  className="inline-flex items-center gap-1 font-semibold text-primary"
                >
                  {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  {expanded ? "Hide" : "View"} {replies.length} {replies.length === 1 ? "reply" : "replies"}
                </button>
              )}
            </div>
          </div>
          <div className="mt-1 flex shrink-0 items-start gap-2">
            {!c.mine && isRealUser(c.user.id) ? (
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    toast.error("Sign in to report comments.");
                    return;
                  }
                  setReportReason("");
                  setReportTarget(c);
                }}
                aria-label="Report comment"
                className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Flag className="h-4 w-4" />
              </button>
            ) : null}
            {canModerate && (
              <button
                onClick={() => void togglePin(c)}
                aria-label={c.pinned ? "Unpin comment" : "Pin comment"}
                className="shrink-0 text-muted-foreground transition-colors hover:text-primary"
              >
                {c.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
              </button>
            )}
            {(c.mine || canModerate) && (
              <button
                onClick={() => remove(c)}
                aria-label="Delete comment"
                className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {expanded && replies.length > 0 && (
          <ul className="mt-3 space-y-3 border-l border-border/70 pl-2">
            {replies.map((reply) => renderComment(reply, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>{children}</DrawerTrigger>
      <DrawerContent className="max-h-[100dvh] overflow-hidden border-border bg-popover">
        <div className="mx-auto flex h-[min(70dvh,100dvh)] max-h-[calc(100dvh-env(safe-area-inset-top,0px))] min-h-0 w-full max-w-lg flex-col">
          <DrawerHeader className="sticky top-0 z-30 shrink-0 bg-popover pb-2">
            <DrawerTitle className="text-center font-display text-base">
              {count} {count === 1 ? "comment" : "comments"}
            </DrawerTitle>
          </DrawerHeader>

           <ul ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
             {visibleList.filter((comment) => !comment.parentCommentId).map((comment) => renderComment(comment))}
            {!real.loading && visibleList.length === 0 && (
              <li className="pt-10 text-center text-sm text-muted-foreground">
                {list.length > 0 ? "Comments are hidden by your filters." : "No comments yet. Be the first."}
              </li>
            )}
          </ul>

          <div className="sticky bottom-0 z-40 flex shrink-0 items-center gap-2 border-t border-border bg-popover px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] pt-3">
            {commentsDisabled ? (
              <p
                data-testid="status-comments-disabled"
                className="w-full py-2 text-center text-xs text-muted-foreground"
              >
                Comments are turned off for this post.
              </p>
            ) : (
              <>
                {userId ? <YwAvatar user={currentUser} size={34} /> : null}
                <Input
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={scrollToLatest}
                  onKeyDown={(e) => e.key === "Enter" && send()}
                  placeholder="Add a comment…"
                  className="h-11 rounded-full border-0 bg-secondary text-sm"
                />
                <button
                  type="button"
                  onClick={send}
                  aria-label="Send comment"
                  data-testid="button-send-comment"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full brand-gradient transition-transform active:scale-90"
                >
                  <SendHorizonal className="h-4 w-4 text-primary-foreground" />
                </button>
              </>
            )}
          </div>
        </div>
      </DrawerContent>
      {reportTarget ? (
        <div
          className="fixed inset-0 z-[120] grid place-items-center bg-black/75 px-5"
          onClick={() => !reportSubmitting && setReportTarget(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-comment-title"
            onClick={(event) => event.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-white shadow-2xl"
          >
            <h2 id="report-comment-title" className="text-base font-bold">Report comment</h2>
            <p className="mt-1 text-xs text-zinc-400">
              Do not attach or share illegal imagery. Child-safety reports are prioritized.
            </p>
            <div role="radiogroup" aria-label="Report reason" className="mt-3 space-y-2">
              {["Spam", "Harassment", "Inappropriate content", CHILD_SAFETY_REPORT_REASON].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  role="radio"
                  aria-checked={reportReason === reason}
                  onClick={() => setReportReason(reason)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left text-sm ${
                    reportReason === reason
                      ? "border-violet-500 bg-violet-500/15"
                      : "border-zinc-800 bg-zinc-900"
                  }`}
                >
                  {reason}
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={reportSubmitting}
                onClick={() => setReportTarget(null)}
                className="flex-1 rounded-xl border border-zinc-700 px-3 py-2.5 text-sm disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reportReason || reportSubmitting}
                onClick={() => void submitCommentReport()}
                className="flex-1 rounded-xl bg-violet-600 px-3 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {reportSubmitting ? "Submitting…" : "Submit report"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}
