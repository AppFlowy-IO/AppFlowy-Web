import { Page } from '@playwright/test';

import { block, expect, fixturePath, snapshot, test, url } from '../../support/bookmark';

test('a narrow simple-table cell stacks the bookmark thumbnail above its wrapped title', async ({ page, integrationsURL }) => {
  const title = 'A long bookmark title that must wrap inside this table cell';
  const bookmark = { type: 'link_preview', data: { url, link_name: title, preview_type: 'bookmark' }, children: [{ type: 'text', children: [{ text: '' }] }] };
  const cell = { type: 'simple_table_cell', data: {}, children: [bookmark] };
  const seed = {
    type: 'simple_table',
    data: { column_widths: { 0: 200 } },
    children: [{ type: 'simple_table_row', data: {}, children: [cell] }],
  };

  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);

  const card = block(page).getByRole('link', { name: title });
  const thumbnail = card.locator('img');
  const heading = card.getByText(title, { exact: true });

  await expect(thumbnail).toBeVisible();
  await expect(card).toHaveCSS('flex-direction', 'column');
  await expect(heading).toHaveCSS('white-space', 'normal');
  const layout = await card.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    const cellBounds = el.closest('td')!.getBoundingClientRect();
    const titleEl = el.querySelector('.bookmark-title')!;
    const titleBounds = titleEl.getBoundingClientRect();

    return {
      fitsCell: bounds.left >= cellBounds.left && bounds.right <= cellBounds.right,
      thumbnailAboveTitle: el.querySelector('img')!.getBoundingClientRect().bottom <= titleBounds.top,
      titleWraps: titleBounds.height > parseFloat(getComputedStyle(titleEl).lineHeight),
      contentFits: el.scrollHeight <= el.clientHeight,
    };
  });

  expect(layout).toEqual({ fitsCell: true, thumbnailAboveTitle: true, titleWraps: true, contentFits: true });
});

const title = 'Product launch plans for the first week of September';
const pageId = '00000000-0000-4000-8000-000000000003';

function preview(link: string, format: 'bookmark' | 'embed') {
  return {
    type: 'link_preview',
    data: { url: link, preview_type: format, ...(link === url ? { link_name: title } : { is_page_link: true }) },
    children: [{ type: 'text', children: [{ text: '' }] }],
  };
}

async function visit(page: Page, origin: string, seed: object) {
  await page.route('**/fixtures/page-meta/**', (route) =>
    route.fulfill({
      json: route.request().url().endsWith(pageId)
        ? { name: title, parent_view_id: 'team' }
        : { name: 'Design team', is_space: true },
    })
  );
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(new URL(`${fixturePath}?page-preview&seed=${encodeURIComponent(JSON.stringify(seed))}`, origin).href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
}

test('long titles and paths stay inside the Embed footer in simple table cells', async ({ page, integrationsURL }) => {
  const internal = new URL(pageId, new URL(fixturePath, integrationsURL)).href;

  await visit(page, integrationsURL, {
    type: 'simple_table',
    data: { column_widths: { 0: 160, 1: 200, 2: 96 } },
    children: [
      {
        type: 'simple_table_row',
        data: {},
        children: [internal, url, internal].map((link) => ({
          type: 'simple_table_cell',
          data: {},
          children: [preview(link, 'embed')],
        })),
      },
    ],
  });

  const footers = page.locator('td .embed-footer');

  await expect(footers).toHaveCount(3);
  for (const [index, path] of ['Design team', url, 'Design team'].entries()) {
    const footer = footers.nth(index);
    const heading = footer.locator('.bookmark-title');
    const trail = footer.locator('.embed-page-breadcrumb, .bookmark-url');

    await expect(heading).toHaveText(title);
    await expect(trail).toContainText(path);
    await expect(heading).toHaveCSS('white-space', 'nowrap');
    await expect(trail).toHaveCSS('white-space', 'nowrap');
    const bounds = (await footer.boundingBox())!;
    const name = (await heading.boundingBox())!;
    const line = (await trail.boundingBox())!;

    expect(name.width).toBeGreaterThan(60);
    expect(name.y).toBeGreaterThanOrEqual(bounds.y);
    expect(name.y + name.height).toBeLessThanOrEqual(line.y);
    expect(line.y + line.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  }
});

for (const format of ['bookmark', 'embed'] as const) {
  test(`a narrow column's ${format} menu converts only the card under the pointer`, async ({ page, integrationsURL }) => {
    const internal = new URL(pageId, new URL(fixturePath, integrationsURL)).href;

    await visit(page, integrationsURL, {
      type: 'simple_columns',
      data: {},
      children: [0.23, 0.77].map((ratio) => ({
        type: 'simple_column',
        data: { ratio },
        children: [preview(internal, format)],
      })),
    });
    const columns = page.locator('[data-block-type="simple_column"]');
    const left = columns.first();
    const right = columns.last();
    const card = left.locator('.bookmark-card');
    const heading = card.locator('.bookmark-title');

    await expect(columns).toHaveCount(2);
    await expect(heading).toHaveText(title);
    await expect(right.locator('.bookmark-title')).toHaveText(title);
    expect((await heading.boundingBox())!.width).toBeGreaterThan(40);
    if (format === 'bookmark') {
      await expect(card).toHaveCSS('flex-direction', 'column');
      expect((await card.locator('.bookmark-breadcrumb').boundingBox())!.width).toBeGreaterThan(40);
    }

    await card.hover();
    await left.getByRole('button', { name: 'Bookmark options', exact: true }).click();
    await page.getByTestId('bookmark-menu').getByRole('button', { name: 'Convert to', exact: true }).hover();
    await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Mention', exact: true }).click();
    const mention = left.locator(`[data-mention-id="${pageId}"]`);

    await expect(mention).toContainText(title);
    await expect(right.locator('.bookmark-title')).toHaveText(title);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading).toHaveText(title);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(mention).toContainText(title);
    await page.reload();
    await expect(mention).toContainText(title);
    await expect(right.locator('.bookmark-title')).toHaveText(title);
  });
}
