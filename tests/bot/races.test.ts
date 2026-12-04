import { describe, expect, it } from 'vitest';
import { buildRaceEmbed } from '../../bot/src/embed';
import { classifyRaceFingerprintMatch } from '../../bot/src/race-correlation';
import { isValidRacePayload } from '../../bot/src/races';
import type { RaceEmbedData, RacePayload } from '../../bot/src/types';

const validPayload: RacePayload = {
  gameMode: 'MultiplayerRanked',
  trackId: 12,
  layoutId: 3,
  trackName: 'Bathurst',
  layoutName: 'Mountain Circuit',
  sessionLaps: 8,
  startedAt: '2026-11-30T18:00:00.000Z',
  finishedAt: '2026-11-30T18:24:12.000Z',
  fieldFingerprint: 'a'.repeat(64),
  startFieldFingerprint: 'b'.repeat(64),
  participantCount: 12,
  driver: {
    raceRoomUserId: 789,
    playerName: 'Driver One',
    carNumber: 7,
    carId: 45,
    carClassId: 6,
    startPosition: 4,
    finishPosition: 2,
    finishStatus: 'Finished',
    completedLaps: 8,
    bestLapMs: 91_234,
    totalTimeMs: 741_234,
    incidentPoints: 3,
    maxIncidentPoints: 10,
  },
};

describe('isValidRacePayload', () => {
  it('accepts a complete community or ranked race payload', () => {
    expect(isValidRacePayload(validPayload)).toBe(true);
    expect(isValidRacePayload({ ...validPayload, gameMode: 'Multiplayer' })).toBe(true);
  });

  it('accepts missing or null start field fingerprint for old plugins and late joins', () => {
    const { startFieldFingerprint: _ignored, ...legacyPayload } = validPayload;
    expect(isValidRacePayload(legacyPayload)).toBe(true);
    expect(isValidRacePayload({ ...validPayload, startFieldFingerprint: null })).toBe(true);
  });

  it('accepts results without a start position or total time', () => {
    expect(
      isValidRacePayload({
        ...validPayload,
        driver: {
          ...validPayload.driver,
          startPosition: null,
          totalTimeMs: null,
          bestLapMs: null,
        },
      }),
    ).toBe(true);
  });

  it('accepts optional car name and class name', () => {
    expect(
      isValidRacePayload({
        ...validPayload,
        driver: {
          ...validPayload.driver,
          carName: 'BMW M4 GT3',
          carClassName: 'GT3',
        },
      }),
    ).toBe(true);
  });

  it.each([
    { label: 'leaderboard mode', payload: { ...validPayload, gameMode: 'LeaderboardChallenge' } },
    { label: 'unknown mode', payload: { ...validPayload, gameMode: 'SingleRace' } },
    { label: 'negative track id', payload: { ...validPayload, trackId: -1 } },
    { label: 'fractional layout id', payload: { ...validPayload, layoutId: 1.5 } },
    { label: 'too many laps', payload: { ...validPayload, sessionLaps: 1_001 } },
    { label: 'missing track name', payload: { ...validPayload, trackName: undefined } },
    { label: 'empty fingerprint', payload: { ...validPayload, fieldFingerprint: '' } },
    { label: 'empty start fingerprint', payload: { ...validPayload, startFieldFingerprint: '' } },
    { label: 'start fingerprint too long', payload: { ...validPayload, startFieldFingerprint: 'a'.repeat(129) } },
    { label: 'start fingerprint is not a string', payload: { ...validPayload, startFieldFingerprint: 123 } },
    { label: 'unparseable start', payload: { ...validPayload, startedAt: 'yesterday' } },
    { label: 'too many participants', payload: { ...validPayload, participantCount: 1_000 } },
    { label: 'missing driver', payload: { ...validPayload, driver: null } },
    {
      label: 'start position is not an integer',
      payload: { ...validPayload, driver: { ...validPayload.driver, startPosition: 1.5 } },
    },
    {
      label: 'negative finish position',
      payload: { ...validPayload, driver: { ...validPayload.driver, finishPosition: -1 } },
    },
    {
      label: 'lap too short',
      payload: { ...validPayload, driver: { ...validPayload.driver, bestLapMs: 500 } },
    },
    {
      label: 'total race time too long',
      payload: { ...validPayload, driver: { ...validPayload.driver, totalTimeMs: 90_000_000 } },
    },
    {
      label: 'finish status is not text',
      payload: { ...validPayload, driver: { ...validPayload.driver, finishStatus: 2 } },
    },
    {
      label: 'car name is not a string',
      payload: { ...validPayload, driver: { ...validPayload.driver, carName: 123 } },
    },
    {
      label: 'car class name is not a string',
      payload: { ...validPayload, driver: { ...validPayload.driver, carClassName: false } },
    },
    {
      label: 'negative incident points',
      payload: { ...validPayload, driver: { ...validPayload.driver, incidentPoints: -1 } },
    },
    {
      label: 'fractional incident limit',
      payload: { ...validPayload, driver: { ...validPayload.driver, maxIncidentPoints: 10.5 } },
    },
    { label: 'null value', payload: null },
    { label: 'array value', payload: [] },
  ])('rejects $label', ({ payload }) => {
    expect(isValidRacePayload(payload)).toBe(false);
  });
});

const embedData: RaceEmbedData = {
  guildId: 'guild-1',
  raceId: 1,
  gameMode: 'MultiplayerRanked',
  trackName: 'Bathurst',
  layoutName: 'Mountain Circuit',
  sessionLaps: 8,
  startedAt: '2026-11-30T18:00:00.000Z',
  participantCount: 12,
  participants: [
    {
      name: 'Second Driver',
      carName: 'BMW M4 GT3',
      carClassName: 'GT3',
      startPosition: 2,
      finishPosition: 1,
      finishStatus: 'Finished',
      bestLapMs: 92_000,
      totalTimeMs: 3_930_123,
      incidentPoints: 2,
      maxIncidentPoints: 10,
    },
    {
      name: 'First Driver',
      carName: 'Porsche 911 GT3 R',
      carClassName: 'GT3',
      startPosition: 4,
      finishPosition: 2,
      finishStatus: 'Finished',
      bestLapMs: 91_234,
      totalTimeMs: null,
      incidentPoints: 0,
      maxIncidentPoints: null,
    },
    {
      name: 'DNF Driver',
      carName: 'Audi R8 LMS GT3',
      carClassName: 'GT3',
      startPosition: null,
      finishPosition: null,
      finishStatus: 'DNF',
      bestLapMs: null,
      totalTimeMs: null,
      incidentPoints: 8,
      maxIncidentPoints: 10,
    },
  ],
};

describe('buildRaceEmbed', () => {
  it('orders drivers by finish position and reports race details', () => {
    const embed = buildRaceEmbed(embedData);
    expect(embed.title).toBe('🏁 Race completed');
    expect(embed.footer?.text).toBe('RaceRoom · RaceRoom Tracker');
    expect(embed.timestamp).toBeUndefined();
    expect(embed.fields).toBeUndefined();

    const lines = (embed.description ?? '').split('\n');
    expect(embed.description).not.toContain('🏁 **Race completed**');
    expect(lines[0]).toContain('🌍 **Track:** Bathurst — Mountain Circuit');
    expect(lines[1]).toContain('Ranked multiplayer');
    expect(lines[1]).toContain('8 laps');
    expect(lines[2]).toBe('');
    expect(lines[3]).toContain('**P1** Second Driver — BMW M4 GT3');
    expect(lines[3]).toContain('start P2');
    expect(lines[3]).toContain('incidents 2/10');
    expect(lines[3]).toContain('total 1:05:30.123');
    expect(lines[4]).toContain('**P2** First Driver — Porsche 911 GT3 R');
    expect(lines[4]).toContain('incidents 0');
    expect(lines[4]).not.toContain('incidents 0/');
    expect(lines[4]).toContain('best 1:31.234');
    expect(lines[4]).not.toContain('total');
    expect(lines[5]).toContain('**—** DNF Driver — Audi R8 LMS GT3');
    expect(lines[5]).toContain('DNF');
    expect(lines[5]).toContain('incidents 8/10');
    expect(lines).toContain('📊 3 of 12 drivers reported');
    expect(lines).toContain('⚡ Fastest race lap: **First Driver** — 1:31.234');
  });

  it('describes time-based races without inventing a lap count', () => {
    const embed = buildRaceEmbed({ ...embedData, sessionLaps: 0 });
    expect(embed.description).toContain('Time-based race');
  });

  it('hides finished, unknown, and unavailable incident values', () => {
    const embed = buildRaceEmbed({
      ...embedData,
      participants: [
        {
          name: 'Unclassified Driver',
          carName: 'BMW M4 GT3',
          carClassName: 'GT3',
          startPosition: 3,
          finishPosition: 5,
          finishStatus: 'Unknown',
          bestLapMs: 95_000,
          totalTimeMs: null,
          incidentPoints: null,
          maxIncidentPoints: 10,
        },
      ],
    });
    const lines = (embed.description ?? '').split('\n');
    expect(embed.description).not.toContain('🏁 **Race completed**');
    const driverLine = lines.find((line) => line.includes('Unclassified Driver')) ?? '';
    expect(driverLine).toContain('Unclassified Driver');
    expect(driverLine).toContain('start P3');
    expect(driverLine).toContain('best 1:35.000');
    expect(driverLine).not.toContain('incidents');
  });

  it('keeps internal IDs out of the embed', () => {
    const embed = buildRaceEmbed(embedData);
    expect(JSON.stringify(embed)).not.toContain('guild-1');
    expect(JSON.stringify(embed)).not.toContain('raceRoomUserId');
  });
});

describe('classifyRaceFingerprintMatch', () => {
  const startA = 'a'.repeat(64);
  const startB = 'b'.repeat(64);
  const finishA = 'c'.repeat(64);
  const finishB = 'd'.repeat(64);

  it('treats matching start and finish as the same race', () => {
    expect(classifyRaceFingerprintMatch(startA, finishA, startA, finishA)).toBe('both');
  });

  it('treats one matching side as the same race when the other side changed', () => {
    expect(classifyRaceFingerprintMatch(startA, finishA, startA, finishB)).toBe('one');
    expect(classifyRaceFingerprintMatch(startA, finishA, startB, finishA)).toBe('one');
  });

  it('treats one matching side as the same race when the other side is unknown', () => {
    expect(classifyRaceFingerprintMatch(null, finishA, startA, finishA)).toBe('one');
    expect(classifyRaceFingerprintMatch(startA, null, startA, finishA)).toBe('one');
    expect(classifyRaceFingerprintMatch(startA, finishA, null, finishA)).toBe('one');
  });

  it('treats comparable mismatches on both sides as a confirmed split', () => {
    expect(classifyRaceFingerprintMatch(startA, finishA, startB, finishB)).toBe('split');
  });

  it('falls back when there is not enough comparable evidence', () => {
    expect(classifyRaceFingerprintMatch(null, finishA, startB, finishB)).toBe('inconclusive');
    expect(classifyRaceFingerprintMatch(startA, null, startB, finishB)).toBe('inconclusive');
    expect(classifyRaceFingerprintMatch(null, null, startA, finishA)).toBe('inconclusive');
    expect(classifyRaceFingerprintMatch(null, finishA, null, finishB)).toBe('inconclusive');
  });
});
