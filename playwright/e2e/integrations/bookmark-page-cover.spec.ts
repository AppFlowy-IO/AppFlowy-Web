import { block, expect, fixturePath, more, snapshot, test } from '../../support/bookmark';

const id = '00000000-0000-4000-8000-000000000003';
const pagePath = fixturePath.replace(/2$/, '3');

for (const target of ['Bookmark', 'Embed']) {
  test(
    'AppFlowy hyperlink to ' + target + ' uses the target page cover or a default',
    async ({ page, integrationsURL }) => {
      const href = new URL(pagePath, integrationsURL).href;
      const label = target === 'Bookmark' ? 'Read the plan' : href;
      const seed = {
        type: 'paragraph',
        data: {},
        children: [{ type: 'text', children: [{ text: label, href, is_page_link: target === 'Bookmark' }] }],
      };
      const publicRequests: string[] = [];
      const coverUrl = new URL('/playwright/fixtures/images/design.png', integrationsURL).href;
      let cover: object | null = { type: 'custom', value: coverUrl, offset: 0.5 };

      await page.route('**/api/link-preview?**', (route) => {
        publicRequests.push(route.request().url());
        return route.abort();
      });
      await page.route('**/fixtures/page-meta/' + id, (route) => route.fulfill({ json: { cover } }));
      await page.evaluate(() => localStorage.removeItem('image-fixture'));
      await page.goto(
        new URL(fixturePath + '?page-preview&seed=' + encodeURIComponent(JSON.stringify(seed)), integrationsURL).href
      );
      await page.locator('.href-link').hover();
      const actions = page.getByTestId('inline-link-actions');

      await actions.locator('summary').click();
      await actions.getByRole('button', { name: target, exact: true }).click();
      const image = block(page).locator('a img').first();

      await expect(block(page).locator('.bookmark-title')).toHaveText(target === 'Bookmark' ? label : 'Project plan');
      await expect(image).toHaveAttribute('src', coverUrl);
      await expect(image).toHaveCSS('object-position', '50% 75%');
      await expect(image).toBeVisible();
      await expect(snapshot(page)).not.toContainText('design.png');
      await expect(snapshot(page)).toContainText(href);
      cover = { type: 'built_in', value: '3' };
      await page.reload();
      await expect(image).toHaveAttribute('src', '/covers/m_cover_image_3.png');
      cover = { type: 'custom', value: new URL('/fixtures/missing-cover.png', integrationsURL).href };
      await page.route('**/fixtures/missing-cover.png', (route) => route.fulfill({ status: 404 }));
      const brokenImage = page.waitForResponse('**/fixtures/missing-cover.png');

      await page.reload();
      await brokenImage;
      await expect(image).toHaveAttribute('src', '/covers/m_cover_image_1.png');
      cover = null;
      const noCover = page.waitForResponse('**/fixtures/page-meta/' + id);

      await page.reload();
      await noCover;
      await expect(block(page).locator('.bookmark-title')).toHaveText(target === 'Bookmark' ? label : 'Project plan');
      await expect(image).toHaveAttribute('src', '/covers/m_cover_image_1.png');
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      expect(publicRequests).toEqual([]);
    }
  );
}

test('page preview keeps workspace boundaries when the target changes', async ({ page, integrationsURL }) => {
  const url = new URL(pagePath, integrationsURL).href;
  const seed = {
    type: 'link_preview',
    data: { url, preview_type: 'bookmark' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  };
  const requests: string[] = [];

  await page.route('**/fixtures/page-meta/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ json: { cover: { type: 'color', value: '0xff123456' } } });
  });
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(
    new URL(
      fixturePath + '?block-type=link_preview&page-preview&seed=' + encodeURIComponent(JSON.stringify(seed)),
      integrationsURL
    ).href
  );
  const thumbnail = block(page).locator('.bookmark-thumbnail');

  await expect(thumbnail.locator('div')).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  const foreign = url.replace('000000000001/', '000000000099/');

  await page.evaluate(
    (value) => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url: value } })),
    foreign
  );
  await expect(block(page).locator('.bookmark-url')).toHaveText(foreign);
  await expect(thumbnail.locator('img')).toHaveAttribute('src', '/covers/m_cover_image_1.png');
  await expect(block(page).locator('.bookmark-title')).not.toHaveText('Project plan');
  await page.evaluate(() =>
    document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url: 'https://example.com/article' } }))
  );
  await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
  await expect(thumbnail).toHaveAttribute('src', /design.png$/);
  expect(requests).toEqual([new URL('/fixtures/page-meta/' + id, integrationsURL).href]);
});

test('private page mention skips public lookup and Reload retries the same failed cover', async ({
  page,
  integrationsURL,
}) => {
  const href = new URL(pagePath, integrationsURL).href;
  const seed = {
    type: 'paragraph',
    data: {},
    children: [{ type: 'text', children: [{ text: 'Workspace brief', href, is_page_link: true }] }],
  };
  const publicRequests: string[] = [];
  const value = new URL('/fixtures/recovered-cover.png', integrationsURL).href;
  let attempts = 0;

  await page.route('**/api/link-preview?**', (route) => {
    publicRequests.push(route.request().url());
    return route.abort();
  });
  await page.route('**/fixtures/page-meta/' + id, (route) =>
    route.fulfill({ json: { cover: { type: 'custom', value } } })
  );
  await page.route(value, (route) =>
    ++attempts === 1
      ? route.fulfill({ status: 404 })
      : route.fulfill({ path: 'playwright/fixtures/images/design.png', contentType: 'image/png' })
  );
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(
    new URL(fixturePath + '?page-preview&seed=' + encodeURIComponent(JSON.stringify(seed)), integrationsURL).href
  );
  await page.locator('.href-link').hover();
  const actions = page.getByTestId('inline-link-actions');

  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Mention', exact: true }).click();
  const mention = page.locator('[data-mention-link]');

  await expect(mention).toHaveText('Workspace brief');
  await mention.hover();
  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Bookmark', exact: true }).click();
  await expect.poll(() => attempts).toBe(1);
  const image = block(page).locator('.bookmark-thumbnail img');

  await expect(image).toHaveAttribute('src', '/covers/m_cover_image_1.png');
  expect.soft(publicRequests).toEqual([]);
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(image).toHaveAttribute('src', value);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(block(page).locator('.bookmark-title')).toHaveText('Workspace brief');
});
