import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME_FOR_TESTING_EXECUTABLE } });

for (const theme of ['light', 'dark']) {
  test(`chat uses document mention labels and preserves message ranges in ${theme} mode`, async ({
    page,
    integrationsURL,
  }, info) => {
    const errors: string[] = [];

    await page.setViewportSize({ width: 800, height: 600 });

    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/workspace/workspace/mentions/search', (route) =>
      route.fulfill({
        json: {
          code: 0,
          data: {
            sections: [
              {
                kind: 'people',
                title: 'People',
                items: [
                  {
                    kind: 'person',
                    object_id: 'person',
                    title: 'Annie Lee',
                    subtitle: 'private@example.com',
                    mention: { type: 'person', person_id: 'person', person_name: 'Annie Lee', page_id: 'chat' },
                  },
                  {
                    kind: 'person',
                    object_id: 'nameless',
                    title: 'USER@example.com',
                    subtitle: 'user@example.com',
                    mention: { type: 'person', person_id: 'nameless', person_name: 'USER@example.com', page_id: 'chat' },
                  },
                ],
              },
              {
                kind: 'pages',
                title: 'Pages',
                items: [
                  {
                    kind: 'page',
                    object_id: 'page',
                    title: 'Roadmap',
                    mention: { type: 'page', page_id: 'page' },
                  },
                ],
              },
            ],
          },
        },
      })
    );
    await page.route('**/chat-mentions?*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: fixtureHTML('chat-mentions'),
      })
    );
    await page.goto(new URL(`/chat-mentions?theme=${theme}`, integrationsURL).href);
    const editor = page.getByRole('textbox');

    await expect(editor).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(theme === 'dark'));

    for (const id of ['chat-input-mention', 'chat-question-mention']) {
      const mentions = page.getByTestId(id);

      await expect(mentions.locator('.mention-person')).toHaveText('@Annie Lee');
      await expect(mentions.locator('.mention-icon svg').first()).toBeVisible();
      await expect(mentions.locator('.mention-content')).toHaveText('Roadmap');
      await expect(mentions.locator('.mention-inline')).toHaveCSS('text-decoration-line', 'underline');
      await expect(mentions.first()).not.toHaveClass(/bg-fill-info-light/);
    }

    await editor.press('End');
    await page.keyboard.type('?');
    await editor.press('Enter');
    await expect(page.locator('output')).toHaveText(
      JSON.stringify({
        content: 'Ask @Annie Lee about @Roadmap?',
        mentions: [
          { type: 'person', person_id: 'person', start: 4, end: 14 },
          { type: 'page', view_id: 'page', start: 21, end: 29 },
        ],
      })
    );
    const person = page.getByTestId('chat-question-mention').first();

    await person.focus();
    await person.press('ArrowDown');
    const card = page.getByTestId('chat-question-mention-card');

    await expect(card).toBeVisible();
    await expect(card.getByTestId('chat-mention-person-role')).toHaveAttribute('data-role', 'member');
    await expect(card).not.toContainText('private@example.com');
    await expect(card).not.toContainText('Private profile');
    await expect(card).toHaveCSS('border-radius', '12px');
    await page.screenshot({ path: info.outputPath('chat-person-card.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(person).toBeFocused();
    await expect(card).toBeHidden();
    await page.screenshot({ path: info.outputPath('chat-mentions.png') });

    const pageMention = page.getByTestId('chat-question-mention').last();

    await pageMention.press('ArrowDown');
    await expect(card.getByTestId('chat-mention-page-title')).toHaveText('Roadmap');
    await expect(card.getByRole('button')).toBeFocused();
    await page.screenshot({ path: info.outputPath('chat-page-card.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(pageMention).toBeFocused();
    await expect(card).toBeHidden();

    await editor.press('End');
    await page.keyboard.type(' @');
    const menu = page.getByTestId('mention-panel');

    await expect(menu.getByText('Annie Lee', { exact: true })).toBeVisible();
    await expect(menu.getByText('Anonymous', { exact: true })).toBeVisible();
    await expect(menu).not.toContainText(/@example\.com/i);
    await expect(menu.getByRole('switch')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('chat-picker.png'), animations: 'disabled' });
    await menu.getByText('Roadmap', { exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(editor.locator('.mention-content')).toHaveText(['Roadmap', 'Roadmap']);
    expect(errors).toEqual([]);
  });
}
