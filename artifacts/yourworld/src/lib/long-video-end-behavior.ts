export type LongVideoEndAction = "loop" | "countdown" | "replay";

export function getLongVideoEndAction(options: {
  loopVideo: boolean;
  autoPlayNext: boolean;
  hasRecommendedVideo: boolean;
}): LongVideoEndAction {
  if (options.loopVideo) return "loop";
  if (options.autoPlayNext && options.hasRecommendedVideo) return "countdown";
  return "replay";
}

export function getAutoPlayNextDefault(dataSaverEnabled: boolean) {
  return !dataSaverEnabled;
}
