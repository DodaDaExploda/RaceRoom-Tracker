import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePluginRelease } from '../../bot/src/admin';
import { buildPluginReleaseEmbed } from '../../bot/src/embed';
import { PLUGIN_RELEASE, isValidPluginRelease } from '../../bot/src/pluginRelease';
import type { Env } from '../../bot/src/types';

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
  private readonly payload: string;

  constructor(body: string, init?: { status?: number }) {
    this.payload = body;
    this.status = init?.status ?? 200;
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
    if (this.sql.includes('FROM race_channels')) {
      return this.db.races.filter((row) => row.guild_id === first);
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
  readonly races: Row[] = [];
  readonly releaseChannels: Row[] = [];
  readonly releases = new Set<string>();

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
}

function makeEnv(db: FakeDb, token = 'token'): Env {
  return {
    DB: db as unknown as D1Database,
    DISCORD_PUBLIC_KEY: '',
    DISCORD_APPLICATION_ID: '',
    DISCORD_BOT_TOKEN: token,
  };
}

function fakeResponse(status: number, body: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null },
    json: async () => JSON.parse(body),
    text: async () => body,
  } as unknown as Response;
}

function makeRequest(token?: string): Request {
  return {
    headers: {
      get(name: string): string | null {
        return name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null;
      },
    },
  } as unknown as Request;
}

describe('plugin release notes', () => {
  it('accepts the bundled release', () => {
    expect(isValidPluginRelease(PLUGIN_RELEASE)).toBe(true);
  });

  it('rejects malformed releases', () => {
    expect(isValidPluginRelease({ ...PLUGIN_RELEASE, version: '1.1' })).toBe(false);
    expect(isValidPluginRelease({ ...PLUGIN_RELEASE, changes: [] })).toBe(false);
    expect(isValidPluginRelease({ ...PLUGIN_RELEASE, summary: '  ' })).toBe(false);
  });

  it('builds an embed with the version, changes, and verification hint', () => {
    const embed = buildPluginReleaseEmbed(PLUGIN_RELEASE);
    expect(embed.title).toContain(`v${PLUGIN_RELEASE.version}`);
    expect(embed.description).toBe(PLUGIN_RELEASE.summary);
    const changes = embed.fields?.find((field) => field.name === 'What changed')?.value ?? '';
    for (const change of PLUGIN_RELEASE.changes) {
      expect(changes).toContain(change);
    }
    expect(embed.fields?.find((field) => field.name === 'Latest version')?.value).toBe(
      `v${PLUGIN_RELEASE.version}`,
    );
    expect(embed.fields?.find((field) => field.name === 'How to check')?.value).toContain(
      'settings',
    );
  });
});

describe('handlePluginRelease', () => {
  beforeEach(() => {
    vi.stubGlobal('Headers', HeadersStub);
    vi.stubGlobal('Response', ResponseStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires the bot token', async () => {
    const db = new FakeDb();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await handlePluginRelease(makeRequest(), makeEnv(db));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.releases.size).toBe(0);
  });

  it('announces the bundled version at-will, even if already announced', async () => {
    const db = new FakeDb();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string }) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return fakeResponse(200, '{"id":"msg-1"}');
    });

    const first = await handlePluginRelease(makeRequest('token'), makeEnv(db));
    const firstBody = (await first.json()) as { posted: number; skipped: boolean };
    expect(first.status).toBe(200);
    expect(firstBody.posted).toBe(1);
    expect(firstBody.skipped).toBe(false);
    expect(db.releases.has(PLUGIN_RELEASE.version)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/channels/channel-1/messages');

    const second = await handlePluginRelease(makeRequest('token'), makeEnv(db));
    const secondBody = (await second.json()) as { posted: number; skipped: boolean };
    expect(second.status).toBe(200);
    expect(secondBody.posted).toBe(1);
    expect(secondBody.skipped).toBe(false);
    expect(db.releases.has(PLUGIN_RELEASE.version)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('does not mark the release when no channel accepted the post', async () => {
    const db = new FakeDb();
    vi.stubGlobal('fetch', async () => fakeResponse(500, '{"message":"server error"}'));

    const response = await handlePluginRelease(makeRequest('token'), makeEnv(db));
    const body = (await response.json()) as { posted: number; skipped: boolean };

    expect(body.posted).toBe(0);
    expect(body.skipped).toBe(true);
    expect(db.releases.has(PLUGIN_RELEASE.version)).toBe(false);
  });

  it('uses a dedicated plugin update channel when configured', async () => {
    const db = new FakeDb();
    db.releaseChannels.push({ guild_id: 'guild-1', channel_id: 'release-1' });
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown) => {
      calls.push(String(input));
      return fakeResponse(200, '{"id":"msg-1"}');
    });

    const response = await handlePluginRelease(makeRequest('token'), makeEnv(db));
    const body = (await response.json()) as { posted: number; skipped: boolean };

    expect(body.posted).toBe(1);
    expect(body.skipped).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/channels/release-1/messages');
    expect(calls[0]).not.toContain('/channels/channel-1/');
  });

  it('does not fall back to race channels', async () => {
    const db = new FakeDb();
    db.announcements.length = 0;
    db.races.push({ guild_id: 'guild-1', channel_id: 'race-1' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await handlePluginRelease(makeRequest('token'), makeEnv(db));
    const body = (await response.json()) as { posted: number; skipped: boolean };

    expect(body.posted).toBe(0);
    expect(body.skipped).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.releases.has(PLUGIN_RELEASE.version)).toBe(false);
  });
});
