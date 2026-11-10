import { useCallback, useRef, type PointerEvent, type ReactNode } from "react";
import {
  clampZoomOffset,
  nextChatMediaZoomScale,
  pinchZoomScale,
} from "@/lib/chat-media-gestures";

type ZoomTransform = { scale: number; x: number; y: number };
type ZoomPoint = { x: number; y: number };

function pointDistance(a: ZoomPoint, b: ZoomPoint) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pointCenter(a: ZoomPoint, b: ZoomPoint): ZoomPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function ChatMediaZoomSurface({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef<ZoomTransform>({ scale: 1, x: 0, y: 0 });
  const pointersRef = useRef(new Map<number, ZoomPoint>());
  const gestureRef = useRef<
    | {
        kind: "pinch";
        distance: number;
        scale: number;
        x: number;
        y: number;
        center: ZoomPoint;
      }
    | { kind: "pan"; pointerId: number; x: number; y: number; startX: number; startY: number }
    | null
  >(null);

  const applyTransform = useCallback((next: ZoomTransform) => {
    const surface = surfaceRef.current;
    const content = surface?.querySelector<HTMLElement>("[data-chat-zoom-content]");
    if (!surface || !content) return;
    const media = content.querySelector<HTMLElement>("canvas, img, video") ?? content;
    const bounded = {
      scale: next.scale,
      x: clampZoomOffset(next.x, surface.clientWidth, media.offsetWidth || surface.clientWidth, next.scale),
      y: clampZoomOffset(next.y, surface.clientHeight, media.offsetHeight || surface.clientHeight, next.scale),
    };
    transformRef.current = bounded;
    content.style.transform = `translate3d(${bounded.x}px, ${bounded.y}px, 0) scale(${bounded.scale})`;
  }, []);

  const updatePointer = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof Element && target.closest("button, input")) return;
    updatePointer(event);
    const pointers = [...pointersRef.current.values()];
    const current = transformRef.current;
    if (pointers.length >= 2) {
      const [first, second] = pointers;
      gestureRef.current = {
        kind: "pinch",
        distance: pointDistance(first, second),
        scale: current.scale,
        x: current.x,
        y: current.y,
        center: pointCenter(first, second),
      };
      for (const pointerId of pointersRef.current.keys()) {
        try {
          event.currentTarget.setPointerCapture(pointerId);
        } catch {
          // Pointer capture can be unavailable when a platform media control owns the gesture.
        }
      }
    } else if (current.scale > 1.05) {
      gestureRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        x: current.x,
        y: current.y,
        startX: event.clientX,
        startY: event.clientY,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Keep drag-to-pan usable when pointer capture is not supported.
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    updatePointer(event);
    const gesture = gestureRef.current;
    const pointers = [...pointersRef.current.values()];
    if (gesture?.kind === "pinch" && pointers.length >= 2) {
      const [first, second] = pointers;
      const center = pointCenter(first, second);
      applyTransform({
        scale: pinchZoomScale(gesture.scale, gesture.distance, pointDistance(first, second)),
        x: gesture.x + center.x - gesture.center.x,
        y: gesture.y + center.y - gesture.center.y,
      });
      event.preventDefault();
      return;
    }
    if (gesture?.kind === "pan" && gesture.pointerId === event.pointerId) {
      applyTransform({
        scale: transformRef.current.scale,
        x: gesture.x + event.clientX - gesture.startX,
        y: gesture.y + event.clientY - gesture.startY,
      });
      event.preventDefault();
    }
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    const remaining = [...pointersRef.current.entries()];
    if (transformRef.current.scale <= 1.05) applyTransform({ scale: 1, x: 0, y: 0 });
    if (remaining.length === 1 && transformRef.current.scale > 1.05) {
      const [pointerId, point] = remaining[0];
      gestureRef.current = {
        kind: "pan",
        pointerId,
        x: transformRef.current.x,
        y: transformRef.current.y,
        startX: point.x,
        startY: point.y,
      };
    } else {
      gestureRef.current = null;
    }
  };

  const toggleDoubleClickZoom = () => {
    applyTransform({
      scale: nextChatMediaZoomScale(transformRef.current.scale),
      x: 0,
      y: 0,
    });
  };

  return (
    <div
      ref={surfaceRef}
      data-testid="chat-media-zoom-surface"
      className={`flex min-h-0 min-w-0 items-center justify-center overflow-hidden ${className}`}
      style={{ touchAction: "none" }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onDoubleClick={(event) => {
        event.stopPropagation();
        toggleDoubleClickZoom();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        data-chat-zoom-content
        className="flex h-full w-full items-center justify-center"
        style={{ transform: "translate3d(0, 0, 0) scale(1)", transformOrigin: "center center" }}
      >
        {children}
      </div>
    </div>
  );
}
