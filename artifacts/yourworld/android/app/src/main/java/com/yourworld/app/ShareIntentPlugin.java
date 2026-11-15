package com.yourworld.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ShortcutInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.annotation.Nullable;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {
    private static final String PREFS_NAME = "yourworld_incoming_share";
    private static final String PENDING_SHARE_KEY = "pending_share";
    private static final String SHARE_CATEGORY = "com.yourworld.app.SHARE_TARGET_CHAT";
    private static final String SHORTCUT_PREFIX = "yw_chat_";
    private static final String THREAD_ID_EXTRA = "yw_share_thread_id";
    private static final long RESERVED_CACHE_BYTES = 32L * 1024L * 1024L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        captureIncomingShare(intent);
    }

    @PluginMethod
    public void getPendingShare(PluginCall call) {
        String stored = getPreferences().getString(PENDING_SHARE_KEY, null);
        JSObject result = new JSObject();
        if (stored == null) {
            result.put("share", (Object) null);
            call.resolve(result);
            return;
        }
        try {
            result.put("share", new JSObject(stored));
            call.resolve(result);
        } catch (JSONException error) {
            getPreferences().edit().remove(PENDING_SHARE_KEY).apply();
            call.reject("The pending shared content could not be read.", error);
        }
    }

    @PluginMethod
    public void clearPendingShare(PluginCall call) {
        String shareId = call.getString("shareId", "");
        String stored = getPreferences().getString(PENDING_SHARE_KEY, null);
        if (stored != null) {
            try {
                if (shareId.equals(new JSONObject(stored).optString("id"))) {
                    getPreferences().edit().remove(PENDING_SHARE_KEY).apply();
                }
            } catch (JSONException error) {
                getPreferences().edit().remove(PENDING_SHARE_KEY).apply();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void deleteSharedFiles(PluginCall call) {
        String shareId = call.getString("shareId", "");
        if (!isUuid(shareId)) {
            call.reject("Invalid shared-content identifier.");
            return;
        }
        JSArray ids = call.getArray("mediaIds");
        File shareDirectory = new File(getContext().getCacheDir(), "incoming-share/" + shareId);
        if (ids != null) {
            for (int index = 0; index < ids.length(); index++) {
                String id = ids.optString(index, "");
                if (!isUuid(id)) continue;
                File[] matches = shareDirectory.listFiles((directory, name) ->
                    name.startsWith(id + ".")
                );
                if (matches != null) {
                    for (File file : matches) {
                        // Only delete files created inside this share's cache directory.
                        if (file.getParentFile() != null && file.getParentFile().equals(shareDirectory)) {
                            //noinspection ResultOfMethodCallIgnored
                            file.delete();
                        }
                    }
                }
            }
        }
        File[] remaining = shareDirectory.listFiles();
        if (remaining == null || remaining.length == 0) {
            //noinspection ResultOfMethodCallIgnored
            shareDirectory.delete();
        }
        call.resolve();
    }

    @PluginMethod
    public void setDirectShareShortcuts(PluginCall call) {
        JSArray requested = call.getArray("shortcuts");
        List<ShortcutInfoCompat> shortcuts = new ArrayList<>();
        if (requested != null) {
            int count = Math.min(
                Math.min(4, ShortcutManagerCompat.getMaxShortcutCountPerActivity(getContext())),
                requested.length()
            );
            for (int index = 0; index < count; index++) {
                JSONObject row = requested.optJSONObject(index);
                if (row == null) continue;
                String threadId = row.optString("threadId", "");
                if (!isThreadId(threadId)) continue;
                String name = trimTo(row.optString("name", "Chat"), 48);
                String avatarUrl = row.optString("avatarUrl", "");
                String shortcutId = SHORTCUT_PREFIX + threadId.replace("-", "");
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setClass(getContext(), MainActivity.class);
                shareIntent.setType("*/*");
                shareIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                shareIntent.putExtra(THREAD_ID_EXTRA, threadId);
                ShortcutInfoCompat shortcut = new ShortcutInfoCompat.Builder(getContext(), shortcutId)
                    .setShortLabel(name)
                    .setLongLabel(name + " — Chat")
                    .setIntent(shareIntent)
                    .setCategories(Collections.singleton(SHARE_CATEGORY))
                    .setLongLived(true)
                    .setIcon(IconCompat.createWithResource(getContext(), R.mipmap.ic_launcher))
                    .build();
                shortcuts.add(shortcut);
                // Avatar icons are replaced below on a background thread to keep
                // the chat list responsive while network images load.
                shortcutExtras.put(shortcutId, new ShortcutAvatar(threadId, name, avatarUrl, shareIntent));
            }
        }

        EXECUTOR.execute(() -> {
            try {
                List<ShortcutInfoCompat> resolved = new ArrayList<>();
                for (ShortcutInfoCompat shortcut : shortcuts) {
                    ShortcutAvatar avatar = shortcutExtras.get(shortcut.getId());
                    if (avatar == null) continue;
                    Bitmap bitmap = createContactIcon(avatar.avatarUrl);
                    resolved.add(new ShortcutInfoCompat.Builder(getContext(), shortcut.getId())
                        .setShortLabel(avatar.name)
                        .setLongLabel(avatar.name + " — Chat")
                        .setIntent(avatar.intent)
                        .setCategories(Collections.singleton(SHARE_CATEGORY))
                        .setLongLived(true)
                        .setIcon(bitmap != null
                            ? IconCompat.createWithBitmap(bitmap)
                            : IconCompat.createWithResource(getContext(), R.mipmap.ic_launcher))
                        .build());
                }
                shortcutExtras.clear();

                List<ShortcutInfoCompat> combined = new ArrayList<>();
                for (ShortcutInfoCompat existing : ShortcutManagerCompat.getDynamicShortcuts(getContext())) {
                    if (!existing.getId().startsWith(SHORTCUT_PREFIX)) combined.add(existing);
                }
                int maxShortcuts = ShortcutManagerCompat.getMaxShortcutCountPerActivity(getContext());
                while (combined.size() + resolved.size() > maxShortcuts && !combined.isEmpty()) {
                    combined.remove(combined.size() - 1);
                }
                combined.addAll(resolved);
                ShortcutManagerCompat.setDynamicShortcuts(getContext(), combined);
                if (call.isKeptAlive()) call.resolve();
                else getActivity().runOnUiThread(call::resolve);
            } catch (Exception error) {
                shortcutExtras.clear();
                getActivity().runOnUiThread(() -> call.reject("Could not update chat sharing shortcuts.", error));
            }
        });
    }

    private final java.util.Map<String, ShortcutAvatar> shortcutExtras =
        new java.util.concurrent.ConcurrentHashMap<>();

    private void captureIncomingShare(@Nullable Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;

        String shareId = UUID.randomUUID().toString();
        String text = readSharedText(intent);
        String targetThreadId = intent.getStringExtra(THREAD_ID_EXTRA);
        if (!isThreadId(targetThreadId)) targetThreadId = null;
        ArrayList<Uri> streams = collectSharedUris(intent);
        if ((text == null || text.isEmpty()) && streams.isEmpty()) return;

        final String target = targetThreadId;
        JSONObject preparing = new JSONObject();
        try {
            preparing.put("id", shareId);
            preparing.put("text", text == null ? "" : text);
            preparing.put("targetThreadId", target == null ? JSONObject.NULL : target);
            preparing.put("media", new JSONArray());
            preparing.put("preparing", true);
            getPreferences().edit().putString(PENDING_SHARE_KEY, preparing.toString()).apply();
        } catch (JSONException ignored) {
            return;
        }

        Intent retainedIntent = new Intent(intent);
        EXECUTOR.execute(() -> prepareSharePayload(shareId, text, target, streams, retainedIntent));
    }

    private void prepareSharePayload(
        String shareId,
        @Nullable String text,
        @Nullable String targetThreadId,
        ArrayList<Uri> streams,
        Intent retainedIntent
    ) {
        JSONArray media = new JSONArray();
        ArrayList<String> mediaIds = new ArrayList<>();
        String firstFailure = null;
        for (Uri uri : streams) {
            try {
                JSONObject item = copySharedUri(shareId, uri, retainedIntent.getType());
                media.put(item);
                mediaIds.add(item.optString("id"));
            } catch (Exception error) {
                if (firstFailure == null) firstFailure = "Some shared media could not be opened.";
            }
        }

        JSONObject payload = new JSONObject();
        try {
            payload.put("id", shareId);
            payload.put("text", text == null ? "" : text);
            payload.put("targetThreadId", targetThreadId == null ? JSONObject.NULL : targetThreadId);
            payload.put("media", media);
            payload.put("preparing", false);
            if (firstFailure != null) payload.put("mediaError", firstFailure);
        } catch (JSONException ignored) {
            return;
        }

        String current = getPreferences().getString(PENDING_SHARE_KEY, null);
        if (current != null) {
            try {
                if (!shareId.equals(new JSONObject(current).optString("id"))) {
                    deleteShareDirectory(shareId);
                    return;
                }
            } catch (JSONException ignored) {
                deleteShareDirectory(shareId);
                return;
            }
        }
        getPreferences().edit().putString(PENDING_SHARE_KEY, payload.toString()).apply();
        getActivity().runOnUiThread(() -> {
            JSObject event = new JSObject();
            try {
                event.put("share", new JSObject(payload.toString()));
                notifyListeners("shareReceived", event, true);
            } catch (JSONException error) {
                android.util.Log.w("ShareIntent", "Could not publish incoming share payload.", error);
            }
        });
    }

    private JSONObject copySharedUri(String shareId, Uri uri, @Nullable String fallbackMimeType) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String mimeType = resolver.getType(uri);
        if (mimeType == null || mimeType.trim().isEmpty()) mimeType = fallbackMimeType;
        String displayName = queryDisplayName(resolver, uri);
        String extension = extensionFor(mimeType, displayName);
        String mediaId = UUID.randomUUID().toString();
        File directory = new File(getContext().getCacheDir(), "incoming-share/" + shareId);
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IllegalStateException("Could not prepare temporary shared-media storage.");
        }
        File outputFile = new File(directory, mediaId + "." + extension);
        long totalBytes = 0;
        try (InputStream input = resolver.openInputStream(uri);
             FileOutputStream output = new FileOutputStream(outputFile)) {
            if (input == null) throw new IllegalStateException("Shared media is unavailable.");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                long available = new StatFs(getContext().getCacheDir().getAbsolutePath()).getAvailableBytes();
                if (available < read + RESERVED_CACHE_BYTES) {
                    throw new IllegalStateException("There is not enough free space to receive this file.");
                }
                output.write(buffer, 0, read);
                totalBytes += read;
            }
            output.flush();
        } catch (Exception error) {
            //noinspection ResultOfMethodCallIgnored
            outputFile.delete();
            throw error;
        }

        JSONObject item = new JSONObject();
        item.put("id", mediaId);
        item.put("uri", Uri.fromFile(outputFile).toString());
        item.put("fileName", displayName == null ? "Shared file." + extension : displayName);
        item.put("mimeType", mimeType == null ? "application/octet-stream" : mimeType);
        item.put("size", totalBytes);
        return item;
    }

    private ArrayList<Uri> collectSharedUris(Intent intent) {
        ArrayList<Uri> uris = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Uri> multiple;
                if (Build.VERSION.SDK_INT >= 33) {
                    multiple = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
                } else {
                    //noinspection deprecation
                    multiple = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                }
                if (multiple != null) {
                    for (Uri uri : multiple) addUri(uris, seen, uri);
                }
            } else {
                Object stream;
                try {
                    stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                } catch (Exception ignored) {
                    stream = null;
                }
                if (stream instanceof Uri) addUri(uris, seen, (Uri) stream);
            }
        } catch (Exception ignored) {
            // Some senders only populate ClipData; it is read below.
        }

        ClipData clipData = intent.getClipData();
        if (clipData != null) {
            for (int index = 0; index < clipData.getItemCount(); index++) {
                addUri(uris, seen, clipData.getItemAt(index).getUri());
            }
        }
        return uris;
    }

    private void addUri(ArrayList<Uri> uris, Set<String> seen, @Nullable Uri uri) {
        if (uri == null || uris.size() >= 20) return;
        String value = uri.toString();
        if (seen.add(value)) uris.add(uri);
    }

    @Nullable
    private String readSharedText(Intent intent) {
        try {
            CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (value == null) return null;
            String text = value.toString().trim();
            if (text.length() > 20_000) text = text.substring(0, 20_000);
            return text.isEmpty() ? null : text;
        } catch (Exception ignored) {
            return null;
        }
    }

    @Nullable
    private String queryDisplayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {
            // Use the MIME-derived extension and generated filename.
        }
        return null;
    }

    private String extensionFor(@Nullable String mimeType, @Nullable String name) {
        if (mimeType != null) {
            String extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
            if (extension != null && extension.matches("[A-Za-z0-9]{1,8}")) {
                return extension.toLowerCase();
            }
        }
        if (name != null) {
            int dot = name.lastIndexOf('.');
            if (dot >= 0 && dot < name.length() - 1) {
                String extension = name.substring(dot + 1);
                if (extension.matches("[A-Za-z0-9]{1,8}")) return extension.toLowerCase();
            }
        }
        return "bin";
    }

    private Bitmap createContactIcon(String avatarUrl) {
        Bitmap avatar = downloadAvatar(avatarUrl);
        int size = 192;
        Bitmap result = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(result);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setColor(android.graphics.Color.rgb(202, 34, 146));
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
        if (avatar != null) {
            float padding = 10f;
            RectF circle = new RectF(padding, padding, size - padding, size - padding);
            Path clip = new Path();
            clip.addCircle(size / 2f, size / 2f, (size - padding * 2f) / 2f, Path.Direction.CW);
            canvas.save();
            canvas.clipPath(clip);
            Rect source = new Rect(0, 0, avatar.getWidth(), avatar.getHeight());
            canvas.drawBitmap(avatar, source, circle, paint);
            canvas.restore();
            avatar.recycle();
        } else {
            Drawable fallback = getContext().getDrawable(R.mipmap.ic_launcher);
            if (fallback != null) {
                int inset = 34;
                fallback.setBounds(inset, inset, size - inset, size - inset);
                fallback.draw(canvas);
            }
        }

        // Add a small app-mark badge at the lower edge of every contact avatar.
        paint.setColor(android.graphics.Color.WHITE);
        canvas.drawCircle(size * 0.78f, size * 0.78f, size * 0.2f, paint);
        Drawable badge = getContext().getDrawable(R.mipmap.ic_launcher);
        if (badge != null) {
            int badgeSize = 56;
            int centerX = Math.round(size * 0.78f);
            int centerY = Math.round(size * 0.78f);
            badge.setBounds(centerX - badgeSize / 2, centerY - badgeSize / 2, centerX + badgeSize / 2, centerY + badgeSize / 2);
            badge.draw(canvas);
        }
        return result;
    }

    @Nullable
    private Bitmap downloadAvatar(String avatarUrl) {
        if (avatarUrl == null || !avatarUrl.startsWith("https://")) return null;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(avatarUrl).openConnection();
            connection.setConnectTimeout(2500);
            connection.setReadTimeout(2500);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("Accept", "image/*");
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            int length = connection.getContentLength();
            if (length > 2 * 1024 * 1024) return null;
            try (InputStream input = connection.getInputStream()) {
                return BitmapFactory.decodeStream(input);
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private SharedPreferences getPreferences() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private void deleteShareDirectory(String shareId) {
        File directory = new File(getContext().getCacheDir(), "incoming-share/" + shareId);
        File[] files = directory.listFiles();
        if (files != null) {
            for (File file : files) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
        //noinspection ResultOfMethodCallIgnored
        directory.delete();
    }

    private static boolean isUuid(@Nullable String value) {
        return value != null && value.matches(
            "(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
        );
    }

    private static boolean isThreadId(@Nullable String value) {
        return value != null && value.matches(
            "(?i)dm_[0-9a-f-]{36}_[0-9a-f-]{36}"
        );
    }

    private static String trimTo(String value, int maxLength) {
        String clean = value == null ? "" : value.trim();
        if (clean.isEmpty()) clean = "Chat";
        return clean.length() <= maxLength ? clean : clean.substring(0, maxLength);
    }

    private static final class ShortcutAvatar {
        final String threadId;
        final String name;
        final String avatarUrl;
        final Intent intent;

        ShortcutAvatar(String threadId, String name, String avatarUrl, Intent intent) {
            this.threadId = threadId;
            this.name = name;
            this.avatarUrl = avatarUrl;
            this.intent = intent;
        }
    }
}
