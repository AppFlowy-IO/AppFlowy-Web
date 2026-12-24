import { expect, Page, test } from '@playwright/test';

/** Opens the charts, all in one font if it is given, on a page in this language and with this style. */
async function open(page: Page, { font = '', lang = 'en', style = '' } = {}) {
  await page.route('**/presentation-chart-fixture*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<html lang="${lang}"><head><style>${style}</style></head><body><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/playwright/support/presentation-chart.fixture.tsx');
    </script></body></html>`,
    })
  );
  await page.goto('/presentation-chart-fixture' + (font && '?font=' + font));
  await expect(page.locator('[data-chart] svg')).toHaveCount(68);
}

/** Numbers that are broken or cut, and names without a whole line. */
const faults = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-chart]')].flatMap((chart) => {
      const found: string[] = [];
      const report = (fault: string, text: string) =>
        found.push(`${chart.getAttribute('data-chart')}: ${fault} ${text}`);
      // A chart with larger labels is enlarged as a whole.
      const pixel = chart.querySelector('svg')?.getScreenCTM()?.a ?? 1;
      // A foreignObject and the chart itself clip their text without a sign of it.
      const clipOf = (element: Element) =>
        (element.closest('foreignObject:not([style*="overflow: visible"]), svg') ?? chart).getBoundingClientRect();
      const walker = document.createTreeWalker(chart, NodeFilter.SHOW_TEXT);

      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const clip = clipOf(node.parentElement as Element);
        const lines = document.createRange();
        // An ellipsis hides the lines below its box.
        const end = Math.min((node.parentElement as Element).getBoundingClientRect().bottom, clip.bottom);

        lines.selectNodeContents(node);
        // The last five pixels of a line are below its letters.
        for (const line of lines.getClientRects())
          if (line.top < end - 5 * pixel && line.bottom > clip.bottom + 5 * pixel) report('half of', node.data);

        for (const number of node.data.matchAll(/\S*\d\S*/g)) {
          const range = document.createRange();

          range.setStart(node, number.index ?? 0);
          range.setEnd(node, (number.index ?? 0) + number[0].length);
          const text = range.getBoundingClientRect();

          if (range.getClientRects().length > 1) report('broken', number[0]);
          if (
            text.top < clip.top - pixel ||
            text.bottom > clip.bottom + pixel ||
            text.left < clip.left - pixel ||
            text.right > clip.right + pixel
          )
            report('cut', number[0]);
        }
      }

      // A name may end with an ellipsis, but one line of it stays.
      for (const name of chart.querySelectorAll('[title]')) {
        const [text, clip] = [name.getBoundingClientRect(), clipOf(name)];

        if (Math.min(text.bottom, clip.bottom) - Math.max(text.top, clip.top) < 8) report('no', name.textContent ?? '');
      }

      return found;
    })
  );

/** Sizes of all texts in a chart, in pixels. */
const sizes = (page: Page, chart: string) =>
  page
    .locator(`[data-chart="${chart}"]`)
    .locator('text, span')
    .evaluateAll((all) => all.map((e) => parseFloat(getComputedStyle(e).fontSize)));

test('a chart shows all of its numbers and names', async ({ page }, testInfo) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  await page.screenshot({ path: testInfo.outputPath('charts.png'), fullPage: true });
  expect(await faults(page)).toEqual([]);

  // A name that needs more room than its box ends with an ellipsis and keeps its tooltip.
  const name = page.locator('[data-chart="bar-1-480"] [title^="Security review"]');

  await expect(name).toHaveCSS('overflow', 'hidden');
  expect(await name.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  // Beside such thin bars the numbers would be too small to read.
  expect(Math.min(...(await sizes(page, 'bar-4-480')))).toBeGreaterThanOrEqual(12);
  expect(errors).toEqual([]);
});

test('the texts of a chart take only the room that they need in Arial', async ({ page }) => {
  await open(page);
  const rows = await page
    .locator('[data-chart="column-4-405"] svg > g[transform]')
    .evaluateAll((keys) => new Set(keys.map((key) => key.getAttribute('transform')?.split(' ')[1])).size);

  // The four names fit side by side, and "$1,080,000" and its key fill their column.
  expect(rows).toBe(1);
  expect(Math.min(...(await sizes(page, 'column-4-405')))).toBeGreaterThan(9.5);
});

for (const { font, lang } of [
  { font: 'Verdana', lang: 'en' },
  { font: 'Courier New', lang: 'en' },
  // No computer has this font. The language of the page chooses the one that stands in for it.
  { font: 'Missing Serif', lang: 'ko-KR' },
])
  test(`charts in ${font} on a page in ${lang} show all of their numbers`, async ({ page }) => {
    await open(page, { font, lang });
    expect(await faults(page)).toEqual([]);
  });

test('a number below a column is not cut when it is a little wider than measured', async ({ page }) => {
  // The canvas does not see this spacing. Some browsers round small letters to whole pixels, which is as much.
  await open(page, { style: '[data-chart="plain"] div:nth-child(2) > span { letter-spacing: 0.4px }' });
  expect(await faults(page)).toEqual([]);
});

test('a chart is drawn again when its web font arrives', async ({ page }) => {
  let arrive = () => {};
  const arrival = new Promise<void>((resolve) => (arrive = resolve));

  await page.route('**/late.woff2', async (route) => {
    await arrival;
    // Its numbers are wider than those of the serif font that stands in for it.
    await route.fulfill({ path: 'node_modules/katex/dist/fonts/KaTeX_Typewriter-Regular.woff2' });
  });
  await open(page, { font: 'Late Serif', style: '@font-face { font-family: "Late Serif"; src: url(/late.woff2); }' });
  arrive();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Late Serif"'))).toBe(true);
  // The other charts of this page are drawn without their slide, which waits for the font.
  expect((await faults(page)).filter((fault) => fault.startsWith('plain'))).toEqual([]);
});
