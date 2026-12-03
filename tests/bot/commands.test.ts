import { describe, expect, it } from 'vitest';
import { ApplicationCommandOptionType, commands } from '../../bot/src/commands';

describe('slash command definitions', () => {
  it('registers every required command', () => {
    expect(commands.map((command) => command.name)).toEqual([
      'connect',
      'status',
      'disconnect',
      'forgetme',
      'channels',
      'racechannels',
      'releasechannels',
      'settings',
      'pb',
      'leaderboard',
      'mylaps',
      'post-release',
      'tracks',
      'cars',
      'classes',
    ]);
  });

  it('uses channel subcommands with a channel option', () => {
    const channels = commands.find((command) => command.name === 'channels');
    expect(channels?.options?.map((option) => option.name)).toEqual(['add', 'remove', 'list']);
    expect(channels?.options?.[0]?.options?.[0]?.type).toBe(ApplicationCommandOptionType.Channel);
  });

  it('uses admin-only race channel subcommands', () => {
    const racechannels = commands.find((command) => command.name === 'racechannels');
    expect(racechannels?.default_member_permissions).toBe('32');
    expect(racechannels?.options?.map((option) => option.name)).toEqual(['add', 'remove', 'list']);
    expect(racechannels?.options?.[0]?.options?.[0]?.type).toBe(
      ApplicationCommandOptionType.Channel,
    );
  });

  it('uses admin-only release channel subcommands', () => {
    const releasechannels = commands.find((command) => command.name === 'releasechannels');
    expect(releasechannels?.default_member_permissions).toBe('32');
    expect(releasechannels?.options?.map((option) => option.name)).toEqual([
      'add',
      'remove',
      'list',
    ]);
    expect(releasechannels?.options?.[0]?.options?.[0]?.type).toBe(
      ApplicationCommandOptionType.Channel,
    );
  });

  it('uses admin-only settings subcommands for editing and window size', () => {
    const settings = commands.find((command) => command.name === 'settings');
    expect(settings?.default_member_permissions).toBe('32');
    expect(settings?.options?.map((option) => option.name)).toEqual(['edit', 'window', 'show']);
    expect(settings?.options?.[1]?.options?.[0]?.min_value).toBe(0);
    expect(settings?.options?.[1]?.options?.[0]?.max_value).toBe(20);
  });

  it('uses autocomplete text options for names and integer options for limits', () => {
    const pb = commands.find((command) => command.name === 'pb');
    expect(pb?.options?.map((option) => option.name)).toEqual([
      'track',
      'layout',
      'car',
      'class',
      'user',
    ]);
    expect(pb?.options?.[0]?.type).toBe(ApplicationCommandOptionType.String);
    expect(pb?.options?.[0]?.autocomplete).toBe(true);
    expect(pb?.options?.[4]?.type).toBe(ApplicationCommandOptionType.User);

    const leaderboard = commands.find((command) => command.name === 'leaderboard');
    expect(leaderboard?.options?.map((option) => option.name)).toEqual([
      'track',
      'layout',
      'car',
      'class',
      'top',
    ]);
    expect(leaderboard?.options?.[4]?.type).toBe(ApplicationCommandOptionType.Integer);

    const mylaps = commands.find((command) => command.name === 'mylaps');
    expect(mylaps?.options?.map((option) => option.name)).toEqual([
      'track',
      'layout',
      'car',
      'class',
      'limit',
    ]);
    expect(mylaps?.options?.[3]?.autocomplete).toBe(true);
  });

  it('is an admin-only command with no options', () => {
    const postRelease = commands.find((command) => command.name === 'post-release');
    expect(postRelease?.default_member_permissions).toBe('32');
    expect(postRelease?.options).toBeUndefined();
  });
});
