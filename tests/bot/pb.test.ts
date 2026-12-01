import { describe, expect, it } from 'vitest';
import {
  computePbOutcome,
  formatDelta,
  formatDiscordTimestamp,
  formatDuration,
  formatLapTime,
} from '../../bot/src/pb';

describe('formatLapTime', () => {
  it('formats milliseconds as m:ss.mmm', () => {
    expect(formatLapTime(91_234)).toBe('1:31.234');
    expect(formatLapTime(0)).toBe('0:00.000');
    expect(formatLapTime(3_600_000)).toBe('60:00.000');
  });

  it('falls back to zero for non-finite or negative values', () => {
    expect(formatLapTime(-5)).toBe('0:00.000');
    expect(formatLapTime(Number.NaN)).toBe('0:00.000');
  });
});

describe('formatDuration', () => {
  it('uses m:ss.mmm below one hour', () => {
    expect(formatDuration(93_000)).toBe('1:33.000');
  });

  it('adds hours for long races', () => {
    expect(formatDuration(3_930_123)).toBe('1:05:30.123');
  });
});

describe('formatDelta', () => {
  it('renders an improvement as a negative seconds delta', () => {
    expect(formatDelta(456)).toBe('-0.456s');
  });

  it('renders a slower lap as a positive seconds delta', () => {
    expect(formatDelta(-123)).toBe('+0.123s');
  });

  it('renders a first personal best', () => {
    expect(formatDelta(null)).toBe('First PB');
  });
});

describe('formatDiscordTimestamp', () => {
  it('renders stored ISO timestamps as Discord local-time markup', () => {
    expect(formatDiscordTimestamp('2026-11-30T16:37:45.100Z')).toBe('<t:1796056665:f>');
    expect(formatDiscordTimestamp('2026-11-30T16:37:45+01:00')).toBe('<t:1796053065:f>');
  });

  it('supports the long date/time style', () => {
    expect(formatDiscordTimestamp('2026-11-30T16:37:45Z', 'F')).toBe('<t:1796056665:F>');
  });

  it('falls back cleanly for missing or invalid values', () => {
    expect(formatDiscordTimestamp(null)).toBe('unknown time');
    expect(formatDiscordTimestamp('not-a-date')).toBe('unknown time');
  });
});

describe('computePbOutcome', () => {
  it('treats the first recorded lap as a PB with no previous best', () => {
    expect(computePbOutcome(null, 91_234)).toEqual({
      isPb: true,
      previousBestMs: null,
      deltaMs: null,
    });
  });

  it('detects a faster lap and reports the improvement', () => {
    expect(computePbOutcome(92_000, 91_234)).toEqual({
      isPb: true,
      previousBestMs: 92_000,
      deltaMs: 766,
    });
  });

  it('does not treat slower laps as PBs', () => {
    expect(computePbOutcome(91_000, 91_234)).toEqual({
      isPb: false,
      previousBestMs: 91_000,
      deltaMs: null,
    });
  });

  it('does not treat ties as PBs', () => {
    expect(computePbOutcome(91_234, 91_234)).toEqual({
      isPb: false,
      previousBestMs: 91_234,
      deltaMs: null,
    });
  });
});
