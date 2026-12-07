import { block, expect, fixturePath, test, url } from '../../support/bookmark';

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
