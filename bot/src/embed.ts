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

  const lines: string[] = [];
  lines.push(`**${driver}** set a new personal best!`);
  lines.push('');
  lines.push(`🌍 **Track:** ${combine(track, layout)}`);
  lines.push(`🏎️ **Car:** ${car} — ${carClass}`);
  lines.push(`⏱️ **Lap time:** ${formatLapTime(data.lapTimeMs)}`);
  lines.push(`📊 **Delta:** ${formatDelta(data.deltaMs)}`);
  lines.push(`📋 **Session:** ${data.sessionType || 'Unknown'}`);

  return {
    title: '🏁 New RaceRoom PB',
    color: 0x2ecc71,
    description: lines.join('\n'),
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
  };
}

/** A one-off announcement for a new plugin build. */
export function buildPluginReleaseEmbed(data: PluginReleaseNotes): DiscordEmbed {
  const changes = data.changes.map((change) => `• ${change}`).join('\n');

  const title = data.url
    ? `[🔧 RaceRoom Tracker plugin v${data.version}](${data.url})`
    : `🔧 RaceRoom Tracker plugin v${data.version}`;

  const lines: string[] = [];
  lines.push(data.summary);
  lines.push('');
  lines.push('**Changes:**');
  lines.push(changes);
  lines.push('');
  lines.push(`**Version:** v${data.version}  •  **Released:** ${data.releasedAt}`);
  lines.push('');
  const download = data.url ? `[GitHub release](${data.url})` : 'the GitHub release';
  lines.push(`📥 **Install/update:** Download \`RaceRoomTracker.Plugin.dll\` from the ${download}, close SimHub, replace the DLL in your SimHub install folder, then start SimHub.`);
  lines.push('💡 Open the RaceRoom Tracker settings in SimHub to verify the installed version.');

  return {
    title,
    color: 0xe67e22,
    description: lines.join('\n'),
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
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
  lines.push(`🌍 **Track:** ${combine(track, layout)}`);
  lines.push(`📋 **Session:** ${modeLabel(data.gameMode)} · ${raceDistance(data.sessionLaps)} · started ${formatDiscordTimestamp(data.startedAt)}`);
  lines.push('');

  for (let index = 0; index < participants.length; index++) {
    const participant = participants[index];
    if (!participant) continue;

    const position = participant.finishPosition;
    const place = position && position > 0 ? `P${position}` : '—';
    const car = readable(participant.carName, 'Unknown car');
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
    lines.push(`**${place}** ${participant.name} — ${car}${details.length ? ` · ${details.join(' · ')}` : ''}`);
  }

  if (participants.length > 25) {
    const hidden = participants.length - 25;
    lines.length = 25 + 2; // keep header + 24 lines + summary
    lines.push(`…and ${hidden} more reported ${hidden === 1 ? 'driver' : 'drivers'}.`);
  }

  lines.push('');
  lines.push(`📊 ${participants.length} of ${data.participantCount} driver${
    data.participantCount === 1 ? '' : 's'
  } reported`);

  const fastest = participants.reduce<RaceEmbedParticipant | null>((best, participant) => {
    if (!participant.bestLapMs || participant.bestLapMs <= 0) return best;
    if (!best || !best.bestLapMs || participant.bestLapMs < best.bestLapMs) return participant;
    return best;
  }, null);

  if (fastest && fastest.bestLapMs) {
    lines.push('');
    lines.push(`⚡ Fastest race lap: **${fastest.name}** — ${formatLapTime(fastest.bestLapMs)}`);
  }

  return {
    title: '🏁 Race completed',
    color: 0x3498db,
    description: lines.length > 0 ? lines.join('\n') : 'Waiting for the first connected driver to finish.',
    footer: { text: 'RaceRoom · RaceRoom Tracker' },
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
