import { expect, mergeTests, type Locator, type Page } from '@playwright/test';
import { createBdd, test as bdd } from 'playwright-bdd';

import { fixtureHTML, test as integrations } from '../../support/integrations-server';
import { desktopMeeting } from '../../support/meeting-note';
import { meetingPath, mockMeeting, openMeeting, readBackup, startWithTabAudio } from '../../support/meeting-recording';

type Meeting = Awaited<ReturnType<typeof openMeeting>>;
type Requests = { settings: number; usage: number };
type Fixtures = {
  meeting: Meeting;
  other: { page: Page; summaryRequests: string[]; original: Meeting };
  preferences: { requests: Requests; release: () => void };
  calendar: { checking: Promise<void>; release: () => void; reminders: Locator };
  token: { requested: Promise<void> };
};

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { wait, release };
}

const snapshot = (page: Page) => page.getByTestId('code-document-snapshot');
const recover = (page: Page) => page.getByRole('button', { name: 'Recover transcript' });
const bar = (page: Page) => page.getByRole('region', { name: 'Meeting', exact: true });
const start = (page: Page) => page.getByRole('button', { name: 'Start transcribing', exact: true });
const tracks = (page: Page) => page.evaluate(() => window.meetingTestInputs.map(({ track }) => track.readyState));
const warning = (page: Page) => page.getByText(/Rechecking meeting availability/);

async function expectRecordingControls(scope: Page | Locator) {
  const stop = scope.getByRole('button', { name: 'Stop transcribing' });

  await expect(stop).toBeVisible();
  await expect(stop.locator('[aria-hidden] > span')).toHaveCount(4);
  await expect(scope.getByRole('button', { name: /^(Pause|Resume)$/ })).toHaveCount(0);
}

async function record(page: Page, meeting: Meeting) {
  await startWithTabAudio(page);
  await expect(meeting.saved).toContainText('"recording_state":"recording"');
  await expect.poll(meeting.frames).toBeGreaterThan(1);
}

async function refreshAvailability(page: Page) {
  // Advance Date.now past the refresh loop's 30-second minimum without advancing audio timers.
  await page.clock.setFixedTime((await page.evaluate(() => Date.now())) + 31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}

export const test = mergeTests(bdd, integrations).extend<Fixtures>({
  meeting: async ({ page, integrationsURL }, use) => {
    await use(await openMeeting(page, integrationsURL, true));
  },
  token: async ({ meeting }, use) => {
    const page = meeting.block.page();
    const requested = gate();
    const pending = gate();

    await page.route('**/v2/streaming-token', async (route) => {
      requested.release();
      await pending.wait;
      await route.fallback();
    });
    await use({ requested: requested.wait });
    pending.release();
  },
  other: async ({ page, integrationsURL }, use) => {
    // Simulate a crash without giving the outgoing page a chance to finalize its partial turn.
    await page.addInitScript(() =>
      window.addEventListener('pagehide', (event) => event.stopImmediatePropagation(), true)
    );
    const original = await openMeeting(page, integrationsURL, true);

    await start(page).click();
    await expect.poll(() => page.evaluate(readBackup)).toMatchObject({ pending: { text: 'Launch on Friday.' } });
    await expect(original.saved).not.toContainText('Launch on Friday.');
    page.once('dialog', (dialog) => void dialog.accept());
    await page.reload({ waitUntil: 'commit' });
    await expect(recover(page)).toBeVisible({ timeout: 60_000 });
    const other = await page.context().newPage();
    const { summaryRequests } = await mockMeeting(other);

    await other.goto(page.url(), { waitUntil: 'commit' });
    await use({ page: other, summaryRequests, original });
    await other.close();
  },
  preferences: async ({ page, integrationsURL }, use) => {
    const pending = gate();
    const requests = { settings: 0, usage: 0 };

    await mockMeeting(page, { hosted: true, speakerLabels: false });
    await page.route('**/api/workspace/*/settings/meeting-notes', async (route) => {
      requests.settings++;
      await pending.wait;
      const preferences = {
        speakerLabels: false,
        transcriptLanguage: 'auto',
        retention: 'never',
        autoShare: false,
        filingRules: [],
      };

      await route.fulfill({ json: { code: 0, data: { revision: 'one', preferences } } });
    });
    await page.route('**/api/workspace/*/usage-and-limit', async (route) => {
      requests.usage++;
      await route.fallback();
    });
    const notes = Array.from({ length: 3 }, () => desktopMeeting({}));
    const url = new URL(meetingPath + '&preferences&seed=' + encodeURIComponent(JSON.stringify(notes)), integrationsURL);

    await page.goto(url.href, { waitUntil: 'commit' });
    await use({ requests, release: pending.release });
    pending.release();
  },
  calendar: async ({ page, context, integrationsURL }, use) => {
    let initialCheck = true;
    const checking = gate();
    const pending = gate();
    const events = ['Planning', 'Roadmap'].map((summary, index) => ({
      id: String(index),
      summary,
      hangoutLink: index === 0 ? 'https://meet.google.com/abc-defg-hij' : 'https://meet.google.com/klm-nopq-rst',
      start: { dateTime: new Date(Date.now() + 85_000).toISOString() },
    }));

    await context.route('https://meet.google.com/**', (route) => route.fulfill({ body: 'Meeting opened' }));
    await page.route('**/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      let data: unknown = {};

      if (pathname === '/api/server-info')
        data = { connections: ['google-calendar'], enable_meeting: true, enable_meeting_coordination: true };
      if (pathname.endsWith('/v2/coordinate')) data = { status: 'granted', ttl_seconds: 120 };
      if (pathname.endsWith('/settings')) data = { ai_model: '' };
      if (pathname.endsWith('/settings/meeting-notes')) return route.fulfill({ status: 404 });
      if (pathname.endsWith('/view/workspace')) {
        // Both Cloud i64s round to the same JS number. Only the second space is ours.
        return route.fulfill({
          contentType: 'application/json',
          body: `{"code":0,"data":{"view_id":"workspace","children":[
            {"view_id":"shared","is_private":true,"is_space":true,"created_by":626259007224418305},
            {"view_id":"owned","is_private":true,"is_space":true,"created_by":626259007224418304}
          ]}}`,
        });
      }

      if (pathname === '/api/integrations/connections')
        data = { connections: [{ id: 'calendar', provider: 'google-calendar', status: 'active' }] };
      if (pathname === '/api/integrations/proxy') {
        const endpoint: string = route.request().postDataJSON().endpoint;
        const event = events.find(({ id }) => endpoint.endsWith('/' + id));

        // Calendar checks each event before displaying a reminder and again on click.
        if (event?.id === '0') {
          if (initialCheck) initialCheck = false;
          else {
            checking.release();
            await pending.wait;
          }
        }

        data = { data: event ?? { items: events } };
      }

      await route.fulfill({ json: { code: 0, data } });
    });
    await page.route('**/calendar-fixture', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
    );
    await page.goto(new URL('/calendar-fixture', integrationsURL).href, { waitUntil: 'commit' });
    await use({ checking: checking.wait, release: pending.release, reminders: start(page) });
    pending.release();
  },
});

const { Given, When, Then } = createBdd(test, { tags: '@ai-meeting' });

Given('I have an empty AI meeting note', async ({ meeting }) => {
  await expect(meeting.block).toBeVisible();
});

Given('I am recording a meeting with tab audio and a microphone', async ({ page, meeting }) => {
  await record(page, meeting);
});

When('I preview the same meeting in the database feed', async ({ page }) => {
  await page.getByRole('button', { name: 'Show feed preview' }).click();
  const preview = page.getByTestId('feed-document-preview-meeting-row');

  await expect(preview.locator('.ai-meeting-block')).toBeVisible();
  await expect(preview.getByRole('button', { name: /transcribing/i })).toHaveCount(0);
});

When('I start recording the original note with both audio sources', async ({ page, meeting }) => {
  await record(page, meeting);
});

Then('both audio sources keep streaming to the original note', async ({ page, meeting }) => {
  const before = meeting.frames();

  await expect.poll(meeting.frames).toBeGreaterThan(before + 1);
  expect(await tracks(page)).toEqual(['live', 'live']);
  await expectRecordingControls(page);
  await expect(meeting.saved).toContainText('"recording_state":"recording"');
});

When('the original meeting note becomes read-only', async ({ page }) => {
  await page.getByRole('checkbox', { name: 'Read only' }).check();
});

Then('both meeting audio sources stop', async ({ page }) => {
  await expect.poll(() => tracks(page)).toEqual(['ended', 'ended']);
  await expect(start(page)).toHaveCount(0);
});

When('the meeting availability check temporarily fails', async ({ page }) => {
  await page.route('**/api/server-info', (route) => route.fulfill({ status: 503 }));
  await refreshAvailability(page);
});

Then('I see that availability is being rechecked', async ({ page }) => {
  await expect(warning(page)).toBeVisible();
});

When('the server confirms that meetings are enabled again', async ({ page }) => {
  await page.unroute('**/api/server-info');
  await refreshAvailability(page);
});

Then('the recorder returns to normal without asking for audio again', async ({ page }) => {
  await expect(warning(page)).toHaveCount(0);
  await expectRecordingControls(page);
  expect(await tracks(page)).toEqual(['live', 'live']);
});

When('the server explicitly disables meetings', async ({ page, meeting }) => {
  meeting.server.setServerInfo({ enable_meeting: false });
  await refreshAvailability(page);
});

When('I leave the note while the speaker is still talking', async ({ page, meeting }) => {
  await expect(meeting.block.getByText('Launch on Friday.')).toBeVisible();
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  meeting.sendPartial('Launch on Friday morning.');
  await expect.poll(() => page.evaluate(readBackup)).toMatchObject({ pending: { text: 'Launch on Friday morning.' } });
});

Then('the floating meeting controls show no partial transcript', async ({ page }) => {
  await expect(bar(page).getByRole('button')).toHaveCount(2);
  await bar(page).getByRole('button', { name: 'Stop transcribing' }).hover();
  await expect(bar(page).getByRole('button', { name: 'Open meeting' })).toHaveCSS('opacity', '1');
  await expectRecordingControls(bar(page));
  await expect(bar(page)).not.toContainText('Launch on Friday');
});

When('I return through the meeting controls', async ({ page }) => {
  await bar(page).getByRole('button', { name: 'Open meeting' }).click();
});

Then('I see the latest words in the note before they are saved', async ({ meeting }) => {
  await expect(meeting.block.getByText('Launch on Friday morning.')).toBeVisible();
  await expectRecordingControls(meeting.block);
  const afterReturn = meeting.frames();

  await expect.poll(meeting.frames).toBeGreaterThan(afterReturn);
  await expect(meeting.saved).not.toContainText('Launch on Friday');
  await meeting.block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(meeting.saved).toContainText('Launch on Friday morning.');
});

Given('I have an interrupted recording open for recovery in two tabs', async ({ page, other }) => {
  for (const tab of [page, other.page]) {
    await expect(recover(tab)).toBeEnabled({ timeout: 60_000 });
    await expect(snapshot(tab)).not.toContainText('Launch on Friday.');
  }
});

When('I recover the interrupted transcript in both tabs', async ({ page, other }) => {
  await Promise.all([recover(page).click(), recover(other.page).click()]);
  for (const tab of [page, other.page]) await expect(recover(tab)).toHaveCount(0);
});

Then('only one tab inserts the unfinished sentence and requests a summary', async ({ page, other }) => {
  const tabs = [page, other.page];

  await expect
    .poll(async () => (await Promise.all(tabs.map((tab) => snapshot(tab).textContent()))).join(''))
    .toContain('Friday launch confirmed.');
  const documents = await Promise.all(tabs.map((tab) => snapshot(tab).textContent()));

  expect(documents.join('').match(/Launch on Friday\./g)).toHaveLength(1);
  // A single summary calls the speaker/title endpoint and then streams the summary.
  expect([other.original.summaryRequests.length, other.summaryRequests.length].sort()).toEqual([0, 2]);
});

Then('the local meeting audio remains available without resuming capture', async ({ page, other }) => {
  await expect.poll(() => page.evaluate(readBackup)).toMatchObject({ recovered: true });
  expect(await tracks(page)).toEqual([]);
  expect(await tracks(other.page)).toEqual([]);
  for (const tab of [page, other.page]) await expect(tab.getByRole('button', { name: 'Download WAV' })).toBeVisible();
});

Given('I open three meeting notes with speaker identification turned off', async ({ page, preferences }) => {
  await expect(page.locator('.ai-meeting-block')).toHaveCount(3, { timeout: 60_000 });
  await expect.poll(() => preferences.requests.settings).toBe(1);
});

Then(
  'I see no recording buttons until preferences load and usage is already being checked once',
  async ({ page, preferences }) => {
    await expect.poll(() => preferences.requests.usage, { timeout: 5000 }).toBe(1);
    await expect(start(page)).toHaveCount(0);
    expect(await tracks(page)).toEqual([]);
  }
);

When('my meeting preferences arrive', async ({ preferences }) => preferences.release());

Then('I can record any of the three notes without identifying speakers', async ({ page, preferences }) => {
  await expect(start(page)).toHaveCount(3);
  expect(preferences.requests).toEqual({ settings: 1, usage: 1 });
  await start(page).nth(1).click();
  await expect(snapshot(page)).toContainText('"recording_state":"recording"');
  await expect(snapshot(page)).toContainText('"speaker_labels":false');
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone']);
});

Given('two Google Calendar meetings are starting soon', async ({ calendar }) => {
  await expect(calendar.reminders).toHaveCount(2, { timeout: 60_000 });
});

When('I start the first meeting and switch to Japanese during the Calendar check', async ({ page, calendar }) => {
  await page
    .getByRole('status')
    .filter({ hasText: 'Planning' })
    .getByRole('button', { name: 'Start transcribing' })
    .click();
  await calendar.checking;
  await page.getByRole('button', { name: '日本語' }).click();
  await expect(page.getByText('会議が 1 分後に始まります')).toHaveCount(2);
  calendar.release();
});

Then('the first meeting opens and I can start the second reminder in Japanese', async ({ page }) => {
  await expect(page.getByRole('heading', { name: /Planning/ })).toBeVisible();
  await expect(page.getByTestId('meeting-parent')).toHaveText('owned');
  const second = page.getByRole('status').filter({ hasText: 'Roadmap' });

  await expect(second.getByRole('button', { name: '文字起こしを開始' })).toBeEnabled();
});

When('Web has both audio sources and is waiting for a streaming token', async ({ page, token }) => {
  await startWithTabAudio(page);
  await token.requested;
  expect(await tracks(page)).toEqual(['live', 'live']);
});

When('a Desktop recording syncs to the same note', async ({ page }) => {
  await page.getByRole('button', { name: 'Sync Desktop recording' }).click();
});

Then('Web shows the recording on another device without writing any speech', async ({ meeting }) => {
  await expect(meeting.block.getByText('Recording on another device')).toBeVisible();
  await expect(meeting.saved).toContainText('"recording_state":"recording"');
  await expect(meeting.saved).not.toContainText('web_recording_id');
  expect(meeting.frames()).toBe(0);
  expect(meeting.summaryRequests).toEqual([]);
});

When('the Desktop recorder pauses', async ({ page }) => {
  await page.getByRole('button', { name: 'Sync Desktop pause' }).click();
});

Then('Web still cannot start a second recording', async ({ page, meeting }) => {
  await expect(meeting.saved).toContainText('"recording_state":"paused"');
  await expect(meeting.block.getByText('Recording on another device')).toBeVisible();
  await expect(start(page)).toHaveCount(0);
});

Given('Desktop owns the workspace recording', async ({ meeting, page }) => {
  await page.route('**/v2/coordinate', (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'acquire', client: 'web', session_id: expect.any(String) });
    return route.fulfill({ json: { code: 0, data: { status: 'busy', client: 'desktop', ttl_seconds: 78 } } });
  });
  meeting.server.setServerInfo({ enable_meeting_coordination: true });
  const response = page.waitForResponse('**/api/server-info**');

  await refreshAvailability(page);
  await (await response).finished();
});

When('I try to record just my microphone', async ({ page }) => {
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual([]);
  await start(page).click();
});

Then('Web streams only the microphone without sharing a tab', async ({ page, meeting }) => {
  await expect.poll(meeting.frames).toBeGreaterThan(1);
  await expect(meeting.block.getByText('Launch on Friday.')).toBeVisible();
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone']);
  expect(await tracks(page)).toEqual(['live']);
});

When('I stop transcription in the note', async ({ meeting }) => {
  await meeting.block.getByRole('button', { name: 'Stop transcribing' }).click();
});

Then('the microphone is released and the transcript is saved', async ({ page, meeting }) => {
  await expect(meeting.saved).toContainText('"recording_state":"recorded"');
  await expect(meeting.saved).toContainText('Launch on Friday.');
  expect(await tracks(page)).toEqual(['ended']);
});

Then('Web explains the Desktop conflict without opening a microphone', async ({ page, meeting }) => {
  await expect(meeting.block.getByRole('alert')).toContainText('AppFlowy Desktop is already recording');
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual([]);
  expect(await tracks(page)).toEqual([]);
  expect(meeting.frames()).toBe(0);
  await expect(meeting.saved).not.toContainText('web_recording_id');
  await expect(start(page)).toBeEnabled();
});

const sharedView = 'd423b7ff-c781-4009-bb92-eea5e809552b';
const sharedRow = '09e1d880-93ec-45e4-b753-a0aeef56d7af';

When('I open the second meeting while Desktop files it', async ({ page, calendar }) => {
  let first: unknown;

  await page.route('**/v2/coordinate', (route) => {
    const request = route.request().postDataJSON();

    expect(request.action).toBe('reserve');
    if (!first) {
      first = request;
      return route.fulfill({ json: { code: 0, data: { status: 'busy', client: 'desktop', ttl_seconds: 119 } } });
    }

    expect(request).toEqual(first);
    return route.fulfill({
      json: {
        code: 0,
        data: {
          status: 'existing',
          view_id: sharedView,
          row_id: sharedRow,
          document_id: '25f24b73-52f2-55d3-808e-a3f0954fc4cc',
        },
      },
    });
  });
  await calendar.reminders.nth(1).waitFor();
  await page
    .getByRole('status')
    .filter({ hasText: 'Roadmap' })
    .getByRole('button', { name: 'Start transcribing' })
    .click();
});

Then('Web opens the existing database row without making a new note or starting audio', async ({ page }) => {
  await expect(page.getByTestId('existing-meeting')).toHaveText(`${sharedView}/${sharedRow}`);
  await expect(page.getByTestId('document-content')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Stop transcribing' })).toHaveCount(0);
});
