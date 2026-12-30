// Compare the served app shell and each runtime's copy without executing or logging the HTML.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [served, ...roots] = process.argv.slice(2);
const canary = process.env.BROWSER_BUILD_CANARY;
const keys = ['APPFLOWY_BASE_URL', 'APPFLOWY_GOTRUE_BASE_URL', 'APPFLOWY_WS_BASE_URL', 'APPFLOWY_MCP_BASE_URL'];

if (!served || !roots.length || !canary || keys.some((key) => !process.env[key])) {
  throw new Error('Missing runtime configuration test inputs');
}

const settings = keys.map((key) => `${key}:'${process.env[key]}'`).join(',');
const expected = `<script>window.__APP_CONFIG__={${settings}};</script>`;

for (const file of [served, ...roots.map((root) => join(root, 'index.html'))]) {
  const html = readFileSync(file, 'utf8');

  if (html.includes(canary)) throw new Error(`Server-only test value in ${file}`);
  if (!html.includes(expected) || html.match(/window\.__APP_CONFIG__\s*=/g)?.length !== 1) {
    throw new Error(`Expected exactly one public URL configuration in ${file}`);
  }
}
