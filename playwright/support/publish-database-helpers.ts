import { expect, Page } from '@playwright/test';

import { DatabaseViewSelectors, ShareSelectors } from './selectors';

export async function getActiveDatabaseViewId(page: Page): Promise<string> {
  const activeTab = DatabaseViewSelectors.activeViewTab(page).first();
  const hasActiveTab = await activeTab
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);

  if (hasActiveTab) {
    const testId = await activeTab.getAttribute('data-testid');
    const viewId = testId?.replace(/^view-tab-/, '');

    if (viewId && viewId !== testId) {
      return viewId;
    }
  }

  const contextViewId = await page
    .evaluate(() => {
      const ctx = (window as any).__TEST_DATABASE_CONTEXT__;

      return typeof ctx?.activeViewId === 'string' ? ctx.activeViewId : null;
    })
    .catch(() => null);

  expect(contextViewId, 'Unable to resolve active database view id').toBeTruthy();
  return contextViewId as string;
}

export function withPublishedDatabaseView(url: string, viewId: string): string {
  const publishedUrl = new URL(url);

  publishedUrl.searchParams.set('v', viewId);
  return publishedUrl.toString();
}

/**
 * Publish through the Share popover. Under parallel load the popover can be
 * torn down by an outline refresh, so the sequence is retried until a publish
 * request leaves the page. Returns the published page URL.
 */
export async function publishCurrentDatabasePage(page: Page): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await ShareSelectors.shareButton(page).click({ force: true });
    const popover = ShareSelectors.sharePopover(page);

    await expect(popover).toBeVisible({ timeout: 10_000 });
    await popover.getByText('Publish', { exact: true }).click({ force: true });
    const publishButton = ShareSelectors.publishConfirmButton(page);

    await expect(publishButton).toBeEnabled({ timeout: 15_000 });
    const response = page
      .waitForResponse(
        (candidate) => candidate.request().method() === 'POST' && new URL(candidate.url()).pathname.endsWith('/publish'),
        { timeout: 20_000 }
      )
      .then((res) => ({ res }))
      .catch(() => ({ timeout: true as const }));

    await publishButton.click({ force: true });
    const result = await response;

    if ('timeout' in result) {
      await page.keyboard.press('Escape');
      await expect(popover).toBeHidden({ timeout: 10_000 });
      continue;
    }

    expect(result.res.ok(), `Publishing failed with HTTP ${result.res.status()}`).toBeTruthy();
    // The panel switches to its published state once the server confirms.
    await expect(ShareSelectors.visitSiteButton(page)).toBeVisible({ timeout: 30_000 });
    await expect(ShareSelectors.publishNamespace(page)).toBeVisible({ timeout: 30_000 });
    const namespace = ((await ShareSelectors.publishNamespace(page).textContent()) ?? '').trim();
    const publishName = (await ShareSelectors.publishNameInput(page).inputValue()).trim();

    expect(namespace, 'Expected a publish namespace').not.toBe('');
    expect(publishName, 'Expected a publish name').not.toBe('');
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden({ timeout: 10_000 });
    return `${new URL(page.url()).origin}/${namespace}/${publishName}`;
  }

  throw new Error('The publish request never left the page');
}
