package com.yourworld.app;

import android.app.Activity;
import android.util.Log;

import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

/**
 * Explicit owner-admin test surface only. It uses Google's public demo app/ad
 * IDs, never starts at app launch, and never reports revenue to the wallet.
 */
@CapacitorPlugin(name = "AdMobTest")
public final class AdMobTestPlugin extends Plugin {
    private static final String TAG = "YourWorldAdMobTest";
    private static final String TEST_INTERSTITIAL_ID =
            "ca-app-pub-3940256099942544/1033173712";

    private PluginCall activeCall;
    private boolean mobileAdsInitialized;

    @PluginMethod
    public void showTestInterstitial(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("The Android screen is not available. Return to the app and try again.");
            return;
        }
        if (!begin(call)) return;

        activity.runOnUiThread(() -> {
            try {
                ConsentInformation consent = UserMessagingPlatform.getConsentInformation(activity);
                ConsentRequestParameters params =
                        new ConsentRequestParameters.Builder().build();
                consent.requestConsentInfoUpdate(
                        activity,
                        params,
                        () -> {
                            try {
                                UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                                        activity,
                                        formError -> {
                                            if (formError != null) {
                                                finishError(call, "Consent choices could not be loaded. No ad was requested.");
                                                return;
                                            }
                                            if (!consent.canRequestAds()) {
                                                finishError(call, "Consent is required before requesting this test ad.");
                                                return;
                                            }
                                            initializeAndLoad(activity, call);
                                        }
                                );
                            } catch (RuntimeException error) {
                                Log.w(TAG, "Could not present the test consent form.", error);
                                finishError(call, "Consent choices could not be loaded. No ad was requested.");
                            }
                        },
                        updateError -> finishError(
                                call,
                                "Privacy consent could not be checked. No ad was requested."
                        )
                );
            } catch (RuntimeException error) {
                Log.w(TAG, "Could not begin the test-only consent flow.", error);
                finishError(call, "The test ad could not start. No earning was recorded.");
            }
        });
    }

    @PluginMethod
    public void showPrivacyOptions(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("The Android screen is not available.");
            return;
        }
        if (!begin(call)) return;

        activity.runOnUiThread(() -> {
            try {
                ConsentInformation consent = UserMessagingPlatform.getConsentInformation(activity);
                consent.requestConsentInfoUpdate(
                        activity,
                        new ConsentRequestParameters.Builder().build(),
                        () -> {
                            if (consent.getPrivacyOptionsRequirementStatus()
                                    != ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
                                JSObject result = new JSObject();
                                result.put("required", false);
                                finishSuccess(call, result);
                                return;
                            }
                            try {
                                UserMessagingPlatform.showPrivacyOptionsForm(
                                        activity,
                                        formError -> {
                                            if (formError != null) {
                                                finishError(call, "Privacy options could not be opened.");
                                                return;
                                            }
                                            JSObject result = new JSObject();
                                            result.put("required", true);
                                            finishSuccess(call, result);
                                        }
                                );
                            } catch (RuntimeException error) {
                                Log.w(TAG, "Could not present privacy options.", error);
                                finishError(call, "Privacy options could not be opened.");
                            }
                        },
                        updateError -> finishError(
                                call,
                                "Privacy options status could not be checked."
                        )
                );
            } catch (RuntimeException error) {
                Log.w(TAG, "Could not open privacy options.", error);
                finishError(call, "Privacy options could not be opened.");
            }
        });
    }

    private void initializeAndLoad(Activity activity, PluginCall call) {
        if (mobileAdsInitialized) {
            loadTestInterstitial(activity, call);
            return;
        }
        try {
            MobileAds.initialize(activity, initializationStatus -> {
                mobileAdsInitialized = true;
                activity.runOnUiThread(() -> loadTestInterstitial(activity, call));
            });
        } catch (RuntimeException error) {
            Log.w(TAG, "Google Mobile Ads failed to initialize for a test request.", error);
            finishError(call, "Google test ads could not be initialized.");
        }
    }

    private void loadTestInterstitial(Activity activity, PluginCall call) {
        if (!isActive(call)) return;
        if (!isActivityResumed(activity)) {
            finishError(call, "Return to the open Admin screen before showing a test ad.");
            return;
        }

        try {
            InterstitialAd.load(
                    activity,
                    TEST_INTERSTITIAL_ID,
                    new AdRequest.Builder().build(),
                    new InterstitialAdLoadCallback() {
                    @Override
                    public void onAdLoaded(InterstitialAd ad) {
                        if (!isActive(call)) return;
                        if (!isActivityResumed(activity)) {
                            finishError(call, "The app left the screen. No test ad was shown.");
                            return;
                        }
                        ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                            @Override
                            public void onAdDismissedFullScreenContent() {
                                finishSuccess(call, new JSObject());
                            }

                            @Override
                            public void onAdFailedToShowFullScreenContent(AdError error) {
                                Log.w(TAG, "The Google demo interstitial could not be shown: "
                                        + error.getCode());
                                finishError(call, "The test ad could not be shown.");
                            }
                        });
                        try {
                            ad.show(activity);
                        } catch (RuntimeException error) {
                            Log.w(TAG, "The Google demo interstitial failed to open.", error);
                            finishError(call, "The test ad could not be shown.");
                        }
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        Log.i(TAG, "Google demo ad unavailable; error code: " + error.getCode());
                        finishError(call, "Google's test ad is unavailable right now. No earning was recorded.");
                    }
                    }
            );
        } catch (RuntimeException error) {
            Log.w(TAG, "Google test ad request failed.", error);
            finishError(call, "Google's test ad is unavailable right now. No earning was recorded.");
        }
    }

    private synchronized boolean begin(PluginCall call) {
        if (activeCall != null) {
            call.reject("A consent or test-ad screen is already open.");
            return false;
        }
        activeCall = call;
        call.setKeepAlive(true);
        return true;
    }

    private synchronized boolean isActive(PluginCall call) {
        return activeCall == call;
    }

    private static boolean isActivityResumed(Activity activity) {
        return activity != null
                && !activity.isFinishing()
                && !activity.isDestroyed()
                && activity instanceof LifecycleOwner
                && ((LifecycleOwner) activity).getLifecycle().getCurrentState()
                        .isAtLeast(Lifecycle.State.RESUMED);
    }

    private void finishSuccess(PluginCall call, JSObject result) {
        if (!finish(call)) return;
        call.resolve(result);
    }

    private void finishError(PluginCall call, String message) {
        if (!finish(call)) return;
        call.reject(message);
    }

    private synchronized boolean finish(PluginCall call) {
        if (activeCall != call) return false;
        activeCall = null;
        call.setKeepAlive(false);
        return true;
    }
}
