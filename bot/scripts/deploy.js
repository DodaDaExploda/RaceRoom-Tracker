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
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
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
  { cwd: botDir, stdio: 'inherit' },
);

process.exit(result.status === null ? 1 : result.status);
