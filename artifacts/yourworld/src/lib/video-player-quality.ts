import type { VideoQualityTier } from "./video-quality";

export const VIDEO_PLAYER_QUALITY_OPTIONS = [
  { id: "auto", label: "Auto", description: "Recommended", shortSide: null, rendition: null },
  { id: "4k", label: "4K", description: "1080p stream", shortSide: 1080, rendition: "1080p" },
  { id: "2k", label: "2K", description: "1080p stream", shortSide: 1080, rendition: "1080p" },
  { id: "1080p", label: "1080p", description: "720p stream", shortSide: 720, rendition: "720p" },
  { id: "720p", label: "720p", description: "HD", shortSide: 720, rendition: "720p" },
  { id: "480p", label: "480p", description: "", shortSide: 480, rendition: "480p" },
  { id: "360p", label: "360p", description: "Data Saver", shortSide: 360, rendition: "360p" },
  { id: "240p", label: "240p", description: "Low bandwidth", shortSide: 240, rendition: null },
] as const;

export type PlayerQualityId = (typeof VIDEO_PLAYER_QUALITY_OPTIONS)[number]["id"];
export type ManualPlayerQualityId = Exclude<PlayerQualityId, "auto">;
export type PlayerRenditionTier = Extract<
  VideoQualityTier,
  "360p" | "480p" | "720p" | "1080p"
>;

export function playerQualityOption(quality: PlayerQualityId) {
  return VIDEO_PLAYER_QUALITY_OPTIONS.find((option) => option.id === quality);
}

export function playerQualityShortSide(quality: ManualPlayerQualityId) {
  return playerQualityOption(quality)?.shortSide ?? null;
}

export function playerQualityRendition(quality: ManualPlayerQualityId): PlayerRenditionTier | null {
  return playerQualityOption(quality)?.rendition ?? null;
}
