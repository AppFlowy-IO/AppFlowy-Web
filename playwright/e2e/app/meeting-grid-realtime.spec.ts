import { expect, type Page } from '@playwright/test';

import { test } from '../../support/meeting-cloud';

test.skip(process.env.RUN_MEETING_CLOUD !== '1', 'Requires local meeting Cloud and GoTrue');

test('the meeting aggregate follows row creation, edits and trash from another device without reloading', async ({
  page,
  browser,
  meetingCloud,
}) => {
  const other = await browser.newPage();
  const path = `/api/workspace/${meetingCloud.workspaceId}/aggregate-databases/meeting_notes`;
  const provision = `/api/workspace/${meetingCloud.workspaceId}/v2/meeting-database/private`;
  const provisions: string[] = [];
  const history: string[] = [];
  const reopens: string[] = [];
  const observeGrid = (device: Page) => {
    device.on('request', (request) => {
      if (request.isNavigationRequest()) reopens.push(request.url());
    });
  };

  const open = async (device: Page, fresh = false) => {
    device.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(provision)) provisions.push(request.url());
      if (/\/v2\/(notes|occurrence)\b/.test(request.url())) history.push(request.url());
    });
    await meetingCloud.openApp(device);
    const trigger = device.getByRole('button', { name: 'Meetings', exact: true });

    await expect(trigger).toBeVisible({ timeout: 30_000 });
    const loaded = device.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === 'GET');

    await trigger.press('Enter');
    const result = await (await loaded).json();

    expect(result).toMatchObject({ code: 0, data: fresh ? '' : expect.stringMatching(/./) });
    await expect(device).toHaveURL(new RegExp(`/app/${meetingCloud.workspaceId}/meetings$`));
    const meetings = device.getByRole('region', { name: 'Meetings', exact: true });

    await expect(meetings.getByTestId('meetings-recent-notes')).toBeVisible({ timeout: 30_000 });
    return meetings;
  };

  try {
    const published = page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === 'PUT');
    const emptyState = 'No meeting notes yet. Choose New meeting or add a row to a linked meeting database.';
    const writer = await open(page, true);

    expect(await (await published).json()).toMatchObject({ code: 0, data: expect.any(String) });
    await expect(writer.getByText(emptyState, { exact: true })).toBeVisible();
    const reader = await open(other);

    await expect(reader.getByText(emptyState, { exact: true })).toBeVisible();
    expect(provisions).toHaveLength(1);
    expect(new URL(provisions[0]).pathname).toBe(provision);
    observeGrid(other);
    await writer.getByTestId('meetings-new').click();
    const input = page.getByTestId('row-title-input').filter({ visible: true }).first();

    await expect(input).toHaveText(/\S/, { timeout: 15_000 });
    // The title mounts ahead of the meeting document and its sync context.
    await expect(page.locator('.ai-meeting-block')).toBeVisible();
    const original = (await input.innerText()).trim();

    // An ad hoc title includes the date so the same time on different days is distinguishable.
    expect(original).toMatch(/\b\d{4}\b.*\d{1,2}:\d{2}/);
    // Both devices already have the same source. Row edits arrive via its live sync.
    const grid = reader.getByTestId('meetings-recent-notes');
    const title = grid.getByText(original, { exact: true });

    await expect(title).toBeVisible({ timeout: 15_000 });
    // Check the live row subscription twice. Replacing the title in one edit
    // covers the first transaction, then keyboard input must update the same row.
    const replacement = original + ' draft';

    await input.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText(replacement);
    await page.keyboard.press('Tab');
    await expect(input).toHaveText(replacement);
    const draft = grid.getByText(replacement, { exact: true });

    await expect(draft).toBeVisible();
    await expect(title).toHaveCount(0);
    const renamed = original + ' edited';

    await input.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(renamed);
    await page.keyboard.press('Tab');
    await expect(input).toHaveText(renamed);
    const listTitle = grid.getByText(renamed, { exact: true });

    await expect(listTitle).toBeVisible();
    await expect(draft).toHaveCount(0);
    await other.setViewportSize({ width: 1600, height: 900 });
    const meetingsURL = other.url();

    await listTitle.hover();
    const selected = grid.getByRole('row').filter({ hasText: renamed });

    await selected.getByTestId('row-expand-button').click();
    const panel = other.getByTestId('database-side-peek');
    const panelTitle = panel.getByTestId('row-title-input').filter({ visible: true });

    await expect(panelTitle).toHaveText(renamed, { timeout: 15_000 });
    await expect(other).toHaveURL(meetingsURL);
    await expect(listTitle).toBeInViewport();
    expect((await panelTitle.boundingBox())!.x).toBeGreaterThan((await listTitle.boundingBox())!.x);
    await panel.getByTestId('row-detail-close').click();
    await expect(panel).toBeHidden();
    await expect(listTitle).toBeVisible();
    await expect(other).toHaveURL(meetingsURL);

    // Reopen the writer's list before trashing on the reader. Keep it mounted
    // so a fresh open cannot satisfy the cross-device removal assertion.
    await page.getByRole('button', { name: 'Meetings', exact: true }).press('Enter');
    const writerGrid = writer.getByTestId('meetings-recent-notes');
    const writerTitle = writerGrid.getByText(renamed, { exact: true });

    await expect(writerTitle).toBeVisible({ timeout: 15_000 });
    observeGrid(page);
    await listTitle.hover();
    await selected.getByTestId(/^meeting-row-more-/).click();
    const trash = other.getByTestId(/^meeting-row-trash-/);

    await expect(trash).toHaveText('Move to trash');
    await trash.click();
    await expect(other.getByTestId('delete-row-confirm-button')).toHaveText('Move to trash');
    await other.getByTestId('delete-row-confirm-button').click();
    await expect(listTitle).toHaveCount(0, { timeout: 15_000 });
    await expect(writerTitle).toHaveCount(0, { timeout: 15_000 });
    await expect(writerGrid).toBeVisible();
    await expect(grid).toBeVisible();
    expect(reopens).toEqual([]);
    expect(history).toEqual([]);
  } finally {
    await other.close();
  }
});
