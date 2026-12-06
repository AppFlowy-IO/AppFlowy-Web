import { test, expect, block, snapshot, url, fixturePath } from '../../support/bookmark';

for (const initial of ['url', 'mention'] as const) {
  for (const target of ['Bookmark', 'Embed', initial === 'url' ? 'Mention' : 'URL', 'Remove link']) {
    test(`Flutter hover: ${initial} to ${target} keeps the saved document`, async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.getByTestId('editor-content').click();
      await page.evaluate((value) => navigator.clipboard.writeText(value), url);
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
      await page.getByTestId(`paste-as-${initial}`).click();
      const leaf = page.locator(initial === 'mention' ? '[data-mention-link]' : '.href-link');

      await leaf.hover();
      const actions = page.getByTestId('inline-link-actions');

      await expect(actions).toBeVisible();
      if (target !== 'Remove link') await actions.locator('summary').click();
      await actions.getByRole('button', { name: target, exact: true }).click();
      await expect(snapshot(page)).toContainText(url);
      if (target === 'Bookmark' || target === 'Embed') await expect(block(page)).toBeVisible();
      else if (target === 'Mention') await expect(page.locator('[data-mention-link]')).toBeVisible();
      else if (target === 'URL') await expect(page.locator('.href-link')).toBeVisible();
      else {
        await expect(page.locator('.href-link')).toHaveCount(0);
        await expect(page.locator('[data-mention-link]')).toHaveCount(0);
      }
      await page.keyboard.press('ControlOrMeta+z');
      await expect(leaf).toBeVisible();
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await page.reload();
      await expect(snapshot(page)).toContainText(url);
      if (target === 'Bookmark' || target === 'Embed') await expect(block(page)).toBeVisible();
    });
  }
}

test('Flutter mention copy and heading typography', async ({ page, context, integrationsURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const level of [1, 2]) {
    const seed = {
      type: 'heading',
      data: { level },
      children: [{ type: 'text', children: [{ text: '@', mention: { type: 'externalLink', url } }] }],
    };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
    const mention = page.locator('[data-mention-link]');

    await expect(mention).toHaveText('Example article');
    const font = await mention.evaluate((el) => ({
      actual: getComputedStyle(el).fontSize,
      heading: getComputedStyle(el.closest('.text-content')!).fontSize,
    }));

    expect(font.actual).toBe(font.heading);
    expect(font.actual).toBe(level === 1 ? '32px' : '28px');
    await mention.hover();
    await page.getByTestId('inline-link-actions').getByRole('button', { name: 'Copy link', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(url);
    await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  }
});

for (const initial of ['url', 'mention'] as const) {
  test(`converting an inline ${initial} preserves surrounding text`, async ({ page, integrationsURL }) => {
    const seed = {
      type: 'paragraph',
      data: {},
      children: [{ type: 'text', children: [
        { text: 'Before ' },
        initial === 'url' ? { text: url, href: url } : { text: '@', mention: { type: 'externalLink', url } },
        { text: ' after' },
      ] }],
    };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
    const leaf = page.locator(initial === 'mention' ? '[data-mention-link]' : '.href-link');

    await leaf.hover();
    const actions = page.getByTestId('inline-link-actions');

    await actions.locator('summary').click();
    await actions.getByRole('button', { name: 'Bookmark', exact: true }).click();
    await expect(block(page)).toBeVisible();
    await expect(page.locator('[data-block-type="paragraph"]').first()).toHaveText('Before  after');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(leaf).toBeVisible();
    await expect(block(page)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.reload();
    await expect(block(page)).toBeVisible();
    await expect(page.locator('[data-block-type="paragraph"]').first()).toHaveText('Before  after');
    await expect(snapshot(page)).toContainText(url);
  });
}

for (const initial of ['url', 'mention'] as const) {
  for (const target of ['Bookmark', 'Embed', initial === 'url' ? 'Mention' : 'URL']) {
    test(`Flutter named ${initial} to ${target} preserves identity and immediate keyboard history`, async ({ page, integrationsURL }) => {
      const identity = { link_name: 'Quarterly plan', is_page_link: true };
      const seed = {
        type: 'paragraph', data: {}, children: [{ type: 'text', children: [
          initial === 'url'
            ? { text: identity.link_name, href: url, ...identity }
            : { text: '@', mention: { type: 'externalLink', url, ...identity } },
        ] }],
      };

      await page.evaluate(() => localStorage.removeItem('image-fixture'));
      await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
      const leaf = page.locator(initial === 'url' ? '.href-link' : '[data-mention-link]');

      await expect(leaf).toBeVisible();
      const before = await snapshot(page).textContent();

      await leaf.hover();
      const actions = page.getByTestId('inline-link-actions');

      await actions.locator('summary').click();
      await actions.getByRole('button', { name: target, exact: true }).click();
      await expect(snapshot(page)).toContainText('"link_name":"Quarterly plan"');
      await expect(snapshot(page)).toContainText('"is_page_link":true');
      const result = page.locator(target === 'Mention' ? '[data-mention-link]' : target === 'URL' ? '.href-link' : '.bookmark-title');

      await expect(result).toHaveText(identity.link_name);
      const after = await snapshot(page).textContent();

      await page.keyboard.press('ControlOrMeta+z');
      await expect(snapshot(page)).toHaveText(before!);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(snapshot(page)).toHaveText(after!);
      await page.reload();
      await expect(result).toHaveText(identity.link_name);
      await expect(snapshot(page)).toHaveText(after!);
    });
  }
}
