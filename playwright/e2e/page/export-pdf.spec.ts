import { Page, expect, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { mockBillingEndpoints, setupPageErrorHandling } from '../../support/fixtures';
import {
  ExportSelectors,
  PageSelectors,
  ShareSelectors,
  SidebarSelectors,
} from '../../support/selectors';
import { mockServerInfo } from '../../support/server-info-helpers';
import { generateRandomEmail } from '../../support/test-config';

/**
 * Export to PDF — BDD scenarios for the Share popover's "Export as" tab.
 *
 * The endpoint under test is POST /api/export/view/{ws}/{view}/pdf, which
 * returns a binary PDF/ZIP. The web client renders a small panel with:
 *   - "Export to PDF" button (always visible)
 *   - "Include linked pages" switch (Pro-gated; clicking on Free opens upgrade)
 *
 * Confirmed self-hosted servers enable Pro export features. The Free cloud
 * scenario explicitly mocks cloud server information and an empty subscription
 * list, independently of the test server's hostname.
 */
async function openSharePopover(page: Page): Promise<void> {
  await expect(ShareSelectors.shareButton(page)).toBeVisible({ timeout: 10000 });
  // evaluate(click) avoids the sticky header overlay intercepting pointer events
  await ShareSelectors.shareButton(page).evaluate((el: HTMLElement) => el.click());
  await page.waitForTimeout(1000);
}

async function switchToExportAsTab(page: Page): Promise<void> {
  const popover = ShareSelectors.sharePopover(page);

  await expect(popover.getByText('Export as', { exact: true })).toBeVisible();
  await popover.getByText('Export as', { exact: true }).click({ force: true });
  await page.waitForTimeout(500);
  await expect(ExportSelectors.panel(page)).toBeVisible();
}

test.describe('Feature: Export to PDF', () => {
  let testEmail: string;

  test.beforeEach(async ({ page }) => {
    setupPageErrorHandling(page);
    testEmail = generateRandomEmail();
  });

  test('Scenario: Open share popover and switch to Export as tab', async ({ page, request }) => {
    await test.step('Given a signed-in user with the default workspace loaded', async () => {
      await mockServerInfo(page, { self_hosted: false, ai_enabled: true });
      await signInAndWaitForApp(page, request, testEmail);
      await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
      await expect(PageSelectors.names(page).first()).toBeVisible({ timeout: 30000 });
    });

    await test.step('AI slides are available in the Present menu', async () => {
      await page.getByTestId('present-button').click();
      await expect(page.getByRole('menuitem', { name: 'Generate AI ppt', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('When the user opens the Share popover', async () => {
      await ShareSelectors.shareButton(page).click();
    });

    await test.step('Then the document offers only Share, Publish, and Export as', async () => {
      const popover = ShareSelectors.sharePopover(page);

      await expect(popover.getByRole('tab')).toHaveText(['Share', 'Publish', 'Export as']);
      await expect(popover.getByRole('tab', { name: 'Share', exact: true })).toHaveAttribute('aria-selected', 'true');
      await popover.getByRole('tab', { name: 'Publish', exact: true }).click();
      await expect(popover.getByRole('tabpanel', { name: 'Publish' })).toBeVisible();
    });

    await test.step('When switching to Export as', async () => {
      await switchToExportAsTab(page);
    });

    await test.step('Then the Export to PDF button and Include-linked-pages switch are present', async () => {
      await expect(ExportSelectors.pdfButton(page)).toBeVisible();
      await expect(ExportSelectors.pdfButton(page)).toBeEnabled();
      await expect(ExportSelectors.includeLinkedPagesSwitch(page)).toBeVisible();
    });
  });

  test('Scenario: Clicking Export to PDF triggers a download', async ({ page, request }) => {
    // The PDF endpoint is fully mocked here so the test doesn't depend on the
    // CI backend having Typst/render configured. We assert the request shape
    // (URL + query params) and that the client triggers a browser download
    // from the response blob. Real PDF rendering is verified server-side.
    let exportRequestUrl: string | null = null;
    const fakePdf = Buffer.from('%PDF-1.4\n%fake\n', 'utf-8');

    await test.step('Given the PDF endpoint is mocked to return a tiny PDF with attachment headers', async () => {
      await page.route(/\/api\/export\/view\/.*\/pdf(\?|$)/, (route) => {
        exportRequestUrl = route.request().url();
        route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="Getting started.pdf"',
          },
          body: fakePdf,
        });
      });
    });

    await test.step('And a signed-in user with the default workspace', async () => {
      await signInAndWaitForApp(page, request, testEmail);
      await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
      await expect(PageSelectors.names(page).first()).toBeVisible({ timeout: 30000 });
      await page.waitForTimeout(2000);
    });

    await test.step('When the user opens Export as and clicks Export to PDF', async () => {
      await openSharePopover(page);
      await switchToExportAsTab(page);

      const downloadPromise = page.waitForEvent('download', { timeout: 30000 });

      await ExportSelectors.pdfButton(page).click({ force: true });
      const download = await downloadPromise;

      await test.step('Then the browser receives a download with the server-suggested filename', async () => {
        const filename = download.suggestedFilename();

        expect(filename.length).toBeGreaterThan(0);
        expect(filename).toMatch(/\.(pdf|zip)$/i);
      });
    });

    await test.step('And the request hit the view PDF endpoint with default query params', () => {
      expect(exportRequestUrl).not.toBeNull();
      expect(exportRequestUrl!).toContain('include_nested=');
      expect(exportRequestUrl!).toContain('include_database=');
      expect(exportRequestUrl!).toContain('include_images=true');
      expect(exportRequestUrl!).toContain('max_depth=2');
    });
  });

  test('Scenario: Free cloud user clicking Include-linked-pages opens the upgrade flow', async ({
    page,
    request,
  }) => {
    let upgradeLinkRequested = false;

    await test.step('Given a cloud server with no active subscription (Free)', async () => {
      await mockServerInfo(page, { self_hosted: false });
      await mockBillingEndpoints(page);
      // Match the actual URL — `getSubscriptionLink` hits
      // /billing/api/v1/subscription-link?workspace_subscription_plan=...&workspace_id=...
      // (no path segments after `subscription-link`). Use a regex so query string is irrelevant.
      await page.route(/\/billing\/api\/v1\/subscription-link(\?|$)/, (route) => {
        upgradeLinkRequested = true;
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 0,
            data: 'https://example.com/checkout/test-session',
            message: 'success',
          }),
        });
      });
    });

    await test.step('And a signed-in user on the share Export-as tab', async () => {
      await signInAndWaitForApp(page, request, testEmail);
      await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
      await expect(PageSelectors.names(page).first()).toBeVisible({ timeout: 30000 });
      await openSharePopover(page);
      await switchToExportAsTab(page);
    });

    await test.step('When the user clicks the Include-linked-pages switch', async () => {
      // Stub window.open so the test environment doesn't actually open a tab
      await page.evaluate(() => {
        (window as unknown as { __opened: string[] }).__opened = [];
        const original = window.open;

        window.open = (url?: string | URL) => {
          (window as unknown as { __opened: string[] }).__opened.push(String(url ?? ''));
          return null as unknown as Window;
        };
        // Keep a reference so a later GC doesn't break the test cleanup
        (window as unknown as { __originalOpen: typeof original }).__originalOpen = original;
      });

      const includeLinkedPages = ExportSelectors.includeLinkedPagesSwitch(page);

      await expect(includeLinkedPages).toBeEnabled();
      await expect(includeLinkedPages).toHaveAttribute('data-state', 'unchecked');
      await includeLinkedPages.click();
    });

    await test.step('Then the subscription-link endpoint is hit and a checkout URL is opened', async () => {
      await expect.poll(() => upgradeLinkRequested).toBe(true);
      await expect.poll(() => page.evaluate(() =>
        (window as unknown as { __opened?: string[] }).__opened ?? []
      )).toContain('https://example.com/checkout/test-session');
    });

    await test.step('And the toggle did NOT flip to checked (still Free)', async () => {
      await expect(ExportSelectors.includeLinkedPagesSwitch(page)).toHaveAttribute(
        'data-state',
        'unchecked',
      );
    });
  });
});
