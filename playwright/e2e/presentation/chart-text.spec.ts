import { expect, test } from '@playwright/test';

test('long category names never hide the numbers of a chart', async ({ page }, testInfo) => {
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
  await expect(page.locator('[data-chart] svg')).toHaveCount(20);
  await page.screenshot({ path: testInfo.outputPath('charts.png'), fullPage: true });

  // A foreignObject and the chart itself clip their text without a sign of it.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('[data-chart]')].flatMap((chart) => {
      const walker = document.createTreeWalker(chart, NodeFilter.SHOW_TEXT);
      const found: string[] = [];

      while (walker.nextNode()) {
        const node = walker.currentNode;
        const range = document.createRange();

        if (!/\d/.test(node.textContent ?? '')) continue;
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        const clip = (node.parentElement?.closest('foreignObject') ?? chart).getBoundingClientRect();

        if (text.top < clip.top - 1 || text.bottom > clip.bottom + 1 || text.left < clip.left - 1 || text.right > clip.right + 1)
          found.push(chart.getAttribute('data-chart') + ': ' + node.textContent);
      }

      return found;
    })
  );

  expect(cut).toEqual([]);
  // A name that needs more room than its box ends with an ellipsis and keeps its tooltip.
  const name = page.locator('[data-chart="bar-1-480"] [title^="Security review"]');

  await expect(name).toHaveCSS('overflow', 'hidden');
  expect(await name.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  expect(errors).toEqual([]);
});
