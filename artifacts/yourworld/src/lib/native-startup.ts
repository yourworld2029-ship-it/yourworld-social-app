import { Capacitor, registerPlugin } from "@capacitor/core";

const StartupBridge = registerPlugin<{ contentReady(): Promise<void> }>("StartupBridge");
let reported = false;

/** Called only after the existing startup shell has committed to the DOM. */
export function notifyNativeStartupReady() {
  if (reported || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  reported = true;
  void StartupBridge.contentReady().catch((error) => {
    reported = false;
    console.warn("[startup] native first-frame acknowledgement failed", error);
  });
}
