import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const peer = 'reviewer-with-a-long-name-in-the-harbor-handover-fixture@example.com';

for (const range of [false, true]) {
  test(`the peer's ${
    range ? 'selection' : 'caret'
  } leaves adjacent typing readable until its name is requested`, async ({ page, integrationsURL }) => {
    const url = new URL('/app/remote-selection-fixture', integrationsURL);

    url.searchParams.set('name', peer);
    if (range) {
      url.searchParams.set('range', '1');
      await page.setViewportSize({ width: 360, height: 640 });
    }
    await page.route('**/app/remote-selection-fixture?*', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('remote-selection') })
    );
    await page.goto(url.href, { waitUntil: 'commit' });
    const editor = page.getByTestId('editor-content');
    const north = editor.locator('[data-slate-string]').first();
    const south = editor.getByText('South marker. Coral intake ready.', { exact: true });

    await expect(north).toHaveText('North marker.', { timeout: 60_000 });
    const initial = (await north.boundingBox())!;

    await page.mouse.click(initial.x + initial.width + 4, initial.y + initial.height / 2);
    await page.keyboard.type(' Amber dispatch ready.');
    await expect(north).toHaveText('North marker. Amber dispatch ready.');
    await expect(page.getByText(peer, { exact: true })).toBeHidden({ timeout: 1500 });

    const marker = page.getByRole('img', { name: peer, exact: true });

    await expect(marker).toBeVisible();
    const neighbor = (await north.boundingBox())!;
    const anchor = (await south.boundingBox())!;
    const cap = (await marker.boundingBox())!;

    expect(cap.y).toBeGreaterThanOrEqual(neighbor.y + neighbor.height);
    expect(Math.abs(cap.x + cap.width / 2 - (anchor.x + anchor.width))).toBeLessThan(2);
    await expect(page.locator('.animate-blink')).toHaveCount(range ? 0 : 1);
    await marker.hover();
    const tooltip = page.getByRole('tooltip');

    await expect(tooltip).toHaveText(peer);
    const card = page.locator('[data-slot="tooltip-content"]');
    const cursorColor = await marker.evaluate((element) => getComputedStyle(element).backgroundColor);
    const primaryText = await card.evaluate((element) => {
      const probe = document.createElement('span');

      probe.style.color = 'var(--text-primary)';
      element.append(probe);
      const color = getComputedStyle(probe).color;

      probe.remove();
      return color;
    });

    await expect(card).toHaveCSS('background-color', cursorColor);
    await expect(card).toHaveCSS('color', primaryText);
    await expect(card).toHaveCSS('font-size', '12px');
    await expect(card).toHaveCSS('font-weight', '500');
    await expect(card).toHaveCSS('border-radius', '4px');
    await expect(card).toHaveCSS('padding', '3px 8px');
    await expect(card).toHaveCSS('box-shadow', 'none');
    if (!range) {
      await expect
        .poll(() => card.evaluate((element) => element.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(cap.y + 1);
    }
    await expect(card).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(editor).toBeFocused();
    expect(await north.boundingBox()).toEqual(neighbor);
    expect(await south.boundingBox()).toEqual(anchor);
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
    await marker.focus();
    await expect(tooltip).toHaveText(peer);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();

    await page.mouse.click(anchor.x + anchor.width, anchor.y + anchor.height / 2);
    await page.keyboard.type('!');
    await expect(editor.getByText('South marker. Coral intake ready.!', { exact: true })).toBeVisible();
  });
}
