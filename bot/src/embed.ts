import { formatDelta, formatDiscordTimestamp, formatDuration, formatLapTime } from './pb';
import type {
  DiscordEmbed,
  PbEmbedData,
  PluginReleaseNotes,
  RaceEmbedData,
  RaceEmbedParticipant,
} from './types';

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
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
    timestamp,
  };
}

/** A one-off announcement for a new plugin build. */
export function buildPluginReleaseEmbed(data: PluginReleaseNotes): DiscordEmbed {
  return {
    title: `🔧 RaceRoom Tracker plugin v${data.version}`,
    color: 0xe67e22,
    description: data.summary,
    fields: [
      {
        name: 'What changed',
        value: data.changes.map((change) => `• ${change}`).join('\n'),
        inline: false,
      },
      { name: 'Latest version', value: `v${data.version}`, inline: true },
      { name: 'Released', value: data.releasedAt, inline: true },
      {
        name: 'How to check',
        value:
          'Open the RaceRoom Tracker settings in SimHub. The installed version is shown next to the title.',
        inline: false,
      },
    ],
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
    timestamp: new Date().toISOString(),
  };
}

function modeLabel(gameMode: string): string {
  const normalized = gameMode.trim().toLowerCase();
  if (normalized === 'multiplayerranked') return 'Ranked multiplayer';
  if (normalized === 'multiplayer') return 'Community multiplayer';
  return readable(gameMode, 'Multiplayer');
}

function raceDistance(sessionLaps: number): string {
  if (!Number.isFinite(sessionLaps) || sessionLaps <= 0) return 'Time-based race';
  return `${Math.trunc(sessionLaps)} ${Math.trunc(sessionLaps) === 1 ? 'lap' : 'laps'}`;
}

/**
 * A finish status is only worth a detail when it says something the position
 * does not: a normal finish or an unclassified legacy value is omitted.
 */
function meaningfulStatus(status: string | null | undefined): string | null {
  const trimmed = status?.trim();
  if (!trimmed) return null;
  if (/^(finished|unknown)\b/i.test(trimmed)) return null;
  return trimmed;
}

function formatIncidents(
  points: number | null | undefined,
  max: number | null | undefined,
): string | null {
  if (points == null || !Number.isFinite(points) || points < 0) return null;
  const count = Math.trunc(points);
  if (max != null && Number.isFinite(max) && max >= 0) {
    return `incidents ${count}/${Math.trunc(max)}`;
  }
  return `incidents ${count}`;
}

/**
 * A consolidated race embed. Only connected members who uploaded their own
 * result appear; the field order follows finish position, with unclassified
 * drivers last. Total race time is omitted when the plugin could not observe
 * every lap.
 */
export function buildRaceEmbed(data: RaceEmbedData): DiscordEmbed {
  const track = readable(data.trackName, 'Unknown track');
  const layout = readable(data.layoutName, 'Unknown layout');
  const participants = [...data.participants].sort(compareParticipants);

  const lines: string[] = [];
  for (let index = 0; index < participants.length; index++) {
    const participant = participants[index];
    if (!participant) continue;

    const position = participant.finishPosition;
    const place = position && position > 0 ? `P${position}` : '—';
    const start =
      participant.startPosition && participant.startPosition > 0
        ? `start P${participant.startPosition}`
        : null;
    const status = meaningfulStatus(participant.finishStatus);
    const incidents = formatIncidents(participant.incidentPoints, participant.maxIncidentPoints);
    const best =
      participant.bestLapMs && participant.bestLapMs > 0
        ? `best ${formatLapTime(participant.bestLapMs)}`
        : null;
    const total =
      participant.totalTimeMs && participant.totalTimeMs > 0
        ? `total ${formatDuration(participant.totalTimeMs)}`
        : null;

    const details = [status, incidents, start, best, total].filter(
      (value): value is string => Boolean(value),
    );
    lines.push(`**${place}** ${participant.name}${details.length ? ` — ${details.join(' · ')}` : ''}`);
  }

  if (participants.length > 25) {
    const hidden = participants.length - 25;
    lines.length = 25;
    lines.push(`…and ${hidden} more reported ${hidden === 1 ? 'driver' : 'drivers'}.`);
  }

  const fastest = participants.reduce<RaceEmbedParticipant | null>((best, participant) => {
    if (!participant.bestLapMs || participant.bestLapMs <= 0) return best;
    if (!best || !best.bestLapMs || participant.bestLapMs < best.bestLapMs) return participant;
    return best;
  }, null);

  const reported = `${participants.length} of ${data.participantCount} driver${
    data.participantCount === 1 ? '' : 's'
  } reported`;

  const fields = [
    {
      name: 'Session',
      value: [
        modeLabel(data.gameMode),
        raceDistance(data.sessionLaps),
        `started ${formatDiscordTimestamp(data.startedAt)}`,
      ].join(' · '),
      inline: false,
    },
  ];

  if (fastest && fastest.bestLapMs) {
    fields.push({
      name: 'Fastest race lap',
      value: `${fastest.name} — ${formatLapTime(fastest.bestLapMs)}`,
      inline: false,
    });
  }

  fields.push({ name: 'Reported drivers', value: reported, inline: false });

  return {
    title: `🏁 RaceRoom race — ${combine(track, layout)}`,
    color: 0x3498db,
    description: lines.length > 0 ? lines.join('\n') : 'Waiting for the first connected driver to finish.',
    fields,
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
    timestamp: new Date().toISOString(),
  };
}

function compareParticipants(left: RaceEmbedParticipant, right: RaceEmbedParticipant): number {
  const leftPosition = left.finishPosition && left.finishPosition > 0 ? left.finishPosition : null;
  const rightPosition =
    right.finishPosition && right.finishPosition > 0 ? right.finishPosition : null;

  if (leftPosition !== null && rightPosition !== null) return leftPosition - rightPosition;
  if (leftPosition !== null) return -1;
  if (rightPosition !== null) return 1;

  const leftBest = left.bestLapMs && left.bestLapMs > 0 ? left.bestLapMs : null;
  const rightBest = right.bestLapMs && right.bestLapMs > 0 ? right.bestLapMs : null;
  if (leftBest !== null && rightBest !== null) return leftBest - rightBest;
  return left.name.localeCompare(right.name);
}
