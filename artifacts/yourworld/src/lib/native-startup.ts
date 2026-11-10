import { Capacitor, registerPlugin } from "@capacitor/core";
import { isNativeStartupContentReady } from "./native-startup-readiness";

const StartupBridge = registerPlugin<{ contentReady(): Promise<void> }>("StartupBridge");
let reported = false;
let watching = false;

/** Keep the native logo until the local app shell commits; feed data remains server-validated. */
export function notifyNativeStartupReady() {
  if (reported || watching || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  watching = true;
  const observer = new MutationObserver(checkContent);
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  function stopWatching() {
    observer.disconnect();
    clearTimeout(watchdog);
    window.removeEventListener("pagehide", stopWatching);
    watching = false;
  }
  function checkContent() {
    if (!isNativeStartupContentReady(window.location.pathname, (selector) =>
      document.querySelector(selector) !== null,
    )) return;
    stopWatching();
    reported = true;
    void StartupBridge.contentReady().catch((error) => {
      reported = false;
      console.warn("[startup] native first-frame acknowledgement failed", error);
    });
  }
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-native-feed-ready"],
  });
  // Match Android's existing failure watchdog; never retain an observer forever.
  watchdog = setTimeout(stopWatching, 8000);
  window.addEventListener("pagehide", stopWatching, { once: true });
  checkContent();
}
