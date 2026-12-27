import { expect, type TestInfo } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { type EditorSession, expectLines, openInTwoEditors } from '../../support/two-editors';

const { Given, When, Then, After } = createBdd();
const SET = { tags: '@two-people-one-page' };
// On macOS Home and End scroll the document. Use the native caret shortcuts.
const caretKeys = process.platform === 'darwin'
  ? { Home: 'Meta+ArrowLeft', End: 'Meta+ArrowRight', documentEnd: 'Meta+ArrowDown' }
  : { Home: 'Home', End: 'End', documentEnd: 'Control+End' };

interface State {
  Ada: EditorSession;
  Ben: EditorSession;
  /** What both read last. */
  lines: string[];
  close: () => Promise<void>;
}

const states = new WeakMap<TestInfo, State>();

function stateOf(testInfo: TestInfo): State {
  const state = states.get(testInfo);

  if (!state) throw new Error('Open the page for Ada and Ben first');
  return state;
}

const sessionOf = (testInfo: TestInfo, person: string) => stateOf(testInfo)[person as 'Ada' | 'Ben'];

/** Puts the caret at an end of the line, and lets the editor take it over before typing. */
async function putCaret({ page, editor }: EditorSession, line: string, key: 'Home' | 'End') {
  await editor.getByText(line).click();
  await page.waitForTimeout(300);
  await page.keyboard.press(caretKeys[key]);
  await page.waitForTimeout(300);
}

/**
 * Ada is already in the line. A person typing earlier in the line used to move the caret of the
 * other one, so " RIGHT" was saved as " IGHTR" or " RGHTI".
 */
async function typeTogether({ Ada, Ben }: State, line: string, delay: number) {
  await Ben.editor.getByText(line).click();
  await Ben.page.waitForTimeout(300);
  await Promise.all([Ada.page.keyboard.press(caretKeys.Home), Ben.page.keyboard.press(caretKeys.End)]);
  await Ada.page.waitForTimeout(400);
  await Promise.all([Ada.page.keyboard.type('LEFT ', { delay }), Ben.page.keyboard.type(' RIGHT', { delay })]);
}

async function expectBothRead(state: State, lines: string[]) {
  await expectLines([state.Ada, state.Ben], lines);
  state.lines = lines;
}

Given('Ada and Ben have the same empty page open', SET, async ({ browser, request, baseURL, $testInfo }) => {
  const { a, b, close } = await openInTwoEditors({ browser, request, baseURL }, $testInfo);

  states.set($testInfo, { Ada: a, Ben: b, lines: [], close });
  await a.editor.click({ position: { x: 200, y: 12 } });
});

After(SET, async ({ $testInfo }) => {
  await states.get($testInfo)?.close();
});

When('{word} types {string}', SET, async ({ $testInfo }, person: string, text: string) => {
  const { page } = sessionOf($testInfo, person);

  await page.keyboard.type(text, { delay: 40 });
  // What follows is its own undo step.
  await page.waitForTimeout(400);
});

When(
  /^(Ada|Ben) types "(.+)" at the (start|end) of "(.+)"$/,
  SET,
  async ({ $testInfo }, person: string, text: string, end: string, line: string) => {
    const session = sessionOf($testInfo, person);

    await putCaret(session, line, end === 'start' ? 'Home' : 'End');
    await session.page.keyboard.type(text, { delay: 60 });
  }
);

When('{word} presses {word}', SET, async ({ $testInfo }, person: string, key: string) => {
  const shortcuts: Record<string, string> = { Undo: 'ControlOrMeta+z', Redo: 'ControlOrMeta+Shift+z' };

  await sessionOf($testInfo, person).page.keyboard.press(shortcuts[key] ?? key);
});

When('{word} presses Enter before {string}', SET, async ({ $testInfo }, person: string, endOfLine: string) => {
  const { page } = sessionOf($testInfo, person);

  for (let i = 0; i < endOfLine.length; i++) await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
});

When('{word} presses Backspace at the start of {string}', SET, async ({ $testInfo }, person: string, line: string) => {
  const session = sessionOf($testInfo, person);

  await putCaret(session, line, 'Home');
  await session.page.keyboard.press('Backspace');
});

When('{word} adds a {word} block with the text {string}', SET, async ({ $testInfo }, person, type, text) => {
  const { page } = sessionOf($testInfo, person);

  await page.keyboard.type(`/${type}`, { delay: 60 });
  await page.getByTestId(`slash-menu-${type}`).click();
  await page.waitForTimeout(500);
  await page.keyboard.type(text);
});

When(
  'Ada and Ben type at the two ends of each new line at the same time',
  SET,
  async ({ $testInfo }, table: DataTable) => {
    const state = stateOf($testInfo);
    const lines: string[] = [];

    for (const { line, 'ms per key': delay } of table.hashes()) {
      if (lines.length) {
        await state.Ada.page.keyboard.press(caretKeys.documentEnd);
        await state.Ada.page.keyboard.press('Enter');
      }

      await state.Ada.page.keyboard.type(line);
      await typeTogether(state, line, Number(delay));
      lines.push(`LEFT ${line} RIGHT`);
      await expectBothRead(state, lines);
    }
  }
);

When(
  'Ada and Ben type at the two ends of {string} {int} times at the same time',
  SET,
  async ({ $testInfo }, line: string, times: number) => {
    const state = stateOf($testInfo);
    let expected = line;

    for (const delay of [110, 80, 65].slice(0, times)) {
      await typeTogether(state, line, delay);
      expected = `LEFT ${expected} RIGHT`;
      await expectBothRead(state, [expected]);
    }
  }
);

Then('both read', SET, async ({ $testInfo }, table: DataTable) => {
  await expectBothRead(
    stateOf($testInfo),
    table.raw().map(([line]) => line)
  );
});

Then('{word} sees {int} nested list item(s)', SET, async ({ $testInfo }, person: string, count: number) => {
  const list = '[data-block-type="bulleted_list"]';

  await expect(sessionOf($testInfo, person).editor.locator(`${list} ${list}`)).toHaveCount(count);
});

Then('{word} reads the same after a reload', SET, async ({ $testInfo }, person: string) => {
  const session = sessionOf($testInfo, person);

  await session.page.reload();
  await expect(session.editor).toBeVisible({ timeout: 30000 });
  await expectLines([session], stateOf($testInfo).lines);
});
