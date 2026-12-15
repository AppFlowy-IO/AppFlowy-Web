import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import {
  apiGet,
  browserAccessToken,
  readServerDatabaseDoc,
  readServerRowDoc,
} from '../../support/dashboard-shared-helpers';
import { waitForGridReady } from '../../support/database-ui-helpers';
import { addDoneCheckedFilterToBlock } from '../../support/duplicate-test-helpers';
import { getCurrentDatabaseInfo } from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape, openRowDetailByRowId } from '../../support/row-detail-helpers';
import {
  action,
  body,
  chooseTemplateOption,
  closeEditor,
  dynamicFields,
  frequency,
  projection,
  repeat,
  saveRepeat,
  scheduleUrl,
  setDynamicFields,
  syncTemplates,
  templateKeys,
  withTemplatePeer,
} from '../../support/row-template-repeat';

import type { PersistedDatabaseRowTemplate } from '../../../src/application/database-yjs/template/types';
import type { DatabaseTestWindow } from '../../../src/components/database/database-test-context';

const { When, Then } = createBdd();

async function trackRows(page: Page) {
  await syncTemplates(page);
  const info = await getCurrentDatabaseInfo(page);
  const workspaceId = await page.evaluate(() => (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__?.workspaceId);

  if (!workspaceId) throw new Error('Missing workspace');
  const token = await browserAccessToken(page);
  const request = page.request;
  const path = `/api/workspace/${workspaceId}/database/${info.databaseId}/row`;

  return {
    info,
    request,
    access: { workspaceId, token },
    added: async () =>
      (await apiGet<{ id: string }[]>(request, token, path))
        .map((row) => row.id)
        .filter((id) => !info.rowIds.includes(id)),
  };
}

async function saveDaily(page: Page, start: string, zone: string) {
  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), 'daily');
  await page.getByTestId('template-repeat-zone').fill(zone);
  await page.getByTestId('template-repeat-start').fill(start);
  return saveRepeat(page);
}

const legacyEdits = new WeakMap<
  Page,
  { tracker: Awaited<ReturnType<typeof trackRows>>; start: string; original: string }
>();

When('I schedule the Web template to run daily in UTC', async ({ page, $testInfo }) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, 210000));
  const tracker = await trackRows(page);
  // Even just before the minute rolls over, leave 30 seconds for the legacy
  // edit to reach the server before the worker reads the template.
  const start = new Date(Date.now() + 90000).toISOString().slice(0, 16);

  await saveDaily(page, start, 'UTC');
  legacyEdits.set(page, { tracker, start, original: String(await projection(page)) });
});

When(
  'an older Desktop client saves {string} and its archived paragraph only in the template list',
  async ({ page }, title: string) => {
    const { tracker, start, original } = legacyEdits.get(page)!;
    const { request, access, info } = tracker;
    const [item] = JSON.parse(original) as PersistedDatabaseRowTemplate[];
    const fixture = readFileSync(
      'src/application/database-yjs/template/__tests__/fixtures/row_template_interop.json',
      'utf8'
    );
    const updated = JSON.stringify([
      {
        ...item,
        name: title,
        default_cells: [{ field_id: info.primaryFieldId, type: 'text', value: title }],
        doc_data: Array.from(Buffer.from(JSON.parse(fixture).document_snapshot, 'base64')),
        updated_at_ms: Date.now(),
      },
    ]);

    // Simulate a writer predating per-template records. Current Desktop also
    // writes the per-ID value and digest, which must stay stale in this case.
    await page.evaluate(
      ({ section, key, metas, templates, updated }) => {
        const database = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__?.databaseDoc.getMap(section).get(key);

        if (!database) throw new Error('Missing scheduled database');
        database.get(metas).set(templates, updated);
      },
      { ...templateKeys, updated }
    );
    await syncTemplates(page);
    const readConflict = () =>
      readServerDatabaseDoc(request, access, info.databaseId, (db) => {
        const meta = db?.toJSON()[templateKeys.metas];

        return {
          editedList: meta?.[templateKeys.templates] === updated,
          digest: meta?.row_templates_projection_sha256,
          perTemplateName: JSON.parse(meta?.['row_template_v2:' + item.template_id] ?? 'null')?.name,
        };
      });

    await expect.poll(readConflict, { timeout: 20000 }).toEqual({
      editedList: true,
      digest: createHash('sha256').update(original).digest('hex'),
      perTemplateName: item.name,
    });
    expect(Date.now()).toBeLessThan(Date.parse(start + 'Z'));
  }
);

Then('Cloud publishes one {string} row containing {string}', async ({ page }, title: string, text: string) => {
  const { tracker } = legacyEdits.get(page)!;

  await expect.poll(tracker.added, { timeout: 120000, intervals: [1000, 2000] }).toHaveLength(1);
  const [id] = await tracker.added();

  await expect(page.getByTestId('grid-row-' + id)).toContainText(title, { timeout: 30000 });
  await openRowDetailByRowId(page, id);
  await expect(body(page).getByText(text, { exact: true })).toBeVisible();
  await closeRowDetailWithEscape(page);
  expect(await tracker.added()).toEqual([id]);
});

Then(
  'reloading Web shows {string} and {string} on the original scheduled template',
  async ({ page }, title: string, text: string) => {
    const { original, start } = legacyEdits.get(page)!;
    const [item] = JSON.parse(original) as PersistedDatabaseRowTemplate[];

    await page.reload();
    await waitForGridReady(page);
    await expect
      .poll(async () => JSON.parse((await projection(page)) ?? '[]'))
      .toEqual([expect.objectContaining({ template_id: item.template_id, name: title })]);
    await action(page, 'edit');
    const editor = page.getByTestId('database-template-editor');

    await expect(editor.getByTestId('row-title-input')).toHaveValue(title);
    await expect(editor.getByTestId('editor-content').getByText(text, { exact: true })).toBeVisible();
    await closeEditor(page);
    await action(page, 'repeat');
    await expect(frequency(page)).toHaveAttribute('data-value', 'daily');
    await expect(repeat(page).getByRole('spinbutton')).toBeDisabled();
    await expect(repeat(page).getByRole('spinbutton')).toHaveValue('1');
    await expect(page.getByTestId('template-repeat-start')).toHaveValue(start);
    await expect(page.getByTestId('template-repeat-zone')).toHaveValue('UTC');
  }
);

const runs = new WeakMap<
  Page,
  {
    tracker: Awaited<ReturnType<typeof trackRows>>;
    instant: number;
    title: string;
    url: string;
  }
>();

When(
  'I schedule daily date and creator properties across the UTC date boundary and leave Web',
  async ({ page, $testInfo }) => {
    $testInfo.setTimeout(Math.max($testInfo.timeout, 180000));
    await setDynamicFields(page);
    const tracker = await trackRows(page);
    // Use a future minute and a zone whose calendar date differs from UTC.
    const instant = Math.floor((Date.now() + 75000) / 60000) * 60;
    const date = new Date(instant * 1000);
    const zone = date.getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    const start = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .format(date)
      .replace(' ', 'T');

    expect(start.slice(0, 10)).not.toBe(date.toISOString().slice(0, 10));
    await saveDaily(page, start, zone);
    runs.set(page, { tracker, instant, title: 'Planning ' + start.slice(0, 10), url: page.url() });
    await page.goto('about:blank');
    expect(Date.now()).toBeLessThan(instant * 1000);
  }
);

const published = new WeakMap<Page, { id: string; uuid: string }>();

Then('Cloud stores the scheduled local date, occurrence time and creator before I return', async ({ page }) => {
  const { tracker, instant, title } = runs.get(page)!;
  const { request, access, added, info } = tracker;
  const { uuid } = await apiGet<{ uuid: string }>(request, access.token, '/api/user/profile');
  const fields = dynamicFields.get(page)!;

  await expect.poll(added, { timeout: 100000, intervals: [1000, 2000] }).toHaveLength(1);
  const [id] = await added();
  const cells = await readServerRowDoc(
    request,
    access,
    id,
    (row) => row?.toJSON().cells as Record<string, { data: string; include_time?: boolean }>
  );

  expect(cells[info.primaryFieldId].data).toBe(title);
  expect(Number(cells[fields.date].data)).toBe(instant);
  expect(cells[fields.date].include_time).toBe(true);
  expect(JSON.parse(cells[fields.person].data)).toEqual([uuid]);
  published.set(page, { id, uuid });
});

Then('reopening Web shows both resolved mentions and leaves the template variables intact', async ({ page }) => {
  const { tracker, title, url } = runs.get(page)!;
  const { id, uuid } = published.get(page)!;

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const row = page.getByTestId('grid-row-' + id);

  await expect(row).toContainText(title, { timeout: 30000 });
  await row.hover();
  await row.getByTestId('row-expand-button').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 15000 });
  await expect(body(page).locator('.mention')).toHaveCount(2);
  const [year, month, day] = title.slice('Planning '.length).split('-');

  await expect(body(page).locator('.mention').first()).toContainText(`${month}/${day}/${year}`);
  await expect(body(page)).not.toContainText(/@today|@me/);
  await expect(body(page).locator('.mention-person')).toHaveAttribute('data-mention-id', uuid);
  await closeRowDetailWithEscape(page);
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  const fields = dynamicFields.get(page)!;

  await expect(editor.getByTestId('row-title-input')).toHaveText('Planning @today');
  await expect(editor.locator('.mention')).toContainText(['@today', '@me']);
  await expect(editor.getByTestId('template-variable-field-' + fields.date)).toHaveAttribute(
    'data-template-token',
    '@now'
  );
  await expect(editor.getByTestId('template-variable-field-' + fields.person)).toHaveAttribute(
    'data-template-token',
    '@me'
  );
  await closeEditor(page);
  expect(await tracker.added()).toEqual([id]);
});

const annual = { frequency: 'yearly', interval: 365, start: '2096-02-29T08:15', timezone: 'Asia/Kathmandu' };

async function expectAnnual(page: Page) {
  await expect(frequency(page)).toHaveAttribute('data-value', 'custom');
  await expect(page.getByTestId('template-repeat-custom-unit')).toHaveAttribute('data-value', annual.frequency);
  await expect(repeat(page).getByRole('spinbutton')).toHaveValue(String(annual.interval));
  await expect(page.getByTestId('template-repeat-start')).toHaveValue(annual.start);
  await expect(page.getByTestId('template-repeat-zone')).toHaveValue(annual.timezone);
}

When(
  'a second session changes it to a yearly leap day rule and loses the save response',
  async ({ page, browser, $testInfo }) => {
    await withTemplatePeer(page, browser, $testInfo, async (peer) => {
      await action(peer, 'repeat');
      await expect(frequency(peer)).toHaveAttribute('data-value', 'custom');
      await expect(peer.getByTestId('template-repeat-custom-unit')).toHaveAttribute('data-value', 'weekly');
      await expect(repeat(peer).getByRole('spinbutton')).toHaveValue('2');
      await expect(peer.getByTestId('template-repeat-zone')).toHaveValue('Europe/Paris');
      await chooseTemplateOption(peer.getByTestId('template-repeat-custom-unit'), annual.frequency);
      await repeat(peer).getByRole('spinbutton').fill(String(annual.interval));
      await peer.getByTestId('template-repeat-zone').fill(annual.timezone);
      await peer.getByTestId('template-repeat-start').fill(annual.start);

      // Commit on the real server but drop only the acknowledgement.
      let committed;

      await peer.route(
        scheduleUrl,
        async (route) => {
          const response = await route.fetch();

          committed = await response.json();
          await route.abort('failed');
        },
        { times: 1 }
      );
      await repeat(peer).getByRole('button', { name: 'Save' }).click();
      await expect(repeat(peer).getByRole('alert')).toBeVisible();
      expect(committed).toMatchObject({ code: 0 });
      await expectAnnual(peer);
      await action(page, 'repeat');
      await expectAnnual(page);
      await repeat(page).getByRole('button', { name: 'Cancel' }).click();
      expect(JSON.parse(await saveRepeat(peer))).toEqual(annual);
    });
  }
);

Then('the first session still reads the yearly rule after the other session retries', async ({ page }) => {
  await action(page, 'repeat');
  await expectAnnual(page);
});

When('I try to switch the parent to a daily rule', async ({ page }) => {
  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), 'daily');
  await repeat(page).getByRole('button', { name: 'Save' }).click();
});

Then('Repeat explains the daily nesting limit', async ({ page }) => {
  await expect(repeat(page).getByRole('alert')).toContainText('A daily template cannot contain another template');
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

When('the view requires Done and the template explicitly leaves Done unchecked', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  const checkbox = editor.locator('[data-testid^="checkbox-cell-"]').first();

  await checkbox.click();
  await expect(editor.getByTestId('checkbox-checked-icon')).toBeVisible();
  await checkbox.click();
  await expect(editor.getByTestId('checkbox-checked-icon')).toHaveCount(0);
  await closeEditor(page);
  const [item] = JSON.parse(String(await projection(page)));

  expect(item.default_cells).toContainEqual(expect.objectContaining({ type: 'checkbox', value: false }));
  await addDoneCheckedFilterToBlock(page, page.locator('body'));
  await syncTemplates(page);
});

const replays = new WeakMap<
  Page,
  {
    added: () => Promise<string[]>;
    id: string;
    start: string;
  }
>();

When('I save the same daily occurrence twice', async ({ page, $testInfo }) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, 180000));
  const { added } = await trackRows(page);
  // Leave the entire due minute available to exercise the off/on path.
  const start = new Date(Date.now() + 65000).toISOString().slice(0, 16);
  const saved = await saveDaily(page, start, 'UTC');

  expect(await saveDaily(page, start, 'UTC')).toBe(saved);
  await expect.poll(added, { timeout: 90000, intervals: [1000, 2000] }).toHaveLength(1);
  const [id] = await added();

  replays.set(page, { added, id, start });
});

Then('the scheduled row uses the saved Done filter ahead of the template value', async ({ page }) => {
  const { id } = replays.get(page)!;
  const row = page.getByTestId('grid-row-' + id);

  await expect(row).toContainText('Weekly review', { timeout: 20000 });
  await expect(row.getByTestId('checkbox-checked-icon')).toBeVisible();
});

When('I disable and re-enable the same rule within its due minute', async ({ page }) => {
  const { start } = replays.get(page)!;

  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), '');
  await saveRepeat(page);
  await saveDaily(page, start, 'UTC');
  expect(new Date().toISOString().slice(0, 16)).toBe(start);
});

Then('Cloud still has only the original occurrence after another worker poll', async ({ page }) => {
  const { added, id } = replays.get(page)!;
  // The idle worker polls at ten seconds. Verify the persisted IDs throughout
  // a full interval, even if the active view would hide a second row.
  const end = Date.now() + 12000;

  do {
    expect(await added()).toEqual([id]);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  } while (Date.now() < end);

  expect(await added()).toEqual([id]);
});

When('the server receives edits with an invalid interval, date and zone', async ({ page }) => {
  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), 'monthly');
  // A version-skewed client may submit a rule the browser form would prevent.
  // Corrupt one field per request, keeping the real validation and response.
  for (const change of [{ interval: 366 }, { start: '2099-02-30T09:30' }, { timezone: 'Unknown/Zone' }]) {
    await page.route(
      scheduleUrl,
      (route) => {
        const body = route.request().postDataJSON();
        const settings = JSON.stringify({ ...JSON.parse(body.settings), ...change });

        return route.continue({ postData: JSON.stringify({ ...body, settings }) });
      },
      { times: 1 }
    );
    const result = page.waitForResponse(
      (response) => response.url().endsWith('/schedule') && response.request().method() === 'PUT'
    );

    await repeat(page).getByRole('button', { name: 'Save' }).click();
    expect(await (await result).json()).toMatchObject({ code: 1008 }); // InvalidRequest
    await expect(repeat(page).getByRole('alert')).toBeVisible();
    await expect(frequency(page)).toHaveAttribute('data-value', 'monthly');
  }

  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

const deleted = new WeakMap<
  Page,
  {
    tracker: Awaited<ReturnType<typeof trackRows>>;
    readRule: () => Promise<string>;
    due: number;
  }
>();

When('I delete the template before its first scheduled occurrence', async ({ page, $testInfo }) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, 210000));
  const tracker = await trackRows(page);
  const { info, request, access } = tracker;
  const [item] = JSON.parse(String(await projection(page)));
  const path = `/api/workspace/${access.workspaceId}/v2/database/${info.databaseId}/row-template/${item.template_id}/schedule`;
  const readRule = () => apiGet<string>(request, access.token, path);
  const start = new Date(Date.now() + 90000).toISOString().slice(0, 16);
  const due = Date.parse(start + 'Z');
  const rule = await saveDaily(page, start, 'UTC');

  expect(await readRule()).toBe(rule);

  await action(page, 'delete');
  await page.getByTestId('database-template-delete-confirm').click();
  await expect(page.getByTestId('database-template-delete-dialog')).toBeHidden();
  await syncTemplates(page);
  await expect
    .poll(
      () =>
        readServerDatabaseDoc(request, access, info.databaseId, (db) => {
          const meta = db?.toJSON()[templateKeys.metas];

          if (!meta) return false;
          const records: { template_id: string }[] = JSON.parse(meta[templateKeys.templates] ?? '[]');

          return records.every((record) => record.template_id !== item.template_id);
        }),
      { timeout: 20000 }
    )
    .toBe(true);
  expect(Date.now()).toBeLessThan(due);
  deleted.set(page, { tracker, readRule, due });
});

Then('Cloud retires the missing template rule without publishing a row', async ({ page }) => {
  const { tracker, readRule, due } = deleted.get(page)!;

  await expect
    .poll(async () => (Date.now() >= due ? readRule() : 'waiting'), {
      intervals: [1000, 2500, 5000],
      timeout: 120000,
    })
    .toBe('');
  expect(await tracker.added()).toEqual([]);
  expect((await getCurrentDatabaseInfo(page)).rowIds).toEqual(tracker.info.rowIds);
});
