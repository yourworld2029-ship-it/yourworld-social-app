package com.yourworld.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import org.junit.Test;

public class VideoOptimizerPluginTest {

    @Test
    public void reelCompatibilityCopyPreservesTheWholeSourceWithinItsInputLimit() throws Exception {
        byte[] source = new byte[] { 1, 2, 3, 4, 5 };
        ByteArrayOutputStream output = new ByteArrayOutputStream();

        long copied = VideoOptimizerPlugin.copyBoundedInputStream(
                new ByteArrayInputStream(source),
                output,
                source.length
        );

        assertEquals(source.length, copied);
        assertEquals(source.length, output.size());
        assertArrayEquals(source, output.toByteArray());
    }

    @Test
    public void reelCompatibilityCopyRejectsAnInputThatExceedsTheLimit() {
        ByteArrayOutputStream output = new ByteArrayOutputStream();

        IOException error = assertThrows(
                IOException.class,
                () -> VideoOptimizerPlugin.copyBoundedInputStream(
                        new ByteArrayInputStream(new byte[] { 1, 2, 3 }),
                        output,
                        2
                )
        );

        assertEquals("Reel video must be under 500 MB", error.getMessage());
        assertEquals(0, output.size());
    }

    @Test
    public void optimizerDiagnosticsExposeTheNestedMedia3RuntimeCause() {
        RuntimeException error = new RuntimeException(
                "Unexpected runtime error",
                new IllegalStateException("video encoder initialization failed")
        );

        String details = VideoOptimizerPlugin.describeOptimizationFailure(error);

        assertTrue(details.contains("IllegalStateException"));
        assertTrue(details.contains("video encoder initialization failed"));
    }

    @Test
    public void muxerOnlyDropsMetadataMarkedUnsupported() {
        assertTrue(VideoOptimizerPlugin.isUnsupportedMuxerMetadataError(
                new IllegalArgumentException("Unsupported metadata")
        ));
        assertTrue(!VideoOptimizerPlugin.isUnsupportedMuxerMetadataError(
                new IllegalArgumentException("Invalid track format")
        ));
    }

    @Test
    public void qualityTargetCanProduceSmall1080pOutputWithoutFillingTheCeiling() {
        long durationMs = 3L * 60L * 1_000L;
        int audioBitrate = 96_000;
        int videoBitrate = VideoOptimizerPlugin.longVideoQualityTargetBitrate(
                2_000_000_000L,
                durationMs,
                audioBitrate,
                VideoOptimizerPlugin.LONG_VIDEO_QUALITY_TARGET_BITRATE,
                1_800_000
        );
        long estimatedBytes = VideoOptimizerPlugin.estimateMinimumLongVideoOutputBytes(
                durationMs,
                videoBitrate + audioBitrate,
                8L * 1024L * 1024L
        );

        assertEquals(VideoOptimizerPlugin.LONG_VIDEO_QUALITY_TARGET_BITRATE, videoBitrate);
        assertTrue(estimatedBytes >= 80_000_000L);
        assertTrue(estimatedBytes <= 150_000_000L);
        assertEquals(500_000_000L, VideoOptimizerPlugin.MAX_LONG_VIDEO_OUTPUT_BYTES);
    }

    @Test
    public void longVideoOutputNeverDownscalesBelow1080pBecauseOfTheSizeCeiling() {
        assertEquals(1_080, VideoOptimizerPlugin.longVideoTargetShortSide(1_920));
        assertEquals(720, VideoOptimizerPlugin.longVideoTargetShortSide(720));
        assertEquals(240, VideoOptimizerPlugin.longVideoTargetShortSide(240));
    }

    @Test
    public void longVideoKeepsCappedSourceWhenReencodingWouldIncreaseItsSize() {
        assertTrue(VideoOptimizerPlugin.shouldReuseOriginalLongVideo(
                8_000_000L,
                12_000_000L,
                480
        ));
        assertTrue(VideoOptimizerPlugin.shouldReuseOriginalLongVideo(
                500_000_000L,
                520_000_000L,
                1_080
        ));
        assertTrue(!VideoOptimizerPlugin.shouldReuseOriginalLongVideo(
                8_000_000L,
                12_000_000L,
                1_440
        ));
        assertTrue(!VideoOptimizerPlugin.shouldReuseOriginalLongVideo(
                8_000_000L,
                7_000_000L,
                480
        ));
        assertTrue(!VideoOptimizerPlugin.shouldReuseOriginalLongVideo(
                500_000_001L,
                520_000_000L,
                1_080
        ));
    }

    @Test
    public void cappedSourceFallbackHonorsEachProfileSizeAndResolutionCeiling() {
        assertTrue(VideoOptimizerPlugin.shouldReuseCappedVideoSource(
                12_000_000L,
                14_000_000L,
                12_000_000L,
                720,
                720
        ));
        assertTrue(!VideoOptimizerPlugin.canFallbackToCappedSource(
                12_000_001L,
                12_000_000L,
                720,
                720
        ));
        assertTrue(VideoOptimizerPlugin.canFallbackToCappedSource(
                19_000_000L,
                20_000_000L,
                1_080,
                1_080
        ));
        assertTrue(VideoOptimizerPlugin.canFallbackToCappedSource(
                25_000_000L,
                25_000_000L,
                1_080,
                1_080
        ));
        assertTrue(!VideoOptimizerPlugin.canFallbackToCappedSource(
                10_000_000L,
                20_000_000L,
                1_440,
                1_080
        ));
    }

    @Test
    public void reelOptimizationIOExceptionFallsBackOnlyForSourceWithinReelCaps() {
        IOException optimizationFailure =
                new IOException("Could not produce a smaller Reel video.");

        assertTrue(VideoOptimizerPlugin.shouldFallbackAfterOptimizationError(
                optimizationFailure,
                11_000_000L,
                40_000_000L,
                720,
                1_080
        ));
        assertTrue(!VideoOptimizerPlugin.shouldFallbackAfterOptimizationError(
                optimizationFailure,
                41_000_000L,
                40_000_000L,
                720,
                1_080
        ));
        assertTrue(!VideoOptimizerPlugin.shouldFallbackAfterOptimizationError(
                optimizationFailure,
                11_000_000L,
                40_000_000L,
                1_440,
                1_080
        ));
    }

    @Test
    public void reelCompatibilityOutputCanMissItsTargetButNeverItsHardCap() {
        assertTrue(VideoOptimizerPlugin.canUseReelCompatibilityOutput(
                39_500_000L,
                40_000_000L
        ));
        assertTrue(!VideoOptimizerPlugin.canUseReelCompatibilityOutput(
                40_000_001L,
                40_000_000L
        ));
        assertTrue(!VideoOptimizerPlugin.canUseReelCompatibilityOutput(
                0L,
                40_000_000L
        ));
    }

    @Test
    public void lowResolutionLongVideosUseTierBitratesAndACompactOutputReserve() {
        assertEquals(1_500_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(720));
        assertEquals(650_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(480));
        assertEquals(450_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(360));
        assertEquals(300_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(240));
        assertEquals(1_200_000, VideoOptimizerPlugin.longVideoMinimumBitrateForShortSide(720));
        assertEquals(500_000, VideoOptimizerPlugin.longVideoMinimumBitrateForShortSide(480));
        assertEquals(300_000, VideoOptimizerPlugin.longVideoMinimumBitrateForShortSide(360));
        assertEquals(150_000, VideoOptimizerPlugin.longVideoMinimumBitrateForShortSide(240));

        int videoBitrate = VideoOptimizerPlugin.longVideoQualityTargetBitrate(
                50_000_000L,
                90_000L,
                96_000,
                VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(480),
                VideoOptimizerPlugin.longVideoMinimumBitrateForShortSide(480)
        );
        long estimatedOutputBytes = VideoOptimizerPlugin.estimateMinimumLongVideoOutputBytes(
                90_000L,
                videoBitrate + 96_000,
                VideoOptimizerPlugin.longVideoMetadataReserveBytes(480, 90_000L)
        );

        assertEquals(650_000, videoBitrate);
        assertTrue(estimatedOutputBytes >= 8_000_000L);
        assertTrue(estimatedOutputBytes <= 12_000_000L);
        assertEquals(
                8 * 1024 * 1024,
                VideoOptimizerPlugin.longVideoMetadataReserveBytes(480, 3_600_000L)
        );
    }

    @Test
    public void largeQualityTargetIsRejectedInsteadOfLoweringQualityToFit500Mb() {
        long durationMs = 15L * 60L * 1_000L;
        int videoBitrate = VideoOptimizerPlugin.longVideoQualityTargetBitrate(
                2_000_000_000L,
                durationMs,
                96_000,
                VideoOptimizerPlugin.LONG_VIDEO_QUALITY_TARGET_BITRATE,
                1_800_000
        );
        long estimatedBytes = VideoOptimizerPlugin.estimateMinimumLongVideoOutputBytes(
                durationMs,
                videoBitrate + 96_000,
                8L * 1024L * 1024L
        );

        assertEquals(VideoOptimizerPlugin.LONG_VIDEO_QUALITY_TARGET_BITRATE, videoBitrate);
        assertTrue(estimatedBytes > VideoOptimizerPlugin.MAX_LONG_VIDEO_OUTPUT_BYTES);
    }
}
