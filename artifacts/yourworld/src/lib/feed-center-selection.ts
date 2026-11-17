export function centeredCandidate<T extends { element: Pick<HTMLElement, "getBoundingClientRect">; order: number }>(
  candidates: T[], viewportHeight: number,
) {
  return candidates.map((candidate) => {
    const { top, bottom } = candidate.element.getBoundingClientRect();
    return { candidate, distance: Math.abs((top + bottom) / 2 - viewportHeight / 2) };
  }).sort((a, b) => a.distance - b.distance || a.candidate.order - b.candidate.order)[0]?.candidate ?? null;
}

export function centeredCandidateWithHysteresis<T extends {
  element: Pick<HTMLElement, "getBoundingClientRect">;
  order: number;
  candidateId: string;
  ratio: number;
  minimumRatio: number;
}>(
  candidates: T[],
  viewportHeight: number,
  activeCandidateId: string | null,
  suppressedCandidateId: string | null,
) {
  const selectable = candidates.filter(
    (candidate) => candidate.candidateId !== suppressedCandidateId,
  );
  const thresholdCandidates = selectable.filter(
    (candidate) => candidate.ratio >= candidate.minimumRatio,
  );
  const thresholdWinner = centeredCandidate(thresholdCandidates, viewportHeight);
  if (thresholdWinner) return thresholdWinner;

  const active = selectable.find(
    (candidate) => candidate.candidateId === activeCandidateId && candidate.ratio > 0,
  );
  if (active) return active;

  return centeredCandidate(
    selectable.filter((candidate) => candidate.ratio > 0),
    viewportHeight,
  );
}

export function stableVisibleIndex(
  ratios: ReadonlyMap<number, number>,
  activeIndex: number,
  threshold = 0.5,
) {
  let thresholdIndex = -1;
  let thresholdRatio = threshold;
  let visibleIndex = -1;
  let visibleRatio = 0;

  for (const [index, ratio] of ratios) {
    if (ratio > visibleRatio) {
      visibleIndex = index;
      visibleRatio = ratio;
    }
    if (
      ratio >= threshold &&
      (thresholdIndex < 0 || ratio > thresholdRatio)
    ) {
      thresholdIndex = index;
      thresholdRatio = ratio;
    }
  }

  if (thresholdIndex >= 0) return thresholdIndex;
  if (activeIndex >= 0 && (ratios.get(activeIndex) ?? 0) > 0) return activeIndex;
  return visibleIndex;
}