import { expect, fixturePath, snapshot, test, url } from '../../support/bookmark';

for (const initial of ['url', 'mention'] as const) {
  test(`inline ${initial} video Embed preserves rich text, nested content and keyboard history`, async ({
    page,
    integrationsURL,
  }) => {
    const video = 'https://media.example.com/review.mp4';
    const name = 'Team recording';
    const prefix = { text: 'Project ', bold: true };
    const suffix = { text: ' notes', italic: true };
    const nested = { type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text: 'Meeting agenda' }] }] };
    const seed = {
      type: 'bulleted_list',
      data: {},
      children: [
        {
          type: 'text',
          children: [
            prefix,
            initial === 'mention'
              ? { text: '@', mention: { type: 'externalLink', url: video, link_name: name } }
              : { text: name, href: video },
            suffix,
          ],
        },
        nested,
      ],
    };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.route(video, (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
    const leaf = page.locator(initial === 'mention' ? '[data-mention-link]' : '.href-link');

    await expect(leaf).toHaveText(name);
    const before = await snapshot(page).textContent();
    const child = page.locator('[data-block-type="paragraph"]').filter({ hasText: 'Meeting agenda' });
    const childId = await child.getAttribute('data-block-id');

    await leaf.hover();
    const actions = page.getByTestId('inline-link-actions');

    await actions.locator('summary').click();
    await actions.getByRole('button', { name: 'Embed', exact: true }).click();
    const videoBlock = page.locator('[data-block-type="video"]');
    const parent = page.locator('[data-block-type="bulleted_list"]');

    await expect(videoBlock).toBeVisible();
    await expect(leaf).toHaveCount(0);
    await expect(parent).toContainText('Project');
    await expect(parent.locator('[data-block-type]')).toHaveCount(3);
    await expect(parent.locator('[data-block-type]').nth(0)).toHaveAttribute('data-block-type', 'video');
    await expect(parent.locator('[data-block-type]').nth(1)).toHaveText(' notes');
    await expect(parent.locator('[data-block-type]').nth(2)).toHaveAttribute('data-block-id', childId!);
    const after = await snapshot(page).textContent();
    const persisted = JSON.parse(after!).find((item: { type: string }) => item.type === 'bulleted_list');

    expect(persisted.children[0].children).toEqual([prefix]);
    expect(persisted.children[1].data).toMatchObject({ url: video, url_type: 'network', name });
    expect(persisted.children[2].children[0].children).toEqual([suffix]);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(snapshot(page)).toHaveText(before!);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(snapshot(page)).toHaveText(after!);
    await page.reload();
    await expect(snapshot(page)).toHaveText(after!);
    await expect(videoBlock).toBeVisible();
  });
}

for (const edge of ['beginning', 'end']) {
  test(`an article Embed at the ${edge} of a heading keeps the heading`, async ({ page, integrationsURL }) => {
    const label = { text: 'Heading label', italic: true };
    const link = { text: url, href: url };
    const seed = {
      type: 'heading',
      data: { level: 2 },
      children: [{ type: 'text', children: edge === 'beginning' ? [link, label] : [label, link] }],
    };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
    await page.locator('.href-link').hover();
    const actions = page.getByTestId('inline-link-actions');

    await actions.locator('summary').click();
    await actions.getByRole('button', { name: 'Embed', exact: true }).click();
    const card = page.locator('[data-block-type="link_preview"]');

    await expect(card.locator('.bookmark-card-embed')).toBeVisible();
    const sibling = edge === 'beginning' ? 'following' : 'preceding';
    const heading = card.locator(`xpath=${sibling}-sibling::*[1]`);

    await expect(heading).toHaveAttribute('data-block-type', 'heading');
    await expect(heading).toHaveText(label.text);
    await expect(snapshot(page)).toContainText('"level":2');
  });
}
