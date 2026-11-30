import { MAX_EDIT_WINDOW, MIN_EDIT_WINDOW } from './announcements';
import { generateLinkToken, sha256Hex, verifyDiscordSignature } from './auth';
import {
  addAnnouncementChannel,
  deleteUserData,
  findUserByDiscord,
  getGuildSettings,
  getLeaderboard,
  getPbForUser,
  getRecentLaps,
  insertConsentEvent,
  listAnnouncementChannels,
  listCars,
  listTracks,
  removeAnnouncementChannel,
  revokeUser,
  setEditEnabled,
  setEditWindow,
  upsertConnectedUser,
  upsertGuild,
} from './db';
import { requireEnvValue } from './env';
import { jsonResponse } from './http';
import { formatLapTime } from './pb';
import type { DiscordUser, Env, Interaction, InteractionOption } from './types';

const MANAGE_GUILD_BIT = 1n << 5n;

/** True when the invoking member has the Manage Guild permission (bit 5). */
export function hasManageGuild(interaction: Interaction): boolean {
  const permissions = interaction.member?.permissions;
  if (typeof permissions !== 'string' || permissions.length === 0) return false;
  try {
    return (BigInt(permissions) & MANAGE_GUILD_BIT) !== 0n;
  } catch {
    return false;
  }
}

function interactionMessage(content: string, ephemeral = true): Response {
  return jsonResponse({
    type: 4,
    data: { content, flags: ephemeral ? 64 : 0 },
  });
}

function invokingUser(interaction: Interaction): DiscordUser | null {
  return interaction.member?.user ?? interaction.user ?? null;
}

function displayName(user: DiscordUser | null): string {
  return user?.global_name || user?.username || 'Unknown user';
}

function optionValue(
  options: InteractionOption[] | undefined,
  name: string,
): string | number | boolean | undefined {
  return options?.find((option) => option.name === name)?.value;
}

function stringOption(options: InteractionOption[] | undefined, name: string): string | undefined {
  const value = optionValue(options, name);
  return typeof value === 'string' ? value : undefined;
}

function integerOption(options: InteractionOption[] | undefined, name: string): number | undefined {
  const value = optionValue(options, name);
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined;
}

function isNonNegativeInteger(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value >= 0;
}

function clampLimit(value: number | undefined, fallback = 10): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(25, Math.max(1, Math.trunc(value)));
}

function normalizeChannelId(value: string): string | null {
  const id = value.trim().replace(/^<#/, '').replace(/>$/, '');
  return /^\d{17,20}$/.test(id) ? id : null;
}

function adminDenied(): Response {
  return interactionMessage('You need the Manage Server permission to use this command.', true);
}

function requireGuild(interaction: Interaction): string | null {
  return interaction.guild_id ?? null;
}

/** POST /interactions: verify Discord's Ed25519 signature, then dispatch. */
export async function handleInteraction(request: Request, env: Env): Promise<Response> {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  if (!signature || !timestamp) {
    return jsonResponse({ error: 'Missing Discord signature headers' }, 401);
  }

  const body = await request.text();
  let publicKey: string;
  try {
    publicKey = requireEnvValue(env.DISCORD_PUBLIC_KEY, 'DISCORD_PUBLIC_KEY');
  } catch (error) {
    console.error('Discord configuration error', error);
    return jsonResponse({ error: 'Bot is not configured' }, 500);
  }

  const verified = await verifyDiscordSignature(publicKey, signature, timestamp, body);
  if (!verified) return jsonResponse({ error: 'Invalid request signature' }, 401);

  let interaction: Interaction;
  try {
    interaction = JSON.parse(body) as Interaction;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  if (interaction.type === 1) return jsonResponse({ type: 1 });
  if (interaction.type === 3) {
    return interactionMessage('This component is no longer available.', true);
  }
  if (interaction.type !== 2) {
    return jsonResponse({ error: 'Unsupported interaction type' }, 400);
  }

  try {
    return await dispatchCommand(interaction, env);
  } catch (error) {
    console.error('Interaction handling failed', error);
    return interactionMessage('Something went wrong while handling that command.', true);
  }
}

async function dispatchCommand(interaction: Interaction, env: Env): Promise<Response> {
  switch (interaction.data?.name) {
    case 'connect':
      return handleConnect(interaction, env);
    case 'status':
      return handleStatus(interaction, env);
    case 'disconnect':
      return handleDisconnect(interaction, env);
    case 'forgetme':
      return handleForgetMe(interaction, env);
    case 'channels':
      return handleChannels(interaction, env);
    case 'settings':
      return handleSettings(interaction, env);
    case 'pb':
      return handlePb(interaction, env);
    case 'leaderboard':
      return handleLeaderboard(interaction, env);
    case 'mylaps':
      return handleMyLaps(interaction, env);
    case 'tracks':
      return handleTracks(interaction, env);
    case 'cars':
      return handleCars(interaction, env);
    default:
      return interactionMessage('Unknown command.', true);
  }
}

async function handleConnect(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);
  if (!user) return interactionMessage('Could not determine your Discord user.', true);

  const token = generateLinkToken();
  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();

  await upsertGuild(env.DB, guildId);
  await upsertConnectedUser(env.DB, guildId, user.id, displayName(user), tokenHash, now);
  await insertConsentEvent(env.DB, guildId, user.id, 'connect', 'v1', now);

  return interactionMessage(
    [
      '✅ Connected for **RaceRoom** only.',
      '',
      'Consent (v1): by uploading laps you agree that your RaceRoom lap times and player details are stored for personal-best tracking. Use `/disconnect` or `/forgetme` at any time.',
      '',
      'Save this in the SimHub plugin. It will not be shown again.',
      '```',
      token,
      '```',
    ].join('\n'),
  );
}

async function handleStatus(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  const row = await findUserByDiscord(env.DB, guildId, user.id);
  if (!row) {
    return interactionMessage('You are not linked. Run `/connect` to get an upload token.', true);
  }

  const raceRoomUserId = row.race_room_user_id && row.race_room_user_id > 0
    ? String(row.race_room_user_id)
    : 'not set';
  return interactionMessage(
    [
      `Status: **${row.revoked_at ? 'Disconnected' : 'Linked'}**`,
      `Consent version: ${row.consent_version}`,
      `Last upload: ${row.last_upload_at ?? 'never'}`,
      `RaceRoom user id: ${raceRoomUserId}`,
      `Player name: ${row.player_name ?? 'not set'}`,
      '',
      row.revoked_at ? 'Run `/connect` to generate a new token.' : 'Uploads are active.',
    ].join('\n'),
  );
}

async function handleDisconnect(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  const existing = await findUserByDiscord(env.DB, guildId, user.id);
  const now = new Date().toISOString();
  await revokeUser(env.DB, guildId, user.id, now);
  await insertConsentEvent(
    env.DB,
    guildId,
    user.id,
    'disconnect',
    existing?.consent_version ?? 'v1',
    now,
  );

  return interactionMessage(
    existing
      ? 'Disconnected. Your upload token no longer works; lap history and PBs are kept.'
      : 'You were not linked, so there was nothing to disconnect.',
  );
}

async function handleForgetMe(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  await revokeUser(env.DB, guildId, user.id, new Date().toISOString());
  await deleteUserData(env.DB, guildId, user.id);
  return interactionMessage(
    'Deleted your link and all stored laps, PBs, and consent records for this server. Future uploads with the old token will be rejected.',
  );
}

async function handleChannels(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);

  const subcommand = interaction.data?.options?.[0];
  const action = subcommand?.name ?? 'list';

  if (action === 'list') {
    const channels = await listAnnouncementChannels(env.DB, guildId);
    return interactionMessage(
      channels.length === 0
        ? 'No announcement channels configured.'
        : `Announcement channels:\n${channels.map((id) => `<#${id}>`).join('\n')}`,
    );
  }

  if (action !== 'add' && action !== 'remove') {
    return interactionMessage('Unknown channels subcommand.', true);
  }
  if (!hasManageGuild(interaction)) return adminDenied();

  const rawChannel = stringOption(subcommand?.options, 'channel');
  const channelId = rawChannel ? normalizeChannelId(rawChannel) : null;
  if (!channelId) return interactionMessage('Please provide a valid channel.', true);

  await upsertGuild(env.DB, guildId);
  if (action === 'add') {
    await addAnnouncementChannel(env.DB, guildId, channelId);
    return interactionMessage(`Added <#${channelId}> as an announcement channel.`);
  }

  await removeAnnouncementChannel(env.DB, guildId, channelId);
  return interactionMessage(`Removed <#${channelId}> from announcement channels.`);
}

async function handleSettings(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);
  if (!hasManageGuild(interaction)) return adminDenied();

  const subcommand = interaction.data?.options?.[0];
  const action = subcommand?.name ?? 'show';

  await upsertGuild(env.DB, guildId);

  if (action === 'edit') {
    const mode = stringOption(subcommand?.options, 'mode')?.toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
      return interactionMessage('Mode must be `on` or `off`.', true);
    }
    await setEditEnabled(env.DB, guildId, mode === 'on');
    return interactionMessage(`PB message editing is now **${mode}**.`);
  }

  if (action === 'window') {
    const count = integerOption(subcommand?.options, 'count');
    if (
      count === undefined ||
      count < MIN_EDIT_WINDOW ||
      count > MAX_EDIT_WINDOW
    ) {
      return interactionMessage(`Window must be between ${MIN_EDIT_WINDOW} and ${MAX_EDIT_WINDOW}.`, true);
    }
    await setEditWindow(env.DB, guildId, count);
    return interactionMessage(
      count === 0
        ? 'Editing is disabled by the window; every PB will be a new message.'
        : `Up to ${count} new post(s) may appear before editing stops.`,
    );
  }

  if (action === 'show') {
    const settings = await getGuildSettings(env.DB, guildId);
    return interactionMessage(
      [
        'Announcement settings:',
        `Editing: **${settings.edit_enabled ? 'on' : 'off'}**`,
        `New-post window: **${settings.edit_window}**`,
      ].join('\n'),
    );
  }

  return interactionMessage('Unknown settings subcommand.', true);
}

async function handlePb(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const options = interaction.data?.options;
  const trackId = integerOption(options, 'track');
  const layoutId = integerOption(options, 'layout');
  const carId = integerOption(options, 'car');
  if (!guildId) return interactionMessage('Use this command inside a server.', true);
  if (!isNonNegativeInteger(trackId) || !isNonNegativeInteger(layoutId) || !isNonNegativeInteger(carId)) {
    return interactionMessage('Track, layout, and car must be non-negative integers.', true);
  }

  const invokerId = invokingUser(interaction)?.id;
  const requestedUserId = stringOption(options, 'user');
  if (!invokerId) return interactionMessage('Could not determine your Discord user.', true);
  if (requestedUserId && requestedUserId !== invokerId && !hasManageGuild(interaction)) {
    return interactionMessage('Only admins can look up another user’s PB.', true);
  }
  const targetUserId = requestedUserId ?? invokerId;

  const row = await getPbForUser(env.DB, guildId, targetUserId, trackId, layoutId, carId);
  if (!row) return interactionMessage('No personal best found for that combo.', true);

  const trackLabel = row.track_name
    ? `${row.track_name} (layout ${layoutId})`
    : `Track ${trackId} (layout ${layoutId})`;
  const carLabel = row.car_name ? row.car_name : `Car ${carId}`;
  return interactionMessage(
    [
      `🏁 PB for <@${targetUserId}>`,
      `${trackLabel} · ${carLabel}`,
      `Time: \`${formatLapTime(row.best_lap_time_ms)}\` · Achieved: ${row.achieved_at}`,
    ].join('\n'),
  );
}

async function handleLeaderboard(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const options = interaction.data?.options;
  const trackId = integerOption(options, 'track');
  const layoutId = integerOption(options, 'layout');
  const carId = integerOption(options, 'car');
  if (!guildId) return interactionMessage('Use this command inside a server.', true);
  if (!isNonNegativeInteger(trackId) || !isNonNegativeInteger(layoutId) || !isNonNegativeInteger(carId)) {
    return interactionMessage('Track, layout, and car must be non-negative integers.', true);
  }

  const limit = clampLimit(integerOption(options, 'top'));
  const rows = await getLeaderboard(env.DB, guildId, trackId, layoutId, carId, limit);
  if (rows.length === 0) return interactionMessage('No personal bests for that combo yet.', true);

  const lines = rows.map((row, index) => {
    const name = row.display_name
      ? `${row.display_name} (<@${row.discord_user_id}>)`
      : `<@${row.discord_user_id}>`;
    return `${String(index + 1).padStart(2, '0')}. ${name} — ${formatLapTime(row.best_lap_time_ms)}`;
  });

  return interactionMessage(
    `🏁 Leaderboard — track ${trackId} / layout ${layoutId} / car ${carId}\n\`\`\`\n${lines.join('\n')}\n\`\`\``,
  );
}

async function handleMyLaps(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  const options = interaction.data?.options;
  const trackId = integerOption(options, 'track');
  const layoutId = integerOption(options, 'layout');
  const carId = integerOption(options, 'car');
  if (
    (trackId !== undefined && !isNonNegativeInteger(trackId)) ||
    (layoutId !== undefined && !isNonNegativeInteger(layoutId)) ||
    (carId !== undefined && !isNonNegativeInteger(carId))
  ) {
    return interactionMessage('Filters must be non-negative integers.', true);
  }

  const limit = clampLimit(integerOption(options, 'limit'));
  const rows = await getRecentLaps(
    env.DB,
    guildId,
    user.id,
    { trackId, layoutId, carId },
    limit,
  );
  if (rows.length === 0) return interactionMessage('No laps found for those filters.', true);

  const lines = rows.map((row) => {
    const flag = row.is_valid ? '✅' : '⚠️';
    const session = row.session_type || 'session n/a';
    return `${flag} ${formatLapTime(row.lap_time_ms)} · T${row.track_id}/L${row.layout_id} · C${row.car_id} · ${session} · ${row.recorded_at}`;
  });

  return interactionMessage(`Your recent laps:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

async function handleTracks(interaction: Interaction, env: Env): Promise<Response> {
  const rows = await listTracks(env.DB);
  if (rows.length === 0) return interactionMessage('No tracks have been uploaded yet.', true);
  const lines = rows.map((row) => `${row.track_id}/${row.layout_id} — ${row.name}`);
  return interactionMessage(`Known tracks:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

async function handleCars(interaction: Interaction, env: Env): Promise<Response> {
  const rows = await listCars(env.DB);
  if (rows.length === 0) return interactionMessage('No cars have been uploaded yet.', true);
  const lines = rows.map((row) => `${row.model_id}/${row.class_id} — ${row.name}`);
  return interactionMessage(`Known cars:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}
