import { expect, snapshot, test, url } from '../../support/bookmark';

import type { Page } from '@playwright/test';


const editor = (page: Page) => page.getByTestId('editor-content');
const menu = (page: Page) => page.getByTestId('insert-hyperlink');

async function selectText(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.type(text);
  await selectLine(page, text);
}

async function selectLine(page: Page, text: string) {
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(text);
  await expect(page.getByTestId('link-button')).toBeVisible();
  await expect(page.getByTestId('selection-toolbar')).toHaveCSS('opacity', '1');
}

test('Flutter selection toolbar preselects the URL and Insert links the original text', async ({ page }, info) => {
  const source = 'https://www.shigakogen.jp/ichinose/room/';

  await selectText(page, source);
  await page.getByTestId('link-button').click();
  const input = menu(page).getByRole('combobox');

  await expect(input).toBeFocused();
  await expect(input).toHaveValue(source);
  await expect(input).toHaveJSProperty('selectionStart', 0);
  await expect(input).toHaveJSProperty('selectionEnd', source.length);
  await expect(menu(page)).toHaveCSS('width', '320px');
  await expect(input).toHaveCSS('height', '32px');
  const button = menu(page).getByRole('button', { name: 'Insert' });

  await expect(button).toHaveCSS('width', '72px');
  await expect(button).toHaveCSS('height', '32px');
  await expect(menu(page).getByRole('option')).toHaveCSS('height', '32px');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await expect(menu(page).getByRole('option')).toHaveText(source);
  await expect(menu(page).getByRole('option')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.MuiPopover-paper').filter({ has: input })).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('selection-toolbar')).toBeHidden();
  await expect(page.locator('.MuiPopover-paper')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('insert.png'), animations: 'disabled' });
  await page.keyboard.type(url);
  await expect(input).toHaveValue(url);
  await menu(page).getByRole('button', { name: 'Insert' }).click();
  await expect(menu(page)).toBeHidden();
  await expect(editor(page).locator('.href-link')).toHaveText(source);
  await expect(snapshot(page)).toContainText(`"href":"${url}"`);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page).locator('.href-link')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(editor(page).locator('.href-link')).toHaveText(source);
  await page.reload();
  await expect(editor(page).locator('.href-link')).toHaveText(source);
  await expect(snapshot(page)).toContainText(`"href":"${url}"`);
});

test('Flutter shortcut searches recent and workspace pages and keeps the selected label', async ({ page }) => {
  await selectText(page, 'Read this');
  await page.keyboard.press('ControlOrMeta+k');
  const input = menu(page).getByRole('combobox');
  const options = menu(page).getByRole('option');

  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await expect(menu(page).getByText('Recent pages')).toBeVisible();
  await expect(options).toHaveCount(5);
  await page.keyboard.press('ArrowUp');
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('Design ref');
  await expect(options).toHaveText(['Design reference']);
  await page.keyboard.press('Enter');
  await expect(editor(page).locator('.href-link')).toHaveText('Read this');
  await expect(snapshot(page)).toContainText('/linked-page');
  await expect(snapshot(page)).toContainText('"is_page_link":true');
  await page.reload();
  await expect(editor(page).locator('.href-link')).toHaveText('Read this');
});

test('Insert links the highlighted workspace page just like Enter', async ({ page }) => {
  await selectText(page, 'Read this');
  await page.keyboard.press('ControlOrMeta+k');
  await menu(page).getByRole('combobox').fill('Design ref');
  await expect(menu(page).getByRole('option', { name: 'Design reference' })).toHaveAttribute('aria-selected', 'true');
  await menu(page).getByRole('button', { name: 'Insert' }).click();
  await expect(menu(page)).toBeHidden();
  await expect(editor(page).locator('.href-link')).toHaveText('Read this');
  await expect(snapshot(page)).toContainText('/linked-page');
  await expect(snapshot(page)).toContainText('"is_page_link":true');
});

test('invalid links stay editable, Escape cancels, and a URL suggestion commits once', async ({ page }) => {
  await selectText(page, 'Link label');
  await page.getByTestId('link-button').click();
  const input = menu(page).getByRole('combobox');

  await input.fill('javascript:alert(1)');
  await menu(page).getByRole('button', { name: 'Insert' }).click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(snapshot(page)).not.toContainText('"href"');
  await editor(page).click();
  await selectLine(page, 'Link label');
  await page.getByTestId('link-button').click();
  await input.fill(url);
  await menu(page).getByRole('option', { name: url }).click();
  await expect(editor(page).locator('.href-link')).toHaveText('Link label');
  await expect(snapshot(page)).toContainText(`"href":"${url}"`);
});

test('a linked selection opens the existing link controls and an outside click cancels creation', async ({ page }) => {
  await selectText(page, 'Document');
  await page.getByTestId('link-button').click();
  await expect(menu(page).getByRole('combobox')).toBeFocused();
  await page.mouse.click(10, 10);
  await expect(menu(page)).toBeHidden();
  await expect(snapshot(page)).not.toContainText('"href"');
  await editor(page).click();
  await selectLine(page, 'Document');
  await page.getByTestId('link-button').click();
  await menu(page).getByRole('combobox').fill(url);
  await page.keyboard.press('Enter');
  await expect(editor(page).locator('.href-link')).toHaveText('Document');
  await editor(page).click();
  await selectLine(page, 'Document');
  await expect(page.getByTestId('link-button')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('link-button').click();
  await expect(page.getByRole('dialog', { name: url }).getByRole('button', { name: 'Edit link' })).toBeVisible();
  await expect(menu(page)).toBeHidden();
});
