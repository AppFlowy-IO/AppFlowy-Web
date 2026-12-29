import { test, expect } from '@playwright/test';
import { mockServerInfoPreservingCapabilities } from '../../../support/server-info-helpers';
import { generateRandomEmail } from '../../../support/test-config';
import {
  areTestUtilitiesAvailable,
  injectAIMeetingBlock,
  setupPageErrorFilter,
  setupEditorWithCleanPage,
  AIMeetingSelectors,
} from '../../../support/ai-meeting-helpers';

/**
 * AI Meeting Block - Summary Regeneration Tests
 *
 * Verifies regenerate button visibility, options popover,
 * template/detail/language selection, and regeneration flow.
 */
test.describe('AI Meeting Block - Summary Regeneration', () => {
  const testEmail = generateRandomEmail();

  test.beforeEach(async ({ page }) => {
    setupPageErrorFilter(page);
    await mockServerInfoPreservingCapabilities(page, {
      ai_enabled: true,
      enable_meeting: true,
      enable_server_prompts: true,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test('should show Regenerate button on Summary tab with content', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await injectAIMeetingBlock(page, {
      title: 'Regenerate Test',
      summary: 'Existing summary content.',
      notes: 'Notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Transcript.' }],
    });
    await page.waitForTimeout(1500);

    await expect(AIMeetingSelectors.regenerateButton(page)).toBeVisible();
    await expect(AIMeetingSelectors.regenerateButton(page)).toContainText('Regenerate');
  });

  test('should hide Regenerate button on non-summary tabs', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await injectAIMeetingBlock(page, {
      title: 'No Regen on Notes',
      summary: 'Summary.',
      notes: 'Notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Content.' }],
    });
    await page.waitForTimeout(1500);

    await expect(AIMeetingSelectors.regenerateButton(page)).toBeVisible();

    // Switch to Notes
    await AIMeetingSelectors.tab(page, 'notes').click();
    await page.waitForTimeout(500);
    await expect(AIMeetingSelectors.regenerateButton(page)).not.toBeVisible();

    // Switch to Transcript
    await AIMeetingSelectors.tab(page, 'transcript').click();
    await page.waitForTimeout(500);
    await expect(AIMeetingSelectors.regenerateButton(page)).not.toBeVisible();
  });

  test('should open regenerate options popover with templates, details, and languages', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await injectAIMeetingBlock(page, {
      title: 'Options Popover Test',
      summary: 'Summary content.',
      notes: 'Notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Content.' }],
    });
    await page.waitForTimeout(1500);

    // Click the dropdown arrow button (right side of split button)
    await AIMeetingSelectors.regenerateOptionsButton(page).click();
    await page.waitForTimeout(500);

    // Popover should be visible
    const popover = AIMeetingSelectors.regeneratePopover(page);
    await expect(popover).toBeVisible();

    // Template section header should be visible
    await expect(popover.getByText('AI Template').or(popover.getByText('Summary template'))).toBeVisible();

    // At least the "Auto" template should always be present (fallback or remote)
    await expect(AIMeetingSelectors.templateOption(page, 'Auto')).toBeVisible();

    // Detail section should be visible with at least one option
    await expect(popover.getByText('Summary detail')).toBeVisible();
    // Detail labels may be "Brief"/"Balanced"/"Detailed" (remote) or "Concise"/"Balanced"/"Detailed" (fallback)
    await expect(AIMeetingSelectors.detailOption(page, 'Balanced')).toBeVisible();

    // Language section should be visible with at least English
    await expect(popover.getByText('Summary language')).toBeVisible();
    await AIMeetingSelectors.languageMenu(page).hover();
    await expect(AIMeetingSelectors.languageOption(page, 'English')).toBeVisible();
  });

  test('should show checkmark on currently selected template', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await injectAIMeetingBlock(page, {
      title: 'Checkmark Test',
      summary: 'Summary.',
      notes: 'Notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Content.' }],
      summaryTemplate: 'auto',
      summaryDetail: 'balanced',
      summaryLanguage: 'en',
    });
    await page.waitForTimeout(1500);

    await AIMeetingSelectors.regenerateOptionsButton(page).click();
    await page.waitForTimeout(500);

    // Selection is exposed by the radio menu item's accessible state.
    const autoButton = AIMeetingSelectors.templateOption(page, 'Auto');
    await expect(autoButton).toHaveAttribute('aria-checked', 'true');

    const balancedButton = AIMeetingSelectors.detailOption(page, 'Balanced');
    await expect(balancedButton).toHaveAttribute('aria-checked', 'true');

    await AIMeetingSelectors.languageMenu(page).hover();
    const englishButton = AIMeetingSelectors.languageOption(page, 'English');
    await expect(englishButton).toHaveAttribute('aria-checked', 'true');
  });

  test('should show error notification when no source content for regeneration', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    // Meeting with summary but no transcript or notes content
    await injectAIMeetingBlock(page, {
      title: 'No Source Test',
      summary: 'Existing summary.',
      notes: '',
    });
    await page.waitForTimeout(1500);

    const regenButton = AIMeetingSelectors.regenerateButton(page);
    const regenVisible = await regenButton.isVisible().catch(() => false);

    if (regenVisible) {
      await regenButton.click();
      await page.waitForTimeout(1000);

      await expect(
        page.getByText('No transcript or notes available to regenerate summary')
      ).toBeVisible({ timeout: 5000 });
    }
  });

  test('retries a failed regeneration and reopens the saved summary with its source', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);
    await expect.poll(() => areTestUtilitiesAvailable(page)).toBe(true);
    // A saved meeting must remain usable when the billing gateway is unavailable.
    await page.route('**/api/workspace/*/usage-and-limit', (route) =>
      route.fulfill({ status: 404, json: { message: 'Usage endpoint unavailable' } })
    );
    await page.route('**/api/meeting/summary_templates{,?**}', (route) => route.fulfill({ json: { code: 0, data: null } }));

    const attempts: string[] = [];
    await page.route('**/api/ai/*/v2/complete/stream', (route) => {
      const { text } = route.request().postDataJSON() as { text: string };
      attempts.push(text);
      if (attempts.length === 1) return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });

      const sourceId = /\[BLOCK:([^\]]+)\] Alice: Important discussion\./.exec(text)?.[1];
      return route.fulfill({
        contentType: 'application/octet-stream',
        body: JSON.stringify({ '1': '## Decisions\n\n' }) +
          JSON.stringify({ '1': `Schedule the release. {ref:${sourceId}}` }),
      });
    });

    await injectAIMeetingBlock(page, {
      title: 'Regeneration Flow',
      summary: 'Old summary to replace.',
      notes: 'Some meeting notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Important discussion.' }],
    });

    const block = AIMeetingSelectors.block(page);
    const alert = block.getByRole('alert');
    await expect(block.getByText('Old summary to replace.', { exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
    await AIMeetingSelectors.regenerateButton(page).click();
    await expect(alert).toBeVisible();
    await expect(block.getByText('Old summary to replace.', { exact: true })).toBeVisible();
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(block.getByText('Schedule the release.', { exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    expect(attempts[1]).toContain('Some meeting notes.');

    await page.reload();
    await expect(block.getByText('Decisions', { exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(block.getByText('Old summary to replace.', { exact: true })).toHaveCount(0);
    await AIMeetingSelectors.refBadge(page, 1).click();
    await page.getByRole('button', { name: /Important discussion\./ }).click();
    await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
    await expect(block.getByText('Important discussion.', { exact: true })).toBeVisible();
  });

  test('should close options popover when selecting a template', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await page.route('**/api/meeting/summary_templates{,?**}', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 0, data: null }),
      });
    });
    await page.route('**/api/ai/*/v2/complete/stream', (route) =>
      route.fulfill({ json: { '1': 'Decisions from the meeting.' } })
    );

    await injectAIMeetingBlock(page, {
      title: 'Template Select',
      summary: 'Summary.',
      notes: 'Notes with content.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Content.' }],
    });
    await page.waitForTimeout(1500);

    await AIMeetingSelectors.regenerateOptionsButton(page).click();
    await page.waitForTimeout(500);
    await expect(AIMeetingSelectors.regeneratePopover(page)).toBeVisible();

    // Click "Meeting minutes" template
    await AIMeetingSelectors.templateOption(page, 'Meeting minutes').click();
    await page.waitForTimeout(500);

    // Popover should close
    await expect(AIMeetingSelectors.regeneratePopover(page)).not.toBeVisible();
    await expect(AIMeetingSelectors.block(page).getByText('Decisions from the meeting.', { exact: true })).toBeVisible();
  });

  test('should show language options with scroll', async ({ page, request }) => {
    await setupEditorWithCleanPage(page, request, testEmail);

    const available = await areTestUtilitiesAvailable(page);
    if (!available) {
      test.skip(true, 'Test utilities not available');
      return;
    }

    await injectAIMeetingBlock(page, {
      title: 'Language Scroll',
      summary: 'Summary.',
      notes: 'Notes.',
      speakers: [{ id: 'alice', name: 'Alice', timestamp: 0, content: 'Content.' }],
    });
    await page.waitForTimeout(1500);

    await AIMeetingSelectors.regenerateOptionsButton(page).click();
    await page.waitForTimeout(500);

    await AIMeetingSelectors.languageMenu(page).hover();
    await expect(AIMeetingSelectors.languageOption(page, 'English')).toBeVisible();

    // Scroll to Swedish (last in the list)
    const swedishOption = AIMeetingSelectors.languageOption(page, 'Swedish');
    await swedishOption.scrollIntoViewIfNeeded();
    await expect(swedishOption).toBeVisible();
  });
});
