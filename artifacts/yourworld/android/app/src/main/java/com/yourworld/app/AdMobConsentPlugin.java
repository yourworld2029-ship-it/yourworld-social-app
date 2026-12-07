package com.yourworld.app;

import android.app.Activity;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

@CapacitorPlugin(name = "AdMobConsent")
public final class AdMobConsentPlugin extends Plugin {
    private static final String TAG = "YourWorldAdMobConsent";
    private PluginCall activeCall;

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
                ConsentInformation consent =
                        UserMessagingPlatform.getConsentInformation(activity);
                ConsentRequestParameters parameters =
                        new ConsentRequestParameters.Builder().build();
                consent.requestConsentInfoUpdate(
                        activity,
                        parameters,
                        () -> showPrivacyOptionsIfRequired(activity, consent, call),
                        updateError -> finishError(
                                call,
                                "Privacy choices could not be refreshed. Try again later."
                        )
                );
            } catch (RuntimeException | LinkageError error) {
                Log.w(TAG, "Could not refresh privacy options.", error);
                finishError(call, "Privacy choices are unavailable right now.");
            }
        });
    }

    private void showPrivacyOptionsIfRequired(
            Activity activity,
            ConsentInformation consent,
            PluginCall call
    ) {
        if (!isActive(call)) return;
        if (consent.getPrivacyOptionsRequirementStatus()
                != ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
            AdMobSdkInitializer.initializeIfAllowed(activity, consent, null);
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
                            finishError(call, "Privacy choices could not be opened.");
                            return;
                        }
                        AdMobSdkInitializer.initializeIfAllowed(activity, consent, null);
                        JSObject result = new JSObject();
                        result.put("required", true);
                        finishSuccess(call, result);
                    }
            );
        } catch (RuntimeException | LinkageError error) {
            Log.w(TAG, "Could not display the privacy options form.", error);
            finishError(call, "Privacy choices could not be opened.");
        }
    }

    private synchronized boolean begin(PluginCall call) {
        if (activeCall != null) {
            call.reject("A privacy choices form is already open.");
            return false;
        }
        activeCall = call;
        call.setKeepAlive(true);
        return true;
    }

    private synchronized boolean isActive(PluginCall call) {
        return activeCall == call;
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
