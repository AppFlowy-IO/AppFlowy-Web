import { readFile } from 'node:fs/promises';

import { Page } from '@playwright/test';

import { asset, block, embed, expect, fixturePath, insert, more, snapshot, test } from '../../support/video';

async function seed(page: Page, data: Record<string, unknown>, options: Record<string, string> = {}) {
  await page.evaluate(() => localStorage.removeItem('video-fixture'));
  const query = new URLSearchParams({
    ...options,
    seed: JSON.stringify({ type: 'video', data, children: [{ type: 'text', children: [{ text: '' }] }] }),
  });
  await page.goto(new URL(`${fixturePath}?${query}`, page.url()).href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
}

async function upload(page: Page, name = 'sample.mp4') {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'video/mp4', buffer: await readFile(asset) });
  await expect(block(page).first().getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
}

test('Flutter slash insertion opens the Figma upload picker and auto-uploads a chosen file', async ({ page }, info) => {
  await insert(page);
  const picker = page.getByTestId('video-uploader');
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await expect(picker).toHaveCSS('width', '400px');
  const dropzone = picker.getByRole('button', { name: 'Drag & drop a file, click to Upload.', exact: true });
  await expect(dropzone).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  const uploadButton = picker.getByRole('button', { name: 'Upload', exact: true });
  await expect(uploadButton).toBeVisible();
  await expect(uploadButton).toHaveCSS('height', '32px');
  expect(
    await uploadButton.evaluate((element) => {
      const expected = document.createElement('span');
      expected.style.backgroundColor = 'var(--fill-theme-thick)';
      element.appendChild(expected);
      const matches = getComputedStyle(element).backgroundColor === getComputedStyle(expected).backgroundColor;
      expected.remove();
      return matches;
    })
  ).toBe(true);
  await expect(block(page).locator('.video-block')).toHaveAttribute('data-selected', 'false');
  await picker.screenshot({ path: info.outputPath('upload.png') });
  const choosing = page.waitForEvent('filechooser');
  await dropzone.click();
  await (await choosing).setFiles(asset);
  await expect(picker).toHaveCount(0);
  await expect(snapshot(page)).toContainText('"url_type":"cloud"');
  await expect(block(page).locator('.video-player')).toHaveAttribute('data-ready', 'true');
  await block(page).screenshot({ path: info.outputPath('uploaded.png') });
  await page.reload();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
});

test('Flutter embedded video plays, pauses, seeks, changes volume and all playback speeds', async ({ page }) => {
  await embed(page);
  const video = block(page).locator('.video-preview > video');
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(false);
  await block(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  const seek = block(page).getByRole('slider', { name: 'Seek video', exact: true });
  await seek.focus();
  await seek.press('ArrowRight');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0);
  await block(page).getByRole('button', { name: 'Volume', exact: true }).click();
  const volume = page.getByRole('slider', { name: 'Volume', exact: true });
  await volume.focus();
  await volume.press('Home');
  await volume.press('ArrowUp');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.volume)).toBeCloseTo(0.01);
  await page.keyboard.press('Escape');
  for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
    await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    await page.getByRole('menuitemradio', { name: rate === 1 ? 'Default' : `${rate}x`, exact: true }).click();
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.playbackRate)).toBe(rate);
  }
  await seek.focus();
  await seek.press('End');
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime < 2)).toBe(true);
});

for (const replacing of [false, true]) {
  test(`invalid video links show inline feedback and a toast, then accept correction (replacing=${replacing})`, async ({
    page,
  }, info) => {
    if (replacing) {
      await embed(page);
      await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    } else await insert(page);
    await page.getByRole('tab', { name: 'Embed Link' }).click();
    const picker = page.getByTestId('video-uploader');
    const input = picker.getByRole('textbox');
    const submit = picker.getByRole('button', { name: 'Embed', exact: true });
    const sourceBefore = await snapshot(page).textContent();
    const url = new URL('/fixtures/corrected.mp4', page.url()).href;
    await input.clear();
    await expect(submit).toBeDisabled();
    await input.pressSequentially(`(${url}`);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription("This video link isn't valid.");
    await expect(picker.getByRole('alert')).toHaveText("This video link isn't valid.");
    await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toHaveText(
      "This video link isn't valid."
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
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(url);
    await page.reload();
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(url);
  });
}

test('Flutter non-video links become bookmarks and unsafe URLs show validation feedback', async ({ page }) => {
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link' }).click();
  const picker = page.getByTestId('video-uploader');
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
  await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toHaveText("This video link isn't valid.");
  await expect(snapshot(page)).toHaveText(sourceBefore!);
  await input.fill('https://example.com/article');
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  await expect(snapshot(page)).toContainText('"url":"https://example.com/article"');
  await expect(page.locator('[data-sonner-toast][data-type="warning"]')).toContainText('saved as a bookmark');
});

for (const trigger of ['six-dot', 'three-dot']) {
  test(`${trigger} Replace selects the entire embedded URL without interrupting edits`, async ({ page }) => {
    const originalUrl = new URL('/fixtures/sample.mp4', page.url()).href;
    const replacementUrl = new URL('/fixtures/replacement.mp4', page.url()).href;
    await embed(page, originalUrl);
    const openReplace = async () => {
      if (trigger === 'six-dot') {
        await block(page).hover();
        await page.getByTestId('drag-block').click();
      } else await more(page);
      await page.getByTestId('video-menu').getByRole('button', { name: 'Replace', exact: true }).click();
      await page.getByRole('tab', { name: 'Embed Link' }).click();
    };
    const input = page.getByTestId('video-uploader').getByRole('textbox');
    const selection = () => input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
    await openReplace();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(originalUrl);
    await expect.poll(selection).toEqual([0, originalUrl.length]);

    // Real typing replaces the selection and continues at the user's caret.
    await input.pressSequentially(`${replacementUrl}?version=1`);
    await expect(input).toHaveValue(`${replacementUrl}?version=1`);
    await input.press('ArrowLeft');
    await input.pressSequentially('2');
    const draft = `${replacementUrl}?version=21`;
    await expect(input).toHaveValue(draft);
    await expect.poll(selection).toEqual([draft.length - 1, draft.length - 1]);

    await page.getByRole('tab', { name: 'Upload', exact: true }).click();
    await page.getByRole('tab', { name: 'Embed Link' }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(draft);
    await expect.poll(selection).toEqual([0, draft.length]);

    await page.keyboard.press('Escape');
    await openReplace();
    await expect(input).toHaveValue(originalUrl);
    await expect.poll(selection).toEqual([0, originalUrl.length]);
    await input.pressSequentially(replacementUrl);
    await input.press('Enter');
    await expect(page.getByTestId('video-uploader')).toHaveCount(0);
    await expect(snapshot(page)).toContainText(replacementUrl);
    await page.reload();
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(replacementUrl);
  });
}

test('Flutter replace uploads immediately and uploaded sources have an empty focused link field', async ({ page }) => {
  await insert(page);
  await upload(page);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('tab', { name: 'Embed Link' }).click();
  await expect(page.getByTestId('video-uploader').getByRole('textbox')).toHaveValue('');
  await expect(page.getByTestId('video-uploader').getByRole('textbox')).toBeFocused();
  await page.getByRole('tab', { name: 'Upload', exact: true }).click();
  await upload(page, 'Replacement.mp4');
  await expect(block(page).locator('.video-preview > video')).toHaveAttribute('aria-label', 'Replacement.mp4');
  await expect(snapshot(page)).not.toContainText('sample.mp4');
});

for (const replacement of ['video', 'bookmark', 'upload']) {
  test(`a stale ${replacement} picker cannot overwrite a newer video source`, async ({ page }) => {
    await embed(page);
    await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
    const picker = page.getByTestId('video-uploader');
    if (replacement !== 'upload') {
      await picker.getByRole('tab', { name: 'Embed Link' }).click();
      await picker
        .getByRole('textbox')
        .fill(
          replacement === 'video'
            ? new URL('/fixtures/stale.mp4', page.url()).href
            : 'https://example.com/stale-bookmark'
        );
    }
    const newerUrl = new URL('/fixtures/collaborator.mp4', page.url()).href;
    await page.evaluate(
      (url) =>
        document.dispatchEvent(
          new CustomEvent('test-video-update', {
            detail: { url, name: 'Collaborator video', caption: 'Keep this caption' },
          })
        ),
      newerUrl
    );
    await expect(snapshot(page)).toContainText(newerUrl);
    if (replacement === 'upload') await page.locator('input[type=file]').setInputFiles(asset);
    else await picker.getByRole('button', { name: 'Embed', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast][data-type="warning"]')).toContainText(
      'This video has changed. Please reopen Replace.'
    );
    await expect(snapshot(page)).toContainText(newerUrl);
    await expect(snapshot(page)).toContainText('Keep this caption');
    await page.reload();
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await expect(snapshot(page)).toContainText(newerUrl);
    await expect(block(page).getByRole('textbox', { name: 'Video caption' })).toHaveValue('Keep this caption');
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
    const menu = page.getByTestId('video-menu');
    await expect(menu).toHaveCSS('width', '240px');
    await expect(block(page).locator('.video-block')).toHaveAttribute('data-selected', 'true');
    const surface = block(page).locator('.video-selection-surface');
    await expect.poll(() => surface.evaluate((el) => getComputedStyle(el, '::after').content)).not.toBe('none');
    await expect(surface).toHaveCSS('outline-style', 'none');
    const labels = await menu.getByRole('button').allTextContents();
    await menu.getByRole('button', { name: 'Delete', exact: true }).hover();
    await menu.screenshot({ path: info.outputPath(`menu-${empty}.png`) });
    await page.keyboard.press('Escape');
    await expect(block(page).locator('.video-block')).toHaveAttribute('data-selected', 'false');
    await more(page);
    expect(await menu.getByRole('button').allTextContents()).toEqual(labels);
    await page.keyboard.press('Escape');
    if (empty) {
      await block(page).getByRole('button', { name: 'Upload or embed a video', exact: true }).click();
      await expect(block(page).locator('.video-block')).toHaveAttribute('data-selected', 'false');
      await expect(block(page).locator('.video-block')).toHaveAttribute('data-upload-open', 'true');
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
  const sub = (await page.getByTestId('video-submenu').boundingBox())!;
  expect(sub.x).toBeGreaterThanOrEqual(0);
  expect(sub.x + sub.width).toBeLessThanOrEqual(650);
  await page.keyboard.press('Escape');
  await menu.getByRole('button', { name: 'Replace', exact: true }).click();
  const picker = page.getByTestId('video-uploader');
  await expect(
    picker.getByRole('button', { name: 'Drag & drop a file, click to Upload.', exact: true })
  ).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});

test('caption edits keep the caret, persist, reflect external edits, and do not reload playback', async ({ page }) => {
  await embed(page);
  await block(page)
    .locator('.video-preview > video')
    .evaluate((el: HTMLVideoElement) => {
      el.dataset.loads = '0';
      el.addEventListener('loadstart', () => {
        el.dataset.loads = String(Number(el.dataset.loads) + 1);
      });
    });
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Video caption' });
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
  await expect(block(page).locator('.video-preview > video')).toHaveAttribute('data-loads', '0');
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
  await expect(block(page).nth(1).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  await block(page).nth(1).hover();
  await block(page).nth(1).getByRole('button', { name: 'Video options' }).click();
  await page.getByTestId('video-menu').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(block(page)).toHaveCount(1);
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect
    .poll(() =>
      block(page)
        .locator('.video-preview > video')
        .evaluate((el: HTMLVideoElement) => el.paused)
    )
    .toBe(false);
});

test('copy actions show shared success toasts and pasted block mentions use the video filename', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await embed(page);
  await (await more(page)).getByRole('button', { name: 'Copy link to original', exact: true }).click();
  await expect(page.locator('[data-sonner-toast][data-type="success"]').last()).toHaveText('Copied to clipboard');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('sample.mp4');
  await (await more(page)).getByRole('button', { name: 'Copy link to block', exact: true }).click();
  const editor = page.getByTestId('editor-content');
  const bounds = (await editor.boundingBox())!;
  await editor.click({ position: { x: 20, y: bounds.height - 200 } });
  await editor.locator('[data-block-type="paragraph"]').last().click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(editor.locator('.mention-content')).toHaveText('sample.mp4');
  await expect(editor.locator('.mention-content')).toHaveCSS('max-width', '330px');
});

for (const trigger of ['three-dot', 'six-dot'] as const) {
  const openMenu = async (page: Page) => {
    if (trigger === 'three-dot') return more(page);
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    const controls = page.getByTestId('hover-controls');
    // The player renders independently of the lazy editor toolbar. A hover sent
    // before that toolbar mounts cannot reveal its six-dot handle.
    await expect(controls).toBeAttached();
    // Hover the player, not the caption/seek controls in the block's center.
    await page.getByTestId('video-player').hover({ position: { x: 8, y: 24 } });
    await expect(controls).toHaveCSS('opacity', '1');
    const handle = (await controls.getByTestId('drag-block').boundingBox())!;
    await page.mouse.click(handle.x + handle.width / 2, handle.y + handle.height / 2);
    return page.getByTestId('video-menu');
  };

  test(`${trigger}: turn into Page preserves video and caption with immediate keyboard undo and redo`, async ({
    page,
  }) => {
    if (trigger === 'six-dot') {
      await expect(page.getByTestId('hover-controls')).toBeAttached();
      // A seeded video can become playable before the lazy toolbar bundle mounts.
      // Delay only the seeded navigation, not the initial fixture or final reload.
      await page.route(
        '**/src/components/editor/EditorOverlay.tsx',
        async (route) => {
          await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
          await new Promise((resolve) => setTimeout(resolve, 1000));
          await route.continue();
        },
        { times: 1 }
      );
    }
    await seed(page, {
      url: new URL('/fixtures/sample.mp4', page.url()).href,
      url_type: 'network',
      name: 'Recording',
      caption: 'Our notes',
    });
    await (await openMenu(page)).getByRole('button', { name: 'Turn into', exact: true }).click();
    await page.getByTestId('video-submenu').getByRole('button', { name: 'Page', exact: true }).click();
    await expect(block(page)).toHaveCount(0);
    await expect(page.getByTestId('video-created-page')).toContainText('Our notes');
    await expect(page.getByTestId('video-created-page')).toContainText('Recording');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(block(page)).toHaveCount(1);
    await expect(block(page).locator('.video-preview > video')).toHaveAttribute('aria-label', 'Recording');
    await expect(block(page).getByRole('textbox', { name: 'Video caption' })).toHaveValue('Our notes');
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(block(page)).toHaveCount(0);
    await expect(snapshot(page)).toContainText('video-child-page');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(block(page)).toHaveCount(1);
    await expect(page.getByTestId('video-opened-page')).toHaveText('');
    await page.reload();
    await expect(block(page).getByRole('textbox', { name: 'Video caption' })).toHaveValue('Our notes');
  });

  for (const width of [1280, 650]) {
    test(`${trigger}: Turn into closes on pointer exit while its submenu stays reachable at width ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await embed(page);
      const menu = await openMenu(page);
      const turn = menu.getByRole('button', { name: 'Turn into', exact: true });
      const sub = page.getByTestId('video-submenu');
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
      const languages = page.getByTestId('video-language-menu');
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
  await expect(block(page).getByRole('button', { name: 'Video options' })).toHaveCount(0);
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect
    .poll(() =>
      block(page)
        .locator('.video-preview > video')
        .evaluate((el: HTMLVideoElement) => el.paused)
    )
    .toBe(false);
});

test('failed preview retries without discarding the source', async ({ page }) => {
  await page.route('**/fixtures/broken.mp4', (route) => route.fulfill({ status: 503 }));
  await seed(page, { url: new URL('/fixtures/broken.mp4', page.url()).href, url_type: 'network' });
  await expect(block(page).getByRole('alert')).toContainText('Oops! Something went wrong.');
  await page.unroute('**/fixtures/broken.mp4');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
});

test('Retry keeps the selected playback speed in sync with the native player', async ({ page }) => {
  await embed(page);
  const video = block(page).locator('.video-preview > video');
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '2x', exact: true }).click();
  await expect(video).toHaveJSProperty('playbackRate', 2);
  await video.dispatchEvent('error');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: '2x', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(video).toHaveJSProperty('playbackRate', 2);
});

for (const control of ['speed', 'volume']) {
  test(`Retry does not resurrect a detached ${control} popover`, async ({ page }) => {
    await embed(page);
    const video = block(page).locator('.video-preview > video');
    const popup =
      control === 'speed'
        ? page.getByRole('menu', { name: 'Playback speed' })
        : page.getByRole('slider', { name: 'Volume', exact: true });
    if (control === 'speed') await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    else await block(page).getByRole('button', { name: 'Volume', exact: true }).click();
    await expect(popup).toBeVisible();
    await video.dispatchEvent('error');
    await expect(popup).toHaveCount(0);
    await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    await expect(popup).toHaveCount(0);
    if (control === 'speed') await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
    else await block(page).getByRole('button', { name: 'Volume', exact: true }).click();
    await expect(popup).toBeVisible();
  });
}

test('protected video Retry acquires a fresh blob and retains its playback speed', async ({ page }) => {
  const bytes = await readFile(asset);
  let downloads = 0;
  await page.addInitScript(() => {
    window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: location.origin };
  });
  await page.route('**/api/file_storage/*/v1/blob/*/recording.mp4', (route) => {
    downloads++;
    return route.fulfill({ contentType: 'video/mp4', body: bytes });
  });
  await seed(page, {
    url: new URL('/api/file_storage/workspace/v1/blob/view/recording.mp4', page.url()).href,
    url_type: 'cloud',
  });
  const video = block(page).locator('.video-preview > video');
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  const original = await video.getAttribute('src');
  expect(original).toMatch(/^blob:/);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Playback speed', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '1.5x', exact: true }).click();
  await video.dispatchEvent('error');
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(video).not.toHaveAttribute('src', original!);
  await expect(video).toHaveAttribute('src', /^blob:/);
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  await expect(video).toHaveJSProperty('playbackRate', 1.5);
  expect(downloads).toBe(2);
});

test('unmounting a playing block releases its native video resource', async ({ page }) => {
  await embed(page);
  const video = await block(page).locator('.video-preview > video').elementHandle();
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect.poll(() => video!.evaluate((el: HTMLVideoElement) => el.paused)).toBe(false);
  await page.getByRole('button', { name: 'Toggle editor', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  await expect.poll(() => video!.evaluate((el: HTMLVideoElement) => el.getAttribute('src'))).toBeNull();
  expect(await video!.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
});

test('a failed preview releases its removed decoder before Retry', async ({ page }) => {
  await embed(page);
  const video = await block(page).locator('.video-preview > video').elementHandle();
  await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
  await expect.poll(() => video!.evaluate((el: HTMLVideoElement) => el.paused)).toBe(false);
  await video!.dispatchEvent('error');
  await expect(block(page).getByRole('alert')).toBeVisible();
  await expect.poll(() => video!.evaluate((el) => el.getAttribute('src'))).toBeNull();
  expect(await video!.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
});

test('an upload finishing after an account change cannot update the video block', async ({ page }) => {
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
    await route.fulfill({ json: { url: new URL('/fixtures/old-account.mp4', page.url()).href } });
  });
  await block(page).getByRole('button', { name: 'Upload or embed a video', exact: true }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await received;
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  finish();
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(snapshot(page)).not.toContainText('old-account.mp4');
  await page.reload();
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(snapshot(page)).not.toContainText('old-account.mp4');
});

test('terminal upload quota persists after reload and suppresses Retry', async ({ page }) => {
  await seed(page, {}, { quota: 'self-hosted' });
  await block(page).getByRole('button', { name: 'Upload or embed a video' }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await expect(snapshot(page)).toContainText('"upload_error":true');
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(block(page)).toContainText('Upload limit');
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('Flutter paste URL can convert directly into an video embed', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = new URL('/fixtures/sample.mp4?download=1', page.url()).href;
  await page.evaluate((value) => navigator.clipboard.writeText(value), url);
  await page.getByTestId('editor-content').click();
  await page.keyboard.press('ControlOrMeta+v');
  await page.getByTestId('paste-as-embed').click();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  await expect(block(page).locator('.video-preview > video')).toHaveAttribute('aria-label', 'sample.mp4');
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
  await block(page).getByRole('button', { name: 'Upload or embed a video' }).click();
  await page.locator('input[type=file]').setInputFiles(asset);
  await expect(block(page).getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.reload();
  await block(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  expect(attempts).toBe(2);
  await (await more(page)).getByRole('button', { name: 'Replace', exact: true }).click();
  const buffer = await readFile(asset);
  await page
    .locator('input[type=file]')
    .setInputFiles(['First', 'Second'].map((name) => ({ name: `${name}.mp4`, mimeType: 'video/mp4', buffer })));
  await expect(block(page)).toHaveCount(2);
  await expect(block(page).nth(0).locator('.video-preview > video')).toHaveAttribute('aria-label', 'First.mp4');
  await expect(block(page).nth(1).locator('.video-preview > video')).toHaveAttribute('aria-label', 'Second.mp4');
});

test('native drop uploads once and uploaded video has separate Open and Download actions', async ({ page }) => {
  await insert(page);
  const buffer = [...(await readFile(asset))];
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'dropped.MP4', { type: 'video/mp4' }));
    return data;
  }, buffer);
  await page.getByTestId('file-dropzone').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
  await expect(block(page)).toHaveCount(1);
  const menu = await more(page);
  const popupPromise = page.waitForEvent('popup');
  await menu.getByRole('button', { name: 'Open in browser', exact: true }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/dropped\.MP4/);
  await popup.close();
  await more(page);
  const downloadPromise = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('dropped.MP4');
});

for (const trigger of ['toolbar', 'menu']) {
  test(`${trigger} download cancels when the video account changes`, async ({ page }) => {
    const url = new URL('/fixtures/download-review.mp4', page.url()).href;
    await seed(page, { url, url_type: 'cloud', name: 'Download review.mp4' });
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    let started!: () => void;
    const requested = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(url, async (route) => {
      if (route.request().resourceType() !== 'fetch') return route.fallback();
      started();
      await held;
      await route.fulfill({ path: asset, contentType: 'video/mp4' }).catch(() => undefined);
    });
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    try {
      if (trigger === 'menu') await more(page);
      else await block(page).hover();
      const target = trigger === 'menu' ? page.getByTestId('video-menu') : block(page);
      await target.getByRole('button', { name: 'Download', exact: true }).click();
      await requested;
      const cancelled = page.waitForEvent('requestfailed', {
        predicate: (request) => request.url() === url && request.resourceType() === 'fetch',
        timeout: 15_000,
      });
      await page.getByRole('button', { name: 'Switch account', exact: true }).click();
      await cancelled;
      expect(downloads).toEqual([]);
    } finally {
      release();
    }
  });
}

test('empty Ask AI dismisses on Escape or outside click but preserves typed drafts', async ({ page }) => {
  await embed(page);
  const open = async () => {
    await block(page).hover();
    await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('video-menu').getByRole('button', { name: 'Ask AI', exact: true }).click();
  };
  await open();
  const assistant = page.getByTestId('video-assistant');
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
    return route.fulfill({ json: { code: 0, data: { id: 'video-transcript', status: 'queued' } } });
  });
  await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
    route.fulfill({
      json: { code: 0, data: { id: 'video-transcript', status: 'completed', text: 'We decided to launch on Friday.' } },
    })
  );
  await page.route('**/api/meeting/*/v2/get-paragraphs/*', (route) =>
    route.fulfill({ json: { code: 0, data: { paragraphs: [] } } })
  );
  return jobs;
}

for (const action of ['Transcript', 'Summarize video', 'Translate transcript']) {
  test(`video AI ${action} uses the actual transcript and inserts its result`, async ({ page }) => {
    const jobs = await transcription(page);
    const prompts: { text: string }[] = [];
    await page.route('**/api/ai/*/v2/complete/stream', (route) => {
      prompts.push(route.request().postDataJSON());
      return route.fulfill({ json: { '1': 'Our launch is on Friday.' } });
    });
    await embed(page);
    await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('video-submenu').getByRole('button', { name: action, exact: true }).click();
    if (action === 'Translate transcript') {
      const languages = page.getByTestId('video-language-menu');
      await expect(languages).toBeVisible();
      await languages.getByRole('button', { name: 'English', exact: true }).click();
    }
    const assistant = page.getByTestId('video-assistant');
    const result = action === 'Transcript' ? 'We decided to launch on Friday.' : 'Our launch is on Friday.';
    await expect(assistant).toContainText(result);
    expect(jobs).toHaveLength(1);
    if (action === 'Transcript') expect(prompts).toHaveLength(0);
    else expect(prompts[0].text).toContain('We decided to launch on Friday.');
    if (action === 'Translate transcript') expect(prompts[0].text).toContain('into English');
    await assistant.getByRole('button', { name: 'Insert below', exact: true }).click();
    await expect(snapshot(page)).toContainText(result);
    await expect(block(page)).toHaveCount(1);
  });
}

test('AI respects transcription quota before submitting an video job', async ({ page }) => {
  const jobs = await transcription(page, true);
  await embed(page);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('video-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByTestId('video-assistant').getByRole('alert')).toBeVisible();
  expect(jobs).toHaveLength(0);
});

for (const action of ['Transcript', 'Summarize video', 'Ask AI']) {
  test(`video AI ${action} rejects empty evidence instead of generating content`, async ({ page }) => {
    await transcription(page);
    await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
      route.fulfill({ json: { code: 0, data: { id: 'video-transcript', status: 'completed', text: '  \n ' } } })
    );
    const prompts: unknown[] = [];
    await page.route('**/api/ai/*/v2/complete/stream', (route) => {
      prompts.push(route.request().postDataJSON());
      return route.fulfill({ json: { '1': 'This answer has no supporting transcript.' } });
    });
    await embed(page);
    await block(page).hover();
    await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
    await page.getByTestId('video-menu').getByRole('button', { name: action, exact: true }).click();
    const assistant = page.getByTestId('video-assistant');
    if (action === 'Ask AI') {
      await assistant.getByRole('textbox').pressSequentially('What does this video say?');
      await assistant.getByRole('textbox').press('Enter');
    }
    await expect(assistant.getByRole('alert')).toContainText('No speech was found');
    await expect(assistant.getByRole('button', { name: 'Insert below', exact: true })).toBeDisabled();
    expect(prompts).toHaveLength(0);
  });
}

test('video AI uses paragraph evidence when the transcript text is whitespace', async ({ page }) => {
  await transcription(page);
  await page.route('**/api/meeting/*/v2/get-transcript/*', (route) =>
    route.fulfill({ json: { code: 0, data: { id: 'video-transcript', status: 'completed', text: '  \n ' } } })
  );
  await page.route('**/api/meeting/*/v2/get-paragraphs/*', (route) =>
    route.fulfill({ json: { code: 0, data: { paragraphs: [
      { text: 'We decided to launch on Friday.', start: 0, end: 4000, words: [] },
    ] } } })
  );
  const prompts: { text: string }[] = [];
  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    prompts.push(route.request().postDataJSON());
    return route.fulfill({ json: { '1': 'Our launch is on Friday.' } });
  });
  await embed(page);
  await block(page).hover();
  await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByTestId('video-menu').getByRole('button', { name: 'Summarize video', exact: true }).click();
  await expect(page.getByTestId('video-assistant')).toContainText('Our launch is on Friday.');
  expect(prompts).toHaveLength(1);
  expect(prompts[0].text).toContain('We decided to launch on Friday.');
});

for (const change of ['account', 'source']) {
  test(`a ${change} change discards the previous video transcription without restarting it`, async ({ page }) => {
    const jobs = await transcription(page);
    await embed(page);
    const open = async () => {
      await block(page).hover();
      await block(page).getByRole('button', { name: 'Ask AI', exact: true }).click();
      await page.getByTestId('video-menu').getByRole('button', { name: 'Transcript', exact: true }).click();
    };
    await open();
    const assistant = page.getByTestId('video-assistant');
    await expect(assistant).toContainText('We decided to launch on Friday.');
    expect(jobs).toHaveLength(1);
    if (change === 'account') await page.getByRole('button', { name: 'Switch account', exact: true }).click();
    else
      await page.evaluate(() =>
        document.dispatchEvent(
          new CustomEvent('test-video-update', {
            detail: { url: new URL('/fixtures/replacement.mp4', location.href).href },
          })
        )
      );
    await expect(assistant).toHaveCount(0);
    await expect(block(page).getByRole('slider', { name: 'Seek video', exact: true })).toBeEnabled();
    expect(jobs).toHaveLength(1);
    await open();
    await expect(assistant).toContainText('We decided to launch on Friday.');
    expect(jobs).toHaveLength(2);
  });
}

test('toolbar icons stay white on hover and keyboard/hover submenus remain reachable', async ({ page }, info) => {
  await embed(page);
  await block(page).hover();
  const toolbar = block(page).locator('.video-toolbar');
  for (const button of await toolbar.getByRole('button').all()) {
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
    await button.hover();
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
  }
  await toolbar.screenshot({ path: info.outputPath('video-toolbar.png') });
  await (await more(page)).getByRole('button', { name: 'Ask AI', exact: true }).hover();
  const sub = page.getByTestId('video-submenu');
  await expect(sub).toBeVisible();
  await sub.getByRole('button', { name: 'Translate transcript', exact: true }).hover();
  await expect(page.getByTestId('video-language-menu')).toBeVisible();
  await sub.getByRole('button', { name: 'Translate transcript', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('video-language-menu').getByRole('button', { name: 'English', exact: true })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('video-language-menu')).toHaveCount(0);
  await expect(sub.getByRole('button', { name: 'Translate transcript', exact: true })).toBeFocused();
});

test('captions preserve native IME composition, selection replacement and removal', async ({ page }) => {
  await embed(page);
  await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
  const caption = block(page).getByRole('textbox', { name: 'Video caption' });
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

for (const type of [1, 2]) {
  test(`legacy numeric video_type=${type} preserves source-specific actions and replacement drafts`, async ({
    page,
  }) => {
    const url = new URL('/fixtures/legacy.mp4', page.url()).href;
    await seed(page, { url, video_type: type });
    await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
    const menu = await more(page);
    await expect(menu.getByRole('button', { name: 'Copy link to original', exact: true })).toHaveCount(
      type === 2 ? 1 : 0
    );
    await expect(menu.getByRole('button', { name: 'Download', exact: true })).toHaveCount(type === 1 ? 1 : 0);
    await menu.getByRole('button', { name: 'Replace', exact: true }).click();
    await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
    await expect(page.getByTestId('video-uploader').getByRole('textbox')).toHaveValue(type === 2 ? url : '');
  });
}

for (const withHTML of [false, true]) {
  test(`Flutter clipboard file paste creates one playable video (HTML=${withHTML}) and persists it`, async ({
    page,
  }) => {
    const bytes = [...(await readFile(asset))];
    const editor = page.getByTestId('editor-content');
    await editor.click();
    await editor.evaluate(
      (element, { bytes, withHTML }) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], 'pasted.MP4', { type: 'video/mp4' }));
        if (withHTML) data.setData('text/html', '<video src="https://example.invalid/duplicate.mp4"></video>');
        element.dispatchEvent(
          new InputEvent('beforeinput', {
            inputType: 'insertFromPaste',
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
          })
        );
      },
      { bytes, withHTML }
    );
    await expect(block(page)).toHaveCount(1);
    await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
    await expect(snapshot(page)).toContainText('pasted.MP4');
    await expect(snapshot(page)).not.toContainText('duplicate.mp4');
    await expect(page.locator('[data-block-type="file"]')).toHaveCount(0);
    await block(page).getByRole('button', { name: 'Play', exact: true }).first().click();
    await expect
      .poll(() =>
        block(page)
          .locator('.video-preview > video')
          .evaluate((video: HTMLVideoElement) => video.currentTime)
      )
      .toBeGreaterThan(0.2);
    await page.reload();
    await expect(block(page).getByTestId('video-player')).toHaveAttribute('data-ready', 'true');
    await expect(snapshot(page)).toContainText('pasted.MP4');
  });
}
