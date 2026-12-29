import { expect, fixturePath, more, snapshot, test } from '../../support/bookmark';

import type { Page } from '@playwright/test';

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const access = (page: Page, viewId: string, allowed: boolean) =>
  page.evaluate(detail => document.dispatchEvent(new CustomEvent('test-page-access', { detail })), { viewId, allowed });
const replace = (page: Page, url: string) =>
  page.evaluate(url => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url } })), url);

async function openPreview(page: Page, url: string, format = 'embed') {
  const target = new URL(fixturePath + '?block-type=link_preview&page-preview&embed-path&row-link', url);

  target.searchParams.set('seed', JSON.stringify({
    type: 'link_preview', data: { url, preview_type: format },
    children: [{ type: 'text', children: [{ text: '' }] }],
  }));
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(target.href);
}

test('embed path reloads every ancestor and cannot re-read a revoked database owner', async ({ page, integrationsURL }) => {
  const href = new URL(fixturePath.replace(/2$/, '3'), integrationsURL).href;
  let parent = 'Planning';
  let space = 'Projects';
  let database = false;
  let reads = 0;

  await page.route('**/fixtures/page-meta/**', route => {
    const url = route.request().url();

    if (url.endsWith('/space')) return route.fulfill({ json: { name: space, is_space: true } });
    if (url.endsWith('/owner')) {
      reads++;
      return route.fulfill({ json: { name: parent, parent_view_id: 'space', is_database_container: true, layout: 1 } });
    }

    return route.fulfill({ json: { name: database ? 'Grid' : 'Notes', layout: database ? 1 : 0, parent_view_id: 'owner' } });
  });
  await openPreview(page, href);
  const title = page.locator('.bookmark-title');
  const path = page.locator('.embed-page-breadcrumb');

  await expect(path).toHaveText('Design workspace / Projects / Planning / Notes');
  space = 'Product';
  parent = 'Launch';
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(path).toHaveText('Design workspace / Product / Launch / Notes');
  database = true;
  await replace(page, href.slice(0, -1) + '5');
  await expect(title).toHaveText('Launch');
  await expect(path).toHaveText('Design workspace / Product / Launch');
  const before = reads;

  await access(page, 'owner', false);
  await expect(title).toHaveText('Grid');
  await expect(path).toHaveText('Design workspace / Grid');
  await page.getByTestId('web-embed').hover();
  expect(reads).toBe(before);
  parent = 'Restored';
  await access(page, 'owner', true);
  await expect(path).toHaveText('Design workspace / Product / Restored');
});

for (const format of ['bookmark', 'embed']) {
  test(`${format} path uses the row title and preserves its selected tab through reload and access changes`, async ({ page, integrationsURL }) => {
    const link = new URL('/app/' + id(1) + '/' + id(6) + '?v=' + id(5) + '&r=' + id(4), integrationsURL).href;

    await page.route('**/fixtures/page-meta/**', route => {
      const container = route.request().url().endsWith(id(6));

      return route.fulfill({ json: {
        cover: { type: 'built_in', value: '1' },
        layout: container ? 1 : 2, name: container ? 'Projects' : 'Board', is_database_container: container,
        parent_view_id: container ? id(1) : id(6), database_id: id(3),
      } });
    });
    await openPreview(page, link, format);
    const title = page.locator('.bookmark-title');
    const path = page.locator(format === 'embed' ? '.embed-page-breadcrumb' : '.bookmark-breadcrumb');

    await expect(title).toHaveText('Launch plan');
    await expect(path).toHaveText('Design workspace / Projects / Launch plan');
    const artwork = page.locator(format === 'embed' ? '.embed-page-layout' : '.bookmark-layout');

    await expect(artwork).toHaveCSS('background-image', /\/board\.png/);
    await expect(page.locator(`.${format}-page-cover img`)).toHaveAttribute('src', `/covers/${format}s/default.png`);
    await expect(snapshot(page)).not.toContainText('Launch plan');
    await page.reload();
    await expect(title).toHaveText('Launch plan');
    await expect(artwork).toHaveCSS('background-image', /\/board\.png/);
    await expect(page.locator(format === 'embed' ? '.embed-page-footer' : '.bookmark-card')).toHaveAttribute('href', link);
    await access(page, id(5), false);
    await expect(title).toHaveText('AppFlowy');
    await expect(path).toHaveCount(0);
    await access(page, id(5), true);
    await expect(title).toHaveText('Launch plan');
    await access(page, id(4), false);
    await expect(title).toHaveText('AppFlowy');
    await expect(page.locator('body')).toHaveAttribute('data-row-owners', '0');
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-row-cover', { detail: { cover_type: 2, data: '5' } })));
    const image = page.locator(`.${format}-page-cover img`);

    await expect(image).toHaveAttribute('src', `/covers/${format}s/default.png`);
    await access(page, id(4), true);
    await expect(image).toHaveAttribute('src', '/covers/m_cover_image_5.png');
    await expect(title).toHaveText('Launch plan');
    await replace(page, link.replace(id(1), id(8)));
    await expect(page.locator('body')).toHaveAttribute('data-row-owners', '0');
    await expect(title).toHaveText('AppFlowy');
    await expect(path).toHaveCount(0);
  });
}

test('embed path hides an ancestor revoked while Reload is waiting for the parent', async ({ page, integrationsURL }) => {
  const href = new URL(fixturePath.replace(/2$/, '3'), integrationsURL).href;
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  let reads = 0;

  await page.route('**/fixtures/page-meta/**', async route => {
    const url = route.request().url();

    if (url.endsWith('/space')) return route.fulfill({ json: { name: 'Private space', is_space: true } });
    if (url.endsWith('/parent')) {
      if (++reads === 2) await blocked;
      return route.fulfill({ json: { name: reads === 1 ? 'Plan' : 'New plan', parent_view_id: 'space' } });
    }

    return route.fulfill({ json: { name: 'Notes', parent_view_id: 'parent' } });
  });
  await openPreview(page, href);
  const path = page.locator('.embed-page-breadcrumb');

  await expect(path).toHaveText('Design workspace / Private space / Plan / Notes');
  const pending = page.waitForRequest('**/fixtures/page-meta/parent');

  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await pending;
  await access(page, 'space', false);
  try {
    await expect(path).not.toContainText('Private space');
  } finally {
    resume();
  }

  await expect(path).toHaveText('Design workspace / New plan / Notes');
  await access(page, 'space', true);
  await expect(path).toHaveText('Design workspace / Private space / New plan / Notes');
});

for (const format of ['bookmark', 'embed']) {
  test(format + ' reveals only clipped titles and keeps narrow artwork proportional', async ({ page, integrationsURL }, info) => {
    const href = new URL(fixturePath.replace(/2$/, '3'), integrationsURL).href;
    const name = 'Review the winter launch checklist, rollout dependencies and remaining design decisions with the team';

    await page.route('**/fixtures/page-meta/**', route => route.fulfill({ json: { name, parent_view_id: id(1) } }));
    await openPreview(page, href, format);
    const title = page.locator('.bookmark-title');
    const card = page.locator('.bookmark-card');
    const tooltip = page.getByRole('tooltip');

    await expect(title).toHaveText(name);
    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
    const resize = async (width: number) => {
      await page.locator('[data-block-type="link_preview"]').evaluate((el, w) => {
        el.style.width = w + 'px';
      }, width);
      await expect(card).toHaveCSS('width', width + 'px');
    };

    await resize(361);
    if (format === 'bookmark') await expect(card.locator('.bookmark-thumbnail')).toHaveCSS('width', '160px');
    await resize(360);
    if (format === 'bookmark') {
      await expect(card.locator('.bookmark-thumbnail')).toHaveCSS('width', '160px');
      await expect(card.locator('.bookmark-default-cover')).toHaveCSS('width', '160px');
      await expect(card.locator('.bookmark-layout')).toHaveCSS('background-size', '160px 103px');
    }

    const before = await snapshot(page).textContent();

    await title.hover();
    await expect(tooltip).toHaveText(name);
    await card.locator(format === 'embed' ? '.embed-page-breadcrumb' : '.bookmark-breadcrumb').hover();
    await expect(tooltip).toHaveCount(0);
    await title.hover();
    await expect(tooltip).toHaveText(name);
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await page.mouse.move(1, 1);
    await expect(snapshot(page)).toHaveText(before!);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { link_name: 'Short' } })));
    await expect(title).toHaveText('Short');
    await title.hover();
    // Move through the 500 ms dwell and check the fitting title stays plain.
    await page.waitForTimeout(650);
    await expect(tooltip).toHaveCount(0);
  });
}
