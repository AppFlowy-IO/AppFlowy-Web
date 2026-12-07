import { test, expect } from '@playwright/test';
import { generateRandomEmail } from '../../../support/test-config';
import {
  areTestUtilitiesAvailable,
  injectAIMeetingBlock,
  setupPageErrorFilter,
  setupEditorWithCleanPage,
  AIMeetingSelectors,
} from '../../../support/ai-meeting-helpers';

/**
 * AI Meeting Block - Inline References Tests
 *
 * Verifies that reference badges render in summary text,
 * popover shows source content, and clicking navigates to source.
 */

/**
 * Helper: inject a meeting block with inline references in the summary.
 */
async function injectMeetingWithReferences(
  page: import('@playwright/test').Page
): Promise<{ transcriptParagraphId: string }> {
  await expect.poll(() => areTestUtilitiesAvailable(page)).toBe(true);
  const { summaryBlockId, transcriptBlockId } = await injectAIMeetingBlock(page, {
    title: 'Reference Test Meeting',
    summary: 'The team discussed key topics',
    notes: 'Follow up on action items from the discussion.',
    speakers: [
      { id: 'alice', name: 'Alice', timestamp: 0, content: 'The key topics were discussed in detail.' },
      { id: 'bob', name: 'Bob', timestamp: 30, content: 'I agree, lets proceed with the plan.' },
    ],
  });
  return page.evaluate(({ summaryBlockId, transcriptBlockId }) => {
    const doc = (window as any).__TEST_DOC__;
    const meta = doc.getMap('data').get('document').get('meta');
    const children = meta.get('children_map');
    const speaker = children.get(transcriptBlockId).get(0);
    const transcriptParagraphId: string = children.get(speaker).get(0);
    const summary = meta.get('text_map').get(children.get(summaryBlockId).get(0));

    summary.insert(summary.length, '^', { reference: JSON.stringify({ blockIds: [transcriptParagraphId], number: 1 }) });
    return { transcriptParagraphId };
  }, { summaryBlockId, transcriptBlockId });
}

test.describe('AI Meeting Block - Inline References', () => {
  const testEmail = generateRandomEmail();

  test.beforeEach(async ({ page, request }) => {
    setupPageErrorFilter(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await setupEditorWithCleanPage(page, request, testEmail);
  });

  test('renders the summary and its numbered source badge', async ({ page }) => {
    await injectMeetingWithReferences(page);

    await expect(AIMeetingSelectors.block(page)).toBeVisible();
    await expect(AIMeetingSelectors.summarySection(page)).toBeVisible();
    await expect(page.getByText('The team discussed key topics')).toBeVisible();
    await expect(AIMeetingSelectors.refBadge(page, 1)).toBeVisible();
  });

  test('should render transcript speakers with correct names and timestamps', async ({ page }) => {
    await injectMeetingWithReferences(page);
    await AIMeetingSelectors.tab(page, 'transcript').click();

    await expect(page.locator('.ai-meeting-speaker__name').filter({ hasText: 'Alice' })).toBeVisible();
    await expect(page.locator('.ai-meeting-speaker__name').filter({ hasText: 'Bob' })).toBeVisible();

    await expect(page.locator('.ai-meeting-speaker__timestamp').filter({ hasText: '00:00' })).toBeVisible();
    await expect(page.locator('.ai-meeting-speaker__timestamp').filter({ hasText: '00:30' })).toBeVisible();

    await expect(page.getByText('The key topics were discussed in detail.')).toBeVisible();
    await expect(page.getByText('I agree, lets proceed with the plan.')).toBeVisible();
  });

  test('opens a summary citation and highlights the cited transcript paragraph', async ({ page }) => {
    const { transcriptParagraphId } = await injectMeetingWithReferences(page);
    const refBadge = AIMeetingSelectors.refBadge(page, 1);
    await refBadge.click();
    await expect(refBadge).toHaveAttribute('aria-expanded', 'true');
    const source = page.getByRole('button', { name: /The key topics were discussed in detail/ });
    await expect(source).toContainText('00:00');
    await source.click();

    await expect(AIMeetingSelectors.block(page)).toHaveAttribute('data-ai-meeting-active', 'transcript');
    const paragraph = page.locator(`[data-block-id="${transcriptParagraphId}"]`);
    await expect(paragraph).toContainText('The key topics were discussed in detail.');
    await expect(paragraph).toHaveClass(/highlight-block/);
  });

  test('should show all three tabs for meeting with all sections', async ({ page }) => {
    await injectMeetingWithReferences(page);

    await expect(AIMeetingSelectors.tab(page, 'summary')).toBeVisible();
    await expect(AIMeetingSelectors.tab(page, 'notes')).toBeVisible();
    await expect(AIMeetingSelectors.tab(page, 'transcript')).toBeVisible();
  });
});
