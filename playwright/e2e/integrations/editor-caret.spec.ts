import { expect, Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

// The code-block fixture is a plain document editor on a local Y.Doc. Its
// snapshot output is the saved document model, not the rendered DOM.
const fixturePath = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
const editor = (page: Page) => page.getByTestId('editor-content');
const snapshot = (page: Page) => page.getByTestId('code-document-snapshot');
const lastLine = (page: Page) => editor(page).locator('.text-element').last();

type DocumentNode = { text?: string; children?: DocumentNode[] };

/** The text of each top-level block in the saved document. */
async function documentLines(page: Page) {
  const text = (node: DocumentNode): string => node.text ?? (node.children ?? []).map(text).join('');

  return (JSON.parse((await snapshot(page).textContent()) || '[]') as DocumentNode[]).map(text);
}

async function expectCaretOnEmptyLastLine(page: Page) {
  await expect(lastLine(page).locator('.text-placeholder')).toHaveAttribute(
    'data-placeholder',
    "Type '/' to insert a block, or start typing"
  );
}

test.beforeEach(async ({ page, integrationsURL }) => {
  await page.route('**/api/ai/*/model/list', (route) =>
    route.fulfill({ json: { code: 0, data: { models: [{ name: 'Auto', metadata: { is_default: true } }] } } })
  );
  await page.route(`**${fixturePath}*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') })
  );
  // Firefox fires `load` only after the whole unbundled editor graph has loaded
  // (about 20s on the dev server), so wait for the fixture's own readiness.
  await page.goto(new URL(fixturePath, integrationsURL).href, { waitUntil: 'commit' });
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
});

// Firefox moves the caret from an empty line into any editable element inside
// the line's block that is not part of the document. Slate cannot map input
// there, so the browser used to insert the text natively: it showed over the
// placeholder and was never saved. Chromium and WebKit keep the caret in the line.
test('text typed after leaving an empty line is saved, and the AI writer preview cannot take the caret', async ({
  page,
}) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));

  await test.step('pressing ArrowDown on an empty line', async () => {
    await lastLine(page).click();
    // The editor overlay (panels, toolbars and the AI writer) loads lazily.
    // Opening the slash menu shows it is mounted before the caret moves.
    await page.keyboard.type('/');
    await expect(page.getByTestId('slash-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('slash-panel')).toHaveCount(0);
    await page.keyboard.press('Backspace');
    await expectCaretOnEmptyLastLine(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('First line');
    await expect.poll(() => documentLines(page)).toEqual(['First line']);
  });

  await test.step('clicking below an empty line', async () => {
    await page.keyboard.press('Enter');
    await expectCaretOnEmptyLastLine(page);
    const line = (await lastLine(page).boundingBox())!;

    await page.mouse.click(line.x + 200, line.y + line.height + 120);
    await page.keyboard.type('Second line');
    await expect.poll(() => documentLines(page)).toEqual(['First line', 'Second line']);
  });

  await test.step('the AI writer over an empty line', async () => {
    await page.route('**/api/ai/*/v2/complete/stream', (route) =>
      route.fulfill({ json: { '1': 'An answer from AppFlowy AI.' } })
    );
    // The writer's source picker loads the workspace's pages.
    await page.route('**/api/workspace/*/view/*{,?**}', (route) =>
      route.fulfill({ json: { code: 0, data: { view_id: 'workspace', name: 'Workspace', children: [] } } })
    );
    await page.keyboard.press('Enter');
    await expectCaretOnEmptyLastLine(page);
    await page.keyboard.type('/ask');
    await page.getByTestId('slash-menu-askAIAnything').click();
    await page.getByPlaceholder('Ask AppFlowy AI').fill('Write one sentence');
    await page.keyboard.press('Enter');

    // The preview is rendered inside the editable document, in the empty line's block.
    const preview = editor(page).locator('#appflowy-ai-writer');

    await expect(preview).toContainText('An answer from AppFlowy AI.');
    await expect(preview).toHaveJSProperty('isContentEditable', false);
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect
      .poll(() => documentLines(page))
      .toEqual(['First line', 'Second line', 'An answer from AppFlowy AI.']);
    await expect(page.locator('#appflowy-ai-writer')).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});

/** Repeats the arrow key without releasing it, as a held key does. */
async function holdShiftAnd(page: Page, key: 'ArrowRight' | 'ArrowLeft', presses: number) {
  await page.keyboard.down('Shift');
  for (let i = 0; i < presses; i++) await page.keyboard.down(key);
  await page.keyboard.up(key);
  await page.keyboard.up('Shift');
}

/** Whether the window, and the box of a code block, show the moving end of the selection. */
const selectionEndIsVisible = (page: Page) =>
  page.evaluate(() => {
    const { focusNode, focusOffset } = document.getSelection()!;
    const caret = document.createRange();

    caret.setStart(focusNode!, focusOffset);
    caret.collapse(true);
    const { left, top, bottom } = caret.getBoundingClientRect();
    const box = focusNode!.parentElement!.closest('.code-block-source')?.getBoundingClientRect();
    // In the app, the page header and the toolbar of the selection cover the first 80px.
    const isInWindow = top >= 79 && bottom <= innerHeight + 1;

    return isInWindow && (!box || (left >= box.left - 1 && left <= box.right + 1));
  });

// The editor extends this selection itself. Only Firefox scrolls along with that.
test('the end of the selection stays visible while Shift and an arrow key are held down', async ({ page }) => {
  const { width, height } = page.viewportSize()!;

  await test.step('over the lower and the upper edge of a long page', async () => {
    const scroller = page.getByTestId('code-page-scroll');

    await lastLine(page).click();
    await page.keyboard.insertText('This page is longer than the window. '.repeat(150));
    await scroller.evaluate((element) => element.scrollTo(0, 0));
    await page.mouse.click(width / 2, height - 20);
    await holdShiftAnd(page, 'ArrowRight', 150);
    await expect.poll(() => selectionEndIsVisible(page)).toBe(true);
    expect(await scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    await scroller.evaluate((element) => element.scrollTo(0, 400));
    await page.mouse.click(width / 2, 20);
    await holdShiftAnd(page, 'ArrowLeft', 150);
    await expect.poll(() => selectionEndIsVisible(page)).toBe(true);
    expect(await scroller.evaluate((element) => element.scrollTop)).toBeLessThan(400);
  });

  await test.step('over the right and the left edge of a code block', async () => {
    const code = page.locator('.code-block-source');

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('```');
    await page.keyboard.insertText('this line is wider than its box; '.repeat(20));
    await code.evaluate((element) => element.scrollTo(0, 0));
    const box = (await code.boundingBox())!;

    await code.click({ position: { x: box.width - 20, y: box.height / 2 } });
    await holdShiftAnd(page, 'ArrowRight', 100);
    await expect.poll(() => selectionEndIsVisible(page)).toBe(true);
    const scrolled = await code.evaluate((element) => element.scrollLeft);

    expect(scrolled).toBeGreaterThan(0);
    await holdShiftAnd(page, 'ArrowLeft', 130);
    await expect.poll(() => selectionEndIsVisible(page)).toBe(true);
    expect(await code.evaluate((element) => element.scrollLeft)).toBeLessThan(scrolled);
  });
});

test('a failed rewrite leaves the original selection readable while the error is open', async ({ page }) => {
  const original = 'Review the agenda';
  const untouched = 'Check the schedule';

  await page.route('**/api/ai/*/v2/complete/stream', (route) =>
    route.fulfill({ status: 503, json: { code: 1000, message: 'AI provider is temporarily unavailable' } })
  );
  await lastLine(page).click();
  await page.keyboard.type(untouched);
  await page.keyboard.press('Enter');
  await page.keyboard.type(original);
  await expect.poll(() => documentLines(page)).toEqual([untouched, original]);

  const paragraph = lastLine(page);

  await holdShiftAnd(page, 'ArrowLeft', original.length);
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe(original);
  await page.getByTestId('toolbar-improve-writing-button').click();

  const error = page.locator('#ai-assistant .writer-anchor');

  await expect(error).toContainText('Unable to generate a response');
  await expect(paragraph.locator('.line-through')).toHaveCount(0, { timeout: 2500 });
  await expect(error).toBeVisible();
  await expect.poll(() => documentLines(page)).toEqual([untouched, original]);
  await page.keyboard.press('Escape');
  await expect(error).toHaveCount(0);
  await expect.poll(() => documentLines(page)).toEqual([untouched, original]);
});

test('Escape collapses a text selection before passing the next Escape to the containing page', async ({ page }) => {
  await lastLine(page).click();
  await page.keyboard.type('/');
  await expect(page.getByTestId('slash-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('slash-panel')).toHaveCount(0);
  await page.keyboard.press('Backspace');
  await page.keyboard.type('Pier review');
  await page.keyboard.press('Shift+ArrowLeft');
  const selected = () => page.evaluate(() => String(getSelection()));

  await expect.poll(selected).toBe('w');
  // A page preview listens for unhandled Escape events outside the editable.
  await page.evaluate(() => {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) document.body.dataset.dismissed = 'true';
    });
  });

  for (const signal of [{ keyCode: 27, isComposing: true }, { keyCode: 229 }]) {
    await editor(page).dispatchEvent('keydown', { key: 'Escape', bubbles: true, ...signal });
    await expect.poll(selected).toBe('w');
    await expect(page.locator('body')).not.toHaveAttribute('data-dismissed');
  }

  await page.keyboard.press('Escape');
  await expect.poll(selected).toBe('');
  await expect(page.locator('body')).not.toHaveAttribute('data-dismissed');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-dismissed', 'true');
  await expect.poll(() => documentLines(page)).toEqual(['Pier review']);
});
