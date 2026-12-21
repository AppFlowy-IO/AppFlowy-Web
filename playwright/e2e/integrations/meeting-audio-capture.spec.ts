import { readFile } from 'node:fs/promises';

import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { installAudioSources, openMeeting, readBackup, tones } from '../../support/meeting-recording';
import { mockServerInfo } from '../../support/server-info-helpers';

// Measure just the injected frequency, regardless of the oscillator's phase at the frame boundary.
function toneAmplitude(frame: Buffer, sampleRate: number, frequency: number) {
  const samples = Math.floor(frame.length / 2);
  const step = (2 * Math.PI * frequency) / sampleRate;
  let sine = 0;
  let cosine = 0;

  for (let i = 0; i < samples; i++) {
    const value = frame.readInt16LE(i * 2) / 32768;

    sine += value * Math.sin(step * i);
    cosine += value * Math.cos(step * i);
  }

  return (2 * Math.hypot(sine, cosine)) / samples;
}

test.use({ channel: 'chromium' });

for (const source of ['Microphone only', 'Meeting tab and microphone']) {
  test(`${source} sends the selected sources as mono PCM16`, async ({ page, integrationsURL }) => {
    const includesTab = source === 'Meeting tab and microphone';
    const frames: { durationMs: number; microphone: number; tab: number }[] = [];

    await mockServerInfo(page);
    await page.addInitScript(installAudioSources, tones);
    await page.route('**/meeting-recording-fixture', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
    );
    await page.route('**/api/meeting/workspace/v2/streaming-token', (route) =>
      route.fulfill({ json: { code: 0, data: { token: 'test-token', expires_in_seconds: 60 } } })
    );
    await page.route('**/api/meeting/workspace/v2/update-used-transcribe-duration', (route) =>
      route.fulfill({ json: { code: 0, data: { remaining_duration: 3600 } } })
    );
    await page.routeWebSocket('wss://streaming.assemblyai.com/**', (socket) => {
      const params = new URL(socket.url()).searchParams;
      const rate = Number(params.get('sample_rate'));

      expect(rate).toBeGreaterThan(2 * tones.tab);
      expect(params.get('encoding')).toBe('pcm_s16le');
      socket.send(JSON.stringify({ type: 'Begin' }));
      socket.onMessage((message) => {
        if (typeof message === 'string') {
          if (JSON.parse(message).type === 'Terminate') socket.send(JSON.stringify({ type: 'Termination' }));
          return;
        }

        frames.push({
          durationMs: (message.length / (2 * rate)) * 1000,
          microphone: toneAmplitude(message, rate, tones.microphone),
          tab: toneAmplitude(message, rate, tones.tab),
        });
        if (frames.length > 3) frames.shift();
      });
    });

    const expectAudio = async (tabAmplitude: number) => {
      // Wait for startup silence or the partially muted frame to clear.
      const frame = {
        durationMs: expect.closeTo(100, 1),
        microphone: expect.closeTo(0.2, 1),
        tab: expect.closeTo(tabAmplitude, tabAmplitude === 0 ? 2 : 1),
      };

      await expect.poll(() => frames).toEqual([frame, frame, frame]);
    };

    await page.goto(new URL('/meeting-recording-fixture', integrationsURL).href);
    const start = page.getByRole('button', { name: 'Start transcribing', exact: true });

    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.click();
    await page.getByRole('button', { name: source, exact: true }).click();
    await expectAudio(includesTab ? 0.2 : 0);
    if (includesTab) {
      await page.evaluate(() => {
        window.meetingTestInputs.find((input) => input.source === 'tab')!.track.enabled = false;
      });
      await expectAudio(0);
    }

    await page.getByRole('button', { name: 'Stop transcribing', exact: true }).click();
    await expect(start).toBeVisible();
    const stopped = await page.evaluate(() =>
      window.meetingTestInputs.map(({ source, track }) => ({ source, state: track.readyState }))
    );

    expect(stopped).toEqual(
      (includesTab ? ['tab', 'microphone'] : ['microphone']).map((source) => ({ source, state: 'ended' }))
    );
  });
}

test('a new AI Meeting Note accepts notes and records a labeled turn only after an explicit click', async ({
  page,
  integrationsURL,
}) => {
  const { block, saved, summaryRequests } = await openMeeting(page, integrationsURL);

  await expect(block.getByText('Transcribe audio file')).toHaveCount(0);
  // The first character adds Summary before Notes. Hiding Notes for even
  // one render can send the rest of the keystrokes into the wrong section.
  await block.evaluate((element) => {
    new MutationObserver(() => element.setAttribute('data-tab-changed', 'true')).observe(element, {
      attributes: true, attributeFilter: ['data-ai-meeting-active'],
    });
  });
  await block.locator('[data-block-type="ai_meeting_notes"] .text-element').last().click();
  await page.keyboard.type('Check release plan');
  await expect(block.getByRole('button', { name: 'Summary', exact: true })).toBeVisible();
  await expect(block).not.toHaveAttribute('data-tab-changed', 'true');
  await expect(block.locator('[data-block-type="ai_meeting_notes"]')).toContainText('Check release plan');
  await expect(saved).toContainText('Check release plan');
  await block.getByRole('button', { name: 'Start transcribing' }).click();
  expect(await page.evaluate(() => window.meetingTestInputs)).toEqual([]);
  await block.getByRole('button', { name: 'Microphone only' }).click();
  await expect(saved).toContainText('Launch on Friday.');
  await expect(saved).toContainText('"recording_state":"recording"');
  await expect(saved).toContainText('"speaker_id":"B"');
  await expect(saved).toContainText('"timestamp":2');
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('"recording_state":"recorded"');
  await expect(saved).toContainText('Check release plan');
  await expect(saved).toContainText('Friday launch confirmed.');
  expect(summaryRequests).toHaveLength(2);
  expect(summaryRequests[1]).toContain('Launch on Friday.');
  expect(summaryRequests[1]).toContain('Check release plan');
  expect(await page.evaluate(() => window.meetingTestInputs.map(({ track }) => track.readyState))).toEqual(['ended']);
});

test('records into the original note while away and moves controls between pages', async ({
  page,
  integrationsURL,
}, testInfo) => {
  const { block, saved, frames, nextTurn, summaryRequests } = await openMeeting(page, integrationsURL);

  await block.getByRole('button', { name: 'Start transcribing' }).click();
  await block.getByRole('button', { name: 'Meeting tab and microphone' }).click();
  await expect(saved).toContainText('Launch on Friday.');
  await expect.poll(frames).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  await expect(block).toHaveCount(0);
  const bar = page.getByRole('region', { name: 'Meeting', exact: true });
  const pause = bar.getByRole('button', { name: 'Pause' });
  const tracks = () =>
    page.evaluate(() => window.meetingTestInputs.map(({ track }) => [track.readyState, track.enabled]));

  await pause.focus();
  await page.keyboard.press('Enter');
  await expect(saved).toContainText('"recording_state":"paused"');
  expect(await tracks()).toEqual([
    ['live', false],
    ['live', false],
  ]);
  await bar.screenshot({ path: testInfo.outputPath('meeting-paused.png') });
  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await bar.screenshot({ path: testInfo.outputPath('meeting-paused-dark.png') });
  const beforeResume = frames();

  await bar.getByRole('button', { name: 'Resume' }).press('Space');
  await expect.poll(frames).toBeGreaterThan(beforeResume);
  expect(await tracks()).toEqual([
    ['live', true],
    ['live', true],
  ]);
  nextTurn();
  await expect(saved).toContainText('Discuss rollout.');
  await bar.getByRole('button', { name: 'Open meeting' }).click();
  await expect(block.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  await bar.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('"recording_state":"recorded"');
  await expect(saved).not.toContainText('web_recording_id');
  await expect.poll(() => page.evaluate(readBackup)).toBeUndefined();
  expect(summaryRequests).toHaveLength(0);
  expect(await tracks()).toEqual([
    ['ended', true],
    ['ended', true],
  ]);
  await page.getByRole('button', { name: 'Return to document' }).click();
  await expect(saved).toContainText('Friday launch confirmed.');
  expect(summaryRequests[1]).toContain('Discuss rollout.');
});

test('restores an interrupted turn without restarting capture and downloads the saved audio', async ({
  page,
  integrationsURL,
}, testInfo) => {
  // Simulate a process disappearing before any pagehide/finalization handlers run.
  await page.addInitScript(() => window.addEventListener('pagehide', (event) => event.stopImmediatePropagation(), true));
  const { block, saved } = await openMeeting(page, integrationsURL, true);

  await block.getByRole('button', { name: 'Start transcribing' }).click();
  await block.getByRole('button', { name: 'Microphone only' }).click();
  await expect.poll(() => page.evaluate(readBackup)).toMatchObject({ pending: { text: 'Launch on Friday.' } });
  await expect(block.getByText('Launch on Friday.', { exact: true })).toBeVisible();
  await expect(saved).not.toContainText('Launch on Friday.');
  const other = await page.context().newPage();

  await mockServerInfo(other);
  await other.route(page.url(), (route) => route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') }));
  await other.goto(page.url());
  await expect(other.getByText('Recording on another device')).toBeVisible({ timeout: 60000 });
  expect(
    await other.evaluate(async () =>
      (await navigator.locks.query()).held?.some((lock) => lock.name?.startsWith('appflowy-meeting:'))
    )
  ).toBe(true);
  await expect(other.getByText('Interrupted meeting')).toHaveCount(0);
  await other.close();

  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  const bar = page.getByRole('region', { name: 'Meeting', exact: true });
  const recover = bar.getByRole('button', { name: 'Recover transcript' });

  await expect(recover).toBeVisible({ timeout: 60000 });
  expect(await page.evaluate(() => window.meetingTestInputs)).toEqual([]);
  await bar.screenshot({ path: testInfo.outputPath('meeting-recovery.png') });
  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await page.setViewportSize({ width: 340, height: 640 });
  expect(await bar.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await bar.screenshot({ path: testInfo.outputPath('meeting-recovery-dark.png') });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    bar.getByRole('button', { name: 'Download WAV' }).click(),
  ]);
  const audio = await readFile(await download.path());

  expect(audio.toString('ascii', 0, 4)).toBe('RIFF');
  expect(audio.readUInt32LE(40)).toBe(audio.length - 44);
  expect(audio.length).toBeGreaterThan(44);
  await recover.press('Enter');
  await expect(saved).toContainText('Launch on Friday.');
  await expect(saved).toContainText('"recording_state":"recorded"');
  await expect(saved).toContainText('"speaker_id":"B"');
  await expect(saved).not.toContainText('web_recording_id');
  await expect(recover).toHaveCount(0);
  const discard = bar.getByRole('button', { name: 'Discard backup' });

  await discard.click();
  await page.keyboard.press('Escape');
  await expect(discard).toBeFocused();
  await discard.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard backup' }).click();
  await expect(bar).toHaveCount(0);
  expect(await page.evaluate(readBackup)).toBeUndefined();
  await expect(saved).toContainText('Launch on Friday.');
  expect(await page.evaluate(() => window.meetingTestInputs)).toEqual([]);
});
