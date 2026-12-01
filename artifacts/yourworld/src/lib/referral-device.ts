import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";

type DeviceFingerprintPlugin = {
  getFingerprint(): Promise<{ fingerprint?: string }>;
};

const nativeDeviceFingerprint =
  registerPlugin("DeviceFingerprint") as unknown as DeviceFingerprintPlugin;
const IOS_REFERRAL_DEVICE_KEY = "yourworld.referral-device-token.v1";

function randomDeviceToken(): string {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("Secure device token generation is unavailable.");
  }

  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getReferralDeviceFingerprint(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;

  if (Capacitor.getPlatform() === "android") {
    const { fingerprint } = await nativeDeviceFingerprint.getFingerprint();
    if (!fingerprint || !/^[0-9a-f]{64}$/.test(fingerprint)) {
      throw new Error("A stable Android device token is unavailable.");
    }
    return fingerprint;
  }

  if (Capacitor.getPlatform() === "ios") {
    const { value } = await Preferences.get({ key: IOS_REFERRAL_DEVICE_KEY });
    if (value && /^[0-9a-f]{64}$/.test(value)) return value;

    const valueToStore = randomDeviceToken();
    await Preferences.set({ key: IOS_REFERRAL_DEVICE_KEY, value: valueToStore });
    return valueToStore;
  }

  return null;
}
