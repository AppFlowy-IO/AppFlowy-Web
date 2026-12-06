import { block, expect, insert, snapshot, test } from '../../support/video';

// Migrated from e2e/video-embed.spec.ts: keep existing URL-normalization cases
// while exercising the real editor without a live signup for every scenario.
for (const [input, expected] of [
  ['youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=dQw4w9WgXcQ'],
  ['HTTPS://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://vimeo.com/148751763', 'https://vimeo.com/148751763'],
  ['https://example.com/video.mp4', 'https://example.com/video.mp4'],
]) {
  test(`video link insertion preserves normalization: ${input}`, async ({ page }) => {
    await insert(page);
    await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
    const inputField = page.getByTestId('video-uploader').getByRole('textbox');
    await expect(inputField).toBeFocused();
    await inputField.fill(input);
    await inputField.press('Enter');
    await expect(page.getByTestId('video-uploader')).toHaveCount(0);
    await expect(block(page)).toHaveCount(1);
    await expect(snapshot(page)).toContainText(expected);
    await expect(block(page).getByTestId('video-player')).toBeVisible();
  });
}
for (const extension of ['mp3', 'pdf']) {
  test(`a valid ${extension} URL becomes a bookmark instead of an unplayable video`, async ({ page }) => {
    await insert(page);
    await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
    await page.getByTestId('video-uploader').getByRole('textbox').fill(`https://example.com/document.${extension}`);
    await page.getByRole('button', { name: 'Embed', exact: true }).click();
    await expect(block(page)).toHaveCount(0);
    await expect(page.locator('[data-block-type="link_preview"]')).toHaveCount(1);
    await expect(snapshot(page)).toContainText(`https://example.com/document.${extension}`);
  });
}
