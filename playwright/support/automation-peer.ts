import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  readdirSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { expect, test, type Page } from '@playwright/test';

import { apiGet } from './dashboard-shared-helpers';
import { TestConfig } from './test-config';

import type { DatabaseRule, RuleRun } from '../../src/application/services/js-services/http/automation-api';

type Operation = 'inspect' | 'edit' | 'history' | 'button' | 'paused' | 'manual' | 'absent' | 'schedule' | 'policy';
type Details = Record<string, unknown> & { scope?: string };
export const paired = Boolean(process.env.AUTOMATION_PEER_DIR);

// Validate the whole fixture before a scenario signs in or passes a session to Flutter.
if (paired) {
  const { baseUrl, apiUrl, gotrueUrl, wsUrl } = TestConfig;

  if (
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl) ||
    apiUrl !== baseUrl ||
    gotrueUrl !== baseUrl + '/gotrue' ||
    wsUrl !== baseUrl.replace(/^http/, 'ws') + '/ws/v2'
  ) {
    throw new Error('Desktop peer requires the isolated local Cloud fixture');
  }
}

export async function desktopPeer(
  page: Page,
  id: number,
  token: string,
  base: string,
  rule: string,
  operation: Operation,
  details: Details = {}
) {
  const dir = process.env.AUTOMATION_PEER_DIR;

  if (!dir) return;
  const match = /^\/api\/workspace\/([\da-f-]+)\/database\/([\da-f-]+)$/.exec(base);

  if (!match) throw new Error('Expected a workspace database path');
  const [, workspace, database] = match;
  const stat = statSync(dir);

  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid?.())
    throw new Error('Use a private peer directory');
  const path = base + (details.scope ? '/row/' + details.scope : '') + '/automation/' + rule;
  const before = ['absent', 'policy'].includes(operation)
    ? undefined
    : await apiGet<DatabaseRule>(page.request, token, path);
  const history =
    operation === 'history'
      ? (
          await apiGet<{ items: RuleRun[] }>(
            page.request,
            token,
            path + '/runs' + (details.scope ? '' : '?include_database_runs=true')
          )
        ).items
      : undefined;

  if (history) expect(history.length).toBeGreaterThan(0);

  const key = randomUUID();
  const job = join(dir, key);

  mkdirSync(job, { mode: 0o700 });
  // Private, ephemeral transport. Only send the access token to the local Flutter test.
  const draft = join(job, 'request.tmp');
  const request = join(job, 'request.json');
  const result = join(job, 'result.json');
  const record = Boolean(page.video());
  const start = Date.now();

  writeFileSync(
    draft,
    JSON.stringify({ ...details, id, workspace, database, token, rule, operation, before, history, record }),
    { mode: 0o600 }
  );
  renameSync(draft, request);
  try {
    while (!existsSync(result) && Date.now() - start < 90_000) await pause(75);
    if (!existsSync(result)) throw new Error('Desktop peer timed out during ' + operation + ' (' + key + ')');
    const reply = JSON.parse(readFileSync(result, 'utf8'));

    if (!reply.ok)
      throw new Error(
        'Desktop failed ' + operation + ' for ' + id + ' (' + key + '). Inspect the private Flutter test output.'
      );
    const end = Date.now();

    if (record) {
      const folder = test.info().outputPath('desktop', key);

      mkdirSync(folder, { recursive: true });
      // Only renderable frames belong in the Playwright report. The private
      // job directory also holds the request and the repository response.
      for (const file of readdirSync(job)) {
        if (file === 'frames.jsonl' || /^\d+\.png$/.test(file)) copyFileSync(join(job, file), join(folder, file));
      }

      appendFileSync(test.info().outputPath('desktop.jsonl'), JSON.stringify({ key, id, operation, start, end }) + '\n');
    }

    if (before) {
      const after = await apiGet<DatabaseRule>(page.request, token, path);

      expect(after.id).toEqual(before.id);
      for (const part of ['trigger', 'conditions', 'timezone'] as const) expect(after[part]).toEqual(before[part]);
      expect(after.actions).toEqual(
        details.message ? [{ ...before.actions[0], message: details.message }] : before.actions
      );
      expect(after.revision).toBe(reply.revision);
      expect(after.name).toBe(reply.name);
      expect(after.enabled).toBe(reply.enabled);
    }

    return reply;
  } finally {
    // Flutter normally removes this file as soon as it reads it.
    rmSync(request, { force: true });
  }
}
