import { readFile } from 'node:fs/promises';

import { Page } from '@playwright/test';

import { asset, block, embed, expect, fixturePath, insert, more, snapshot, test } from '../../support/audio';

async function seed(page: Page, data: Record<string, unknown>, options: Record<string, string> = {}) {
  await page.evaluate(() => localStorage.removeItem('audio-fixture'));
  const query = new URLSearchParams({
    ...options,
    seed: JSON.stringify({ type: 'audio', data, children: [{ type: 'text', children: [{ text: '' }] }] }),
  });
  await page.goto(new URL(`${fixturePath}?${query}`, page.url()).href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
}

async function upload(page: Page, name = 'sample-3s.mp3') {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'audio/mpeg', buffer: await readFile(asset) });
  await expect(block(page).first().getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
}

test('Flutter slash insertion opens the Figma upload picker and auto-uploads a chosen file', async ({ page }, info) => {
  await insert(page);
  const picker = page.getByTestId('audio-uploader');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await expect(picker).toHaveCSS('width', '400px');
  const dropzone = picker.getByRole('button', { name: 'Drag & drop a file or click to Upload', exact: true });
  await expect(dropzone).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Upload', exact: true })).toHaveCount(0);
  await expect(block(page).locator('.audio-block')).toHaveAttribute('data-selected', 'false');
  await picker.screenshot({ path: info.outputPath('upload.png') });
  const choosing = page.waitForEvent('filechooser');
  await dropzone.click();
  await (await choosing).setFiles(asset);
  await expect(picker).toHaveCount(0);
  await expect(snapshot(page)).toContainText('"url_type":"cloud"');
  await expect(snapshot(page)).toContainText('"duration_in_second":3');
  await expect(page.getByTestId('audio-player')).toHaveCSS('height', '112px');
  await expect(block(page).locator('.audio-play')).toHaveCSS('width', '88px');
  await block(page).screenshot({ path: info.outputPath('uploaded.png') });
  await page.reload();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
});

test('Flutter embedded audio plays, pauses, seeks, changes volume and all playback speeds', async ({ page }) => {
  await embed(page);
  const audio = block(page).locator('audio');
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await block(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
  const seek = block(page).getByRole('slider', { name: 'Seek audio', exact: true });
  await seek.focus();
  await seek.press('ArrowRight');
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);
  await block(page).getByRole('button', { name: 'Mute', exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.muted)).toBe(true);
  const volume = page.getByRole('slider', { name: 'Volume', exact: true });
  await volume.focus();
  await volume.press('Home');
  await volume.press('ArrowUp');
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.volume)).toBeCloseTo(0.01);
  for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
    await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    await page.getByRole('menuitemradio', { name: rate === 1 ? 'Default' : `${rate}x`, exact: true }).click();
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(rate);
  }
  await seek.focus();
  await seek.press('End');
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime < 2)).toBe(true);
});

for (const replacing of [false, true]) {
  test(`invalid audio links show inline feedback and a toast, then accept correction (replacing=${replacing})`, async ({
    page,
  }, info) => {
    if (replacing) {
      await embed(page);
      await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    } else await insert(page);
    await page.getByRole('tab', { name: 'Embed Link' }).click();
    const picker = page.getByTestId('audio-uploader');
    const input = picker.getByRole('textbox');
    const submit = picker.getByRole('button', { name: 'Embed', exact: true });
    const sourceBefore = await snapshot(page).textContent();
    const url = new URL('/fixtures/corrected.mp3', page.url()).href;
    await input.clear();
    await expect(submit).toBeDisabled();
    await input.pressSequentially(`(${url}`);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription("This audio link isn't valid.");
    await expect(picker.getByRole('alert')).toHaveText("This audio link isn't valid.");
    await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toHaveText(
      "This audio link isn't valid."
    );
    await expect(input).toHaveValue(`(${url}`);
    await expect(snapshot(page)).toHaveText(sourceBefore!);
    await picker.screenshot({ path: info.outputPath(`invalid-link-${replacing}.png`) });
    await input.press('Home');
    await input.press('Delete');
    await expect(input).toHaveValue(url);
    await expect(input).toHaveAttribute('aria-invalid', 'false');
    await expect(picker.getByRole('alert')).toHaveCount(0);
    await input.press('Enter');
    await expect(picker).toHaveCount(0);
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(url);
    await page.reload();
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(url);
  });
}

test('Flutter non-audio links become bookmarks and unsafe URLs show validation feedback', async ({ page }) => {
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link' }).click();
  const picker = page.getByTestId('audio-uploader');
  const input = picker.getByRole('textbox');
  await expect(input).toBeFocused();
  await input.pressSequentially('   ');
  await expect(page.getByRole('button', { name: 'Embed', exact: true })).toBeDisabled();
  await input.press('Enter');
  await expect(picker.getByRole('alert')).toHaveCount(0);
  const sourceBefore = await snapshot(page).textContent();
  await input.clear();
  await input.pressSequentially('javascript:alert(1)');
  await expect(page.getByRole('button', { name: 'Embed', exact: true })).toBeEnabled();
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toHaveText("This audio link isn't valid.");
  await expect(snapshot(page)).toHaveText(sourceBefore!);
  await input.fill('https://example.com/article');
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  await expect(snapshot(page)).toContainText('"url":"https://example.com/article"');
  await expect(page.locator('[data-sonner-toast][data-type="warning"]')).toContainText('saved as a bookmark');
});

test('Flutter replace uploads immediately and uploaded sources have an empty focused link field', async ({ page }) => {
  await insert(page);
  await upload(page);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('tab', { name: 'Embed Link' }).click();
  await expect(page.getByTestId('audio-uploader').getByRole('textbox')).toHaveValue('');
  await expect(page.getByTestId('audio-uploader').getByRole('textbox')).toBeFocused();
  await page.getByRole('tab', { name: 'Upload', exact: true }).click();
  await upload(page, 'Replacement.mp3');
  await expect(block(page)).toContainText('Replacement.mp3');
  await expect(snapshot(page)).not.toContainText('sample-3s.mp3');
});

for (const replacement of ['audio', 'bookmark', 'upload']) {
  test(`a stale ${replacement} picker cannot overwrite a newer audio source`, async ({ page }) => {
    await embed(page);
    await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    const picker = page.getByTestId('audio-uploader');
    if (replacement !== 'upload') {
      await picker.getByRole('tab', { name: 'Embed Link' }).click();
      await picker
        .getByRole('textbox')
        .fill(
          replacement === 'audio'
            ? new URL('/fixtures/stale.mp3', page.url()).href
            : 'https://example.com/stale-bookmark'
        );
    }
    const newerUrl = new URL('/fixtures/collaborator.mp3', page.url()).href;
    await page.evaluate(
      (url) =>
        document.dispatchEvent(
          new CustomEvent('test-audio-update', {
            detail: { url, name: 'Collaborator audio', caption: 'Keep this caption' },
          })
        ),
      newerUrl
    );
    await expect(snapshot(page)).toContainText(newerUrl);
    if (replacement === 'upload') await page.locator('input[type=file]').setInputFiles(asset);
    else await picker.getByRole('button', { name: 'Embed', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast][data-type="warning"]')).toContainText(
      'This audio has changed. Please reopen Replace.'
    );
    await expect(snapshot(page)).toContainText(newerUrl);
    await expect(snapshot(page)).toContainText('Keep this caption');
    await page.reload();
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(newerUrl);
    await expect(block(page).getByRole('textbox', { name: 'Audio caption' })).toHaveValue('Keep this caption');
  });
}

for (const empty of [true, false]) {
  test(`six-dot and three-dot menus share selection and themed destructive hover (empty=${empty})`, async ({
    page,
  }, info) => {
    if (empty) {
      await insert(page);
      await page.keyboard.press('Escape');
    } else await embed(page);
    await block(page).hover();
    await page.getByTestId('drag-block').click();
    const menu = page.getByTestId('audio-menu');
    await expect(menu).toHaveCSS('width', '240px');
    await expect(block(page).locator('.audio-block')).toHaveAttribute('data-selected', 'true');
    const surface = block(page).locator('.audio-selection-surface');
    await expect.poll(() => surface.evaluate((el) => getComputedStyle(el, '::after').content)).not.toBe('none');
    await expect(surface).toHaveCSS('outline-style', 'none');
    const labels = await menu.getByRole('button').allTextContents();
    await menu.getByRole('button', { name: 'Delete', exact: true }).hover();
    await menu.screenshot({ path: info.outputPath(`menu-${empty}.png`) });
    await page.keyboard.press('Escape');
    await expect(block(page).locator('.audio-block')).toHaveAttribute('data-selected', 'false');
    await more(page);
    expect(await menu.getByRole('button').allTextContents()).toEqual(labels);
    await page.keyboard.press('Escape');
    if (empty) {
      await block(page).getByRole('button', { name: 'Upload an audio file', exact: true }).click();
      await expect(block(page).locator('.audio-block')).toHaveAttribute('data-selected', 'false');
      await expect(block(page).locator('.audio-block')).toHaveAttribute('data-upload-open', 'true');
    }
  });
}

test('menus, submenus and upload controls stay reachable in a short viewport', async ({ page }) => {
  await page.setViewportSize({ width: 650, height: 420 });
  await embed(page);
  const menu = await more(page);
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(16);
  expect(box.y + box.height).toBeLessThanOrEqual(404);
  await menu.getByRole('button', { name: 'Turn into', exact: true }).click();
  const sub = (await page.getByTestId('audio-submenu').boundingBox())!;
  expect(sub.x).toBeGreaterThanOrEqual(0);
  expect(sub.x + sub.width).toBeLessThanOrEqual(650);
  await page.keyboard.press('Escape');
  await menu.getByRole('button', { name: 'Replace', exact: true }).click();
  const picker = page.getByTestId('audio-uploader');
  await expect(
    picker.getByRole('button', { name: 'Drag & drop a file or click to Upload', exact: true })
  ).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});

test('caption edits keep the caret, persist, reflect external edits, and do not reload playback', async ({ page }) => {
  await embed(page);
  await block(page)
    .locator('audio')
    .evaluate((el: HTMLAudioElement) => {
      el.dataset.loads = '0';
      el.addEventListener('loadstart', () => {
        el.dataset.loads = String(Number(el.dataset.loads) + 1);
      });
    });
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Audio caption' });
  await expect(caption).toBeFocused();
  await caption.pressSequentially('hello world');
  await caption.press('Home');
  await caption.press('ArrowRight');
  await caption.pressSequentially('XYZ');
  await expect(caption).toHaveValue('hXYZello world');
  await caption.press('End');
  await caption.press('Enter');
  await caption.pressSequentially('second line');
  await expect(caption).toHaveValue('hXYZello world\nsecond line');
  await page.screenshot();
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(block(page).locator('audio')).toHaveAttribute('data-loads', '0');
  await expect(snapshot(page)).toContainText('hXYZello world\\nsecond line');
  await page.reload();
  await expect(caption).toHaveValue('hXYZello world\nsecond line');
  await page.getByRole('button', { name: 'Remote edit', exact: true }).click();
  await expect(caption).toHaveValue('collaborator');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(caption).toHaveValue('hXYZello world\nsecond line');
});

test('duplicate has its own player and deleting the duplicate leaves the original playable', async ({ page }) => {
  await embed(page);
  await (await more(page)).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(block(page)).toHaveCount(2);
  await expect(block(page).nth(1).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  await block(page).nth(1).hover();
  await block(page).nth(1).getByRole('button', { name: 'Audio options' }).click();
  await page.getByTestId('audio-menu').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(block(page)).toHaveCount(1);
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(() =>
      block(page)
        .locator('audio')
        .evaluate((el: HTMLAudioElement) => el.paused)
    )
    .toBe(false);
});

test('copy actions show shared success toasts and pasted block mentions use the audio filename', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await embed(page);
  await (await more(page)).getByRole('button', { name: 'Copy link to original', exact: true }).click();
  await expect(page.locator('[data-sonner-toast][data-type="success"]').last()).toHaveText('Copied to clipboard');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('sample-3s.mp3');
  await (await more(page)).getByRole('button', { name: 'Copy link to block', exact: true }).click();
  const editor = page.getByTestId('editor-content');
  const bounds = (await editor.boundingBox())!;
  await editor.click({ position: { x: 20, y: bounds.height - 200 } });
  await editor.locator('[data-block-type="paragraph"]').last().click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(editor.locator('.mention-content')).toHaveText('sample-3s.mp3');
  await expect(editor.locator('.mention-content')).toHaveCSS('max-width', '330px');
});

for (const trigger of ['three-dot', 'six-dot'] as const) {
  const openMenu = async (page: Page) => {
    if (trigger === 'three-dot') return more(page);
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    // Hover the player, not the caption/seek controls in the block's center.
    await page.getByTestId('audio-player').hover({ position: { x: 8, y: 24 } });
    const controls = page.getByTestId('hover-controls');
    await expect(controls).toHaveCSS('opacity', '1');
    const handle = (await controls.getByTestId('drag-block').boundingBox())!;
    await page.mouse.click(handle.x + handle.width / 2, handle.y + handle.height / 2);
    return page.getByTestId('audio-menu');
  };

  test(`${trigger}: turn into Page preserves audio and caption with immediate keyboard undo and redo`, async ({
    page,
  }) => {
    await seed(page, {
      url: new URL('/fixtures/sample-3s.mp3', page.url()).href,
      url_type: 'network',
      name: 'Recording',
      caption: 'Our notes',
    });
    await (await openMenu(page)).getByRole('button', { name: 'Turn into', exact: true }).click();
    await page.getByTestId('audio-submenu').getByRole('button', { name: 'Page', exact: true }).click();
    await expect(block(page)).toHaveCount(0);
    await expect(page.getByTestId('audio-created-page')).toContainText('Our notes');
    await expect(page.getByTestId('audio-created-page')).toContainText('Recording');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(block(page)).toHaveCount(1);
    await expect(block(page)).toContainText('Recording');
    await expect(block(page).getByRole('textbox', { name: 'Audio caption' })).toHaveValue('Our notes');
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(block(page)).toHaveCount(0);
    await expect(snapshot(page)).toContainText('audio-child-page');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(block(page)).toHaveCount(1);
    await expect(page.getByTestId('audio-opened-page')).toHaveText('');
    await page.reload();
    await expect(block(page).getByRole('textbox', { name: 'Audio caption' })).toHaveValue('Our notes');
  });

  for (const width of [1280, 650]) {
    test(`${trigger}: Turn into closes on pointer exit while its submenu stays reachable at width ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await embed(page);
      const menu = await openMenu(page);
      const turn = menu.getByRole('button', { name: 'Turn into', exact: true });
      const sub = page.getByTestId('audio-submenu');
      await turn.hover();
      await expect(sub).toBeVisible();
      await menu.getByRole('button', { name: 'Delete', exact: true }).hover();
      await expect(sub).toHaveCount(0);
      await expect(menu).toBeVisible();

      await turn.hover();
      await expect(sub).toBeVisible();
      const row = (await turn.boundingBox())!;
      const panel = (await sub.boundingBox())!;
      const parent = (await menu.boundingBox())!;
      const right = panel.x > parent.x;
      // Cross the actual portaled-menu gap, including left-flipped placement.
      await page.mouse.move(right ? parent.x + parent.width + 2 : parent.x - 2, row.y + row.height / 2);
      await sub.getByRole('button', { name: 'Page', exact: true }).hover();
      await page.waitForTimeout(250);
      await expect(sub).toBeVisible();
      await turn.hover();
      await page.waitForTimeout(250);
      await expect(sub).toBeVisible();
      await page.mouse.move(10, 10);
      await expect(sub).toHaveCount(0);
      await expect(menu).toBeVisible();

      await turn.focus();
      await page.keyboard.press('ArrowRight');
      await expect(sub.getByRole('button', { name: 'Page', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(sub).toHaveCount(0);
      await expect(turn).toBeFocused();

      const ask = menu.getByRole('button', { name: 'Ask AI', exact: true });
      await ask.hover();
      await expect(sub).toBeVisible();
      const translate = sub.getByRole('button', { name: 'Translate transcript', exact: true });
      const languages = page.getByTestId('audio-language-menu');
      await translate.hover();
      await languages.getByRole('button', { name: 'English', exact: true }).hover();
      await page.waitForTimeout(250);
      await expect(sub).toBeVisible();
      await expect(languages).toBeVisible();
      await sub.getByRole('button', { name: 'Transcript', exact: true }).hover();
      await expect(languages).toHaveCount(0);
      await expect(sub).toBeVisible();
      await translate.hover();
      await expect(languages).toBeVisible();
      await sub.getByRole('button', { name: 'Transcript', exact: true }).hover();
      // Leaving a nested branch must not cancel its parent's pending close.
      await page.waitForTimeout(90);
      await menu.getByRole('button', { name: 'Delete', exact: true }).hover();
      await expect(languages).toHaveCount(0);
      await expect(sub).toHaveCount(0);
      await expect(menu).toBeVisible();
    });
  }
}

test('read-only documents keep playback but hide editing controls', async ({ page }) => {
  await embed(page);
  await page.getByLabel('Read only', { exact: true }).check();
  await block(page).hover();
  await expect(block(page).getByRole('button', { name: 'Audio options' })).toHaveCount(0);
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(() =>
      block(page)
        .locator('audio')
        .evaluate((el: HTMLAudioElement) => el.paused)
    )
    .toBe(false);
});

test('failed preview retries without discarding the source', async ({ page }) => {
  await page.route('**/fixtures/broken.mp3', (route) => route.fulfill({ status: 503 }));
  await seed(page, { url: new URL('/fixtures/broken.mp3', page.url()).href, url_type: 'network' });
  await expect(block(page).getByRole('alert')).toContainText('Unable to load audio.');
  await page.unroute('**/fixtures/broken.mp3');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
});

test('Retry keeps the selected playback speed in sync with the native player', async ({ page }) => {
  await embed(page);
  const audio = block(page).locator('audio');
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '2x', exact: true }).click();
  await expect(audio).toHaveJSProperty('playbackRate', 2);
  await audio.dispatchEvent('error');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: '2x', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(audio).toHaveJSProperty('playbackRate', 2);
});

for (const control of ['speed', 'volume']) {
  test(`Retry does not resurrect a detached ${control} popover`, async ({ page }) => {
    await embed(page);
    const audio = block(page).locator('audio');
    const popup =
      control === 'speed'
        ? page.getByRole('menu', { name: 'Playback speed' })
        : page.getByRole('slider', { name: 'Volume', exact: true });
    if (control === 'speed') await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    else await block(page).getByRole('button', { name: 'Mute', exact: true }).focus();
    await expect(popup).toBeVisible();
    await audio.dispatchEvent('error');
    await expect(popup).toHaveCount(0);
    await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    await expect(popup).toHaveCount(0);
    if (control === 'speed') await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    else await block(page).getByRole('button', { name: 'Mute', exact: true }).focus();
    await expect(popup).toBeVisible();
  });
}

/** Protected audio: an AppFlowy storage URL the native player cannot authenticate. */
async function seedProtected(page: Page, data: Record<string, unknown> = {}, options: Record<string, string> = {}) {
  const bytes = await readFile(asset);
  const requests = { downloads: 0, bytes };
  await page.addInitScript(() => {
    window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: location.origin };
  });
  await page.route('**/api/file_storage/*/v1/blob/*/recording.mp3', (route) => {
    requests.downloads++;
    return route.fulfill({ contentType: 'audio/mpeg', body: bytes });
  });
  await seed(
    page,
    {
      url: new URL('/api/file_storage/workspace/v1/blob/view/recording.mp3', page.url()).href,
      url_type: 'cloud',
      ...data,
    },
    options
  );
  return requests;
}

test('protected audio downloads on its first Play; Retry acquires a fresh blob and retains its speed', async ({
  page,
}) => {
  const requests = await seedProtected(page, { duration_in_second: 3 });
  const audio = block(page).locator('audio');
  const play = block(page).getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await expect(block(page)).toContainText('00:00 / 00:03');
  // Opening a document must not download every protected recording in it.
  await page.waitForTimeout(500);
  expect(requests.downloads).toBe(0);
  expect(await audio.getAttribute('src')).toBeNull();
  await play.click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime > 0)).toBe(true);
  expect(requests.downloads).toBe(1);
  const original = await audio.getAttribute('src');
  expect(original).toMatch(/^blob:/);
  await block(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '1.5x', exact: true }).click();
  await audio.dispatchEvent('error');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(audio).not.toHaveAttribute('src', original!);
  await expect(audio).toHaveAttribute('src', /^blob:/);
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  await expect(audio).toHaveJSProperty('playbackRate', 1.5);
  expect(requests.downloads).toBe(2);
});

test('protected audio is downloaded once for its transcription, playback and Download', async ({ page }) => {
  const jobs = await transcription(page);
  const staged: number[] = [];
  await page.route('**/api/file_storage/*/create_presigned_url', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          upload_url: new URL('/fixtures/staging', page.url()).href,
          download_url: 'https://storage.example/a.mp3',
        },
      },
    })
  );
  await page.route('**/fixtures/staging', (route) => {
    staged.push(route.request().postDataBuffer()?.length ?? 0);
    return route.fulfill({ status: 200, body: '' });
  });
  const requests = await seedProtected(page);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByTestId('audio-assistant')).toContainText('We decided to launch on Friday.');
  expect(requests.downloads).toBe(1);
  expect(staged).toEqual([requests.bytes.length]);
  expect(jobs).toEqual([expect.objectContaining({ audio_url: 'https://storage.example/a.mp3' })]);
  const audio = block(page).locator('audio');
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused)).toBe(true);
  await block(page).getByRole('button', { name: 'Pause', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await (await more(page)).getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe('recording.mp3');
  expect(requests.downloads).toBe(1);
});

test('dragging the seek bar moves the display and seeks once, on release', async ({ page }) => {
  await embed(page);
  const audio = block(page).locator('audio');
  const seek = block(page).locator('.audio-progress');
  const box = (await seek.boundingBox())!;
  const seeks = await audio.evaluateHandle((el: HTMLAudioElement) => {
    const times: number[] = [];
    el.addEventListener('seeking', () => times.push(el.currentTime));
    return times;
  });
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (const fraction of [0.2, 0.4, 0.6]) await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
  await expect(block(page)).toContainText('00:01 / 00:03');
  expect(await seeks.evaluate((times) => times.length)).toBe(0);
  await page.mouse.up();
  await expect.poll(() => seeks.evaluate((times) => times.length)).toBe(1);
  expect(await audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeCloseTo(1.8, 0);
});

test('unmounting a playing block releases its native audio resource', async ({ page }) => {
  await embed(page);
  const audio = await block(page).locator('audio').elementHandle();
  await block(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => audio!.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await page.getByRole('button', { name: 'Toggle editor', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  await expect.poll(() => audio!.evaluate((el: HTMLAudioElement) => el.getAttribute('src'))).toBeNull();
  expect(await audio!.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
});

test('an upload finishing after an account change cannot update the audio block', async ({ page }) => {
  await seed(page, {}, { 'controlled-upload': 'true' });
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let started!: () => void;
  const received = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/fixtures/upload', async (route) => {
    started();
    await held;
    await route.fulfill({ json: { url: new URL('/fixtures/old-account.mp3', page.url()).href } });
  });
  await block(page).getByRole('button', { name: 'Upload an audio file', exact: true }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await received;
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  finish();
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(snapshot(page)).not.toContainText('old-account.mp3');
  await page.reload();
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(snapshot(page)).not.toContainText('old-account.mp3');
});

test('terminal upload quota persists after reload and suppresses Retry', async ({ page }) => {
  await seed(page, {}, { quota: 'self-hosted' });
  await block(page).getByRole('button', { name: 'Upload an audio file' }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await expect(snapshot(page)).toContainText('"upload_error":true');
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(block(page)).toContainText('Upload limit');
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('Flutter paste URL can convert directly into an audio embed', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = new URL('/fixtures/sample-3s.mp3?download=1', page.url()).href;
  await page.evaluate((value) => navigator.clipboard.writeText(value), url);
  await page.getByTestId('editor-content').click();
  await page.keyboard.press('ControlOrMeta+v');
  await page.getByTestId('paste-as-embed').click();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  await expect(snapshot(page)).toContainText('"name":"sample-3s.mp3"');
});

test('failed uploads retry the stored file after reload and keep multiple files ordered', async ({ page }) => {
  await seed(page, {}, { 'controlled-upload': '' });
  let attempts = 0;
  await page.route('**/fixtures/upload', (route) => {
    const { name } = route.request().postDataJSON();
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { url: new URL(`/fixtures/${name}`, page.url()).href } });
  });
  await block(page).getByRole('button', { name: 'Upload an audio file' }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.reload();
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  expect(attempts).toBe(2);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const buffer = await readFile(asset);
  await page
    .locator('input[type=file]')
    .setInputFiles(['First', 'Second'].map((name) => ({ name: `${name}.mp3`, mimeType: 'audio/mpeg', buffer })));
  await expect(block(page)).toHaveCount(2);
  await expect(block(page).nth(0)).toContainText('First.mp3');
  await expect(block(page).nth(1)).toContainText('Second.mp3');
});

test('native drop uploads once and uploaded audio has separate Open and Download actions', async ({ page }) => {
  await insert(page);
  const buffer = [...(await readFile(asset))];
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'dropped.mp3', { type: 'audio/mpeg' }));
    return data;
  }, buffer);
  await page.getByTestId('file-dropzone').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
  await expect(block(page)).toHaveCount(1);
  const menu = await more(page);
  const popupPromise = page.waitForEvent('popup');
  await menu.getByRole('button', { name: 'Open in browser', exact: true }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/dropped\.mp3/);
  await popup.close();
  await more(page);
  const downloadPromise = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('dropped.mp3');
});

test('empty Ask AI dismisses on Escape or outside click but preserves typed drafts', async ({ page }) => {
  await embed(page);
  const open = async () => {
    await block(page).hover();
    await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('audio-menu').getByRole('button', { name: 'Ask AI', exact: true }).click();
  };
  await open();
  const assistant = page.getByTestId('audio-assistant');
  await expect(assistant).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(assistant).toHaveCount(0);
  await open();
  await page.getByRole('button', { name: 'Remote edit', exact: true }).click();
  await expect(assistant).toHaveCount(0);
  await open();
  await assistant.getByRole('textbox').pressSequentially('Keep this question');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Remote edit', exact: true }).click();
  await expect(assistant.getByRole('textbox')).toHaveValue('Keep this question');
});

/** A successful writer answer: newline-delimited JSON, here in two text chunks. */
function writerStream(text: string) {
  const half = Math.ceil(text.length / 2);

  return {
    contentType: 'application/x-ndjson',
    body: `${JSON.stringify({ 1: text.slice(0, half) })}\n${JSON.stringify({ 1: text.slice(half) })}\n`,
  };
}

async function transcription(page: Page, exhausted = false) {
  const jobs: unknown[] = [];
  await page.route('**/api/workspace/*/usage-and-limit', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          ai_transcription_seconds: exhausted ? 1000 : 0,
          ai_transcription_seconds_limit: 1000,
          single_upload_limit: 25 * 1024 * 1024,
        },
      },
    })
  );
  await page.route('**/api/meeting/*/v2/transcribe-audio', (route) => {
    jobs.push(route.request().postDataJSON());
    return route.fulfill({ json: { code: 0, data: { id: 'audio-transcript', status: 'queued' } } });
  });
  await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
    route.fulfill({
      json: { code: 0, data: { id: 'audio-transcript', status: 'completed', text: 'We decided to launch on Friday.' } },
    })
  );
  await page.route('**/api/meeting/*/v2/get-paragraphs/*', (route) =>
    route.fulfill({ json: { code: 0, data: { paragraphs: [] } } })
  );
  return jobs;
}

for (const action of ['Transcript', 'Summarize audio', 'Translate transcript']) {
  test(`audio AI ${action} uses the actual transcript and inserts its result`, async ({ page }) => {
    const jobs = await transcription(page);
    const prompts: { text: string; format: unknown; metadata: { web_search_enabled?: boolean } }[] = [];
    await page.route('**/api/ai/*/v2/complete/stream', (route) => {
      prompts.push(route.request().postDataJSON());
      return route.fulfill(writerStream('Our launch is on Friday.'));
    });
    await embed(page);
    await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('audio-submenu').getByRole('button', { name: action, exact: true }).click();
    if (action === 'Translate transcript') {
      const languages = page.getByTestId('audio-language-menu');
      await expect(languages).toBeVisible();
      await languages.getByRole('button', { name: 'English', exact: true }).click();
    }
    const assistant = page.getByTestId('audio-assistant');
    const result = action === 'Transcript' ? 'We decided to launch on Friday.' : 'Our launch is on Friday.';
    await expect(assistant).toContainText(result);
    expect(jobs).toHaveLength(1);
    if (action === 'Transcript') expect(prompts).toHaveLength(0);
    else {
      expect(prompts[0].text).toContain('We decided to launch on Friday.');
      // Markdown output, grounded in the recording rather than the web.
      expect(prompts[0].format).toEqual({ output_content: 0, output_layout: 4 });
      expect(prompts[0].metadata.web_search_enabled).toBe(false);
    }
    if (action === 'Translate transcript') expect(prompts[0].text).toContain('into English');
    await assistant.getByRole('button', { name: 'Insert below', exact: true }).click();
    await expect(snapshot(page)).toContainText(result);
    await expect(block(page)).toHaveCount(1);
  });
}

test('one transcription serves Transcript, Summarize and a question, across reopened composers', async ({ page }) => {
  const jobs = await transcription(page);
  const prompts: { text: string; metadata: { web_search_enabled?: boolean } }[] = [];
  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    prompts.push(route.request().postDataJSON());
    return route.fulfill(writerStream('Our launch is on Friday.'));
  });
  await embed(page);
  const assistant = page.getByTestId('audio-assistant');
  const open = async (action: string) => {
    await block(page).hover();
    await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('audio-menu').getByRole('button', { name: action, exact: true }).click();
  };
  await open('Transcript');
  await expect(assistant).toContainText('We decided to launch on Friday.');
  await assistant.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(assistant).toHaveCount(0);
  await open('Summarize audio');
  await expect(assistant).toContainText('Our launch is on Friday.');
  await open('Ask AI');
  await assistant.getByRole('textbox').fill('When is the launch?');
  await assistant.getByRole('textbox').press('Enter');
  await expect(assistant).toContainText('Our launch is on Friday.');
  expect(jobs).toHaveLength(1);
  expect(prompts).toHaveLength(2);
  expect(prompts[1].text).toContain('When is the launch?');
  expect(prompts[1].text).toContain('We decided to launch on Friday.');
  // A free question keeps the composer's web search default.
  expect(prompts[1].metadata.web_search_enabled).toBe(true);
});

test('a server that reads transcript requests gets the transcript apart from the prompt and the conversation', async ({
  page,
}) => {
  const jobs = await transcription(page);
  const transcript = 'We decided to launch on Friday.';
  const requests: {
    text: string;
    completion_type: number;
    format: unknown;
    metadata: { rag_ids: unknown; transcript?: unknown; completion_history: { role: string; content: string }[] };
  }[] = [];
  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill(writerStream('Our launch is on Friday.'));
  });
  await seed(
    page,
    { url: new URL('/fixtures/sample-3s.mp3', page.url()).href, url_type: 'network' },
    { 'transcript-requests': '' }
  );
  const assistant = page.getByTestId('audio-assistant');
  const act = async (action: string, language?: string) => {
    await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('audio-submenu').getByRole('button', { name: action, exact: true }).click();
    if (language)
      await page.getByTestId('audio-language-menu').getByRole('button', { name: language, exact: true }).click();
  };
  const ask = async (question: string) => {
    await assistant.getByRole('textbox').fill(question);
    await assistant.getByRole('textbox').press('Enter');
  };

  await act('Summarize audio');
  await expect(assistant).toContainText('Our launch is on Friday.');
  // The text is empty: a writer that does not read the transcript field refuses
  // the request instead of answering about the page.
  expect(requests[0].text).toBe('');
  expect(requests[0].completion_type).toBe(7);
  expect(requests[0].format).toEqual({ output_content: 0, output_layout: 4 });
  expect(requests[0].metadata.transcript).toEqual({ task: 'summarize', text: transcript });
  // The page is not named as a source.
  expect(requests[0].metadata.rag_ids).toEqual([]);
  expect(requests[0].metadata.completion_history).toEqual([]);

  // A follow-up is answered from the same transcript, and the conversation holds no copy of it.
  await ask('When is the launch?');
  await expect.poll(() => requests.length).toBe(2);
  await expect(assistant.getByRole('button', { name: 'Insert below', exact: true })).toBeEnabled();
  expect(requests[1].text).toBe('');
  expect(requests[1].metadata.transcript).toEqual({ task: 'answer', text: transcript, question: 'When is the launch?' });
  expect(requests[1].metadata.completion_history).toHaveLength(2);
  expect(requests[1].metadata.completion_history[1]).toEqual({ role: 'ai', content: 'Our launch is on Friday.' });
  expect(JSON.stringify(requests[1].metadata.completion_history)).not.toContain(transcript);

  await act('Translate transcript', 'Français');
  await expect.poll(() => requests.length).toBe(3);
  await expect(assistant).toContainText('Our launch is on Friday.');
  expect(requests[2].text).toBe('');
  expect(requests[2].metadata.transcript).toEqual({ task: 'translate', text: transcript, target_language: 'Français' });
  expect(requests[2].metadata.completion_history).toEqual([]);

  // The transcript itself needs no writer. A question after it starts a conversation of its own.
  await act('Transcript');
  await expect(assistant).toContainText(transcript);
  expect(requests).toHaveLength(3);
  await ask('Who decided?');
  await expect.poll(() => requests.length).toBe(4);
  expect(requests[3].metadata.transcript).toEqual({ task: 'answer', text: transcript, question: 'Who decided?' });
  expect(requests[3].metadata.completion_history).toEqual([]);
  expect(jobs).toHaveLength(1);
});

test('an open conversation keeps its request shape when the server starts reading transcript requests', async ({
  page,
}) => {
  const jobs = await transcription(page);
  const transcript = 'We decided to launch on Friday.';
  const requests: { text: string; metadata: { transcript?: unknown; completion_history: unknown[] } }[] = [];
  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill(writerStream('Our launch is on Friday.'));
  });
  await embed(page);
  const assistant = page.getByTestId('audio-assistant');
  const summarize = async () => {
    await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('audio-submenu').getByRole('button', { name: 'Summarize audio', exact: true }).click();
  };

  await summarize();
  await expect(assistant).toContainText('Our launch is on Friday.');
  expect(requests[0].text).toContain(transcript);
  expect(requests[0].metadata.transcript).toBeUndefined();

  // The server is upgraded while the conversation is open.
  await page.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent('test-server-info', { detail: { ai_features: ['transcript_completion_v1'] } })
    )
  );
  await assistant.getByRole('textbox').fill('When is the launch?');
  await assistant.getByRole('textbox').press('Enter');
  await expect.poll(() => requests.length).toBe(2);
  // The conversation already holds the transcript: it must not travel beside it as well.
  expect(requests[1].metadata.transcript).toBeUndefined();
  expect(requests[1].text).toBe('When is the launch?');
  expect(JSON.stringify(requests[1]).split(transcript)).toHaveLength(2);
  await expect(assistant.getByRole('button', { name: 'Insert below', exact: true })).toBeEnabled();

  // A conversation opened after the upgrade uses the new shape.
  await assistant.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(assistant).toHaveCount(0);
  await summarize();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2].text).toBe('');
  expect(requests[2].metadata.transcript).toEqual({ task: 'summarize', text: transcript });
  expect(jobs).toHaveLength(1);
});

test('a recording the transcription service found no speech in says so', async ({ page }) => {
  const jobs = await transcription(page);
  await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          id: 'audio-transcript',
          status: 'error',
          error: 'language_detection cannot be performed on files with no spoken audio.',
          error_reason: 'TRANSCRIPTION_NO_SPEECH',
        },
      },
    })
  );
  await embed(page);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
  const alert = page.getByTestId('audio-assistant').getByRole('alert');
  await expect(alert).toContainText('No speech was found in this recording.');
  // The provider's own English stays a diagnostic.
  await expect(alert).not.toContainText('language_detection');
  expect(jobs).toHaveLength(1);
});

test('a failed transcription is explained in the server\'s words for a reason this app does not bundle', async ({
  page,
}) => {
  const jobs = await transcription(page);
  const wording = "We couldn't download this recording. Check that it still exists and that its link hasn't expired.";
  await page.route('**/api/error-messages*', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          schema_version: 1,
          locale: 'en',
          reasons: { TRANSCRIPTION_SOURCE_UNAVAILABLE: wording },
          codes: {},
        },
      },
    })
  );
  await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          id: 'audio-transcript',
          status: 'error',
          error: 'Download error, unable to download the file. The file may be private or the link expired.',
          error_reason: 'TRANSCRIPTION_SOURCE_UNAVAILABLE',
        },
      },
    })
  );
  const catalog = page.waitForResponse('**/api/error-messages*');
  await seed(
    page,
    { url: new URL('/fixtures/sample-3s.mp3', page.url()).href, url_type: 'network' },
    { 'error-catalog': '' }
  );
  await catalog;
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-submenu').getByRole('button', { name: 'Transcript', exact: true }).click();
  const alert = page.getByTestId('audio-assistant').getByRole('alert');
  await expect(alert).toContainText(wording);
  // The provider's own English stays a diagnostic.
  await expect(alert).not.toContainText('Download error');
  expect(jobs).toHaveLength(1);
});

test('a linked WMA recording is submitted for transcription', async ({ page }) => {
  const jobs = (await transcription(page)) as { audio_url: string }[];
  const bytes = await readFile(asset);
  await page.route('**/fixtures/*.wma*', (route) => route.fulfill({ contentType: 'audio/x-ms-wma', body: bytes }));
  const url = new URL('/fixtures/board-call.wma', page.url()).href;
  await seed(page, { url, url_type: 'network' });
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-submenu').getByRole('button', { name: 'Transcript', exact: true }).click();
  // The provider decodes WMA itself; the browser does not have to.
  await expect(page.getByTestId('audio-assistant')).toContainText('We decided to launch on Friday.');
  expect(jobs).toHaveLength(1);
  expect(jobs[0].audio_url).toBe(url);
});

test('audio AI follows the server transcription capability; empty blocks keep general Ask AI', async ({ page }) => {
  await seed(
    page,
    { url: new URL('/fixtures/sample-3s.mp3', page.url()).href, url_type: 'network' },
    { 'meeting-disabled': '' }
  );
  await block(page).hover();
  await expect(block(page).getByRole('button', { name: 'Audio options', exact: true })).toBeVisible();
  await expect(block(page).getByRole('button', { name: 'Ask AI', exact: true })).toHaveCount(0);
  const menu = await more(page);
  await expect(menu.getByRole('button', { name: 'Ask AI', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await seed(page, {}, { 'meeting-disabled': '' });
  await expect((await more(page)).getByRole('button', { name: 'Ask AI', exact: true })).toBeVisible();
});

test('self-hosted transcription skips the hosted usage check', async ({ page }) => {
  const jobs = await transcription(page);
  let usage = 0;
  await page.route('**/api/workspace/*/usage-and-limit', (route) => {
    usage++;
    return route.fulfill({ status: 404, body: '' });
  });
  await seed(
    page,
    { url: new URL('/fixtures/sample-3s.mp3', page.url()).href, url_type: 'network' },
    { hosting: 'self-hosted' }
  );
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByTestId('audio-assistant')).toContainText('We decided to launch on Friday.');
  expect(jobs).toHaveLength(1);
  expect(usage).toBe(0);
});

test('AI respects transcription quota before submitting an audio job', async ({ page }) => {
  const jobs = await transcription(page, true);
  await embed(page);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('audio-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByTestId('audio-assistant').getByRole('alert')).toBeVisible();
  expect(jobs).toHaveLength(0);
});

for (const change of ['account', 'source']) {
  test(`a ${change} change discards the previous audio transcription without restarting it`, async ({ page }) => {
    const jobs = await transcription(page);
    await embed(page);
    const open = async () => {
      await block(page).hover();
      await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
      await page.getByTestId('audio-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
    };
    await open();
    const assistant = page.getByTestId('audio-assistant');
    await expect(assistant).toContainText('We decided to launch on Friday.');
    expect(jobs).toHaveLength(1);
    if (change === 'account') await page.getByRole('button', { name: 'Switch account', exact: true }).click();
    else
      await page.evaluate(() =>
        document.dispatchEvent(
          new CustomEvent('test-audio-update', {
            detail: { url: new URL('/fixtures/replacement.mp3', location.href).href },
          })
        )
      );
    await expect(assistant).toHaveCount(0);
    await expect(block(page).getByRole('slider', { name: 'Seek audio', exact: true })).toBeEnabled();
    expect(jobs).toHaveLength(1);
    await open();
    await expect(assistant).toContainText('We decided to launch on Friday.');
    expect(jobs).toHaveLength(2);
  });
}

test('toolbar icons stay white on hover and keyboard/hover submenus remain reachable', async ({ page }, info) => {
  await embed(page);
  await block(page).hover();
  const toolbar = block(page).locator('.audio-toolbar');
  for (const button of await toolbar.getByRole('button').all()) {
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
    await button.hover();
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
  }
  await toolbar.screenshot({ path: info.outputPath('audio-toolbar.png') });
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).hover();
  const sub = page.getByTestId('audio-submenu');
  await expect(sub).toBeVisible();
  await sub.getByRole('button', { name: 'Translate transcript', exact: true }).hover();
  await expect(page.getByTestId('audio-language-menu')).toBeVisible();
  await sub.getByRole('button', { name: 'Translate transcript', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('audio-language-menu').getByRole('button', { name: 'English', exact: true })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('audio-language-menu')).toHaveCount(0);
  await expect(sub.getByRole('button', { name: 'Translate transcript', exact: true })).toBeFocused();
});

test('captions preserve native IME composition, selection replacement and removal', async ({ page }) => {
  await embed(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Audio caption' });
  await caption.pressSequentially('My caption');
  await caption.press('Home');
  for (let i = 0; i < 3; i++) await caption.press('ArrowRight');
  // This CDP session belongs exclusively to this Playwright-launched test page.
  const input = await page.context().newCDPSession(page);
  await input.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await expect(caption).toHaveValue('My nicaption');
  await input.send('Input.imeSetComposition', { text: '你好', selectionStart: 2, selectionEnd: 2 });
  await input.send('Input.insertText', { text: '你好' });
  await input.detach();
  await caption.press('Enter');
  await caption.pressSequentially('second line ');
  await expect(caption).toHaveValue('My 你好\nsecond line caption');
  await page.reload();
  await expect(caption).toHaveValue('My 你好\nsecond line caption');
  await caption.press('ControlOrMeta+a');
  await caption.pressSequentially('replacement');
  await expect(caption).toHaveValue('replacement');
  await caption.press('Backspace');
  await expect(caption).toHaveValue('replacemen');
  await (await more(page)).getByRole('button', { name: 'Remove caption', exact: true }).click();
  await expect(caption).toHaveCount(0);
  await page.reload();
  await expect(caption).toHaveCount(0);
});
