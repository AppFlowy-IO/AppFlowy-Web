import { expect, test } from '@playwright/test';

import { EditorSession, expectLines, openInTwoEditors } from '../../../support/two-editors';

/**
 * AppFlowy-Premium #1777, #1780, #1797 and #1798. Undoing a split or a list move
 * removed what the other person had typed after it, and undoing a join left it on
 * the wrong line, also after a reload. The unit tests cover every block type.
 */
test.describe('Two people in one document', () => {
  test.describe.configure({ retries: 0 });

  let a: EditorSession;
  let b: EditorSession;
  let close: () => Promise<void>;

  test.beforeEach(async ({ browser, request, baseURL }, testInfo) => {
    test.setTimeout(120000);
    ({ a, b, close } = await openInTwoEditors({ browser, request, baseURL }, testInfo));
    await a.editor.click({ position: { x: 200, y: 12 } });
  });

  test.afterEach(() => close());

  /** Puts the caret at an end of the line, and lets the editor take it over before typing. */
  async function caret({ page, editor }: EditorSession, line: string, key: 'Home' | 'End') {
    await editor.getByText(line).click();
    await page.waitForTimeout(300);
    await page.keyboard.press(key);
    await page.waitForTimeout(300);
  }

  async function append(session: EditorSession, line: string, text: string) {
    await caret(session, line, 'End');
    await session.page.keyboard.type(text, { delay: 60 });
  }

  async function reload({ page, editor }: EditorSession) {
    await page.reload();
    await expect(editor).toBeVisible({ timeout: 30000 });
  }

  test('undoing a heading split keeps the other person’s text, also after a new edit', async () => {
    await a.page.keyboard.type('# Plan sample', { delay: 40 });
    await expectLines([a, b], ['Plan sample']);
    for (let i = 0; i < ' sample'.length; i++) await a.page.keyboard.press('ArrowLeft');
    // The split is its own undo step.
    await a.page.waitForTimeout(400);
    await a.page.keyboard.press('Enter');
    await expectLines([a, b], ['Plan', ' sample']);

    await append(b, 'sample', ' East');
    await expectLines([a, b], ['Plan', ' sample East']);
    await a.page.keyboard.press('ControlOrMeta+z');
    await expectLines([a, b], ['Plan sample East']);
    await a.page.keyboard.press('ControlOrMeta+Shift+z');
    await expectLines([a, b], ['Plan', ' sample East']);
    await a.page.keyboard.press('ControlOrMeta+z');
    await expectLines([a, b], ['Plan sample East']);

    // A new edit clears Redo, which was the only way to get the text back.
    await caret(a, 'Plan sample East', 'Home');
    await a.page.keyboard.type('New ', { delay: 60 });
    await a.page.keyboard.press('ControlOrMeta+Shift+z');
    await expectLines([a, b], ['New Plan sample East']);
    await reload(b);
    await expectLines([b], ['New Plan sample East']);
  });

  test('undoing a join and an indent keeps the other person’s text on its line', async () => {
    await a.page.keyboard.type('Red', { delay: 40 });
    await a.page.keyboard.press('Enter');
    await a.page.keyboard.type('Blue', { delay: 40 });
    await expectLines([a, b], ['Red', 'Blue']);
    await caret(a, 'Blue', 'Home');
    await a.page.keyboard.press('Backspace');
    await expectLines([a, b], ['RedBlue']);
    await append(b, 'RedBlue', ' Green');
    await expectLines([a, b], ['RedBlue Green']);
    await a.page.keyboard.press('ControlOrMeta+z');
    await expectLines([a, b], ['Red', 'Blue Green']);

    await append(a, 'Blue Green', '');
    await a.page.keyboard.press('Enter');
    await a.page.keyboard.type('- Parent', { delay: 40 });
    await a.page.keyboard.press('Enter');
    await a.page.keyboard.type('Item', { delay: 40 });
    await a.page.waitForTimeout(400);
    await a.page.keyboard.press('Tab');
    const nested = b.editor.locator('[data-block-type="bulleted_list"] [data-block-type="bulleted_list"]');

    await expect(nested).toHaveCount(1);
    await append(b, 'Item', ' West');
    await expectLines([a, b], ['Red', 'Blue Green', 'Parent', 'Item West']);
    await a.page.keyboard.press('ControlOrMeta+z');
    await expect(nested).toHaveCount(0);
    await expectLines([a, b], ['Red', 'Blue Green', 'Parent', 'Item West']);
    await reload(b);
    await expectLines([b], ['Red', 'Blue Green', 'Parent', 'Item West']);
  });

  /** A peer typing earlier in the line moved the caret, so " RIGHT" was saved as " IGHTR" or " RGHTI". */
  async function typeTogether(line: string, delay: number) {
    await b.editor.getByText(line).click();
    await b.page.waitForTimeout(300);
    await Promise.all([a.page.keyboard.press('Home'), b.page.keyboard.press('End')]);
    await a.page.waitForTimeout(400);
    await Promise.all([a.page.keyboard.type('LEFT ', { delay }), b.page.keyboard.type(' RIGHT', { delay })]);
  }

  test('characters keep their order when both type in one line at once', async () => {
    const expected: string[] = [];

    for (const [index, delay] of [110, 80, 65, 110, 80, 65].entries()) {
      const text = `Signal sample ${index}`;

      if (index) {
        await a.page.keyboard.press('ControlOrMeta+End');
        await a.page.keyboard.press('Enter');
      }

      await a.page.keyboard.type(text);
      await typeTogether(text, delay);
      expected.push(`LEFT ${text} RIGHT`);
      await expectLines([a, b], expected);
    }

    await reload(b);
    await expectLines([b], expected);
  });

  for (const type of ['callout', 'code']) {
    test(`characters keep their order when both type in one ${type} block at once`, async () => {
      let expected = 'Signal sample';

      await a.page.keyboard.type(`/${type}`, { delay: 60 });
      await a.page.getByTestId(`slash-menu-${type}`).click();
      await a.page.waitForTimeout(500);
      await a.page.keyboard.type(expected);

      for (const delay of [110, 80, 65]) {
        await typeTogether('Signal sample', delay);
        expected = `LEFT ${expected} RIGHT`;
        await expectLines([a, b], [expected]);
      }

      await reload(b);
      await expectLines([b], [expected]);
    });
  }
});
