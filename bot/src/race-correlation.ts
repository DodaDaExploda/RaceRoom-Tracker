export type RaceFingerprintMatch = 'both' | 'one' | 'split' | 'inconclusive';

function hasFingerprint(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Classify how well two race observations match by start/finish field fingerprints.
 * Missing fingerprints are unknown, never disagreement.
 */
export function classifyRaceFingerprintMatch(
  incomingStart: string | null | undefined,
  incomingFinish: string | null | undefined,
  candidateStart: string | null | undefined,
  candidateFinish: string | null | undefined,
): RaceFingerprintMatch {
  const startComparable = hasFingerprint(incomingStart) && hasFingerprint(candidateStart);
  const finishComparable = hasFingerprint(incomingFinish) && hasFingerprint(candidateFinish);
  const startMatch = startComparable && incomingStart === candidateStart;
  const finishMatch = finishComparable && incomingFinish === candidateFinish;

  if (startMatch && finishMatch) return 'both';
  if (startMatch || finishMatch) return 'one';
  if (startComparable && finishComparable) return 'split';
  return 'inconclusive';
}
