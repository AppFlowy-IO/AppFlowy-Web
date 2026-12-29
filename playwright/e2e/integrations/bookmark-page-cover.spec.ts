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
      await expect(image).toHaveAttribute('src', target === 'Bookmark' ? '/covers/bookmarks/default.png' : '/covers/embeds/default.png');
      cover = null;
      const noCover = page.waitForResponse('**/fixtures/page-meta/' + id);

      await page.reload();
      await noCover;
      await expect(block(page).locator('.bookmark-title')).toHaveText(target === 'Bookmark' ? label : 'Project plan');
      await expect(image).toHaveAttribute('src', target === 'Bookmark' ? '/covers/bookmarks/default.png' : '/covers/embeds/default.png');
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
  await expect(block(page).locator('.bookmark-card')).toHaveAttribute('href', foreign);
  await expect(block(page).locator('.bookmark-url, .bookmark-breadcrumb')).toHaveCount(0);
  await expect(block(page)).not.toContainText('http');
  await expect(thumbnail.locator('img')).toHaveAttribute('src', '/covers/bookmarks/default.png');
  await expect(block(page).locator('.bookmark-title')).not.toHaveText('Project plan');
  await page.evaluate(() =>
    document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url: 'https://example.com/article' } }))
  );
  await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
  await expect(thumbnail).toHaveAttribute('src', /design.png$/);
  expect(requests).toEqual([new URL('/fixtures/page-meta/' + id, integrationsURL).href]);
});

test('a private hyperlink converts to a native page mention without a public lookup', async ({ page, integrationsURL }) => {
  const href = new URL(pagePath, integrationsURL).href;
  const seed = {
    type: 'paragraph',
    data: {},
    children: [{ type: 'text', children: [{ text: 'Workspace brief', href, is_page_link: true }] }],
  };
  const publicRequests: string[] = [];

  await page.route('**/api/link-preview?**', (route) => {
    publicRequests.push(route.request().url());
    return route.abort();
  });
  await page.route('**/fixtures/page-meta/' + id, (route) => route.fulfill({ json: { name: 'Project plan' } }));
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(
    new URL(fixturePath + '?page-preview&seed=' + encodeURIComponent(JSON.stringify(seed)), integrationsURL).href
  );
  await page.locator('.href-link').hover();
  const actions = page.getByTestId('inline-link-actions');

  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Mention', exact: true }).click();
  const mention = page.locator(`[data-mention-id="${id}"]`);

  await expect(mention).toContainText('Project plan');
  await expect(snapshot(page)).toContainText(`"page_id":"${id}"`);
  await page.reload();
  await expect(mention).toContainText('Project plan');
  expect(publicRequests).toEqual([]);
});

test('a legacy private page mention skips public lookup and Reload retries its failed cover', async ({
  page,
  integrationsURL,
}) => {
  const url = new URL(pagePath, integrationsURL).href;
  const mentionData = { type: 'externalLink', url, is_page_link: true, link_name: 'Workspace brief' };
  const seed = {
    type: 'paragraph',
    data: {},
    children: [{ type: 'text', children: [{ text: '@', mention: mentionData }] }],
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
  const actions = page.getByTestId('inline-link-actions');
  const mention = page.locator('[data-mention-link]');

  await expect(mention).toHaveText('Workspace brief');
  await mention.hover();
  await actions.locator('summary').click();
  await actions.getByRole('button', { name: 'Bookmark', exact: true }).click();
  await expect.poll(() => attempts).toBe(1);
  const image = block(page).locator('.bookmark-thumbnail img');

  await expect(image).toHaveAttribute('src', '/covers/bookmarks/default.png');
  expect.soft(publicRequests).toEqual([]);
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(image).toHaveAttribute('src', value);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(block(page).locator('.bookmark-title')).toHaveText('Workspace brief');
});

test.describe('Internal bookmark layouts', () => {
  test.use({ deviceScaleFactor: 2 });

  const variants = [
    [0, 'default', 'Getting started'],
    [0, 'document', 'Product brief'],
    [1, 'grid', 'Research library'],
    [2, 'board', 'Sprint planning'],
    [3, 'calendar', 'Editorial calendar'],
    [5, 'chart', 'Weekly growth'],
    [6, 'list', 'Launch checklist'],
    [7, 'gallery', 'Design inspiration'],
    [8, 'feed', 'Team updates'],
    [9, 'form', 'Customer feedback'],
    [10, 'timeline', 'Release milestones'],
    [11, 'dashboard', 'Quarterly overview'],
    [4, 'chat', 'Research assistant'],
  ] as const;

  test('page covers and layout artwork follow the linked page and selected database tab', async ({
    page,
    integrationsURL,
  }, testInfo) => {
    const seed = {
      type: 'link_preview',
      data: { url: new URL(pagePath, integrationsURL).href, preview_type: 'bookmark' },
      children: [{ type: 'text', children: [{ text: '' }] }],
    };
    const tabId = '00000000-0000-4000-8000-000000000099';
    const requests: string[] = [];

    await page.route('**/api/link-preview?**', (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.route('**/fixtures/page-meta/**', (route) => {
      if (route.request().url().endsWith('/team')) return route.fulfill({ json: { name: 'Product', parent_view_id: 'space' } });
      if (route.request().url().endsWith('/space')) return route.fulfill({ json: { name: 'Knowledge Base', is_space: true } });
      if (route.request().url().endsWith(tabId)) {
        return route.fulfill({ json: { layout: 2, parent_view_id: id.slice(0, -2) + '05' } });
      }

      const index = Number(route.request().url().slice(-2)) - 3;
      const [layout, type, name] = variants[index];

      return route.fulfill({
        json: {
          name,
          layout,
          parent_view_id: 'team',
          cover: type === 'default' ? null : { type: 'built_in', value: '2' },
          is_database_container: type === 'grid',
        },
      });
    });
    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    const target = new URL(fixturePath + '?block-type=link_preview&page-preview&embed-path', integrationsURL);

    target.searchParams.set('seed', JSON.stringify(seed));
    await page.goto(target.href);
    const card = block(page).locator('.bookmark-card');
    const thumbnail = card.locator('.bookmark-thumbnail');
    const cover = thumbnail.locator('img');
    const artwork = thumbnail.locator('.bookmark-layout');
    const replace = (url: string) =>
      page.evaluate((url) => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url } })), url);

    let gridPath = '';

    for (const [index, [, type, name]] of variants.entries()) {
      const href = seed.data.url.slice(0, -2) + String(index + 3).padStart(2, '0');

      if (index) await replace(href);
      await expect(card.locator('.bookmark-title')).toHaveText(name);
      const trail = card.locator('.bookmark-breadcrumb');

      await expect(trail).toHaveText(new RegExp('^Design workspace / (Knowledge Base|[.]{3}) / Product / ' + name + '$'));
      await expect.poll(() => trail.evaluate(el => {
        const range = document.createRange();

        range.selectNodeContents(el.lastChild!);
        return range.getBoundingClientRect().width <= el.clientWidth;
      })).toBe(true);
      if (type === 'grid') gridPath = await trail.innerText();
      await expect(card.locator('.bookmark-description, .bookmark-url')).toHaveCount(0);
      await expect(card).not.toContainText('http');
      await expect(card).toHaveAttribute('href', href);
      await expect(card).toHaveCSS('height', '104px');
      await expect(thumbnail).toHaveCSS('width', '160px');
      const frame = (await card.boundingBox())!;

      expect((await card.locator('.bookmark-title').boundingBox())!.x - frame.x).toBe(180);
      expect((await trail.boundingBox())!.x - frame.x).toBe(180);
      await expect(thumbnail.locator('.bookmark-page-cover')).toHaveCSS('height', '48px');
      await expect(cover).toHaveAttribute('src', type === 'default' ? '/covers/bookmarks/default.png' : '/covers/m_cover_image_2.png');
      await cover.evaluate((image: HTMLImageElement) => image.decode());
      const pattern = ['chat', 'default'].includes(type) ? 'document' : type;

      await expect(artwork).toHaveCSS('background-image', new RegExp('/bookmarks/' + pattern + '[.]png'));
      await artwork.evaluate(async (element) => {
        const img = new Image();

        img.src = getComputedStyle(element).backgroundImage.slice(5, -2);
        await img.decode();
      });
      await expect(snapshot(page)).not.toContainText('/covers/');
      if (process.env.BOOKMARK_SCREENSHOTS) {
        const theme = testInfo.project.use.colorScheme;

        await card.screenshot({ path: process.env.BOOKMARK_SCREENSHOTS + '/' + theme + '/' + type + '.png' });
      }
    }

    await replace(seed.data.url.slice(0, -2) + '05?v=' + tabId);
    await expect(card.locator('.bookmark-title')).toHaveText('Research library');
    // A tab changes the illustration, while the parent database path keeps
    // the same width-dependent collapse as the original grid.
    const trail = card.locator('.bookmark-breadcrumb');

    await expect(trail).toHaveText(gridPath);
    await expect(trail.locator('[data-path]')).toHaveAttribute(
      'data-path',
      'Design workspace / Knowledge Base / Product / Research library'
    );
    await expect(artwork).toHaveCSS('background-image', /bookmarks\/board.png/);
    expect(requests).toEqual([]);
  });

  test('pasted internal embeds show the page cover, layout, brand and title', async ({ page, integrationsURL }, info) => {
    const href = (index: number) => new URL(pagePath.slice(0, -2) + String(index + 3).padStart(2, '0'), integrationsURL).href;
    const requests: string[] = [];

    await page.route('**/api/link-preview?**', route => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.route('**/fixtures/page-meta/**', route => {
      const path = route.request().url();

      if (path.endsWith('/space')) return route.fulfill({ json: { name: 'Knowledge Base', is_space: true } });
      if (path.endsWith('/team')) return route.fulfill({ json: { name: 'Product', parent_view_id: 'space' } });
      const [layout, type, name] = variants[Number(route.request().url().slice(-2)) - 3];

      return route.fulfill({ json: {
        name, layout, is_database_container: type === 'grid',
        parent_view_id: type === 'board' ? id.slice(0, -2) + '05' : 'team',
        cover: type === 'default' ? null : { type: 'built_in', value: '2' },
      } });
    });
    await page.goto(page.url() + '&page-preview&embed-path');
    await page.getByTestId('editor-content').click();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(url => navigator.clipboard.writeText(url), href(0));
    await page.keyboard.press('ControlOrMeta+v');
    await page.getByTestId('paste-as-embed').click();
    await expect(page.getByTestId('paste-as-panel')).toBeHidden();
    await page.mouse.move(0, 0);
    const card = page.getByTestId('web-embed');
    const artwork = card.locator('.embed-page-layout');
    const cover = card.locator('.embed-page-cover img');
    const replace = (url: string) =>
      page.evaluate(url => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url } })), url);

    await expect(card).toHaveCSS('width', '600px');
    await expect(card).toHaveCSS('height', '400px');
    await expect(card.locator('.embed-page-footer img')).toHaveCSS('width', '32px');
    const frame = (await card.boundingBox())!;
    const banner = (await cover.boundingBox())!;
    const brand = (await card.locator('.embed-page-footer img').boundingBox())!;

    expect(banner.height).toBeCloseTo(176.5, 0);
    expect(banner.width).toBeCloseTo(565, 0);
    expect((await artwork.boundingBox())!.y - frame.y).toBeCloseTo(212, 0);
    expect((await card.locator('.embed-page-footer').boundingBox())!.y - frame.y).toBe(334);
    expect(brand.x - frame.x).toBe(24);
    expect(brand.y - frame.y).toBe(351);
    for (const [index, [, type, name]] of variants.entries()) {
      if (index) await replace(href(index));
      const pattern = ['chat', 'default'].includes(type) ? 'document' : type === 'feed' ? 'list' : type;

      await expect(card.locator('.bookmark-title')).toHaveText(type === 'board' ? 'Research library' : name);
      const expectedTitle = type === 'board' ? 'Research library' : name;

      await expect(card.locator('.embed-page-breadcrumb')).toHaveText('Design workspace / Knowledge Base / Product / ' + expectedTitle);
      await expect(card.locator('.bookmark-url')).toHaveCount(0);
      await expect(card).not.toContainText('http');
      await expect(card.locator('.embed-page-footer')).toHaveAttribute('href', href(index));
      await expect(cover).toHaveAttribute('src', type === 'default' ? '/covers/embeds/default.png' : '/covers/m_cover_image_2.png');
      await expect(artwork).toHaveCSS('background-image', new RegExp('/embeds/' + pattern + '[.]png'));
      await artwork.evaluate(async element => {
        const image = new Image();

        image.src = getComputedStyle(element).backgroundImage.slice(5, -2);
        await image.decode();
      });
      await cover.evaluate((image: HTMLImageElement) => image.decode());
      if (process.env.EMBED_SCREENSHOTS) {
        await card.screenshot({ path: process.env.EMBED_SCREENSHOTS + '/' + info.project.use.colorScheme + '/' + type + '.png' });
      }
    }

    await replace(href(2) + '?v=' + id.slice(0, -2) + '06');
    await expect(card.locator('.bookmark-title')).toHaveText('Research library');
    await expect(artwork).toHaveCSS('background-image', /embeds\/board.png/);
    await card.getByRole('button', { name: 'Resize right' }).press('ArrowLeft');
    await expect.poll(async () => (await card.boundingBox())?.width).toBeLessThan(600);
    const width = (await card.boundingBox())!.width;

    await expect(snapshot(page)).not.toContainText('/covers/');
    await page.reload();
    await expect(artwork).toHaveCSS('background-image', /embeds\/board.png/);
    expect((await card.boundingBox())!.width).toBeCloseTo(width);
    const trail = card.locator('.embed-page-breadcrumb');
    const selected = href(2) + '?v=' + id.slice(0, -2) + '06';

    await expect(trail).toHaveText('Design workspace / Knowledge Base / Product / Research library');
    await expect(card.locator('.embed-page-footer')).toHaveAttribute('href', selected);
    await card.hover();
    await card.getByRole('button', { name: 'Copy link to original' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(selected);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-page-access', {
      detail: { viewId: 'team', allowed: false },
    })));
    await expect(trail).toHaveText('Design workspace / Research library');
    await replace(selected.replace('000000000001/', '000000000088/'));
    await expect(card.locator('.bookmark-title')).toHaveText('AppFlowy');
    await expect(trail).toHaveCount(0);
    await expect(card).not.toContainText('http');
    expect(requests).toEqual([]);
  });
});

test('bookmark titles follow untitled documents and the owning page of direct Grid and Board links', async ({
  page, integrationsURL,
}) => {
  const ownerId = id.slice(0, -1) + '9';
  const url = new URL(pagePath, integrationsURL).href;
  const seed = {
    type: 'link_preview',
    data: { url, preview_type: 'bookmark' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  };
  const target = new URL(fixturePath + '?block-type=link_preview&page-preview', integrationsURL);
  let ownerName = 'Release planning';

  target.searchParams.set('seed', JSON.stringify(seed));
  await page.route('**/fixtures/page-meta/**', route => {
    const viewId = route.request().url().split('/').pop();

    if (viewId === id) return route.fulfill({ json: { name: '', layout: 0 } });
    if (viewId === ownerId) return route.fulfill({ json: { name: ownerName, layout: 1, is_database_container: true } });
    const grid = viewId?.endsWith('4');

    return route.fulfill({ json: { name: grid ? 'Grid' : 'Board', layout: grid ? 1 : 2, parent_view_id: ownerId } });
  });
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(target.href);
  const title = block(page).locator('.bookmark-title');

  await expect(title).toHaveText('Untitled');
  for (const [suffix, layout] of [['4', 'Grid'], ['5', 'Board']]) {
    const href = url.slice(0, -1) + suffix;

    await page.evaluate(url => document.dispatchEvent(new CustomEvent('test-image-update', { detail: { url } })), href);
    await expect(block(page).locator('.bookmark-layout')).toHaveCSS('background-image', new RegExp('/bookmarks/' + layout.toLowerCase() + '[.]png'));
    await expect(title).toHaveText(ownerName);
    await expect(block(page).locator('.bookmark-card')).toHaveAttribute('href', href);
  }

  ownerName = 'Launch calendar';
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(title).toHaveText(ownerName);
  await page.reload();
  await expect(title).toHaveText(ownerName);
  await page.evaluate(viewId => document.dispatchEvent(new CustomEvent('test-page-access', { detail: { viewId, allowed: false } })), ownerId);
  await expect(title).toHaveText('Board');
});

test('bookmark path follows moves and renames, collapses in the middle and keeps the original URL', async ({ page, integrationsURL }) => {
  const href = new URL(pagePath, integrationsURL).href;
  const names = ['Design Tasks', 'Databases', 'Design', 'Teams', 'Knowledge Base'];
  const ids = [id, 'db', 'design', 'teams', 'space'];

  await page.route('**/fixtures/page-meta/**', route => {
    const index = ids.indexOf(route.request().url().split('/').pop()!);

    return route.fulfill({ json: { name: names[index], parent_view_id: ids[index + 1] } });
  });
  await page.goto(page.url() + '&page-preview&embed-path');
  await page.getByTestId('editor-content').click();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(url => navigator.clipboard.writeText(url), href);
  await page.keyboard.press('ControlOrMeta+v');
  await page.getByTestId('paste-as-bookmark').click();
  const card = block(page).locator('.bookmark-card');
  const trail = card.locator('.bookmark-breadcrumb');

  await expect(card).toHaveAttribute('href', href);
  await expect(trail).toHaveText('Design workspace / ... / Design / Databases / Design Tasks');
  await expect(trail).toHaveCSS('font-size', '12px');
  await expect(card).not.toContainText('http');
  await block(page).evaluate(el => { el.style.width = '920px'; el.style.maxWidth = 'none'; });
  await expect(trail).toHaveText('Design workspace / Knowledge Base / Teams / Design / Databases / Design Tasks');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-page-meta', {
    detail: { id: 'db', name: 'Projects', parent_view_id: 'space' },
  })));
  await expect(trail).toHaveText('Design workspace / Knowledge Base / Projects / Design Tasks');
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await (await more(page)).getByRole('button', { name: 'Copy link to original', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(href);
  await expect(snapshot(page)).not.toContainText('Knowledge Base');
});
