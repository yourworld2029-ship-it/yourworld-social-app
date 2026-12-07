package com.yourworld.app;

import android.app.Activity;
import android.util.Log;

import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

/** Refreshes UMP consent once each Android process launch; it never requests an ad. */
public final class AdMobConsentManager {
    private static final String TAG = "YourWorldAdMobConsent";
    private static boolean consentUpdateStarted;

    private AdMobConsentManager() {}

    public static synchronized void requestConsentAndInitialize(Activity activity) {
        if (consentUpdateStarted || !isActivityUsable(activity)) return;
        consentUpdateStarted = true;

        try {
            ConsentInformation consent = UserMessagingPlatform.getConsentInformation(activity);
            ConsentRequestParameters parameters =
                    new ConsentRequestParameters.Builder().build();
            consent.requestConsentInfoUpdate(
                    activity,
                    parameters,
                    () -> loadRequiredForm(activity, consent),
                    updateError -> {
                        Log.w(TAG, "Consent information could not be refreshed.");
                        initializeIfPreviouslyAllowed(activity, consent);
                    }
            );
        } catch (RuntimeException | LinkageError error) {
            Log.w(TAG, "Google consent setup is unavailable; no ad request will be made.", error);
        }
    }

    private static void loadRequiredForm(Activity activity, ConsentInformation consent) {
        if (!isActivityUsable(activity)) return;
        try {
            UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                    activity,
                    formError -> {
                        if (formError != null) {
                            Log.w(TAG, "A required consent form could not be shown.");
                        }
                        initializeIfPreviouslyAllowed(activity, consent);
                    }
            );
        } catch (RuntimeException | LinkageError error) {
            Log.w(TAG, "Google consent form is unavailable; no ad request will be made.", error);
            initializeIfPreviouslyAllowed(activity, consent);
        }
    }

    private static void initializeIfPreviouslyAllowed(
            Activity activity,
            ConsentInformation consent
    ) {
        if (!isActivityUsable(activity) || consent == null || !consent.canRequestAds()) return;
        AdMobSdkInitializer.initializeIfAllowed(activity, consent, null);
    }

    private static boolean isActivityUsable(Activity activity) {
        return activity != null && !activity.isFinishing() && !activity.isDestroyed();
    }
}
