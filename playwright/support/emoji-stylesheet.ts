import type { BrowserContext, Page } from '@playwright/test';

const emojiStylesheet = 'https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&display=swap';

// Register after the fixture's network guard. Only the global.css import is served locally.
export function mockEmojiStylesheet(target: Page | BrowserContext) {
  return target.route((url) => url.href === emojiStylesheet, (route) => {
    const request = route.request();

    if (request.method() !== 'GET' || request.resourceType() !== 'stylesheet') return route.fallback();
    return route.fulfill({ contentType: 'text/css', body: '' });
  });
}
