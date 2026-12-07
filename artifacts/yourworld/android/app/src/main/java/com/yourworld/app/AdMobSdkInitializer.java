package com.yourworld.app;

import android.app.Activity;
import android.util.Log;

import com.google.android.gms.ads.MobileAds;
import com.google.android.ump.ConsentInformation;

import java.util.ArrayList;
import java.util.List;

/** Initializes the ads SDK once, and only after UMP says ad requests are allowed. */
public final class AdMobSdkInitializer {
    private static final String TAG = "YourWorldAdMob";
    private static boolean initializationStarted;
    private static boolean initialized;
    private static final List<PendingCallback> pendingCallbacks = new ArrayList<>();

    public interface InitializationCallback {
        void onComplete(boolean success);
    }

    private AdMobSdkInitializer() {}

    public static void initializeIfAllowed(
            Activity activity,
            ConsentInformation consent,
            InitializationCallback callback
    ) {
        if (!isActivityUsable(activity) || consent == null || !consent.canRequestAds()) {
            runCallback(activity, callback, false);
            return;
        }

        synchronized (AdMobSdkInitializer.class) {
            if (initialized) {
                runCallback(activity, callback, true);
                return;
            }
            if (callback != null) {
                pendingCallbacks.add(new PendingCallback(activity, callback));
            }
            if (initializationStarted) return;
            initializationStarted = true;
        }

        try {
            MobileAds.initialize(activity, status -> completeInitialization(true));
        } catch (RuntimeException | LinkageError error) {
            Log.w(TAG, "Google Mobile Ads could not be initialized.", error);
            completeInitialization(false);
        }
    }

    private static void completeInitialization(boolean success) {
        List<PendingCallback> callbacks;
        synchronized (AdMobSdkInitializer.class) {
            initialized = success;
            initializationStarted = false;
            callbacks = new ArrayList<>(pendingCallbacks);
            pendingCallbacks.clear();
        }
        for (PendingCallback pending : callbacks) {
            runCallback(pending.activity, pending.callback, success);
        }
    }

    private static void runCallback(
            Activity activity,
            InitializationCallback callback,
            boolean success
    ) {
        if (callback == null) return;
        if (!isActivityUsable(activity)) {
            callback.onComplete(false);
            return;
        }
        activity.runOnUiThread(() -> callback.onComplete(success));
    }

    private static boolean isActivityUsable(Activity activity) {
        return activity != null && !activity.isFinishing() && !activity.isDestroyed();
    }

    private static final class PendingCallback {
        final Activity activity;
        final InitializationCallback callback;

        PendingCallback(Activity activity, InitializationCallback callback) {
            this.activity = activity;
            this.callback = callback;
        }
    }
}
