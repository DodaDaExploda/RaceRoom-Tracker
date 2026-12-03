import { describe, expect, it } from 'vitest';
import { buildRaceEmbed } from '../../bot/src/embed';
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

  it.each([
    { label: 'leaderboard mode', payload: { ...validPayload, gameMode: 'LeaderboardChallenge' } },
    { label: 'unknown mode', payload: { ...validPayload, gameMode: 'SingleRace' } },
    { label: 'negative track id', payload: { ...validPayload, trackId: -1 } },
    { label: 'fractional layout id', payload: { ...validPayload, layoutId: 1.5 } },
    { label: 'too many laps', payload: { ...validPayload, sessionLaps: 1_001 } },
    { label: 'missing track name', payload: { ...validPayload, trackName: undefined } },
    { label: 'empty fingerprint', payload: { ...validPayload, fieldFingerprint: '' } },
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
    expect(embed.title).toBe('🏁 RaceRoom race — Bathurst — Mountain Circuit');
    expect(embed.footer?.text).toBe('RaceRoom · RaceRoom Tracker');

    const lines = (embed.description ?? '').split('\n');
    expect(lines[0]).toContain('**P1** Second Driver');
    expect(lines[0]).toContain('start P2');
    expect(lines[0]).toContain('incidents 2/10');
    expect(lines[0]).toContain('total 1:05:30.123');
    expect(lines[1]).toContain('**P2** First Driver');
    expect(lines[1]).toContain('incidents 0');
    expect(lines[1]).not.toContain('incidents 0/');
    expect(lines[1]).toContain('best 1:31.234');
    expect(lines[1]).not.toContain('total');
    expect(lines[2]).toContain('**—** DNF Driver');
    expect(lines[2]).toContain('DNF');
    expect(lines[2]).toContain('incidents 8/10');

    expect(embed.fields?.map((field) => field.name)).toEqual([
      'Session',
      'Fastest race lap',
      'Reported drivers',
    ]);
    expect(embed.fields?.[0]?.value).toContain('Ranked multiplayer');
    expect(embed.fields?.[0]?.value).toContain('8 laps');
    expect(embed.fields?.[1]?.value).toBe('First Driver — 1:31.234');
    expect(embed.fields?.[2]?.value).toBe('3 of 12 drivers reported');
  });

  it('describes time-based races without inventing a lap count', () => {
    const embed = buildRaceEmbed({ ...embedData, sessionLaps: 0 });
    expect(embed.fields?.[0]?.value).toContain('Time-based race');
  });

  it('hides finished, unknown, and unavailable incident values', () => {
    const embed = buildRaceEmbed({
      ...embedData,
      participants: [
        {
          name: 'Unclassified Driver',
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
    const line = (embed.description ?? '').split('\n')[0] ?? '';
    expect(line).toContain('Unclassified Driver');
    expect(line).toContain('start P3');
    expect(line).toContain('best 1:35.000');
    expect(line).not.toContain('Unknown');
    expect(line).not.toContain('incidents');
  });

  it('keeps internal IDs out of the embed', () => {
    const embed = buildRaceEmbed(embedData);
    expect(JSON.stringify(embed)).not.toContain('guild-1');
    expect(JSON.stringify(embed)).not.toContain('raceRoomUserId');
  });
});
