package com.yourworld.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;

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
import androidx.media3.common.Format;
import androidx.media3.common.Metadata;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.effect.Presentation;
import androidx.media3.muxer.Mp4Muxer;
import androidx.media3.muxer.BufferInfo;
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
import java.nio.ByteBuffer;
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
    static final long MAX_LONG_VIDEO_OUTPUT_BYTES = 500_000_000L;
    private static final long MIN_FREE_STORAGE_BYTES = 400_000_000L;
    private static final String LONG_VIDEO_SIZE_LIMIT_MESSAGE =
            "Maximum video upload limit is 2 GB.";
    private static final String LOW_STORAGE_MESSAGE =
            "Please free up device storage and try again.";
    private static final long REEL_MAX_OUTPUT_BYTES = 40_000_000L;
    private static final long REEL_MIN_OUTPUT_TARGET_BYTES = 4_000_000L;
    private static final long REEL_MAX_INPUT_BYTES = 500L * 1024L * 1024L;
    private static final long MOMENT_MAX_INPUT_BYTES = 200_000_000L;
    private static final long CHAT_MAX_INPUT_BYTES = 200_000_000L;
    private static final long VERIFICATION_MAX_INPUT_BYTES = 200_000_000L;
    private static final long MOMENT_MAX_OUTPUT_BYTES = 20_000_000L;
    private static final long CHAT_MAX_OUTPUT_BYTES = 20_000_000L;
    private static final long VERIFICATION_MAX_OUTPUT_BYTES = 25_000_000L;
    private static final long MAX_INPUT_BYTES = 2_000_000_000L;
    private static final int MIN_VIDEO_BITRATE = 150_000;
    private static final int MIN_REEL_VIDEO_BITRATE = 150_000;
    private static final int MIN_LONG_VIDEO_TRACK_BITRATE = 64_000;
    private static final int MIN_LONG_VIDEO_720P_BITRATE = 1_200_000;
    private static final int MIN_LONG_VIDEO_1080P_BITRATE = 1_800_000;
    static final int LONG_VIDEO_QUALITY_TARGET_BITRATE = 5_000_000;
    private static final int COMPACT_AUDIO_BITRATE = 128_000;
    private static final int REEL_AUDIO_BITRATE = 96_000;
    private static final int MIN_COMPACT_VIDEO_BITRATE = 300_000;
    private static final int MAX_CHAT_VIDEO_BITRATE = 4_000_000;
    private static final int MAX_MOMENT_VIDEO_BITRATE = 4_000_000;
    private static final int MAX_VERIFICATION_VIDEO_BITRATE = 3_600_000;
    private static final int MIN_VERIFICATION_1080P_BITRATE = 1_200_000;
    private static final int MAX_REEL_VIDEO_BITRATE = 3_000_000;
    private static final int TRANSFER_CHUNK_MAX_BYTES = 1_048_576;
    private static final long PREPARATION_IDLE_TIMEOUT_MS = 15L * 60L * 1_000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object transferLock = new Object();
    private volatile PluginCall activeCall;
    private volatile PluginCall preparationWatchdogCall;
    private Transformer activeTransformer;
    private File activeOutput;
    private File activeInputFile;
    private File stagedTransferFile;
    private String stagedTransferId;
    private String stagedTransferContentType;
    private String stagedTransferProfile;
    private String activeInputContentType;
    private long activeSourceSizeBytes;
    private int activeSourceShortSide;
    private long stagedTransferExpectedBytes;
    private long stagedTransferReceivedBytes;
    private String activeProfile = "reel";
    private int activeLongVideoSourceShortSide;
    private long activeLongVideoDurationMs;
    private boolean fallbackInProgress;
    private boolean activeLongVideoFlow;
    private boolean activeStorageFallback;
    private boolean activeReelCompatibilityMode;
    private boolean activeReelCompatibilityRetryUsed;
    private boolean activeReelSourceStagingRetryUsed;
    private boolean activeLongVideoSourceStagingRetryUsed;
    private int lastOptimizerProgress = -1;
    private final Runnable preparationWatchdog = new Runnable() {
        @Override
        public void run() {
            PluginCall stalledCall = preparationWatchdogCall;
            if (stalledCall == null) return;
            if (activeCall != stalledCall) {
                clearPreparationWatchdog(stalledCall);
                return;
            }
            if (activeCall != stalledCall) {
                clearPreparationWatchdog(stalledCall);
                return;
            }

            Transformer stalledTransformer = activeTransformer;
            activeTransformer = null;
            if (stalledTransformer != null) {
                try {
                    stalledTransformer.cancel();
                } catch (Exception ignored) {
                    // The exporter may already have released its codec.
                }
            }
            failOptimization(
                    stalledCall,
                    "Video preparation timed out. Please select the video again.",
                    null
            );
        }
    };
    private final ProgressHolder progressHolder = new ProgressHolder();
    private final Runnable progressPoll = new Runnable() {
        @Override
        public void run() {
            Transformer current = activeTransformer;
            if (current == null) return;
            int state = current.getProgress(progressHolder);
            if (state == Transformer.PROGRESS_STATE_AVAILABLE) {
                int progress = Math.min(99, progressHolder.progress);
                if (progress != lastOptimizerProgress) {
                    lastOptimizerProgress = progress;
                    notifyProgress(progress);
                }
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
        schedulePreparationWatchdog(call);
        fallbackInProgress = false;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        activeStorageFallback = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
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
        schedulePreparationWatchdog(call);
        activeProfile = profile;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
        activeInputFile = source;
        activeInputContentType = contentType;
        fallbackInProgress = false;
        try {
            startOptimization(call, Uri.fromFile(source));
        } catch (Exception error) {
            if (!reuseCappedSourceAfterOptimizationFailure(
                    call,
                    Uri.fromFile(source),
                    error
            )) {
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
            clearPreparationWatchdog(call);
            activeCall = null;
            activeSourceSizeBytes = 0L;
            activeSourceShortSide = 0;
            fallbackInProgress = false;
            activeLongVideoFlow = false;
            activeProfile = "reel";
            JSObject response = new JSObject();
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }

        Uri input = result.getData().getData();
        try {
            startOptimization(call, input);
        } catch (Exception error) {
            if (activeLongVideoFlow) {
                handleLongVideoOptimizationError(call, input, error);
            } else {
                String message = error.getMessage();
                if (!reuseCappedSourceAfterOptimizationFailure(call, input, error)) {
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
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        PluginCall pending = activeCall;
        Transformer transformer = activeTransformer;
        File output = activeOutput;
        File inputFile = activeInputFile;
        clearPreparationWatchdog(pending);
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        activeInputFile = null;
        activeInputContentType = null;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
        activeProfile = "reel";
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
        lastOptimizerProgress = -1;
        long inputSize = contentLength(input);
        activeSourceSizeBytes = inputSize;
        activeSourceShortSide = 0;
        if (!activeLongVideoFlow && "reel".equals(activeProfile) &&
                inputSize > REEL_MAX_INPUT_BYTES) {
            throw new IOException("Reel video must be under 500 MB");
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
        if (rotation == 90 || rotation == 270) {
            int swap = width;
            width = height;
            height = swap;
        }
        final int sourceWidth = width;
        final int sourceHeight = height;
        int sourceShortSide = Math.min(width, height);
        activeSourceShortSide = sourceShortSide;
        if (activeLongVideoFlow) {
            activeLongVideoSourceShortSide = sourceShortSide;
            activeLongVideoDurationMs = durationMs;
        }
        int maxShortSide = activeLongVideoFlow
                ? longVideoTargetShortSide(sourceShortSide)
                : activeMaxShortSide();
        int maxVideoBitrate = activeMaxVideoBitrate(Math.min(width, height));
        long desiredOutputBytes = targetOutputBytes(inputSize);
        int audioBitrate = activeAudioBitrate(durationMs, desiredOutputBytes);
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
            if (inputSize > 0 &&
                    inputSize <= maxEncodedOutputBytes() &&
                    sourceShortSide > 720 &&
                    sourceShortSide <= MAX_SHORT_SIDE &&
                    averageSourceBitrate <= maxVideoBitrate + audioBitrate) {
                copyOriginalToCache(call, input, inputSize);
                return;
            }
            longVideoQualityBitrate = longVideoQualityTargetBitrate(
                    inputSize,
                    durationMs,
                    audioBitrate,
                    maxVideoBitrate,
                    minimumVideoBitrate
            );
            targetOutputBytes = estimateMinimumLongVideoOutputBytes(
                    durationMs,
                    longVideoQualityBitrate + audioBitrate,
                    activeMetadataReserveBytes()
            );
            if (targetOutputBytes > maxEncodedOutputBytes()) {
                throw new IOException(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
            }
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

        long estimatedOutputBytes =
                (durationMs * ((long) targetBitrate + audioBitrate) / 8_000L * 115L / 100L)
                        + activeMetadataReserveBytes();
        if (!activeLongVideoFlow && cacheDir.getUsableSpace() < estimatedOutputBytes) {
            throw new IOException("There is not enough free device storage to optimize this video.");
        }
        File output = new File(cacheDir, "yw-optimized-" + System.currentTimeMillis() + ".mp4");
        output.delete();
        activeOutput = output;

        VideoEncoderSettings videoSettings = new VideoEncoderSettings.Builder()
                .setBitrate(targetBitrate)
                .setiFrameIntervalSeconds(2f)
                .build();
        AudioEncoderSettings audioSettings = new AudioEncoderSettings.Builder()
                .setBitrate(audioBitrate)
                .build();
        DefaultEncoderFactory encoderFactory = new DefaultEncoderFactory.Builder(getContext())
                .setRequestedVideoEncoderSettings(videoSettings)
                .setRequestedAudioEncoderSettings(audioSettings)
                .setEnableFallback(true)
                .build();

        Transformer transformer = new Transformer.Builder(getContext())
                .setVideoMimeType(MimeTypes.VIDEO_H264)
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
                        } else if (!reuseCappedSourceAfterOptimizationFailure(
                                call,
                                input,
                                exportException
                        )) {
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
        final long copyLimit = maxEncodedOutputBytes();
        final String copyLimitError = activeLongVideoFlow
                ? LONG_VIDEO_SIZE_LIMIT_MESSAGE
                : inputSizeError(activeProfile);
        final String activeCopyContentType = activeInputContentType;
        String contentType = activeCopyContentType;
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
                    schedulePreparationWatchdog(call);
                    copied += read;
                    if (copied > copyLimit) {
                        throw new IOException(copyLimitError);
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

    static boolean shouldReuseOriginalLongVideo(
            long sourceSizeBytes,
            long optimizedSizeBytes,
            int sourceShortSide
    ) {
        return shouldReuseCappedVideoSource(
                sourceSizeBytes,
                optimizedSizeBytes,
                MAX_LONG_VIDEO_OUTPUT_BYTES,
                sourceShortSide,
                MAX_SHORT_SIDE
        );
    }

    static boolean shouldReuseCappedVideoSource(
            long sourceSizeBytes,
            long optimizedSizeBytes,
            long maxOutputBytes,
            int sourceShortSide,
            int maxShortSide
    ) {
        return canFallbackToCappedSource(
                sourceSizeBytes,
                maxOutputBytes,
                sourceShortSide,
                maxShortSide
        ) && optimizedSizeBytes >= sourceSizeBytes;
    }

    static boolean canFallbackToCappedSource(
            long sourceSizeBytes,
            long maxOutputBytes,
            int sourceShortSide,
            int maxShortSide
    ) {
        return sourceSizeBytes > 0L &&
                sourceSizeBytes <= maxOutputBytes &&
                sourceShortSide > 0 &&
                sourceShortSide <= maxShortSide;
    }

    static boolean shouldFallbackAfterOptimizationError(
            Throwable failure,
            long sourceSizeBytes,
            long maxOutputBytes,
            int sourceShortSide,
            int maxShortSide
    ) {
        return failure != null && canFallbackToCappedSource(
                sourceSizeBytes,
                maxOutputBytes,
                sourceShortSide,
                maxShortSide
        );
    }

    static boolean canUseReelCompatibilityOutput(
            long outputSizeBytes,
            long maxOutputBytes
    ) {
        return outputSizeBytes > 0L && outputSizeBytes <= maxOutputBytes;
    }

    private boolean reuseCappedSourceAfterOptimizationFailure(
            PluginCall call,
            Uri input
    ) {
        return reuseCappedSourceAfterOptimizationFailure(call, input, null);
    }

    private boolean reuseCappedSourceAfterOptimizationFailure(
            PluginCall call,
            Uri input,
            @Nullable Throwable failure
    ) {
        if (activeCall != call || fallbackInProgress) return activeCall == call;
        boolean sourceIsSafe = failure == null
                ? canFallbackToCappedSource(
                        activeSourceSizeBytes,
                        maxEncodedOutputBytes(),
                        activeSourceShortSide,
                        activeMaxShortSide()
                )
                : shouldFallbackAfterOptimizationError(
                        failure,
                        activeSourceSizeBytes,
                        maxEncodedOutputBytes(),
                        activeSourceShortSide,
                        activeMaxShortSide()
                );
        if (!sourceIsSafe) return false;
        if (activeLongVideoFlow &&
                getContext().getCacheDir().getUsableSpace() < MIN_FREE_STORAGE_BYTES) return false;

        fallbackInProgress = true;
        mainHandler.removeCallbacks(progressPoll);
        Transformer transformer = activeTransformer;
        activeTransformer = null;
        if (transformer != null) {
            try {
                transformer.cancel();
            } catch (Exception ignored) {
                // The failed export may already have released its codec.
            }
        }
        File optimized = activeOutput;
        activeOutput = null;
        if (optimized != null) optimized.delete();
        Log.i(
                "VideoOptimizer",
                "Keeping the source video because optimization failed or exceeded its profile size cap."
        );
        try {
            copyOriginalToCache(call, input, activeSourceSizeBytes);
        } catch (Exception error) {
            failOptimization(
                    call,
                    error.getMessage() == null
                            ? "Could not prepare the capped source video."
                            : error.getMessage(),
                    error
            );
        }
        return true;
    }

    private void schedulePreparationWatchdog(PluginCall call) {
        if (call == null || activeCall != call) return;
        preparationWatchdogCall = call;
        mainHandler.removeCallbacks(preparationWatchdog);
        mainHandler.postDelayed(preparationWatchdog, PREPARATION_IDLE_TIMEOUT_MS);
    }

    private void clearPreparationWatchdog(PluginCall call) {
        if (call == null || preparationWatchdogCall != call) return;
        preparationWatchdogCall = null;
        mainHandler.removeCallbacks(preparationWatchdog);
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
        clearPreparationWatchdog(call);
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        activeProfile = "reel";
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
                    Muxer muxer = new Mp4Muxer.Builder(new FileOutputStream(path))
                            .setAttemptStreamableOutputEnabled(true)
                            .experimentalSetFreeSpaceAfterFileTypeBox(
                                    activeMetadataReserveBytes()
                            )
                            .build();
                    return new Muxer() {
                        @Override
                        public int addTrack(Format format) throws MuxerException {
                            return muxer.addTrack(format);
                        }

                        @Override
                        public void writeSampleData(
                                int trackIndex,
                                ByteBuffer data,
                                BufferInfo bufferInfo
                        ) throws MuxerException {
                            muxer.writeSampleData(trackIndex, data, bufferInfo);
                        }

                        @Override
                        public void addMetadataEntry(Metadata.Entry metadata) {
                            try {
                                muxer.addMetadataEntry(metadata);
                            } catch (IllegalArgumentException error) {
                                if (!isUnsupportedMuxerMetadataError(error)) throw error;
                                Log.w(
                                        "VideoOptimizer",
                                        "Dropping unsupported source metadata: " +
                                                metadata.getClass().getSimpleName()
                                );
                            }
                        }

                        @Override
                        public void close() throws MuxerException {
                            muxer.close();
                        }
                    };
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

            @Override
            public boolean supportsWritingNegativeTimestampsInEditList() {
                return supportedTypes.supportsWritingNegativeTimestampsInEditList();
            }
        };
    }

    static boolean isUnsupportedMuxerMetadataError(IllegalArgumentException error) {
        return error != null && "Unsupported metadata".equals(error.getMessage());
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
                : maxEncodedOutputBytes();
        boolean reelOutput = "reel".equals(activeProfile);
        boolean validOptimizedOutput =
                output.isFile() &&
                        output.length() > 0 &&
                        output.length() <= maxOutputForSource &&
                        (sourceSizeBytes <= 0 || output.length() < sourceSizeBytes) &&
                        (reelOutput || hasFastStartLayout(output));
        if (!validOptimizedOutput &&
                reuseCappedSourceAfterOptimizationFailure(call, input)) return;
        if (!validOptimizedOutput &&
                reelOutput &&
                activeReelCompatibilityMode &&
                output.isFile() &&
                canUseReelCompatibilityOutput(
                        output.length(),
                        maxEncodedOutputBytes()
                )) {
            Log.w(
                    "VideoOptimizer",
                    "Using the capped Reel compatibility output; the server will prepare fast-start playback."
            );
            validOptimizedOutput = true;
        }
        if (activeLongVideoFlow && output.isFile() &&
                output.length() > MAX_LONG_VIDEO_OUTPUT_BYTES) {
            failWithoutOriginalFallback(
                    call,
                    new IOException(LONG_VIDEO_SIZE_LIMIT_MESSAGE)
            );
            return;
        }
        if (!validOptimizedOutput) {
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
        clearPreparationWatchdog(call);
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        fallbackInProgress = false;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        activeProfile = "reel";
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
        if (reuseCappedSourceAfterOptimizationFailure(call, input, cause)) return;
        if (!activeReelCompatibilityRetryUsed) {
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

        if (!activeReelSourceStagingRetryUsed &&
                "content".equalsIgnoreCase(input.getScheme())) {
            activeReelSourceStagingRetryUsed = true;
            discardActiveOutput();
            stageReelSourceAndRetry(call, input);
            return;
        }

        String detail = cause == null ? null : describeOptimizationFailure(cause);
        String message = detail == null || detail.trim().isEmpty()
                ? "Video optimization failed. Please try a different video or free device storage."
                : "Video optimization failed: " + detail.trim();
        Log.e("VideoOptimizer", "Reel optimization failed after compatibility retries", cause);
        failOptimization(call, message, cause);
    }

    private void stageReelSourceAndRetry(PluginCall call, Uri input) {
        long expectedSize = contentLength(input);
        if (expectedSize > REEL_MAX_INPUT_BYTES) {
            failOptimization(call, "Reel video must be under 500 MB", null);
            return;
        }
        long requiredCacheBytes =
                Math.max(0L, expectedSize) + REEL_MAX_OUTPUT_BYTES + 8L * 1024L * 1024L;
        if (getContext().getCacheDir().getUsableSpace() < requiredCacheBytes) {
            failOptimization(
                    call,
                    "There is not enough free device storage to prepare this Reel.",
                    null
            );
            return;
        }
        File staged = new File(
                getContext().getCacheDir(),
                "yw-reel-source-" + System.currentTimeMillis() + ".tmp"
        );
        new Thread(() -> {
            try (InputStream source = openInputStream(input);
                 FileOutputStream target = new FileOutputStream(staged)) {
                if (source == null) {
                    throw new IOException("The selected video could not be opened.");
                }
                long copied = copyBoundedInputStream(source, target, REEL_MAX_INPUT_BYTES);
                if (copied <= 0L || (expectedSize > 0L && copied != expectedSize)) {
                    throw new IOException("The selected video could not be copied completely.");
                }
                target.getFD().sync();
            } catch (Exception error) {
                staged.delete();
                mainHandler.post(() -> failOptimization(
                        call,
                        error.getMessage() == null
                                ? "Could not prepare the selected Reel video."
                                : error.getMessage(),
                        error
                ));
                return;
            }
            mainHandler.post(() -> {
                if (activeCall != call) {
                    staged.delete();
                    return;
                }
                activeInputFile = staged;
                activeInputContentType = getContext().getContentResolver().getType(input);
                try {
                    startOptimization(call, Uri.fromFile(staged));
                } catch (Exception error) {
                    String message = error.getMessage();
                    if (!reuseCappedSourceAfterOptimizationFailure(
                            call,
                            Uri.fromFile(staged),
                            error
                    )) {
                        failOptimization(
                                call,
                                message == null || message.trim().isEmpty()
                                        ? "Could not prepare this video for upload."
                                        : message,
                                error
                        );
                    }
                }
            });
        }, "YourWorld-reel-source-stage").start();
    }

    static long copyBoundedInputStream(
            InputStream source,
            java.io.OutputStream target,
            long maxBytes
    ) throws IOException {
        byte[] buffer = new byte[256 * 1024];
        long copied = 0L;
        int read;
        while ((read = source.read(buffer)) != -1) {
            if (copied + read > maxBytes) {
                throw new IOException("Reel video must be under 500 MB");
            }
            target.write(buffer, 0, read);
            copied += read;
        }
        return copied;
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
        } else if (cause != null && cause.getMessage() != null &&
                !cause.getMessage().trim().isEmpty()) {
            message = describeOptimizationFailure(cause);
        } else {
            message = "Video optimization failed. The original video was not uploaded.";
        }
        if (activeLongVideoFlow && cause != null) {
            Log.e("VideoOptimizer", "Long Video optimization failed", cause);
        }
        failOptimization(call, message, cause);
    }

    static String describeOptimizationFailure(Throwable cause) {
        if (cause == null) return "Unknown video optimization error.";
        String errorCode = cause instanceof ExportException
                ? ((ExportException) cause).getErrorCodeName()
                : null;
        Throwable root = cause;
        for (int depth = 0; depth < 8 && root.getCause() != null && root.getCause() != root; depth++) {
            root = root.getCause();
        }
        String rootMessage = root.getMessage();
        String detail = root.getClass().getSimpleName();
        if (rootMessage != null && !rootMessage.trim().isEmpty()) {
            detail += ": " + rootMessage.trim().replaceAll("\\s+", " ");
        }
        if (errorCode != null && !errorCode.equals("invalid error code")) {
            detail = errorCode + " — " + detail;
        }
        return detail.length() > 180 ? detail.substring(0, 177) + "..." : detail;
    }

    private void handleLongVideoOptimizationError(
            PluginCall call,
            Uri input,
            Throwable cause
    ) {
        if (activeCall != call) return;
        if (reuseCappedSourceAfterOptimizationFailure(call, input, cause)) return;
        String causeMessage = cause == null ? null : cause.getMessage();
        if (!activeLongVideoFlow ||
                activeLongVideoSourceStagingRetryUsed ||
                !"content".equalsIgnoreCase(input.getScheme()) ||
                LONG_VIDEO_SIZE_LIMIT_MESSAGE.equals(causeMessage) ||
                LOW_STORAGE_MESSAGE.equals(causeMessage)) {
            failWithoutOriginalFallback(call, cause);
            return;
        }

        long expectedSize = contentLength(input);
        if (expectedSize > MAX_INPUT_BYTES) {
            failWithoutOriginalFallback(
                    call,
                    new IOException(LONG_VIDEO_SIZE_LIMIT_MESSAGE)
            );
            return;
        }
        File cacheDir = getContext().getCacheDir();
        long outputAndWorkingReserve = MAX_LONG_VIDEO_OUTPUT_BYTES + MIN_FREE_STORAGE_BYTES;
        long requiredSpace = Math.max(0L, expectedSize) + outputAndWorkingReserve;
        if (cacheDir.getUsableSpace() < requiredSpace) {
            failWithoutOriginalFallback(call, new IOException(LOW_STORAGE_MESSAGE));
            return;
        }

        activeLongVideoSourceStagingRetryUsed = true;
        discardActiveOutput();
        File staged = new File(
                cacheDir,
                "yw-long-video-source-" + System.currentTimeMillis() + ".mp4"
        );
        activeInputFile = staged;
        new Thread(() -> {
            long copied = 0L;
            try (InputStream source = openInputStream(input);
                 FileOutputStream target = new FileOutputStream(staged)) {
                byte[] buffer = new byte[1024 * 1024];
                int read;
                while ((read = source.read(buffer)) != -1) {
                    if (activeCall != call) {
                        throw new IOException("Video optimization was cancelled.");
                    }
                    schedulePreparationWatchdog(call);
                    if (copied + read > MAX_INPUT_BYTES) {
                        throw new IOException(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
                    }
                    if (cacheDir.getUsableSpace() < read + outputAndWorkingReserve) {
                        throw new IOException(LOW_STORAGE_MESSAGE);
                    }
                    target.write(buffer, 0, read);
                    copied += read;
                    if (expectedSize > 0L) {
                        notifyProgress((int) Math.min(15L, copied * 15L / expectedSize));
                    }
                }
                if (copied <= 0L || (expectedSize > 0L && copied != expectedSize)) {
                    throw new IOException("The selected video could not be copied completely.");
                }
                target.getFD().sync();
            } catch (Exception error) {
                staged.delete();
                mainHandler.post(() -> failWithoutOriginalFallback(call, error));
                return;
            }

            mainHandler.post(() -> {
                if (activeCall != call) {
                    staged.delete();
                    return;
                }
                activeInputContentType = getContext().getContentResolver().getType(input);
                try {
                    startOptimization(call, Uri.fromFile(staged));
                } catch (Exception retryError) {
                    handleLongVideoOptimizationError(call, Uri.fromFile(staged), retryError);
                }
            });
        }, "YourWorld-long-video-source-stage").start();
    }

    private void failOptimization(PluginCall call, String message, @Nullable Throwable error) {
        if (activeCall != call) return;
        clearPreparationWatchdog(call);
        mainHandler.removeCallbacks(progressPoll);
        File output = activeOutput;
        activeCall = null;
        activeTransformer = null;
        activeOutput = null;
        File inputFile = activeInputFile;
        activeInputFile = null;
        activeInputContentType = null;
        activeSourceSizeBytes = 0L;
        activeSourceShortSide = 0;
        fallbackInProgress = false;
        activeStorageFallback = false;
        activeLongVideoFlow = false;
        activeReelCompatibilityMode = false;
        activeReelCompatibilityRetryUsed = false;
        activeReelSourceStagingRetryUsed = false;
        activeLongVideoSourceStagingRetryUsed = false;
        activeProfile = "reel";
        if (output != null) output.delete();
        if (inputFile != null) inputFile.delete();
        if (error == null) call.reject(message);
        else call.reject(
                message,
                error instanceof Exception ? (Exception) error : new Exception(error)
        );
    }

    private void notifyProgress(int percent) {
        PluginCall call = activeCall;
        if (call != null) schedulePreparationWatchdog(call);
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
            return Math.min(
                    maxTargetBytes,
                    Math.min(inputSize, Math.max(REEL_MIN_OUTPUT_TARGET_BYTES, inputSize / 2L))
            );
        }
        if ("moment".equals(activeProfile) || "chat".equals(activeProfile)) {
            return Math.min(maxTargetBytes, Math.max(15_000_000L, inputSize / 2L));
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
        if ("reel".equals(activeProfile)) return REEL_MAX_OUTPUT_BYTES;
        return MAX_LARGE_OUTPUT_BYTES;
    }

    private long maxEncodedOutputBytes() {
        if (activeLongVideoFlow) return MAX_LONG_VIDEO_OUTPUT_BYTES;
        return activeOutputTargetBytes();
    }

    private int activeMaxShortSide() {
        if ("reel".equals(activeProfile)) return MAX_SHORT_SIDE;
        return "chat".equals(activeProfile) ? CHAT_MAX_SHORT_SIDE : MAX_SHORT_SIDE;
    }

    private int activeAudioBitrate(long durationMs, long targetOutputBytes) {
        if (!activeLongVideoFlow) {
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
                    ? MIN_REEL_VIDEO_BITRATE
                    : "verification".equals(activeProfile)
                            ? verificationMinimumVideoBitrate(outputShortSide)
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

    static int longVideoTargetBitrateForShortSide(int sourceShortSide) {
        if (sourceShortSide <= 240) return 300_000;
        if (sourceShortSide <= 360) return 450_000;
        if (sourceShortSide <= 480) return 650_000;
        if (sourceShortSide <= 720) return 1_500_000;
        return LONG_VIDEO_QUALITY_TARGET_BITRATE;
    }

    static int longVideoMinimumBitrateForShortSide(int sourceShortSide) {
        if (sourceShortSide <= 240) return 150_000;
        if (sourceShortSide <= 360) return 300_000;
        if (sourceShortSide <= 480) return 500_000;
        if (sourceShortSide <= 720) return MIN_LONG_VIDEO_720P_BITRATE;
        return MIN_LONG_VIDEO_1080P_BITRATE;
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
        long sourceVideoBitrate = Math.max(
                minimumVideoBitrate,
                averageSourceBitrate - audioBitrate
        );
        return (int) Math.max(
                minimumVideoBitrate,
                Math.min(qualityTargetBitrate, sourceVideoBitrate)
        );
    }

    private int activeMaxVideoBitrate(int shortSide) {
        if (activeLongVideoFlow) return longVideoTargetBitrateForShortSide(shortSide);
        if ("reel".equals(activeProfile)) {
            return activeReelCompatibilityMode ? 1_000_000 : MAX_REEL_VIDEO_BITRATE;
        }
        if ("moment".equals(activeProfile)) return MAX_MOMENT_VIDEO_BITRATE;
        if ("chat".equals(activeProfile)) return MAX_CHAT_VIDEO_BITRATE;
        if ("verification".equals(activeProfile)) return verificationMaxVideoBitrate(shortSide);
        return MAX_MOMENT_VIDEO_BITRATE;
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
        if ("reel".equals(profile)) return "Reel video must be under 500 MB";
        if ("moment".equals(profile)) return "Moment videos must be 200 MB or smaller.";
        if ("chat".equals(profile)) return "Chat videos must be 200 MB or smaller.";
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
        long totalBitrateBudget = outputBitrateBudget(
                durationMs,
                targetOutputBytes,
                MP4_FRONT_METADATA_RESERVE_BYTES
        );
        return totalBitrateBudget >= MIN_LONG_VIDEO_1080P_BITRATE + 96_000L
                ? 96_000
                : MIN_LONG_VIDEO_TRACK_BITRATE;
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