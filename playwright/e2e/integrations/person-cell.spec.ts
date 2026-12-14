import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

test('respondent names follow the desktop width cap, wrapping and horizontal scrolling', async ({
  page,
  integrationsURL,
}) => {
  const longName = 'Harbor Operations and Customer Success Team';

  await page.route('**/person-cell-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('person-cell') })
  );
  await page.route('**/api/workspace/test/mentionable-person', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          persons: [
            { person_id: 'harbor', name: longName },
            { person_id: 'ada', name: 'Ada' },
          ],
        },
      },
    })
  );
  await page.goto(new URL('/person-cell-fixture', integrationsURL).href);

  for (const width of [133, 360]) {
    for (const wrap of [false, true]) {
      const cell = page.getByTestId(`person-cell-${width}-${wrap}-respondent`);
      const labels = cell.locator('.person-cell-name');

      await expect(labels).toHaveText([longName, 'Anonymous', 'Ada']);
      const name = labels.first();

      await expect(name).toHaveCSS('text-overflow', 'ellipsis');
      await expect.poll(() => name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await expect(name).toHaveAttribute('title', longName);
      await expect(name.locator('..')).toHaveCSS('width', `${wrap ? Math.min(width, 200) : 200}px`);
      for (const shortName of [labels.nth(1), labels.nth(2)]) {
        expect(await shortName.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
      }
    }
  }

  const scrolling = page.getByTestId('person-cell-133-false-respondent');

  await scrolling.hover();
  await page.mouse.wheel(400, 0);
  await expect.poll(() => scrolling.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  const wrapped = page.getByTestId('person-cell-133-true-respondent');

  expect(await wrapped.evaluate((el) => el.clientWidth === el.scrollWidth)).toBe(true);
  const positions = await wrapped
    .locator('.person-cell-name')
    .evaluateAll((labels) => labels.map((el) => el.getBoundingClientRect().top));

  expect(positions[1]).toBeGreaterThan(positions[0]);
});
