import type { Page } from '@playwright/test';

import { block, expect, more, snapshot, test, url } from '../../support/bookmark';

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

  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.locator('.bookmark-title')).toHaveText('Example article');
  await card.hover();
  const full = card.getByRole('button', { name: 'Full screen' });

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
