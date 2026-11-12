package com.yourworld.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class VideoOptimizerPluginTest {

    @Test
    public void multiHourLongVideosUseBitratesThatFitThe300MbCap() {
        long[] durationsMs = {
                3L * 60L * 60L * 1_000L,
                5L * 60L * 60L * 1_000L,
                8L * 60L * 60L * 1_000L
        };

        for (long durationMs : durationsMs) {
            int audioBitrate = VideoOptimizerPlugin.longVideoAudioBitrate(
                    durationMs,
                    300_000_000L
            );
            int minimumVideoBitrate =
                    VideoOptimizerPlugin.longVideoMinimumVideoBitrate(
                            durationMs,
                            300_000_000L
                    );
            long estimatedMinimumBytes =
                    VideoOptimizerPlugin.estimateMinimumLongVideoOutputBytes(
                            durationMs,
                            audioBitrate + minimumVideoBitrate,
                            8L * 1024L * 1024L
                    );

            assertTrue(audioBitrate > 0);
            assertTrue(minimumVideoBitrate > 0);
            assertTrue(
                    "minimum estimated output must fit 300 MB for " + durationMs + " ms",
                    estimatedMinimumBytes < 300_000_000L
            );
        }
    }

    @Test
    public void shortLongVideosKeepTheExistingAudioAndVideoQualityFloor() {
        long durationMs = 30L * 60L * 1_000L;

        assertEquals(
                128_000,
                VideoOptimizerPlugin.longVideoAudioBitrate(durationMs, 300_000_000L)
        );
        assertEquals(
                150_000,
                VideoOptimizerPlugin.longVideoMinimumVideoBitrate(
                        durationMs,
                        300_000_000L
                )
        );
    }
}
