import { APIRequestContext, Browser, BrowserContext, expect, Locator, Page, TestInfo } from '@playwright/test';

import { signInAndWaitForApp } from './auth-flow-helpers';
import { createDocumentPageAndNavigate } from './page-utils';
import { generateRandomEmail } from './test-config';

export interface EditorSession {
  page: Page;
  editor: Locator;
}

/** One document open in two browser profiles, which can only reach each other through the server. */
export async function openInTwoEditors(
  { browser, request, baseURL }: { browser: Browser; request: APIRequestContext; baseURL?: string },
  testInfo: TestInfo
): Promise<{ a: EditorSession; b: EditorSession; close: () => Promise<void> }> {
  const viewport = { width: 1100, height: 480 };
  const contexts: BrowserContext[] = [];

  for (const label of ['a', 'b']) {
    contexts.push(
      await browser.newContext({
        baseURL,
        viewport,
        // Desktop Chrome emulates a Windows user agent even on Mac. Clear the override
        // so Slate recognizes the same keyboard as Playwright's ControlOrMeta.
        userAgent: '',
        recordVideo:
          process.env.PLAYWRIGHT_VIDEO === 'on' ? { dir: testInfo.outputPath(label), size: viewport } : undefined,
      })
    );
  }

  const [pageA, pageB] = await Promise.all(contexts.map((context) => context.newPage()));
  const email = generateRandomEmail();

  await signInAndWaitForApp(pageA, request, email, 0);
  const viewId = await createDocumentPageAndNavigate(pageA);

  const session = (page: Page) => ({ page, editor: page.locator(`#root #editor-${viewId}`) });
  const a = session(pageA);
  const b = session(pageB);

  await signInAndWaitForApp(pageB, request, email, 0);
  // The app opens the first page after signing in, which can win over this navigation.
  await expect(async () => {
    await pageB.goto(pageA.url());
    await expect(b.editor).toBeVisible({ timeout: 10000 });
  }).toPass({ timeout: 45000 });
  return {
    a,
    b,
    close: async () => {
      await Promise.all(contexts.map((context) => context.close()));
    },
  };
}

/** The text of each non-empty line, as the user reads it, without spaces at its ends. */
export async function lines({ editor }: EditorSession): Promise<string[]> {
  const texts = await editor.locator('[data-block-type]').evaluateAll((blocks) =>
    blocks.map((block) =>
      Array.from(block.querySelectorAll('[data-slate-string="true"]'))
        // A nested line is a block of its own.
        .filter((node) => node.closest('[data-block-type]') === block)
        .map((node) => node.textContent)
        .join('')
        .trim()
    )
  );

  return texts.filter(Boolean);
}

export async function expectLines(sessions: EditorSession[], expected: string[]): Promise<void> {
  for (const session of sessions) {
    await expect.poll(() => lines(session), { timeout: 15000 }).toEqual(expected);
  }
}
