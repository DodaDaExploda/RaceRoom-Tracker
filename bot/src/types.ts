export interface Env {
  DB: D1Database;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  DISCORD_BOT_TOKEN: string;
  DISCORD_GUILD_ID?: string;
}

/** One POST body sent by the RaceRoom SimHub plugin for a completed lap. */
export interface LapPayload {
  lapId: string;
  trackId: number;
  layoutId: number;
  trackName: string;
  layoutName?: string;
  carId: number;
  carClassId: number;
  carName: string;
  carClassName?: string;
  raceRoomUserId: number;
  playerName: string;
  lapTimeMs: number;
  isValid: boolean;
  sessionType: string;
  /** Metadata only. The plugin enforces the leaderboard-only upload rule. */
  gameMode?: string;
  recordedAt: string;
}

/** One driver's own result in a RaceRoom online race. */
export interface RaceDriverPayload {
  raceRoomUserId: number;
  playerName: string;
  carNumber: number;
  carId: number;
  carClassId: number;
  carName?: string;
  carClassName?: string;
  startPosition: number | null;
  finishPosition: number | null;
  finishStatus: string;
  completedLaps: number;
  bestLapMs: number | null;
  totalTimeMs: number | null;
  /** RaceRoom incident points for the uploading driver; null when unavailable. */
  incidentPoints?: number | null;
  /** Server incident limit; null when the server reports none. */
  maxIncidentPoints?: number | null;
}

/**
 * One POST body sent by the RaceRoom plugin for its own driver's race result.
 * The worker consolidates uploads that describe the same race into one embed.
 */
export interface RacePayload {
  gameMode: string;
  trackId: number;
  layoutId: number;
  trackName: string;
  layoutName: string;
  sessionLaps: number;
  startedAt: string;
  finishedAt: string;
  /** Finish/end-of-observation field fingerprint. */
  fieldFingerprint: string;
  /** Green-start field fingerprint; null/missing when unknown (old plugin or late join). */
  startFieldFingerprint?: string | null;
  participantCount: number;
  driver: RaceDriverPayload;
}

/** One driver line in a race embed. */
export interface RaceEmbedParticipant {
  name: string;
  carName: string;
  carClassName: string | null;
  startPosition: number | null;
  finishPosition: number | null;
  finishStatus: string;
  bestLapMs: number | null;
  totalTimeMs: number | null;
  incidentPoints?: number | null;
  maxIncidentPoints?: number | null;
}

/** One plugin version published to members. */
export interface PluginReleaseNotes {
  version: string;
  releasedAt: string;
  summary: string;
  changes: string[];
  url?: string;
}

/** All values needed to build a consolidated race embed. */
export interface RaceEmbedData {
  guildId: string;
  raceId: number;
  gameMode: string;
  trackName: string;
  layoutName: string;
  sessionLaps: number;
  startedAt: string;
  participantCount: number;
  participants: RaceEmbedParticipant[];
}

export interface LinkedUser {
  guild_id: string;
  discord_user_id: string;
  display_name: string | null;
  race_room_user_id: number | null;
  player_name: string | null;
  link_token_hash: string;
  linked_at: string;
  consent_version: string;
  consent_accepted_at: string;
  revoked_at: string | null;
  last_upload_at: string | null;
}

export interface GuildSettings {
  edit_enabled: boolean;
  edit_window: number;
}

export interface TrackedAnnouncement {
  guild_id: string;
  channel_id: string;
  discord_user_id: string;
  track_id: number;
  layout_id: number;
  car_id: number;
  message_id: string;
  post_number: number;
  lap_id: string;
  updated_at: string | null;
}

export interface AnnouncementPostData {
  guildId: string;
  channelId: string;
  discordUserId: string;
  trackId: number;
  layoutId: number;
  carId: number;
  messageId: string;
  lapId: string;
}

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

export interface InteractionOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  focused?: boolean;
  options?: InteractionOption[];
}

export interface InteractionData {
  name?: string;
  custom_id?: string;
  options?: InteractionOption[];
}

export interface Interaction {
  id: string;
  type: number;
  token: string;
  guild_id?: string;
  channel_id?: string;
  user?: DiscordUser;
  member?: {
    user?: DiscordUser;
    permissions?: string;
    roles?: string[];
  };
  data?: InteractionData;
}

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title?: string;
  color?: number;
  description?: string;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

/** All values needed to build a personal-best announcement embed. */
export interface PbEmbedData {
  guildId: string;
  discordUserId: string;
  lapId: string;
  trackId: number;
  layoutId: number;
  trackName: string;
  layoutName: string;
  carId: number;
  carClassId: number;
  carName: string;
  carClassName: string;
  lapTimeMs: number;
  previousBestMs: number | null;
  deltaMs: number | null;
  sessionType: string;
  gameMode?: string;
  playerName: string;
  raceRoomUserId: number;
  recordedAt: string;
}
