import { block, expect, more, snapshot, test, url } from '../../support/bookmark';

import type { Page } from '@playwright/test';


async function paste(page: Page, value = url) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate((source) => navigator.clipboard.writeText(source), value);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByTestId('paste-as-panel')).toBeVisible();
}

const editor = (page: Page) => page.getByTestId('editor-content');

// Flutter document_copy_and_paste_test.dart: normal and YouTube URLs should
// stay bookmarks when explicitly chosen, even if Embed would specialize.
for (const source of ['https://appflowy.io', 'https://www.youtube.com/watch?v=ARic_UXOYDQ']) {
  test(`Flutter clipboard: bookmark back to URL for ${new URL(source).hostname}`, async ({ page }) => {
    await editor(page).click();
    await paste(page, source);
    await page.getByTestId('paste-as-bookmark').click();
    await expect(block(page).locator('.bookmark-url')).toHaveText(source);
    await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
    await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'URL', exact: true }).click();
    await expect(editor(page).locator('.href-link')).toHaveText(source);
    await expect(snapshot(page)).toContainText(`"href":"${source}"`);
    await page.reload();
    await expect(editor(page).locator('.href-link')).toHaveText(source);
  });
}

test('Flutter clipboard: undo the bookmark conversion restores the linked URL', async ({ page }) => {
  await editor(page).click();
  await paste(page, 'https://appflowy.io');
  await page.getByTestId('paste-as-bookmark').click();
  await expect(block(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page).locator('.href-link')).toHaveText('https://appflowy.io');
  await expect(snapshot(page)).toContainText('"href":"https://appflowy.io"');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(block(page)).toBeVisible();
});

test('the Paste as menu follows Figma order, supports arrows and keeps both sides of the caret', async ({
  page,
}, info) => {
  await editor(page).click();
  await page.keyboard.type('BeforeAfter');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await paste(page);
  const panel = page.getByTestId('paste-as-panel');

  await expect(panel.getByRole('button')).toHaveText(['URL', 'Mention', 'Bookmark', 'Embed']);
  await expect(page.getByTestId('paste-as-url')).toHaveCSS('height', '32px');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await expect(panel.locator('.MuiPopover-paper')).toHaveCSS('opacity', '1');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('paste-as.png') });
  await expect(page.getByTestId('paste-as-url')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('paste-as-bookmark')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Enter');
  await expect(block(page)).toBeVisible();
  await expect(editor(page).locator('[data-block-type="paragraph"]').first()).toHaveText('Before');
  await expect(editor(page).locator('[data-block-type="paragraph"]').last()).toHaveText('After');
  await page.reload();
  await expect(block(page).locator('.bookmark-url')).toHaveText(url);
});

test('link editing keeps drafts private until Apply and survives reload', async ({ page }) => {
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-url').click();
  const link = editor(page).locator('.href-link');
  const edit = async () => {
    await link.hover();
    await page.getByRole('button', { name: 'Edit link', exact: true }).click();
    return page.getByRole('dialog', { name: 'Edit link' });
  };

  const modal = await edit();

  const name = modal.getByLabel('Link Name');
  const expectNameCaret = async (value: string) => {
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(value);
    await expect(name).toHaveJSProperty('selectionStart', value.length);
    await expect(name).toHaveJSProperty('selectionEnd', value.length);
  };

  await expectNameCaret(url);
  const address = modal.getByLabel('Page or URL');

  await address.hover();
  await expect(page.getByRole('tooltip')).toHaveText(url);
  await expectNameCaret(url);
  await page.keyboard.type(' draft');
  await expect(name).toHaveValue(url + ' draft');
  await expect(modal.getByLabel('Page or URL')).toHaveValue(url);
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(link).toHaveText(url);
  await edit();
  await modal.getByLabel('Page or URL').fill('javascript:alert(1)');
  await expect(modal.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await address.fill('https://example.com/updated');
  await name.hover();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await address.hover();
  await expect(page.getByRole('tooltip')).toHaveText('https://example.com/updated');
  await modal.getByLabel('Link Name').fill('Updated');
  await modal.getByRole('button', { name: 'Apply' }).click();
  await expect(link).toHaveText('Updated');
  await expect(snapshot(page)).toContainText('"href":"https://example.com/updated"');
  await page.reload();
  await expect(link).toHaveText('Updated');
  await edit();
  await expectNameCaret('Updated');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('!');
  await expect(name).toHaveValue('Update!d');
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(link).toHaveText('Updated');
});

test('Web Embed persists resize and alignment and hides editing controls in read-only mode', async ({ page }, info) => {
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-embed').click();
  const card = page.getByTestId('web-embed');

  await expect(card).toHaveCSS('height', '400px');
  await card.hover();
  const right = card.getByRole('button', { name: 'Resize right' });

  await right.press('ArrowLeft');
  await right.press('ArrowLeft');
  await expect(right).toBeFocused();
  const bottom = card.getByRole('button', { name: 'Resize bottom' });

  await bottom.hover();
  const rect = await bottom.boundingBox();

  await page.mouse.down();
  await page.mouse.move(rect!.x + 30, rect!.y + 43, { steps: 6 });
  await page.mouse.up();
  await expect(card).toHaveCSS('height', '440px');
  await (await more(page)).getByRole('button', { name: 'Align', exact: true }).hover();
  await page.getByTestId('bookmark-submenu').getByRole('menuitem', { name: /right/i }).click();
  await expect(snapshot(page)).toContainText('"align":"right"');
  const saved = await snapshot(page).textContent();

  await page.reload();
  await expect(snapshot(page)).toHaveText(saved!);
  await expect(card).toHaveCSS('height', '440px');
  await card.hover();
  await page.screenshot({ path: info.outputPath('web-embed.png') });
  await page.getByRole('checkbox', { name: 'Read only' }).check();
  await expect(right).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Bookmark options' })).toHaveCount(0);
});

test('Web Embed retries metadata, opens fullscreen, copies the original and replaces the source', async ({ page }) => {
  let requests = 0;

  await page.route('**/api/link-preview?**', async (route) => {
    if (++requests === 1) return route.fulfill({ json: { title: 'No preview' } });
    return route.fallback();
  });
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-embed').click();
  const card = page.getByTestId('web-embed');

  const failure = card.getByRole('alert');
  const retry = failure.getByRole('button', { name: 'Try again' });

  await expect(failure.locator('a')).toHaveText(url);
  await expect(failure.locator('a')).toHaveAttribute('href', url);
  await expect(failure.locator('img')).toHaveCSS('height', '64px');
  await expect(retry).toHaveCSS('height', '32px');
  await expect(card.locator('.bookmark-url')).toHaveCount(0);
  await expect(card).toHaveCSS('height', '400px');
  await retry.click();
  await expect(failure).toHaveCount(0);
  await expect(card.locator('.bookmark-title')).toHaveText('Example article');
  await card.hover();
  const full = (await more(page)).getByRole('button', { name: 'Full screen' });

  await full.click();
  await expect(page.locator(':fullscreen')).toHaveAttribute('data-testid', 'web-embed');
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator(':fullscreen')).toHaveCount(0);
  expect(requests).toBe(2);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await card.getByRole('button', { name: 'Copy link to original' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const picker = page.getByTestId('bookmark-picker');

  await expect(picker.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('https://example.org/new');
  await picker.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(card.locator('.bookmark-url')).toHaveText('https://example.org/new');
  await page.reload();
  await expect(card.locator('.bookmark-url')).toHaveText('https://example.org/new');
});

for (const format of ['bookmark', 'embed']) {
  test(`replacing a named ${format} preserves the block, caption and layout`, async ({ page }) => {
    await editor(page).click();
    await paste(page);
    await page.getByTestId('paste-as-' + format).click();
    const card = block(page);
    const id = await card.getAttribute('data-block-id');
    const caption = card.locator('textarea:not([aria-hidden])');

    expect(id).toBeTruthy();
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-image-update', {
      detail: {
        link_name: 'Saved name', is_page_link: true, caption: 'Notes',
        align: 'right', width_factor: 0.75, height_factor: 1.1,
      },
    })));
    await expect(card.locator('.bookmark-title')).toHaveText('Saved name');
    await expect(caption).toHaveValue('Notes');
    await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    const input = page.getByTestId('bookmark-picker').getByRole('textbox');

    await input.pressSequentially('https://example.org/new');
    await input.press('Enter');
    await expect(card.locator('.bookmark-url')).toHaveText('https://example.org/new');
    await expect(card).toHaveAttribute('data-block-id', id!);
    await page.reload();
    await expect(card.locator('.bookmark-url')).toHaveText('https://example.org/new');
    await expect(caption).toHaveValue('Notes');
    await expect(snapshot(page)).not.toContainText('link_name');
    await expect(snapshot(page)).not.toContainText('is_page_link');
    await expect(snapshot(page)).toContainText('"width_factor":0.75');
    await expect(snapshot(page)).toContainText('"height_factor":1.1');
    await expect(snapshot(page)).toContainText('"align":"right"');
  });
}

test('Escape keeps the pasted URL and undoing a mention restores the URL', async ({ page }) => {
  await editor(page).click();
  await paste(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('paste-as-panel')).toBeHidden();
  await expect(editor(page).locator('.href-link')).toHaveText(url);
  await page.keyboard.press('Enter');
  await paste(page, 'https://example.org/other');
  await page.getByTestId('paste-as-mention').click();
  await expect(editor(page).locator('[data-mention-link]')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page).locator('.href-link')).toHaveText([url, 'https://example.org/other']);
});

test('video mentions show a linked thumbnail and an accessible conversion menu', async ({ page }) => {
  const source = 'https://www.youtube.com/watch?v=ARic_UXOYDQ';

  await editor(page).click();
  await paste(page, source);
  await page.getByTestId('paste-as-mention').click();
  const mention = editor(page).locator('[data-mention-link]');

  await expect(mention).toHaveText('Example article');
  await mention.hover();
  const popup = page.getByRole('dialog', { name: source });

  await expect(popup.locator('a')).toHaveAttribute('href', source);
  await popup.locator('summary').click();
  await expect(popup.getByRole('button', { name: 'URL', exact: true })).toBeInViewport();
  await popup.getByRole('button', { name: 'Remove link' }).click();
  await expect(mention).toHaveCount(0);
  await expect(editor(page)).toHaveText(source);
});

test('URL hover matches Flutter toolbar geometry and shows all five tooltips', async ({ page }, info) => {
  const source = 'https://www.shigakogen.jp/ichinose/room/';

  await editor(page).click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await paste(page, source);
  await page.getByTestId('paste-as-url').click();
  const link = editor(page).locator('.href-link');

  await link.hover();
  const popup = page.getByRole('dialog', { name: source });

  await expect(popup).toHaveCSS('opacity', '1');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await expect(popup).toHaveCSS('width', '320px');
  await expect(popup).toHaveCSS('height', '48px');
  const bounds = await popup.boundingBox();

  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual((await link.boundingBox())!.y + 1);
  await popup.getByText(source, { exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText(source);
  for (const [index, label] of ['Copy link', 'Edit link', 'Convert to', 'Remove link'].entries()) {
    const control = popup.locator(`[aria-label="${label}"]`);

    await control.hover();
    await expect(page.getByRole('tooltip')).toHaveText(label);
    await expect(control).toHaveCSS('width', '36px');
    await expect(control).toHaveCSS('height', '32px');
    expect((await control.boundingBox())!.x - bounds!.x).toBeCloseTo(168 + 36 * index, 0);
    const icon = control.locator('svg, span[aria-hidden]').first();

    await expect(icon).toHaveCSS('width', '20px');
    await expect(icon).toHaveCSS('height', '20px');
    if (!index) await page.screenshot({ path: info.outputPath('copy-link.png'), animations: 'disabled' });
  }

  await page.mouse.move(1, 1);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(popup).toBeHidden();
});

test('a permission change discards link editing instead of reopening it when write access returns', async ({ page }) => {
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-url').click();
  const link = editor(page).locator('.href-link');

  await link.hover();
  await page.getByRole('button', { name: 'Edit link', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Edit link' });

  await modal.getByLabel('Link Name').pressSequentially(' unsaved');
  const toggle = page.getByLabel('Read only', { exact: true });

  await toggle.evaluate((input: HTMLInputElement) => input.click());
  await expect(modal).toBeHidden();
  await toggle.evaluate((input: HTMLInputElement) => input.click());
  await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
  await expect(modal).toBeHidden();
  await expect(link).toHaveText(url);
  await expect(snapshot(page)).not.toContainText('unsaved');
});

for (const method of ['paste', 'escape', 'outside click', 'hover', 'embed']) {
  test(`row page via ${method} resolves a new database tab before catalog refresh`, async ({ page }) => {
    const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
    const link = new URL(`/app/${id(1)}/${id(6)}?v=${id(5)}&r=${id(4)}`, page.url()).href;

    await page.route('**/api/workspace/*/database?*', route =>
      route.fulfill({ json: { code: 0, data: { databases: [], has_more: false } } }));
    await page.route('**/fixtures/page-meta/*', route =>
      route.fulfill({ json: {
        layout: 1,
        name: 'Projects',
        is_database_container: route.request().url().endsWith(id(6)),
        database_id: id(3),
        parent_view_id: route.request().url().endsWith(id(6)) ? id(1) : id(6),
      } }));
    await page.goto(page.url() + '&page-preview&row-link');
    await editor(page).click();
    await page.keyboard.type('Review ');
    await paste(page, link);
    await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
    if (method === 'paste') {
      await page.getByTestId('paste-as-mention').click();
    } else if (method === 'escape') {
      await page.keyboard.press('Escape');
    } else if (method === 'outside click') {
      await page.mouse.click(5, 5);
    } else if (method === 'embed') {
      await page.getByTestId('paste-as-embed').click();
      await expect(block(page).locator('.bookmark-title')).toHaveText('Launch plan');
      await convertEmbedToMention(page);
    } else {
      await page.getByTestId('paste-as-url').click();
      await page.locator('.href-link').hover();
      const actions = page.getByTestId('inline-link-actions');

      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      const tab = '**/fixtures/page-meta/' + id(5);

      await page.route(tab, async route => {
        await pending;
        await route.fallback();
      });
      const lookup = page.waitForRequest(tab);

      try {
        await actions.locator('summary').click();
        await actions.getByRole('button', { name: 'Mention', exact: true }).click();
        await lookup;
        await page.mouse.move(2, 2);
        await expect(actions).toHaveCount(0);
      } finally {
        release();
      }
    }

    const mention = page.locator(`[data-mention-id="${id(4)}"]`);

    await expect(mention).toHaveText('Launch plan');
    await expect(snapshot(page)).toContainText(id(5));
    await expect(snapshot(page)).not.toContainText('"href"');
    await page.reload();
    await expect(mention).toHaveText('Launch plan');
    await expect(editor(page)).toContainText('Review ');
    await mention.click();
    await expect(page.getByTestId('image-opened-page')).toHaveText(`${id(5)}:${id(4)}`);
  });
}

for (const format of ['bookmark', 'embed']) {
  test(`pasting an internal link as ${format} replaces only the selected text`, async ({ page }) => {
    const id = '00000000-0000-4000-8000-000000000003';
    const link = new URL('/app/00000000-0000-4000-8000-000000000001/' + id, page.url()).href;

    await page.route('**/fixtures/page-meta/' + id, route => route.fulfill({ json: { name: 'Project plan' } }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await page.keyboard.type('Left Original Right');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowLeft');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('Original');
    await paste(page, link);
    await page.getByTestId('paste-as-' + format).click();
    const verify = async () => {
      await expect(block(page).locator('.bookmark-title')).toHaveText('Project plan');
      await expect(editor(page).locator('[data-block-type="paragraph"]')).toHaveText(['Left', 'Right']);
      await expect(snapshot(page)).not.toContainText('Original');
      await expect(snapshot(page)).toContainText(link);
    };

    await verify();
    await page.reload();
    await verify();
  });
}

for (const choice of ['mention', 'url', 'bookmark', 'embed', 'escape']) {
  test(`internal page paste defaults to Mention and supports ${choice}`, async ({ page }, info) => {
    const id = '00000000-0000-4000-8000-000000000003';
    const link = new URL('/app/00000000-0000-4000-8000-000000000001/' + id, page.url()).href;
    const mention = page.locator(`[data-mention-id="${id}"]`);

    await page.route('**/fixtures/page-meta/' + id, route => route.fulfill({ json: { name: 'Project plan' } }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await page.keyboard.type('Before  after');
    await page.keyboard.press('End');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    await paste(page, link);
    await expect(page.getByTestId('paste-as-panel').getByRole('button')).toHaveText(['Mention', 'URL', 'Bookmark', 'Embed']);
    await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
    if (choice === 'mention') {
      const menu = page.getByTestId('paste-as-panel').locator('.MuiPopover-paper');

      await expect(menu).toHaveCSS('opacity', '1');
      await menu.screenshot({ path: info.outputPath('internal-page-menu.png') });
      await page.keyboard.press('Enter');
    } else if (choice === 'escape') await page.keyboard.press('Escape');
    else await page.getByTestId('paste-as-' + choice).click();
    await expect(page.getByTestId('paste-as-panel')).toBeHidden();

    const verify = async () => {
      await expect(editor(page)).toContainText('Before');
      await expect(editor(page)).toContainText('after');
      if (choice === 'mention' || choice === 'escape') {
        await expect(mention).toContainText('Project plan');
      } else {
        await expect(mention).toHaveCount(0);
        await expect(snapshot(page)).toContainText(link);
        if (choice === 'url') await expect(page.locator('.href-link')).toHaveText(link);
        else {
          await expect(block(page).locator('.bookmark-title')).toHaveText('Project plan');
          await expect(snapshot(page)).toContainText(`"preview_type":"${choice}"`);
        }
      }
    };

    await verify();
    await page.reload();
    await verify();
  });
}

for (const method of ['escape', 'outside click', 'url', 'unverified']) {
  test(`tab paste keeps the correct target after ${method}`, async ({ page }) => {
    const parent = '00000000-0000-4000-8000-000000000003';
    const tab = '00000000-0000-4000-8000-000000000004';
    const link = new URL(`/app/00000000-0000-4000-8000-000000000001/${parent}?v=${tab}`, page.url()).href;

    await page.route('**/fixtures/page-meta/*', route => route.fulfill({
      json: { name: 'Board', parent_view_id: method === 'unverified' ? 'different-page' : parent },
    }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await paste(page, link);
    await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
    if (method === 'url') await page.getByTestId('paste-as-url').click();
    else if (method === 'outside click') await page.mouse.click(5, 5);
    else await page.keyboard.press('Escape');
    await expect(page.getByTestId('paste-as-panel')).toBeHidden();
    const verify = async () => {
      if (method === 'url' || method === 'unverified') {
        await expect(editor(page).locator('.href-link')).toHaveText(link);
        await expect(snapshot(page)).toContainText(`"href":"${link}"`);
      } else {
        await expect(editor(page).locator(`[data-mention-id="${tab}"]`)).toContainText('Board');
        await expect(snapshot(page)).not.toContainText('"href"');
      }
    };

    await verify();
    await page.reload();
    await verify();
  });
}

for (const target of ['block', 'tab']) {
  test(`internal page paste in an empty paragraph preserves the ${target} target`, async ({ page }) => {
    const parent = '00000000-0000-4000-8000-000000000003';
    const tab = '00000000-0000-4000-8000-000000000004';
    const query = target === 'tab' ? 'v=' + tab : 'blockId=linked-block';
    const link = new URL('/app/00000000-0000-4000-8000-000000000001/' + parent + '?' + query, page.url()).href;

    await page.route('**/fixtures/page-meta/*', route => route.fulfill({ json: { name: 'Project plan', parent_view_id: parent } }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await paste(page, link);
    await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Enter');
    await expect(page.locator(`[data-mention-id="${target === 'tab' ? tab : parent}"]`)).toContainText('Project plan');
    if (target === 'block') await expect(snapshot(page)).toContainText('linked-block');
  });
}

for (const format of ['bookmark', 'embed']) {
  test(`pasted ${format} uses the row cover and falls back when it breaks`, async ({ page }) => {
    const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
    const link = new URL(`/app/${id(1)}/${id(6)}?v=${id(5)}&r=${id(4)}`, page.url()).href;
    const target = new URL(page.url() + '&page-preview&row-link');
    const cover = new URL('/fixtures/row-art.png', target).href;
    let broken = false;

    target.searchParams.set('row-cover', JSON.stringify({ cover_type: 1, data: cover, offset: 0.5 }));
    await page.route(cover, route => broken ? route.fulfill({ status: 404 }) : route.fulfill({
      path: 'public/covers/m_cover_image_2.png', contentType: 'image/png',
    }));
    await page.route('**/api/workspace/*/database?*', route =>
      route.fulfill({ json: { code: 0, data: { databases: [], has_more: false } } }));
    await page.route('**/fixtures/page-meta/*', route => {
      const container = route.request().url().endsWith(id(6));

      return route.fulfill({ json: {
        layout: 1, name: container ? 'Projects' : 'Grid', is_database_container: container,
        parent_view_id: container ? id(1) : id(6), database_id: id(3), cover: { type: 'built_in', value: '1' },
      } });
    });
    await page.goto(target.href);
    await editor(page).click();
    await paste(page, link);
    await page.getByTestId('paste-as-' + format).click();
    const image = block(page).locator(`.${format}-page-cover img`);

    await expect(image).toHaveAttribute('src', cover);
    await image.evaluate((img: HTMLImageElement) => img.decode());
    await expect(image).toHaveCSS('object-position', '50% 75%');
    const changeCover = (data: string, offset = 0) => page.evaluate(detail =>
      document.dispatchEvent(new CustomEvent('test-row-cover', { detail })), data ? { data, offset, cover_type: 2 } : null);

    await expect(page.locator('body')).toHaveAttribute('data-row-owners', '1');
    await changeCover('3');
    await expect(image).toHaveAttribute('src', '/covers/m_cover_image_3.png');
    await changeCover('3', -0.5);
    await expect(image).toHaveCSS('object-position', '50% 25%');
    await changeCover('');
    await expect(image).toHaveAttribute('src', `/covers/${format}s/default.png`);
    await changeCover('4');
    await expect(image).toHaveAttribute('src', '/covers/m_cover_image_4.png');
    await expect(snapshot(page)).not.toContainText('row-art.png');
    broken = true;
    const failed = page.waitForResponse(response => response.url() === cover && response.status() === 404);

    await page.reload();
    await failed;
    await expect(image).toHaveAttribute('src', `/covers/${format}s/default.png`);
    await expect(block(page).locator('.bookmark-title')).toHaveText('Launch plan');
  });
}

test('Embed hover exposes conversion choices and restores keyboard history', async ({ page }) => {
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-embed').click();
  const card = page.getByTestId('web-embed');
  const convert = card.getByRole('button', { name: 'Convert to' });
  const choices = page.getByRole('menuitem');

  await card.hover();
  const bounds = (await card.boundingBox())!;
  const toolbar = (await card.locator('.drive-toolbar').boundingBox())!;

  expect(toolbar).toMatchObject({ width: 100, height: 36 });
  expect(toolbar.y - bounds.y).toBe(8);
  expect(bounds.x + bounds.width - toolbar.x - toolbar.width).toBe(8);
  await convert.click();
  await expect(choices).toHaveText(['Convert to URL', 'Convert to Mention', 'Convert to Bookmark']);
  await page.keyboard.press('Escape');
  await expect(convert).toBeFocused();
  await convert.press('Enter');
  await choices.last().click();
  await expect(block(page).locator('.bookmark-url')).toHaveText(url);
  await expect(card).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(card).toBeVisible();
  await page.getByRole('checkbox', { name: 'Read only' }).check();
  await expect(convert).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Full screen' })).toHaveCount(1);
});

async function convertEmbedToMention(page: Page) {
  const embed = page.getByTestId('web-embed');

  await embed.hover();
  await embed.getByRole('button', { name: 'Convert to', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Convert to Mention', exact: true }).click();
}

for (const target of ['page', 'block', 'tab']) {
  test('Embed to Mention keeps the internal ' + target + ' target across history and reload', async ({ page }, info) => {
    const parent = '00000000-0000-4000-8000-000000000003';
    const tab = '00000000-0000-4000-8000-000000000004';
    const query = target === 'tab' ? '?v=' + tab : target === 'block' ? '?blockId=linked-block' : '';
    const link = new URL('/app/00000000-0000-4000-8000-000000000001/' + parent + query, page.url()).href;
    const pageId = target === 'tab' ? tab : parent;
    const mention = editor(page).locator('[data-mention-id="' + pageId + '"]');
    let title = 'Project plan';

    await page.route('**/fixtures/page-meta/*', route => route.fulfill({ json: { name: title, parent_view_id: parent } }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await paste(page, link);
    await page.getByTestId('paste-as-embed').click();
    const card = page.getByTestId('web-embed');

    await expect(card.locator('.bookmark-title')).toHaveText(title);
    if (target === 'page') await card.screenshot({ path: info.outputPath('page-embed.png') });
    if (target === 'tab') {
      await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
      await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Mention', exact: true }).click();
    } else {
      await convertEmbedToMention(page);
    }

    await expect(card).toHaveCount(0);
    await expect(snapshot(page)).toContainText('"page_id":"' + pageId + '"');
    await expect(mention).toContainText(title);
    if (target === 'page') await editor(page).screenshot({ path: info.outputPath('page-mention.png') });
    await expect(editor(page).locator('[data-mention-link]')).toHaveCount(0);
    if (target === 'block') await expect(snapshot(page)).toContainText('"block_id":"linked-block"');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(card).toBeVisible();
    await expect(snapshot(page)).toContainText(link);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(mention).toContainText(title);
    title = 'Renamed plan';
    await page.reload();
    await expect(mention).toContainText(title);
  });
}

test('Embed to Mention keeps a regular external URL as a link mention', async ({ page }) => {
  await editor(page).click();
  await paste(page);
  await page.getByTestId('paste-as-embed').click();
  await convertEmbedToMention(page);
  await expect(editor(page).locator('[data-mention-link]')).toHaveText('Example article');
  await expect(snapshot(page)).toContainText(url);
  await page.reload();
  await expect(editor(page).locator('[data-mention-link]')).toHaveText('Example article');
});

for (const via of ['page', 'tab']) {
  test('inline URL to Mention resolves an internal ' + via, async ({ page }) => {
    const parent = '00000000-0000-4000-8000-000000000003';
    const tab = '00000000-0000-4000-8000-000000000004';
    const query = via === 'tab' ? '?v=' + tab : '?blockId=linked-block';
    const link = new URL('/app/00000000-0000-4000-8000-000000000001/' + parent + query, page.url()).href;
    const pageId = via === 'tab' ? tab : parent;

    await page.route('**/fixtures/page-meta/*', route => route.fulfill({ json: { name: 'Plan', parent_view_id: parent } }));
    await page.goto(page.url() + '&page-preview');
    await editor(page).click();
    await paste(page, link);
    await page.getByTestId('paste-as-url').click();
    await page.locator('.href-link').hover();
    const actions = page.getByTestId('inline-link-actions');

    await actions.locator('summary').click();
    await actions.getByRole('button', { name: 'Mention', exact: true }).click();
    const mention = editor(page).locator('[data-mention-id="' + pageId + '"]');

    await expect(mention).toContainText('Plan');
    if (via === 'page') await expect(snapshot(page)).toContainText('"block_id":"linked-block"');
    await page.reload();
    await expect(mention).toContainText('Plan');
  });
}

test('a delayed Embed to Mention leaves typing in the following paragraph', async ({ page }) => {
  const parent = '00000000-0000-4000-8000-000000000003';
  const tab = '00000000-0000-4000-8000-000000000004';
  const url = new URL('/app/00000000-0000-4000-8000-000000000001/' + parent + '?v=' + tab, page.url()).href;
  const preview = new URL(page.url());

  preview.searchParams.set('page-preview', '');
  preview.searchParams.set('seed', JSON.stringify({
    type: 'link_preview', data: { url, preview_type: 'embed' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  }));
  await page.route('**/fixtures/page-meta/*', route => route.fulfill({ json: { name: 'Plan', parent_view_id: parent } }));
  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(preview.href);
  await expect(block(page).locator('.bookmark-title')).toHaveText('Plan');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const route = '**/fixtures/page-meta/' + tab;

  await page.route(route, async request => {
    await pending;
    await request.fallback();
  });
  const lookup = page.waitForRequest(route);
  const last = editor(page).locator('[data-block-type="paragraph"]').last();

  try {
    await convertEmbedToMention(page);
    await lookup;
    await last.click();
    await page.keyboard.type('Draft');
    await expect(last).toHaveText('Draft');
  } finally {
    release();
  }

  await expect(editor(page).locator('[data-mention-id="' + tab + '"]')).toContainText('Plan');
  await page.keyboard.type(' next');
  await expect(last).toHaveText('Draft next');
  await page.reload();
  await expect(last).toHaveText('Draft next');
});
