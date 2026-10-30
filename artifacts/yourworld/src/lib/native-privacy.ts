import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";
import { useEffect, useLayoutEffect, useState } from "react";

interface PrivacyBridgePlugin {
  setScreenSecurity(options: { enabled: boolean }): Promise<void>;
  setCaptureMonitoring(options: { enabled: boolean }): Promise<void>;
  requestStartupRuntimePermissions(): Promise<void>;
  addListener(
    eventName: "capture",
    listenerFunc: (event: { kind?: unknown }) => void,
  ): Promise<PluginListenerHandle>;
  requestCallMediaPermissions(options: {
    mode: "audio" | "video";
  }): Promise<{ granted: boolean }>;
}

const privacyBridge = registerPlugin<PrivacyBridgePlugin>("PrivacyBridge");
const STARTUP_PERMISSION_REQUESTED_KEY =
  "yourworld:startup-runtime-permissions-requested:v1";
let startupPermissionRequestAttempted = false;
let startupPermissionRequest: Promise<void> | null = null;

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export function shouldHideAndroidChatUntilSecure(
  isAndroid: boolean,
  decisionReady: boolean,
  protectionEnabled: boolean,
  screenSecurityReady: boolean,
) {
  return isAndroid && (!decisionReady || (protectionEnabled && !screenSecurityReady));
}

export function isChatProtectionDecisionReady(
  currentUserId: string | null,
  peerId: string | null,
  conversationId: string | null,
  settingsResolved: boolean,
) {
  return Boolean(currentUserId && peerId && conversationId && settingsResolved);
}

export function requestStartupRuntimePermissionsOnce(): Promise<void> {
  if (typeof window === "undefined" || !isNativeAndroid()) {
    return Promise.resolve();
  }
  if (startupPermissionRequestAttempted) {
    return startupPermissionRequest ?? Promise.resolve();
  }
  try {
    if (window.localStorage.getItem(STARTUP_PERMISSION_REQUESTED_KEY) === "done") {
      startupPermissionRequestAttempted = true;
      return Promise.resolve();
    }
  } catch {
    // Storage is only used to avoid repeating denied prompts on later launches.
  }

  startupPermissionRequestAttempted = true;
  startupPermissionRequest = (async () => {
    try {
      await privacyBridge.requestStartupRuntimePermissions();
      try {
        window.localStorage.setItem(STARTUP_PERMISSION_REQUESTED_KEY, "done");
      } catch {
        // The module-level guard still keeps this to one request per app session.
      }
    } catch (error: unknown) {
      console.warn("[privacy-bridge] Startup permission request failed", error);
    }
  })().finally(() => {
    startupPermissionRequest = null;
  });
  return startupPermissionRequest;
}

export async function requestCallMediaPermissions(
  mode: "audio" | "video",
): Promise<boolean> {
  if (!isNativeAndroid()) return true;
  const result = await privacyBridge.requestCallMediaPermissions({ mode });
  return result.granted === true;
}

export function setScreenSecurity(enabled: boolean): Promise<void> {
  if (!isNativeAndroid()) return Promise.resolve();
  return privacyBridge.setScreenSecurity({ enabled });
}

let screenSecurityQueue: Promise<void> = Promise.resolve();

function queueScreenSecurityUpdate(enabled: boolean) {
  const update = screenSecurityQueue
    .catch(() => {})
    .then(() => setScreenSecurity(enabled));
  screenSecurityQueue = update.catch(() => {});
  return update;
}

/** Old chat teardown must finish before the next chat starts monitoring. */
export function createCaptureMonitoringQueue(apply: (enabled: boolean) => Promise<void>) {
  let queue: Promise<void> = Promise.resolve();
  return (enabled: boolean, isCurrent: () => boolean = () => true) => {
    const update = queue.catch(() => {}).then(() => {
      if (enabled && !isCurrent()) return;
      return apply(enabled);
    });
    queue = update.catch(() => {});
    return update;
  };
}

const queueCaptureMonitoring = createCaptureMonitoringQueue(
  (enabled) => privacyBridge.setCaptureMonitoring({ enabled }),
);

function removeCaptureListener(listener: PluginListenerHandle | null) {
  if (listener) void listener.remove().catch((cause) => {
    console.warn("[privacy-bridge] Capture listener teardown failed", cause);
  });
}

export function listenForAndroidCaptureEvents(
  onCapture: (kind: "screenshot" | "recording") => void,
) {
  if (!isNativeAndroid()) return () => {};

  let disposed = false;
  let listener: PluginListenerHandle | null = null;

  void (async () => {
    try {
      const registeredListener = await privacyBridge.addListener(
        "capture",
        ({ kind }) => {
          if (!disposed && (kind === "screenshot" || kind === "recording")) {
            onCapture(kind);
          }
        },
      );
      if (disposed) {
        await registeredListener.remove();
        return;
      }
      listener = registeredListener;
      await queueCaptureMonitoring(true, () => !disposed);
    } catch (error: unknown) {
      const registeredListener = listener;
      listener = null;
      removeCaptureListener(registeredListener);
      // Cleanup already queued the old stop if this effect was disposed.
      // A late rejection must not enqueue another stop after the new chat starts.
      if (!disposed) void queueCaptureMonitoring(false).catch(() => {});
      console.error("[privacy-bridge] Could not monitor Android screen recording", error);
    }
  })();

  return () => {
    disposed = true;
    const registeredListener = listener;
    listener = null;
    removeCaptureListener(registeredListener);
    void queueCaptureMonitoring(false).catch((error: unknown) => {
      console.error("[privacy-bridge] Could not stop Android capture monitoring", error);
    });
  };
}

const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

export function useAndroidChatSecureFlag(
  enabled: boolean,
  decisionReady: boolean,
  scopeKey: string,
) {
  const [appliedState, setAppliedState] = useState<{
    scopeKey: string;
    enabled: boolean;
    ready: boolean;
  } | null>(null);

  useIsomorphicLayoutEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    setAppliedState(null);

    if (!isNativeAndroid()) {
      setAppliedState({ scopeKey, enabled, ready: true });
      return () => {
        active = false;
      };
    }

    if (!decisionReady) {
      return () => {
        active = false;
        void queueScreenSecurityUpdate(false).catch((error: unknown) => {
          console.error("[privacy-bridge] Could not clear Android chat capture protection", error);
        });
      };
    }

    const syncProtection = () => {
      setAppliedState(null);
      void queueScreenSecurityUpdate(enabled).then(
        () => {
          if (active) {
            retryCount = 0;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = null;
            setAppliedState({ scopeKey, enabled, ready: true });
          }
        },
        (error: unknown) => {
          console.error("[privacy-bridge] Could not update Android chat capture protection", error);
          if (!active || retryTimer) return;
          const delay = Math.min(5_000, 500 * 2 ** retryCount);
          retryCount += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (active) syncProtection();
          }, delay);
        },
      );
    };
    const syncWhenVisible = () => {
      if (document.visibilityState === "visible") syncProtection();
    };

    syncProtection();
    window.addEventListener("focus", syncProtection);
    window.addEventListener("yw-app-resume", syncProtection);
    document.addEventListener("visibilitychange", syncWhenVisible);

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener("focus", syncProtection);
      window.removeEventListener("yw-app-resume", syncProtection);
      document.removeEventListener("visibilitychange", syncWhenVisible);
      void queueScreenSecurityUpdate(false).catch((error: unknown) => {
        console.error("[privacy-bridge] Could not clear Android chat capture protection", error);
      });
    };
  }, [decisionReady, enabled, scopeKey]);

  return (
    appliedState?.scopeKey === scopeKey &&
    appliedState.enabled === enabled &&
    appliedState.ready
  );
}