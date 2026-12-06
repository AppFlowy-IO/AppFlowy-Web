import { test as base } from '@playwright/test';

export const test = base.extend<{ calloutStory: 'editing' | 'body-blocks' }>({
  calloutStory: ['editing', { option: true }],
  // Storybook compiles the full editor on first load. Give that setup its own
  // deadline so every test gets its full interaction budget, even on a cold CI runner.
  page: [
    async ({ page, calloutStory }, use, info) => {
      await page.goto(
        `/iframe.html?id=editor-blocks-callout--${calloutStory}&viewMode=story&theme=${info.project.name}`,
        {
          waitUntil: 'commit',
        }
      );
      await page.getByTestId('callout').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      await use(page);
    },
    { scope: 'test', timeout: 90_000 },
  ],
});
