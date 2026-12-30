import { expect, Page } from '@playwright/test';

// Pasting inserts a mention immediately. Dismiss the format picker before
// clicking the resulting mention so the first click reaches the link.
export async function pasteBlockLinkAsMention(page: Page) {
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByTestId('paste-as-mention')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('paste-as-panel')).toBeHidden();
}
