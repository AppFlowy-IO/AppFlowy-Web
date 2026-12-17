import { test, expect, insert, block, more, snapshot, url } from '../../support/bookmark';

for (const initial of ['bookmark', 'embed'] as const) {
  for (const target of ['Mention', 'URL', initial === 'bookmark' ? 'Embed' : 'Bookmark'] as const) {
    test(`Flutter: ${initial} converts to ${target}, persists and undoes`, async ({ page }) => {
      await insert(page);
      if (initial === 'embed') {
        await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
        await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Embed', exact: true }).click();
      }

      await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
      await page.getByTestId('bookmark-submenu').getByRole('button', { name: target, exact: true }).click();
      if (target === 'Mention') {
        await expect(page.locator('[data-mention-link]')).toHaveText('Example article');
        await expect(snapshot(page)).toContainText('externalLink');
      } else if (target === 'URL') {
        await expect(page.locator('[data-block-type="paragraph"] [role="link"]')).toBeVisible();
        await expect(snapshot(page)).toContainText('href');
      } else {
        await expect(block(page)).toBeVisible();
        await expect(snapshot(page)).toContainText(`"preview_type":"${target.toLowerCase()}"`);
      }

      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(block(page).locator('.bookmark-url')).toHaveText(url);
      await expect(snapshot(page)).toContainText(`"preview_type":"${initial}"`);
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      await page.reload();
      await expect(snapshot(page)).toContainText(url);
      if (target === 'Mention') await expect(page.locator('[data-mention-link]')).toHaveText('Example article');
      if (target === 'URL') await expect(page.locator('[data-block-type="paragraph"] [role="link"]')).toBeVisible();
      if (target === 'Embed' || target === 'Bookmark')
        await expect(snapshot(page)).toContainText(`"preview_type":"${target.toLowerCase()}"`);
    });
  }
}

test('Flutter: Remove link leaves plain text without hyperlink or mention', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Remove link', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('[data-block-type="paragraph"]').first()).toContainText(url);
  await expect(snapshot(page)).not.toContainText('href');
  await expect(snapshot(page)).not.toContainText('mention');
  await page.reload();
  await expect(page.locator('[data-block-type="paragraph"]').first()).toContainText(url);
});

for (const format of ['url', 'mention', 'bookmark', 'embed']) {
  test(`Flutter paste as ${format} through the native clipboard`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId('editor-content').click();
    await page.evaluate((value) => navigator.clipboard.writeText(value), url);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    await page.getByTestId(`paste-as-${format}`).click();
    await expect(snapshot(page)).toContainText(url);
    if (format === 'bookmark' || format === 'embed') {
      await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
      await expect(snapshot(page)).toContainText(`"preview_type":"${format}"`);
    }
    if (format === 'mention') await expect(page.locator('[data-mention-link]')).toHaveText('Example article');
    if (format === 'url') await expect(page.locator('[data-block-type="paragraph"] [role="link"]')).toBeVisible();
  });
}

test('Flutter mobile adaptation: narrow card, reachable actions and focused replacement', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await insert(page);
  await expect(block(page).locator('.bookmark-card')).toBeInViewport();
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('bookmark-picker').getByRole('textbox')).toBeFocused();
  await expect(page.getByTestId('bookmark-picker').getByRole('button')).toBeInViewport();
});
