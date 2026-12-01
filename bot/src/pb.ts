export interface PbOutcome {
  isPb: boolean;
  previousBestMs: number | null;
  /** previousBestMs - lapTimeMs: positive means the new lap was faster. */
  deltaMs: number | null;
}

/** Format milliseconds as m:ss.mmm, e.g. 91234 -> "1:31.234". */
export function formatLapTime(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms >= 0 ? Math.floor(ms) : 0;
  const minutes = Math.floor(safeMs / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1_000);
  const millis = safeMs % 1_000;
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

/** Format a long duration; hours are only shown when the value reaches one. */
export function formatDuration(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms >= 0 ? Math.floor(ms) : 0;
  const hours = Math.floor(safeMs / 3_600_000);
  if (hours === 0) return formatLapTime(safeMs);

  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1_000);
  const millis = safeMs % 1_000;
  return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

/**
 * Display convention: deltaMs is (old - new), so a positive improvement is
 * rendered as a negative time delta ("-0.456s"). A slower lap is "+0.123s".
 */
export function formatDelta(deltaMs: number | null): string {
  if (deltaMs === null) return 'First PB';
  const sign = deltaMs >= 0 ? '-' : '+';
  return `${sign}${(Math.abs(deltaMs) / 1_000).toFixed(3)}s`;
}

/** Discord renders this markup in each viewer's local timezone. */
export function formatDiscordTimestamp(
  value: string | null | undefined,
  style: 'f' | 'F' = 'f',
): string {
  if (typeof value !== 'string') return 'unknown time';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return 'unknown time';
  return `<t:${Math.floor(parsed / 1_000)}:${style}>`;
}

/** Ties are deliberately not personal bests. */
export function computePbOutcome(existingBestMs: number | null, lapTimeMs: number): PbOutcome {
  if (existingBestMs === null || !Number.isFinite(existingBestMs)) {
    return { isPb: true, previousBestMs: null, deltaMs: null };
  }

  if (!Number.isFinite(lapTimeMs) || lapTimeMs >= existingBestMs) {
    return { isPb: false, previousBestMs: existingBestMs, deltaMs: null };
  }

  return {
    isPb: true,
    previousBestMs: existingBestMs,
    deltaMs: existingBestMs - lapTimeMs,
  };
}
