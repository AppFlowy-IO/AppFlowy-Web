import { expect, Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { desktopMeeting } from '../../support/meeting-note';
import { meetingPath, mockMeeting } from '../../support/meeting-recording';
import { mockServerInfo } from '../../support/server-info-helpers';

// Flutter's MeetingPageCreator and `/AI Meeting Notes` set `show_notes_directly: true` and never
// clear it, so a meeting recorded on desktop still carries the flag next to its summary and
// transcript. The flag only replaces the welcome screen; it must not hide those sections.
// `selected_tab_index` is a position in Flutter's tabs, so both apps must resolve it to one tab.
const path = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
const summaryText = 'Decision: ship search on Friday.';
const transcriptText = 'We will ship search on Friday.';
const attendeeText = 'Speaker A (speaker-a@example.com)';

type SavedNode = { type?: string; blockId?: string; data?: Record<string, unknown>; children?: SavedNode[] };

const editor = (page: Page) => page.getByTestId('editor-content');
const snapshot = (page: Page) => page.getByTestId('code-document-snapshot');
const meeting = (page: Page) => page.locator('.ai-meeting-block');
const tab = (page: Page, name: 'Summary' | 'Notes' | 'Transcript') =>
  meeting(page).locator('.ai-meeting-tabs').getByRole('button', { name, exact: true });

async function waitForEditor(page: Page) {
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(meeting(page)).toBeVisible();
}

async function openMeeting(page: Page, integrationsURL: string, seed?: object) {
  const query = seed ? `&seed=${encodeURIComponent(JSON.stringify(seed))}` : '';

  await page.goto(`${integrationsURL}${path}?server-info${query}`, { waitUntil: 'commit' });
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

async function savedMeeting(page: Page) {
  const nodes = JSON.parse((await snapshot(page).textContent()) || '[]') as SavedNode[];

  return nodes.find((node) => node.type === 'ai_meeting');
}

async function savedMeetingData(page: Page) {
  return (await savedMeeting(page))?.data;
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/workspace/*/usage-and-limit', (route) => route.fulfill({ json: { code: 0, data: {} } }));
  // Summary options fall back to the built-in templates without a configured server.
  await page.route('**/api/meeting/summary_templates{,?**}', (route) => route.fulfill({ json: { code: 0, data: null } }));
  await page.route(`**${path}?server-info*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') })
  );
  await mockServerInfo(page, { ai_enabled: true, enable_meeting: true, enable_server_prompts: true });
});

test('a meeting recorded on desktop keeps its summary and transcript reachable', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);

  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'summary');
  await expect(editor(page).getByText(summaryText)).toBeVisible();
  await expect(tab(page, 'Notes')).toBeVisible();

  await tab(page, 'Transcript').click();
  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(editor(page).getByText(transcriptText)).toBeVisible();
  await expect(editor(page).getByText(summaryText)).toBeHidden();
  await expect.poll(() => savedMeetingData(page)).toMatchObject({ show_notes_directly: true, selected_tab_index: 2 });

  // The tab choice is saved in the document, and the desktop flag no longer hides it.
  await page.reload({ waitUntil: 'commit' });
  await waitForEditor(page);
  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(editor(page).getByText(transcriptText)).toBeVisible();
});

test('read-only viewers can open each section of a desktop meeting', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);
  await page.getByLabel('Read only').check();

  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'summary');
  await expect(editor(page).getByText(summaryText)).toBeVisible();
  await tab(page, 'Transcript').click();
  await expect(editor(page).getByText(transcriptText)).toBeVisible();
  await expect(editor(page).getByText(summaryText)).toBeHidden();
});

const firstRenderCases = [
  { name: 'a notes-first desktop meeting', seed: desktopMeeting({ notes: ['Attendees:', attendeeText, ''] }), tab: 'notes' },
  {
    name: 'a meeting saved on its Transcript tab',
    seed: {
      ...desktopMeeting({ summary: summaryText, transcript: transcriptText }),
      data: { title: 'Weekly sync', selected_tab_index: 2, recording_state: 'recorded' },
    },
    tab: 'transcript',
  },
];

for (const { name, seed, tab: expectedTab } of firstRenderCases) {
  test(`${name} never paints another tab first`, async ({ page, integrationsURL }) => {
    // Record each painted change of the active tab, from the block's first insertion.
    await page.addInitScript(() => {
      const seen: string[] = [];

      Object.assign(window, { activeMeetingTabs: seen });
      new MutationObserver(() => {
        const active = document.querySelector('.ai-meeting-block')?.getAttribute('data-ai-meeting-active');

        if (active && seen[seen.length - 1] !== active) seen.push(active);
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ai-meeting-active'] });
    });
    await openMeeting(page, integrationsURL, seed);
    await waitForEditor(page);

    await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', expectedTab);
    expect(await page.evaluate(() => (window as unknown as { activeMeetingTabs: string[] }).activeMeetingTabs)).toEqual([
      expectedTab,
    ]);
  });
}

test('a notes-first desktop meeting opens on Notes until it has a summary', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ notes: ['Attendees:', attendeeText, ''] }));
  await waitForEditor(page);

  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'notes');
  await expect(editor(page).getByText(attendeeText)).toBeVisible();

  await expect(tab(page, 'Summary')).toBeHidden();
  await expect(meeting(page).getByRole('button', { name: 'Generate summary' })).toBeHidden();
  await expect(tab(page, 'Notes')).toHaveAttribute('aria-pressed', 'true');
});

test('tab choices before the first summary use the same positions as desktop', async ({ page, integrationsURL }) => {
  // Without a summary, Flutter's tabs are Notes and Transcript, so its saved index 1 is Transcript.
  const unsummarized = desktopMeeting({ notes: ['Agenda: search launch'], transcript: transcriptText });

  await openMeeting(page, integrationsURL, { ...unsummarized, data: { ...unsummarized.data, selected_tab_index: 1 } });
  await waitForEditor(page);
  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(editor(page).getByText(transcriptText)).toBeVisible();

  await expect(tab(page, 'Summary')).toBeHidden();
  const header = meeting(page).locator('.ai-meeting-header');

  await expect(header.getByRole('button', { name: 'Generate summary' })).toBeVisible();
  await meeting(page).evaluate((node) => { node.style.width = '480px'; });
  await expect(header.getByRole('button', { name: 'AI summary', exact: true })).toBeVisible();
  await meeting(page).evaluate((node) => { node.style.removeProperty('width'); });
  await expect(header.getByRole('button', { name: 'Generate summary' })).toBeVisible();
  expect(await savedMeetingData(page)).toMatchObject({ selected_tab_index: 1 });

  await tab(page, 'Notes').click();
  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'notes');
  await expect.poll(() => savedMeetingData(page)).toMatchObject({ show_notes_directly: true, selected_tab_index: 0 });
});

test('notes-only generation stays accessible from More without adding a tab', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ notes: ['Review the release plan'] }));
  await waitForEditor(page);
  const block = meeting(page);
  const more = block.getByRole('button', { name: 'More actions' });
  const menu = page.getByRole('dialog', { name: 'More actions' });

  await more.press('Enter');
  await expect(menu.getByRole('button', { name: 'Copy notes' })).toBeEnabled();
  await expect(menu.getByRole('button', { name: 'Transcribe audio file' })).toBeEnabled();
  await expect(menu.getByRole('button', { name: 'Generate summary' })).toBeEnabled();
  await menu.getByRole('button', { name: 'Summary options' }).click();
  await expect(page.getByRole('menu', { name: 'Summary options' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'notes');
  expect(await savedMeetingData(page)).toMatchObject({ selected_tab_index: 0 });

  await page.getByLabel('Read only').check();
  await more.click();
  await expect(menu.getByRole('button', { name: 'Copy notes' })).toBeEnabled();
  await expect(menu.getByRole('button', { name: 'Generate summary' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Transcribe audio file' })).toHaveCount(0);
  await expect(block.getByRole('button', { name: 'Start transcribing' })).toHaveCount(0);
});

test('generating from More opens the saved summary and keeps the original notes', async ({ page, integrationsURL }) => {
  const notes = 'Review the release plan';

  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      text: expect.stringContaining(notes),
      meeting_prompt_v1: { operation: 'summary' },
    });
    return route.fulfill({ contentType: 'application/octet-stream', body: JSON.stringify({ '1': summaryText }) });
  });
  await openMeeting(page, integrationsURL, desktopMeeting({ notes: [notes] }));
  await waitForEditor(page);
  await meeting(page).getByRole('button', { name: 'More actions' }).click();
  const menu = page.getByRole('dialog', { name: 'More actions' });

  await menu.getByRole('button', { name: 'Generate summary' }).click();
  await expect(menu).toBeHidden();
  await expect(meeting(page)).toHaveAttribute('data-ai-meeting-active', 'summary');
  await expect(editor(page).getByText(summaryText)).toBeVisible();
  await expect(snapshot(page)).toContainText(summaryText);
  await tab(page, 'Notes').click();
  await expect(editor(page).getByText(notes)).toBeVisible();
});

test('Notes toolbar and Start transcribing share the Desktop block breakpoint', async ({ page, integrationsURL }) => {
  const seed = desktopMeeting({});

  seed.data.title = 'Weekly sync for upcoming releases - 13:30';
  await openMeeting(page, integrationsURL, seed);
  await waitForEditor(page);
  const block = meeting(page);
  const start = block.getByRole('button', { name: 'Start transcribing' });
  const picker = block.getByRole('combobox', { name: 'Meeting section' });
  const initial = await savedMeeting(page);

  for (const width of [481, 480, 330, 880]) {
    await block.evaluate((node, size) => { node.style.width = size + 'px'; }, width);
    const compact = width <= 480;
    const area = block.locator(compact ? '.ai-meeting-header' : '.ai-meeting-tabs');

    await expect(area.getByRole('button', { name: 'Start transcribing' })).toBeVisible();
    await expect(start).toHaveCount(1);
    await expect(picker).toBeVisible({ visible: compact });
    await expect(tab(page, 'Notes')).toBeVisible({ visible: !compact });
    await expect(block.locator('.ai-meeting-content')).toHaveCSS('min-height', '200px');
    expect(await block.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const title = block.getByRole('textbox', { name: 'Meeting', exact: true });

    await expect.poll(() => title.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
  }

  const more = block.getByRole('button', { name: 'More actions' });

  await more.press('Enter');
  const menu = page.getByRole('dialog', { name: 'More actions' });

  await expect(menu.getByRole('button', { name: 'Meeting tab and microphone' })).toBeEnabled();
  await block.evaluate((node) => { node.style.width = '480px'; });
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  expect(await savedMeeting(page)).toEqual(initial);
});

test('opening the note in AppFlowy and starting in the browser are separate actions', async ({ page, integrationsURL }) => {
  const { streamRequests } = await mockMeeting(page, { speakerLabels: false });

  await page.route('**/api/workspace/*/settings/meeting-notes', (route) => route.fulfill({ status: 404 }));
  const url = new URL(meetingPath, integrationsURL);

  url.searchParams.set('desktop-handoff', '1');
  url.searchParams.set('seed', JSON.stringify(desktopMeeting({ notes: [attendeeText] })));
  await page.goto(url.href, { waitUntil: 'commit' });
  await waitForEditor(page);
  const opened = await page.evaluateHandle(() => {
    const requests: { url: string; target?: string }[] = [];

    window.open = (url, target) => {
      requests.push({ url: String(url), target });
      return null;
    };

    return requests;
  });
  const block = meeting(page);
  const primary = block.getByRole('button', { name: 'Open in AppFlowy', exact: true });
  const options = block.getByRole('button', { name: 'Transcription options', exact: true });
  const browser = page.getByRole('menuitem', { name: 'Start in browser', exact: true });

  for (const width of [880, 480, 330]) {
    await block.evaluate((node, size) => { node.style.width = size + 'px'; }, width);
    const area = block.locator(width <= 480 ? '.ai-meeting-header' : '.ai-meeting-tabs');

    await expect(area.getByRole('button', { name: 'Open in AppFlowy' })).toBeVisible();
    await expect(primary).toHaveCount(1);
    await expect(options).toBeEnabled();
    expect(await block.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }

  await primary.click();
  const requests = await opened.jsonValue();

  expect(requests).toHaveLength(1);
  expect(requests[0].target).toBe('_self');
  const link = new URL(requests[0].url);

  expect(link.protocol).toBe('appflowy-flutter:');
  expect(link.host).toBe('open-page');
  expect(Object.fromEntries(link.searchParams)).toEqual({
    workspace_id: path.split('/')[2],
    view_id: path.split('/')[3],
    email: 'alex+meetings@example.test',
  });
  await options.press('Enter');
  await expect(browser).toBeVisible();
  await expect(browser).toHaveAccessibleDescription(/only your microphone/);
  expect((await browser.boundingBox())!.x).toBeGreaterThanOrEqual((await block.boundingBox())!.x);
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  await expect(options).toBeFocused();
  await options.click();
  await expect(browser).toBeVisible();
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual([]);
  expect(streamRequests).toEqual({ tokens: 0, sockets: 0 });
  await browser.click();
  await expect(snapshot(page)).toContainText('Launch on Friday.');
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone']);
  expect(await opened.jsonValue()).toHaveLength(1);
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(snapshot(page)).toContainText('"recording_state":"recorded"');
});

test('a meeting inserted on Web starts with the same sections as desktop', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL);
  await editor(page).locator('.text-element').last().click();
  await page.keyboard.type('/transcript');
  await page.getByTestId('slash-menu-aiTranscript').click();
  await expect(meeting(page)).toBeVisible();

  // Flutter's aiMeetingNode(): Summary and Transcript start without child blocks; Notes has one paragraph.
  await expect
    .poll(async () =>
      (await savedMeeting(page))?.children?.map((section) => [
        section.type,
        section.children?.filter((child) => child.blockId).length,
      ])
    )
    .toEqual([
      ['ai_meeting_summary', 0],
      ['ai_meeting_notes', 1],
      ['ai_meeting_transcription', 0],
    ]);

  await meeting(page).getByRole('button', { name: 'New AI meeting notes' }).click();
  await expect.poll(() => savedMeetingData(page)).toMatchObject({ show_notes_directly: true });
  await expect(meeting(page).getByRole('button', { name: 'Start transcribing' })).toBeVisible();
  await expect(meeting(page).getByRole('button', { name: 'Microphone only' })).toBeHidden();
});

test('speaker edits persist in the shared meeting and are unavailable to viewers', async ({ page, integrationsURL }) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);
  await tab(page, 'Transcript').click();
  const speaker = meeting(page).getByRole('button', { name: /Edit speaker/ });

  await speaker.focus();
  await page.keyboard.press('Enter');
  const name = page.getByRole('textbox', { name: 'Speaker name' });

  await name.fill('Discard this change');
  await page.keyboard.press('Escape');
  await expect(name).toBeHidden();
  await expect(speaker).not.toContainText('Discard this change');
  await speaker.click();
  await name.fill('Taylor');
  await page.getByRole('button', { name: 'All matching segments' }).click();
  await expect(speaker).toContainText('Taylor');
  await page.reload({ waitUntil: 'commit' });
  await waitForEditor(page);
  await expect(speaker).toContainText('Taylor');
  await page.getByLabel('Read only').check();
  await tab(page, 'Transcript').click();
  await expect(speaker).toHaveCount(0);
  await expect(meeting(page).getByText('Taylor')).toBeVisible();
});

test('a narrow meeting uses the Desktop section picker and saves the same tab index', async ({
  page,
  integrationsURL,
}) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);
  const block = meeting(page);
  const picker = block.getByRole('combobox', { name: 'Meeting section' });

  await block.evaluate((node) => {
    node.style.width = '330px';
  });
  await expect(picker).toBeVisible();
  await expect(tab(page, 'Transcript')).toBeHidden();
  await picker.focus();
  await picker.press('End');
  await expect(editor(page).getByText(transcriptText)).toBeVisible();
  await expect.poll(() => savedMeetingData(page)).toMatchObject({ selected_tab_index: 2 });
  expect(await block.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await block.evaluate((node) => {
    node.style.width = '';
  });
  await expect(picker).toBeHidden();
  await expect(tab(page, 'Transcript')).toBeVisible();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
});

test('the compact section picker opens above the editor and accepts a pointer choice', async ({
  page,
  integrationsURL,
}) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);
  const block = meeting(page);
  const picker = block.getByRole('combobox', { name: 'Meeting section' });

  await block.evaluate((node) => { node.style.width = '454px'; });
  await picker.press('End');
  await expect(editor(page).getByText(transcriptText)).toBeVisible();
  await picker.click();
  const notes = picker.getByRole('option', { name: 'Notes' });

  await expect(notes).toBeVisible();
  await notes.click();
  await expect(picker).toHaveValue('notes');
  await expect.poll(() => savedMeetingData(page)).toMatchObject({ selected_tab_index: 1 });
  await picker.click();
  await expect(notes).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(notes).toBeHidden();
  await expect(picker).toHaveValue('notes');
});

test('the selected meeting tab is highlighted in the first frame of the new section', async ({
  page,
  integrationsURL,
}) => {
  await openMeeting(page, integrationsURL, desktopMeeting({ summary: summaryText, transcript: transcriptText }));
  await waitForEditor(page);
  await expect(editor(page).getByText(summaryText)).toBeVisible();

  const { expected, actual } = await tab(page, 'Transcript').evaluate(async (button) => {
    const colors = (node: Element) => {
      const { backgroundColor, color } = getComputedStyle(node);

      return { backgroundColor, color };
    };

    const previous = button.parentElement!.querySelector('[aria-pressed="true"]')!;
    const expected = [colors(button), colors(previous)];

    button.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    return { expected, actual: [colors(previous), colors(button)] };
  });

  await expect(editor(page).getByText(transcriptText)).toBeVisible();
  expect(actual).toEqual(expected);
});
