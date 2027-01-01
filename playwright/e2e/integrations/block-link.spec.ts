import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, Locator, Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { pasteBlockLinkAsMention } from '../../support/paste-as-mention';

const nativeFixtures: {
  delta: { insert: string; attributes: { mention: { type: string; page_id: string; block_id: string } } }[];
}[] = JSON.parse(readFileSync(path.resolve('playwright/fixtures/block-link/mentions.json'), 'utf8'));

const workspace = '00000000-0000-4000-8000-000000000001';
const first = '00000000-0000-4000-8000-000000000002';
const second = '00000000-0000-4000-8000-000000000003';
const fixturePath = `/app/${workspace}/${first}`;
const editor = (page: Page) => page.getByTestId('editor-content').first();
const blocks = (page: Page) => page.locator('[data-document-id][data-block-type="paragraph"]');
const mention = (page: Page) => editor(page).locator('[data-mention-id]');

async function copy(page: Page) {
  // EditorOverlay is lazy-loaded after the document is connected.
  // Hover only once its mousemove listener has a mounted toolbar to position.
  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
  await blocks(page).first().hover();
  // The shared handle starts transparent and is positioned on the next hover frame.
  await expect(page.getByTestId('hover-controls')).toHaveCSS('pointer-events', 'auto');
  await page.getByTestId('drag-block').first().click();
  await expect(page.getByTestId('copyLinkToBlock').locator('svg')).toHaveCSS('width', '20px');
  await page.getByTestId('copyLinkToBlock').click();
}

async function paste(page: Page) {
  await blocks(page).last().click();
  await pasteMentionAtCaret(page);
}

async function pasteMentionAtCaret(page: Page) {
  await pasteBlockLinkAsMention(page);
  await expect(mention(page)).toBeVisible();
}

test.beforeEach(async ({ page, integrationsURL }, info) => {
  await page.route('**/fixtures/cover.png', (route) =>
    route.fulfill({ contentType: 'image/png', path: path.resolve('playwright/fixtures/images/design.png') })
  );
  await page.route(`**${fixturePath}*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') })
  );
  await page.goto(new URL(fixturePath, integrationsURL).href);
  // Each theme starts its own Vite worker; the editor's cold module graph can
  // take longer than a minute while lint/type checking is also running.
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
  await expect(page.locator('html')).toHaveAttribute(
    'data-dark-mode',
    info.project.name.endsWith('dark') ? 'true' : 'false'
  );
});

test('the drag hint is hidden on the first frame of the block menu', async ({ page }) => {
  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
  await blocks(page).first().hover();
  const handle = page.getByTestId('drag-block').first();

  await handle.hover();
  const hint = page.getByRole('tooltip').filter({ hasText: 'Drag to move' });

  await expect(hint).toBeVisible();
  // Waiting for a hidden tooltip after the click would miss its exit animation.
  const visibleWithMenu = await hint.evaluate((tooltip) => new Promise<boolean>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[data-testid="controls-menu"]')) return;

      observer.disconnect();
      requestAnimationFrame(() => {
        const style = getComputedStyle(tooltip);

        resolve(tooltip.getClientRects().length > 0 && style.visibility !== 'hidden' && style.opacity !== '0');
      });
    });

    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelector<HTMLElement>('[data-testid="drag-block"]')!.click();
  }));

  await expect(page.getByTestId('controls-menu')).toBeVisible();
  expect(visibleWithMenu).toBe(false);
});

test('Flutter: copy URL, same-page paste, live label, navigation and persisted mention identity', async ({ page }) => {
  const id = await blocks(page).first().getAttribute('data-block-id');

  await copy(page);
  await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${new URL(page.url()).origin}${fixturePath}?blockId=${id}`
  );
  await paste(page);
  await expect(mention(page)).toHaveText('Hello World!');
  await expect(page.getByTestId('snapshot')).toContainText(`"block_id":"${id}"`);
  await expect(page.getByTestId('snapshot')).toContainText(`"page_id":"${first}"`);
  // Assert the real Y.Text writer against the fixture read by Flutter's BlockPB reader.
  const delta = JSON.parse((await page.getByTestId('snapshot').getAttribute('data-mention-deltas'))!)[0];

  expect(delta).toEqual(
    nativeFixtures[0].delta.map((op) => ({ ...op, attributes: { mention: { ...op.attributes.mention, block_id: id } } }))
  );
  await page.mouse.move(0, 0);
  await page.getByRole('heading').click();
  // The underline belongs to the label. The wrapper includes the icon and padding.
  const label = mention(page).locator('.mention-content');

  await expect(mention(page)).toHaveCSS('text-decoration-line', 'none');
  await expect(label).toHaveCSS('text-decoration-line', 'underline');
  await expect(label).toHaveCSS('opacity', '0.8');
  await expect(label).toHaveCSS('max-width', '330px');
  await expect(label).toHaveCSS('text-overflow', 'ellipsis');
  await mention(page).hover();
  await expect(label).toHaveCSS('text-decoration-line', 'underline');
  await expect(label).toHaveCSS('opacity', '0.8');
  await mention(page).click();
  await expect(blocks(page).first()).toHaveClass(/highlight-block/);
  const tint = await blocks(page)
    .first()
    .evaluate((el) => ({
      opacity: getComputedStyle(el, '::after').opacity,
      pointer: getComputedStyle(el, '::after').pointerEvents,
      border: getComputedStyle(el, '::after').borderWidth,
    }));

  expect(tint).toEqual({ opacity: '0.18', pointer: 'none', border: '0px' });
  await blocks(page).first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Updated');
  await expect(mention(page)).toHaveText('Hello World! Updated');
  await page.reload();
  await expect(mention(page)).toHaveText('Hello World! Updated');
  await mention(page).click();
  await expect(blocks(page).first()).toHaveClass(/highlight-block/);
});

test('Flutter: cross-page mention updates, opens its block, and handles deleted pages', async ({ page }) => {
  await copy(page);
  const id = await blocks(page).first().getAttribute('data-block-id');

  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-view', second);
  await paste(page);
  await expect(mention(page)).toHaveText('Design Backlog - Hello World!');
  await mention(page).click();
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-view', first);
  await expect(page.locator(`[data-block-id="${id}"]`).first()).toHaveClass(/highlight-block/);
  await blocks(page).first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Renamed');
  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await expect(mention(page)).toHaveText('Design Backlog - Hello World! Renamed');
  await page.getByRole('button', { name: 'Delete first page' }).click();
  await expect(mention(page)).not.toContainText('Hello World');
  await mention(page).click();
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-view', second);
});

test('copy targets a nested document rather than the route behind it; failures never show success', async ({ page }) => {
  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true');
  await copy(page);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`/app/${workspace}/${second}?blockId=`);
  await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('Denied');
    };
  });
  await copy(page);
  await expect(page.getByText('Failed to copy block link to clipboard', { exact: true })).toBeVisible();
  await expect(page.getByText('Copied to clipboard', { exact: true })).toHaveCount(0);
});

for (const index of [0, 1, 2, 3]) {
  test(`Flutter compatibility: ${
    ['Web @', 'desktop $', 'Web @ edited in Flutter', 'desktop $ edited in Flutter'][index]
  } mention survives editing, history and reload`, async ({ page }) => {
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${page.url()}?compat=${index}`);
    await expect(mention(page)).toHaveText('Design Backlog');
    await blocks(page).last().click();
    await page.keyboard.type('After');
    await expect(mention(page)).toHaveText('Design Backlog');
    await expect(page.getByTestId('snapshot')).toContainText('After');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(page.getByTestId('snapshot')).not.toContainText('After');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+Y');
    await expect(page.getByTestId('snapshot')).toContainText('After');
    await page.reload();
    await expect(mention(page)).toHaveText('Design Backlog');
    await expect(page.getByTestId('snapshot')).toContainText('"block_id":"linked-block"');
    await expect(page.getByTestId('snapshot')).toContainText('After');
  });
}

async function insertSimpleTable(page: Page) {
  await blocks(page).last().click();
  await page.keyboard.type('/table');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
  return page.locator('[data-block-type="simple_table"]');
}

async function openTableMenu(page: Page, table: Locator) {
  await table.hover();
  await expect(page.getByTestId('hover-controls')).toHaveCSS('pointer-events', 'auto');
  await page.getByTestId('drag-block').click();
  const menu = page.getByTestId('controls-menu');

  await expect(menu).toBeVisible();
  await expect(menu.locator('..')).toHaveCSS('opacity', '1');
  return menu;
}

test('simple table block menu shares row styles and supports hover and keyboard alignment', async ({ page }) => {
  const table = await insertSimpleTable(page);
  const menu = await openTableMenu(page, table);
  const align = menu.getByRole('button', { name: 'Align', exact: true });
  const left = page.getByRole('menuitemradio', { name: 'Left' });
  const center = page.getByRole('menuitemradio', { name: 'Center' });

  await expect(menu.getByRole('button')).toHaveCount(8);
  for (const row of await menu.getByRole('button').all()) {
    await expect(row).toHaveCSS('min-height', '32px');
    await expect(row).toHaveCSS('padding', '6px 8px');
    await expect(row).toHaveCSS('font-weight', '400');
    await expect(row.locator('svg, .simple-table-menu-icon').first()).toHaveCSS('width', '20px');
  }

  await align.hover();
  await expect(left).toBeChecked();
  await center.hover();
  await expect(center).toBeVisible();
  await menu.getByTestId('duplicate').hover();
  await expect(center).toBeHidden();
  await align.focus();
  await page.keyboard.press('ArrowRight');
  await expect(left).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(align).toBeFocused();
  await expect(left).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(left).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(center).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(table.locator('td').first()).toHaveAttribute('data-table-cell-horizontal-align', 'center');
  await openTableMenu(page, table);
  await align.click();
  await expect(center).toBeChecked();
  await expect(center.locator('[data-slot="dropdown-menu-tick"]')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(align).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('Flutter empty simple table uses block icon and page fallback; a populated cell updates its label', async ({
  page,
}) => {
  const table = await insertSimpleTable(page);
  const menu = await openTableMenu(page, table);
  const id = await table.getAttribute('data-block-id');

  await menu.getByTestId('copyLinkToBlock').click();
  await expect(menu).toBeHidden();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${new URL(page.url()).origin}${fixturePath}?blockId=${id}`
  );
  // Keep the reference outside the table it points at.
  await blocks(page).first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await pasteMentionAtCaret(page);
  await expect(mention(page)).toHaveText('Design Backlog');
  await expect(mention(page).locator('.link-arrow-overlay')).toHaveCount(0);
  const cell = table.locator('td').first();
  const cellId = await cell.getAttribute('data-block-id');

  await cell.locator('.text-content').click();
  // Slate synchronizes the browser selection asynchronously. Observe the actual
  // click reaching the cell before sending the next keyboard interaction.
  await expect.poll(() => page.evaluate((id) => {
    type Node = { blockId?: string; children?: Node[] };
    const editor = (window as unknown as {
      __TEST_EDITOR__?: Node & { selection?: { anchor: { path: number[] } } };
    }).__TEST_EDITOR__;
    let node: Node | undefined = editor;

    for (const index of editor?.selection?.anchor.path ?? []) {
      node = node?.children?.[index];
      if (node?.blockId === id) return true;
    }

    return false;
  }, cellId)).toBe(true);
  await page.keyboard.type('First cell');
  await expect(mention(page)).toHaveText('First cell');
});

test('an image reference uses its filename and highlights the opaque image without blocking it', async ({
  page,
}, info) => {
  const seed = {
    type: 'image',
    data: { url: new URL('/fixtures/cover.png', page.url()).href, source: 'network', name: 'Design cover.png' },
    children: [{ type: 'text', children: [{ text: '' }] }],
  };

  await page.evaluate(() => localStorage.clear());
  await page.goto(`${page.url()}?seed=${encodeURIComponent(JSON.stringify(seed))}`);
  const imageBlock = page.locator('[data-document-id][data-block-type="image"]');

  await imageBlock.hover();
  await imageBlock.getByRole('button', { name: 'Image options', exact: true }).click();
  await page.getByTestId('image-menu').getByRole('button', { name: 'Copy link to block', exact: true }).click();
  await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
  await paste(page);
  await expect(mention(page)).toHaveText('Design cover.png');
  await mention(page).click();
  await expect(imageBlock).toHaveClass(/highlight-block/);
  await page.screenshot({ path: info.outputPath('image-link-highlight.png') });
  await expect(imageBlock).not.toHaveClass(/highlight-block/, { timeout: 7000 });
  await mention(page).click();
  await expect(imageBlock).toHaveClass(/highlight-block/);
});

for (const item of [
  { type: 'link_preview', menu: 'Bookmark', label: 'Operating calendar', file: '' },
  { type: 'audio', menu: 'Audio', label: 'Interview.mp3', file: 'audio/sample-3s.mp3' },
  { type: 'video', menu: 'Video', label: 'Walkthrough.mp4', file: 'video/sample.mp4' },
]) {
  test(`${item.menu} options copy the host block and paste its label into the editor`, async ({ page }) => {
    const url = item.file ? new URL(`/fixtures/${item.label}`, page.url()).href : 'https://example.com/calendar';

    if (item.file) {
      await page.route(url, (route) => route.fulfill({ path: path.resolve('playwright/fixtures', item.file) }));
    } else {
      await page.route('**/api/link-preview?*', (route) => route.fulfill({ json: { title: item.label } }));
    }

    const seed = {
      type: item.type,
      data: item.file
        ? { url, url_type: 'network', name: item.label }
        : { url, preview_type: 'bookmark', link_name: item.label },
      children: [{ type: 'text', children: [{ text: '' }] }],
    };

    await page.evaluate(() => localStorage.clear());
    await page.goto(`${page.url()}?seed=${encodeURIComponent(JSON.stringify(seed))}`);
    const target = page.locator(`[data-document-id][data-block-type="${item.type}"]`);

    await expect(target).toBeVisible();
    const id = await target.getAttribute('data-block-id');

    // The drawer hosts the first document while the address bar still points to the second.
    await page.evaluate((route) => history.replaceState(null, '', route), `/app/${workspace}/${second}?r=other#old`);
    await target.hover();
    await target.getByRole('button', { name: `${item.menu} options`, exact: true }).click();
    const menu = page.getByTestId(`${item.menu.toLowerCase()}-menu`);

    await menu.getByRole('button', { name: 'Copy link to block', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${new URL(page.url()).origin}${fixturePath}?blockId=${id}`
    );
    await expect(page.getByText('Copied to clipboard', { exact: true })).toBeVisible();
    await expect(menu).toHaveCount(0);
    await paste(page);
    await expect(mention(page)).toHaveText(item.label);
  });
}

test('six-dot menus share the desktop appearance and copy the selected block across block types', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.route('**/api/link-preview?*', (route) => route.fulfill({ json: {
    title: 'Gondola operating calendar', description: 'Opening hours and fares',
    image: { url: new URL('/fixtures/cover.png', page.url()).href },
  } }));
  await page.route('https://example.com/**', (route) => route.fulfill({ status: 404 }));

  const cases: { type: string; data?: Record<string, unknown>; title?: string; menu?: string }[] = [
    { type: 'link_preview', data: { url: 'https://example.com/calendar', preview_type: 'bookmark' }, title: 'Web Bookmark', menu: 'bookmark-menu' },
    { type: 'link_preview', title: 'Web Bookmark', menu: 'bookmark-menu' },
    { type: 'file', title: 'File' },
    { type: 'file', data: { url: 'https://example.com/file.txt', name: 'file.txt', url_type: 1 }, title: 'File' },
    { type: 'audio', title: 'Audio', menu: 'audio-menu' },
    { type: 'audio', data: { url: 'https://example.com/audio.mp3', name: 'audio.mp3', url_type: 'network' }, title: 'Audio', menu: 'audio-menu' },
    { type: 'video', title: 'Video', menu: 'video-menu' },
    { type: 'video', data: { url: 'https://example.com/video.mp4', url_type: 'network' }, title: 'Video', menu: 'video-menu' },
    { type: 'paragraph', title: 'Paragraph' },
    { type: 'heading', data: { level: 1 } },
    { type: 'bulleted_list' },
    { type: 'numbered_list' },
    { type: 'todo_list', data: { checked: false } },
    { type: 'toggle_list', data: { collapsed: false } },
    { type: 'quote' },
    { type: 'callout', title: 'Callout' },
    { type: 'divider', title: 'Divider' },
    { type: 'outline' },
    { type: 'sub_page', data: { view_id: second } },
    { type: 'linked_page', data: { view_id: second } },
    { type: 'image', title: 'Image', menu: 'image-menu' },
    { type: 'pdf', title: 'PDF', menu: 'pdf-menu' },
    { type: 'google_drive', menu: 'google-drive-menu' },
    { type: 'code', data: { language: 'plaintext' }, menu: 'code-block-menu' },
    { type: 'math_equation', data: { formula: 'x = 1' }, menu: 'math-equation-menu' },
  ];

  // Keep all cases in one real document instead of loading the editor's entire
  // module graph once per block. Every menu still opens through its own handle.
  await page.evaluate(() => localStorage.clear());
  const seed = cases.map((item) => ({
    type: item.type, data: item.data ?? {},
    children: [{ type: 'text', children: [{ text: 'Menu target' }] }],
  }));

  await page.goto(`${new URL(fixturePath, page.url()).href}?seed=${encodeURIComponent(JSON.stringify(seed))}`);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true');
  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });

  for (const [index, item] of cases.entries()) {
    await test.step(`${item.type} ${item.data?.url ? 'filled' : 'default'}`, async () => {
      const occurrence = cases.slice(0, index).filter((previous) => previous.type === item.type).length;
      const target = page.locator(`[data-document-id][data-block-type="${item.type}"]`).nth(occurrence);
      const id = await target.getAttribute('data-block-id');

      await page.mouse.move(0, 0);
      // Revealing a clipped handle during click would scroll and dismiss it.
      // Position the block first, then use the actual hover/click interaction.
      await target.evaluate(async (element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
        // useHoverControls hides the handle on scroll. Let the scroll event
        // and its paint complete before moving the mouse onto the next block.
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      });
      await target.hover({ position: { x: 10, y: 10 } });
      await expect(page.getByTestId('hover-controls')).toHaveAttribute('data-hovered-block-id', id!);
      await expect(page.getByTestId('hover-controls')).toHaveCSS('pointer-events', 'auto');
      await page.getByTestId('drag-block').first().click({ timeout: 15_000 });
      const menu = page.getByTestId(item.menu ?? 'controls-menu');
      const paper = page.locator('.MuiPopover-paper:visible').first();

      await expect(menu).toBeVisible();
      await expect(paper).toHaveCSS('opacity', '1');
      await expect(paper).toHaveCSS('transform', 'none');
      if (item.title) await expect(menu.getByText(item.title, { exact: true })).toBeVisible();
      const copy = menu.locator('button').filter({ hasText: /^Copy link to block$/ });

      await expect(copy).toHaveCSS('font-size', '14px');
      await expect(copy).toHaveCSS('font-weight', '400');
      await expect(copy).toHaveCSS('height', '32px');
      const icon = copy.locator('svg, .image-block-icon, [data-drive-icon], .pdf-menu-icon').first();

      await expect(icon).toHaveCSS('width', '20px');
      await expect(icon).toHaveCSS('height', '20px');
      if (!item.menu) {
        await expect(paper).toHaveCSS('border-radius', '12px');
        await expect(paper).toHaveCSS('width', '240px');
        const deleteButton = menu.getByTestId('delete');

        await deleteButton.hover();
        const errorColor = await deleteButton.evaluate((element) => {
          const probe = document.createElement('span');

          probe.style.color = 'var(--text-error)';
          element.append(probe);
          const value = getComputedStyle(probe).color;

          probe.remove();
          return value;
        });

        await expect(deleteButton).toHaveCSS('color', errorColor);
        const deleteIcon = deleteButton.locator(item.type === 'divider' ? '.image-block-icon-delete' : 'svg');

        await expect(deleteIcon).toHaveCSS('color', errorColor);
      }

      if (index === 0) await page.screenshot({ path: info.outputPath('bookmark-six-dot-menu.png') });
      await copy.click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
        `${new URL(page.url()).origin}${fixturePath}?blockId=${id}`
      );
      await expect(page.getByText('Copied to clipboard', { exact: true }).last()).toBeVisible();
      await expect(menu).toHaveCount(0);
    });
  }
});

test('document link blocks support background color, keyboard history, reset and persistence', async ({ page }, info) => {
  const seed = ['sub_page', 'linked_page'].map((type) => ({
    type, data: { view_id: second }, children: [{ type: 'text', children: [{ text: '' }] }],
  }));

  await page.evaluate(() => localStorage.clear());
  await page.goto(`${new URL(fixturePath, page.url()).href}?seed=${encodeURIComponent(JSON.stringify(seed))}`);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true');

  for (const type of ['sub_page', 'linked_page']) {
    // Each reload mounts a fresh EditorOverlay after the document becomes ready.
    await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
    const block = page.locator(`[data-document-id][data-block-type="${type}"]`);
    const id = await block.getAttribute('data-block-id');
    const surface = block.locator('.subpage');
    const openPalette = async () => {
      await page.mouse.move(0, 0);
      await block.hover({ position: { x: 10, y: 10 } });
      await expect(page.getByTestId('hover-controls')).toHaveAttribute('data-hovered-block-id', id!);
      await page.getByTestId('drag-block').click();
      await page.getByTestId('controls-menu').getByRole('button', { name: 'Background color', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Mauve', exact: true })).toBeVisible();
    };

    const savedColor = async () => page.evaluate((blockId) => {
      const data = JSON.parse(document.querySelector('[data-testid="snapshot"]')!.textContent!);

      return data.children.find((node: { blockId: string }) => node.blockId === blockId)?.data?.bgColor ?? null;
    }, id);

    await openPalette();
    await page.getByRole('button', { name: 'Mauve', exact: true }).click();
    await expect(page.getByTestId('controls-menu')).toHaveCount(0);
    await expect.poll(savedColor).toBe('appflowy_them_color_tint1');
    // Run from the palette's resulting focus without manually clicking the editor.
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ControlOrMeta+Z');
      await expect.poll(savedColor).toBeNull();
      await page.keyboard.press('ControlOrMeta+Shift+Z');
      await expect.poll(savedColor).toBe('appflowy_them_color_tint1');
    }

    // A selected atomic block uses blue selection fill. Reveal its saved tint
    // by moving the caret to the following paragraph after testing history.
    await blocks(page).last().click();
    await expect(surface).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const color = await surface.evaluate((element) => getComputedStyle(element).backgroundColor);

    await openPalette();
    await expect(page.getByRole('button', { name: 'Mauve', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Default', exact: true }).click();
    await expect.poll(savedColor).toBeNull();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect.poll(savedColor).toBe('appflowy_them_color_tint1');
    await page.reload();
    await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true');
    await expect.poll(savedColor).toBe('appflowy_them_color_tint1');
    await expect(surface).toHaveCSS('background-color', color);
    await expect(block.locator('[data-mention-id]')).toContainText('Project Notes');
  }

  await page.screenshot({ path: info.outputPath('colored-document-blocks.png') });
  await page.getByRole('checkbox', { name: 'Read only', exact: true }).check();
  await expect(editor(page)).toHaveAttribute('contenteditable', 'false');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.getByTestId('snapshot')).toContainText('"bgColor":"appflowy_them_color_tint1"');
});
