import { readFileSync } from 'node:fs';

import { mockVideoProvider } from '../../support/video-provider';
import { block, embed, expect, fixturePath, insert, more, snapshot, test } from '../../support/video';

const crossPlatformBlocks: { name: string; data: string; expectedWidth: number }[] = JSON.parse(
  readFileSync(new URL('../../fixtures/video/cross-platform-blocks.json', import.meta.url), 'utf8')
);

for (const fixture of crossPlatformBlocks) {
  test(`Flutter saved video displays and persists: ${fixture.name}`, async ({ page }) => {
    const data = JSON.parse(fixture.data);
    data.url = new URL('/fixtures/sample.mp4', page.url()).href;
    const seed = { type: 'video', data, children: [{ type: 'text', children: [{ text: '' }] }] };
    await page.evaluate(() => localStorage.removeItem('video-fixture'));
    const url = new URL(fixturePath, page.url());
    url.searchParams.set('seed', JSON.stringify(seed));
    await page.goto(url.href);
    const frame = block(page).locator('.video-frame');
    await expect(block(page).locator('.video-preview > video')).toHaveJSProperty('readyState', 4);
    const alignment = data.align || 'center';
    const checkLayout = async () => {
      const host = (await block(page).boundingBox())!;
      const box = (await frame.boundingBox())!;
      const expectedWidth =
        fixture.name === 'desktop-small-portrait' || fixture.name === 'flutter-replaced-web-upload'
          ? data.width
          : (fixture.expectedWidth / 800) * host.width;
      expect(box.width).toBeCloseTo(expectedWidth, 0);
      expect(box.width / box.height).toBeCloseTo(data.width / data.height, 2);
      const expectedLeft =
        alignment === 'left'
          ? host.x
          : alignment === 'right'
          ? host.x + host.width - box.width
          : host.x + (host.width - box.width) / 2;
      expect(box.x).toBeCloseTo(expectedLeft, 0);
      await block(page).hover();
      const button = block(page).locator('.video-toolbar').getByRole('button', { name: 'Align', exact: true });
      await expect(button.locator('.image-block-icon')).toHaveClass(new RegExp(`image-block-icon-align-${alignment}`));
    };
    await checkLayout();
    const menu = await more(page);
    await expect(menu.getByRole('button', { name: 'Copy link to original', exact: true })).toHaveCount(
      data.url_type === 'network' ? 1 : 0
    );
    await expect(menu.getByRole('button', { name: 'Download', exact: true })).toHaveCount(
      data.url_type === 'cloud' ? 1 : 0
    );
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(block(page).locator('.video-preview > video')).toHaveJSProperty('readyState', 4);
    await checkLayout();
    if (data.caption) await expect(block(page).getByRole('textbox')).toHaveValue(data.caption);
  });
}

test('legacy Web display width gains Flutter intrinsic dimensions without changing displayed size', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('video-fixture'));
  const seed = {
    type: 'video',
    data: { url: new URL('/fixtures/sample.mp4', page.url()).href, video_type: 2, width: 300 },
    children: [{ type: 'text', children: [{ text: '' }] }],
  };
  const url = new URL(fixturePath, page.url());
  url.searchParams.set('seed', JSON.stringify(seed));
  await page.goto(url.href);
  await expect(snapshot(page)).toContainText('"height":270');
  await expect(snapshot(page)).toContainText('"width":480');
  await expect(snapshot(page)).toContainText('size_factor');
  const frame = block(page).locator('.video-frame');
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeCloseTo(300, 0);
  await page.reload();
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeCloseTo(300, 0);
  const box = (await frame.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(16 / 9, 2);
});

test('Flutter playback and fullscreen BDD: frames advance, fullscreen and exit retain the decoder, then pause', async ({
  page,
}, info) => {
  await embed(page);
  const video = block(page).locator('.video-preview > video');
  await video.evaluate((element: HTMLVideoElement) => {
    element.dataset.identity = 'original';
  });
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(1);
  const firstFrame = await video.evaluate((element: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    canvas.getContext('2d')!.drawImage(element, 0, 0, 64, 36);
    return canvas.toDataURL();
  });
  const start = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await block(page).locator('.video-toolbar').getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect(video).toHaveAttribute('data-identity', 'original');
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(start + 2);
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 36;
        canvas.getContext('2d')!.drawImage(element, 0, 0, 64, 36);
        return canvas.toDataURL();
      })
    )
    .not.toBe(firstFrame);
  await block(page).hover();
  await page.screenshot({ path: info.outputPath('fullscreen.png') });
  const beforeExit = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(video).toHaveAttribute('data-identity', 'original');
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(beforeExit);
  await block(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(video).toHaveJSProperty('paused', true);
});

test('four resize handles preserve aspect, keyboard focus, selection and saved size; align menu shows icons', async ({
  page,
}, info) => {
  await embed(page);
  const frame = block(page).locator('.video-frame');
  await block(page).hover();
  const right = block(page).getByRole('button', { name: 'Resize right', exact: true });
  await right.focus();
  const before = (await frame.boundingBox())!;
  await right.press('ArrowLeft');
  await right.press('ArrowLeft');
  await expect(right).toBeFocused();
  const after = (await frame.boundingBox())!;
  expect(after.width).toBeLessThan(before.width);
  expect(after.width / after.height).toBeCloseTo(before.width / before.height, 1);
  await expect(snapshot(page)).toContainText('size_factor');
  const bottom = block(page).getByRole('button', { name: 'Resize bottom', exact: true });
  const bounds = (await bottom.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y - 35, { steps: 10 });
  await page.mouse.up();
  const resized = (await frame.boundingBox())!;
  expect(resized.width).toBeLessThan(after.width);
  await page.reload();
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeCloseTo(resized.width, 0);
  await block(page).hover();
  const alignButton = block(page).locator('.video-toolbar').getByRole('button', { name: 'Align', exact: true });
  const alignIcon = alignButton.locator('.image-block-icon');
  await expect(alignIcon).toHaveClass(/image-block-icon-align-center/);
  await alignButton.click();
  const menu = page.getByTestId('video-menu');
  for (const side of ['left', 'center', 'right']) {
    const row = menu.getByRole('button', { name: `Align ${side}`, exact: true });
    await expect(row.locator('.image-block-icon')).toBeVisible();
  }
  const alignmentMasks = new Set<string>();
  for (const side of ['center', 'left', 'right']) {
    await menu.getByRole('button', { name: `Align ${side}`, exact: true }).click();
    await block(page).hover();
    await expect(alignIcon).toHaveClass(new RegExp(`image-block-icon-align-${side}`));
    await expect(alignIcon).not.toHaveCSS('mask-image', 'none');
    alignmentMasks.add(await alignIcon.evaluate((element) => getComputedStyle(element).maskImage));
    await expect(snapshot(page)).toContainText(`"align":"${side}"`);
    await alignButton.click();
    await expect(menu.getByRole('button', { name: `Align ${side}`, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  }
  expect(alignmentMasks.size).toBe(3);
  await page.keyboard.press('Escape');
  await page.reload();
  await block(page).hover();
  await expect(alignIcon).toHaveClass(/image-block-icon-align-right/);
  await block(page).screenshot({ path: info.outputPath('resized.png') });
});

test('a source change during a captured resize cancels its stale dimensions', async ({ page }) => {
  await embed(page);
  const handle = block(page).getByRole('button', { name: 'Resize right', exact: true });
  await handle.hover();
  const box = (await handle.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y, { steps: 3 });
  await page.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent('test-video-update', {
        detail: { url: new URL('/fixtures/replaced.mp4', location.href).href, size_factor: 0.6 },
      })
    )
  );
  await page.mouse.up();
  await expect(snapshot(page)).toContainText('"size_factor":0.6');
  await expect(block(page).locator('.video-player')).toHaveAttribute('data-resizing', 'false');
});

test('offscreen video initializes on first visibility and remains mounted across later scrolling and screenshots', async ({
  page,
}) => {
  const data = { url: new URL('/fixtures/offscreen.mp4', page.url()).href, url_type: 'network' };
  await page.evaluate(() => localStorage.removeItem('video-fixture'));
  const query = new URLSearchParams({
    offscreen: '',
    seed: JSON.stringify({ type: 'video', data, children: [{ text: '' }] }),
  });
  await page.goto(new URL(`${fixturePath}?${query}`, page.url()).href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
  await expect(block(page).locator('.video-preview > video')).toHaveCount(0);
  await block(page).scrollIntoViewIfNeeded();
  const video = block(page).locator('.video-preview > video');
  await expect(block(page).locator('.video-player')).toHaveAttribute('data-ready', 'true');
  await video.evaluate((element) => {
    element.dataset.identity = 'visible';
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot();
  await block(page).scrollIntoViewIfNeeded();
  await expect(video).toHaveAttribute('data-identity', 'visible');
});

test('small video exposes compact controls and only More in its hover toolbar', async ({ page }) => {
  await embed(page);
  await page.evaluate(() =>
    document.dispatchEvent(new CustomEvent('test-video-update', { detail: { size_factor: 0.18 } }))
  );
  await block(page).hover();
  const small = (await block(page).locator('.video-frame').boundingBox())!;
  expect(small.width / small.height).toBeCloseTo(16 / 9, 1);
  const toolbar = block(page).locator('.video-toolbar');
  await expect(toolbar.getByRole('button', { name: 'Video options', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Full screen', exact: true })).not.toBeVisible();
  await block(page).locator('.video-compact-controls').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Playback speed', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '1.5x', exact: true }).click();
  await expect(block(page).locator('.video-preview > video')).toHaveJSProperty('playbackRate', 1.5);
});

test('a mounted hidden host defers initialization until visible and does not reload on subsequent hiding', async ({
  page,
}) => {
  const data = { url: new URL('/fixtures/hidden.mp4', page.url()).href, url_type: 'network' };
  await page.evaluate(() => localStorage.removeItem('video-fixture'));
  const query = new URLSearchParams({
    'hidden-host': '',
    seed: JSON.stringify({ type: 'video', data, children: [{ text: '' }] }),
  });
  await page.goto(new URL(`${fixturePath}?${query}`, page.url()).href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
  await expect(block(page).locator('.video-preview > video')).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle visibility', exact: true }).click();
  const video = block(page).locator('.video-preview > video');
  await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
  await video.evaluate((element) => {
    element.dataset.identity = 'mounted';
  });
  await page.getByRole('button', { name: 'Toggle visibility', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle visibility', exact: true }).click();
  await expect(video).toHaveAttribute('data-identity', 'mounted');
});

test('provider iframe accepts input and scrolling; captured resizing restores input without remounting or losing its title', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockVideoProvider(page);
  await page.reload();
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
  await page.getByTestId('video-uploader').getByRole('textbox').fill('https://vimeo.com/123456');
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
  await expect(snapshot(page)).toContainText('Ocean waves');
  const iframe = block(page).locator('iframe');
  await iframe.evaluate((element) => {
    element.dataset.identity = 'original';
  });
  const provider = iframe.contentFrame();
  await provider.getByRole('button', { name: 'Play provider video' }).click();
  await expect(provider.getByRole('button', { name: 'Playing' })).toBeVisible();
  await iframe.hover();
  const outerScroll = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => provider.locator('body').evaluate(() => window.scrollY)).toBeGreaterThan(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(outerScroll);
  const handle = block(page).getByRole('button', { name: 'Resize right', exact: true });
  await handle.hover();
  const bounds = (await handle.boundingBox())!;
  const initialWidth = (await iframe.boundingBox())!.width;
  await page.mouse.down();
  await page.mouse.move(bounds.x - 70, bounds.y + 3, { steps: 10 });
  await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-resizing', 'true');
  await page.mouse.up();
  await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-resizing', 'false');
  expect((await iframe.boundingBox())!.width).toBeLessThan(initialWidth);
  await expect(iframe).toHaveAttribute('data-identity', 'original');
  await provider.getByRole('button', { name: 'Playing' }).click();
  await more(page);
  await page.getByRole('button', { name: 'Add caption', exact: true }).click();
  await block(page).getByRole('textbox', { name: 'Video caption' }).pressSequentially('A caption');
  await page.screenshot();
  await expect(iframe).toHaveAttribute('data-identity', 'original');
  await more(page);
  await page.getByRole('button', { name: 'Copy link to block', exact: true }).click();
  await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  const expectedLink = new URL(page.url());
  expectedLink.searchParams.set('blockId', (await block(page).getAttribute('data-block-id'))!);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expectedLink.href);
});

test('a late provider title cannot rename a replacement file', async ({ page }) => {
  await mockVideoProvider(page, true);
  await page.reload();
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
  await page.getByTestId('video-uploader').getByRole('textbox').fill('https://vimeo.com/123456');
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => {
    document.dispatchEvent(
      new CustomEvent('test-video-update', {
        detail: { url: new URL('/fixtures/replaced.mp4', location.href).href, name: 'Replacement' },
      })
    );
  });
  await expect(block(page).locator('.video-preview > video')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-provider-title')));
  await expect(snapshot(page)).toContainText('Replacement');
  await expect(snapshot(page)).not.toContainText('Ocean waves');
});
