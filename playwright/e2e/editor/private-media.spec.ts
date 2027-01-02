import { readFileSync } from 'fs';

import { expect, Locator, Page, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { generateRandomEmail } from '../../support/test-config';

const ICON = { file: 'playwright/fixtures/test-icon.png', width: 100 };
const PHOTO = { file: 'playwright/fixtures/images/flutter-sample.jpeg', width: 494 };

async function insertBlock(page: Page, editor: Locator, search: string, key: string) {
  await editor.click({ position: { x: 200, y: 12 } });
  await page.keyboard.type(`/${search}`, { delay: 60 });
  await page.getByTestId(`slash-menu-${key}`).click();
}

/** The decoded widths. An image the server refuses finishes loading too, with a width of zero. */
const widths = (images: Locator) => () =>
  images.evaluateAll((nodes) => nodes.map((node) => (node as HTMLImageElement).naturalWidth));

test.describe('Private uploads in documents', () => {
  let editor: Locator;

  test.beforeEach(async ({ page, request }) => {
    await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
    const viewId = await createDocumentPageAndNavigate(page);

    editor = page.locator(`#root #editor-${viewId}`);
  });

  // AppFlowy-Premium #1793
  test('an uploaded callout icon shows after the upload and after a reload', async ({ page }) => {
    const button = page.getByTestId('callout-icon-button');
    const iconWidth = () => button.locator('img').evaluate((node: HTMLImageElement) => node.naturalWidth);

    await insertBlock(page, editor, 'callout', 'callout');
    await button.click();
    await page.getByRole('tab', { name: 'Upload' }).click();
    await page.locator('input[type="file"]').last().setInputFiles(ICON.file);
    await expect.poll(iconWidth, { timeout: 20000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(button).toBeVisible({ timeout: 30000 });
    await expect.poll(iconWidth, { timeout: 20000 }).toBeGreaterThan(0);
  });

  // AppFlowy-Premium #1795
  test('Photo Gallery shows every uploaded photo, in fullscreen and after a reload', async ({ page }) => {
    await page.route('**/fonts/lg.*', (route) => route.abort());
    await insertBlock(page, editor, 'photo', 'photoGallery');
    await page.locator('input[type="file"]').last().setInputFiles([ICON.file, PHOTO.file]);
    const gallery = editor.locator('.images-carousel');
    const thumbnails = gallery.locator('.lg-thumb-item img');
    const slide = gallery.locator('.lg-current img.lg-image');
    const expectPhotos = async () => {
      await expect.poll(widths(thumbnails), { timeout: 20000 }).toEqual([ICON.width, PHOTO.width]);
      for (const [index, { width }] of [ICON, PHOTO].entries()) {
        // The carousel ignores a click while it is still moving.
        await expect(async () => {
          await thumbnails.nth(index).click();
          await expect.poll(widths(slide), { timeout: 1500 }).toEqual([width]);
        }).toPass({ timeout: 15000 });
      }
    };

    await expectPhotos();
    for (const [selector, pseudo] of [['.lg-prev', '::after'], ['.lg-next', '::before']]) {
      const arrow = await gallery.locator(selector).evaluate((el, part) => {
        const style = getComputedStyle(el, part);

        return { content: style.content, mask: style.maskImage };
      }, pseudo);

      expect(arrow.content).toBe('""');
      expect(arrow.mask).not.toBe('none');
    }
    await gallery.hover();
    await page.getByRole('button', { name: 'Open in full screen' }).click();
    const fullscreen = page.getByTestId('gallery-preview-image');

    await expect.poll(widths(fullscreen)).toEqual([PHOTO.width]);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(widths(fullscreen)).toEqual([ICON.width]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('gallery-preview')).toBeHidden();

    await page.waitForTimeout(1500);
    await page.reload();
    await expect(gallery).toBeVisible({ timeout: 30000 });
    await expectPhotos();
  });

  test('a photo that is slow to load does not hold back the others', async ({ page }) => {
    const slowPhoto = readFileSync(ICON.file);
    let arrive: () => void = () => undefined;
    const arrival = new Promise<void>((resolve) => (arrive = resolve));

    await page.route('**/api/file_storage/**', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();

      if (slowPhoto.equals(await response.body())) await arrival;
      return route.fulfill({ response });
    });
    await insertBlock(page, editor, 'photo', 'photoGallery');
    await page.locator('input[type="file"]').last().setInputFiles([ICON.file, PHOTO.file]);
    const thumbnails = editor.locator('.images-carousel .lg-thumb-item img');
    const slide = editor.locator('.images-carousel .lg-current img.lg-image');

    // The gallery opens with the slow photo. A blank pixel keeps the place of its thumbnail.
    await expect.poll(widths(thumbnails), { timeout: 20000 }).toEqual([1, PHOTO.width]);
    await expect(slide).not.toHaveAttribute('src');
    arrive();
    await expect.poll(widths(thumbnails)).toEqual([ICON.width, PHOTO.width]);
    await expect.poll(widths(slide)).toEqual([ICON.width]);
  });

  // AppFlowy-Premium #1800. The placement depends on where the block starts in the window.
  for (const blankLines of [0, 2, 4]) {
    test(`the File picker stays inside a short window, ${blankLines} lines down`, async ({ page }) => {
      await page.setViewportSize({ width: 640, height: 480 });
      const picker = page.locator('.MuiPopover-paper:visible');

      await editor.click({ position: { x: 100, y: 12 } });
      for (let i = 0; i < blankLines; i++) await page.keyboard.press('Enter');
      await page.keyboard.type('/file', { delay: 60 });
      await page.getByTestId('slash-menu-file').click();
      await expect(picker.getByTestId('file-dropzone')).toBeVisible();
      // The picker is placed again once its content has its final size.
      await page.waitForTimeout(800);
      const box = (await picker.boundingBox())!;

      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(480);
    });
  }
});
