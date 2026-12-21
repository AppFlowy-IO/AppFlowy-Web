import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';

import { mockMeetingCalendar } from '../../support/meeting-calendar';
import {
  checkCapabilities,
  coordinate,
  createMeetingNote,
  localService,
  type MeetingCloud,
  type Participants,
  test,
} from '../../support/meeting-cloud';
import { installAudioSources, tones } from '../../support/meeting-recording';

const { Given, When, Then } = createBdd(test, { tags: '@meeting-browser or @meeting-legacy' });
const block = (page: Page) => page.locator('.ai-meeting-block');
const reminder = (page: Page) => page.getByRole('status').filter({ hasText: 'Cloud planning' });
const serverInfo = '**/api/server-info';
const grant = { status: 'granted' };

// Only the audio hardware and provider WebSocket are synthetic. Token issuance,
// including the ownership check, goes through the configured meeting server.
async function prepareAudio(page: Page, peers: Participants) {
  await page.addInitScript(installAudioSources, tones);
  await page.routeWebSocket('wss://streaming.assemblyai.com/**', (socket) => {
    socket.send(JSON.stringify({ type: 'Begin' }));
    socket.onMessage((message) => {
      if (typeof message === 'string') socket.send(JSON.stringify({ type: 'Termination' }));
      else peers.capturedFrames++;
    });
  });
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const path = new URL(request.url()).pathname;

    if (/^\/api\/workspace\/[^/]+\/(?:v2\/)?(?:spaces?$|page-view(?:\/|$)|database\/[^/]+\/row(?:\/|$))/.test(path)) {
      peers.browserWrites.push(path);
    }

    if (path.endsWith('/v2/coordinate')) {
      const body = request.postDataJSON();

      peers.browserActions.push(body.action);
      if (body.action === 'acquire') peers.web = { client: 'web', session_id: body.session_id };
    }

    if (path.endsWith('/v2/streaming-token')) peers.browserTokens.push(request.postDataJSON().recording_session_id);
  });
}

async function openNote(cloud: MeetingCloud, page: Page, peers: Participants) {
  await prepareAudio(page, peers);
  const id = await createMeetingNote(cloud, 'Web recording');

  await cloud.openApp(page);
  // Observe the note's own Web projection. The earlier login page is discarded on navigation.
  const [info] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        new URL(reply.url()).pathname === '/api/server-info' && reply.request().headers()['x-platform'] === 'web'
    ),
    page.goto(`/app/${cloud.workspaceId}/${id}`, { waitUntil: 'commit' }),
  ]);

  await expect(block(page).getByRole('button', { name: 'Start transcribing' })).toBeEnabled({ timeout: 30_000 });
  return (await info.json()).data;
}

Given('a Cloud workspace from before recording coordination', async ({ meetingCloud }) => {
  await checkCapabilities(meetingCloud, 'legacy');
});

Given('I have opened a Cloud meeting note in Web', async ({ meetingCloud, page, peers }) => {
  await openNote(meetingCloud, page, peers);
});

Given('I have opened a Cloud meeting note while coordination is disabled', async ({ meetingCloud, page, peers }) => {
  const off = localService('MEETING_OFF_URL');

  await checkCapabilities(meetingCloud, 'off', off);
  // Steer discovery to another real replica. The browser must refresh its cached
  // false flag on start even if it has not reached the five-minute refresh timer.
  await page.route(serverInfo, async (route) => {
    const response = await route.fetch({ url: off + '/api/server-info' });

    await route.fulfill({ response });
  });
  const info = await openNote(meetingCloud, page, peers);

  expect(info.enable_meeting_coordination).toBe(false);
});

When('coordination is activated and Desktop starts recording', async ({ meetingCloud, page, peers }) => {
  await page.unroute(serverInfo);
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'acquire' })).toMatchObject(grant);
});

Given('Desktop starts recording in my Cloud workspace', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'acquire' })).toMatchObject(grant);
});

When('Desktop releases its Cloud recording', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'release' })).toEqual(grant);
});

async function startMicrophone(page: Page) {
  await block(page).getByRole('button', { name: 'Start transcribing', exact: true }).click();
  await page.getByRole('button', { name: 'Microphone only' }).click();
}

When('I attempt microphone transcription in Web', async ({ page }) => {
  await startMicrophone(page);
});

When('I start transcription from the tab that cached the disabled flag', async ({ page }) => {
  const [fresh] = await Promise.all([page.waitForResponse(serverInfo), startMicrophone(page)]);

  expect((await fresh.json()).data.enable_meeting_coordination).toBe(true);
});

Then('Web reports the Desktop conflict before requesting audio or a token', async ({ page, peers }) => {
  await expect(
    block(page).getByRole('alert').filter({ hasText: 'AppFlowy Desktop is already recording' })
  ).toBeVisible();
  expect(peers.browserActions).toEqual(['acquire']);
  expect(peers.browserTokens).toEqual([]);
  expect(await page.evaluate(() => window.meetingTestInputs.length)).toBe(0);
});

Then('Web streams audio using the newly granted recording session', async ({ peers }) => {
  await expect.poll(() => peers.capturedFrames).toBeGreaterThan(1);
  expect(peers.browserActions).toEqual(['acquire', 'acquire']);
  expect(peers.web.session_id).toBeTruthy();
  expect(peers.browserTokens).toEqual([peers.web.session_id]);
});

Then('Desktop cannot take over until I stop transcription in Web', async ({ meetingCloud, page, peers }) => {
  const desktop = peers.desktop;

  expect(await coordinate(meetingCloud, desktop, { action: 'acquire' })).toMatchObject({
    status: 'busy',
    client: 'web',
  });
  const [release] = await Promise.all([
    page.waitForResponse(
      (reply) => reply.url().endsWith('/v2/coordinate') && reply.request().postDataJSON().action === 'release'
    ),
    block(page).getByRole('button', { name: 'Stop transcribing' }).click(),
  ]);

  expect((await release.json()).data).toEqual(grant);
  expect(await coordinate(meetingCloud, desktop, { action: 'acquire' })).toMatchObject(grant);
  expect(await coordinate(meetingCloud, desktop, { action: 'release' })).toEqual(grant);
});

Then('Web streams audio without sending any lease request or recording session ID', async ({ page, peers }) => {
  await expect.poll(() => peers.capturedFrames).toBeGreaterThan(1);
  await block(page).getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(block(page).getByRole('button', { name: 'Start transcribing' })).toBeEnabled();
  expect(peers.browserTokens).toEqual([undefined]);
  expect(peers.browserActions).toEqual([]);
});

async function schedule(page: Page, peers: Participants) {
  const event = await mockMeetingCalendar(page);

  // Derive this independently, like Desktop, from the Meet code and UTC instant.
  peers.occurrence_id = uuidv5(`${event.hangoutLink}|${Date.parse(event.start.dateTime)}`, uuidv5.URL);
}

Given('Desktop is listening for my scheduled meeting', async ({ meetingCloud, page, peers }) => {
  await schedule(page, peers);
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'presence' })).toEqual({ ...grant, ttl_seconds: 75 });
});

When('Web checks the same calendar event with Cloud', async ({ meetingCloud, page, peers }) => {
  const [decision] = await Promise.all([
    page.waitForResponse(
      (reply) => reply.url().endsWith('/v2/coordinate') && reply.request().postDataJSON().action === 'remind',
      { timeout: 60_000 }
    ),
    meetingCloud.openApp(page),
  ]);

  expect(decision.request().postDataJSON()).toMatchObject({ client: 'web', occurrence_id: peers.occurrence_id });
  expect((await decision.json()).data).toMatchObject({ status: 'busy', client: 'desktop' });
});

Then('Desktop alone can show the upcoming meeting reminder', async ({ meetingCloud, page, peers }) => {
  const { desktop, occurrence_id } = peers;

  expect(await coordinate(meetingCloud, desktop, { action: 'remind', occurrence_id })).toMatchObject(grant);
  await expect(reminder(page)).toHaveCount(0);
});

Given('Web has claimed the upcoming meeting reminder', async ({ meetingCloud, page, peers }) => {
  await schedule(page, peers);
  await prepareAudio(page, peers);
  await meetingCloud.openApp(page);
  await expect(reminder(page)).toBeVisible({ timeout: 30_000 });
  expect(
    await coordinate(meetingCloud, peers.desktop, { action: 'remind', occurrence_id: peers.occurrence_id })
  ).toMatchObject({ status: 'busy', client: 'web' });
});

When('Desktop publishes a note for that meeting', async ({ meetingCloud, peers }) => {
  const { desktop, occurrence_id } = peers;

  expect(await coordinate(meetingCloud, desktop, { action: 'reserve', occurrence_id })).toMatchObject(grant);
  const view_id = await createMeetingNote(meetingCloud, 'Created on Desktop');

  peers.viewId = view_id;
  expect(
    await coordinate(meetingCloud, desktop, { action: 'publish', occurrence_id, view_id, document_id: view_id })
  ).toMatchObject(grant);
});

When('I start the same meeting from the visible Web reminder', async ({ page }) => {
  await reminder(page).getByRole('button', { name: 'Start transcribing' }).click();
});

Then(
  'Web opens the Desktop note without creating another one or starting transcription',
  async ({ meetingCloud, page, peers }) => {
    await expect(page).toHaveURL(new RegExp(`/app/${meetingCloud.workspaceId}/${peers.viewId}`), { timeout: 30_000 });
    await expect(block(page).getByText('desktop@example.test', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Microphone only' })).toHaveCount(0);
    expect(peers.browserWrites).toEqual([]);
    expect(peers.browserActions).toEqual(['remind', 'reserve']);
    expect(peers.browserTokens).toEqual([]);
  }
);

Then('Web renews the recording with the same session ID', async ({ page, peers }) => {
  const renewal = await page.waitForResponse(
    (reply) => reply.url().endsWith('/v2/coordinate') && reply.request().postDataJSON().action === 'renew',
    { timeout: 40_000 }
  );

  expect(renewal.request().postDataJSON().session_id).toBe(peers.web.session_id);
  expect((await renewal.json()).data).toEqual({ ...grant, ttl_seconds: 90 });
});

When('I open a meeting note on Cloud without meeting preferences', async ({ meetingCloud, page, peers }) => {
  const [preferences] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/workspace/${meetingCloud.workspaceId}/settings/meeting-notes`,
      { timeout: 60_000 }
    ),
    openNote(meetingCloud, page, peers),
  ]);

  expect([404, 405]).toContain(preferences.status());
});

Then('Web hides unsupported meeting settings and still offers transcription', async ({ page }) => {
  await page.getByTestId('workspace-dropdown-trigger').click();
  await page.getByTestId('settings-button').click();
  const settings = page.getByTestId('settings-dialog');

  await expect(settings.getByTestId('settings-menu-members')).toBeVisible();
  await expect(settings.getByTestId('settings-menu-meeting_notes')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(block(page).getByRole('button', { name: 'Start transcribing' })).toBeEnabled();
});
