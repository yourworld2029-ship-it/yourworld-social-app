import type { VideoQualityTier } from "@/lib/video-quality";

export async function warmPlaybackQualityTiers(
  qualities: readonly VideoQualityTier[],
  resolveQuality: (quality: VideoQualityTier) => Promise<unknown>,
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
