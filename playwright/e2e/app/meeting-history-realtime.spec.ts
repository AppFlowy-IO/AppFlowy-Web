import { expect, type Page } from '@playwright/test';

import { test } from '../../support/meeting-cloud';

test.skip(process.env.RUN_MEETING_CLOUD !== '1', 'Requires local meeting Cloud and GoTrue');

test('an open history follows a new meeting and subsequent row edits from another device', async ({ page, browser, meetingCloud }) => {
  const other = await browser.newPage();
  const path = `/api/meeting/${meetingCloud.workspaceId}/v2/notes`;
  const open = async (device: Page) => {
    await meetingCloud.openApp(device);
    const trigger = device.getByRole('button', { name: 'Meetings', exact: true });

    await expect(trigger).toBeVisible({ timeout: 30_000 });
    const loaded = device.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === 'GET');

    await trigger.press('Enter');
    const result = await (await loaded).json();

    expect(result).toMatchObject({ code: 0, data: { items: [] } });
    await expect(device).toHaveURL(new RegExp(`/app/${meetingCloud.workspaceId}/meetings$`));
    await expect(device.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();
    return device.getByRole('region', { name: 'Meetings', exact: true });
  };

  try {
    const writer = await open(page);
    const reader = await open(other);
    const revalidate = async () => {
      const response = other.waitForResponse(
        (r) => new URL(r.url()).pathname === path && !!r.request().headers()['if-none-match']
      );

      await reader.getByRole('button', { name: 'Refresh meetings' }).click();
      expect((await response).status()).toBe(304);
    };

    await revalidate();
    const published = page.waitForResponse(
      (r) => new URL(r.url()).pathname.startsWith(path + '/') && r.request().method() === 'PUT'
    );
    const refreshed = other.waitForResponse(async (r) => {
      if (new URL(r.url()).pathname !== path || r.request().method() !== 'GET') return false;
      return r.status() === 200 && (await r.json()).data?.items?.length === 1;
    });

    await writer.getByRole('button', { name: 'New meeting', exact: true }).click();
    const [write, read] = await Promise.all([published, refreshed]);
    const { code, data: meeting } = await write.json();

    expect(code).toBe(0);
    expect(read.request().headers()['if-none-match']).toBeTruthy();
    expect((await read.json()).data.items[0].meeting_id).toEqual(meeting.meeting_id);
    const title = reader.getByText(meeting.title, { exact: true });

    await expect(title).toBeVisible();
    await revalidate();
    await expect(title).toBeVisible();

    // Keep the reader on the list. Editing the primary cell does not publish
    // the personal reference again or rewrite the AI meeting block.
    expect(meeting.target.row_id).toBeTruthy();
    const input = page.getByTestId('row-title-input').filter({ visible: true }).first();

    await expect(input).toHaveText(meeting.title, { timeout: 15_000 });
    const renamed = meeting.title + '3331';
    const changed = other.waitForResponse(
      async (r) =>
        new URL(r.url()).pathname === path &&
        r.status() === 200 &&
        (await r.json()).data?.items?.[0]?.title === renamed,
      { timeout: 15_000 }
    );

    await input.fill(renamed);
    await input.blur();
    const update = await changed;

    expect(update.request().headers()['if-none-match']).toBeTruthy();
    expect((await update.json()).data.items).toEqual([{ ...meeting, title: renamed }]);
    await expect(reader.getByText(renamed, { exact: true })).toBeVisible();
    await expect(title).toHaveCount(0);
    await revalidate();
    await expect(reader.getByText(renamed, { exact: true })).toBeVisible();

    // Verify the actual side preview, including that it leaves the list in place.
    await other.setViewportSize({ width: 1600, height: 900 });
    const meetingsURL = other.url();
    const row = reader.getByRole('row').filter({ hasText: renamed });

    await row.hover();
    await row.getByRole('button', { name: 'Open as side peek' }).click();
    const panel = other.getByTestId('database-side-peek');
    const panelTitle = panel.getByTestId('row-title-input').filter({ visible: true });

    await expect(panelTitle).toHaveText(renamed, { timeout: 15_000 });
    await expect(other).toHaveURL(meetingsURL);
    const listTitle = reader.getByRole('button', { name: renamed, exact: true });

    await expect(listTitle).toBeInViewport();
    expect((await panelTitle.boundingBox())!.x).toBeGreaterThan((await listTitle.boundingBox())!.x);
    await panel.getByTestId('row-detail-close').click();
    await expect(panel).toBeHidden();
    await expect(listTitle).toBeVisible();
    await expect(other).toHaveURL(meetingsURL);
  } finally {
    await other.close();
  }
});
