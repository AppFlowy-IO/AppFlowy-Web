import { block, expect, fixturePath, more, snapshot, test, url } from '../../support/bookmark';

import type { Page } from '@playwright/test';

async function openDocument(page: Page, base: string, seed: object) {
  const target = new URL(fixturePath + '?block-type=link_preview&page-preview', base);

  target.searchParams.set('seed', JSON.stringify(seed));
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(target.href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
}

async function selectLineAndOpenLink(page: Page) {
  await page.getByTestId('editor-content').click({ position: { x: 500, y: 10 } });
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Team notes');
  await expect(page.getByTestId('selection-toolbar')).toHaveCSS('opacity', '1');
  await page.keyboard.press('ControlOrMeta+k');
}

test('Remove link applies to the whole selected label across a bold boundary', async ({ page, integrationsURL }) => {
  await openDocument(page, integrationsURL, {
    type: 'paragraph',
    data: {},
    children: [{ type: 'text', children: [{ text: 'Team ', bold: true }, { text: 'notes' }] }],
  });
  await selectLineAndOpenLink(page);
  await page.getByTestId('insert-hyperlink').getByRole('combobox').fill(url);
  await page.keyboard.press('Enter');
  await expect(page.locator('.href-link')).toHaveCount(2);
  await selectLineAndOpenLink(page);
  const dialog = page.getByRole('dialog', { name: url });

  await dialog.getByRole('button', { name: 'Remove link' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.href-link')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.href-link')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('.href-link')).toHaveCount(0);
  await page.reload();
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
  const [paragraph] = JSON.parse((await snapshot(page).textContent())!);

  expect(paragraph.children[0].children).toEqual([{ text: 'Team ', bold: true }, { text: 'notes' }]);
});

const formatted = [
  { text: 'Team ', bold: true, href: url },
  { text: 'meeting ', 'comment-ids': ['discussion'], href: url },
  { text: 'notes', italic: true, href: url },
];
const label = 'Team meeting notes';
const nextLink = { text: 'Archive', href: 'https://example.com/archive' };
const paragraph = {
  type: 'paragraph',
  data: {},
  children: [{ type: 'text', children: [...formatted, nextLink] }],
};

test('editing a formatted link preserves styles, comments and the next link', async ({ page, integrationsURL }) => {
  await openDocument(page, integrationsURL, paragraph);
  const links = page.locator('.href-link');
  const edit = async () => {
    await links.nth(1).hover();
    await page.getByRole('button', { name: 'Edit link', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'Edit link' });

    await expect(modal.getByLabel('Link Name')).toHaveValue(label);
    return modal;
  };

  const modal = await edit();
  const updated = 'https://example.com/revised';

  await modal.getByLabel('Page or URL').fill(updated);
  await modal.getByRole('button', { name: 'Apply' }).click();
  await expect(snapshot(page)).toContainText(updated);
  await page.reload();
  await expect(links).toHaveCount(4);
  const [saved] = JSON.parse((await snapshot(page).textContent())!);

  expect(saved.children[0].children).toEqual([
    ...formatted.map((leaf) => ({ ...leaf, href: updated, link_name: label })),
    nextLink,
  ]);
  await edit();
  await modal.getByLabel('Link Name').fill('Minutes');
  await modal.getByRole('button', { name: 'Apply' }).click();
  await expect(links).toHaveText(['Minutes', nextLink.text]);
  await page.reload();
  await expect(links).toHaveText(['Minutes', nextLink.text]);
});

test('a mention replaces all formatted link text in the shared document', async ({ page, integrationsURL }) => {
  await openDocument(page, integrationsURL, paragraph);
  const links = page.locator('.href-link');
  const before = await snapshot(page).textContent();

  await links.nth(1).hover();
  const actions = page.getByTestId('inline-link-actions');

  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Mention', exact: true }).click();
  await expect(page.locator('[data-mention-link]')).toHaveText(label);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(snapshot(page)).toHaveText(before!);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('[data-mention-link]')).toHaveText(label);
  await page.reload();
  await expect(page.locator('[data-mention-link]')).toHaveText(label);
  await expect(links).toHaveText(nextLink.text);
});

test('converting from the second part of a formatted link keeps the entire label', async ({ page, integrationsURL }) => {
  await openDocument(page, integrationsURL, paragraph);
  const links = page.locator('.href-link');

  await links.nth(1).hover();
  const actions = page.getByTestId('inline-link-actions');

  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Bookmark', exact: true }).click();
  await expect(block(page).locator('.bookmark-title')).toHaveText(label);
  await expect(links).toHaveText(nextLink.text);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(links).toHaveCount(4);
  const [restored] = JSON.parse((await snapshot(page).textContent())!);

  expect(restored.children[0].children).toEqual([...formatted, nextLink]);
});

for (const kind of ['Mention', 'Bookmark', 'Embed']) {
  test(
    'a private database tab skips external previews after conversion to ' + kind,
    async ({ page, integrationsURL }) => {
      const pagePath = fixturePath.replace(/2$/, '3');
      const path =
        (kind === 'Bookmark' ? pagePath : pagePath.replace(/-/g, '')) + '?v=00000000-0000-4000-8000-000000000004';
      const href = new URL(path, integrationsURL).href;
      const requests: string[] = [];

      await page.route('**/api/link-preview?**', (route) => {
        requests.push(new URL(route.request().url()).searchParams.get('url')!);
        return route.fulfill({ json: { title: 'External lookup' } });
      });
      await openDocument(page, integrationsURL, {
        type: 'paragraph',
        data: {},
        children: [{ type: 'text', children: [{ text: 'My Board', href }] }],
      });
      await page.locator('.href-link').hover();
      const actions = page.getByTestId('inline-link-actions');

      await actions.locator('summary').click();
      await actions.getByRole('button', { name: kind, exact: true }).click();
      const converted = page.locator(kind === 'Mention' ? '[data-mention-link]' : '.bookmark-title');

      await expect(converted).toBeVisible();
      await expect(converted).toHaveText('My Board');
      await expect(snapshot(page)).toContainText(href);
      // Exercise the observer on the reloaded document as well.
      await page.reload();
      await expect(converted).toBeVisible();
      await converted.hover();
      if (kind === 'Mention') await expect(actions).toBeVisible();
      expect(requests).toEqual([]);
    }
  );
}

test('revocation hides private metadata and prevents a late Reload from restoring it', async ({
  page,
  integrationsURL,
}) => {
  const path = fixturePath.replace(/2$/, '3');
  const viewId = path.split('/').pop()!;
  const href = new URL(path, integrationsURL).href;
  const meta = '**/fixtures/page-meta/' + viewId;
  let release: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;

  await page.route(meta, async (route) => {
    if (++requests === 2) await delayed;
    await route.fulfill({ json: { cover: { type: 'built_in', value: '3' } } });
  });
  const access = (allowed: boolean) =>
    page.evaluate(
      (detail) => {
        document.dispatchEvent(new CustomEvent('test-page-access', { detail }));
      },
      { viewId, allowed }
    );

  await openDocument(page, integrationsURL, {
    type: 'link_preview',
    data: { url: href, preview_type: 'bookmark' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  });
  const image = block(page).locator('.bookmark-thumbnail img');
  const title = block(page).locator('.bookmark-title');

  await expect(title).toHaveText('Project plan');
  await expect(image).toHaveAttribute('src', '/covers/m_cover_image_3.png');
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect.poll(() => requests).toBe(2);
  await access(false);
  await expect(title).not.toHaveText('Project plan');
  await expect(image).toHaveAttribute('src', '/covers/bookmarks/default.png');
  const stale = page.waitForResponse(meta);

  release!();
  await (await stale).finished();
  await expect(title).not.toHaveText('Project plan');
  await expect(image).toHaveAttribute('src', '/covers/bookmarks/default.png');
  await access(true);
  await expect.poll(() => requests).toBe(3);
  await expect(title).toHaveText('Project plan');
  await expect(image).toHaveAttribute('src', '/covers/m_cover_image_3.png');
});

test('Reload retries a protected cover with the current session after access is restored', async ({
  page,
  integrationsURL,
}) => {
  const href = new URL(fixturePath.replace(/2$/, '3'), integrationsURL).href;
  const src = new URL('/api/file_storage/workspace/v1/blob/view/cover.png', integrationsURL).href;
  let recovered = false;
  let metadataRequests = 0;
  let authenticatedRequests = 0;
  let anonymousRequests = 0;

  await page.addInitScript(() => {
    Object.assign(window, { __APP_CONFIG__: { APPFLOWY_BASE_URL: location.origin } });
    localStorage.setItem(
      'token',
      JSON.stringify({
        access_token: 'fixture-only',
        refresh_token: 'fixture-only',
        expires_at: Date.now() / 1000 + 3600,
        user: { id: 'fixture-only' },
      })
    );
  });
  await page.route('**/fixtures/page-meta/*', (route) => {
    metadataRequests++;
    return route.fulfill({ json: { cover: { type: 'custom', value: src, offset: 0 } } });
  });
  await page.route(src, (route) => {
    const authenticated = !!route.request().headers()['authorization'];

    if (authenticated) authenticatedRequests++;
    else anonymousRequests++;
    return recovered && authenticated
      ? route.fulfill({ path: 'playwright/fixtures/images/design.png', contentType: 'image/png' })
      : route.fulfill({ status: 403 });
  });
  await openDocument(page, integrationsURL, {
    type: 'link_preview',
    data: { url: href, preview_type: 'bookmark' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  });
  const image = block(page).locator('.bookmark-thumbnail img');

  await expect.poll(() => authenticatedRequests).toBeGreaterThan(0);
  await expect.poll(() => anonymousRequests).toBeGreaterThan(0);
  await expect(image).toHaveAttribute('src', '/covers/bookmarks/default.png');
  const menu = await more(page);
  const before = authenticatedRequests;

  recovered = true;
  await menu.getByRole('button', { name: 'Reload', exact: true }).click();
  await expect.poll(() => metadataRequests).toBeGreaterThan(1);
  await expect.poll(() => authenticatedRequests, { timeout: 4000 }).toBeGreaterThan(before);
  await expect(image).toHaveAttribute('src', /^blob:/);
});
