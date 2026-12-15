import { test, expect, insert, block, more, snapshot } from '../../support/bookmark';
import { mockVideoProvider } from '../../support/video-provider';

for (const initial of ['bookmark', 'web embed', 'Vimeo bookmark']) {
  test(initial + ' to video Embed preserves the caption and player after reload', async ({ page }) => {
    const provider = initial === 'Vimeo bookmark';
    const source = provider
      ? 'https://vimeo.com/76979871'
      : new URL('/playwright/fixtures/video/sample.mp4?download=1', page.url()).href;

    if (provider) {
      await mockVideoProvider(page);
      await page.reload();
      await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
    }

    await insert(page, initial === 'web embed' ? undefined : source);
    await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
    await block(page).locator('textarea:not([aria-hidden])').pressSequentially('Clip caption');
    await expect(snapshot(page)).toContainText('Clip caption');
    await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
    await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Embed', exact: true }).click();
    if (initial === 'web embed') {
      await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
      const picker = page.getByTestId('bookmark-picker');

      await expect(picker.getByRole('textbox')).toBeFocused();
      await page.keyboard.type(source);
      await picker.getByRole('button', { name: 'Embed', exact: true }).click();
    }

    const video = page.locator('[data-block-type="video"]');

    await expect(video).toBeVisible();
    if (provider) await expect(snapshot(page)).toContainText('Ocean waves');
    else await expect(snapshot(page)).toContainText('"width":480');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(block(page)).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(video).toBeVisible();
    await page.reload();
    await expect(video).toBeVisible();
    await expect(snapshot(page)).toContainText('Clip caption');
    await expect(snapshot(page)).toContainText(source);
    if (provider) {
      const frame = video.locator('iframe').contentFrame();

      await frame.getByRole('button', { name: 'Play provider video' }).click();
      await expect(frame.getByRole('button', { name: 'Playing' })).toBeVisible();
    } else {
      await expect(video.getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
      const player = video.locator('.video-preview > video');

      await player.evaluate((v: HTMLVideoElement) => v.play());
      await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    }
  });
}
