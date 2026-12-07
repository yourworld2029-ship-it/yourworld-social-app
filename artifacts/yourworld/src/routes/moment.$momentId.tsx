import { useState, useRef, useEffect, useCallback, useMemo, type PointerEvent as ReactPointerEvent } from "react";
import { createFileRoute, useParams, useNavigate } from "@tanstack/react-router";
import Hls from "hls.js";
import { useAuth } from "@/lib/auth-store";
import { type MyMoment } from "@/lib/moment-store";
import { useMoments } from "@/lib/moment-context";
import { aiFilterCss } from "@/lib/moment-utils";
import { useProfiles } from "@/lib/profiles-map";
import { cn } from "@/lib/utils";
import { bindHlsNetworkAwareLevelCap, createVideoHlsConfig } from "@/lib/video-hls-config";
import { isHlsMediaUrl } from "@/lib/video-playback-engine";
import { resolveAuthorizedPlaybackUrl } from "@/lib/video-media-api";
import {
  X,
  Heart,
  Send,
  Download,
  Volume2,
  VolumeX,
  Pause,
  Eye,
  Trash2,
  Archive,
  MapPin,
  ChevronUp,
  Plus,
  Share2,
  Flag,
} from "lucide-react";
import { downloadMomentMedia, downloadOriginalMomentMedia } from "@/lib/yw-download";
import { toast } from "sonner";
import { SportsIdentityMark } from "@/components/yw/SportsIdentityBadge";
import { ProfileAvatar } from "@/components/yw/ProfileAvatar";
import { ShareSheet } from "@/components/yw/ShareSheet";
import { SharedMomentPill } from "@/components/yw/SharedMomentPill";
import { getMomentPlaybackWindow } from "@/lib/moment-parts";
import { historyBackOr } from "@/lib/navigation";
import { submitPublicContentReport } from "@/lib/video-context-actions";
import { CHILD_SAFETY_REPORT_REASON } from "@/lib/moderation-policy";
import {
  ProtectedCanvasImage,
  ProtectedCanvasText,
  ProtectedCanvasVideoMirror,
} from "@/components/yw/ProtectedCanvasContent";
import {
  LocalDemoAd,
  useDebugLocalDemoAdsEnabled,
} from "@/components/yw/LocalDemoAd";
import {
  isLocalDemoAdBoundary,
  LOCAL_MOMENT_DEMO_INTERVAL,
} from "@/lib/local-demo-ad-slots";

function releaseMomentMedia(media: HTMLMediaElement | null | undefined) {
  if (!media) return;
  media.pause();
  media.muted = true;
  const source = media.srcObject as { getTracks?: () => MediaStreamTrack[] } | null;
  source?.getTracks?.().forEach((track) => track.stop());
  media.srcObject = null;
  media.removeAttribute("src");
  try {
    media.load();
  } catch {
    // Closing the viewer must continue even if a browser rejects a final load reset.
  }
}

/** photo / text segment length (ms) */
const PHOTO_DURATION = 5000;
const TICK = 60;

export const Route = createFileRoute("/moment/$momentId")({
  head: () => ({
    meta: [
      { title: "Moment — YourWorld" },
      { name: "description", content: "Watch this moment on YourWorld with Snapchat-style segmented playback." },
      { property: "og:title", content: "Moment — YourWorld" },
      { property: "og:description", content: "Watch this moment on YourWorld." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MomentViewRoute,
});

function MomentViewRoute() {
  const { momentId } = useParams({ strict: false });
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    moments,
    registerView,
    addReply,
    deleteMoment,
    archiveMoment,
    votePoll,
    registerScreenshot,
  } = useMoments();

  const selected = useMemo(
    () => moments.find((m) => String(m.id) === String(momentId)),
    [moments, momentId],
  );

  /** every author group, oldest moment first inside each group */
  const groups = useMemo(() => {
    const byAuthor = new Map<string, MyMoment[]>();
    for (const m of moments) {
      const key = m.author?.id ?? (m.mine ? "me" : m.id);
      const list = byAuthor.get(key);
      if (list) list.push(m);
      else byAuthor.set(key, [m]);
    }
    const orderedSequence = (list: MyMoment[]) => {
      const bundles = new Map<string, MyMoment[]>();
      for (const moment of list) {
        const key = moment.partGroupId
          ? `parts:${moment.partGroupId}`
          : `moment:${moment.id}`;
        const bundle = bundles.get(key);
        if (bundle) bundle.push(moment);
        else bundles.set(key, [moment]);
      }
      return [...bundles.values()]
        .sort(
          (a, b) =>
            Math.min(...a.map((moment) => moment.createdAt)) -
            Math.min(...b.map((moment) => moment.createdAt)),
        )
        .flatMap((bundle) =>
          bundle.sort(
            (a, b) =>
              (a.partIndex ?? 0) - (b.partIndex ?? 0) ||
              a.createdAt - b.createdAt,
          ),
        );
    };
    return [...byAuthor.values()]
      .map(orderedSequence)
      .sort((a, b) => (b[0]?.createdAt ?? 0) - (a[0]?.createdAt ?? 0));
  }, [moments]);

  const groupIndex = useMemo(() => {
    if (!selected) return -1;
    return groups.findIndex((g) => g.some((m) => m.id === selected.id));
  }, [groups, selected]);

  /** all moments of the current author, oldest first */
  const items = useMemo<MyMoment[]>(() => {
    if (groupIndex >= 0) return groups[groupIndex]!;
    return selected ? [selected] : [];
  }, [groups, groupIndex, selected]);

  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const boundaryHandledRef = useRef<string | null>(null);
  const [showLocalMomentDemo, setShowLocalMomentDemo] = useState(false);
  const demoAdsEnabled = useDebugLocalDemoAdsEnabled();
  const momentsSinceDemoRef = useRef(0);
  const lastCountedMomentIdRef = useRef<string | null>(null);
  const pendingMomentAdvanceRef = useRef<(() => void) | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [liked, setLiked] = useState(false);
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playbackBlockedRef = useRef(false);
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const replyBarRef = useRef<HTMLDivElement | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldRef = useRef(false);
  const zonePointerRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const deleteInFlightRef = useRef(false);
  const archiveInFlightRef = useRef(false);
  const syncedMomentIdRef = useRef<string | null>(null);

  const current = items[index] ?? selected ?? null;
  const selectedMomentId = selected?.id ?? null;
  useEffect(() => {
    if (demoAdsEnabled !== true || !current?.id) return;
    const selectedId = selectedMomentId === null ? null : String(selectedMomentId);
    if (
      selectedId &&
      String(current.id) !== selectedId &&
      syncedMomentIdRef.current !== selectedId
    ) {
      return;
    }
    const momentId = String(current.id);
    if (lastCountedMomentIdRef.current === momentId) return;
    lastCountedMomentIdRef.current = momentId;
    momentsSinceDemoRef.current += 1;
  }, [current?.id, demoAdsEnabled, selectedMomentId]);

  const likedByCurrentUser = Boolean(
    user?.id &&
      current?.viewers.some(
        (viewer) => viewer.userId === user.id && viewer.liked,
      ),
  );
  const sharedReelHlsUrl =
    current?.sharedContent?.kind === "reel" &&
    current.media &&
    isHlsMediaUrl(current.media)
      ? current.media
      : null;

  const playSharedReel = useCallback((video: HTMLVideoElement) => {
    void video.play().catch((error: unknown) => {
      const name =
        error && typeof error === "object" && "name" in error
          ? String(error.name)
          : "";
      if (name !== "NotAllowedError") return;
      video.muted = true;
      video.defaultMuted = true;
      setMuted(true);
      void video.play().catch(() => undefined);
    });
  }, []);

  // sync index to the moment in the URL
  useEffect(() => {
    if (!selectedMomentId || syncedMomentIdRef.current === selectedMomentId) return;
    const i = items.findIndex((m) => m.id === selectedMomentId);
    if (i < 0) return;
    syncedMomentIdRef.current = selectedMomentId;
    setIndex(i);
    setProgress(0);
  }, [selectedMomentId, items]);

  const close = useCallback(
    () => {
      releaseMomentMedia(videoRef.current);
      releaseMomentMedia(musicRef.current);
      historyBackOr(() => void navigate({ to: "/" }));
    },
    [navigate],
  );

  const showMomentDemoBeforeAdvance = useCallback(
    (resume: () => void) => {
      if (demoAdsEnabled !== true) {
        resume();
        return;
      }
      momentsSinceDemoRef.current = 0;
      pendingMomentAdvanceRef.current = resume;
      videoRef.current?.pause();
      musicRef.current?.pause();
      setShowLocalMomentDemo(true);
    },
    [demoAdsEnabled],
  );

  const completeLocalMomentDemo = useCallback(() => {
    if (!showLocalMomentDemo) return;
    setShowLocalMomentDemo(false);
    const resume = pendingMomentAdvanceRef.current;
    pendingMomentAdvanceRef.current = null;
    resume?.();
  }, [showLocalMomentDemo]);

  const submitMomentReport = async () => {
    if (!current?.author?.id || !user?.id || !reportReason || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitPublicContentReport({
        reporterId: user.id,
        creatorId: current.author.id,
        contentId: current.id,
        contentType: "moment",
        reason: reportReason,
      });
      setReportOpen(false);
      setReportReason("");
      toast.success("Report submitted. Our team will review it.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit the report.");
    } finally {
      setReportSubmitting(false);
    }
  };

  const openGroupImmediately = useCallback(
    (dir: 1 | -1) => {
      if (replying) return;
      if (groupIndex < 0) {
        close();
        return;
      }
      const next = groups[groupIndex + dir];
      if (!next?.length) {
        close();
        return;
      }
      const target = dir === 1 ? next[0]! : next[0]!;
      navigate({ to: "/moment/$momentId", params: { momentId: target.id }, replace: true });
    },
    [groupIndex, groups, navigate, close, replying],
  );

  const openGroup = useCallback(
    (dir: 1 | -1) => {
      if (showLocalMomentDemo || pendingMomentAdvanceRef.current) return;
      if (
        dir === 1 &&
        demoAdsEnabled === true &&
        isLocalDemoAdBoundary(
          momentsSinceDemoRef.current,
          LOCAL_MOMENT_DEMO_INTERVAL,
        )
      ) {
        showMomentDemoBeforeAdvance(() => openGroupImmediately(1));
        return;
      }
      openGroupImmediately(dir);
    },
    [
      demoAdsEnabled,
      openGroupImmediately,
      showLocalMomentDemo,
      showMomentDemoBeforeAdvance,
    ],
  );

  const advanceOneMoment = useCallback(() => {
    setProgress(0);
    if (index < items.length - 1) {
      setIndex(index + 1);
      return;
    }
    openGroup(1);
  }, [index, items.length, openGroup]);

  const goNext = useCallback(() => {
    if (
      replying ||
      replyFocused ||
      showLocalMomentDemo ||
      pendingMomentAdvanceRef.current
    ) return;
    if (
      demoAdsEnabled === true &&
      isLocalDemoAdBoundary(
        momentsSinceDemoRef.current,
        LOCAL_MOMENT_DEMO_INTERVAL,
      )
    ) {
      showMomentDemoBeforeAdvance(advanceOneMoment);
      return;
    }
    advanceOneMoment();
  }, [
    advanceOneMoment,
    demoAdsEnabled,
    replyFocused,
    replying,
    showLocalMomentDemo,
    showMomentDemoBeforeAdvance,
  ]);

  const goPrev = useCallback(() => {
    if (showLocalMomentDemo) return;
    setProgress(0);
    if (index > 0) {
      setIndex(index - 1);
      return;
    }
    openGroup(-1);
  }, [index, openGroup, showLocalMomentDemo]);

  // reset per-moment state + mark viewed
  useEffect(() => {
    if (!current) return;
    setProgress(0);
    setShowViewers(false);
    registerView(current.id);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setLiked(likedByCurrentUser);
  }, [current?.id, likedByCurrentUser, user?.id]);

  // preload next media
  useEffect(() => {
    const next = items[index + 1];
    if (!next?.media) return;
    if (next.kind === "photo") {
      const img = new Image();
      img.src = next.media;
    } else if (next.kind === "video") {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.src = next.media;
    }
  }, [index, items]);

  // photo / text timer
  useEffect(() => {
    if (
      !current ||
      current.kind === "video" ||
      paused ||
      replying ||
      replyFocused ||
      showViewers ||
      showLocalMomentDemo
    ) return;
    const span =
      current.trim?.end && current.trim.end > 0
        ? current.trim.end * 1000
        : PHOTO_DURATION;
    const id = setInterval(() => {
      setProgress((p) => {
        const nextP = p + (TICK / span) * 100;
        if (nextP >= 100) {
          goNext();
          return 0;
        }
        return nextP;
      });
    }, TICK);
    return () => clearInterval(id);
  }, [
    current,
    paused,
    replyFocused,
    replying,
    showViewers,
    showLocalMomentDemo,
    goNext,
  ]);


  // pause / resume media
  useEffect(() => {
    const v = videoRef.current;
    const a = musicRef.current;
    playbackBlockedRef.current =
      paused || replying || replyFocused || showViewers || showLocalMomentDemo;
    if (paused || replying || replyFocused || showViewers || showLocalMomentDemo) {
      v?.pause();
      a?.pause();
    } else {
      if (v && current?.sharedContent?.kind === "reel") {
        playSharedReel(v);
      } else {
        void v?.play().catch(() => {});
      }
      void a?.play().catch(() => {
        if (a && !muted) {
          a.muted = true;
          setMuted(true);
        }
      });
    }
  }, [
    current?.id,
    current?.sharedContent?.kind,
    index,
    muted,
    paused,
    playSharedReel,
    replyFocused,
    replying,
    showLocalMomentDemo,
    showViewers,
  ]);

  // Shared Reels can use Cloudflare HLS manifests, which Android WebView cannot
  // play by assigning the manifest directly as a normal video source.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !sharedReelHlsUrl) return;
    let active = true;
    let hls: Hls | null = null;

    video.removeAttribute("src");
    video.load();
    if (Hls.isSupported()) {
      hls = new Hls(createVideoHlsConfig());
      bindHlsNetworkAwareLevelCap(hls);
      let retriedAuthorization = false;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (active && !playbackBlockedRef.current) playSharedReel(video);
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || !active || !hls || retriedAuthorization) return;
        retriedAuthorization = true;
        const shared = current?.sharedContent;
        if (shared?.kind !== "reel") return;
        void resolveAuthorizedPlaybackUrl(shared.id, sharedReelHlsUrl)
          .then((freshUrl) => {
            if (active && hls) hls.loadSource(freshUrl);
          })
          .catch(() => undefined);
      });
      hls.loadSource(sharedReelHlsUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = sharedReelHlsUrl;
      video.load();
      if (!playbackBlockedRef.current) playSharedReel(video);
    }

    return () => {
      active = false;
      hls?.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [current?.id, playSharedReel, sharedReelHlsUrl]);

  // background music
  useEffect(() => {
    const a = musicRef.current;
    if (!a || !current?.musicUrl) return;
    a.muted = muted;
    a.volume = Math.min(1, Math.max(0, current.musicVolume ?? (current.kind === "video" ? 0.35 : 0.8)));
    const start = Math.max(0, current.musicStart ?? current.audioStartTime ?? 0);
    a.currentTime = start;
    if (
      !paused &&
      !replying &&
      !replyFocused &&
      !showViewers &&
      !showLocalMomentDemo
    ) {
      void a.play().catch(() => {
        if (!muted) {
          a.muted = true;
          setMuted(true);
        }
      });
    }
    return () => {
      a.pause();
      if (a.readyState > 0) {
        try {
          a.currentTime = start;
        } catch {
          // The viewer exit cleanup may already have detached this source.
        }
      }
    };
  }, [
    current?.id,
    current?.kind,
    current?.musicUrl,
    current?.musicVolume,
    current?.musicStart,
    current?.audioStartTime,
    muted,
    paused,
    replyFocused,
    replying,
    showLocalMomentDemo,
    showViewers,
  ]);

  // Stop and detach each segment's media when it is replaced or the viewer exits.
  useEffect(() => {
    const video = videoRef.current;
    const audio = musicRef.current;
    return () => {
      releaseMomentMedia(video);
      releaseMomentMedia(audio);
    };
  }, [current?.id]);

  // Keep the reply bar above the mobile virtual keyboard. VisualViewport is
  // supported by modern mobile browsers and does not affect desktop layout.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateReplyBarPosition = () => {
      const bar = replyBarRef.current;
      if (!bar) return;
      const keyboardOffset = Math.max(0, window.innerHeight - viewport.height);
      bar.style.transform = keyboardOffset > 50 ? `translateY(-${keyboardOffset}px)` : "translateY(0)";
    };
    updateReplyBarPosition();
    viewport.addEventListener("resize", updateReplyBarPosition);
    viewport.addEventListener("scroll", updateReplyBarPosition);
    return () => {
      viewport.removeEventListener("resize", updateReplyBarPosition);
      viewport.removeEventListener("scroll", updateReplyBarPosition);
    };
  }, []);

  // keyboard controls
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "Escape") close();
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goNext, goPrev, close]);

  // screenshot detection (best effort) for protected moments
  useEffect(() => {
    if (!current?.screenshotAlert || current.mine) return;
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "PrintScreen" || ((e.metaKey || e.ctrlKey) && e.shiftKey && /[34s]/i.test(e.key))) {
        registerScreenshot(current.id);
        toast.message("Screenshot detected — the author was notified");
      }
    };
    window.addEventListener("keyup", onKeyUp);
    return () => window.removeEventListener("keyup", onKeyUp);
  }, [current?.id, current?.screenshotAlert, current?.mine, registerScreenshot]);

  const viewerIds = useMemo(
    () => (current?.mine ? current.viewers.map((v) => v.userId) : []),
    [current],
  );
  const viewerProfiles = useProfiles(viewerIds);

  const startHold = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    zonePointerRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Some embedded WebViews may not support pointer capture on every input.
    }
    if (holdTimer.current) clearTimeout(holdTimer.current);
    heldRef.current = false;
    holdTimer.current = setTimeout(() => {
      heldRef.current = true;
      setPaused(true);
    }, 500);
  };

  const endHold = (event: ReactPointerEvent<HTMLButtonElement>, dir: "prev" | "next") => {
    const start = zonePointerRef.current;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    zonePointerRef.current = null;

    const wasHeld = heldRef.current;
    heldRef.current = false;
    if (wasHeld) {
      setPaused(false);
      return;
    }
    if (!start || start.pointerId !== event.pointerId) return;

    // Let the viewer's swipe handler own gestures; treat small finger drift as a tap.
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 28) return;
    if (dir === "next") goNext();
    else goPrev();
  };

  const cancelHold = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (zonePointerRef.current?.pointerId !== event.pointerId) return;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    zonePointerRef.current = null;
    if (heldRef.current) setPaused(false);
    heldRef.current = false;
  };

  const tap = (dir: "prev" | "next") => {
    if (heldRef.current) {
      heldRef.current = false;
      return;
    }
    if (dir === "next") goNext();
    else goPrev();
  };

  const saveOwnerMoment = useCallback(() => {
    if (!current || !current.mine || !current.media || current.kind === "text") return;
    void downloadOriginalMomentMedia(current.media, current.kind, current.id)
      .then(() => toast.success("Saved to gallery!"))
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : "Couldn't save this Moment.");
      });
  }, [current]);

  if (!current) return null;

  const filter = [
    aiFilterCss(current.ai, current.effect),
    current.visualFilter,
  ]
    .filter((value) => typeof value === "string" && value.trim() && value !== "none")
    .join(" ") || "none";
  const mediaTransform = current.mediaTransform;
  const mediaStyle = {
    filter,
    ...(mediaTransform
      ? {
          transform: `translate3d(${Number.isFinite(mediaTransform.xPercent) ? mediaTransform.xPercent : 0}%, ${Number.isFinite(mediaTransform.yPercent) ? mediaTransform.yPercent : 0}%, 0) scale(${Number.isFinite(mediaTransform.scale) ? mediaTransform.scale : 1}) rotate(${Number.isFinite(mediaTransform.rotation) ? mediaTransform.rotation : 0}deg)`,
          transformOrigin: "center center",
        }
      : {}),
  };
  const displayMomentText = current.text.replace(/\s+\(\d+\/\d+\)\s*$/, "");
  const segments = items.length;
  const likeCount = current.viewers.filter((v) => v.liked).length;

  return (
    <div
      data-testid="moment-viewer-overlay"
      className="fixed inset-0 z-[99999] isolate flex items-center justify-center bg-black select-none"
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) touchStart.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        const t = e.changedTouches[0];
        touchStart.current = null;
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx)) {
          if (dy > 0) close();
          else if (current.mine) setShowViewers(true);
        } else if (Math.abs(dx) > 80) {
          openGroup(dx < 0 ? 1 : -1);
        }
      }}
    >
      <div className="relative flex h-full w-full max-w-md items-center justify-center bg-black">
        {/* MEDIA */}
        <div className="pointer-events-none flex h-full w-full items-center justify-center">
          {current.kind === "video" && current.media ? (
            <div key={current.id} className="relative h-full w-full">
              <video
                ref={videoRef}
                src={sharedReelHlsUrl ? undefined : current.media}
                autoPlay
                playsInline
                muted={muted}
                preload="none"
                style={mediaStyle}
                className="h-full w-full object-cover opacity-0"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  const requestedStart = Number(current.trim?.start ?? 0);
                  const hasDuration = Number.isFinite(video.duration) && video.duration > 0;
                  const start = Number.isFinite(requestedStart)
                    ? Math.max(
                        0,
                        hasDuration
                          ? Math.min(requestedStart, Math.max(0, video.duration - 0.05))
                          : requestedStart,
                      )
                    : 0;
                  if (Math.abs(video.currentTime - start) > 0.2) {
                    video.currentTime = start;
                  }
                }}
                onTimeUpdate={(e) => {
                  const v = e.currentTarget;
                  const window = getMomentPlaybackWindow(
                    current.trim,
                    v.duration,
                    Boolean(current.sharedContent),
                  );
                  if (!window) return;
                  const { start, end } = window;
                  const span = Math.max(0.05, end - start);
                  setProgress(
                    Math.min(100, Math.max(0, ((v.currentTime - start) / span) * 100)),
                  );
                  const boundaryKey = String(current.id);
                  if (v.currentTime >= end - 0.05 && boundaryHandledRef.current !== boundaryKey) {
                    boundaryHandledRef.current = boundaryKey;
                    goNext();
                  }
                }}
                onEnded={() => {
                  const boundaryKey = String(current.id);
                  if (boundaryHandledRef.current === boundaryKey) return;
                  boundaryHandledRef.current = boundaryKey;
                  goNext();
                }}
              />
              <ProtectedCanvasVideoMirror
                key={current.id}
                videoRef={videoRef}
                className="absolute inset-0 h-full w-full object-cover"
                style={mediaStyle}
              />
            </div>
          ) : current.kind === "photo" && current.media ? (
            <ProtectedCanvasImage
              key={current.id}
              src={current.media}
              alt=""
              style={mediaStyle}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="grid h-full w-full place-items-center p-8" style={{ background: current.textBg || "#111" }}>
              <p className="text-center text-2xl font-bold text-white">
                <ProtectedCanvasText text={displayMomentText} />
              </p>
            </div>
          )}
        </div>

        {/* CREATOR OVERLAYS: drawing, stickers, caption, location */}
        <div className="pointer-events-none absolute inset-0 z-[10001]">
          {current.drawing ? (
            <ProtectedCanvasImage
              src={current.drawing}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : null}
          {current.stickers?.map((s) => (
            <div
              key={s.id}
              className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-pre text-4xl drop-shadow-lg"
              style={{
                left: `${s.x * 100}%`,
                top: `${s.y * 100}%`,
                transform: `translate(-50%,-50%) scale(${s.scale}) rotate(${s.rotation ?? 0}deg)`,
                color: s.color,
                fontSize: s.type === "text" ? 22 : undefined,
                fontWeight: s.type === "text" ? 700 : undefined,
              }}
            >
              {s.content}
            </div>
          ))}
          {current.kind !== "text" && current.text ? (
            <p className="absolute inset-x-6 bottom-24 text-center text-base font-semibold text-white drop-shadow-lg">
              {displayMomentText}
            </p>
          ) : null}
          {current.location && current.showLocation !== false ? (
            <div className="absolute inset-x-4 bottom-16 flex flex-wrap items-center justify-center gap-2">
              <span className="flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                <MapPin className="h-3 w-3" /> {current.location}
              </span>
            </div>
          ) : null}
        </div>

        {current.sharedContent ? (
          <div
            className="absolute left-1/2 z-[10004] -translate-x-1/2"
            style={{ bottom: "calc(env(safe-area-inset-bottom, 16px) + 5rem)" }}
          >
            <SharedMomentPill
              content={current.sharedContent}
              onClick={() => {
                const shared = current.sharedContent;
                if (!shared) return;
                if (shared.kind === "reel") {
                  void navigate({
                    to: "/reel/$reelId",
                    params: { reelId: shared.id },
                  });
                } else {
                  void navigate({
                    to: "/video/$videoId",
                    params: { videoId: shared.id },
                  });
                }
              }}
            />
          </div>
        ) : null}

        {/* POLL */}
        {current.poll ? (
          <div
            className={cn(
              "absolute inset-x-8 top-1/2 z-[10003] -translate-y-1/2 rounded-2xl bg-black/60 p-4 backdrop-blur-md transition-opacity",
              paused ? "pointer-events-none opacity-0" : "opacity-100",
            )}
          >
            <p className="mb-3 text-center text-sm font-bold text-white">{current.poll.question}</p>
            <div className="flex gap-2">
              {current.poll.options.map((opt, i) => {
                const votes = current.poll!.votes;
                const total = votes[0] + votes[1] || 1;
                const pct = Math.round(((votes[i as 0 | 1] ?? 0) / total) * 100);
                const mine = current.poll!.myVote === i;
                return (
                  <button
                    key={opt + i}
                    type="button"
                    onClick={() => {
                      if (current.poll!.myVote === null) votePoll(current.id, i as 0 | 1);
                    }}
                    className={cn(
                      "relative flex-1 overflow-hidden rounded-xl border border-white/25 px-3 py-2 text-xs font-semibold text-white",
                      mine && "border-white",
                    )}
                  >
                    <span
                      className="absolute inset-y-0 left-0 bg-white/25"
                      style={{ width: current.poll!.myVote === null ? 0 : `${pct}%` }}
                    />
                    <span className="relative">
                      {opt}
                      {current.poll!.myVote === null ? "" : ` · ${pct}%`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {current.musicUrl ? (
          <audio
            key={current.id}
            ref={musicRef}
            src={current.musicUrl}
            muted={muted}
            preload="auto"
            onTimeUpdate={(e) => {
              const audio = e.currentTarget;
              const start = Math.max(0, current.musicStart ?? current.audioStartTime ?? 0);
              const end = current.musicEnd ?? 0;
              if (end > start && audio.currentTime >= end) audio.currentTime = start;
            }}
          />
        ) : null}

        {/* TOP BACKGROUND GRADIENT */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[10001] h-32 bg-gradient-to-b from-black/70 via-black/25 to-transparent" />

        {/* TAP ZONES */}
        <div className="absolute inset-0 z-[10000] flex">
          <button
            type="button"
            aria-label="Previous"
            className="h-full w-[30%] bg-transparent"
            onPointerDown={startHold}
            onPointerUp={(event) => endHold(event, "prev")}
            onPointerCancel={cancelHold}
            onClick={(event) => {
              if (event.detail === 0) tap("prev");
            }}
          />
          <button
            type="button"
            aria-label="Next"
            className="h-full w-[70%] bg-transparent"
            onPointerDown={startHold}
            onPointerUp={(event) => endHold(event, "next")}
            onPointerCancel={cancelHold}
            onClick={(event) => {
              if (event.detail === 0) tap("next");
            }}
          />
        </div>

        {/* PROGRESS */}
        <div
          className="pointer-events-none absolute left-2 right-2 top-[max(env(safe-area-inset-top,0px),28px)] z-50 flex gap-1"
        >
          {Array.from({ length: segments }).map((_, idx) => (
            <div
              key={idx}
              className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/30"
            >
              <div
                className={cn(
                  "h-full rounded-full bg-white",
                  idx === index && "transition-all duration-100 ease-linear",
                )}
                style={{
                  width: idx < index ? "100%" : idx === index ? `${progress}%` : "0%",
                }}
              />
            </div>
          ))}
        </div>

        {/* HEADER */}
        <div
          className={cn(
            "absolute inset-x-0 top-0 z-[10002] flex items-center justify-between bg-transparent px-3 pb-5 transition-opacity duration-300",
            paused ? "pointer-events-none opacity-0" : "opacity-100",
          )}
          style={{
            paddingTop: "calc(max(env(safe-area-inset-top, 0px), 28px) + 14px)",
          }}
        >
          <div
            className="pointer-events-auto flex cursor-pointer items-center gap-2.5"
            onClick={(e) => {
              e.stopPropagation();
              if (current.mine) void navigate({ to: "/profile" });
              else if (current.author?.id)
                void navigate({ to: "/u/$userId", params: { userId: current.author.id } });
            }}
          >
            <div className="grid h-9 w-9 place-items-center overflow-hidden rounded-full border-2 border-white/50 bg-neutral-800">
              {current.author?.avatar ? (
                <img src={current.author.avatar} className="h-full w-full object-cover" alt="" />
              ) : (
                <span className="text-sm font-bold text-white/80">
                  {(current.author?.name || current.author?.username || "Y")[0]?.toUpperCase()}
                </span>
              )}
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex items-center gap-1 text-sm font-bold text-white drop-shadow-md">
                <span>{current.author?.name || current.author?.username || "You"}</span>
                <SportsIdentityMark userId={current.author?.id} />
              </span>
              <span className="shrink-0 text-[11px] font-medium text-white/70">{timeAgo(current.createdAt)}</span>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            {!current.mine ? (
              <button
                type="button"
                aria-label="Report Moment"
                onClick={() => {
                  if (!user?.id) {
                    toast.error("Sign in to report this Moment.");
                    return;
                  }
                  setReportReason("");
                  setReportOpen(true);
                }}
                className="rounded-full border border-white/25 bg-white/10 p-2.5 text-white transition-transform duration-150 active:scale-90"
              >
                <Flag className="h-4 w-4" />
              </button>
            ) : null}
             <button
              type="button"
              aria-label={muted ? "Unmute" : "Mute"}
               onClick={() => {
                 const nextMuted = !muted;
                 setMuted(nextMuted);
                 const audio = musicRef.current;
                 const video = videoRef.current;
                 if (audio) {
                   audio.muted = nextMuted;
                   if (!nextMuted && !paused && !showViewers) {
                     void audio.play().catch(() => {
                       audio.muted = true;
                       setMuted(true);
                     });
                   }
                 }
                 if (video) {
                   video.muted = nextMuted;
                   if (!nextMuted && !paused && !showViewers) void video.play().catch(() => {});
                 }
               }}
              className="rounded-full border border-white/25 bg-white/10 p-2.5 text-white transition-transform duration-150 active:scale-90"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={close}
              className="rounded-full border border-white/25 bg-white/10 p-2.5 text-white transition-transform duration-150 active:scale-90"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* PAUSED BADGE */}
        {paused ? (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-[10002] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md">
            <Pause className="mr-1 inline h-3 w-3" /> Paused
          </div>
        ) : null}

        {/* FOOTER ACTIONS */}
        {!current.mine ? (
          <div
            ref={replyBarRef}
            data-testid="moment-action-bar"
            style={{ bottom: 0 }}
            className={cn(
              "pointer-events-auto absolute inset-x-3 z-[10010] flex items-center gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent pb-[max(env(safe-area-inset-bottom,0px),16px)] pt-3 transition-transform duration-200",
            )}
          >
            {current.allowReplies === false ? (
              <div className="flex h-12 flex-1 items-center rounded-full border border-white/10 bg-black/40 px-3 text-[11px] font-medium text-white/50 backdrop-blur-md">
                Replies are turned off
              </div>
            ) : (
            <form
              className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-fuchsia-100/30 bg-gradient-to-r from-white/[0.16] via-violet-200/[0.12] to-fuchsia-200/[0.16] px-3 shadow-[0_10px_30px_rgba(8,5,25,0.38)] ring-1 ring-white/10 backdrop-blur-2xl transition-[border-color,box-shadow] duration-200 focus-within:border-fuchsia-100/55 focus-within:ring-fuchsia-200/20"
              onSubmit={async (e) => {
                e.preventDefault();
                const text = reply.trim();
                if (!text || replying) return;
                const replyMomentId = current.id;
                setReplying(true);
                setReply("");
                setReplyFocused(false);
                let res: Awaited<ReturnType<typeof addReply>>;
                try {
                  res = await addReply(replyMomentId, text);
                } catch {
                  res = { error: "Couldn't send your reply." };
                } finally {
                  setReplying(false);
                }
                if (res?.error) {
                  toast.error("Couldn't send reply");
                  setReply(text);
                } else if (res?.warning) {
                  toast.warning(res.warning);
                } else {
                  toast.success("Reply sent");
                }
              }}
            >
              <input
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onFocus={() => setReplyFocused(true)}
                onBlur={() => {
                  setReplyFocused(false);
                  setPaused(false);
                  setReply("");
                  if (replyBarRef.current) replyBarRef.current.style.transform = "translateY(0)";
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Send a reply..."
                className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/50 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Send reply"
                disabled={!reply.trim() || replying}
                onMouseDown={(e) => e.preventDefault()}
                className="shrink-0 text-white transition-transform duration-150 disabled:opacity-40 active:scale-90"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
            )}
            {current.allowReactions === false ? null : (
            <button
              type="button"
              aria-label={`Like, ${likeCount} likes`}
              aria-pressed={liked}
              onClick={() => {
                const next = !liked;
                setLiked(next);
                registerView(current.id, next);
              }}
              className="flex h-12 min-w-[72px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-white/25 bg-gradient-to-b from-white/[0.16] to-white/[0.09] px-3 text-white shadow-[0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-xl transition-[transform,border-color,background-color] duration-200 ease-out active:scale-[0.96]"
            >
              <Heart className={cn("h-5 w-5", liked && "fill-red-500 text-red-500")} />
              <span className="min-w-3 text-xs font-semibold tabular-nums">{likeCount}</span>
            </button>
            )}
            {current.allowDownload && current.media ? (
              <button
                type="button"
                aria-label="Download"
                onClick={() => {
                  void downloadMomentMedia(
                    current.media,
                    current.kind,
                    current.author?.username || "yourworld",
                    current.id,
                  ).catch((error) => {
                    toast.error(error instanceof Error ? error.message : "Couldn't download this Moment.");
                  });
                }}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-white/25 bg-gradient-to-b from-white/[0.16] to-white/[0.09] text-white shadow-[0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-xl transition-[transform,border-color,background-color] duration-200 ease-out active:scale-[0.96]"
              >
                <Download className="h-5 w-5" />
              </button>
            ) : null}
            {current.allowSharing !== false ? (
              <ShareSheet
                title={current.author?.name ? `${current.author.name}'s Moment` : "Moment on YourWorld"}
                url={`/moment/${encodeURIComponent(String(current.id))}`}
                overlayZIndex={100000}
              >
                <button
                  type="button"
                  aria-label="Share Moment"
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-white/25 bg-gradient-to-b from-white/[0.16] to-white/[0.09] text-white shadow-[0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-xl transition-[transform,border-color,background-color] duration-200 ease-out active:scale-[0.96]"
                >
                  <Share2 className="h-5 w-5" />
                </button>
              </ShareSheet>
            ) : null}
          </div>
        ) : (
          /* OWNER ACTIONS */
          <div
            className={cn(
              "absolute inset-x-3 bottom-4 z-[10002] flex items-center justify-between transition-opacity duration-300",
              paused ? "pointer-events-none opacity-0" : "opacity-100",
            )}
          >
            <button
              type="button"
              onClick={() => setShowViewers(true)}
              className="flex items-center gap-2 rounded-full border border-white/20 bg-black/50 px-3 py-2 text-xs font-semibold text-white backdrop-blur-md active:scale-95"
            >
              <ChevronUp className="h-4 w-4" />
              <Eye className="h-4 w-4" /> {current.viewers.length}
              <Heart className="h-4 w-4" /> {likeCount}
            </button>
            <div className="flex items-center gap-2">
              {current.media && current.kind !== "text" ? (
                <button
                  type="button"
                  aria-label="Save to device gallery"
                  onClick={saveOwnerMoment}
                  className="flex items-center gap-1.5 rounded-full border border-white/25 bg-gradient-to-r from-cyan-400 via-pink-500 to-pink-600 px-3 py-2 text-xs font-bold text-white shadow-lg shadow-pink-950/30 backdrop-blur-md active:scale-95"
                >
                  <Download className="h-4 w-4" />
                  <span className="hidden min-[380px]:inline">Save</span>
                </button>
              ) : null}
              <button
                type="button"
                aria-label="Add another moment"
                onClick={() => navigate({ to: "/moment/create" })}
                className="rounded-full border border-white/20 bg-pink-500/80 p-2.5 text-white backdrop-blur-md active:scale-90"
              >
                <Plus className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Archive moment"
                onClick={async () => {
                  if (archiveInFlightRef.current) return;
                  archiveInFlightRef.current = true;
                  try {
                    const result = await archiveMoment(current.id);
                    if (result.error) {
                      toast.error(result.error);
                      return;
                    }
                    toast.success("Moment archived");
                    close();
                  } catch {
                    toast.error("Couldn't archive this moment.");
                  } finally {
                    archiveInFlightRef.current = false;
                  }
                }}
                className="rounded-full border border-white/20 bg-black/50 p-2.5 text-white backdrop-blur-md active:scale-90"
              >
                <Archive className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Delete moment"
                onClick={async () => {
                  if (deleteInFlightRef.current) return;
                  deleteInFlightRef.current = true;
                  const result = await deleteMoment(current.id);
                  if (result.error) {
                    deleteInFlightRef.current = false;
                    toast.error(result.error);
                    return;
                  }
                  toast.success("Moment deleted successfully");
                  await navigate({ to: "/", replace: true });
                }}
                className="rounded-full border border-white/20 bg-black/50 p-2.5 text-white backdrop-blur-md active:scale-90"
              >
                <Trash2 className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}

        {/* VIEWERS SHEET */}
        {showViewers && current.mine ? (
          <div className="absolute inset-0 z-[10005] flex flex-col justify-end">
            <button
              type="button"
              aria-label="Close viewers"
              className="flex-1 bg-black/50"
              onClick={() => setShowViewers(false)}
            />
            <div className="max-h-[60%] overflow-y-auto rounded-t-3xl bg-neutral-900 p-4">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25" />
              <p className="mb-3 text-sm font-semibold text-white">
                Seen by {current.viewers.length}
              </p>
              {current.viewers.length === 0 ? (
                <p className="pb-6 text-sm text-white/60">No views yet.</p>
              ) : (
                <ul className="space-y-3 pb-6">
                  {[...current.viewers]
                    .sort((a, b) => b.at - a.at)
                    .map((v) => {
                      const p = viewerProfiles.get(v.userId);
                      return (
                        <li key={v.userId} className="flex items-center gap-3">
                          <button
                            type="button"
                            aria-label={`Open ${p?.name ?? "User"}'s profile`}
                            onClick={() =>
                              void navigate({
                                to: "/u/$userId",
                                params: { userId: v.userId },
                              })
                            }
                            className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left"
                          >
                            <span className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-neutral-700">
                              <ProfileAvatar
                                user={{
                                  full_name: p?.name,
                                  username: p?.username,
                                  avatar_url: p?.avatarUrl,
                                }}
                              />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-white">
                                {p?.name ?? "User"}
                              </span>
                              <span className="block truncate text-[11px] text-white/50">
                                @{p?.username ?? "user"} · {timeAgo(v.at)}
                              </span>
                            </span>
                          </button>
                          {v.screenshot ? (
                            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              screenshot
                            </span>
                          ) : null}
                          {v.liked ? <Heart className="h-4 w-4 fill-red-500 text-red-500" /> : null}
                        </li>
                      );
                    })}
                </ul>
              )}

              {current.replies.length > 0 ? (
                <>
                  <p className="mb-2 text-sm font-semibold text-white">
                    Replies {current.replies.length}
                  </p>
                  <ul className="space-y-2 pb-6">
                    {current.replies.map((r) => (
                      <li key={r.id} className="rounded-xl bg-white/5 px-3 py-2">
                        <p className="text-sm text-white">{r.text}</p>
                        <p className="text-[11px] text-white/45">{timeAgo(r.at)}</p>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
        {reportOpen ? (
          <div
            className="fixed inset-0 z-[100100] grid place-items-center bg-black/80 px-5"
            onClick={() => !reportSubmitting && setReportOpen(false)}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="report-moment-title"
              onClick={(event) => event.stopPropagation()}
              className="max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-4 text-white shadow-2xl"
            >
              <h2 id="report-moment-title" className="text-base font-bold">Report Moment</h2>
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
                  onClick={() => setReportOpen(false)}
                  className="flex-1 rounded-xl border border-zinc-700 px-3 py-2.5 text-sm disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!reportReason || reportSubmitting}
                  onClick={() => void submitMomentReport()}
                  className="flex-1 rounded-xl bg-violet-600 px-3 py-2.5 text-sm font-semibold disabled:opacity-50"
                >
                  {reportSubmitting ? "Submitting…" : "Submit report"}
                </button>
              </div>
            </section>
          </div>
        ) : null}
        {showLocalMomentDemo && demoAdsEnabled === true ? (
          <LocalDemoAd
            placement="moment"
            afterCount={LOCAL_MOMENT_DEMO_INTERVAL}
            onComplete={completeLocalMomentDemo}
          />
        ) : null}
      </div>
    </div>
  );
}

function timeAgo(ts: number) {
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
