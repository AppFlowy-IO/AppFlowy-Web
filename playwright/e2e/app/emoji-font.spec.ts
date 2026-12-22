import { expect, test } from '@playwright/test';

test('the emoji fallback paints a checkmark in Chromium', async ({ page }) => {
  await page.goto('/');

  const painted = await page.evaluate(async () => {
    const font = '32px "Noto Color Emoji"';
    const checkmark = '✅';

    // An SVG-only font can load successfully and reserve space while drawing no pixels.
    const probe = document.createElement('span');

    probe.style.font = font;
    probe.textContent = checkmark;
    document.body.append(probe);
    await document.fonts.ready;
    probe.remove();

    const canvas = document.createElement('canvas');

    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d')!;

    context.font = font;
    context.fillText(checkmark, 4, 44);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;

    // A missing-glyph box in the default black fill must not pass.
    return pixels.some((green, i) => i % 4 === 1 && green > pixels[i - 1] + 30 && green > pixels[i + 1]);
  });

  expect(painted).toBe(true);
});
