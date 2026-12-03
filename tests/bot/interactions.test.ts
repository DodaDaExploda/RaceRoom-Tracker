import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeaderboardRow } from '../../bot/src/db';
import { formatLeaderboardEntry, handlePostRelease, hasManageGuild } from '../../bot/src/interactions';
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

describe('formatLeaderboardEntry', () => {
  const row: LeaderboardRow = {
    discord_user_id: '288447878689456129',
    display_name: 'Doda',
    best_lap_time_ms: 91168,
    car_name: 'BMW 320i E36 Super Touring',
    car_class_name: 'Super Touring',
  };

  it('appends the car and class used for the best time', () => {
    expect(formatLeaderboardEntry(0, row)).toBe(
      '01. Doda — 1:31.168 · BMW 320i E36 Super Touring — Super Touring',
    );
  });

  it('falls back cleanly when the class is unknown', () => {
    expect(formatLeaderboardEntry(2, { ...row, car_class_name: null })).toBe(
      '03. Doda — 1:31.168 · BMW 320i E36 Super Touring',
    );
  });
});

type Row = Record<string, unknown>;

class HeadersStub {
  private readonly values = new Map<string, string>();

  constructor(init?: Record<string, string> | HeadersStub) {
    if (init instanceof HeadersStub) {
      for (const [key, value] of init.values) this.values.set(key, value);
      return;
    }
    for (const [key, value] of Object.entries(init ?? {})) this.values.set(key, value);
  }

  set(name: string, value: string): void {
    this.values.set(name.toLowerCase(), value);
  }

  get(name: string): string | null {
    return this.values.get(name.toLowerCase()) ?? null;
  }

  has(name: string): boolean {
    return this.values.has(name.toLowerCase());
  }
}

class ResponseStub {
  readonly status: number;
  readonly ok: boolean;
  private readonly payload: string;

  constructor(body: string, init?: { status?: number; headers?: Record<string, string> }) {
    this.payload = body;
    this.status = init?.status ?? 200;
    this.ok = this.status >= 200 && this.status < 400;
  }

  async json(): Promise<unknown> {
    return JSON.parse(this.payload);
  }

  async text(): Promise<string> {
    return this.payload;
  }
}

class FakeStatement {
  private params: unknown[] = [];

  constructor(private readonly db: FakeDb, private readonly sql: string) {}

  bind(...params: unknown[]): FakeStatement {
    this.params = params;
    return this;
  }

  async all<T>(): Promise<{ success: boolean; results: T[] }> {
    return { success: true, results: this.rows() as T[] };
  }

  async first<T>(): Promise<T | null> {
    return (this.rows()[0] as T | undefined) ?? null;
  }

  async run(): Promise<{ success: boolean; meta: { changes: number } }> {
    if (this.sql.includes('INSERT INTO plugin_releases')) {
      this.db.releases.add(String(this.params[0]));
    }
    return { success: true, meta: { changes: 1 } };
  }

  private rows(): Row[] {
    const [first] = this.params;

    if (this.sql.includes('FROM guilds')) {
      return this.db.guilds;
    }
    if (this.sql.includes('FROM announcement_channels')) {
      return this.db.announcements.filter((row) => row.guild_id === first);
    }
    if (this.sql.includes('FROM release_channels')) {
      return this.db.releaseChannels.filter((row) => row.guild_id === first);
    }
    if (this.sql.includes('FROM plugin_releases')) {
      return this.db.releases.has(String(first)) ? [{ version: first }] : [];
    }
    return [];
  }
}

class FakeDb {
  readonly guilds: Row[] = [{ guild_id: 'guild-1' }];
  readonly announcements: Row[] = [{ guild_id: 'guild-1', channel_id: 'channel-1' }];
  readonly releaseChannels: Row[] = [];
  readonly releases = new Set<string>();

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
}

function makeEnv(db: FakeDb, token = 'token'): import('../../bot/src/types').Env {
  return {
    DB: db as unknown as D1Database,
    DISCORD_PUBLIC_KEY: '',
    DISCORD_APPLICATION_ID: '',
    DISCORD_BOT_TOKEN: token,
  };
}

function makeInteraction(): Interaction {
  return {
    id: 'interaction-1',
    type: 2,
    token: 'token',
    member: { user: { id: 'user-1', username: 'test', global_name: 'Test' } },
  };
}

describe('handlePostRelease', () => {
  beforeEach(() => {
    vi.stubGlobal('Headers', HeadersStub);
    vi.stubGlobal('Response', ResponseStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('re-posts even when the release has already been announced', async () => {
    const db = new FakeDb();
    db.releases.add('1.1.2');
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg-1' }),
      text: async () => '',
    } as Response));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handlePostRelease(makeInteraction(), makeEnv(db));
    const body = (await response.json()) as { type: number; data: { content: string } };

    expect(body.type).toBe(4);
    expect(body.data.content).toContain('✅');
    expect(body.data.content).toContain('**1** guild(s)');
    expect(fetchMock).toHaveBeenCalled();
    expect(db.releases.has('1.1.2')).toBe(true);
  });

  it('announces the release and marks it announced on success', async () => {
    const db = new FakeDb();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg-1' }),
      text: async () => '',
    } as Response));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handlePostRelease(makeInteraction(), makeEnv(db));
    const body = (await response.json()) as { type: number; data: { content: string } };

    expect(body.type).toBe(4);
    expect(body.data.content).toContain('✅');
    expect(body.data.content).toContain('**1** guild(s)');
    expect(db.releases.has('1.1.2')).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('reports no channels configured when no guild has channels', async () => {
    const db = new FakeDb();
    db.announcements.length = 0;
    db.releaseChannels.length = 0;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await handlePostRelease(makeInteraction(), makeEnv(db));
    const body = (await response.json()) as { type: number; data: { content: string } };

    expect(body.type).toBe(4);
    expect(body.data.content).toContain('⚠️');
    expect(body.data.content).toContain('No guilds had plugin update');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
