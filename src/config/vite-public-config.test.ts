/** @jest-environment node */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import publicBuildSettings from './public-build-settings.json';

const execFileAsync = promisify(execFile);
const publicKeys = [
  'APPFLOWY_BASE_URL',
  'APPFLOWY_GOOGLE_DRIVE_PICKER_API_KEY',
  'APPFLOWY_GOOGLE_DRIVE_PICKER_APP_ID',
  'APPFLOWY_GOTRUE_BASE_URL',
  'APPFLOWY_MCP_BASE_URL',
  'APPFLOWY_WS_BASE_URL',
];
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'web-build-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Unset settings disappear during JSON serialization. Check the complete mapping separately.
it('requires explicit review of browser settings and their aliases', () => {
  expect(publicBuildSettings).toEqual(
    Object.fromEntries(publicKeys.map((key) => [key, key.replace('APPFLOWY_', 'APPFLOWY_PUBLIC_')]))
  );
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
      instrumented: config.plugins.some(plugin => plugin.name.includes('istanbul')),
    }));
  `;
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '--eval', script], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TEST_ROOT: root,
      NODE_ENV: 'production',
      COVERAGE: 'true',
      APPFLOWY_BASE_URL: 'https://legacy.example.com',
      APPFLOWY_PUBLIC_BASE_URL: 'https://public.example.com',
      APPFLOWY_WS_BASE_URL: 'wss://legacy.example.com',
      APPFLOWY_GOTRUE_BASE_URL: 'https://auth.example.com',
      APPFLOWY_MCP_BASE_URL: 'https://mcp.example.com',
      APPFLOWY_PUBLIC_MCP_BASE_URL: '',
      APPFLOWY_GOOGLE_DRIVE_PICKER_APP_ID: 'picker-app',
      APPFLOWY_GOOGLE_DRIVE_PICKER_API_KEY: 'browser-key',
      APPFLOWY_UNSPLASH_ACCESS_KEY: 'server-only-fixture',
      APPFLOWY_OTHER: 'server-only-fixture',
      APPFLOWY_PUBLIC_OTHER: 'server-only-fixture',
      VITE_OTHER: 'server-only-fixture',
    },
  });

  expect(JSON.parse(stdout)).toEqual({
    keys: publicKeys,
    publicOverridesLegacy: true,
    legacy: true,
    implicit: false,
    unrelated: false,
    sourceMaps: false,
    instrumented: false,
  });
});

const canary = 'synthetic-nonpublic-build-setting';

function check(...directories: string[]) {
  return execFileAsync(process.execPath, [resolve('scripts/check-browser-build.mjs'), ...directories], {
    cwd: root,
    env: { BROWSER_BUILD_CANARY: canary },
  });
}

it('checks copied static files as well as bundled files before distribution', async () => {
  const dir = join(root, 'dist', 'static');

  await mkdir(dir, { recursive: true });
  await writeFile(join(root, 'dist', 'index.html'), '<html></html>');
  await mkdir(join(root, 'dist', '.well-known'));
  await writeFile(join(root, 'dist', '.well-known', 'apple-app-site-association'), '{}');
  await writeFile(join(dir, 'app.js'), 'const value = 1;');
  await check();
  for (const [name, body] of [
    ['stats.html', 'report'],
    ['hidden.js.map', '{}'],
    ['inline.js', '//# sourceMappingURL=data:application/json;base64,e30='],
    ['inline.css', '/*# sourceMappingURL=styles.css.map */'],
    ['stats.html.br', 'report'],
    ['worker.JS.MAP.gz', '{}'],
    ['worker.mjs.gz', gzipSync('//# sourceMappingURL=worker.map')],
    ['coverage.js', 'globalThis.__coverage__ = {};'],
    ['dev.html', '<script src="/@vite/client"></script>'],
    ['.env.production', 'synthetic fixture'],
    ['dev.env', 'synthetic fixture'],
    ['server.key', 'synthetic fixture'],
    ['.npmrc', 'synthetic fixture'],
  ] as const) {
    const file = join(dir, name);

    await writeFile(file, body);
    await expect(check()).rejects.toThrow(name);
    await rm(file);
  }
});

it('checks each image root and reports the file without printing its contents', async () => {
  for (const directory of ['nginx', 'bun']) {
    await mkdir(join(root, directory));
    await writeFile(join(root, directory, 'index.html'), '<html></html>');
  }
  await check('nginx', 'bun');
  const file = join(root, 'bun', 'config.json.br');

  await writeFile(file, brotliCompressSync(JSON.stringify({ value: canary })));
  await expect(check('nginx', 'bun')).rejects.toMatchObject({
    stderr: expect.stringContaining('config.json.br'),
    message: expect.not.stringContaining(canary),
  });
  await rm(file);
  await rm(join(root, 'bun', 'index.html'));
  await expect(check('nginx', 'bun')).rejects.toThrow('index.html');
});

it('rejects linked assets without traversing them', async () => {
  await mkdir(join(root, 'dist'));
  await writeFile(join(root, 'dist', 'index.html'), '<html></html>');
  await symlink(root, join(root, 'dist', 'linked'), 'junction');
  await expect(check()).rejects.toThrow('linked');
});
