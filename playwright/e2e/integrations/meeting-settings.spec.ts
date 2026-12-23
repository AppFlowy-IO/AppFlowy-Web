import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const title = 'Weekly design review';
const privateRule = { connectionId: 'calendar', seriesId: 'series', title, destination: { kind: 'privateSpace' } };
const database = { kind: 'database', id: 'database-view', databaseId: 'database', name: 'Product meetings' };
const preferences = {
  transcriptLanguage: 'auto',
  speakerLabels: true,
  autoShare: true,
  retention: 'days7',
  filingRules: [privateRule],
};

async function openSettings(
  page: Page,
  integrationsURL: string,
  initial = preferences,
  policy: Record<string, unknown> = { ai_model: '' }
) {
  const requests: unknown[] = [];
  let settings = { preferences: initial, revision: 'one' };

  await page.route('**/meeting-preferences-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/workspace/workspace/database?**', (route) => {
    const containerId = 'database-container';
    const view = { embedded: false, layout: 1, icon: null };

    return route.fulfill({
      json: {
        code: 0,
        data: {
          has_more: false,
          databases: [
            {
              database_id: database.databaseId,
              views: [
                { ...view, view_id: containerId, parent_view_id: null, name: database.name, is_container: true },
                { ...view, view_id: database.id, parent_view_id: containerId, name: 'Grid', is_container: false },
              ],
            },
          ],
        },
      },
    });
  });
  await page.route('**/api/workspace/workspace/settings', (route) => route.fulfill({ json: { code: 0, data: policy } }));
  await page.route('**/api/workspace/workspace/settings/meeting-notes', (route) => {
    const request = route.request();

    if (request.method() === 'PUT' || request.method() === 'POST') {
      const body = request.postDataJSON();

      requests.push(body);
      settings = { ...body, revision: ['two', 'three', 'four'][requests.length - 1] };
    }

    return route.fulfill({ json: { code: 0, data: settings } });
  });

  await page.goto(new URL('/meeting-preferences-fixture', integrationsURL).href, { waitUntil: 'commit' });
  const speakers = page.getByRole('switch', { name: 'Identify speakers' });

  await expect(speakers).toBeChecked({ timeout: 60_000 });
  return {
    requests,
    speakers,
    destination: page.getByRole('button', { name: /Save meeting notes to/ }),
    filing: page.getByRole('tab', { name: 'Filing' }),
    save: page.getByRole('button', { name: 'Save', exact: true }),
  };
}

for (const theme of ['light', 'dark']) {
  test(`meeting defaults preserve other devices' choices and revision in ${theme} mode`, async ({
    page,
    integrationsURL,
  }, testInfo) => {
    await page.addInitScript(
      (dark) => document.documentElement?.setAttribute('data-dark-mode', String(dark)),
      theme === 'dark'
    );
    const { requests, speakers, destination, filing, save } = await openSettings(page, integrationsURL);

    await page.evaluate(
      (dark) => document.documentElement.setAttribute('data-dark-mode', String(dark)),
      theme === 'dark'
    );
    await destination.focus();
    await page.keyboard.press('Enter');
    const longName = page.getByRole('button', { name: /^Planning/ });

    await expect(longName).toBeVisible();
    expect(await longName.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await longName.click();
    await expect(destination).toContainText('Planning');
    expect(await destination.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await destination.click();
    await page.getByRole('textbox', { name: /Find a page/ }).fill('product');
    await page.getByRole('button', { name: /Product meetings/ }).click();
    await page.getByRole('button', { name: /Default transcription language/ }).click();
    await page.getByRole('menuitemradio', { name: 'Korean' }).click();
    await speakers.focus();
    await page.keyboard.press('Space');
    await expect(speakers).not.toBeChecked();
    await page.screenshot({ path: testInfo.outputPath('settings.png'), animations: 'disabled' });
    await save.click();
    await expect
      .poll(() => requests)
      .toEqual([
        {
          revision: 'one',
          preferences: { ...preferences, speakerLabels: false, transcriptLanguage: 'ko', defaultDestination: database },
        },
      ]);
    await expect(save).toBeDisabled();
    await expect(speakers).not.toBeChecked();
    await filing.click();
    await expect(page.getByRole('listitem').filter({ hasText: title })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('filing.png'), animations: 'disabled' });
  });
}

test('recurring meeting rules are added, edited and removed only on Save', async ({ page, integrationsURL }) => {
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          connections: [
            { id: 'calendar', provider: 'google-calendar', account_identifier: 'design@example.com', status: 'active' },
          ],
        },
      },
    })
  );
  const calendarReads: unknown[] = [];

  await page.route('**/api/integrations/proxy', (route) => {
    calendarReads.push(route.request().postDataJSON());
    const event = {
      id: 'review-occurrence',
      recurringEventId: 'series',
      summary: title,
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
      start: { dateTime: new Date(Date.now() + 86_400_000).toISOString() },
    };

    return route.fulfill({ json: { code: 0, data: { data: { items: [event] } } } });
  });
  const initial = { ...preferences, filingRules: [] };
  const { requests, destination, filing, save } = await openSettings(page, integrationsURL, initial);
  const rule = page.getByRole('listitem').filter({ hasText: title });

  await filing.click();
  expect(calendarReads).toHaveLength(0);
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByRole('button', { name: /Weekly design review.*design@example\.com.*\d/ }).click();
  expect(calendarReads).toEqual([
    expect.objectContaining({
      workspace_id: 'workspace',
      connection_id: 'calendar',
      endpoint: '/calendar/v3/calendars/primary/events',
      method: 'GET',
    }),
  ]);
  await destination.click();
  await page.getByRole('button', { name: 'Product meetings · Database', exact: true }).click();
  await expect(save).toBeEnabled();
  expect(requests).toHaveLength(0);
  await save.click();
  await expect(save).toBeDisabled();
  await expect(rule).toContainText('Product meetings');
  await expect
    .poll(() => requests)
    .toEqual([
      { revision: 'one', preferences: { ...initial, filingRules: [{ ...privateRule, destination: database }] } },
    ]);

  await rule.getByRole('button', { name: 'Edit' }).click();
  await destination.click();
  await page.getByRole('button', { name: 'Private space', exact: true }).click();
  await expect(save).toBeEnabled();
  expect(requests).toHaveLength(1);
  await save.click();
  await expect(save).toBeDisabled();
  await expect(rule).toContainText('Private space');
  await expect.poll(() => requests).toHaveLength(2);
  expect(requests[1]).toEqual({ revision: 'two', preferences });

  await rule.getByRole('button', { name: 'Remove' }).click();
  await expect(rule).toHaveCount(0);
  await expect(save).toBeEnabled();
  expect(requests).toHaveLength(2);
  await save.click();
  await expect(save).toBeDisabled();
  await expect(rule).toHaveCount(0);
  await expect.poll(() => requests).toHaveLength(3);
  expect(requests[2]).toEqual({ revision: 'three', preferences: initial });
});

test('a required workspace database hides personal destinations and prevents adding filing rules', async ({
  page,
  integrationsURL,
}) => {
  const { requests, destination, filing } = await openSettings(page, integrationsURL, preferences, {
    meeting_database: { mode: 'database', view_id: 'database-view', database_id: 'database', required_for_all: true },
  });

  const notice = page.getByText(
    'The workspace owner requires new meeting notes to be saved in the workspace meeting database.'
  );

  await expect(notice).toBeVisible();
  await expect(destination).toBeHidden();
  await filing.click();
  await expect(filing).toHaveAttribute('aria-selected', 'true');
  await expect(notice).toBeVisible();
  await expect(destination).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add rule' })).toBeHidden();
  expect(requests).toHaveLength(0);
});
