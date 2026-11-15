package com.yourworld.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.annotation.Nullable;
import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.effect.Presentation;
import androidx.media3.muxer.Mp4Muxer;
import androidx.media3.muxer.Muxer;
import androidx.media3.muxer.MuxerException;
import androidx.media3.transformer.AudioEncoderSettings;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.DefaultMuxer;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.Locale;
import java.util.Collections;

@CapacitorPlugin(
        name = "VideoOptimizer",
        permissions = {
                @Permission(
                        alias = "videos",
                        strings = {Manifest.permission.READ_MEDIA_VIDEO}
                ),
                @Permission(
                        alias = "legacyStorage",
                        strings = {Manifest.permission.READ_EXTERNAL_STORAGE}
                )
        }
)
public class VideoOptimizerPlugin extends Plugin {
    private static final int MAX_SHORT_SIDE = 1080;
    private static final int CHAT_MAX_SHORT_SIDE = 1080;
    private static final int MP4_FRONT_METADATA_RESERVE_BYTES = 8 * 1024 * 1024;
    private static final int LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES = 1_000_000;
    private static final int LONG_VIDEO_LOW_RES_METADATA_RESERVE_PER_FRAME_BYTES = 48;
    private static final int LONG_VIDEO_REFERENCE_FRAME_RATE = 60;
    private static final long MIN_LARGE_OUTPUT_BYTES = 200_000_000L;
    private static final long MAX_LARGE_OUTPUT_BYTES = 300_000_000L;
    private static final long MAX_INPUT_BYTES = 2_000_000_000L;
    static final long MAX_LONG_VIDEO_OUTPUT_BYTES = MAX_INPUT_BYTES;
    private static final long MIN_FREE_STORAGE_BYTES = 400_000_000L;
    private static final String LONG_VIDEO_SIZE_LIMIT_MESSAGE =
            "This video is larger than 2 GB. Please select a video under 2 GB.";
    private static final String LOW_STORAGE_MESSAGE =
            "Please free up device storage and try again.";
    private static final long REEL_MAX_INPUT_BYTES = 500_000_000L;
    private static final long MOMENT_MAX_INPUT_BYTES = 300_000_000L;
    private static final long CHAT_MAX_INPUT_BYTES = 100_000_000L;
    private static final long VERIFICATION_MAX_INPUT_BYTES = 200_000_000L;
    private static final long MOMENT_MAX_OUTPUT_BYTES = 300_000_000L;
    private static final long CHAT_MAX_OUTPUT_BYTES = 100_000_000L;
    private static final long VERIFICATION_MAX_OUTPUT_BYTES = 25_000_000L;
    private static final long SMALL_SOURCE_COMPRESSION_FALLBACK_BYTES = 40_000_000L;
    private static final long MIN_LONG_VIDEO_DURATION_MS = 90_000L;
    private static final String LONG_VIDEO_MIN_DURATION_MESSAGE =
            "Long videos must be at least 90 seconds.";
    private static final int MIN_VIDEO_BITRATE = 150_000;
    private static final int MIN_REEL_VIDEO_BITRATE = 150_000;
    private static final int MIN_LONG_VIDEO_TRACK_BITRATE = 64_000;
    private static final int MIN_LONG_VIDEO_720P_BITRATE = 1_200_000;
    private static final int MIN_LONG_VIDEO_1080P_BITRATE = 1_800_000;
    static final int LONG_VIDEO_QUALITY_TARGET_BITRATE = 2_400_000;
    static final int LONG_VIDEO_HEVC_TARGET_BITRATE = 1_800_000;
    private static final int COMPACT_AUDIO_BITRATE = 128_000;
    private static final int REEL_AUDIO_BITRATE = 96_000;
    private static final int MOMENT_AUDIO_BITRATE = 96_000;
    private static final int CHAT_AUDIO_BITRATE = 96_000;
    private static final int MIN_COMPACT_VIDEO_BITRATE = 300_000;
    private static final int MAX_CHAT_VIDEO_BITRATE = 4_000_000;
    private static final int CHAT_1080P_MAX_VIDEO_BITRATE = 2_500_000;
    private static final int MOMENT_1080P_HEVC_MAX_BITRATE = 1_800_000;
    private static final int MOMENT_1080P_H264_MAX_BITRATE = 2_000_000;
    private static final int MOMENT_720P_HEVC_MAX_BITRATE = 1_200_000;
    private static final int MOMENT_720P_H264_MAX_BITRATE = 1_400_000;
    private static final int MOMENT_LOW_RES_HEVC_MAX_BITRATE = 750_000;
    private static final int MOMENT_LOW_RES_H264_MAX_BITRATE = 900_000;
    private static final int MAX_VERIFICATION_VIDEO_BITRATE = 3_600_000;
    private static final int MIN_VERIFICATION_1080P_BITRATE = 1_200_000;
    private static final int REEL_1080P_HEVC_MAX_BITRATE = 1_900_000;
    private static final int REEL_1080P_H264_MAX_BITRATE = 2_600_000;
    private static final int REEL_1080P_HEVC_MIN_BITRATE = 1_500_000;
    private static final int REEL_1080P_H264_MIN_BITRATE = 2_200_000;
    private static final int REEL_720P_MAX_BITRATE = 1_400_000;
    private static final int REEL_720P_MIN_BITRATE = 1_100_000;
    private static final int TRANSFER_CHUNK_MAX_BYTES = 1_048_576;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object transferLock = new Object();
    private PluginCall activeCall;
    private Transformer activeTransformer;
    private File activeOutput;
    private File activeInputFile;
    private File stagedTransferFile;
    private String stagedTransferId;
    private String stagedTransferContentType;
    private String stagedTransferProfile;
    private String activeInputContentType;
    private long stagedTransferExpectedBytes;
    private long stagedTransferReceivedBytes;
    private String activeProfile = "reel";
    private int activeLongVideoSourceShortSide;
    private long activeLongVideoDurationMs;
    private String activeLongVideoMimeType;
    private boolean activeLongVideoBitrateRetryUsed;
    private int activeLongVideoCurrentTargetBitrate;
    private int activeReelSourceShortSide;
    private long activeReelOutputBudgetBytes;
    private String activeReelMimeType = MimeTypes.VIDEO_H264;
    private String activeMomentMimeType = MimeTypes.VIDEO_H264;
    private long activeMomentOutputBudgetBytes;
    private int activeMomentMinimumVideoBitrate = 100_000;
    private boolean fallbackInProgress;
    private boolean activeLongVideoFlow;
    private boolean activeLongVideoCompatibilityRetryUsed;
    private boolean activeStorageFallback;
    private boolean activeReelCompatibilityMode;
    private boolean activeReelCompatibilityRetryUsed;
    private boolean activeReelSizeRetryUsed;
    private int activeReelBitrateCeiling;
    private boolean activeMomentCompatibilityRetryUsed;
    private boolean activeMomentSizeRetryUsed;
    private int activeMomentBitrateCeiling;
    private boolean activeCompressionFallback;
    private final ProgressHolder progressHolder = new ProgressHolder();
    private final Runnable progressPoll = new Runnable() {
        @Override
        public void run() {
            Transformer current = activeTransformer;
            if (current == null) return;
            int state = current.getProgress(progressHolder);
            if (state == Transformer.PROGRESS_STATE_AVAILABLE) {
                notifyProgress(Math.min(99, progressHolder.progress));
            }
            if (activeTransformer != null) {
                mainHandler.postDelayed(this, 500);
            }
        }
    };

    @PluginMethod
    public void pickAndOptimize(PluginCall call) {
        if (activeCall != null) {
            call.reject("Another video is already being prepared.");
            return;
        }
        activeCall = call;
        fallbackInProgress = false;
        activeStorageFallback = false;
        activeCompressionFallback = false;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeLongVideoFlow = Boolean.TRUE.equals(call.getBoolean("longVideo"));
        activeProfile = activeLongVideoFlow
                ? "longVideo"
                : normalizedProfile(call.getString("profile"));
        String permissionAlias = videoPermissionAlias();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                getPermissionState(permissionAlias) == PermissionState.GRANTED) {
            openVideoPicker(call);
            return;
        }
        requestPermissionForAlias(
                permissionAlias,
                call,
                "videoLibraryPermissionResult"
        );
    }

    @PermissionCallback
    private void videoLibraryPermissionResult(PluginCall call) {
        if (call == null || activeCall != call) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                getPermissionState(videoPermissionAlias()) != PermissionState.GRANTED) {
            failOptimization(call, "Video library access was not granted.", null);
            return;
        }
        openVideoPicker(call);
    }

    private String videoPermissionAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? "videos"
                : "legacyStorage";
    }

    private void openVideoPicker(PluginCall call) {
        Intent galleryPicker = new Intent(Intent.ACTION_PICK);
        galleryPicker.setDataAndType(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                "video/*"
        );
        galleryPicker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (tryOpenPicker(call, galleryPicker)) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent systemPhotoPicker = new Intent(MediaStore.ACTION_PICK_IMAGES);
            systemPhotoPicker.setType("video/*");
            systemPhotoPicker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (tryOpenPicker(call, systemPhotoPicker)) return;
        }

        Intent videoContentPicker = new Intent(Intent.ACTION_GET_CONTENT);
        videoContentPicker.addCategory(Intent.CATEGORY_OPENABLE);
        videoContentPicker.setType("video/*");
        videoContentPicker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (tryOpenPicker(call, videoContentPicker)) return;

        failOptimization(call, "No video gallery is available on this device.", null);
    }

    @PluginMethod
    public void beginVideoTransfer(PluginCall call) {
        String transferId = call.getString("transferId");
        Long expectedBytes = call.getLong("size");
        String contentType = call.getString("contentType");
        String profile = normalizedProfile(call.getString("profile"));
        long profileInputLimit = maxInputBytesForProfile(profile);
        if (expectedBytes == null || expectedBytes <= 0 ||
                expectedBytes > profileInputLimit) {
            call.reject(inputSizeError(profile));
            return;
        }
        if (transferId == null || !transferId.matches("[A-Za-z0-9_-]{1,80}") ||
                contentType == null || !contentType.toLowerCase(Locale.ROOT).startsWith("video/")) {
            call.reject("The selected video could not be transferred for compression.");
            return;
        }
        synchronized (transferLock) {
            if (activeCall != null || stagedTransferFile != null) {
                call.reject("Another video is already being prepared.");
                return;
            }
            File file = new File(getContext().getCacheDir(), "yw-transfer-" + transferId + ".tmp");
            if (file.exists() && !file.delete()) {
                call.reject("Could not prepare temporary video storage.");
                return;
            }
            try {
                if (!file.createNewFile()) {
                    call.reject("Could not prepare temporary video storage.");
                    return;
                }
            } catch (IOException error) {
                call.reject("Could not prepare temporary video storage.", error);
                return;
            }
            stagedTransferFile = file;
            stagedTransferId = transferId;
            stagedTransferContentType = contentType;
            stagedTransferProfile = profile;
            stagedTransferExpectedBytes = expectedBytes;
            stagedTransferReceivedBytes = 0L;
        }
        call.resolve();
    }

    @PluginMethod
    public void appendVideoTransferChunk(PluginCall call) {
        String transferId = call.getString("transferId");
        String encodedChunk = call.getString("chunk");
        if (transferId == null || encodedChunk == null ||
                encodedChunk.length() > TRANSFER_CHUNK_MAX_BYTES * 2) {
            call.reject("The video transfer chunk is invalid.");
            return;
        }
        final byte[] bytes;
        try {
            bytes = Base64.decode(encodedChunk, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            call.reject("The video transfer chunk could not be decoded.", error);
            return;
        }
        if (bytes.length == 0 || bytes.length > TRANSFER_CHUNK_MAX_BYTES) {
            call.reject("The video transfer chunk size is invalid.");
            return;
        }
        new Thread(() -> {
            try {
                synchronized (transferLock) {
                    if (!transferId.equals(stagedTransferId) || stagedTransferFile == null ||
                            stagedTransferReceivedBytes + bytes.length > stagedTransferExpectedBytes) {
                        throw new IOException("The video transfer is no longer valid.");
                    }
                    try (FileOutputStream output = new FileOutputStream(stagedTransferFile, true)) {
                        output.write(bytes);
                    }
                    stagedTransferReceivedBytes += bytes.length;
                }
                getActivity().runOnUiThread(call::resolve);
            } catch (Exception error) {
                getActivity().runOnUiThread(() ->
                        call.reject("Could not write the video transfer chunk.", error));
            }
        }, "YourWorld-video-transfer").start();
    }

    @PluginMethod
    public void optimizeVideoTransfer(PluginCall call) {
        String transferId = call.getString("transferId");
        String profile = normalizedProfile(call.getString("profile"));
        File source;
        String contentType;
        synchronized (transferLock) {
            if (activeCall != null || transferId == null ||
                    !transferId.equals(stagedTransferId) || stagedTransferFile == null ||
                    !profile.equals(stagedTransferProfile) ||
                    stagedTransferReceivedBytes != stagedTransferExpectedBytes ||
                    !stagedTransferFile.isFile() ||
                    stagedTransferFile.length() != stagedTransferExpectedBytes) {
                call.reject("The selected video transfer is incomplete.");
                return;
            }
            source = stagedTransferFile;
            contentType = stagedTransferContentType;
            stagedTransferFile = null;
            stagedTransferId = null;
            stagedTransferContentType = null;
            stagedTransferProfile = null;
            stagedTransferExpectedBytes = 0L;
            stagedTransferReceivedBytes = 0L;
        }
        activeCall = call;
        activeProfile = profile;
        activeLongVideoFlow = false;
        activeCompressionFallback = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeInputFile = source;
        activeInputContentType = contentType;
        fallbackInProgress = false;
        try {
            startOptimization(call, Uri.fromFile(source));
        } catch (Exception error) {
            if ("moment".equals(activeProfile)) {
                handleMomentOptimizationError(call, Uri.fromFile(source), error);
            } else {
                failOptimization(call, "Video optimization failed.", error);
            }
        }
    }

    @PluginMethod
    public void cleanupVideoTransfer(PluginCall call) {
        String transferId = call.getString("transferId");
        synchronized (transferLock) {
            if (transferId != null && transferId.equals(stagedTransferId)) {
                if (stagedTransferFile != null) stagedTransferFile.delete();
                stagedTransferFile = null;
                stagedTransferId = null;
                stagedTransferContentType = null;
                stagedTransferProfile = null;
                stagedTransferExpectedBytes = 0L;
                stagedTransferReceivedBytes = 0L;
            }
        }
        call.resolve();
    }

    private boolean tryOpenPicker(PluginCall call, Intent intent) {
        if (intent.resolveActivity(getContext().getPackageManager()) == null) return false;
        try {
            startActivityForResult(call, intent, "onVideoPicked");
            return true;
        } catch (ActivityNotFoundException | IllegalArgumentException error) {
            return false;
        }
    }

    @ActivityCallback
    private void onVideoPicked(PluginCall call, ActivityResult result) {
        if (call == null || activeCall != call) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK ||
                result.getData() == null || result.getData().getData() == null) {
            activeCall = null;
            JSObject response = new JSObject();
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }

        Uri input = result.getData().getData();
        try {
            startOptimization(call, input);
        } catch (Exception error) {
            String message = error.getMessage();
            if (activeLongVideoFlow) {
                if (LONG_VIDEO_MIN_DURATION_MESSAGE.equals(message)) {
                    failWithoutOriginalFallback(call, error);
                } else {
                    handleLongVideoOptimizationError(call, input, error);
                }
            } else if ("moment".equals(activeProfile)) {
                handleMomentOptimizationError(call, input, error);
            } else {
                failOptimization(
                        call,
                        message == null || message.trim().isEmpty()
                                ? "Could not prepare this video for upload."
                                : message,
                        error
                );
            }
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        PluginCall pending = activeCall;
        Transformer transformer = activeTransformer;
        File output = activeOutput;
        File inputFile = activeInputFile;
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        activeInputFile = null;
        activeInputContentType = null;
        activeCompressionFallback = false;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeProfile = "reel";
        activeMomentMimeType = MimeTypes.VIDEO_H264;
        mainHandler.removeCallbacks(progressPoll);
        if (transformer != null) {
            try {
                transformer.cancel();
            } catch (Exception ignored) {
                // The export may already be completing.
            }
        }
        if (output != null) output.delete();
        if (inputFile != null) inputFile.delete();
        synchronized (transferLock) {
            if (stagedTransferFile != null) stagedTransferFile.delete();
            stagedTransferFile = null;
            stagedTransferId = null;
            stagedTransferContentType = null;
            stagedTransferExpectedBytes = 0L;
            stagedTransferReceivedBytes = 0L;
        }
        if (pending != null) pending.reject("Video optimization was cancelled.");
        call.resolve();
    }

    @PluginMethod
    public void deleteOutput(PluginCall call) {
        String path = call.getString("path");
        if (path == null || !deleteOwnedOutput(path)) {
            call.reject("The temporary optimized video could not be removed.");
            return;
        }
        call.resolve();
    }

    private void startOptimization(PluginCall call, Uri input) throws Exception {
        long inputSize = contentLength(input);
        if (!activeLongVideoFlow && "reel".equals(activeProfile) &&
                inputSize > REEL_MAX_INPUT_BYTES) {
            throw new IOException(
                    "Reel video must be under 500 MB. Please select a smaller video."
            );
        }
        if (!activeLongVideoFlow && inputSize > maxInputBytesForProfile(activeProfile)) {
            throw new IOException(inputSizeError(activeProfile));
        }
        if (inputSize > MAX_INPUT_BYTES) {
            throw new IOException(activeLongVideoFlow
                    ? LONG_VIDEO_SIZE_LIMIT_MESSAGE
                    : "Videos must be 2 GB or smaller.");
        }
        File cacheDir = getContext().getCacheDir();
        if (activeLongVideoFlow && cacheDir.getUsableSpace() < MIN_FREE_STORAGE_BYTES) {
            throw new IOException(LOW_STORAGE_MESSAGE);
        }
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        int width;
        int height;
        int rotation;
        long durationMs;
        try {
            retriever.setDataSource(getContext(), input);
            width = parseMetadata(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            height = parseMetadata(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            rotation = parseMetadata(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            durationMs = parseMetadataLong(retriever, MediaMetadataRetriever.METADATA_KEY_DURATION);
        } finally {
            retriever.release();
        }
        if (width <= 0 || height <= 0 || durationMs <= 0) {
            throw new IOException(activeLongVideoFlow
                    ? "The selected video could not be prepared."
                    : "Video dimensions or duration are unavailable.");
        }
        if (activeLongVideoFlow && !isValidLongVideoDuration(durationMs)) {
            throw new IOException(LONG_VIDEO_MIN_DURATION_MESSAGE);
        }
        if (rotation == 90 || rotation == 270) {
            int swap = width;
            width = height;
            height = swap;
        }
        final int sourceWidth = width;
        final int sourceHeight = height;
        int sourceShortSide = Math.min(width, height);
        if (!activeLongVideoFlow && "reel".equals(activeProfile)) {
            activeReelSourceShortSide = sourceShortSide;
        }
        if (activeLongVideoFlow) {
            activeLongVideoSourceShortSide = sourceShortSide;
            activeLongVideoDurationMs = durationMs;
            activeLongVideoMimeType = activeLongVideoCompatibilityRetryUsed
                    ? MimeTypes.VIDEO_H264
                    : selectLongVideoMimeType();
        } else if ("reel".equals(activeProfile)) {
            activeReelMimeType = activeReelCompatibilityMode
                    ? MimeTypes.VIDEO_H264
                    : selectReelVideoMimeType();
        } else if ("moment".equals(activeProfile)) {
            activeMomentMimeType = activeMomentCompatibilityRetryUsed
                    ? MimeTypes.VIDEO_H264
                    : selectMomentVideoMimeType();
        }
        int maxShortSide = activeLongVideoFlow
                ? longVideoTargetShortSide(sourceShortSide, durationMs)
                : activeMaxShortSide();
        int outputShortSide = Math.min(sourceShortSide, maxShortSide);
        int maxVideoBitrate = activeMaxVideoBitrate(outputShortSide);
        int audioBitrate;
        long desiredOutputBytes;
        if (!activeLongVideoFlow && "reel".equals(activeProfile)) {
            audioBitrate = activeAudioBitrate(durationMs, 0L);
            activeReelOutputBudgetBytes = reelOutputBudgetBytes(
                    durationMs,
                    maxVideoBitrate,
                    audioBitrate
            );
            desiredOutputBytes = targetOutputBytes(inputSize);
        } else if (!activeLongVideoFlow && "moment".equals(activeProfile)) {
            audioBitrate = MOMENT_AUDIO_BITRATE;
            long sourceVideoBitrate = inputSize > 0L
                    ? Math.max(
                            50_000L,
                            inputSize * 8_000L / durationMs - audioBitrate
                    )
                    : maxVideoBitrate;
            int momentTargetBitrate = (int) Math.min(maxVideoBitrate, sourceVideoBitrate);
            activeMomentMinimumVideoBitrate = Math.max(
                    50_000,
                    Math.min(
                            momentMinimumVideoBitrate(outputShortSide, activeMomentMimeType),
                            momentTargetBitrate
                    )
            );
            desiredOutputBytes = momentOutputBudgetBytes(
                    durationMs,
                    momentTargetBitrate,
                    audioBitrate,
                    activeMetadataReserveBytes()
            );
            if (inputSize > 1L) {
                desiredOutputBytes = Math.min(desiredOutputBytes, inputSize - 1L);
            }
            long outputBudgetVideoBitrate =
                    outputBitrateBudget(
                            durationMs,
                            desiredOutputBytes,
                            activeMetadataReserveBytes()
                    ) - audioBitrate;
            activeMomentMinimumVideoBitrate = (int) Math.max(
                    50_000L,
                    Math.min(activeMomentMinimumVideoBitrate, outputBudgetVideoBitrate)
            );
            activeMomentOutputBudgetBytes = desiredOutputBytes;
        } else {
            desiredOutputBytes = targetOutputBytes(inputSize);
            audioBitrate = activeAudioBitrate(durationMs, desiredOutputBytes);
        }
        int minimumVideoBitrate = activeMinimumVideoBitrate(
                durationMs,
                desiredOutputBytes,
                audioBitrate,
                Math.min(sourceShortSide, maxShortSide)
        );
        long targetOutputBytes = desiredOutputBytes;
        if (profileMayReuseCompliantSource() && inputSize > 0 &&
                inputSize <= maxEncodedOutputBytes() &&
                Math.min(width, height) <= maxShortSide &&
                inputSize * 8_000L / durationMs <= maxVideoBitrate + audioBitrate) {
            copyOriginalToCache(call, input, inputSize);
            return;
        }
        long minimumOutputBytes =
                estimateMinimumLongVideoOutputBytes(
                        durationMs,
                        minimumVideoBitrate + audioBitrate,
                        activeMetadataReserveBytes()
                );
        int longVideoQualityBitrate = 0;
        if (activeLongVideoFlow) {
            long averageSourceBitrate = durationMs > 0 && inputSize > 0
                    ? inputSize * 8_000L / durationMs
                    : maxVideoBitrate + audioBitrate;
            longVideoQualityBitrate = longVideoQualityTargetBitrate(
                    inputSize,
                    durationMs,
                    audioBitrate,
                    maxVideoBitrate,
                    minimumVideoBitrate
            );
            if (inputSize > 0 &&
                    inputSize <= MAX_INPUT_BYTES &&
                    sourceShortSide <= maxShortSide &&
                    averageSourceBitrate <= longVideoQualityBitrate + audioBitrate) {
                copyOriginalToCache(call, input, inputSize);
                return;
            }
            targetOutputBytes = estimateMinimumLongVideoOutputBytes(
                    durationMs,
                    longVideoQualityBitrate + audioBitrate,
                    activeMetadataReserveBytes()
            );
        } else if (minimumOutputBytes > maxEncodedOutputBytes()) {
            throw new IOException(
                    "This video is too long to fit the optimized upload size. Trim it and try again."
            );
        }

        double scale = Math.min(1d, (double) maxShortSide / Math.min(width, height));
        int outputWidth = even((int) Math.floor(width * scale));
        int outputHeight = even((int) Math.floor(height * scale));
        int targetBitrate = activeLongVideoFlow
                ? longVideoQualityBitrate
                : targetVideoBitrate(
                        durationMs,
                        targetOutputBytes,
                        maxVideoBitrate,
                        minimumVideoBitrate,
                        audioBitrate,
                        activeMetadataReserveBytes()
                );
        if (activeLongVideoFlow && activeLongVideoBitrateRetryUsed) {
            int qualityFloor = longVideoMinimumBitrateForShortSide(outputShortSide);
            targetBitrate = Math.max(
                    minimumVideoBitrate,
                    Math.min(targetBitrate, qualityFloor)
            );
        }
        if (activeLongVideoFlow) {
            activeLongVideoCurrentTargetBitrate = targetBitrate;
        }

        long estimatedOutputBytes =
                (durationMs * ((long) targetBitrate + audioBitrate) / 8_000L * 115L / 100L)
                        + activeMetadataReserveBytes();
        if (!activeLongVideoFlow && cacheDir.getUsableSpace() < estimatedOutputBytes) {
            throw new IOException("There is not enough free device storage to optimize this video.");
        }
        File output = new File(cacheDir, "yw-optimized-" + System.currentTimeMillis() + ".mp4");
        output.delete();
        activeOutput = output;

        VideoEncoderSettings.Builder videoSettingsBuilder = new VideoEncoderSettings.Builder()
                .setBitrate(targetBitrate)
                .setiFrameIntervalSeconds(2f);
        if (activeLongVideoFlow || "reel".equals(activeProfile) ||
                "moment".equals(activeProfile)) {
            videoSettingsBuilder.setBitrateMode(
                    MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
            );
        }
        VideoEncoderSettings videoSettings = videoSettingsBuilder.build();
        AudioEncoderSettings audioSettings = new AudioEncoderSettings.Builder()
                .setBitrate(audioBitrate)
                .build();
        DefaultEncoderFactory encoderFactory = new DefaultEncoderFactory.Builder(getContext())
                .setRequestedVideoEncoderSettings(videoSettings)
                .setRequestedAudioEncoderSettings(audioSettings)
                .setEnableFallback(true)
                .build();

        Transformer transformer = new Transformer.Builder(getContext())
                .setVideoMimeType(activeLongVideoFlow
                        ? activeLongVideoMimeType
                        : "reel".equals(activeProfile)
                                ? activeReelMimeType
                                : "moment".equals(activeProfile)
                                        ? activeMomentMimeType
                                        : MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .setEncoderFactory(encoderFactory)
                .setMuxerFactory(fastStartMuxerFactory())
                .addListener(new Transformer.Listener() {
                    @Override
                    public void onCompleted(Composition composition, ExportResult exportResult) {
                        completeOptimization(
                                call,
                                input,
                                output,
                                outputWidth,
                                outputHeight,
                                sourceWidth,
                                sourceHeight,
                                durationMs,
                                inputSize
                        );
                    }

                    @Override
                    public void onError(
                            Composition composition,
                            ExportResult exportResult,
                            ExportException exportException
                    ) {
                        if (activeLongVideoFlow) {
                            handleLongVideoOptimizationError(call, input, exportException);
                        } else if ("reel".equals(activeProfile)) {
                            handleReelOptimizationError(
                                    call,
                                    input,
                                    durationMs,
                                    inputSize,
                                    exportException
                            );
                        } else if ("moment".equals(activeProfile)) {
                            handleMomentOptimizationError(call, input, exportException);
                        } else {
                            failOptimization(call, "Video optimization failed.", exportException);
                        }
                    }
                })
                .build();
        activeTransformer = transformer;
        EditedMediaItem edited = new EditedMediaItem.Builder(MediaItem.fromUri(input))
                .setEffects(new Effects(
                        Collections.emptyList(),
                        Collections.singletonList(Presentation.createForWidthAndHeight(
                                outputWidth,
                                outputHeight,
                                Presentation.LAYOUT_SCALE_TO_FIT
                        ))
                ))
                .build();
        transformer.start(edited, output.getAbsolutePath());
        notifyProgress(0);
        mainHandler.post(progressPoll);
    }

    private long contentLength(Uri input) {
        if ("file".equalsIgnoreCase(input.getScheme()) && input.getPath() != null) {
            return new File(input.getPath()).length();
        }
        try (Cursor cursor = getContext().getContentResolver().query(
                input,
                new String[]{OpenableColumns.SIZE},
                null,
                null,
                null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) {
                    long size = cursor.getLong(sizeColumn);
                    if (size > 0) return size;
                }
            }
        } catch (Exception ignored) {
            // Providers may not expose a length; the upload safety checks still
            // validate the completed native output before it reaches Storage.
        }
        return -1L;
    }

    private void copyOriginalToCache(PluginCall call, Uri input, long expectedSize) {
        String contentType = activeInputContentType;
        if (contentType == null || contentType.isEmpty()) {
            contentType = getContext().getContentResolver().getType(input);
        }
        if (contentType == null || !contentType.toLowerCase(Locale.ROOT).startsWith("video/")) {
            contentType = "video/mp4";
        }
        final String finalContentType = contentType;
        String extension = extensionForMimeType(contentType);
        File output = new File(
                getContext().getCacheDir(),
                "yw-selected-" + System.currentTimeMillis() + "." + extension
        );
        if (expectedSize > 0 && getContext().getCacheDir().getUsableSpace() < expectedSize) {
            if (activeLongVideoFlow) {
                String message = getContext().getCacheDir().getUsableSpace() < MIN_FREE_STORAGE_BYTES
                        ? LOW_STORAGE_MESSAGE
                        : "There is not enough free device storage to prepare this video.";
                throw new IllegalStateException(message);
            }
            throw new IllegalStateException("There is not enough free device storage to prepare this video.");
        }
        activeOutput = output;
        new Thread(() -> {
            long copied = 0L;
            try (InputStream source = openInputStream(input);
                 FileOutputStream target = new FileOutputStream(output)) {
                if (source == null) throw new IOException("The selected video could not be opened.");
                byte[] buffer = new byte[1024 * 1024];
                int read;
                while ((read = source.read(buffer)) != -1) {
                    copied += read;
                    if (copied > MAX_INPUT_BYTES) {
                        throw new IOException(activeLongVideoFlow
                                ? LONG_VIDEO_SIZE_LIMIT_MESSAGE
                                : "Videos must be 2 GB or smaller.");
                    }
                    target.write(buffer, 0, read);
                    if (expectedSize > 0) {
                        notifyProgress((int) Math.min(99, copied * 100L / expectedSize));
                    }
                }
                target.getFD().sync();
            } catch (Exception error) {
                output.delete();
                mainHandler.post(() -> failOptimization(
                        call,
                        error.getMessage() == null
                                ? "Could not prepare this video for upload."
                                : error.getMessage(),
                        error
                ));
                return;
            }
            long finalSize = copied;
            mainHandler.post(() -> completeOriginalSelection(
                    call,
                    output,
                    finalContentType,
                    finalSize,
                    input
            ));
        }, "YourWorld-video-copy").start();
    }

    private InputStream openInputStream(Uri input) throws IOException {
        if ("file".equalsIgnoreCase(input.getScheme()) && input.getPath() != null) {
            return new FileInputStream(new File(input.getPath()));
        }
        InputStream source = getContext().getContentResolver().openInputStream(input);
        if (source == null) throw new IOException("The selected video could not be opened.");
        return source;
    }

    private void completeOriginalSelection(
            PluginCall call,
            File output,
            String contentType,
            long size,
            Uri input
    ) {
        if (activeCall != call) {
            output.delete();
            return;
        }
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        int width = 0;
        int height = 0;
        long durationMs = 0L;
        try {
            retriever.setDataSource(getContext(), input);
            width = parseMetadata(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            height = parseMetadata(retriever, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            durationMs = parseMetadataLong(retriever, MediaMetadataRetriever.METADATA_KEY_DURATION);
        } catch (Exception ignored) {
            // The WebView preview reads metadata again from the copied source.
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
                // Nothing else holds this retriever.
            }
        }
        boolean compressionFallback = activeCompressionFallback;
        activeCall = null;
        activeOutput = null;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeCompressionFallback = false;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        activeProfile = "reel";
        activeMomentMimeType = MimeTypes.VIDEO_H264;
        if (inputFile != null) inputFile.delete();
        notifyProgress(100);
        JSObject response = new JSObject();
        response.put("cancelled", false);
        response.put("path", output.getAbsolutePath());
        response.put("fileName", "yourworld-video-" + System.currentTimeMillis() + "." +
                extensionForMimeType(contentType));
        response.put("size", size);
        response.put("contentType", contentType);
        response.put("width", width);
        response.put("height", height);
        response.put("durationSeconds", durationMs / 1000d);
        response.put("compressed", false);
        response.put("optimizationSkippedForStorage", activeStorageFallback);
        response.put("compressionFallback", compressionFallback);
        call.resolve(response);
    }

    private static String extensionForMimeType(String mimeType) {
        String extension = android.webkit.MimeTypeMap.getSingleton()
                .getExtensionFromMimeType(mimeType);
        if (extension == null || extension.trim().isEmpty()) return "mp4";
        return extension.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    private Muxer.Factory fastStartMuxerFactory() {
        DefaultMuxer.Factory supportedTypes = new DefaultMuxer.Factory();
        return new Muxer.Factory() {
            @Override
            public Muxer create(String path) throws MuxerException {
                try {
                    return new Mp4Muxer.Builder(new FileOutputStream(path))
                            .setAttemptStreamableOutputEnabled(true)
                            .experimentalSetFreeSpaceAfterFileTypeBox(
                                    activeMetadataReserveBytes()
                            )
                            .build();
                } catch (IOException error) {
                    throw new MuxerException("Could not create the optimized MP4 file.", error);
                }
            }

            @Override
            public com.google.common.collect.ImmutableList<String> getSupportedSampleMimeTypes(
                    @C.TrackType int trackType
            ) {
                return supportedTypes.getSupportedSampleMimeTypes(trackType);
            }
        };
    }

    private void completeOptimization(
            PluginCall call,
            Uri input,
            File output,
            int width,
            int height,
            int sourceWidth,
            int sourceHeight,
            long durationMs,
            long sourceSizeBytes
    ) {
        if (activeCall != call) {
            output.delete();
            return;
        }
        mainHandler.removeCallbacks(progressPoll);
        long maxOutputForSource = "reel".equals(activeProfile) && sourceSizeBytes > 0
                ? targetOutputBytes(sourceSizeBytes)
                : "moment".equals(activeProfile) && activeMomentOutputBudgetBytes > 0L
                        ? activeMomentOutputBudgetBytes
                        : maxEncodedOutputBytes();
        if (
                !output.isFile() ||
                        output.length() <= 0 ||
                        output.length() > maxOutputForSource ||
                        (!"reel".equals(activeProfile) &&
                                sourceSizeBytes > 0 &&
                                output.length() >= sourceSizeBytes) ||
                        !hasFastStartLayout(output)
        ) {
            if (activeLongVideoFlow) {
                handleLongVideoOptimizationError(
                        call,
                        input,
                        new IOException("Could not produce a smaller fast-start MP4.")
                );
            } else if ("reel".equals(activeProfile)) {
                handleReelOptimizationError(
                        call,
                        input,
                        durationMs,
                        sourceSizeBytes,
                        new IOException("Could not produce a smaller Reel video.")
                );
            } else if ("moment".equals(activeProfile)) {
                handleMomentOptimizationError(
                        call,
                        input,
                        new IOException("Could not produce a smaller optimized Moment video.")
                );
            } else if (sourceMeetsProfileConstraints(
                    sourceWidth,
                    sourceHeight,
                    durationMs,
                    sourceSizeBytes
            )) {
                failWithoutOriginalFallback(
                        call,
                        new IOException("The source already meets this upload profile.")
                );
            } else {
                failOptimization(call, "Could not produce a smaller optimized video within its size target.", null);
            }
            return;
        }
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeCompressionFallback = false;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        activeProfile = "reel";
        activeMomentMimeType = MimeTypes.VIDEO_H264;
        if (inputFile != null) inputFile.delete();
        notifyProgress(100);
        JSObject response = new JSObject();
        response.put("cancelled", false);
        response.put("path", output.getAbsolutePath());
        response.put("fileName", "yourworld-video-" + System.currentTimeMillis() + ".mp4");
        response.put("size", output.length());
        response.put("width", width);
        response.put("height", height);
        response.put("durationSeconds", durationMs / 1000d);
        response.put("compressed", true);
        response.put("optimizationSkippedForStorage", false);
        call.resolve(response);
    }

    private void handleReelOptimizationError(
            PluginCall call,
            Uri input,
            long durationMs,
            long sourceSizeBytes,
            Throwable cause
    ) {
        if (activeCall != call) return;
        if (!activeReelCompatibilityRetryUsed &&
                MimeTypes.VIDEO_H265.equals(activeReelMimeType)) {
            discardActiveOutput();
            activeReelCompatibilityRetryUsed = true;
            activeReelCompatibilityMode = true;
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }
        if (!activeReelSizeRetryUsed && durationMs > 0 && sourceSizeBytes > 0) {
            discardActiveOutput();
            activeReelSizeRetryUsed = true;
            activeReelBitrateCeiling = activeReelMinimumVideoBitrate();
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }

        if (shouldFallbackToOriginalAfterCompressionFailure(
                activeProfile,
                sourceSizeBytes,
                activeLongVideoFlow
        )) {
            discardActiveOutput();
            activeCompressionFallback = true;
            try {
                copyOriginalToCache(call, input, sourceSizeBytes);
                return;
            } catch (Exception fallbackError) {
                cause = fallbackError;
            }
        }
        failOptimization(call, compressionFailureMessage(cause), cause);
    }

    private void handleMomentOptimizationError(
            PluginCall call,
            Uri input,
            Throwable cause
    ) {
        if (activeCall != call) return;
        if (!activeMomentCompatibilityRetryUsed &&
                MimeTypes.VIDEO_H265.equals(activeMomentMimeType)) {
            discardActiveOutput();
            activeMomentCompatibilityRetryUsed = true;
            activeMomentMimeType = MimeTypes.VIDEO_H264;
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }
        if (!activeMomentSizeRetryUsed &&
                activeMomentOutputBudgetBytes > 0L &&
                activeMomentMinimumVideoBitrate > 0) {
            discardActiveOutput();
            activeMomentSizeRetryUsed = true;
            activeMomentBitrateCeiling = activeMomentMinimumVideoBitrate;
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }

        long sourceSizeBytes = contentLength(input);
        if (shouldFallbackToOriginalAfterCompressionFailure(
                activeProfile,
                sourceSizeBytes,
                activeLongVideoFlow
        )) {
            discardActiveOutput();
            activeCompressionFallback = true;
            try {
                copyOriginalToCache(call, input, sourceSizeBytes);
                return;
            } catch (Exception fallbackError) {
                cause = fallbackError;
            }
        }
        failOptimization(call, compressionFailureMessage(cause), cause);
    }

    private void handleLongVideoOptimizationError(
            PluginCall call,
            Uri input,
            Throwable cause
    ) {
        if (activeCall != call) return;
        if (!activeLongVideoCompatibilityRetryUsed &&
                MimeTypes.VIDEO_H265.equals(activeLongVideoMimeType)) {
            discardActiveOutput();
            activeLongVideoCompatibilityRetryUsed = true;
            activeLongVideoMimeType = MimeTypes.VIDEO_H264;
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }
        int outputShortSide = longVideoTargetShortSide(
                activeLongVideoSourceShortSide,
                activeLongVideoDurationMs
        );
        if (!activeLongVideoBitrateRetryUsed &&
                shouldRetryLongVideoAtQualityFloor(
                        activeLongVideoCurrentTargetBitrate,
                        outputShortSide
                )) {
            discardActiveOutput();
            activeLongVideoBitrateRetryUsed = true;
            try {
                startOptimization(call, input);
                return;
            } catch (Exception retryError) {
                cause = retryError;
            }
        }
        long sourceSizeBytes = contentLength(input);
        if (isLongVideoEncodingFailure(cause) &&
                shouldFallbackToOriginalAfterCompressionFailure(
                        activeProfile,
                        sourceSizeBytes,
                        activeLongVideoFlow
                )) {
            discardActiveOutput();
            activeCompressionFallback = true;
            try {
                copyOriginalToCache(call, input, sourceSizeBytes);
                return;
            } catch (Exception fallbackError) {
                cause = fallbackError;
            }
        }
        failWithoutOriginalFallback(call, cause);
    }

    private int activeReelMinimumVideoBitrate() {
        if (activeReelSourceShortSide > 0 && activeReelSourceShortSide <= 720) {
            return REEL_720P_MIN_BITRATE;
        }
        return MimeTypes.VIDEO_H265.equals(activeReelMimeType)
                ? REEL_1080P_HEVC_MIN_BITRATE
                : REEL_1080P_H264_MIN_BITRATE;
    }

    private void discardActiveOutput() {
        mainHandler.removeCallbacks(progressPoll);
        Transformer failedTransformer = activeTransformer;
        activeTransformer = null;
        if (failedTransformer != null) {
            try {
                failedTransformer.cancel();
            } catch (Exception ignored) {
                // The failed export may already have released its codec.
            }
        }
        File output = activeOutput;
        activeOutput = null;
        if (output != null) output.delete();
    }

    private void failWithoutOriginalFallback(PluginCall call, Throwable cause) {
        if (activeCall != call) return;
        String message;
        if (activeLongVideoFlow && cause != null &&
                LONG_VIDEO_SIZE_LIMIT_MESSAGE.equals(cause.getMessage())) {
            message = LONG_VIDEO_SIZE_LIMIT_MESSAGE;
        } else if (activeLongVideoFlow &&
                getContext().getCacheDir().getUsableSpace() < MIN_FREE_STORAGE_BYTES) {
            message = LOW_STORAGE_MESSAGE;
        } else if (activeLongVideoFlow && isLongVideoEncodingFailure(cause)) {
            message = "This video could not be encoded on this phone. Please try another video file.";
        } else if (cause != null && cause.getMessage() != null &&
                !cause.getMessage().trim().isEmpty()) {
            message = cause.getMessage();
        } else {
            message = "Video optimization failed. The original video was not uploaded.";
        }
        failOptimization(call, message, cause);
    }

    static boolean shouldFallbackToOriginalAfterCompressionFailure(
            String profile,
            long sourceSizeBytes,
            boolean longVideoFlow
    ) {
        if (longVideoFlow) {
            return "longVideo".equals(profile) &&
                    sourceSizeBytes >= -1L &&
                    sourceSizeBytes != 0L &&
                    sourceSizeBytes <= MAX_INPUT_BYTES;
        }
        return ("reel".equals(profile) || "moment".equals(profile)) &&
                sourceSizeBytes > 0L &&
                sourceSizeBytes <= SMALL_SOURCE_COMPRESSION_FALLBACK_BYTES;
    }

    static boolean isLongVideoEncodingFailure(Throwable cause) {
        for (Throwable current = cause; current != null; current = current.getCause()) {
            String message = current.getMessage();
            if (message == null) continue;
            String normalized = message.toLowerCase(Locale.ROOT);
            if (normalized.contains("unexpected runtime error") ||
                    normalized.contains("this video could not be encoded on this phone")) {
                return true;
            }
        }
        return false;
    }

    static boolean isValidLongVideoDuration(long durationMs) {
        return durationMs >= MIN_LONG_VIDEO_DURATION_MS;
    }

    private static String compressionFailureMessage(Throwable cause) {
        if (cause != null && cause.getMessage() != null &&
                !cause.getMessage().trim().isEmpty()) {
            return cause.getMessage();
        }
        return "Video optimization failed. The original video was not uploaded.";
    }

    private void failOptimization(PluginCall call, String message, @Nullable Throwable error) {
        if (activeCall != call) return;
        mainHandler.removeCallbacks(progressPoll);
        File output = activeOutput;
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        fallbackInProgress = false;
        activeStorageFallback = false;
        activeLongVideoFlow = false;
        activeLongVideoCompatibilityRetryUsed = false;
        activeLongVideoBitrateRetryUsed = false;
        activeLongVideoCurrentTargetBitrate = 0;
        activeLongVideoMimeType = null;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSizeRetryUsed = false;
        activeReelBitrateCeiling = 0;
        activeReelSourceShortSide = 0;
        activeMomentCompatibilityRetryUsed = false;
        activeMomentSizeRetryUsed = false;
        activeMomentBitrateCeiling = 0;
        activeMomentOutputBudgetBytes = 0L;
        activeCompressionFallback = false;
        activeProfile = "reel";
        activeMomentMimeType = MimeTypes.VIDEO_H264;
        if (output != null) output.delete();
        if (inputFile != null) inputFile.delete();
        if (error == null) call.reject(message);
        else call.reject(
                message,
                error instanceof Exception ? (Exception) error : new Exception(error)
        );
    }

    private void notifyProgress(int percent) {
        JSObject event = new JSObject();
        event.put("progress", Math.max(0, Math.min(100, percent)));
        notifyListeners("optimizationProgress", event);
    }

    private boolean deleteOwnedOutput(String path) {
        try {
            File cache = getContext().getCacheDir().getCanonicalFile();
            File output = new File(path).getCanonicalFile();
            return output.getParentFile() != null &&
                    output.getParentFile().equals(cache) &&
                    (output.getName().startsWith("yw-optimized-") ||
                            output.getName().startsWith("yw-selected-")) &&
                    (!output.exists() || output.delete());
        } catch (IOException error) {
            return false;
        }
    }

    private long targetOutputBytes(long inputSize) {
        long maxTargetBytes = activeOutputTargetBytes();
        if (inputSize <= 0L) return maxTargetBytes;
        if (activeLongVideoFlow) {
            return MAX_LONG_VIDEO_OUTPUT_BYTES;
        }
        if ("reel".equals(activeProfile)) {
            return activeReelOutputBudgetBytes > 0L
                    ? activeReelOutputBudgetBytes
                    : inputSize;
        }
        if ("chat".equals(activeProfile)) {
            return Math.min(maxTargetBytes, inputSize);
        }
        if ("moment".equals(activeProfile) && activeMomentOutputBudgetBytes > 0L) {
            return activeMomentOutputBudgetBytes;
        }
        if ("verification".equals(activeProfile)) {
            return Math.min(maxTargetBytes, Math.max(1L, inputSize / 2L));
        }
        return Math.min(maxTargetBytes, Math.max(MIN_LARGE_OUTPUT_BYTES, inputSize / 2L));
    }

    private long activeOutputTargetBytes() {
        if (activeLongVideoFlow) return MAX_LONG_VIDEO_OUTPUT_BYTES;
        if ("moment".equals(activeProfile)) return MOMENT_MAX_OUTPUT_BYTES;
        if ("chat".equals(activeProfile)) return CHAT_MAX_OUTPUT_BYTES;
        if ("verification".equals(activeProfile)) return VERIFICATION_MAX_OUTPUT_BYTES;
        if ("reel".equals(activeProfile)) return REEL_MAX_INPUT_BYTES;
        return MAX_LARGE_OUTPUT_BYTES;
    }

    private long maxEncodedOutputBytes() {
        if (activeLongVideoFlow) return MAX_LONG_VIDEO_OUTPUT_BYTES;
        return activeOutputTargetBytes();
    }

    private int activeMaxShortSide() {
        if ("reel".equals(activeProfile)) return 1080;
        return "chat".equals(activeProfile) ? CHAT_MAX_SHORT_SIDE : MAX_SHORT_SIDE;
    }

    private int activeAudioBitrate(long durationMs, long targetOutputBytes) {
        if (!activeLongVideoFlow) {
            if ("moment".equals(activeProfile)) return MOMENT_AUDIO_BITRATE;
            if ("chat".equals(activeProfile)) return CHAT_AUDIO_BITRATE;
            return "reel".equals(activeProfile) ? REEL_AUDIO_BITRATE : COMPACT_AUDIO_BITRATE;
        }
        return longVideoAudioBitrate(durationMs, targetOutputBytes);
    }

    private int activeMinimumVideoBitrate(
            long durationMs,
            long targetOutputBytes,
            int audioBitrate,
            int outputShortSide
    ) {
        if (!activeLongVideoFlow) {
            return "reel".equals(activeProfile)
                    ? outputShortSide > 720
                            ? MimeTypes.VIDEO_H265.equals(activeReelMimeType)
                                    ? REEL_1080P_HEVC_MIN_BITRATE
                                    : REEL_1080P_H264_MIN_BITRATE
                            : REEL_720P_MIN_BITRATE
                    : "verification".equals(activeProfile)
                            ? verificationMinimumVideoBitrate(outputShortSide)
                            : "moment".equals(activeProfile)
                                    ? activeMomentMinimumVideoBitrate
                                    : MIN_COMPACT_VIDEO_BITRATE;
        }
        return longVideoMinimumVideoBitrate(
                durationMs,
                targetOutputBytes,
                audioBitrate,
                outputShortSide
        );
    }

    static int longVideoTargetShortSide(int sourceShortSide) {
        return Math.min(sourceShortSide, MAX_SHORT_SIDE);
    }

    static int longVideoTargetShortSide(int sourceShortSide, long durationMs) {
        int durationCeiling = durationMs > 25L * 60L * 1_000L ? 720 : MAX_SHORT_SIDE;
        return Math.min(sourceShortSide, durationCeiling);
    }

    private String selectLongVideoMimeType() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return MimeTypes.VIDEO_H264;
        for (MediaCodecInfo codecInfo : new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos()) {
            if (!codecInfo.isEncoder() || !codecInfo.isHardwareAccelerated()) continue;
            for (String supportedType : codecInfo.getSupportedTypes()) {
                if (MimeTypes.VIDEO_H265.equalsIgnoreCase(supportedType)) {
                    return MimeTypes.VIDEO_H265;
                }
            }
        }
        return MimeTypes.VIDEO_H264;
    }

    private String selectReelVideoMimeType() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return MimeTypes.VIDEO_H264;
        for (MediaCodecInfo codecInfo : new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos()) {
            if (!codecInfo.isEncoder() || !codecInfo.isHardwareAccelerated()) continue;
            for (String supportedType : codecInfo.getSupportedTypes()) {
                if (MimeTypes.VIDEO_H265.equalsIgnoreCase(supportedType)) {
                    return MimeTypes.VIDEO_H265;
                }
            }
        }
        return MimeTypes.VIDEO_H264;
    }

    private String selectMomentVideoMimeType() {
        return selectLongVideoMimeType();
    }

    private static long reelOutputBudgetBytes(
            long durationMs,
            int videoBitrate,
            int audioBitrate
    ) {
        double mediaBytes =
                (durationMs / 1_000d) * (videoBitrate + (double) audioBitrate) / 8d;
        return (long) Math.ceil(mediaBytes * 1.2d + 1_000_000d);
    }

    private static long momentOutputBudgetBytes(
            long durationMs,
            int videoBitrate,
            int audioBitrate,
            long metadataReserveBytes
    ) {
        double mediaBytes =
                (durationMs / 1_000d) * (videoBitrate + (double) audioBitrate) / 8d;
        return Math.min(
                MOMENT_MAX_OUTPUT_BYTES,
                (long) Math.ceil(mediaBytes * 1.15d + metadataReserveBytes)
        );
    }

    private static int momentMinimumVideoBitrate(int shortSide, String mimeType) {
        boolean hevc = MimeTypes.VIDEO_H265.equals(mimeType);
        if (shortSide <= 480) return hevc ? 350_000 : 450_000;
        if (shortSide <= 720) return hevc ? 700_000 : 850_000;
        return hevc ? 1_400_000 : 2_000_000;
    }

    static int longVideoTargetBitrateForShortSide(int sourceShortSide) {
        if (sourceShortSide <= 240) return 300_000;
        if (sourceShortSide <= 360) return 450_000;
        if (sourceShortSide <= 480) return 650_000;
        if (sourceShortSide <= 720) return 1_200_000;
        return LONG_VIDEO_QUALITY_TARGET_BITRATE;
    }

    static int longVideoTargetBitrateForShortSide(int sourceShortSide, String mimeType) {
        if (sourceShortSide <= 720) return longVideoTargetBitrateForShortSide(sourceShortSide);
        return MimeTypes.VIDEO_H265.equals(mimeType)
                ? LONG_VIDEO_HEVC_TARGET_BITRATE
                : LONG_VIDEO_QUALITY_TARGET_BITRATE;
    }

    static int longVideoMinimumBitrateForShortSide(int sourceShortSide) {
        if (sourceShortSide <= 240) return 150_000;
        if (sourceShortSide <= 360) return 300_000;
        if (sourceShortSide <= 480) return 500_000;
        if (sourceShortSide <= 720) return MIN_LONG_VIDEO_720P_BITRATE;
        return MIN_LONG_VIDEO_1080P_BITRATE;
    }

    static boolean shouldRetryLongVideoAtQualityFloor(
            int currentTargetBitrate,
            int outputShortSide
    ) {
        return currentTargetBitrate >
                longVideoMinimumBitrateForShortSide(outputShortSide);
    }

    static int verificationMaxVideoBitrate(int sourceShortSide) {
        if (sourceShortSide <= 240) return 350_000;
        if (sourceShortSide <= 360) return 600_000;
        if (sourceShortSide <= 480) return 950_000;
        if (sourceShortSide <= 720) return 1_800_000;
        return MAX_VERIFICATION_VIDEO_BITRATE;
    }

    static int verificationMinimumVideoBitrate(int sourceShortSide) {
        if (sourceShortSide <= 240) return 150_000;
        if (sourceShortSide <= 360) return 250_000;
        if (sourceShortSide <= 480) return 400_000;
        if (sourceShortSide <= 720) return 800_000;
        return MIN_VERIFICATION_1080P_BITRATE;
    }

    static int longVideoMetadataReserveBytes(int sourceShortSide, long durationMs) {
        if (sourceShortSide > 720) return MP4_FRONT_METADATA_RESERVE_BYTES;
        long estimatedMetadataBytes =
                durationMs * LONG_VIDEO_REFERENCE_FRAME_RATE *
                        LONG_VIDEO_LOW_RES_METADATA_RESERVE_PER_FRAME_BYTES / 1_000L;
        return (int) Math.min(
                MP4_FRONT_METADATA_RESERVE_BYTES,
                Math.max(LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES, estimatedMetadataBytes)
        );
    }

    static int longVideoQualityTargetBitrate(
            long sourceBytes,
            long durationMs,
            int audioBitrate,
            int qualityTargetBitrate,
            int minimumVideoBitrate
    ) {
        if (qualityTargetBitrate <= 0) return qualityTargetBitrate;
        if (sourceBytes <= 0L || durationMs <= 0L) {
            return Math.max(minimumVideoBitrate, qualityTargetBitrate);
        }
        long averageSourceBitrate = sourceBytes * 8_000L / durationMs;
        long sourceVideoBitrate = Math.max(1L, averageSourceBitrate - audioBitrate);
        return (int) Math.min(qualityTargetBitrate, sourceVideoBitrate);
    }

    private int activeMaxVideoBitrate(int shortSide) {
        if (activeLongVideoFlow) {
            return longVideoTargetBitrateForShortSide(shortSide, activeLongVideoMimeType);
        }
        if ("reel".equals(activeProfile)) {
            int maxBitrate = shortSide <= 720
                    ? REEL_720P_MAX_BITRATE
                    : MimeTypes.VIDEO_H265.equals(activeReelMimeType)
                    ? REEL_1080P_HEVC_MAX_BITRATE
                    : REEL_1080P_H264_MAX_BITRATE;
            return activeReelBitrateCeiling > 0
                    ? Math.min(maxBitrate, activeReelBitrateCeiling)
                    : maxBitrate;
        }
        if ("moment".equals(activeProfile)) {
            int maxBitrate;
            if (shortSide <= 480) {
                maxBitrate = MimeTypes.VIDEO_H265.equals(activeMomentMimeType)
                        ? MOMENT_LOW_RES_HEVC_MAX_BITRATE
                        : MOMENT_LOW_RES_H264_MAX_BITRATE;
            } else if (shortSide <= 720) {
                maxBitrate = MimeTypes.VIDEO_H265.equals(activeMomentMimeType)
                        ? MOMENT_720P_HEVC_MAX_BITRATE
                        : MOMENT_720P_H264_MAX_BITRATE;
            } else {
                maxBitrate = MimeTypes.VIDEO_H265.equals(activeMomentMimeType)
                        ? MOMENT_1080P_HEVC_MAX_BITRATE
                        : MOMENT_1080P_H264_MAX_BITRATE;
            }
            return activeMomentBitrateCeiling > 0
                    ? Math.min(maxBitrate, activeMomentBitrateCeiling)
                    : maxBitrate;
        }
        if ("chat".equals(activeProfile)) return chatMaxVideoBitrateForShortSide(shortSide);
        if ("verification".equals(activeProfile)) return verificationMaxVideoBitrate(shortSide);
        return MAX_CHAT_VIDEO_BITRATE;
    }

    static int chatMaxVideoBitrateForShortSide(int shortSide) {
        if (shortSide <= 480) return 900_000;
        if (shortSide <= 720) return 1_600_000;
        return CHAT_1080P_MAX_VIDEO_BITRATE;
    }

    private int activeMetadataReserveBytes() {
        if (activeLongVideoFlow) {
            return longVideoMetadataReserveBytes(
                    activeLongVideoSourceShortSide,
                    activeLongVideoDurationMs
            );
        }
        return "longVideo".equals(activeProfile)
                ? MP4_FRONT_METADATA_RESERVE_BYTES
                : 512_000;
    }

    private boolean profileMayReuseCompliantSource() {
        return "moment".equals(activeProfile) || "chat".equals(activeProfile) ||
                "verification".equals(activeProfile);
    }

    private boolean sourceMeetsProfileConstraints(
            int width,
            int height,
            long durationMs,
            long sourceSizeBytes
    ) {
        if (activeLongVideoFlow || durationMs <= 0 || sourceSizeBytes <= 0 ||
                sourceSizeBytes > maxEncodedOutputBytes() ||
                Math.min(width, height) > activeMaxShortSide()) {
            return false;
        }
        long averageBitrate = sourceSizeBytes * 8_000L / durationMs;
        return averageBitrate <= activeMaxVideoBitrate(Math.min(width, height)) +
                activeAudioBitrate(durationMs, maxEncodedOutputBytes());
    }

    private static String normalizedProfile(String profile) {
        if ("moment".equals(profile) || "chat".equals(profile) ||
                "verification".equals(profile)) return profile;
        return "reel".equals(profile) ? profile : "reel";
    }

    private static long maxInputBytesForProfile(String profile) {
        if ("moment".equals(profile)) return MOMENT_MAX_INPUT_BYTES;
        if ("chat".equals(profile)) return CHAT_MAX_INPUT_BYTES;
        if ("verification".equals(profile)) return VERIFICATION_MAX_INPUT_BYTES;
        if ("reel".equals(profile)) return REEL_MAX_INPUT_BYTES;
        return MAX_INPUT_BYTES;
    }

    private static String inputSizeError(String profile) {
        if ("reel".equals(profile)) {
            return "Reel video must be under 500 MB. Please select a smaller video.";
        }
        if ("moment".equals(profile)) return "Moment video must be under 300 MB.";
        if ("chat".equals(profile)) return "Chat video must be 100 MB or smaller.";
        if ("verification".equals(profile)) return "Maximum video upload limit is 200 MB.";
        return "The selected video could not be transferred for compression.";
    }

    private static int targetVideoBitrate(
            long durationMs,
            long targetOutputBytes,
            int qualityCeiling,
            int minimumBitrate,
            int audioBitrate,
            long metadataReserve
    ) {
        long mediaBytes = Math.max(
                1L,
                targetOutputBytes - metadataReserve
        );
        // Reserve 15% for muxer/encoder overhead so the actual file stays
        // inside the requested output budget instead of only the nominal bitrate.
        long totalBitrateBudget = (mediaBytes * 8_000L * 100L) / (durationMs * 115L);
        long videoBitrateBudget = totalBitrateBudget - audioBitrate;
        return (int) Math.max(
                minimumBitrate,
                Math.min((long) qualityCeiling, videoBitrateBudget)
        );
    }

    static int longVideoAudioBitrate(long durationMs, long targetOutputBytes) {
        return 96_000;
    }

    static int longVideoMinimumVideoBitrate(long durationMs, long targetOutputBytes) {
        int audioBitrate = longVideoAudioBitrate(durationMs, targetOutputBytes);
        return longVideoMinimumVideoBitrate(
                durationMs,
                targetOutputBytes,
                audioBitrate,
                720
        );
    }

    private static int longVideoMinimumVideoBitrate(
            long durationMs,
            long targetOutputBytes,
            int audioBitrate,
            int outputShortSide
    ) {
        return longVideoMinimumBitrateForShortSide(outputShortSide);
    }

    static long estimateMinimumLongVideoOutputBytes(
            long durationMs,
            int combinedTrackBitrate,
            long metadataReserve
    ) {
        long estimatedMediaBytes = durationMs * (long) combinedTrackBitrate / 8_000L;
        return estimatedMediaBytes * 115L / 100L + metadataReserve;
    }

    private static long outputBitrateBudget(
            long durationMs,
            long targetOutputBytes,
            long metadataReserve
    ) {
        if (durationMs <= 0 || targetOutputBytes <= metadataReserve) return 0L;
        long mediaBytes = targetOutputBytes - metadataReserve;
        return (mediaBytes * 8_000L * 100L) / (durationMs * 115L);
    }

    private static int parseMetadata(MediaMetadataRetriever retriever, int key) {
        try {
            String value = retriever.extractMetadata(key);
            return value == null ? 0 : Integer.parseInt(value);
        } catch (Exception ignored) {
            return 0;
        }
    }

    private static long parseMetadataLong(MediaMetadataRetriever retriever, int key) {
        try {
            String value = retriever.extractMetadata(key);
            return value == null ? 0L : Long.parseLong(value);
        } catch (Exception ignored) {
            return 0L;
        }
    }

    private static int even(int value) {
        return Math.max(2, value - (value % 2));
    }

    private static boolean hasFastStartLayout(File file) {
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            long position = 0;
            long length = input.length();
            boolean mediaDataSeen = false;
            int scanned = 0;
            while (position + 8 <= length && scanned < 16 * 1024 * 1024) {
                input.seek(position);
                long boxSize = Integer.toUnsignedLong(input.readInt());
                int type = input.readInt();
                boolean extendedSize = boxSize == 1;
                if (extendedSize) {
                    boxSize = input.readLong();
                    position += 16;
                } else {
                    position += 8;
                }
                long headerSize = extendedSize ? 16 : 8;
                if (boxSize <= 0 || position - headerSize + boxSize > length) {
                    return false;
                }
                if (type == 0x6d646174) mediaDataSeen = true; // mdat
                if (type == 0x6d6f6f76) return !mediaDataSeen; // moov
                long advance = boxSize - headerSize;
                if (advance <= 0) return false;
                position += advance;
                scanned += (int) Math.min(Integer.MAX_VALUE, boxSize);
            }
            return false;
        } catch (IOException error) {
            return false;
        }
    }
}