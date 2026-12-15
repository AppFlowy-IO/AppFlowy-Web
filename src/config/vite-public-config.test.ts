/** @jest-environment node */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'web-build-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Resolve Vite itself to check both the public object and Vite's automatic env handling.
it('makes only explicitly selected deployment settings available to browser code', async () => {
  const script = `
    import { resolveConfig } from 'vite';
    import { resolve } from 'node:path';
    const configFile = resolve('vite.config.ts');
    process.chdir(process.env.TEST_ROOT);
    const config = await resolveConfig({ mode: 'production', configFile }, 'build');
    const selected = JSON.parse(config.define.__APPFLOWY_PUBLIC_CONFIG__);
    console.log(JSON.stringify({
      keys: Object.keys(selected).sort(),
      publicOverridesLegacy: selected.APPFLOWY_BASE_URL === 'https://public.example.com' && selected.APPFLOWY_MCP_BASE_URL === '',
      legacy: selected.APPFLOWY_WS_BASE_URL === 'wss://legacy.example.com',
      implicit: Object.keys(config.env).some(key => key.startsWith('APPFLOWY') || key.startsWith('VITE_')),
      unrelated: JSON.stringify(config.define).includes('server-only-fixture'),
      sourceMaps: config.build.sourcemap,
    }));
  `;
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '--eval', script], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TEST_ROOT: root,
      NODE_ENV: 'production',
      APPFLOWY_BASE_URL: 'https://legacy.example.com',
      APPFLOWY_PUBLIC_BASE_URL: 'https://public.example.com',
      APPFLOWY_WS_BASE_URL: 'wss://legacy.example.com',
      APPFLOWY_GOTRUE_BASE_URL: 'https://auth.example.com',
      APPFLOWY_MCP_BASE_URL: 'https://mcp.example.com',
      APPFLOWY_PUBLIC_MCP_BASE_URL: '',
      APPFLOWY_WEB_POLICY_KEYS: '{"https://cloud.example.org":{"current":"public-pin"}}',
      APPFLOWY_WEB_SESSION_ORIGIN: 'server-only-fixture',
      APPFLOWY_WEB_SESSION_GOTRUE_URL: 'server-only-fixture',
      APPFLOWY_WEB_SESSION_KEY_FILE: 'server-only-fixture',
      APPFLOWY_GOOGLE_DRIVE_PICKER_APP_ID: 'picker-app',
      APPFLOWY_GOOGLE_DRIVE_PICKER_API_KEY: 'browser-key',
      APPFLOWY_UNSPLASH_ACCESS_KEY: 'server-only-fixture',
      APPFLOWY_OTHER: 'server-only-fixture',
      APPFLOWY_PUBLIC_OTHER: 'server-only-fixture',
      VITE_OTHER: 'server-only-fixture',
    },
  });

  expect(JSON.parse(stdout)).toEqual({
    keys: [
      'APPFLOWY_BASE_URL',
      'APPFLOWY_GOOGLE_DRIVE_PICKER_API_KEY',
      'APPFLOWY_GOOGLE_DRIVE_PICKER_APP_ID',
      'APPFLOWY_GOTRUE_BASE_URL',
      'APPFLOWY_MCP_BASE_URL',
      'APPFLOWY_WEB_POLICY_KEYS',
      'APPFLOWY_WS_BASE_URL',
    ],
    publicOverridesLegacy: true,
    legacy: true,
    implicit: false,
    unrelated: false,
    sourceMaps: false,
  });
});

it('checks copied static files as well as bundled files before distribution', async () => {
  const check = () => execFileAsync(process.execPath, [resolve('scripts/check-browser-build.mjs')], { cwd: root });
  const dir = join(root, 'dist', 'static');

  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'app.js'), 'const value = 1;');
  await check();
  for (const [name, body] of [
    ['stats.html', 'report'],
    ['hidden.js.map', '{}'],
    ['inline.js', '//# sourceMappingURL=data:application/json;base64,e30='],
    ['inline.css', '/*# sourceMappingURL=styles.css.map */'],
  ]) {
    const file = join(dir, name);

    await writeFile(file, body);
    await expect(check()).rejects.toThrow(name);
    await rm(file);
  }
});
