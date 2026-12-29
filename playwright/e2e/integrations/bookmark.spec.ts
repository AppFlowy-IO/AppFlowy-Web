import { checkCaptionExit } from '../../support/block-caption';
import { test, expect, insert, block, more, snapshot, url } from '../../support/bookmark';

test('slash insertion, focused picker, validation and keyboard submit', async ({ page }, info) => {
  await insert(page, '');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  const picker = page.getByTestId('bookmark-picker');
  const input = picker.getByRole('textbox');

  await expect(input).toBeFocused();
  await expect(picker.getByRole('button')).toBeDisabled();
  await input.pressSequentially('(https://example.com');
  await input.press('Enter');
  await expect(picker.getByRole('alert')).toHaveText('Enter a valid http or https link.');
  await input.fill(url);
  await input.press('Enter');
  await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
  await expect(snapshot(page)).toContainText(url);
  await page.reload();
  await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
});

test('replace selects the URL and keeps the new source after reload', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const input = page.getByTestId('bookmark-picker').getByRole('textbox');

  await expect(input).toBeFocused();
  await expect
    .poll(() => input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]))
    .toEqual([0, url.length]);
  await input.pressSequentially('https://example.com/replaced');
  await input.press('Enter');
  await expect(block(page).locator('.bookmark-url')).toHaveText('https://example.com/replaced');
  await page.reload();
  await expect(block(page).locator('.bookmark-url')).toHaveText('https://example.com/replaced');
});

test('confirming an unchanged replacement preserves the saved bookmark name and page-link flag', async ({ page }) => {
  await insert(page);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-image-update', {
    detail: { link_name: 'Quarterly plan', is_page_link: true },
  })));
  const title = block(page).locator('.bookmark-title');

  await expect(title).toHaveText('Quarterly plan');
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByTestId('bookmark-picker').getByRole('textbox').press('Enter');
  await expect(page.getByTestId('bookmark-picker')).toHaveCount(0);
  await page.reload();
  await expect(block(page).getByRole('link', { name: 'Quarterly plan' })).toBeVisible();
  await expect(snapshot(page)).toContainText('"is_page_link":true');

  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const input = page.getByTestId('bookmark-picker').getByRole('textbox');

  await input.pressSequentially('https://example.com/another');
  await input.press('Enter');
  await expect(title).toHaveText('Example article');
  await expect(snapshot(page)).not.toContainText('is_page_link');
});

test('an explicit reload does not bypass cached metadata on a later replacement', async ({ page }) => {
  await insert(page);
  const next = 'https://example.com/next';
  let requests = 0;

  await page.route('**/api/link-preview?**', (route) =>
    route.fulfill({ json: { title: `Fetch ${++requests}`, description: '' } })
  );
  const replace = async (value: string) => {
    await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    const input = page.getByTestId('bookmark-picker').getByRole('textbox');

    await input.fill(value);
    await input.press('Enter');
  };
  const title = block(page).locator('.bookmark-title');

  await replace(next);
  await expect(title).toHaveText('Fetch 1');
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(title).toHaveText('Fetch 2');
  await replace(url);
  await expect(title).toHaveText('Example article');
  expect(requests).toBe(2);
});

test('caption typing, middle insertion, external edits, undo and persistence', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Add caption' }).click();
  const input = block(page).locator('textarea:not([aria-hidden])');

  await expect(input).toBeFocused();
  await input.press('Enter');
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('');
  await input.click();
  await input.pressSequentially('abcdef');
  await input.press('ArrowLeft');
  await input.press('ArrowLeft');
  await input.pressSequentially(' XYZ ');
  await expect(input).toHaveValue('abcd XYZ ef');
  await input.press('End');
  await input.press('Shift+Enter');
  await input.pressSequentially('second line');
  await expect(snapshot(page)).toContainText('second line');
  await page.reload();
  await expect(input).toHaveValue('abcd XYZ ef\nsecond line');
  await page.getByRole('button', { name: 'Remote edit', exact: true }).click();
  await expect(input).toHaveValue('collaborator');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(input).toHaveValue('abcd XYZ ef\nsecond line');
});

test('menus close submenus on pointer exit, support keyboard and select the block', async ({ page }) => {
  await insert(page);
  const menu = await more(page);

  await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'true');
  await menu.getByRole('button', { name: 'Convert to', exact: true }).hover();
  await expect(page.getByTestId('bookmark-submenu')).toBeVisible();
  await menu.getByRole('button', { name: 'Duplicate', exact: true }).hover();
  await expect(page.getByTestId('bookmark-submenu')).toBeHidden();
  await menu.getByRole('button', { name: 'Convert to', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Embed', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu.getByRole('button', { name: 'Convert to', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(block(page).locator('.bookmark-block')).toHaveAttribute('data-selected', 'false');
});

test('duplicate, explicit reload and focus changes keep previews stable', async ({ page }) => {
  let requests = 0;

  page.on('request', (request) => {
    if (request.url().includes('/api/link-preview?')) requests++;
  });
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(block(page)).toHaveCount(2);
  await expect(block(page).nth(1).locator('.bookmark-title')).toHaveText('Example article');
  const initial = requests;

  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.screenshot();
  await expect.poll(() => requests).toBe(initial);
  await (await more(page)).getByRole('button', { name: 'Reload', exact: true }).click();
  await expect.poll(() => requests).toBe(initial + 1);
});

test('turn into page preserves content and undo restores bookmark', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Turn into', exact: true }).hover();
  await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Page', exact: true }).click();
  await expect(page.getByTestId('image-created-page')).toContainText(url);
  await expect(block(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(block(page).locator('.bookmark-url')).toHaveText(url);
});

test('copy actions use the success toast and read-only cards still open links', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Copy link to original', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  await (await more(page)).getByRole('button', { name: 'Copy link to block', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('blockId=');
  await page.getByRole('checkbox', { name: 'Read only' }).check();
  await expect(block(page).getByRole('button', { name: 'Bookmark options' })).toHaveCount(0);
  await expect(block(page).locator('a.bookmark-card')).toHaveAttribute('href', url);
  await expect(block(page).locator('a.bookmark-card')).toHaveAttribute('target', '_blank');
});

test('caption composition, selection replacement and deletion persist', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).locator('textarea:not([aria-hidden])');

  await caption.pressSequentially('My caption');
  await caption.press('Home');
  for (let index = 0; index < 3; index++) await caption.press('ArrowRight');
  const input = await page.context().newCDPSession(page);

  await input.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await expect(caption).toHaveValue('My nicaption');
  await caption.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(caption).toBeFocused();
  await input.send('Input.imeSetComposition', { text: '你好', selectionStart: 2, selectionEnd: 2 });
  await input.send('Input.insertText', { text: '你好' });
  await caption.press('Shift+Enter');
  await caption.pressSequentially('second line ');
  await checkCaptionExit(caption, 'My 你好\nsecond line caption');
  await input.detach();
  await page.reload();
  await expect(caption).toHaveValue('My 你好\nsecond line caption');
  await caption.focus();
  await caption.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await caption.press('Shift+ArrowRight');
  await caption.press('Shift+ArrowRight');
  await caption.pressSequentially('Our');
  await caption.press('Backspace');
  await expect(caption).toHaveValue('Ou 你好\nsecond line caption');
  await page.reload();
  await expect(caption).toHaveValue('Ou 你好\nsecond line caption');
  await page.getByRole('checkbox', { name: 'Read only' }).check();
  await expect(caption).toHaveAttribute('readonly', '');
});

test('a Bookmark converted to Embed keeps its editable multiline caption', async ({ page }) => {
  await insert(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Bookmark caption', exact: true });

  await caption.pressSequentially('First line');
  await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
  await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(snapshot(page)).toContainText('"preview_type":"embed"');
  await expect(caption).toHaveValue('First line');
  await caption.press('End');
  await caption.press('Shift+Enter');
  await caption.pressSequentially('Second line');
  await checkCaptionExit(caption, 'First line\nSecond line');
  await page.reload();
  await expect(snapshot(page)).toContainText('"preview_type":"embed"');
  await expect(caption).toHaveValue('First line\nSecond line');
});
