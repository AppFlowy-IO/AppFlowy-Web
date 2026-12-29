import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

async function setup(page: Page, url: string, supported = true) {
  await mockServerInfo(page, { version: '1.0.0', supports_meeting_notes: supported });
  await page.route('**/meetings-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          connections: [
            { id: 'calendar', provider: 'google-calendar', status: 'active', account_identifier: 'example@example.com' },
          ],
        },
      },
    })
  );
  await page.route('**/api/integrations/proxy', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          data: {
            items: ['Design team standup', 'Weekly sync for upcoming releases'].map((summary, n) => ({
              id: 'event-' + n,
              summary,
              hangoutLink: 'https://meet.google.com/abc-defg-hij',
              start: { dateTime: new Date(Date.now() + (n + 1) * 3600000).toISOString() },
            })),
          },
        },
      },
    })
  );
  const requests: URL[] = [];
  let revoked = false;

  await page.route('**/api/meeting/workspace/v2/notes**', (route) => {
    const request = new URL(route.request().url());

    requests.push(request);
    if (revoked) return route.fulfill({ status: 403, json: { code: 403, message: 'Permission denied' } });
    if (request.pathname.endsWith('/notes/note-2')) {
      return route.fulfill({
        json: {
          code: 0,
          data: {
            meeting_id: 'note-2',
            target: {
              view_id: 'moved-database',
              row_id: 'moved-row',
              document_id: 'moved-document',
              block_id: 'meeting',
            },
          },
        },
      });
    }
    const params = request.searchParams;
    const titles = ['Daily Sync', 'Weekly sync for upcoming releases', 'Research interviews'];
    const items = titles
      .map((title, i) => ({
        title,
        meeting_id: 'note-' + i,
        started_at_ms: Date.UTC(2026, 11, 15 - i, 19),
        target: { view_id: 'database', row_id: 'row-' + i, document_id: 'document', block_id: 'meeting' },
        filing_label: i === 2 ? 'Product research' : 'Team meetings',
      }))
      .filter((note) => note.title.toLowerCase().includes(params.get('query') || ''));

    if (params.get('order') === 'oldest') items.reverse();
    return route.fulfill({ json: { code: 0, data: { items } } });
  });
  await page.goto(new URL('/meetings-fixture', url).href, { waitUntil: 'commit' });
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });

  await expect(trigger).toBeVisible({ timeout: 90_000 });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Meetings' });

  await expect(dialog.getByText('Design team standup')).toBeVisible();
  return {
    dialog,
    requests,
    revoke: () => {
      revoked = true;
    },
  };
}

for (const theme of ['light', 'dark']) {
  test('meetings align, search, sort, collapse and open rows in ' + theme, async ({ page, integrationsURL }, info) => {
    const { dialog, requests } = await setup(page, integrationsURL);

    await page.evaluate(
      (dark) => document.documentElement.setAttribute('data-dark-mode', String(dark)),
      theme === 'dark'
    );
    const sidebar = page.locator('aside button');

    expect(
      await sidebar.evaluate((node) => {
        const icon = node.querySelector('svg')!;

        return [getComputedStyle(icon).color === getComputedStyle(node).color, icon.getBoundingClientRect().width];
      })
    ).toEqual([true, 20]);
    await expect(dialog.getByRole('heading', { name: 'Meetings', exact: true })).toHaveCSS(
      'color',
      await dialog.locator('.appflowy-scroller').evaluate((node) => getComputedStyle(node).color)
    );
    const open = dialog.getByRole('button', { name: 'Open notes' });
    const prepare = dialog.getByRole('button', { name: 'Prepare notes' });

    await expect(open).toHaveCount(3);
    await expect(prepare).toHaveCount(2);
    for (const width of [1120, 380]) {
      await page.setViewportSize({ width, height: 820 });
      await expect.poll(() => dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const edges = await prepare
        .or(open)
        .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().right));

      expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
      await dialog.screenshot({
        path: info.outputPath('meetings-' + theme + '-' + width + '.png'),
        animations: 'disabled',
      });
    }

    await dialog.getByRole('button', { name: 'Dec 2026' }).click();
    await expect(open).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Dec 2026' }).click();
    await dialog.getByRole('button', { name: 'Newest first' }).click();
    await expect.poll(() => requests.at(-1)?.searchParams.get('order')).toBe('oldest');
    await dialog.getByRole('button', { name: 'Search meeting notes' }).click();
    await dialog.getByRole('textbox', { name: 'Search meeting notes' }).fill('research');
    await expect(open).toHaveCount(1);
    await open.click();
    await expect(page.getByTestId('opened')).toHaveText('moved-database/moved-row');
    await expect(dialog).not.toBeVisible();
  });
}

test('an older server keeps Calendar and creation without querying history', async ({ page, integrationsURL }) => {
  const { dialog, requests } = await setup(page, integrationsURL, false);

  await expect(dialog.getByText(/Meeting history requires/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'New meeting' })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Search meeting notes' })).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('a permission failure on open clears private titles without opening the old target', async ({
  page,
  integrationsURL,
}) => {
  const { dialog, revoke } = await setup(page, integrationsURL);

  await expect(dialog.getByText('Research interviews')).toBeVisible();
  revoke();
  await dialog.getByRole('button', { name: 'Open notes' }).last().click();
  await expect(page.getByTestId('opened')).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText('load recent notes');
  await expect(dialog.getByText('Research interviews')).toHaveCount(0);
});

test('an in-flight save publishes the note before dismissal', async ({ page, integrationsURL }) => {
  const { dialog } = await setup(page, integrationsURL);

  await page.route('**/api/workspace/workspace/settings', (route) =>
    route.fulfill({ json: { code: 0, data: { meeting_database: { mode: 'disabled' } } } })
  );
  await page.route('**/api/workspace/workspace/settings/meeting-notes', (route) => route.fulfill({ status: 404 }));
  await page.route('**/api/workspace/workspace/view/workspace?**', (route) =>
    route.fulfill({ json: { code: 0, data: { view_id: 'workspace', children: [] } } })
  );
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });

  await page.route('**/api/meeting/workspace/v2/notes/*', async (route) => {
    await pending;
    await route.fulfill({ json: { code: 0, data: route.request().postDataJSON() } });
  });
  const publication = page.waitForRequest((req) => req.method() === 'PUT' && req.url().includes('/v2/notes/'), {
    timeout: 10000,
  });

  await dialog.getByRole('button', { name: 'New meeting' }).click();
  const request = await publication;

  try {
    expect(request.postDataJSON().target.document_id).toBe('00000000-0000-4000-8000-000000000001');
    await expect(dialog).toHaveAttribute('aria-busy', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'New meeting' })).toBeDisabled();
  } finally {
    finish();
  }
  await expect(page.getByTestId('opened')).toContainText('00000000-0000-4000-8000-000000000001');
  await expect(dialog).not.toBeVisible();
});
