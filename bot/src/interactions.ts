import { MAX_EDIT_WINDOW, MIN_EDIT_WINDOW } from './announcements';
import { generateLinkToken, isDiscordPublicKey, sha256Hex, verifyDiscordSignature } from './auth';
import {
  addAnnouncementChannel,
  addRaceChannel,
  addReleaseChannel,
  deleteUserData,
  findUserByDiscord,
  getGuildSettings,
  getLeaderboard,
  getPbForUser,
  getRecentLaps,
  insertConsentEvent,
  listAnnouncementChannels,
  listCars,
  listCarClasses,
  listRaceChannels,
  listRaceIdsForUser,
  listReleaseChannels,
  listTracks,
  removeAnnouncementChannel,
  removeRaceChannel,
  removeReleaseChannel,
  revokeUser,
  setEditEnabled,
  setEditWindow,
  upsertConnectedUser,
  upsertGuild,
} from './db';
import { announcePluginRelease, cleanupRacesAfterForget } from './discord';
import type { CarClassRow, CarRow, LeaderboardRow, TrackRow } from './db';
import { markPluginReleaseAnnounced } from './db';
import { requireEnvValue } from './env';
import { jsonResponse } from './http';
import { PLUGIN_RELEASE } from './pluginRelease';
import type { LookupCandidate, LookupResolution } from './lookup';
import { formatLookupMatches, resolveLookup, suggestLookup } from './lookup';
import { formatDiscordTimestamp, formatLapTime } from './pb';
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

/**
 * Discord gives autocomplete handlers about 3 seconds to respond. Cap the DB
 * work well inside that so a slow/cold D1 query cannot turn into "options
 * failed to load"; the handler still answers with an empty choice list.
 */
const AUTOCOMPLETE_TIMEOUT_MS = 1500;

function firstReadable(fallback: string, ...values: Array<string | null | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed && !/^unknown\b/i.test(trimmed)) return trimmed;
  }
  return fallback;
}

function displayPair(
  primary: string | null | undefined,
  secondary: string | null | undefined,
  primaryFallback: string,
  secondaryFallback: string,
): string {
  const first = firstReadable(primaryFallback, primary);
  const second = firstReadable(secondaryFallback, secondary);
  return second === secondaryFallback ? first : `${first} — ${second}`;
}

/** One leaderboard line: rank, driver, time, and the car/class used for that time. */
export function formatLeaderboardEntry(index: number, row: LeaderboardRow): string {
  const name = firstReadable('Unknown player', row.display_name);
  const car = displayPair(row.car_name, row.car_class_name, 'Unknown car', 'Unknown class');
  return `${String(index + 1).padStart(2, '0')}. ${name} — ${formatLapTime(row.best_lap_time_ms)} · ${car}`;
}

function trackCandidates(rows: TrackRow[]): LookupCandidate[] {
  const byId = new Map<number, LookupCandidate>();
  for (const row of rows) {
    const label = firstReadable('Unknown track', row.name);
    const existing = byId.get(row.track_id);
    if (existing) {
      if (!existing.aliases.includes(label)) existing.aliases.push(label);
      continue;
    }
    byId.set(row.track_id, { id: row.track_id, label, aliases: [label] });
  }
  return Array.from(byId.values()).sort((left, right) => left.label.localeCompare(right.label));
}

function layoutCandidates(rows: TrackRow[]): LookupCandidate[] {
  const byId = new Map<number, LookupCandidate>();
  for (const row of rows) {
    const track = firstReadable('Unknown track', row.name);
    const layout = firstReadable('Unknown layout', row.layout_name);
    const label = `${track} — ${layout}`;
    const existing = byId.get(row.layout_id);
    if (existing) {
      for (const alias of [layout, track, label]) {
        if (!existing.aliases.includes(alias)) existing.aliases.push(alias);
      }
      continue;
    }
    byId.set(row.layout_id, { id: row.layout_id, label, aliases: [layout, track, label] });
  }
  return Array.from(byId.values()).sort((left, right) => left.label.localeCompare(right.label));
}

function carCandidates(rows: CarRow[]): LookupCandidate[] {
  const byId = new Map<number, LookupCandidate>();
  for (const row of rows) {
    const label = firstReadable('Unknown car', row.name);
    const className = firstReadable('Unknown class', row.class_name);
    const existing = byId.get(row.model_id);
    if (existing) {
      for (const alias of [label, className]) {
        if (!existing.aliases.includes(alias)) existing.aliases.push(alias);
      }
      continue;
    }
    byId.set(row.model_id, { id: row.model_id, label, aliases: [label, className] });
  }
  return Array.from(byId.values()).sort((left, right) => left.label.localeCompare(right.label));
}

function classCandidates(rows: CarClassRow[]): LookupCandidate[] {
  return rows
    .map((row) => {
      const label = firstReadable('Unknown class', row.name);
      return { id: row.class_id, label, aliases: [label] };
    })
    .sort((left, right) => left.label.localeCompare(right.label));
}

function autocompleteResponse(candidates: LookupCandidate[]): Response {
  return jsonResponse({
    type: 8,
    data: {
      choices: candidates.map((candidate) => ({
        name: candidate.label.slice(0, 100),
        value: String(candidate.id),
      })),
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function lookupProblem<T extends LookupCandidate>(
  kind: string,
  plural: string,
  resolution: LookupResolution<T>,
  hasCandidates: boolean,
): string | null {
  if (resolution.item) return null;
  if (!hasCandidates) return `No ${plural} have been uploaded yet.`;
  if (resolution.matches.length > 1) {
    return `More than one ${kind} matched. Choose one of: ${formatLookupMatches(resolution.matches)}.`;
  }
  return `No known ${kind} matched that name. Pick one from the suggestions.`;
}

interface ResolvedCombo {
  track?: LookupCandidate;
  layout?: LookupCandidate;
  car?: LookupCandidate;
  carClass?: LookupCandidate;
  error?: string;
}

interface ComboRequirements {
  requireTrack: boolean;
  requireLayout: boolean;
  requireCarOrClass: boolean;
}

async function resolveComboOptions(
  db: D1Database,
  options: InteractionOption[] | undefined,
  requirements: ComboRequirements,
): Promise<ResolvedCombo> {
  const trackInput = stringOption(options, 'track');
  const layoutInput = stringOption(options, 'layout');
  const carInput = stringOption(options, 'car');
  const classInput = stringOption(options, 'class');

  if (requirements.requireTrack && !trackInput) {
    return { error: 'Choose a track from the suggestions.' };
  }
  if (requirements.requireLayout && !layoutInput) {
    return { error: 'Choose a layout from the suggestions.' };
  }

  const tracks = trackInput || layoutInput ? await listTracks(db) : [];
  const cars = carInput ? await listCars(db) : [];
  const classes = classInput ? await listCarClasses(db) : [];

  const resolved: ResolvedCombo = {};

  if (trackInput) {
    const candidates = trackCandidates(tracks);
    const result = resolveLookup(trackInput, candidates);
    const problem = lookupProblem('track', 'tracks', result, candidates.length > 0);
    if (problem) return { error: problem };
    resolved.track = result.item ?? undefined;
  }

  if (layoutInput) {
    const candidates = layoutCandidates(tracks);
    const result = resolveLookup(layoutInput, candidates);
    const problem = lookupProblem('layout', 'layouts', result, candidates.length > 0);
    if (problem) return { error: problem };
    resolved.layout = result.item ?? undefined;
  }

  if (carInput) {
    const candidates = carCandidates(cars);
    const result = resolveLookup(carInput, candidates);
    const problem = lookupProblem('car', 'cars', result, candidates.length > 0);
    if (problem) return { error: problem };
    resolved.car = result.item ?? undefined;
  }

  if (classInput) {
    const candidates = classCandidates(classes);
    const result = resolveLookup(classInput, candidates);
    const problem = lookupProblem('car class', 'car classes', result, candidates.length > 0);
    if (problem) return { error: problem };
    resolved.carClass = result.item ?? undefined;
  }

  if (requirements.requireCarOrClass && !resolved.car && !resolved.carClass) {
    return { error: 'Choose a car or a car class.' };
  }

  return resolved;
}

async function playerLabel(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  fallback?: string,
): Promise<string> {
  const row = await findUserByDiscord(db, guildId, discordUserId);
  return firstReadable('Unknown player', row?.display_name, row?.player_name, fallback);
}

async function handleAutocomplete(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return autocompleteResponse([]);

  const options = interaction.data?.options;
  const focused = options?.find((option) => option.focused === true);
  if (!focused || typeof focused.value !== 'string') return autocompleteResponse([]);

  const started = Date.now();
  const query = focused.value;
  let candidates: LookupCandidate[] = [];

  try {
    candidates = await withTimeout(
      (async () => {
        switch (focused.name) {
          case 'track':
            return trackCandidates(await listTracks(env.DB));
          case 'layout': {
            const tracks = await listTracks(env.DB);
            const trackInput = stringOption(options, 'track');
            const trackResult = trackInput
              ? resolveLookup(trackInput, trackCandidates(tracks))
              : null;
            const scoped = trackResult?.item
              ? tracks.filter((row) => row.track_id === trackResult.item?.id)
              : tracks;
            return layoutCandidates(scoped);
          }
          case 'car':
            return carCandidates(await listCars(env.DB));
          case 'class':
            return classCandidates(await listCarClasses(env.DB));
          default:
            return [] as LookupCandidate[];
        }
      })(),
      AUTOCOMPLETE_TIMEOUT_MS,
      [] as LookupCandidate[],
    );
  } catch (error) {
    console.error('Autocomplete lookup failed', {
      field: focused.name,
      guildId,
      ms: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    });
    return autocompleteResponse([]);
  }

  const elapsedMs = Date.now() - started;
  if (elapsedMs >= AUTOCOMPLETE_TIMEOUT_MS) {
    console.warn('Autocomplete timed out', { field: focused.name, guildId, ms: elapsedMs });
  } else if (elapsedMs > 1000) {
    console.warn('Autocomplete slow', {
      field: focused.name,
      guildId,
      ms: elapsedMs,
      candidates: candidates.length,
    });
  }

  return autocompleteResponse(suggestLookup(query, candidates, 25));
}

/** POST /interactions: verify Discord's Ed25519 signature, then dispatch. */
export async function handleInteraction(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  if (!signature || !timestamp) {
    return jsonResponse({ error: 'Missing Discord signature headers' }, 401);
  }

  const body = await request.text();
  let publicKey: string;
  try {
    publicKey = requireEnvValue(env.DISCORD_PUBLIC_KEY, 'DISCORD_PUBLIC_KEY').trim();
  } catch (error) {
    console.error('Discord configuration error', error);
    return jsonResponse({ error: 'Bot is not configured' }, 503);
  }

  if (!isDiscordPublicKey(publicKey)) {
    console.error('Discord configuration error', {
      variable: 'DISCORD_PUBLIC_KEY',
      reason: 'expected 64 hex characters (32-byte Ed25519 key)',
      length: publicKey.length,
      placeholder: /replace/i.test(publicKey),
    });
    return jsonResponse({ error: 'Bot is not configured' }, 503);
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
  if (interaction.type === 4) {
    try {
      return await handleAutocomplete(interaction, env);
    } catch (error) {
      console.error('Autocomplete handling failed', error);
      return autocompleteResponse([]);
    }
  }
  if (interaction.type !== 2) {
    return jsonResponse({ error: 'Unsupported interaction type' }, 400);
  }

  try {
    return await dispatchCommand(interaction, env, ctx);
  } catch (error) {
    console.error('Interaction handling failed', error);
    return interactionMessage('Something went wrong while handling that command.', true);
  }
}

async function dispatchCommand(
  interaction: Interaction,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  switch (interaction.data?.name) {
    case 'connect':
      return handleConnect(interaction, env);
    case 'status':
      return handleStatus(interaction, env);
    case 'disconnect':
      return handleDisconnect(interaction, env);
    case 'forgetme':
      return handleForgetMe(interaction, env, ctx);
    case 'channels':
      return handleChannels(interaction, env);
    case 'racechannels':
      return handleRaceChannels(interaction, env);
    case 'releasechannels':
      return handleReleaseChannels(interaction, env);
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
    case 'classes':
      return handleClasses(interaction, env);
    case 'post-release':
      return handlePostRelease(interaction, env);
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
      'Consent (v1): by uploading laps and race results you agree that your RaceRoom lap times, race results, and player details are stored for personal-best and race tracking. Use `/disconnect` or `/forgetme` at any time.',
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

  return interactionMessage(
    [
      `Status: **${row.revoked_at ? 'Disconnected' : 'Linked'}**`,
      `Consent version: ${row.consent_version}`,
      `Last upload: ${row.last_upload_at ? formatDiscordTimestamp(row.last_upload_at) : 'never'}`,
      `RaceRoom player: ${row.player_name ?? 'not set'}`,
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

async function handleForgetMe(
  interaction: Interaction,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  const raceIds = await listRaceIdsForUser(env.DB, guildId, user.id);
  await revokeUser(env.DB, guildId, user.id, new Date().toISOString());
  await deleteUserData(env.DB, guildId, user.id);

  if (raceIds.length > 0) {
    ctx.waitUntil(cleanupRacesAfterForget(env, raceIds));
  }

  return interactionMessage(
    'Deleted your link and all stored laps, PBs, race results, and consent records for this server. Future uploads with the old token will be rejected.',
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

async function handleRaceChannels(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);

  const subcommand = interaction.data?.options?.[0];
  const action = subcommand?.name ?? 'list';

  if (action === 'list') {
    const raceChannels = await listRaceChannels(env.DB, guildId);
    const announcementChannels = await listAnnouncementChannels(env.DB, guildId);
    const raceLines =
      raceChannels.length > 0
        ? raceChannels.map((id) => `<#${id}>`).join('\n')
        : 'none configured';

    return interactionMessage(
      [
        `Race result channels:\n${raceLines}`,
        '',
        raceChannels.length === 0
          ? `Race results currently fall back to the announcement channels:\n${
              announcementChannels.length > 0
                ? announcementChannels.map((id) => `<#${id}>`).join('\n')
                : 'none configured'
            }`
          : 'PB announcements still use `/channels`.',
      ].join('\n'),
    );
  }

  if (action !== 'add' && action !== 'remove') {
    return interactionMessage('Unknown racechannels subcommand.', true);
  }
  if (!hasManageGuild(interaction)) return adminDenied();

  const rawChannel = stringOption(subcommand?.options, 'channel');
  const channelId = rawChannel ? normalizeChannelId(rawChannel) : null;
  if (!channelId) return interactionMessage('Please provide a valid channel.', true);

  await upsertGuild(env.DB, guildId);
  if (action === 'add') {
    await addRaceChannel(env.DB, guildId, channelId);
    return interactionMessage(
      `Added <#${channelId}> as a race result channel. PB announcements are unchanged.`,
    );
  }

  await removeRaceChannel(env.DB, guildId, channelId);
  return interactionMessage(`Removed <#${channelId}> from race result channels.`);
}

async function handleReleaseChannels(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);

  const subcommand = interaction.data?.options?.[0];
  const action = subcommand?.name ?? 'list';

  if (action === 'list') {
    const releaseChannels = await listReleaseChannels(env.DB, guildId);
    const announcementChannels = await listAnnouncementChannels(env.DB, guildId);
    const releaseLines =
      releaseChannels.length > 0
        ? releaseChannels.map((id) => `<#${id}>`).join('\n')
        : 'none configured';

    return interactionMessage(
      [
        `Plugin update channels:\n${releaseLines}`,
        '',
        releaseChannels.length === 0
          ? `Plugin updates currently fall back to the announcement channels:\n${
              announcementChannels.length > 0
                ? announcementChannels.map((id) => `<#${id}>`).join('\n')
                : 'none configured'
            }`
          : 'PB announcements still use `/channels`; race results use `/racechannels`.',
      ].join('\n'),
    );
  }

  if (action !== 'add' && action !== 'remove') {
    return interactionMessage('Unknown releasechannels subcommand.', true);
  }
  if (!hasManageGuild(interaction)) return adminDenied();

  const rawChannel = stringOption(subcommand?.options, 'channel');
  const channelId = rawChannel ? normalizeChannelId(rawChannel) : null;
  if (!channelId) return interactionMessage('Please provide a valid channel.', true);

  await upsertGuild(env.DB, guildId);
  if (action === 'add') {
    await addReleaseChannel(env.DB, guildId, channelId);
    return interactionMessage(
      `Added <#${channelId}> as a plugin update channel. PB and race channels are unchanged.`,
    );
  }

  await removeReleaseChannel(env.DB, guildId, channelId);
  return interactionMessage(`Removed <#${channelId}> from plugin update channels.`);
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

function comboFilter(resolved: ResolvedCombo): { carId?: number; classId?: number } {
  if (resolved.car) return { carId: resolved.car.id };
  if (resolved.carClass) return { classId: resolved.carClass.id };
  return {};
}

async function handlePb(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);

  const options = interaction.data?.options;
  const resolved = await resolveComboOptions(env.DB, options, {
    requireTrack: true,
    requireLayout: true,
    requireCarOrClass: true,
  });
  if (resolved.error || !resolved.track || !resolved.layout) {
    return interactionMessage(resolved.error ?? 'Choose a track and layout.', true);
  }

  const invoker = invokingUser(interaction);
  const invokerId = invoker?.id;
  const requestedUserId = stringOption(options, 'user');
  if (!invokerId) return interactionMessage('Could not determine your Discord user.', true);
  if (requestedUserId && requestedUserId !== invokerId && !hasManageGuild(interaction)) {
    return interactionMessage('Only admins can look up another user’s PB.', true);
  }
  const targetUserId = requestedUserId ?? invokerId;

  const row = await getPbForUser(
    env.DB,
    guildId,
    targetUserId,
    resolved.track.id,
    resolved.layout.id,
    comboFilter(resolved),
  );
  if (!row) return interactionMessage('No personal best found for that combo.', true);

  const name = await playerLabel(
    env.DB,
    guildId,
    targetUserId,
    targetUserId === invokerId ? displayName(invoker) : undefined,
  );
  const trackLabel = displayPair(
    row.track_name,
    row.layout_name,
    'Unknown track',
    'Unknown layout',
  );
  const carLabel = displayPair(row.car_name, row.car_class_name, 'Unknown car', 'Unknown class');

  return interactionMessage(
    [
      `🏁 PB for ${name}`,
      `${trackLabel} · ${carLabel}`,
      `Time: \`${formatLapTime(row.best_lap_time_ms)}\` · Achieved: ${formatDiscordTimestamp(row.achieved_at)}`,
    ].join('\n'),
  );
}

async function handleLeaderboard(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  if (!guildId) return interactionMessage('Use this command inside a server.', true);

  const options = interaction.data?.options;
  const resolved = await resolveComboOptions(env.DB, options, {
    requireTrack: true,
    requireLayout: true,
    requireCarOrClass: true,
  });
  if (resolved.error || !resolved.track || !resolved.layout) {
    return interactionMessage(resolved.error ?? 'Choose a track and layout.', true);
  }

  const limit = clampLimit(integerOption(options, 'top'));
  const rows = await getLeaderboard(
    env.DB,
    guildId,
    resolved.track.id,
    resolved.layout.id,
    comboFilter(resolved),
    limit,
  );
  if (rows.length === 0) return interactionMessage('No personal bests for that combo yet.', true);

  const lines = rows.map((row, index) => formatLeaderboardEntry(index, row));
  const scope = firstReadable('Unknown car', resolved.car?.label, resolved.carClass?.label);

  return interactionMessage(
    `🏁 Leaderboard — ${resolved.layout.label} · ${scope}\n\`\`\`\n${lines.join('\n')}\n\`\`\``,
  );
}

async function handleMyLaps(interaction: Interaction, env: Env): Promise<Response> {
  const guildId = requireGuild(interaction);
  const user = invokingUser(interaction);
  if (!guildId || !user) return interactionMessage('Use this command inside a server.', true);

  const resolved = await resolveComboOptions(env.DB, interaction.data?.options, {
    requireTrack: false,
    requireLayout: false,
    requireCarOrClass: false,
  });
  if (resolved.error) return interactionMessage(resolved.error, true);

  const rows = await getRecentLaps(
    env.DB,
    guildId,
    user.id,
    {
      trackId: resolved.track?.id,
      layoutId: resolved.layout?.id,
      carId: resolved.car?.id,
      classId: resolved.carClass?.id,
    },
    clampLimit(integerOption(interaction.data?.options, 'limit')),
  );
  if (rows.length === 0) return interactionMessage('No laps found for those filters.', true);

  const lines = rows.map((row) => {
    const flag = row.is_valid ? '✅' : '⚠️';
    const session = firstReadable('session n/a', row.session_type);
    const track = displayPair(row.track_name, row.layout_name, 'Unknown track', 'Unknown layout');
    const car = displayPair(row.car_name, row.car_class_name, 'Unknown car', 'Unknown class');
    return `${flag} ${formatLapTime(row.lap_time_ms)} · ${track} · ${car} · ${session} · ${formatDiscordTimestamp(row.recorded_at)}`;
  });

  return interactionMessage(`Your recent laps:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

async function handleTracks(interaction: Interaction, env: Env): Promise<Response> {
  const rows = await listTracks(env.DB);
  if (rows.length === 0) return interactionMessage('No tracks have been uploaded yet.', true);
  const lines = rows.map((row) =>
    displayPair(row.name, row.layout_name, 'Unknown track', 'Unknown layout'),
  );
  return interactionMessage(`Known tracks:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

async function handleCars(interaction: Interaction, env: Env): Promise<Response> {
  const rows = await listCars(env.DB);
  if (rows.length === 0) return interactionMessage('No cars have been uploaded yet.', true);
  const lines = rows.map((row) => displayPair(row.name, row.class_name, 'Unknown car', 'Unknown class'));
  return interactionMessage(`Known cars:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

async function handleClasses(interaction: Interaction, env: Env): Promise<Response> {
  const rows = await listCarClasses(env.DB);
  if (rows.length === 0) return interactionMessage('No car classes have been uploaded yet.', true);
  const lines = rows.map((row) => firstReadable('Unknown class', row.name));
  return interactionMessage(`Known car classes:\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
}

export async function handlePostRelease(interaction: Interaction, env: Env): Promise<Response> {
  const result = await announcePluginRelease(env, PLUGIN_RELEASE);
  if (result.posted > 0) {
    await markPluginReleaseAnnounced(env.DB, PLUGIN_RELEASE.version, new Date().toISOString());
  }

  const summary =
    result.posted > 0
      ? `Posted v${PLUGIN_RELEASE.version} to **${result.posted}** guild(s)${result.skippedGuilds > 0 ? `, ${result.skippedGuilds} skipped` : ''}.`
      : `No guilds had plugin update or announcement channels configured for v${PLUGIN_RELEASE.version}.`;

  return interactionMessage(
    result.posted > 0 ? `✅ ${summary}` : `⚠️ ${summary}`,
    true,
  );
}
