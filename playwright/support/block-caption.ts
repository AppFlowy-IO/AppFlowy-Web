import { expect, Locator } from '@playwright/test';

export async function checkCaptionExit(caption: Locator, text: string) {
  await expect(caption).toHaveValue(text);
  await caption.click({ clickCount: 3, position: { x: 12, y: 8 } });
  await expect
    .poll(() => caption.evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd]))
    .toEqual([0, text.length]);
  const page = caption.page();
  const owner = caption.locator('xpath=ancestor::*[@data-block-type][1]');
  const next = owner.locator('xpath=following-sibling::*[@data-block-type][1]');

  await caption.press('Enter');
  await page.keyboard.type('Next line');
  await expect(page.getByTestId('editor-content')).toBeFocused();
  await expect(next).toHaveAttribute('data-block-type', 'paragraph');
  await expect(next).toHaveText('Next line');
  await expect(caption).not.toBeFocused();
  await expect(caption).toHaveValue(text);
  await caption.click();
  await expect(caption).toBeFocused();
  await caption.press('Escape');
  await expect(caption).not.toBeFocused();
  await expect(caption).toHaveValue(text);
}
