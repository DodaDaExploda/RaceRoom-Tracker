import { commands } from '../src/commands';

// This script runs under Node during deployment, not inside the Worker runtime.
// Node 17 does not provide global fetch, so use the built-in https module instead.
// Keep the declarations local so the Worker source stays free of Node-only types.
declare const process: {
  env: Record<string, string | undefined>;
  exit(code?: number): never;
};

interface HttpsRequestLike {
  on(event: 'error', listener: (error: Error) => void): void;
  end(body: string): void;
}

interface HttpsResponseLike {
  statusCode?: number;
  setEncoding(encoding: string): void;
  on(event: 'data', listener: (chunk: string) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
}

interface HttpsModuleLike {
  request(
    url: string,
    options: { method: string; headers: Record<string, string> },
    callback: (response: HttpsResponseLike) => void,
  ): HttpsRequestLike;
}

declare function require(id: 'https'): HttpsModuleLike;

const https = require('https');

const token = process.env.DISCORD_BOT_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !applicationId) {
  console.error('Set DISCORD_BOT_TOKEN and DISCORD_APPLICATION_ID before registering commands.');
  process.exit(1);
}

async function register(path: string, label: string): Promise<void> {
  const body = JSON.stringify(commands);
  const url = `https://discord.com/api/v10/applications/${applicationId}/${path}`;

  await new Promise<void>((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': new TextEncoder().encode(body).length.toString(),
        },
      },
      (response) => {
        response.setEncoding('utf8');
        let text = '';

        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('error', reject);
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            console.log(`${label} commands registered (${commands.length} commands).`);
            resolve();
            return;
          }
          reject(new Error(`${label} command registration failed: ${status} ${text}`));
        });
      },
    );

    request.on('error', reject);
    request.end(body);
  });
}

async function main(): Promise<void> {
  await register('commands', 'Global');

  if (guildId) {
    await register(`guilds/${guildId}/commands`, `Guild ${guildId}`);
  } else {
    console.log('DISCORD_GUILD_ID not set; skipped instant guild registration.');
  }
}

main().catch((error: unknown) => {
  console.error(
    'Command registration failed',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
