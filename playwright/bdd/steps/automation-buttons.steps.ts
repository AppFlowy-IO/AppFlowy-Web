import { type Locator, type Page, expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import {
  guide,
  needsBinding,
  receipt,
  reviewNotice,
  setupButtons,
  type ButtonExample,
} from '../../support/automation-buttons';
import { bindButton, createButtonRule } from '../../support/automation-buttons-ui';
import { desktopPeer, paired } from '../../support/automation-peer';
import { scene } from '../../support/automation-walkthrough';
import { browserAccessToken } from '../../support/dashboard-shared-helpers';
import { openRowDetailByRowId } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors, RowDetailSelectors } from '../../support/selectors';

import type { ButtonResultTarget } from '../../../src/application/automation/button';
import type { ButtonInvocation, RuleRun } from '../../../src/application/services/js-services/http/automation-api';

const { Given, When, Then } = createBdd();
const settled = { timeout: 45_000 };

interface DesktopButton {
  requestId: string;
  attempts: number;
  target?: ButtonResultTarget;
}

const grids = new WeakMap<
  Page,
  ButtonExample & { clicks: ButtonInvocation[]; source: string; desktop?: DesktopButton }
>();

function board(page: Page) {
  const example = grids.get(page);

  if (!example) throw new Error('Open a Button example first');
  return example;
}

Given('Button example {int} opens {string}', async ({ page, request }, id: number, title: string) => {
  const example = await setupButtons(page, request, id);
  const clicks: ButtonInvocation[] = [];

  expect(example.title).toBe(title);
  page.on('request', (event) => {
    if (event.method() === 'POST' && new URL(event.url()).pathname === example.button + '/run') {
      clicks.push(event.postDataJSON());
    }
  });
  grids.set(page, { ...example, clicks, source: page.url() });
  if (!needsBinding(id)) {
    await expect(example.trigger).toBeVisible();
    expect(await example.binding()).toMatchObject({ enabled: true, automation_id: example.rule });
  }
});

When('I create a Button rule that checks Complete and set it as the default', async ({ page }) => {
  const example = board(page);

  await createButtonRule(page, example);
  await bindButton(page, example);
});

When('I bind {string} to create a row, confirm first and open the result', async ({ page }, label: string) => {
  expect(board(page).label).toBe(label);
  await bindButton(page, board(page), 'created_row');
});

When('I set the Button destination to the Review checklist page', async ({ page }) => {
  await bindButton(page, board(page), 'page');
});

When('I set the Button destination to the web address of the review guide', async ({ page }) => {
  await bindButton(page, board(page), 'url');
});

const preview: Record<number, string> = {
  28: 'The announcement needs review. The Button asks before sending a summary.',
  29: 'Send one review request. This time the first reply will be interrupted.',
  30: 'The launch announcement needs review. All three requests start unchecked.',
  46: 'All three documents are in review. None has a completion time yet.',
  47: 'The login issue needs a reviewer and a deadline one week from now.',
  48: 'The save error already has the Bug label. Keep it when marking a duplicate.',
  49: 'Link the venue rental to the Events budget and mark it assigned.',
  50: 'Reading and walking are separate habits. Record both for today.',
  51: 'Setup notes already belongs to Team. Add Guide and mark it verified.',
  52: 'Morgan edited this draft. Avery will submit it and receive the receipt.',
  62: 'A second rule alerts Sam when a document reaches Review.',
};

async function submit(page: Page, control: Locator) {
  const { button } = board(page);
  const [reply] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === button + '/run'),
    control.click(),
  ]);
  const result = await reply.json();

  expect(result, result.message).toMatchObject({ code: 0, data: reply.request().postDataJSON().request_id });
}

async function pressOnDesktop(page: Page) {
  const example = board(page);
  const { id, db, rule, row, ids, label, names, destination, targetPage, clicks } = example;
  const reply: DesktopButton = await desktopPeer(page, id, await browserAccessToken(page), db, rule, 'button', {
    row,
    field: ids.Action,
    binding: await example.binding(),
    label,
    title: names[1],
    destinationDb: destination?.database,
    destinationView: destination?.tab,
    targetPage,
  });

  expect(reply).toMatchObject({ requestId: expect.any(String), attempts: id === 29 ? 2 : 1 });
  expect(clicks).toHaveLength(0);
  example.desktop = reply;
}

async function finish(page: Page, id: number, caption: string) {
  await scene(page, id, caption);
  if (!paired) return;
  const { db, rule, linked } = board(page);
  const token = await browserAccessToken(page);

  await desktopPeer(page, id, token, db, rule, 'history');
  if (id === 62) await desktopPeer(page, id, token, db, linked, 'history');
}

async function press(page: Page, label: string, title: string) {
  const { id, names, trigger, history, rule, linked } = board(page);

  expect(names[1]).toBe(title);
  expect(board(page).label).toBe(label);
  expect(await history(rule)).toEqual([]);
  if (id === 62) expect(await history(linked)).toEqual([]);
  if (preview[id]) await scene(page, id, preview[id]);
  await trigger.hover();
  if (paired) {
    await scene(page, id, `Keep this grid open while Desktop runs ${label} on ${title}.`);
    if (![28, 31].includes(id)) await pressOnDesktop(page);
    return;
  }

  await scene(page, id, `Click ${label} on ${title}.`);
  if ([28, 29, 31].includes(id)) await trigger.click();
  else await submit(page, trigger);
}

When('I click {string} on {string}', async ({ page }, label: string, name: string) => {
  await press(page, label, name);
});

When('I approve {string} only after checking that no run has started', async ({ page }, question: string) => {
  const { id, history, rule, clicks } = board(page);

  if (paired) {
    expect((await board(page).binding()).confirmation).toBe(question);
    expect(await history(rule)).toEqual([]);
    await pressOnDesktop(page);
    return;
  }

  await expect(page.getByText(question, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open link' })).toHaveCount(0);
  await scene(page, id, 'Choose Run now to confirm and start the automation.');
  expect(clicks).toHaveLength(0);
  expect(await history(rule)).toEqual([]);
  await submit(page, page.getByRole('button', { name: 'Run now', exact: true }));
});

When('the response is lost after Cloud accepts the review request', async ({ page }) => {
  const { button, label, names } = board(page);

  if (paired) return press(page, label, names[1]);
  // Submit to real Cloud and drop only the acknowledgement. The retry reaches Cloud normally.
  await page.route(
    '**' + button + '/run',
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();

      expect(body).toMatchObject({ code: 0, data: route.request().postDataJSON().request_id });
      await route.abort('failed');
    },
    { times: 1 }
  );
  await press(page, label, names[1]);
});

When('I retry the same click after the first run finishes', async ({ page }) => {
  const { id, history, rule, clicks } = board(page);
  const retry = page.getByRole('button', { name: 'Retry', exact: true });

  if (paired) {
    const { desktop } = board(page);

    expect(desktop?.attempts).toBe(2);
    expect(await history(rule)).toMatchObject([{ id: desktop?.requestId, status: 'succeeded' }]);
    return;
  }

  await expect(retry).toBeVisible();
  await expect.poll(() => history(rule), settled).toMatchObject([{ id: clicks[0].request_id, status: 'succeeded' }]);
  await scene(page, id, 'The server finished but its reply was lost. Retry the original request.');
  await submit(page, retry);
  await expect(page.getByText('Automation completed.')).toBeVisible();
  expect(clicks).toEqual([clicks[0], clicks[0]]);
});

async function outcome(page: Page) {
  const { history, row, rows, rule, id, clicks, details, before } = board(page);

  if (!paired && ![28, 31, 66, 67].includes(id)) {
    await expect(page.getByText('Automation completed.')).toBeVisible(settled);
    if (![29, 39].includes(id)) await scene(page, id, 'The automation completed. Check the result in the grid.');
    await page.keyboard.press('Escape');
  }

  await expect.poll(() => history(rule), settled).toMatchObject([{ row_id: row, status: 'succeeded' }]);
  const [run] = await history(rule);

  if (paired) {
    expect(clicks).toHaveLength(0);
    expect(board(page).desktop?.requestId).toBe(run.id);
  } else {
    expect(clicks).toHaveLength(id === 29 ? 2 : 1);
    expect(clicks[0]).toMatchObject({ request_id: run.id, automation_id: rule });
  }

  expect(run).toMatchObject({ change: 'button', automation_id: rule, row_id: row });
  // The row-detail projection may trail a successful run. Archive only creates a destination row.
  if (id !== 31) await expect.poll(async () => (await details())[row], settled).not.toEqual(before[row]);
  const after = await details();

  for (const sibling of rows.filter((other) => other !== row)) expect(after[sibling]).toEqual(before[sibling]);
  return { run, cells: after[row], initial: before[row] };
}

async function check(page: Page, name: string) {
  const { ids, row, rows } = board(page);

  for (const current of rows) {
    await expect(page.getByTestId('checkbox-cell-' + current + '-' + ids[name])).toHaveAttribute(
      'data-checked',
      String(current === row),
      settled
    );
  }
}

async function delivered(page: Page, run: RuleRun, message: string) {
  const { row, inbox } = board(page);

  expect(run.notified_count).toBe(1);
  await expect.poll(inbox, settled).toMatchObject([{ metadata: { row_id: row, run_id: run.id, message } }]);
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  const notice = page.getByText(message, { exact: true });

  await expect(notice).toBeVisible();
  await notice.hover();
}

async function verifyLink(page: Page) {
  const { id, source } = board(page);
  const { run, cells } = await outcome(page);
  const link = page.getByRole('link', { name: 'Open link', exact: true });

  if (paired) {
    const { desktop, button, get } = board(page);

    expect(desktop?.target).toEqual({ type: 'url', url: guide });
    expect(await get(button + '/run/' + run.id)).toMatchObject({ status: 'succeeded', target: desktop?.target });
  } else {
    await expect(link).toHaveAttribute('href', guide, settled);
    await expect(link).toHaveAttribute('target', '_blank');
  }

  expect(page.url()).toBe(source);
  expect(page.context().pages()).toHaveLength(1);
  expect(cells.Requested).toBe(true);
  if (!paired) {
    await link.hover();
    await scene(page, id, 'The request succeeded. Open link is optional and the grid stays open.');
    await page.keyboard.press('Escape');
  }

  await check(page, 'Requested');
  return run;
}

Then('the completed Button offers the review link and sends one summary', async ({ page }) => {
  const run = await verifyLink(page);

  await delivered(page, run, reviewNotice);
  await finish(page, 28, 'The inbox shows one review summary for the announcement.');
});

Then('the successful request offers the guide without navigating away', async ({ page }) => {
  await verifyLink(page);
  await finish(page, 67, 'Only the launch announcement was marked requested.');
});

Then('only the launch announcement is marked requested and the run is not duplicated', async ({ page }) => {
  const { cells } = await outcome(page);

  expect(cells.Requested).toBe(true);
  await check(page, 'Requested');
  await finish(page, 29, 'Both attempts used the same request ID. The announcement changed once.');
});

Then('the review is requested directly without a prompt', async ({ page }) => {
  const { cells } = await outcome(page);

  expect(cells.Requested).toBe(true);
  await check(page, 'Requested');
  await finish(page, 30, 'One click checked Requested for the announcement only.');
});

Then('only that task is complete', async ({ page }) => {
  const { cells } = await outcome(page);

  expect(cells.Complete).toBe(true);
  await check(page, 'Complete');
  await finish(page, 39, 'The new rule checked Complete just for Launch announcement.');
});

Then('the opened detail is the one new row in the Archive database', async ({ page }) => {
  const { destination, base, get, button, desktop, workspace } = board(page);
  const { run, initial, cells } = await outcome(page);

  if (!destination) throw new Error('Missing Archive database');
  expect(cells).toEqual(initial);
  if (paired) {
    const target = desktop?.target;

    if (target?.type !== 'row') throw new Error('Expected an Archive row from Desktop');
    expect(target).toMatchObject({ database_id: destination.database, view_id: destination.tab });
    await scene(page, 31, 'The original task is unchanged. Open the row returned to Desktop in the Archive grid.');
    await page.goto(`/app/${workspace}/${destination.container}`, { waitUntil: 'domcontentloaded' });
    await openRowDetailByRowId(page, target.row_id);
  }

  await expect(RowDetailSelectors.titleInput(page)).toHaveText('Launch announcement', settled);
  await expect(page.getByTestId('row-document-loading')).toBeHidden(settled);
  const path = base + '/database/' + destination.database + '/row';
  const created = (await get<{ id: string }[]>(path)).filter(
    ({ id }) => !destination.initialRowIds.some((original) => original === id)
  );

  expect(created).toHaveLength(1);
  if (paired) expect(desktop?.target).toMatchObject({ row_id: created[0].id });
  expect(await get(button + '/run/' + run.id)).toMatchObject({
    status: 'succeeded',
    target: { type: 'row', row_id: created[0].id, database_id: destination.database, view_id: destination.tab },
  });
  expect(await get(path + '/detail?ids=' + created[0].id)).toMatchObject([{ cells: { Name: 'Launch announcement' } }]);
  await finish(
    page,
    31,
    paired
      ? 'Web opened the single new Archive row returned to Desktop.'
      : 'The new archive row opens automatically. The original task stays in place.'
  );
});

Then('the workspace checklist opens after the request succeeds', async ({ page }) => {
  const { cells } = await outcome(page);

  expect(cells.Requested).toBe(true);
  if (paired) {
    const { desktop, targetPage, workspace } = board(page);

    expect(desktop?.target).toEqual({ type: 'page', view_id: targetPage });
    await check(page, 'Requested');
    await scene(page, 66, 'Web now shows Requested. Open the page returned to Desktop.');
    await page.goto(`/app/${workspace}/${targetPage}`, { waitUntil: 'domcontentloaded' });
  }

  await expect(page).toHaveURL(new RegExp('/' + board(page).targetPage + '$'), settled);
  await expect(page.getByText('Check the headline and confirm the launch date.')).toBeVisible();
  await finish(
    page,
    66,
    paired
      ? 'Web opened the same Review checklist page that Desktop received.'
      : 'The successful request opened the review checklist in this workspace.'
  );
});

function expectClickTime(cell: unknown, run: RuleRun, days: number) {
  const expected = Math.floor(Date.parse(run.event_observed_at) / 1000) * 1000 + days * 86_400_000;

  expect(cell).toMatchObject({ start: expect.any(String), include_time: true });
  expect(Date.parse((cell as { start: string }).start)).toBe(expected);
}

Then('the document is approved at the time of the click', async ({ page }) => {
  const { cells, initial, run } = await outcome(page);

  expect(initial).toMatchObject({ Status: 'Review', Completed: { start: null } });
  expect(cells.Status).toBe('Approved');
  expectClickTime(cells.Completed, run, 0);
  await expect(board(page).cell('Status')).toHaveText('Approved', settled);
  await expect(board(page).cell('Completed')).toHaveText(/\d/, settled);
  await finish(page, 46, 'Press release is approved. Completed records the time of the click.');
});

Then('Avery is assigned with a deadline exactly seven days after the click', async ({ page }) => {
  const { cells, initial, run } = await outcome(page);
  const { reviewer, cell } = board(page);

  expect(initial).toMatchObject({ Reviewer: [], 'Due date': { start: null } });
  expect(cells.Reviewer).toEqual([reviewer]);
  expectClickTime(cells['Due date'], run, 7);
  await expect(cell('Reviewer')).toContainText('Avery', settled);
  await expect(cell('Due date')).toHaveText(/\d/, settled);
  await finish(page, 47, 'Avery now owns the login issue. Its deadline is seven days from the click.');
});

Then('the archived issue has both Bug and Duplicate labels', async ({ page }) => {
  const { cells, initial } = await outcome(page);
  const { cell } = board(page);

  expect(initial).toMatchObject({ Labels: ['Bug'], Status: 'Open' });
  expect(cells).toMatchObject({ Labels: ['Bug', 'Duplicate'], Status: 'Archived' });
  await expect(cell('Labels')).toContainText('Bug', settled);
  await expect(cell('Labels')).toContainText('Duplicate', settled);
  await expect(cell('Status')).toHaveText('Archived', settled);
  await finish(page, 48, 'The issue is archived. Duplicate was added beside the original Bug label.');
});

Then('only this expense is assigned and linked to the Events budget', async ({ page }) => {
  const { cells, initial } = await outcome(page);
  const { destination, cell } = board(page);

  expect(initial).toMatchObject({ Budget: { row_ids: [] }, Assigned: false });
  expect(cells).toMatchObject({ Budget: { row_ids: [destination?.initialRowIds[0]] }, Assigned: true });
  await check(page, 'Assigned');
  await expect(cell('Budget')).toContainText('Events', settled);
  await finish(page, 49, 'Venue rental links to Events and Assigned is checked. The others are blank.');
});

Then('only today has both Read and Walk checked', async ({ page }) => {
  const { cells, initial } = await outcome(page);

  expect(initial).toMatchObject({ Read: false, Walk: false });
  expect(cells).toMatchObject({ Read: true, Walk: true });
  await check(page, 'Read');
  await check(page, 'Walk');
  await finish(page, 50, 'Both habits are complete for today. Yesterday and tomorrow are unchanged.');
});

Then('the verified page has both Team and Guide categories', async ({ page }) => {
  const { cells, initial } = await outcome(page);

  expect(initial).toMatchObject({ Category: ['Team'], Verified: false });
  expect(cells).toMatchObject({ Category: ['Team', 'Guide'], Verified: true });
  await check(page, 'Verified');
  await expect(board(page).cell('Category')).toContainText('Guide', settled);
  await finish(page, 51, 'Setup notes is verified. Guide was added without removing Team.');
});

Then('the submission is saved and the last editor receives one acknowledgement', async ({ page }) => {
  const { run, cells, initial } = await outcome(page);
  const { row, primary, ownerUid, priorInbox } = board(page);

  expect(initial['Last editor']).not.toBe(ownerUid);
  expect(cells).toMatchObject({ Name: 'Submitted', 'Last editor': ownerUid });
  await expect(DatabaseGridSelectors.cellByIds(page, row, primary)).toContainText('Submitted', settled);
  await expect(board(page).cell('Last editor')).toContainText('Avery', settled);
  await scene(page, 52, 'The first action saved Submitted. Last editor changed from Morgan to Avery.');
  await delivered(page, run, receipt);
  expect(await priorInbox()).toEqual([]);
  await finish(page, 52, 'The second action sent one receipt to Avery. Morgan received none.');
});

Then('the Button sets Review and the status rule sends one notification', async ({ page }) => {
  const { run, cells, initial } = await outcome(page);
  const { row, cell, history, linked } = board(page);

  expect(initial.Status).toBe('Draft');
  expect(cells.Status).toBe('Review');
  expect(run.notified_count).toBe(0);
  await expect(cell('Status')).toHaveText('Review', settled);
  await expect.poll(() => history(linked), settled).toMatchObject([{ row_id: row, status: 'succeeded' }]);
  await scene(page, 62, 'The Button changed Draft to Review. The status rule ran on the same row.');
  await delivered(page, (await history(linked))[0], reviewNotice);
  await finish(page, 62, 'Sam received one alert from the Tell Sam rule.');
});
