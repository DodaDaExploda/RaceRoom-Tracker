import { describe, expect, it } from 'vitest';
import type { LeaderboardRow } from '../../bot/src/db';
import { formatLeaderboardEntry, hasManageGuild } from '../../bot/src/interactions';
import type { Interaction } from '../../bot/src/types';

const baseInteraction: Interaction = {
  id: 'interaction-1',
  type: 2,
  token: 'token',
};

describe('hasManageGuild', () => {
  it('accepts the Manage Guild permission bit (1n << 5n)', () => {
    const permissions = (1n << 5n).toString();
    expect(hasManageGuild({ ...baseInteraction, member: { permissions } })).toBe(true);
  });

  it('rejects members without that bit', () => {
    expect(hasManageGuild({ ...baseInteraction, member: { permissions: '0' } })).toBe(false);
  });

  it('rejects missing or malformed permission strings', () => {
    expect(hasManageGuild(baseInteraction)).toBe(false);
    expect(hasManageGuild({ ...baseInteraction, member: { permissions: 'not-a-number' } })).toBe(false);
  });
});

describe('formatLeaderboardEntry', () => {
  const row: LeaderboardRow = {
    discord_user_id: '288447878689456129',
    display_name: 'Doda',
    best_lap_time_ms: 91168,
    car_name: 'BMW 320i E36 Super Touring',
    car_class_name: 'Super Touring',
  };

  it('appends the car and class used for the best time', () => {
    expect(formatLeaderboardEntry(0, row)).toBe(
      '01. Doda — 1:31.168 · BMW 320i E36 Super Touring — Super Touring',
    );
  });

  it('falls back cleanly when the class is unknown', () => {
    expect(formatLeaderboardEntry(2, { ...row, car_class_name: null })).toBe(
      '03. Doda — 1:31.168 · BMW 320i E36 Super Touring',
    );
  });
});
