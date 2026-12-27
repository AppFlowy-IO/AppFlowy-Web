import { block, expect, fixturePath, snapshot, test, url } from '../../support/bookmark';

for (const type of ['url', 'mention'] as const) {
  test(`keyboard users can open, dismiss, and use an inline ${type}'s conversion menu`, async ({ page, context, integrationsURL }) => {
    const seed = {
      type: 'paragraph',
      data: {},
      children: [{
        type: 'text',
        children: [type === 'url' ? { text: 'Example', href: url } : { text: '@', mention: { type: 'externalLink', url } }],
      }],
    };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
    const trigger = page.locator(type === 'url' ? '.href-link' : '[data-mention-link]');

    await expect(trigger).toBeVisible();
    // Tab reaches the document. Inside the editor Tab indents a block, so
    // use the standard context-menu shortcut at the link's editing caret.
    const editor = page.getByTestId('editor-content');

    for (let i = 0; i < 12 && !await editor.evaluate((el) => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
    }

    await expect(editor).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+F10');
    const popup = page.getByRole('dialog', { name: url, exact: true });

    await expect(popup.getByRole('button', { name: 'Copy link', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(trigger).toBeFocused();
    await context.route(url, (route) => route.fulfill({ contentType: 'text/plain', body: 'Example' }));
    const opened = context.waitForEvent('page');

    await page.keyboard.press('Enter');
    const destination = await opened;

    await destination.waitForURL(url);
    await destination.close();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(popup.getByRole('button', { name: 'Copy link', exact: true })).toBeFocused();
    if (type === 'url') await page.keyboard.press('Tab'); // Edit link
    await page.keyboard.press('Tab');
    await expect(popup.locator('summary')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(popup.getByRole('button', { name: type === 'url' ? 'Mention' : 'URL', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(popup.getByRole('button', { name: 'Bookmark', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(block(page)).toBeVisible();
    await expect(snapshot(page)).toContainText('"preview_type":"bookmark"');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(trigger).toBeVisible();
  });
}
