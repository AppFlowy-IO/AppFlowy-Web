import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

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
  initialPolicy: Record<string, unknown> = { ai_model: '' },
  owner = false
) {
  const requests: unknown[] = [];
  const policies: unknown[] = [];
  let policy = initialPolicy;
  let settings = { preferences: initial, revision: 'one' };

  await page.route('**/meeting-preferences-fixture*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/workspace/workspace/database?**', (route) => {
    const containerId = 'database-container';
    const view = { embedded: false, layout: 1, icon: null };

    const catalog = (id: string, name: string) => ({
      database_id: id,
      views: [
        { ...view, view_id: id + '-folder', parent_view_id: 'space', name, is_container: true },
        { ...view, view_id: id + '-tab', parent_view_id: id + '-folder', name: 'Grid', is_container: false },
      ],
    });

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
            catalog('reviews', 'Review meetings'),
            catalog('revoked', 'Revoked meetings'),
            catalog('locked', 'Locked meetings'),
          ],
        },
      },
    });
  });
  await page.route('**/api/workspace/workspace/settings', (route) => {
    if (route.request().method() === 'POST') {
      policy = route.request().postDataJSON();
      policies.push(policy);
      settings = { ...settings, revision: 'after-policy' };
    }

    return route.fulfill({ json: { code: 0, data: policy } });
  });
  await page.route('**/api/workspace/workspace/settings/meeting-notes', (route) => {
    const request = route.request();

    if (request.method() === 'PUT' || request.method() === 'POST') {
      const body = request.postDataJSON();

      requests.push(body);
      settings = { ...body, revision: ['two', 'three', 'four'][requests.length - 1] };
    }

    return route.fulfill({ json: { code: 0, data: settings } });
  });

  await page.goto(
    new URL(owner ? '/meeting-preferences-fixture?owner' : '/meeting-preferences-fixture', integrationsURL).href,
    { waitUntil: 'commit' }
  );
  const speakers = page.getByRole('switch', { name: 'Identify speakers' });

  if (owner) {
    await expect(page.getByRole('tab', { name: 'Workspace' })).toHaveAttribute('aria-selected', 'true', {
      timeout: 90_000,
    });
  } else {
    await expect(speakers).toBeChecked({ timeout: 90_000 });
  }

  return {
    requests,
    policies,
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
    await page.getByRole('tab', { name: 'Preferences' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(filing).toBeFocused();
    await expect(filing).toHaveAttribute('aria-selected', 'true');
    await expect(filing).toHaveCSS('outline-style', 'solid');
    await expect(filing).toHaveCSS('outline-width', '2px');
    await expect(filing).toHaveCSS('outline-offset', '-2px');
    await destination.focus();
    const selectedFill = await filing.evaluate((tab) => getComputedStyle(tab).backgroundColor);

    await filing.hover();
    await expect(filing).not.toHaveCSS('background-color', selectedFill);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Existing page' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Private space' })).toHaveCount(0);
    const longName = page.getByRole('button', { name: /^Planning/ });

    await expect(longName).toBeVisible();
    expect(await longName.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await longName.click();
    await expect(destination).toContainText('Planning');
    expect(await destination.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await destination.click();
    const search = page.getByRole('textbox', { name: 'Search databases' });

    await expect(longName).toHaveAttribute('aria-pressed', 'true');
    await search.fill('Research Calls');
    await expect(page.getByText('No results', { exact: true })).toBeVisible();
    await expect(destination).toContainText('Planning');
    await search.fill('product');
    await page.getByRole('button', { name: /Product meetings/ }).click();
    await page.getByRole('tab', { name: 'Preferences' }).click();
    await page.getByRole('button', { name: /Default transcription language/ }).click();
    await page.getByRole('menuitemradio', { name: 'Korean' }).click();
    // Wait for Radix to return focus before Space can reopen the language menu.
    await expect(page.getByRole('button', { name: /Default transcription language Korean/ })).toBeFocused();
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
  await page.route('**/api/server-info**', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: ['google-calendar'] } } })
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
  const { requests, filing, save } = await openSettings(page, integrationsURL, initial);
  const destination = page.getByRole('button', { name: /Save notes for this series to/ });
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
  await expect(page.getByRole('button', { name: 'Private space', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Planning/ }).click();
  await expect(save).toBeEnabled();
  expect(requests).toHaveLength(1);
  await save.click();
  await expect(save).toBeDisabled();
  await expect(rule).toContainText('Planning');
  await expect.poll(() => requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({
    revision: 'two',
    preferences: { filingRules: [{ ...privateRule, destination: { kind: 'database', databaseId: 'second' } }] },
  });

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

  await expect(notice).toBeHidden();
  await page.getByRole('tab', { name: 'Workspace' }).click();
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(notice).toBeVisible();
  await filing.click();
  await expect(page.getByText('Set by workspace admin')).toBeVisible();
  await expect(filing).toHaveAttribute('aria-selected', 'true');
  await expect(notice).toBeVisible();
  await expect(destination).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add rule' })).toBeHidden();
  expect(requests).toHaveLength(0);
});

test('owners confirm assignments and requirements before resetting personal revisions', async ({
  page,
  integrationsURL,
}, info) => {
  const { policies, requests, filing, speakers, save } = await openSettings(
    page,
    integrationsURL,
    preferences,
    { meeting_database: { mode: 'disabled' } },
    true
  );
  const choose = page.getByRole('button', { name: /Workspace meetings database/ });

  await choose.click();
  await page.getByRole('button', { name: 'Product meetings · Database' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Set Product meetings as the workspace default?');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(policies).toHaveLength(0);
  await choose.click();
  await page.getByRole('button', { name: 'Product meetings · Database' }).click();
  await page.getByRole('button', { name: 'Set default' }).click();
  const required = page.getByRole('switch', { name: 'Require this database for all members' });
  const target = { mode: 'database', database_id: 'database', view_id: 'database-view', required_for_all: false };

  await expect(required).toBeEnabled();
  expect(policies).toEqual([{ meeting_database: target }]);
  await expect(choose).toContainText('Product meetings');
  await page.locator('section').screenshot({ path: info.outputPath('workspace.png') });
  await filing.click();
  await expect(page.getByText('Set by workspace admin')).toBeVisible();
  await page.locator('section').screenshot({ path: info.outputPath('inherited.png') });
  await page.getByRole('tab', { name: 'Workspace' }).click();
  await required.click();
  await expect(page.getByRole('alertdialog')).toContainText('Require this database');
  expect(policies).toHaveLength(1);
  await page.getByRole('button', { name: 'Set default' }).click();
  await expect(required).toBeChecked();
  expect(policies[1]).toEqual({ meeting_database: { ...target, required_for_all: true } });
  await page.getByRole('tab', { name: 'Preferences' }).click();
  await speakers.click();
  await save.click();
  await expect
    .poll(() => requests)
    .toEqual([
      {
        revision: 'after-policy',
        preferences: { ...preferences, speakerLabels: false },
      },
    ]);
});

test('relaxing the requirement keeps the workspace default and restores existing rules until removed', async ({
  page,
  integrationsURL,
}) => {
  const target = { mode: 'database', database_id: database.databaseId, view_id: database.id, required_for_all: true };
  const { policies, requests, filing, destination } = await openSettings(
    page,
    integrationsURL,
    preferences,
    { meeting_database: target },
    true
  );
  const required = page.getByRole('switch', { name: 'Require this database for all members' });
  const rule = page.getByRole('listitem').filter({ hasText: title });
  const inherited = page.getByText('Set by workspace admin');

  await expect(required).toBeChecked();
  await required.click();
  await expect(required).not.toBeChecked();
  expect(policies).toEqual([{ meeting_database: { ...target, required_for_all: false } }]);
  await filing.click();
  await expect(inherited).toBeVisible();
  await expect(destination).toContainText(database.name);
  await expect(rule).toBeVisible();

  await page.getByRole('tab', { name: 'Workspace' }).click();
  await page.getByRole('button', { name: 'Remove workspace default' }).click();
  await expect(required).toHaveCount(0);
  expect(policies[1]).toEqual({ meeting_database: { mode: 'disabled' } });
  await filing.click();
  await expect(inherited).toHaveCount(0);
  await expect(destination).not.toContainText(database.name);
  await expect(rule).toBeVisible();
  expect(requests).toHaveLength(0);
});

test('an existing page stays visible until cleared to inherit the admin database', async ({ page, integrationsURL }) => {
  const initial = { ...preferences, defaultDestination: { kind: 'page', id: 'old-page', name: 'Design archive' } };
  const { filing, destination, save, requests } = await openSettings(page, integrationsURL, initial, {
    meeting_database: { mode: 'database', database_id: 'database', view_id: 'database-view', required_for_all: false },
  });

  await filing.click();
  await expect(destination).toContainText('Design archive');
  await expect(page.getByText('Set by workspace admin')).toHaveCount(0);
  await destination.click();
  await page.getByRole('button', { name: 'Use workspace default' }).click();
  await expect(page.getByText('Set by workspace admin')).toBeVisible();
  await expect(destination).toContainText('Product meetings');
  await save.click();
  await expect.poll(() => requests).toEqual([{ preferences, revision: 'one' }]);
});

test('collapsed databases check current folder and tab access before choosing an unloaded row tab', async ({
  page,
  integrationsURL,
}) => {
  const { destination, filing, save, requests } = await openSettings(page, integrationsURL);
  const reads: string[] = [];

  await page.route('**/api/workspace/workspace/view/*?**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const databaseId = id.split('-')[0];
    const tab = {
      view_id: databaseId + '-tab',
      parent_view_id: databaseId + '-folder',
      layout: 1,
      name: 'Grid',
      children: [],
      extra: { database_id: databaseId, is_space: false },
    };
    const folder = {
      view_id: databaseId + '-folder',
      layout: 1,
      name: 'Review meetings',
      extra: { is_database_container: true, is_space: false },
      children: [tab],
    };

    reads.push(id);
    const data = id === tab.view_id ? { ...tab, access_level: databaseId === 'revoked' ? 10 : 30 } : folder;

    return route.fulfill({ json: { code: 0, data } });
  });

  await filing.click();
  await destination.click();
  const choose = page.getByRole('button', { name: 'Review meetings · Database' });

  await expect(choose).toBeVisible();
  await expect(page.getByRole('button', { name: /Locked meetings/ })).toHaveCount(0);
  expect(reads).toHaveLength(0);
  await page.getByRole('button', { name: 'Revoked meetings · Database' }).click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t verify edit access');
  await expect(save).toBeDisabled();
  await choose.click();
  await expect(destination).toContainText('Review meetings');
  expect(reads.sort()).toEqual(['reviews-folder', 'reviews-tab', 'revoked-folder', 'revoked-tab']);
  expect(requests).toHaveLength(0);
  await save.click();
  await expect
    .poll(() => requests)
    .toEqual([
      {
        revision: 'one',
        preferences: {
          ...preferences,
          defaultDestination: { kind: 'database', id: 'reviews-tab', databaseId: 'reviews', name: 'Review meetings' },
        },
      },
    ]);
});

test('focus refreshes an inherited database and ignores a superseded policy read', async ({ page, integrationsURL }) => {
  const { destination, filing, requests } = await openSettings(page, integrationsURL, preferences, {
    meeting_database: { mode: 'database', view_id: 'database-view', database_id: 'database', required_for_all: false },
  });

  await filing.click();
  await expect(destination).toContainText('Product meetings');
  let reads = 0;
  let release!: () => void;
  const previous = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/api/workspace/workspace/settings', async (route) => {
    const stale = ++reads === 1;

    if (stale) await previous;
    const meeting_database = stale
      ? { mode: 'disabled' }
      : {
          mode: 'database',
          view_id: 'reviews-tab',
          database_id: 'reviews',
          required_for_all: true,
        };

    await route.fulfill({ json: { code: 0, data: { meeting_database } } });
  });
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await focus();
  await expect.poll(() => reads).toBe(1);
  await focus();
  await expect(page.getByText('Review meetings', { exact: true })).toBeVisible();
  release();
  await expect(page.getByText('Set by workspace admin')).toBeVisible();
  await expect(destination).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add rule' })).toBeHidden();
  expect(requests).toHaveLength(0);
});

test('settings stay editable when the server disables the private Grid', async ({ page, integrationsURL }) => {
  const setup: string[] = [];

  await mockServerInfo(page, { supports_meeting_grid: false });
  await page.route('**/api/workspace/workspace/v2/meeting-database/**', (route) => {
    setup.push(route.request().url());
    return route.fulfill({ status: 404 });
  });
  const { requests, speakers, save } = await openSettings(page, integrationsURL, preferences, {
    meeting_database: { mode: 'disabled' },
  });

  // Reload with server discovery enabled, as on a fresh visit to Settings.
  await page.goto(new URL('/meeting-preferences-fixture?setup', integrationsURL).href, { waitUntil: 'commit' });
  await expect(speakers).toBeChecked();
  await speakers.click();
  await save.click();
  await expect.poll(() => requests).toEqual([
    { revision: 'one', preferences: { ...preferences, speakerLabels: false } },
  ]);
  expect(setup).toEqual([]);
});

test('opening settings sets up a missing private default once and reloads the winning revision', async ({
  page,
  integrationsURL,
}) => {
  const setup: unknown[] = [];
  const saved: unknown[] = [];
  let policyReads = 0;

  await mockServerInfo(page, { supports_meeting_grid: true });
  await page.route('**/meeting-preferences-fixture?setup', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/workspace/workspace/settings', (route) => {
    policyReads++;
    return route.fulfill({ json: { code: 0, data: { meeting_database: { mode: 'disabled' } } } });
  });
  await page.route('**/api/workspace/workspace/settings/meeting-notes', (route) => {
    const request = route.request();
    const current = setup.length
      ? { revision: 'assigned', preferences: { ...preferences, defaultDestination: database } }
      : { revision: null, preferences };

    if (request.method() === 'PUT') saved.push(request.postDataJSON());
    return route.fulfill({ json: { code: 0, data: current } });
  });
  await page.route('**/api/workspace/workspace/v2/meeting-database/private/default', (route) => {
    expect(route.request().method()).toBe('POST');
    setup.push(route.request().postDataJSON());
    // The personal choice won on another device before the POST arrived.
    return route.fulfill({ json: { code: 0, data: { database: null } } });
  });
  await page.goto(new URL('/meeting-preferences-fixture?setup', integrationsURL).href, { waitUntil: 'commit' });
  await expect.poll(() => policyReads, { timeout: 90_000 }).toBeGreaterThanOrEqual(2);
  await page.getByRole('switch', { name: 'Identify speakers' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saved).toEqual([
    { revision: 'assigned', preferences: { ...preferences, defaultDestination: database, speakerLabels: false } },
  ]);
  expect(setup).toEqual([{ name: 'My meetings', template_name: 'AI Meeting Notes' }]);
});
