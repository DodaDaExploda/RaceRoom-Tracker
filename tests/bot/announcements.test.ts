import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseAnnouncementAction, normalizeGuildSettings } from '../../bot/src/announcements';
import { postPbEmbed } from '../../bot/src/discord';
import type { Env, PbEmbedData, TrackedAnnouncement } from '../../bot/src/types';

type Row = Record<string, unknown>;

describe('announcement settings and edit window', () => {
  const tracked = (postNumber: number): TrackedAnnouncement => ({
    guild_id: 'guild-1',
    channel_id: 'channel-1',
    discord_user_id: 'user-1',
    track_id: 12,
    layout_id: 3,
    car_id: 45,
    message_id: 'msg-1',
    post_number: postNumber,
    lap_id: 'lap-1',
    updated_at: null,
  });

  it('uses defaults when no settings row exists', () => {
    expect(normalizeGuildSettings(null)).toEqual({ edit_enabled: true, edit_window: 3 });
  });

  it('clamps the window and accepts D1 integers', () => {
    expect(normalizeGuildSettings({ edit_enabled: 0, edit_window: 99 })).toEqual({
      edit_enabled: false,
      edit_window: 20,
    });
  });

  it('edits when the tracked message is within the window', () => {
    const settings = normalizeGuildSettings({ edit_enabled: 1, edit_window: 2 });
    expect(chooseAnnouncementAction(settings, tracked(1), 3)).toBe('edit');
  });

  it('posts when the window is exceeded', () => {
    const settings = normalizeGuildSettings({ edit_enabled: 1, edit_window: 2 });
    expect(chooseAnnouncementAction(settings, tracked(1), 4)).toBe('post');
  });

  it('posts when editing is off or window is zero', () => {
    expect(chooseAnnouncementAction({ edit_enabled: false, edit_window: 5 }, tracked(1), 1)).toBe('post');
    expect(chooseAnnouncementAction({ edit_enabled: true, edit_window: 0 }, tracked(1), 1)).toBe('post');
  });

  it('posts when no message is tracked', () => {
    expect(chooseAnnouncementAction({ edit_enabled: true, edit_window: 3 }, null, 1)).toBe('post');
  });
});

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
    this.rows();
    return { success: true, meta: { changes: 1 } };
  }

  private rows(): Row[] {
    const [a, b, c, d, e, f, g, h, i, j] = this.params;

    if (this.sql.includes('FROM announcement_channels')) {
      return this.db.channels.filter((row) => row.guild_id === a);
    }
    if (this.sql.includes('FROM guild_settings')) {
      return this.db.settings.filter((row) => row.guild_id === a);
    }
    if (this.sql.startsWith('SELECT') && this.sql.includes('FROM pb_announcements')) {
      return this.db.tracked.filter(
        (row) =>
          row.guild_id === a && row.channel_id === b && row.discord_user_id === c &&
          row.track_id === d && row.layout_id === e && row.car_id === f,
      );
    }
    if (this.sql.startsWith('SELECT') && this.sql.includes('FROM announcement_posts')) {
      return this.db.posts
        .filter((row) => row.guild_id === a && row.channel_id === b)
        .sort((left, right) => Number(right.post_number) - Number(left.post_number));
    }
    if (this.sql.startsWith('INSERT INTO announcement_posts')) {
      this.db.posts.push({
        guild_id: a,
        channel_id: b,
        post_number: c,
        message_id: d,
        discord_user_id: e,
        lap_id: f,
      });
      return [];
    }
    if (this.sql.startsWith('INSERT INTO pb_announcements')) {
      const row: Row = {
        guild_id: a, channel_id: b, discord_user_id: c, track_id: d, layout_id: e,
        car_id: f, message_id: g, post_number: h, lap_id: i, updated_at: j,
      };
      const index = this.db.tracked.findIndex((existing) =>
        existing.guild_id === row.guild_id && existing.channel_id === row.channel_id &&
        existing.discord_user_id === row.discord_user_id && existing.track_id === row.track_id &&
        existing.layout_id === row.layout_id && existing.car_id === row.car_id,
      );
      if (index >= 0) this.db.tracked[index] = row;
      else this.db.tracked.push(row);
      return [];
    }
    if (this.sql.startsWith('UPDATE pb_announcements')) {
      const row = this.db.tracked.find((existing) =>
        existing.guild_id === b && existing.channel_id === c && existing.discord_user_id === d &&
        existing.track_id === e && existing.layout_id === f && existing.car_id === g,
      );
      if (row) row.lap_id = a;
      return [];
    }
    return [];
  }
}

class FakeDb {
  readonly channels: Row[] = [{ guild_id: 'guild-1', channel_id: 'channel-1' }];
  readonly settings: Row[] = [{ guild_id: 'guild-1', edit_enabled: 1, edit_window: 3 }];
  readonly posts: Row[] = [];
  readonly tracked: Row[] = [];

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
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

function makePbData(lapId: string): PbEmbedData {
  return {
    guildId: 'guild-1',
    discordUserId: 'user-1',
    lapId,
    trackId: 12,
    layoutId: 3,
    trackName: 'Bathurst',
    layoutName: 'Mountain Circuit',
    carId: 45,
    carClassId: 6,
    carName: 'BMW M4 GT3',
    carClassName: 'GT3',
    lapTimeMs: 91_234,
    previousBestMs: 92_000,
    deltaMs: 766,
    sessionType: 'Qualify',
    gameMode: 'LeaderboardChallenge',
    playerName: 'Driver One',
    raceRoomUserId: 789,
    recordedAt: '2026-11-30T12:00:00.000Z',
  };
}

function makeEnv(db: FakeDb): Env {
  return {
    DB: db as unknown as D1Database,
    DISCORD_PUBLIC_KEY: '',
    DISCORD_APPLICATION_ID: '',
    DISCORD_BOT_TOKEN: 'token',
  };
}

describe('postPbEmbed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts once then edits consecutive PBs for the same combo', async () => {
    const db = new FakeDb();
    const calls: Array<{ method: string; url: string }> = [];
    const responses = [
      fakeResponse(200, '{"id":"msg-1"}'),
      fakeResponse(200, '{"id":"msg-1"}'),
    ];

    vi.stubGlobal('Headers', HeadersStub);
    vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string }) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input) });
      return responses.shift() ?? fakeResponse(200, '{"id":"msg-unexpected"}');
    });

    await postPbEmbed(makeEnv(db), makePbData('lap-1'));
    await postPbEmbed(makeEnv(db), makePbData('lap-2'));

    expect(calls.map((call) => call.method)).toEqual(['POST', 'PATCH']);
    expect(calls[1].url).toContain('/channels/channel-1/messages/msg-1');
    expect(db.posts).toHaveLength(1);
    expect(db.tracked[0].lap_id).toBe('lap-2');
  });

  it('posts a new message when the stored message cannot be edited', async () => {
    const db = new FakeDb();
    db.posts.push({
      guild_id: 'guild-1',
      channel_id: 'channel-1',
      post_number: 1,
      message_id: 'msg-old',
      discord_user_id: 'user-1',
      lap_id: 'lap-0',
    });
    db.tracked.push({
      guild_id: 'guild-1',
      channel_id: 'channel-1',
      discord_user_id: 'user-1',
      track_id: 12,
      layout_id: 3,
      car_id: 45,
      message_id: 'msg-old',
      post_number: 1,
      lap_id: 'lap-0',
      updated_at: null,
    });

    const calls: Array<{ method: string; url: string }> = [];
    const responses = [
      fakeResponse(404, '{"message":"Unknown Message"}'),
      fakeResponse(200, '{"id":"msg-new"}'),
      fakeResponse(204, ''),
    ];

    vi.stubGlobal('Headers', HeadersStub);
    vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string }) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input) });
      return responses.shift() ?? fakeResponse(200, '{"id":"msg-unexpected"}');
    });

    await postPbEmbed(makeEnv(db), makePbData('lap-3'));

    expect(calls.map((call) => call.method)).toEqual(['PATCH', 'POST', 'DELETE']);
    expect(calls[2].url).toContain('/channels/channel-1/messages/msg-old');
    expect(db.posts).toHaveLength(2);
    expect(db.tracked[0].message_id).toBe('msg-new');
    expect(db.tracked[0].post_number).toBe(2);
  });

  it('deletes the old tracked message when posting a replacement outside the edit window', async () => {
    const db = new FakeDb();
    db.posts.push(
      {
        guild_id: 'guild-1',
        channel_id: 'channel-1',
        post_number: 1,
        message_id: 'msg-old',
        discord_user_id: 'user-1',
        lap_id: 'lap-0',
      },
      {
        guild_id: 'guild-1',
        channel_id: 'channel-1',
        post_number: 5,
        message_id: 'msg-other',
        discord_user_id: 'user-2',
        lap_id: 'lap-x',
      },
    );
    db.tracked.push({
      guild_id: 'guild-1',
      channel_id: 'channel-1',
      discord_user_id: 'user-1',
      track_id: 12,
      layout_id: 3,
      car_id: 45,
      message_id: 'msg-old',
      post_number: 1,
      lap_id: 'lap-0',
      updated_at: null,
    });

    const calls: Array<{ method: string; url: string }> = [];
    const responses = [
      fakeResponse(200, '{"id":"msg-new"}'),
      fakeResponse(204, ''),
    ];

    vi.stubGlobal('Headers', HeadersStub);
    vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string }) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input) });
      return responses.shift() ?? fakeResponse(200, '{"id":"msg-unexpected"}');
    });

    await postPbEmbed(makeEnv(db), makePbData('lap-4'));

    expect(calls.map((call) => call.method)).toEqual(['POST', 'DELETE']);
    expect(calls[1].url).toContain('/channels/channel-1/messages/msg-old');
    expect(db.tracked[0].message_id).toBe('msg-new');
  });
});
