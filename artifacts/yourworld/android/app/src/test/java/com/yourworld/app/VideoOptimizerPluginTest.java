package com.yourworld.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class VideoOptimizerPluginTest {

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
        assertTrue(estimatedBytes >= 70_000_000L);
        assertTrue(estimatedBytes <= 80_000_000L);
        assertEquals(2_000_000_000L, VideoOptimizerPlugin.MAX_LONG_VIDEO_OUTPUT_BYTES);
    }

    @Test
    public void longVideoOutputNeverDownscalesBelow1080pBecauseOfTheSizeCeiling() {
        assertEquals(1_080, VideoOptimizerPlugin.longVideoTargetShortSide(1_920));
        assertEquals(720, VideoOptimizerPlugin.longVideoTargetShortSide(720));
        assertEquals(240, VideoOptimizerPlugin.longVideoTargetShortSide(240));
    }

    @Test
    public void lowResolutionLongVideosUseTierBitratesAndACompactOutputReserve() {
        assertEquals(1_200_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(720));
        assertEquals(1_800_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(
                1_080, androidx.media3.common.MimeTypes.VIDEO_H265
        ));
        assertEquals(2_400_000, VideoOptimizerPlugin.longVideoTargetBitrateForShortSide(
                1_080, androidx.media3.common.MimeTypes.VIDEO_H264
        ));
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
    public void longVideosCanUseQualityTargetsAboveTheOld500MbCeiling() {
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
        assertTrue(estimatedBytes < VideoOptimizerPlugin.MAX_LONG_VIDEO_OUTPUT_BYTES);
    }

    @Test
    public void videosLongerThan25MinutesUse720pOnlyWhenTheSourceIsAbove720p() {
        assertEquals(
                720,
                VideoOptimizerPlugin.longVideoTargetShortSide(1_080, 25L * 60L * 1_000L + 1)
        );
        assertEquals(
                480,
                VideoOptimizerPlugin.longVideoTargetShortSide(480, 25L * 60L * 1_000L + 1)
        );
    }

    @Test
    public void originalFallbackIsLimitedToSmallReelsMomentsAndValidLongVideos() {
        assertTrue(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "reel",
                28_993_815L,
                false
        ));
        assertTrue(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "moment",
                28_993_815L,
                false
        ));
        assertFalse(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "moment",
                40_000_001L,
                false
        ));
        assertTrue(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "longVideo",
                2_000_000_000L,
                true
        ));
        assertTrue(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "longVideo",
                -1L,
                true
        ));
        assertFalse(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "longVideo",
                2_000_000_001L,
                true
        ));
        assertFalse(VideoOptimizerPlugin.shouldFallbackToOriginalAfterCompressionFailure(
                "longVideo",
                0L,
                true
        ));
    }

    @Test
    public void rawLongVideoFallbackOnlyHandlesTheKnownEncoderFailure() {
        assertTrue(VideoOptimizerPlugin.isLongVideoEncodingFailure(
                new RuntimeException("Unexpected runtime error while encoding")
        ));
        assertTrue(VideoOptimizerPlugin.isLongVideoEncodingFailure(
                new RuntimeException("This video could not be encoded on this phone")
        ));
        assertFalse(VideoOptimizerPlugin.isLongVideoEncodingFailure(
                new RuntimeException("Please free up device storage and try again.")
        ));
    }

    @Test
    public void longVideosRejectSubNinetySecondClipsBeforeEncoding() {
        assertFalse(VideoOptimizerPlugin.isValidLongVideoDuration(68_429L));
        assertTrue(VideoOptimizerPlugin.isValidLongVideoDuration(90_000L));
    }

    @Test
    public void longVideoFailureRetryStaysAtTheResolutionQualityFloor() {
        assertTrue(VideoOptimizerPlugin.shouldRetryLongVideoAtQualityFloor(2_400_000, 1_080));
        assertFalse(VideoOptimizerPlugin.shouldRetryLongVideoAtQualityFloor(1_800_000, 1_080));
        assertTrue(VideoOptimizerPlugin.shouldRetryLongVideoAtQualityFloor(650_000, 480));
        assertFalse(VideoOptimizerPlugin.shouldRetryLongVideoAtQualityFloor(500_000, 480));
    }

    @Test
    public void chatVideoBitrateScalesWithSourceResolution() {
        assertEquals(900_000, VideoOptimizerPlugin.chatMaxVideoBitrateForShortSide(480));
        assertEquals(1_600_000, VideoOptimizerPlugin.chatMaxVideoBitrateForShortSide(720));
        assertEquals(2_500_000, VideoOptimizerPlugin.chatMaxVideoBitrateForShortSide(1_080));
    }
}
