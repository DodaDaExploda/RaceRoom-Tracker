import { formatDelta, formatLapTime } from './pb';
import type { DiscordEmbed, PbEmbedData } from './types';

function readable(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && !/^unknown\b/i.test(trimmed) ? trimmed : fallback;
}

function combine(primary: string, secondary: string): string {
  return secondary === 'Unknown layout' && primary !== 'Unknown layout'
    ? primary
    : `${primary} — ${secondary}`;
}

export function buildPbEmbed(data: PbEmbedData): DiscordEmbed {
  const driver = readable(data.playerName, 'Unknown driver');
  const track = readable(data.trackName, 'Unknown track');
  const layout = readable(data.layoutName, 'Unknown layout');
  const car = readable(data.carName, 'Unknown car');
  const carClass = readable(data.carClassName, 'Unknown class');

  const timestamp = Number.isFinite(Date.parse(data.recordedAt))
    ? new Date(data.recordedAt).toISOString()
    : new Date().toISOString();

  return {
    title: '🏁 New RaceRoom PB',
    color: 0x2ecc71,
    description: `${driver} set a new personal best!`,
    fields: [
      { name: 'Time', value: formatLapTime(data.lapTimeMs), inline: true },
      { name: 'Delta', value: formatDelta(data.deltaMs), inline: true },
      { name: 'Track', value: combine(track, layout), inline: false },
      { name: 'Car', value: `${car} — ${carClass}`, inline: false },
      { name: 'Session', value: data.sessionType || 'Unknown', inline: true },
      { name: 'Driver', value: driver, inline: true },
    ],
    footer: { text: 'RaceRoom · SimHub LapTimer' },
    timestamp,
  };
}
