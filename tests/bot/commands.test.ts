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
      'pb',
      'leaderboard',
      'mylaps',
      'tracks',
      'cars',
    ]);
  });

  it('uses channel subcommands with a channel option', () => {
    const channels = commands.find((command) => command.name === 'channels');
    expect(channels?.options?.map((option) => option.name)).toEqual(['add', 'remove', 'list']);
    expect(channels?.options?.[0]?.options?.[0]?.type).toBe(ApplicationCommandOptionType.Channel);
  });

  it('uses integer, user, and channel option type numbers', () => {
    const pb = commands.find((command) => command.name === 'pb');
    expect(pb?.options?.[0]?.type).toBe(ApplicationCommandOptionType.Integer);
    expect(pb?.options?.[3]?.type).toBe(ApplicationCommandOptionType.User);
  });
});
