package com.yourworld.app;

import static org.junit.Assert.assertEquals;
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
        assertTrue(estimatedBytes >= 80_000_000L);
        assertTrue(estimatedBytes <= 150_000_000L);
        assertEquals(500_000_000L, VideoOptimizerPlugin.MAX_LONG_VIDEO_OUTPUT_BYTES);
    }

    @Test
    public void longVideoOutputNeverDownscalesBelow1080pBecauseOfTheSizeCeiling() {
        assertEquals(1_080, VideoOptimizerPlugin.longVideoTargetShortSide(1_920));
        assertEquals(720, VideoOptimizerPlugin.longVideoTargetShortSide(720));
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
