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

for (const width of [36, 96]) {
  test(`a ${width}px cell keeps Embed commands reachable for editors and viewers`, async ({ page, integrationsURL }) => {
    const link = new URL(pageId, new URL(fixturePath, integrationsURL)).href;

    await visit(page, integrationsURL, {
      type: 'simple_table',
      data: { column_widths: { 0: width } },
      children: [{
        type: 'simple_table_row',
        data: {},
        children: [{ type: 'simple_table_cell', data: {}, children: [preview(link, 'embed')] }],
      }],
    });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const card = page.getByTestId('web-embed');
    const toolbar = card.locator('.drive-toolbar');
    const copy = { name: 'Copy link to original', exact: true };

    await card.hover();
    await expect(toolbar.getByRole('button')).toHaveCount(1);
    const options = toolbar.getByRole('button', { name: 'Bookmark options' });
    const cellActions = page.getByRole('button', { name: 'Cell actions', exact: true });

    await expect(cellActions).toBeVisible();
    const actions = (await cellActions.boundingBox())!;
    const bar = (await toolbar.boundingBox())!;

    // In a narrow first row Cell actions docks at the bottom.
    const overlap = Math.min(bar.y + bar.height, actions.y + actions.height) - Math.max(bar.y, actions.y);

    expect(overlap).toBeLessThanOrEqual(0);
    expect((await options.boundingBox())!.width).toBeGreaterThanOrEqual(16);
    await options.click();
    const menu = page.getByTestId('bookmark-menu');

    await expect(menu.getByRole('button', { name: 'Convert to', exact: true })).toBeVisible();
    await menu.getByRole('button', copy).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await page.getByRole('checkbox', { name: 'Read only' }).check();
    await card.hover();
    await expect(toolbar.getByRole('button')).toHaveCount(2);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await toolbar.getByRole('button', copy).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await toolbar.getByRole('button', { name: 'Full screen' }).click();
    await expect(page.locator(':fullscreen')).toHaveAttribute('data-testid', 'web-embed');
    await card.getByRole('button', { name: 'Close' }).click();
  });
}

for (const container of ['table', 'columns']) {
  test(`a saved 25% Embed in narrow ${container} resizes from its visible width`, async ({ page, integrationsURL }) => {
    const link = new URL(pageId, new URL(fixturePath, integrationsURL)).href;
    const embed = preview(link, 'embed');
    const small = { ...embed, data: { ...embed.data, width_factor: 0.25 } };

    await visit(page, integrationsURL, container === 'table' ? {
      type: 'simple_table',
      data: { column_widths: { 0: 180, 1: 96 } },
      children: [{
        type: 'simple_table_row',
        data: {},
        children: [small, small].map(child => ({ type: 'simple_table_cell', data: {}, children: [child] })),
      }],
    } : {
      type: 'simple_columns',
      data: {},
      children: [0.22, 0.78].map(ratio => ({ type: 'simple_column', data: { ratio }, children: [small] })),
    });
    const cards = page.getByTestId('web-embed');
    const card = cards.first();

    await expect(card).toHaveCSS('width', '120px');
    await expect(snapshot(page)).toContainText('"width_factor":0.25');
    const other = await cards.last().evaluate(el => ({
      rendered: el.getBoundingClientRect().width,
      parent: el.parentElement!.getBoundingClientRect().width,
    }));

    expect(other.rendered).toBeCloseTo(container === 'table' ? other.parent : other.parent / 4, 1);
    await card.hover();
    const right = card.getByRole('button', { name: 'Resize right' });

    // A click or a height-only change must preserve the saved width for
    // when the parent is widened again.
    await right.click();
    await right.press('ArrowLeft');
    await card.getByRole('button', { name: 'Resize bottom' }).press('ArrowUp');
    await expect(card).toHaveCSS('height', '380px');
    await expect(snapshot(page)).toContainText('"height_factor":0.95');
    expect((await snapshot(page).textContent())?.match(/"width_factor":0\.25/g)).toHaveLength(2);
    const handle = (await right.boundingBox())!;

    await right.hover();
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 5, handle.y + handle.height / 2, { steps: 4 });
    await page.mouse.up();
    // A centered resize moves both edges. Column widths can be fractional.
    const renderedWidth = () => card.evaluate(el => el.getBoundingClientRect().width);

    await expect.poll(renderedWidth).toBeCloseTo(130, 1);
    await page.reload();
    await expect.poll(renderedWidth).toBeCloseTo(130, 1);
    await expect(snapshot(page)).toContainText('"width_factor":0.25');
  });
}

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
