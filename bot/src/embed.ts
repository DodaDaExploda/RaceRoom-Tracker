import { formatDelta, formatLapTime } from './pb';
import type { DiscordEmbed, PbEmbedData } from './types';

export function buildPbEmbed(data: PbEmbedData): DiscordEmbed {
  const driver = data.raceRoomUserId > 0
    ? `${data.playerName || 'Unknown driver'} (RR user ${data.raceRoomUserId})`
    : data.playerName || 'Unknown driver';

  const timestamp = Number.isFinite(Date.parse(data.recordedAt))
    ? new Date(data.recordedAt).toISOString()
    : new Date().toISOString();

  return {
    title: '🏁 New RaceRoom PB',
    color: 0x2ecc71,
    description: `<@${data.discordUserId}> set a new personal best!`,
    fields: [
      { name: 'Time', value: formatLapTime(data.lapTimeMs), inline: true },
      { name: 'Delta', value: formatDelta(data.deltaMs), inline: true },
      { name: 'Track', value: `${data.trackName || `Track ${data.trackId}`} (layout ${data.layoutId})`, inline: false },
      { name: 'Car', value: `${data.carName || `Car ${data.carId}`} (class ${data.carClassId})`, inline: false },
      { name: 'Session', value: data.sessionType || 'Unknown', inline: true },
      { name: 'Driver', value: driver, inline: true },
    ],
    footer: { text: 'RaceRoom · SimHub LapTimer' },
    timestamp,
  };
}
