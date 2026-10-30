package com.yourworld.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.provider.MediaStore;
import android.view.WindowManager;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "PrivacyBridge",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(alias = "videos", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "selectedVisualMedia", strings = { Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED }),
        @Permission(alias = "legacyStorage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class PrivacyBridgePlugin extends Plugin {
    private boolean captureMonitoringEnabled = false;
    private boolean screenshotMonitoringEnabled = false;
    private boolean recordingMonitoringEnabled = false;
    private Api34ScreenCaptureCallback screenCaptureCallback;
    private Activity screenshotActivity;
    private WindowManager recordingWindowManager;
    private ContentObserver legacyScreenshotObserver;
    private long lastScreenshotEventAt = 0L;
    private final Consumer<Integer> screenRecordingCallback = state -> {
        if (captureMonitoringEnabled &&
            state == WindowManager.SCREEN_RECORDING_STATE_VISIBLE) {
            emitCaptureEvent("recording");
        }
    };

    private static final class Api34ScreenCaptureCallback {
        private final Activity.ScreenCaptureCallback callback;

        private Api34ScreenCaptureCallback(PrivacyBridgePlugin plugin) {
            callback = plugin::emitScreenshotCaptured;
        }

        private void register(Activity activity, Executor executor) {
            activity.registerScreenCaptureCallback(executor, callback);
        }

        private void unregister(Activity activity) {
            activity.unregisterScreenCaptureCallback(callback);
        }
    }

    private void emitScreenshotCaptured() {
        emitCaptureEvent("screenshot");
    }

    private void emitCaptureEvent(String kind) {
        if (!captureMonitoringEnabled) return;
        if ("screenshot".equals(kind)) {
            long now = System.currentTimeMillis();
            if (now - lastScreenshotEventAt < 2_500L) return;
            lastScreenshotEventAt = now;
        }
        JSObject event = new JSObject();
        event.put("kind", kind);
        notifyListeners("capture", event);
    }

    private void startLegacyScreenshotMonitoring() {
        if (legacyScreenshotObserver != null || Build.VERSION.SDK_INT >= 34) return;

        ContentResolver resolver = getContext().getContentResolver();
        legacyScreenshotObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange, Uri uri) {
                super.onChange(selfChange, uri);
                if (!captureMonitoringEnabled || uri == null) return;

                String displayName = null;
                String relativePath = null;
                String[] projection = Build.VERSION.SDK_INT >= 29
                    ? new String[] {
                        MediaStore.Images.Media.DISPLAY_NAME,
                        MediaStore.Images.Media.RELATIVE_PATH
                    }
                    : new String[] { MediaStore.Images.Media.DISPLAY_NAME };
                try (Cursor cursor = resolver.query(
                    uri,
                    projection,
                    null,
                    null,
                    null
                )) {
                    if (cursor != null && cursor.moveToFirst()) {
                        int column = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
                        if (column >= 0) displayName = cursor.getString(column);
                        if (Build.VERSION.SDK_INT >= 29) {
                            int pathColumn = cursor.getColumnIndex(
                                MediaStore.Images.Media.RELATIVE_PATH
                            );
                            if (pathColumn >= 0) relativePath = cursor.getString(pathColumn);
                        }
                    }
                } catch (SecurityException | IllegalArgumentException ignored) {
                    // Older Android versions may not grant access to the changed media row.
                }

                String location = (displayName == null ? "" : displayName) + " " +
                    (relativePath == null ? "" : relativePath);
                if (location.toLowerCase(Locale.ROOT).contains("screenshot")) {
                    emitCaptureEvent("screenshot");
                }
            }
        };
        resolver.registerContentObserver(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            true,
            legacyScreenshotObserver
        );
    }

    private void stopCaptureMonitoring() {
        captureMonitoringEnabled = false;
        // Clear ownership BEFORE unregistering. Teardown may run repeatedly
        // during quick chat switches or after Android has removed a callback.
        Activity registeredActivity = screenshotActivity;
        screenshotActivity = null;
        boolean hadScreenshotMonitoring = screenshotMonitoringEnabled;
        screenshotMonitoringEnabled = false;
        if (hadScreenshotMonitoring && Build.VERSION.SDK_INT >= 34 &&
                screenCaptureCallback != null && registeredActivity != null) {
            try {
                screenCaptureCallback.unregister(registeredActivity);
            } catch (RuntimeException error) {
                Log.w("YourWorldPrivacy", "Screenshot callback teardown failed.", error);
            }
        }
        if (legacyScreenshotObserver != null) {
            ContentObserver observer = legacyScreenshotObserver;
            legacyScreenshotObserver = null;
            try {
                getContext().getContentResolver().unregisterContentObserver(
                    observer
                );
            } catch (RuntimeException error) {
                Log.w("YourWorldPrivacy", "Legacy capture observer teardown failed.", error);
            }
        }

        WindowManager registeredWindowManager = recordingWindowManager;
        recordingWindowManager = null;
        boolean hadRecordingMonitoring = recordingMonitoringEnabled;
        recordingMonitoringEnabled = false;
        if (hadRecordingMonitoring && Build.VERSION.SDK_INT >= 35 &&
                registeredWindowManager != null) {
            try {
                registeredWindowManager.removeScreenRecordingCallback(screenRecordingCallback);
            } catch (RuntimeException error) {
                Log.w("YourWorldPrivacy", "Recording callback teardown failed.", error);
            }
        }
    }

    @PluginMethod
    public void requestStartupRuntimePermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.resolve();
            return;
        }

        List<String> aliases = new ArrayList<>();
        aliases.add("camera");
        aliases.add("microphone");
        if (Build.VERSION.SDK_INT >= 34) {
            aliases.add("images");
            aliases.add("videos");
            aliases.add("selectedVisualMedia");
        } else if (Build.VERSION.SDK_INT >= 33) {
            aliases.add("images");
            aliases.add("videos");
        } else {
            aliases.add("legacyStorage");
        }
        if (Build.VERSION.SDK_INT >= 33) {
            aliases.add("notifications");
        }
        requestPermissionForAliases(
            aliases.toArray(new String[0]),
            call,
            "startupRuntimePermissionsResult"
        );
    }

    @PermissionCallback
    private void startupRuntimePermissionsResult(PluginCall call) {
        // Permission denial is a normal result; do not reject the startup call.
        call.resolve();
    }

    @PluginMethod
    public void requestCallMediaPermissions(PluginCall call) {
        String mode = call.getString("mode");
        if (!"audio".equals(mode) && !"video".equals(mode)) {
            call.reject("Call mode must be audio or video.");
            return;
        }

        String[] aliases = "video".equals(mode)
            ? new String[] { "camera", "microphone" }
            : new String[] { "microphone" };
        requestPermissionForAliases(aliases, call, "callMediaPermissionsResult");
    }

    @PermissionCallback
    private void callMediaPermissionsResult(PluginCall call) {
        String mode = call.getString("mode");
        boolean microphoneGranted = getPermissionState("microphone") == PermissionState.GRANTED;
        boolean cameraGranted = !"video".equals(mode)
            || getPermissionState("camera") == PermissionState.GRANTED;

        JSObject result = new JSObject();
        result.put("granted", microphoneGranted && cameraGranted);
        call.resolve(result);
    }

    @PluginMethod
    public void setScreenSecurity(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("The enabled option must be a boolean.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Android chat window is unavailable.");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (activity.isFinishing() || activity.isDestroyed()) {
                    call.reject("Android chat window is unavailable.");
                    return;
                }
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                boolean secureFlagApplied =
                    (activity.getWindow().getAttributes().flags
                        & WindowManager.LayoutParams.FLAG_SECURE) != 0;
                if (secureFlagApplied != enabled) {
                    call.reject("Android did not apply the requested chat capture protection.");
                    return;
                }
                call.resolve();
            } catch (RuntimeException error) {
                Log.w("YourWorldPrivacy", "Chat window security update failed.", error);
                call.reject("Android chat capture protection could not be applied.");
            }
        });
    }

    @PluginMethod
    public void setCaptureMonitoring(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("The enabled option must be a boolean.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android capture window is unavailable.");
            return;
        }
        activity.runOnUiThread(() -> {
            if (!enabled) {
                stopCaptureMonitoring();
                call.resolve();
                return;
            }

            try {
                if (activity.isFinishing() || activity.isDestroyed()) {
                    call.reject("Android capture window is unavailable.");
                    return;
                }
                captureMonitoringEnabled = true;
                Executor mainExecutor = activity::runOnUiThread;

                if (!screenshotMonitoringEnabled) {
                    if (Build.VERSION.SDK_INT >= 34) {
                        if (screenCaptureCallback == null) {
                            screenCaptureCallback = new Api34ScreenCaptureCallback(this);
                        }
                        screenCaptureCallback.register(activity, mainExecutor);
                        screenshotActivity = activity;
                    } else {
                        startLegacyScreenshotMonitoring();
                    }
                    screenshotMonitoringEnabled = true;
                }

                if (Build.VERSION.SDK_INT >= 35 && !recordingMonitoringEnabled) {
                    WindowManager windowManager = activity.getWindowManager();
                    if (windowManager == null) {
                        call.reject("Screen recording monitoring is unavailable.");
                        stopCaptureMonitoring();
                        return;
                    }
                    int initialState = windowManager.addScreenRecordingCallback(
                        mainExecutor,
                        screenRecordingCallback
                    );
                    recordingMonitoringEnabled = true;
                    recordingWindowManager = windowManager;
                    if (initialState == WindowManager.SCREEN_RECORDING_STATE_VISIBLE) {
                        screenRecordingCallback.accept(initialState);
                    }
                }
            } catch (RuntimeException error) {
                stopCaptureMonitoring();
                call.reject("Android capture monitoring could not be started.");
                return;
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            stopCaptureMonitoring();
        } else {
            new Handler(Looper.getMainLooper()).post(this::stopCaptureMonitoring);
        }
        super.handleOnDestroy();
    }
}