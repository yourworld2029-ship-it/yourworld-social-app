import { Capacitor, registerPlugin } from "@capacitor/core";

type AdMobConsentPlugin = {
  showPrivacyOptions(): Promise<{ required: boolean }>;
};

const AdMobConsent = registerPlugin<AdMobConsentPlugin>("AdMobConsent");

export function canManageAndroidAdPrivacy() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("AdMobConsent")
  );
}

export async function showAndroidAdPrivacyOptions() {
  if (!canManageAndroidAdPrivacy()) {
    throw new Error("Google ad privacy choices are available only in the Android app.");
  }
  return AdMobConsent.showPrivacyOptions();
}
