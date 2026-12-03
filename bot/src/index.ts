import { handlePluginRelease, handleRerenderRaces } from './admin';
import { isDiscordPublicKey } from './auth';
import { jsonResponse } from './http';
import { handleInteraction } from './interactions';
import { handleLapIngestion } from './laps';
import { handleRaceIngestion } from './races';
import type { Env } from './types';

const worker: ExportedHandler<Env> = {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'simhub-laptimer-bot',
        raceRoomOnly: true,
        // Booleans only: lets a misconfigured deploy be spotted with one curl.
        discordPublicKeyConfigured: isDiscordPublicKey(env.DISCORD_PUBLIC_KEY),
        discordBotTokenConfigured: Boolean(env.DISCORD_BOT_TOKEN?.trim()),
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/laps') {
      return handleLapIngestion(request, env, ctx);
    }

    if (request.method === 'POST' && url.pathname === '/api/races') {
      return handleRaceIngestion(request, env, ctx);
    }

    if (request.method === 'POST' && url.pathname === '/admin/races/rerender') {
      return handleRerenderRaces(request, env);
    }

    if (request.method === 'POST' && url.pathname === '/admin/plugin-release') {
      return handlePluginRelease(request, env);
    }

    if (request.method === 'POST' && url.pathname === '/interactions') {
      return handleInteraction(request, env, ctx);
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  },
};

export default worker;
