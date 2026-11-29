import { describe, expect, it } from 'vitest';
import { hasManageGuild } from '../../bot/src/interactions';
import type { Interaction } from '../../bot/src/types';

const baseInteraction: Interaction = {
  id: 'interaction-1',
  type: 2,
  token: 'token',
};

describe('hasManageGuild', () => {
  it('accepts the Manage Guild permission bit (1n << 5n)', () => {
    const permissions = (1n << 5n).toString();
    expect(hasManageGuild({ ...baseInteraction, member: { permissions } })).toBe(true);
  });

  it('rejects members without that bit', () => {
    expect(hasManageGuild({ ...baseInteraction, member: { permissions: '0' } })).toBe(false);
  });

  it('rejects missing or malformed permission strings', () => {
    expect(hasManageGuild(baseInteraction)).toBe(false);
    expect(hasManageGuild({ ...baseInteraction, member: { permissions: 'not-a-number' } })).toBe(false);
  });
});
