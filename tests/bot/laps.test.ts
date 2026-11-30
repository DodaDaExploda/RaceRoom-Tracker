import { describe, expect, it } from 'vitest';
import { isValidLapPayload } from '../../bot/src/laps';

const validPayload = {
  lapId: 'lap-001',
  trackId: 12,
  layoutId: 3,
  trackName: 'Bathurst',
  layoutName: 'Mountain Circuit',
  carId: 45,
  carClassId: 6,
  carName: 'BMW M4 GT3',
  carClassName: 'GT3',
  raceRoomUserId: 789,
  playerName: 'Driver One',
  lapTimeMs: 91_234,
  isValid: true,
  sessionType: 'Qualify',
  gameMode: 'LeaderboardChallenge',
  recordedAt: '2026-11-29T12:00:00.000Z',
};

describe('isValidLapPayload', () => {
  it('accepts a complete RaceRoom lap payload', () => {
    expect(isValidLapPayload(validPayload)).toBe(true);
  });

  it.each([
    { label: 'empty lapId', payload: { ...validPayload, lapId: '' } },
    { label: 'track id is not an integer', payload: { ...validPayload, trackId: 1.5 } },
    { label: 'negative layout id', payload: { ...validPayload, layoutId: -1 } },
    { label: 'invalid car class id', payload: { ...validPayload, carClassId: Number.POSITIVE_INFINITY } },
    { label: 'lap too short', payload: { ...validPayload, lapTimeMs: 999 } },
    { label: 'lap too long', payload: { ...validPayload, lapTimeMs: 3_600_001 } },
    { label: 'invalid lap', payload: { ...validPayload, isValid: false } },
    { label: 'unparseable timestamp', payload: { ...validPayload, recordedAt: 'not-a-date' } },
    { label: 'wrong text type', payload: { ...validPayload, playerName: 42 } },
    { label: 'layout name is not a string', payload: { ...validPayload, layoutName: 3 } },
    { label: 'car class name is not a string', payload: { ...validPayload, carClassName: false } },
    { label: 'game mode is not a string', payload: { ...validPayload, gameMode: 1 } },
    { label: 'null value', payload: null },
    { label: 'array value', payload: [] },
  ])('rejects $label', ({ payload }) => {
    expect(isValidLapPayload(payload)).toBe(false);
  });
});
