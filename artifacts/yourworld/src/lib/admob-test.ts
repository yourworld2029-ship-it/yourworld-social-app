import { Capacitor, registerPlugin } from "@capacitor/core";

type AdMobTestPlugin = {
  showTestInterstitial(): Promise<void>;
  showPrivacyOptions(): Promise<{ required: boolean }>;
};

const AdMobTest = registerPlugin<AdMobTestPlugin>("AdMobTest");

export function canUseAndroidAdMobTest() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("AdMobTest")
  );
}

export async function showAndroidAdMobTestInterstitial() {
  if (!canUseAndroidAdMobTest()) {
    throw new Error("Google test ads are available only in the installed Android app.");
  }
  await AdMobTest.showTestInterstitial();
}

export async function showAndroidAdMobPrivacyOptions() {
  if (!canUseAndroidAdMobTest()) {
    throw new Error("Google privacy options are available only in the installed Android app.");
  }
  return AdMobTest.showPrivacyOptions();
}
