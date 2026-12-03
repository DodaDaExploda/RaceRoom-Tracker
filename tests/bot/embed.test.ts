import { describe, expect, it } from 'vitest';
import { buildPbEmbed } from '../../bot/src/embed';
import type { PbEmbedData } from '../../bot/src/types';

const data: PbEmbedData = {
  guildId: 'guild-1',
  discordUserId: 'user-1',
  lapId: 'lap-1',
  trackId: 12,
  layoutId: 3,
  trackName: 'Bathurst',
  layoutName: 'Mountain Circuit',
  carId: 45,
  carClassId: 6,
  carName: 'BMW M4 GT3',
  carClassName: 'GT3',
  lapTimeMs: 91_234,
  previousBestMs: 91_690,
  deltaMs: 456,
  sessionType: 'Race',
  playerName: 'Driver One',
  raceRoomUserId: 789,
  recordedAt: '2026-11-29T12:00:00.000Z',
};

describe('buildPbEmbed', () => {
  it('builds a RaceRoom-only PB embed', () => {
    const embed = buildPbEmbed(data);
    expect(embed.title).toBe('🏁 New RaceRoom PB');
    expect(embed.color).toBe(0x2ecc71);
    expect(embed.footer?.text).toBe('RaceRoom · RaceRoom Tracker');
    expect(embed.timestamp).toBeUndefined();
    expect(embed.fields).toBeUndefined();
    expect(embed.description).toBe(
      '**Driver One** set a new personal best!\n\n' +
        '🌍 **Track:** Bathurst — Mountain Circuit\n' +
        '🏎️ **Car:** BMW M4 GT3 — GT3\n' +
        '⏱️ **Lap time:** 1:31.234\n' +
        '📊 **Delta:** -0.456s\n' +
        '📋 **Session:** Race',
    );
  });

  it('falls back to names without exposing internal ids', () => {
    const embed = buildPbEmbed({
      ...data,
      playerName: '',
      layoutName: '',
      carClassName: '',
    });

    expect(embed.description).toContain('**Unknown driver** set a new personal best!');
    expect(embed.description).toContain('🌍 **Track:** Bathurst');
    expect(embed.description).not.toContain('Unknown layout');
    expect(embed.description).toContain('BMW M4 GT3 — Unknown class');
    expect(JSON.stringify(embed)).not.toContain('user-1');
    expect(JSON.stringify(embed)).not.toContain('RR user');
  });
});
