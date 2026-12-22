import { expect, test } from '@playwright/test';

test('a chart shows all of its numbers and names', async ({ page }, testInfo) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/presentation-chart-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<html><body><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/playwright/support/presentation-chart.fixture.tsx');
    </script></body></html>`,
    })
  );
  await page.goto('/presentation-chart-fixture');
  await expect(page.locator('[data-chart] svg')).toHaveCount(32);
  await page.screenshot({ path: testInfo.outputPath('charts.png'), fullPage: true });

  const faults = await page.evaluate(() =>
    [...document.querySelectorAll('[data-chart]')].flatMap((chart) => {
      const found: string[] = [];
      const report = (fault: string, text: string) =>
        found.push(`${chart.getAttribute('data-chart')}: ${fault} ${text}`);
      // A foreignObject and the chart itself clip their text without a sign of it.
      const clipOf = (element: Element) => (element.closest('foreignObject') ?? chart).getBoundingClientRect();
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
          if (line.top < end - 5 && line.bottom > clip.bottom + 5) report('half of', node.data);

        for (const number of node.data.matchAll(/\S*\d\S*/g)) {
          const range = document.createRange();

          range.setStart(node, number.index ?? 0);
          range.setEnd(node, (number.index ?? 0) + number[0].length);
          const text = range.getBoundingClientRect();

          if (range.getClientRects().length > 1) report('broken', number[0]);
          if (
            text.top < clip.top - 1 ||
            text.bottom > clip.bottom + 1 ||
            text.left < clip.left - 1 ||
            text.right > clip.right + 1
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

  expect(faults).toEqual([]);

  // A name that needs more room than its box ends with an ellipsis and keeps its tooltip.
  const name = page.locator('[data-chart="bar-1-480"] [title^="Security review"]');

  await expect(name).toHaveCSS('overflow', 'hidden');
  expect(await name.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  // Beside such thin bars the numbers would be too small to read.
  const sizes = await page
    .locator('[data-chart="bar-4-480"]')
    .locator('text, span')
    .evaluateAll((all) => all.map((e) => parseFloat(getComputedStyle(e).fontSize)));

  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  expect(errors).toEqual([]);
});
