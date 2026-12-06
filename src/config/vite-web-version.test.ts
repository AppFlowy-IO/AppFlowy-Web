/** @jest-environment node */

import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const fileVersion = '0.25.0-local';

describe('Vite Web version', () => {
  let envDir: string;

  beforeAll(async () => {
    envDir = await mkdtemp(join(tmpdir(), 'appflowy-web-version-'));
    await writeFile(join(envDir, '.env'), `APPFLOWY_WEB_VERSION=${fileVersion}\n`);
  });

  afterAll(async () => {
    await rm(envDir, { recursive: true, force: true });
  });

  it.each([
    { command: 'serve', mode: 'development', shellVersion: undefined, expected: fileVersion },
    { command: 'build', mode: 'production', shellVersion: undefined, expected: fileVersion },
    { command: 'build', mode: 'production', shellVersion: '1.2.3', expected: '1.2.3' },
  ])('embeds $expected for $command with shell version $shellVersion', async ({ command, mode, shellVersion, expected }) => {
    const script = `
      import { loadConfigFromFile } from 'vite';
      const [configFile, envDir, command, mode] = process.argv.slice(1);
      process.chdir(envDir);
      const { config } = await loadConfigFromFile({ command, mode }, configFile);
      console.log(config.define.__APPFLOWY_WEB_VERSION__);
    `;
    const { stdout } = await execFileAsync(process.execPath, [
      '--input-type=module', '--eval', script, resolve('vite.config.ts'), envDir, command, mode,
    ], {
      env: { ...process.env, APPFLOWY_WEB_VERSION: shellVersion, APPFLOWY_DEV_API_PROXY_TARGET: 'http://localhost:8000' },
    });

    expect(JSON.parse(stdout)).toBe(expected);
  });
});
