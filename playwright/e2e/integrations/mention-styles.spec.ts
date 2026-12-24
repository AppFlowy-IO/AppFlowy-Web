import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

test.use({
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME_FOR_TESTING_EXECUTABLE },
  locale: 'en-US',
  viewport: { width: 1024, height: 960 },
});

test.beforeEach(async ({ page }) => {
  // A wildcard also intercepts editor modules loaded by writable documents.
  await page.route(
    (url) => url.pathname === '/mentions',
    (route) => route.fulfill({ contentType: 'text/html', body: fixtureHTML('mention-styles') })
  );
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    for (const body of ['document', 'row']) {
      test(`person cards in the ${body} body preserve editing and respect guest access`, async ({
        page,
        integrationsURL,
      }) => {
        test.setTimeout(90000);

        if (body === 'row') {
          // The writable row editor checks its local first-body journal before loading a document.
          await page.addInitScript(() => {
            if (location.pathname !== '/mentions') return;

            localStorage.setItem(
              'token',
              JSON.stringify({
                user: { id: 'fixture-reader' },
                access_token: 'fixture',
                refresh_token: 'fixture',
                expires_at: Math.floor(Date.now() / 1000) + 3600,
              })
            );
          });
        }

        const url = new URL('/mentions?body=' + body, integrationsURL);
        const mention = page.locator('.mention-person');
        const card = page.locator('[data-slot="tooltip-content"]');

        await page.goto(url.href);
        await expect(mention).toHaveText('@Andrew', { timeout: 45000 });
        const editor = page.locator('[data-slate-editor="true"]').first();

        await editor.getByText('today', { exact: true }).click();
        await page.keyboard.press('End');
        await mention.hover();
        await expect(mention).toHaveCSS('cursor', 'pointer');
        await expect(card).toContainText('andrew@example.org');
        await expect(card.locator('strong')).toHaveText('open source');
        await expect(card).toHaveCSS('width', '280px');
        if (process.env.CAPTURE) {
          await page.screenshot({ path: process.env.CAPTURE + '/' + colorScheme + '-' + body + '.png', animations: 'disabled' });
        }

        await expect(editor).toBeFocused();
        await page.context().route('https://appflowy.com/**', (route) => route.fulfill({ body: 'Profile link' }));
        const popup = page.waitForEvent('popup');

        await card.getByRole('link', { name: 'appflowy' }).click();
        await (await popup).close();
        await page.bringToFront();
        await expect(editor).toBeFocused();
        await expect(page.locator('.mention.selected')).toHaveCount(0);
        await page.mouse.move(2, 2, { steps: 8 });
        await expect(card).toHaveCount(0);
        await page.keyboard.type('!');
        await expect(editor).toContainText('today!');
        await expect(mention).toHaveText('@Andrew');

        await page.goto(url.href + '&readonly&profile=restricted');
        await expect(mention).toHaveText('@Andrew');
        await mention.hover();
        await expect(mention).toHaveCSS('cursor', 'pointer');
        await expect(card).toContainText('Andrew');
        await expect(card).not.toContainText('andrew@example.org');
        await expect(card.locator('img, strong, a')).toHaveCount(0);
      });
    }

    test('profile updates reach both mounted mentions without reloading', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?roster', integrationsURL).href);
      const mentions = page.locator('[data-mention-id="andrew"]');

      await expect(mentions).toHaveText(['@Andrew', '@Andrew'], { timeout: 45000 });
      await page.getByRole('button', { name: 'Update profile' }).click();
      await expect(mentions).toHaveText(['@Alex', '@Alex']);
      await mentions.last().hover();
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(card).toContainText('Alex');
      await expect(card).not.toContainText('Andrew');
    });

    test('legacy Desktop mentions survive editing and reopening both fields', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?legacy', integrationsURL).href);
      const title = page.getByTestId('row-title-input');
      const property = page.getByTestId('property');

      for (const field of [title, property]) {
        await expect(field.locator('.mention-person').first()).toHaveText('@Andrew', { timeout: 45000 });
        await expect(field.locator('[data-mention-id="page"]')).toHaveText('Design tasks');
      }

      await title.getByText('together', { exact: true }).click();
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('title'))).toContain('together!');

      const reminder = property.locator('.mention').nth(1).locator('.mention-inline');

      await reminder.click();
      await page.getByRole('button', { name: /Reminder.*At time of event/i }).click();
      await page.getByRole('button', { name: '5 minutes before', exact: true }).click();
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('notes'))).toContain('fiveMinsBefore');

      await page.reload();
      await expect(title).toContainText('together!');
      for (const field of [title, property]) {
        await expect(field.locator('.mention')).toHaveCount(10);
        await expect(field.locator('.mention-person').first()).toHaveText('@Andrew');
        await expect(field.locator('[data-mention-id="tasks-db"]')).toContainText('Tasks');
      }

      await reminder.click();
      await expect(page.getByRole('button', { name: /Reminder.*5 minutes before/i })).toBeVisible();
    });

    test('following a bio link preserves the row title caret', async ({ page, integrationsURL }) => {
      await page.context().route('https://appflowy.com/**', (route) => route.fulfill({ body: 'Profile link' }));
      await page.goto(new URL('/mentions', integrationsURL).href);
      const title = page.getByTestId('row-title-input');
      const mention = title.locator('.mention-person').first();

      await title.getByText('together', { exact: true }).click({ timeout: 45000 });
      await page.keyboard.press('End');
      await mention.hover();
      const popup = page.waitForEvent('popup');

      await page.getByRole('link', { name: 'appflowy' }).click();
      await (await popup).close();
      await page.bringToFront();
      await page.keyboard.type('!');
      await expect(title).toContainText('together!');
      await expect(mention).toHaveText('@Andrew');
    });

    test('person cards adapt to the profile and reader permissions', async ({ page, integrationsURL }) => {
      for (const [profile, label, height] of [
        ['guest', 'Guest', 268],
        ['contact', 'Contact', 308],
        ['invited', 'Member (Invited)', 308],
        ['restricted', 'Member', 248],
      ] as const) {
        await page.goto(new URL('/mentions?profile=' + profile, integrationsURL).href);
        await page.getByTestId('property').locator('.mention-person').first().hover({ timeout: 45000 });
        const card = page.locator('[data-slot="tooltip-content"]');

        await expect(card).toContainText(label);
        await expect(card).toHaveCSS('height', height + 'px');
        await expect(card.locator('[data-slot="avatar"]').first()).toHaveCSS(
          'width',
          profile === 'contact' || profile === 'invited' ? '90px' : '100px'
        );
        if (profile === 'restricted') {
          await expect(card).not.toContainText('andrew@example.org');
          await expect(card).not.toContainText('open source');
          await expect(card.locator('img')).toHaveCount(0);
        }
      }
    });

    test('row title and Text property mentions', async ({ page, integrationsURL }) => {
      test.setTimeout(150000);

      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
      await page.goto(new URL('/mentions', integrationsURL).href);
      const property = page.getByTestId('property');
      const title = page.getByTestId('row-title-input');

      await expect(property.locator('.mention')).toHaveCount(10, { timeout: 45000 });
      await expect(title.locator('.mention')).toHaveCount(10);
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      await expect(property).toContainText('Design tasks');
      const iconSecondary = colorScheme === 'dark' ? 'rgb(181, 187, 211)' : 'rgb(111, 116, 140)';
      const textPrimary = colorScheme === 'dark' ? 'rgb(228, 232, 245)' : 'rgb(33, 35, 42)';

      for (const field of [title, property]) {
        const documentLink = field.locator('[data-mention-id="page"]');
        const databaseLink = field.locator('[data-mention-id="tasks-db"]');

        await expect(databaseLink.locator('svg path').first()).toHaveCSS('fill', iconSecondary);
        await expect(documentLink.locator('svg path').first()).toHaveCSS('stroke', iconSecondary);
        await expect(documentLink.locator('.link-arrow-overlay path').last()).toHaveCSS('stroke', iconSecondary);
        for (const name of [
          documentLink.getByText('Design tasks', { exact: true }),
          databaseLink.locator('.mention-content'),
        ]) {
          await expect(name).toHaveCSS('color', textPrimary);
          await expect(name).toHaveCSS('opacity', '1');
        }
      }

      const capture = async (name: string) => {
        if (!process.env.CAPTURE) return;
        await page.waitForTimeout(250);
        await page.screenshot({
          path: process.env.CAPTURE + '/' + colorScheme + '-' + name + '.png',
          animations: 'disabled',
        });
      };

      const tooltip = page.getByRole('tooltip');
      const picker = page.getByRole('switch', { name: /include time/i });
      const editor = page.getByTestId('rich-text-cell-editor');
      const expected = [
        'December 8, 2026',
        'December 9, 2026 09:00',
        'December 7, 2026 09:00',
        'andrew@example.org',
        'Deleted',
        'Product',
        '12/7/2026',
        'could not be found',
      ];

      await capture('normal');
      for (const [area, loc] of [
        ['title', title],
        ['text', property],
      ] as const) {
        await expect(loc.getByText('Archived brief', { exact: true })).toBeVisible();
        await expect(loc.locator('.mention').nth(2).locator('.mention-inline')).toHaveClass(/text-text-error/);
        expect(await loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        const long = loc.locator('[data-mention-id="long"]');

        expect(await long.evaluate((el) => el.getClientRects().length)).toBeGreaterThan(1);
        const start = await long.evaluate((el) => {
          const icon = el.querySelector('svg')!.getBoundingClientRect();
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let name = walker.nextNode();

          while (name && !name.textContent?.startsWith('Q4_')) name = walker.nextNode();
          if (!name) throw new Error('Missing long page name');
          const range = document.createRange();

          range.setStart(name, 0);
          range.setEnd(name, 1);
          const first = range.getBoundingClientRect();

          return {
            iconRight: icon.right,
            iconTop: icon.top,
            iconBottom: icon.bottom,
            left: first.left,
            middle: first.top + first.height / 2,
          };
        });

        expect(start.middle).toBeGreaterThan(start.iconTop);
        expect(start.middle).toBeLessThan(start.iconBottom);
        expect(start.left).toBeGreaterThanOrEqual(start.iconRight);
        expect(start.left - start.iconRight).toBeLessThanOrEqual(5);
        for (const [index, kind] of [
          'date',
          'reminder',
          'overdue',
          'person',
          'deleted',
          'page',
          'trash',
          'missing',
        ].entries()) {
          await loc.locator('.mention').nth(index).locator('span').first().hover();
          await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(expected[index]);
          if (kind === 'page') {
            await expect(tooltip).toHaveText('Design tasks');
            await expect(page.locator('[data-slot="tooltip-content"] img')).toHaveCount(1);
            await expect(tooltip.locator('img')).toHaveCount(0);
          }

          if (kind === 'person') {
            await expect(loc.locator('.mention-person').first()).toHaveCSS('cursor', 'pointer');
            const card = page.locator('[data-slot="tooltip-content"]');
            const banner = card.locator('img').first();

            await expect(card).toHaveCSS('width', '280px');
            await expect(card).toHaveCSS('height', '336px');
            await expect(card).toHaveCSS('border-radius', '12px');
            await expect(banner).toHaveCSS('width', '264px');
            await expect(banner).toHaveCSS('height', '80px');
            await expect(card.locator('[data-slot="avatar"]').first()).toHaveCSS('border-width', '5px');
            await expect(banner).toHaveAttribute('src', /banner_yellow\.png/);
            await expect.poll(() => banner.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
            await expect(card).not.toContainText('Image load failed');
            await expect(card.locator('strong').first()).toHaveText('open source');
            await expect(card.getByRole('link', { name: 'appflowy' }).first()).toHaveAttribute(
              'href',
              'https://appflowy.com'
            );
            await expect(card).not.toContainText('](');
          }

          if (kind === 'deleted') {
            await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCSS('height', '196px');
          }

          await capture(area + '-' + kind);
          await page.mouse.move(10, 10, { steps: 5 });
          await expect(tooltip).toHaveCount(0);
        }
      }

      for (const [index, name] of ['title-date-picker', 'title-reminder-picker'].entries()) {
        await title.locator('.mention').nth(index).locator('.mention-inline').click();
        await expect(picker).toBeVisible();
        await expect(page.getByRole('button', { name: /Reminder.*At time of event/i })).toHaveCount(index);
        await capture(name);
        await page.keyboard.press('Escape');
        await expect(picker).toHaveCount(0);
      }

      await property.locator('.mention').nth(1).locator('.mention-inline').click();
      await expect(page.getByRole('button', { name: /Reminder.*At time of event/i })).toBeVisible();
      await capture('direct-reminder');
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await property.locator('.mention').first().locator('.mention-inline').click();
      await expect(picker).toBeVisible();
      await expect(page.locator('[data-radix-popper-content-wrapper] input').first()).toHaveValue('12/08/2026');
      await capture('direct-date');
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await property
        .getByText('Review', { exact: false })
        .first()
        .click({ position: { x: 5, y: 8 } });
      await expect(editor).toBeFocused();
      await expect(property.locator(':scope > div').first()).toHaveCSS('outline-style', 'solid');
      await capture('focus');
      await property.locator('.mention').nth(1).locator('.mention-inline').click();
      await expect(picker).toBeVisible();
      const reminder = page.getByRole('button', { name: /Reminder.*At time of event/i });

      await expect(reminder).toBeVisible();
      await capture('picker');
      await reminder.click();
      await page.getByRole('button', { name: '5 minutes before', exact: true }).click();
      await expect(page.getByRole('button', { name: /Reminder.*5 minutes before/i })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('notes'))).toContain('fiveMinsBefore');
      await property.locator('[data-mention-id="trash"]').click();
      await expect(page.locator('body')).not.toHaveAttribute('data-opened');
      await property.locator('[data-mention-id="page"]').click();
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'page');
      await page.getByText('Rename', { exact: true }).evaluate((el) => (el as HTMLElement).click());
      await expect(property).toContainText('Renamed');
      await expect(title).toContainText('Renamed');
      await capture('rename');
      await page.goto(new URL('/mentions?readonly', integrationsURL).href);
      await expect(property).toContainText('Design tasks');
      await capture('readonly');
      for (const loc of [property, title]) {
        await loc.locator('.mention').first().locator('.mention-inline').click();
        await expect(picker).toHaveCount(0);
        await expect(loc.locator('[contenteditable=true]')).toHaveCount(0);
      }
    });
  });
}
