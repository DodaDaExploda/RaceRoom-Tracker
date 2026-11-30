import type { GuildSettings, TrackedAnnouncement } from './types';

export const DEFAULT_EDIT_ENABLED = true;
export const DEFAULT_EDIT_WINDOW = 3;
export const MIN_EDIT_WINDOW = 0;
export const MAX_EDIT_WINDOW = 20;

/** Accept D1's 0/1 integers as well as booleans from callers and tests. */
type GuildSettingsInput = {
  edit_enabled?: unknown;
  edit_window?: unknown;
};

export function normalizeGuildSettings(value: GuildSettingsInput | null | undefined): GuildSettings {
  const enabled = value?.edit_enabled;
  const window = value?.edit_window;

  const edit_enabled =
    enabled === undefined
      ? DEFAULT_EDIT_ENABLED
      : enabled === true || enabled === 1 || enabled === '1';

  const numericWindow = window === undefined ? DEFAULT_EDIT_WINDOW : Number(window);
  const edit_window = Number.isFinite(numericWindow)
    ? Math.min(MAX_EDIT_WINDOW, Math.max(MIN_EDIT_WINDOW, Math.trunc(numericWindow)))
    : DEFAULT_EDIT_WINDOW;

  return { edit_enabled, edit_window };
}

export type AnnouncementAction = 'edit' | 'post';

/**
 * Decide whether a PB should edit the user's tracked message or create a fresh one.
 *
 * `currentPostNumber` is the newest fresh-post sequence number in that channel.
 * The difference from the tracked message's sequence is the number of intervening
 * new PB posts. Edits do not increment the sequence.
 */
export function chooseAnnouncementAction(
  settings: GuildSettings,
  tracked: TrackedAnnouncement | null | undefined,
  currentPostNumber: number,
): AnnouncementAction {
  if (!settings.edit_enabled || settings.edit_window <= 0) return 'post';
  if (!tracked) return 'post';

  const interveningPosts = currentPostNumber - tracked.post_number;
  if (!Number.isFinite(interveningPosts) || interveningPosts < 0) return 'post';
  return interveningPosts <= settings.edit_window ? 'edit' : 'post';
}
