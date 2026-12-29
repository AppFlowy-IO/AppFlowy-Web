import { expect, type Page } from '@playwright/test';

import { ChatSelectors } from './selectors';

/**
 * The chat's message box is a textarea, or an editor with an @ menu where the server lets the
 * reader mention pages or people. A test finds it by `ChatSelectors.messageBox`, never by its tag:
 * `fill`, `press` and `pressSequentially` work on both. What it holds is read here, because
 * `toHaveValue` reads a textarea only.
 */

/** What the box holds: the value of the textarea, or the text of the editor with each pill as its '@label'. */
export function chatMessageBoxText(page: Page): Promise<string> {
  return ChatSelectors.messageBox(page).evaluate((box) =>
    box instanceof HTMLTextAreaElement
      ? box.value
      : // The editor keeps the caret's places with zero-width characters, which are no part of its text.
        (box.textContent ?? '').split(String.fromCharCode(0xfeff)).join('')
  );
}

/** Waits until the box holds `expected`, as `toHaveValue` waits for an input. */
export async function expectChatMessageBoxText(page: Page, expected: string | RegExp) {
  const text = expect.poll(() => chatMessageBoxText(page));

  if (typeof expected === 'string') await text.toBe(expected);
  else await text.toMatch(expected);
}
