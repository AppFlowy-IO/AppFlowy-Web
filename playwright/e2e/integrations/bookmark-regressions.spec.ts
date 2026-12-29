import { readFileSync } from 'node:fs';

const fixtures: { name: string; data: string; flutterEditedData: string }[] = JSON.parse(
  readFileSync(new URL('../../fixtures/bookmark/cross-platform-blocks.json', import.meta.url), 'utf8')
);

import { test, expect, insert, block, more, snapshot, url, fixturePath } from '../../support/bookmark';
import { pasteBlockLinkAsMention } from '../../support/paste-as-mention';

for (const multiline of [false, true]) {
  test(`caption triple-click selects all text, multiline=${multiline}`, async ({ page }) => {
    await insert(page);
    await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
    const caption = block(page).locator('textarea:not([aria-hidden])');
    const text = multiline ? 'First caption line\nSecond caption line' : 'First caption line';
    const selection = () =>
      caption.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]);

    await caption.pressSequentially('First caption line');
    if (multiline) {
      await caption.press('Shift+Enter');
      await caption.pressSequentially('Second caption line');
    }

    await expect(caption).toHaveValue(text);
    await expect(snapshot(page)).toContainText('First caption line');
    await caption.click({ position: { x: 12, y: 18 } });
    await expect
      .poll(() => caption.evaluate((element: HTMLTextAreaElement) => element.selectionStart === element.selectionEnd))
      .toBe(true);
    await caption.dblclick({ position: { x: 12, y: 18 } });
    await expect
      .poll(() =>
        caption.evaluate((element: HTMLTextAreaElement) =>
          element.value.slice(element.selectionStart, element.selectionEnd)
        )
      )
      .toBe('First');
    await caption.click({ clickCount: 3, position: { x: 12, y: 18 } });
    await expect.poll(selection).toEqual([0, text.length]);
    await expect(caption).toBeFocused();
    await page.keyboard.type('Replaced caption');
    await expect(caption).toHaveValue('Replaced caption');
    await expect(snapshot(page)).toContainText('Replaced caption');
    await expect(block(page)).toHaveCount(1);
    await page.reload();
    await expect(caption).toHaveValue('Replaced caption');
    await page.getByRole('checkbox', { name: 'Read only' }).check();
    await caption.click({ clickCount: 3, position: { x: 12, y: 18 } });
    await expect.poll(selection).toEqual([0, 'Replaced caption'.length]);
    await page.keyboard.type('No edit');
    await expect(caption).toHaveValue('Replaced caption');
  });
}

test('clicking a caption dismisses an empty Ask AI panel and focuses the caption', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Bookmark caption', exact: true });

  await caption.pressSequentially('My caption');
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await expect(page.getByTestId('bookmark-assistant')).toBeVisible();
  await caption.click();
  await expect(page.getByTestId('bookmark-assistant')).toBeHidden();
  await expect(caption).toBeFocused();
});

test('caption keeps rapid typing while document updates are rendered', async ({ page }) => {
  const session = await page.context().newCDPSession(page);

  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Bookmark caption', exact: true });
  const text = 'First caption line, with rapidly typed words.';

  await expect(caption).toBeFocused();
  await page.keyboard.type(text);
  await expect(caption).toBeFocused();
  await expect(caption).toHaveValue(text);
  await expect(snapshot(page)).toContainText(text);
  await caption.press('ArrowLeft');
  await caption.press('ArrowLeft');
  await caption.pressSequentially('EDIT');
  await expect(caption).toHaveValue(`${text.slice(0, -2)}EDIT${text.slice(-2)}`);
  await expect
    .poll(() => caption.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]))
    .toEqual([text.length + 2, text.length + 2]);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.reload();
  await expect(caption).toHaveValue(`${text.slice(0, -2)}EDIT${text.slice(-2)}`);
});

test('losing edit access closes the action menu and releases its selection', async ({ page }) => {
  await insert(page);
  await more(page);
  await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'true');
  // Change the host permission while the modal is open, without an outside click
  // dismissing it first. This represents a remote access update.
  await page.locator('input[type="checkbox"]').evaluate((element: HTMLInputElement) => element.click());
  await expect(page.getByTestId('bookmark-menu')).toBeHidden();
  await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'false');
  await expect(block(page).getByRole('button', { name: 'Bookmark options' })).toHaveCount(0);
});

for (const empty of [true, false]) {
  test(`six-dot menu selection and submenu exit, empty=${empty}`, async ({ page }, info) => {
    await insert(page, empty ? '' : url);
    if (empty) await page.keyboard.press('Escape');
    await block(page).hover();
    await page.getByTestId('drag-block').click();
    const menu = page.getByTestId('bookmark-menu');

    await expect(menu).toHaveCSS('width', '240px');
    await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'true');
    const surface = block(page).locator('.bookmark-block > .relative');
    const selection = await surface.evaluate((element, isEmpty) => {
      const probe = document.createElement('span');

      probe.style.backgroundColor = isEmpty ? 'var(--fill-text-select)' : 'var(--fill-theme-select)';
      element.append(probe);
      const fill = getComputedStyle(probe).backgroundColor;
      const style = getComputedStyle(element, '::after');
      const result = {
        expected: fill,
        actual: style.backgroundColor,
        border: style.borderWidth,
        shadow: style.boxShadow,
      };

      probe.remove();
      return result;
    }, empty);

    expect(selection.actual).toBe(selection.expected);
    expect(selection.border).toBe('0px');
    expect(selection.shadow).toBe('none');
    await menu.getByRole('button', { name: 'Turn into', exact: true }).hover();
    await expect(page.getByTestId('bookmark-submenu')).toBeVisible();
    await menu.getByRole('button', { name: 'Delete', exact: true }).hover();
    await expect(page.getByTestId('bookmark-submenu')).toBeHidden();
    await page.screenshot({ path: info.outputPath(`six-dot-${empty}.png`) });
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'false');
    if (empty) {
      await block(page).getByRole('button', { name: 'Add a web bookmark', exact: true }).click();
      await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'false');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('bookmark-picker')).toBeHidden();
    }
  });
}

test('Ask AI empty dismisses; typed drafts survive Escape and outside click', async ({ page }) => {
  await insert(page);
  const open = async () => (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  const panel = page.getByTestId('bookmark-assistant');

  await open();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await open();
  await page.getByRole('button', { name: 'Undo', exact: true }).hover();
  await page.mouse.click(20, 20);
  await expect(panel).toBeHidden();
  await open();
  await panel.locator('textarea:not([aria-hidden])').pressSequentially('Explain this article');
  await page.keyboard.press('Escape');
  await page.mouse.click(20, 20);
  await expect(panel.locator('textarea:not([aria-hidden])')).toHaveValue('Explain this article');
});

test('late metadata cannot replace a newer URL and failed reload keeps the usable card', async ({ page }) => {
  await insert(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/api/link-preview?**', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('url');

    if (target === url) {
      await gate;
      await route.fulfill({ json: { title: 'Stale old article', description: '' } });
    } else await route.fulfill({ json: { title: 'New article', description: '' } });
  });
  const request = page.waitForRequest('**/api/link-preview?**');

  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await request;
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByTestId('bookmark-picker').getByRole('textbox').fill('https://example.com/new');
  await page.getByTestId('bookmark-picker').getByRole('button').click();
  await expect(block(page).locator('.bookmark-title')).toHaveText('New article');
  release();
  await page.route('**/api/link-preview?**', (route) => route.fulfill({ status: 503, body: '' }));
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(block(page).locator('.bookmark-title')).toHaveText('New article');
  await expect(snapshot(page)).toContainText('https://example.com/new');
});

test('an external bookmark without artwork keeps its globe and address after reload', async ({ page }) => {
  await page.route('**/api/link-preview?**', (route) => route.fulfill({ json: { title: 'Example article' } }));
  await insert(page);

  for (const reload of [false, true]) {
    if (reload) await page.reload();
    const card = block(page).locator('.bookmark-card');
    const thumbnail = card.locator('.bookmark-thumbnail');

    await expect(card.locator('.bookmark-title')).toHaveText('Example article');
    await expect(card.locator('.bookmark-url')).toHaveText(url);
    await expect(thumbnail).toHaveCSS('width', '160px');
    await expect(thumbnail.locator('svg')).toHaveCSS('width', '36px');
    await expect(thumbnail.locator('svg')).toHaveCSS('height', '36px');
  }
});

test('thumbnail and Figma card dimensions, broken thumbnail fallback, short viewport picker', async ({ page }, info) => {
  // Use a real image response without relying on a live website or Vite fallback routing.
  await page.route('**/bookmark-test.png', (route) =>
    route.fulfill({ path: 'playwright/fixtures/images/design.png', contentType: 'image/png' })
  );
  await page.route('**/api/link-preview?**', (route) =>
    route.fulfill({
      json: {
        title: 'Example article',
        description: 'Description',
        image: { url: 'https://example.com/bookmark-test.png' },
      },
    })
  );
  await insert(page);
  const image = block(page).locator('img.bookmark-thumbnail');

  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect(image).toHaveCSS('width', '160px');
  await expect(block(page).locator('.bookmark-card')).toHaveCSS('border-radius', '12px');
  await expect(block(page).locator('.bookmark-card')).toHaveCSS('height', '104px');
  await page.screenshot({ path: info.outputPath('bookmark-card.png') });
  await page.route('**/bookmark-test.png', (route) => route.fulfill({ status: 404, body: '' }));
  await page.reload();
  await expect(image).toHaveCount(0);
  const placeholder = block(page).locator('span.bookmark-thumbnail');

  await expect(placeholder).toHaveCSS('width', '160px');
  await expect(placeholder.locator('svg')).toBeVisible();
  await expect(block(page).locator('.bookmark-url')).toHaveText(url);
  await page.setViewportSize({ width: 640, height: 320 });
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const picker = page.getByTestId('bookmark-picker');

  await expect(picker.getByRole('textbox')).toBeInViewport();
  await expect(picker.getByRole('button')).toBeInViewport();
});

test('failed clipboard write shows an error, never a success toast', async ({ page }) => {
  await insert(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new Error('Denied')),
    });
    document.execCommand = () => false;
  });
  await (await more(page)).getByRole('button', { name: 'Copy link to original', exact: true }).click();
  await expect(page.getByText('Unable to complete this action. Please try again.', { exact: true })).toBeVisible();
  await expect(page.getByText('Copied to clipboard', { exact: true })).toHaveCount(0);
});

for (const fixture of fixtures.flatMap((item) => [
  item,
  { name: `${item.name} edited in Flutter`, data: item.flutterEditedData },
])) {
  test(`Flutter reader round trip: ${fixture.name}`, async ({ page, integrationsURL }) => {
    const data = JSON.parse(fixture.data);
    const seed = { type: 'link_preview', data, children: [{ type: 'text', children: [{ text: '' }] }] };

    await page.evaluate(() => localStorage.removeItem('image-fixture'));
    await page.goto(
      new URL(`${fixturePath}?block-type=link_preview&seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL)
        .href
    );
    await expect(block(page)).toBeVisible();
    await expect(snapshot(page)).toContainText(JSON.stringify(data));
    await page.reload();
    await expect(snapshot(page)).toContainText(JSON.stringify(data));
    if (data.caption) await expect(block(page).locator('textarea:not([aria-hidden])')).toHaveValue(data.caption);
    if (data.url) await expect(block(page).locator('.bookmark-title')).toHaveText(data.link_name || 'Example article');
  });
}

for (const trigger of ['six-dot', 'three-dot'] as const) {
  test(`${trigger} menu preserves Figma icon slots and Reload artwork padding`, async ({ page }, info) => {
    await insert(page);
    const openMenu = async () => {
      if (trigger === 'six-dot') {
        await block(page).hover();
        await page.getByTestId('drag-block').click();
      } else await more(page);
    };

    await openMenu();
    const menu = page.getByTestId('bookmark-menu');
    const slots = menu.locator('button > [aria-hidden="true"]');

    await expect(menu.getByRole('button', { name: 'Open in browser' })).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'Comment' })).toBeDisabled();
    for (const slot of await slots.all()) {
      await expect(slot).toHaveCSS('width', '20px');
      await expect(slot).toHaveCSS('height', '20px');
    }

    const reload = menu.getByRole('button', { name: 'Reload', exact: true }).locator('.bookmark-menu-icon');
    const artwork = await reload.evaluate(async (element) => {
      const style = getComputedStyle(element);
      const source = style.maskImage.slice(5, -2);
      const svg = new DOMParser().parseFromString(await (await fetch(source)).text(), 'image/svg+xml').documentElement;

      return {
        width: svg.getAttribute('width'),
        height: svg.getAttribute('height'),
        viewBox: svg.getAttribute('viewBox'),
        maskSize: style.maskSize,
      };
    });

    expect(artwork).toEqual({ width: '20', height: '20', viewBox: '0 0 20 20', maskSize: 'auto' });
    await menu.getByRole('button', { name: 'Reload', exact: true }).hover();
    await menu.screenshot({ path: info.outputPath(`${trigger}-menu-icons.png`) });

    const add = menu.getByRole('button', { name: 'Add caption', exact: true });
    const addMask = await add.locator('.pdf-menu-icon').evaluate((element) => getComputedStyle(element).maskImage);

    await add.click();
    const caption = block(page).getByRole('textbox', { name: 'Bookmark caption', exact: true });

    await expect(caption).toHaveValue('');
    await openMenu();
    const remove = menu.getByRole('button', { name: 'Remove caption', exact: true });
    const removeIcon = remove.locator('.bookmark-menu-icon');

    await expect(removeIcon).toHaveCSS('width', '20px');
    await expect(removeIcon).toHaveCSS('height', '20px');
    const removeMask = await removeIcon.evaluate((element) => getComputedStyle(element).maskImage);

    expect(removeMask).not.toBe('none');
    expect(removeMask).not.toBe(addMask);
    await remove.hover();
    const colors = await removeIcon.evaluate((element) => {
      const style = getComputedStyle(element);

      return { icon: style.backgroundColor, text: style.color };
    });

    expect(colors.icon).toBe(colors.text);
    await menu.screenshot({ path: info.outputPath(`${trigger}-remove-caption.png`) });
    await remove.click();
    await expect(caption).toHaveCount(0);
    await openMenu();
    await expect(add.locator('.pdf-menu-icon')).toHaveCSS('mask-image', addMask);
  });
}

test('copied bookmark mention visibly highlights the destination and then clears', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await insert(page);
  // Fixture-only options are not part of a real application page link.
  await page.evaluate(() => history.replaceState(null, '', location.pathname));
  await (await more(page)).getByRole('button', { name: 'Copy link to block', exact: true }).click();
  const editor = page.getByTestId('editor-content');
  const bounds = (await editor.boundingBox())!;

  await editor.click({ position: { x: 20, y: bounds.height - 200 } });
  await editor.locator('[data-block-type="paragraph"]').last().click();
  await pasteBlockLinkAsMention(page);
  const mention = page.getByTestId('editor-content').locator('.mention-inline');

  await expect(mention).toContainText('example.com/article');
  await mention.click();
  await expect(block(page)).toHaveClass(/highlight-block/);
  const surface = block(page).locator('.bookmark-block > .relative');
  const fill = await surface.evaluate((element) => {
    const probe = document.createElement('span');

    probe.style.backgroundColor = 'var(--fill-theme-select)';
    element.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    const overlay = getComputedStyle(element, '::after');
    const actual = { color: overlay.backgroundColor, border: overlay.borderWidth, pointerEvents: overlay.pointerEvents };

    probe.remove();
    return { expected, ...actual };
  });

  expect(fill.color).toBe(fill.expected);
  expect(fill.border).toBe('0px');
  expect(fill.pointerEvents).toBe('none');
  await block(page).screenshot({ path: info.outputPath('bookmark-navigation-highlight.png') });
  await expect(block(page)).not.toHaveClass(/highlight-block/);
  await expect.poll(() => surface.evaluate((element) => getComputedStyle(element, '::after').content)).toBe('none');
  await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'false');
});

test('Ask AI submits the current bookmark title and description after a reload while drafting', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  const assistant = page.getByTestId('bookmark-assistant');
  const input = assistant.getByRole('textbox', { name: 'Ask AI', exact: true });

  await input.pressSequentially('Explain this article');
  await page.route('**/api/link-preview?**', (route) =>
    route.fulfill({ json: { title: 'Updated article', description: 'Newly published details' } })
  );
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(block(page).locator('.bookmark-description')).toHaveText('Newly published details');
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('test-image-update', { detail: { link_name: 'Team reading' } }));
  });
  await expect(block(page).locator('.bookmark-title')).toHaveText('Team reading');
  await expect(input).toHaveValue('Explain this article');
  const endpoint = '**/api/ai/*/v2/complete/stream';

  await page.route(endpoint, (route) => route.fulfill({ json: { '1': 'Article summary' } }));
  const request = page.waitForRequest(endpoint);

  await input.press('Enter');
  const prompt = (await request).postDataJSON().text;

  expect(prompt).toContain('Explain this article');
  expect(prompt).toContain('Team reading');
  expect(prompt).toContain('Newly published details');
  expect(prompt).toContain(url);
  await expect(assistant).toContainText('Article summary');
});

test('disabling server AI closes a drafted bookmark assistant until explicitly opened again', async ({ page }) => {
  const target = new URL(page.url());

  target.searchParams.set('ai-setting', '1');
  await page.goto(target.href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
  await insert(page);
  const assistant = page.getByTestId('bookmark-assistant');

  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await assistant.getByRole('textbox').pressSequentially('Explain this bookmark');
  await page.getByRole('checkbox', { name: 'AI enabled' }).uncheck();
  await expect(assistant).toHaveCount(0);
  const menu = await more(page);

  await expect(menu.getByRole('button', { name: 'Ask AI', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('checkbox', { name: 'AI enabled' }).check();
  await expect(assistant).toHaveCount(0);
  const models = page.waitForResponse('**/api/ai/*/model/list');

  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await expect(assistant.getByRole('textbox')).toBeFocused();
  expect((await models).ok()).toBe(true);
});
