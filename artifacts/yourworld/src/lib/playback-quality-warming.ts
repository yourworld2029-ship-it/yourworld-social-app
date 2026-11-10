import type { VideoQualityTier } from "@/lib/video-quality";

export type PlaybackQualityTier = Extract<
  VideoQualityTier,
  "360p" | "480p" | "720p" | "1080p"
>;

export async function warmPlaybackQualityTiers(
  qualities: readonly PlaybackQualityTier[],
  resolveQuality: (quality: PlaybackQualityTier) => Promise<unknown>,
  shouldContinue: () => boolean = () => true,
) {
  for (const quality of qualities) {
    if (!shouldContinue()) return;
    try {
      await resolveQuality(quality);
    } catch {
      // Some source videos cannot provide every tier. Keep warming the others.
    }
  }
}
