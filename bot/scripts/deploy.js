#!/usr/bin/env node
/**
 * Deploy using the local-only config so the placeholder values kept in the
 * tracked wrangler.toml never reach the live Worker.
 *
 * Background: wrangler replaces the Worker's vars with whatever is in the
 * config it deploys. Deploying the tracked file would overwrite
 * DISCORD_PUBLIC_KEY with "REPLACE_WITH_YOUR_DISCORD_PUBLIC_KEY", which makes
 * every Discord interaction fail signature verification (and deletes any
 * same-named secret). See bot/README.md.
 *
 * After a successful deploy, ask the new Worker to announce the bundled plugin
 * release notes once. The announcement is skipped when no bot token is
 * available or when this version was already announced.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const botDir = path.resolve(__dirname, '..');
const localConfig = path.join(botDir, 'wrangler.local.toml');
const wranglerBin = path.join(botDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

function fail(message) {
  console.error(`\nDeploy blocked: ${message}\n`);
  console.error('Create bot/wrangler.local.toml from bot/wrangler.toml and fill in your own values.');
  console.error('That file is gitignored, so real values stay local.\n');
  process.exit(1);
}

function readDevVarsToken() {
  const file = path.join(botDir, '.dev.vars');
  if (!fs.existsSync(file)) return null;

  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*DISCORD_BOT_TOKEN\s*=\s*(.*)$/.exec(line);
    if (match) return match[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

function postJson(urlString, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const body = '{}';
    const request = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
        timeout: 15_000,
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, text });
        });
      },
    );

    request.on('timeout', () => request.destroy(new Error('request timed out')));
    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

async function announcePluginRelease(workerUrl, token) {
  if (!workerUrl) {
    console.warn('Plugin release announcement skipped: could not read the deployed Worker URL.');
    return;
  }
  if (!token) {
    console.warn(
      'Plugin release announcement skipped: no DISCORD_BOT_TOKEN in the environment or bot/.dev.vars.',
    );
    return;
  }

  const endpoint = `${workerUrl.replace(/\/$/, '')}/admin/plugin-release`;
  try {
    const { status, text } = await postJson(endpoint, token);
    if (status < 200 || status >= 300) {
      console.warn(`Plugin release announcement failed: ${status} ${text}`);
      return;
    }
    console.log(`Plugin release announcement: ${text}`);
  } catch (error) {
    console.warn(`Plugin release announcement failed: ${error.message}`);
  }
}

async function main() {
  if (!fs.existsSync(localConfig)) {
    fail('bot/wrangler.local.toml is missing.');
  }

  const config = fs.readFileSync(localConfig, 'utf8');
  if (/REPLACE_WITH/.test(config)) {
    fail('bot/wrangler.local.toml still contains a REPLACE_WITH placeholder.');
  }
  if (!/DISCORD_PUBLIC_KEY\s*=\s*"[^"]+"/.test(config)) {
    fail('bot/wrangler.local.toml is missing DISCORD_PUBLIC_KEY.');
  }

  if (!fs.existsSync(wranglerBin)) {
    fail('wrangler is not installed. Run npm install first.');
  }

  const result = spawnSync(
    process.execPath,
    [wranglerBin, 'deploy', '--config', 'wrangler.local.toml'],
    { cwd: botDir, encoding: 'utf8' },
  );

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  process.stdout.write(output);
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }

  const workerUrl = /https:\/\/[^\s]+\.workers\.dev/.exec(output)?.[0];
  const token = process.env.DISCORD_BOT_TOKEN?.trim() || readDevVarsToken();
  await announcePluginRelease(workerUrl, token);

  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
