import { readFile } from 'node:fs/promises';

import { expect, type Locator, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { desktopMeeting } from '../../support/meeting-note';
import {
  installAudioSources,
  meetingPath,
  mockMeeting,
  openMeeting,
  readBackup,
  startWithTabAudio,
  tones,
} from '../../support/meeting-recording';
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

async function expectSavedWav(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download WAV' }).click(),
  ]);
  const audio = await readFile(await download.path());

  expect(audio.toString('ascii', 0, 4)).toBe('RIFF');
  expect(audio.readUInt32LE(40)).toBe(audio.length - 44);
  expect(audio.length).toBeGreaterThan(44);
}

async function expectLiveStop(controls: Locator) {
  const stop = controls.getByRole('button', { name: 'Stop transcribing' });
  const bars = stop.locator('[aria-hidden] > span');

  await expect(stop).toHaveText('Stop');
  await expect(controls.getByRole('button', { name: /^(Pause|Resume)$/ })).toHaveCount(0);
  await expect(bars).toHaveCount(4);
  await expect.poll(() => bars.nth(1).evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(3);
}

test.use({ channel: 'chromium' });

for (const { source, includesTab = false, invertedStereo = false } of [
  { source: 'Start transcribing' },
  { source: 'Meeting tab and microphone', includesTab: true },
  { source: 'Start transcribing with inverted stereo', invertedStereo: true },
]) {
  test(`${source} sends the selected sources as mono PCM16`, async ({ page, integrationsURL }) => {
    const frames: { durationMs: number; microphone: number; tab: number }[] = [];

    await mockServerInfo(page);
    await page.addInitScript(installAudioSources, { ...tones, invertedStereo });
    // The tab option belongs to the note menu. The standalone control only starts the microphone.
    const path = includesTab ? meetingPath : '/meeting-recording-fixture';

    await page.route('**' + path + '*', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML(includesTab ? 'code-block' : 'integrations') })
    );
    await page.route('**/api/workspace/*/usage-and-limit', (route) => route.fulfill({ json: { code: 0, data: {} } }));
    await page.route('**/api/meeting/*/v2/streaming-token', (route) =>
      route.fulfill({ json: { code: 0, data: { token: 'test-token', expires_in_seconds: 60 } } })
    );
    await page.route('**/api/meeting/*/v2/update-used-transcribe-duration', (route) =>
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

    const seed = includesTab ? '&seed=' + encodeURIComponent(JSON.stringify(desktopMeeting({}))) : '';

    await page.goto(new URL(path + seed, integrationsURL).href);
    const start = page.getByRole('button', { name: 'Start transcribing', exact: true });

    await expect(start).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual([]);
    if (includesTab) await startWithTabAudio(page);
    else await start.click();
    await expectAudio(includesTab ? 0.2 : 0);
    // This socket sends no words. The tab should open as soon as capture starts.
    if (includesTab) await expect(page.locator('.ai-meeting-block')).toHaveAttribute('data-ai-meeting-active', 'transcript');
    expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(
      includesTab ? ['tab', 'microphone'] : ['microphone']
    );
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

test('denying the microphone allows a one-click retry without requesting tab audio', async ({ page, integrationsURL }) => {
  const { block, saved, frames } = await openMeeting(page, integrationsURL);
  const start = block.getByRole('button', { name: 'Start transcribing' });

  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const microphone = devices.getUserMedia;

    Object.defineProperty(devices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        Object.defineProperty(devices, 'getUserMedia', { value: microphone });
        window.meetingCaptureRequests.push('microphone');
        throw new DOMException('Access denied', 'NotAllowedError');
      },
    });
  });
  await start.press('Enter');
  await expect(block.getByRole('alert')).toBeVisible();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'notes');
  await expect(start).toBeEnabled();
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone']);
  expect(await page.evaluate(() => window.meetingTestInputs)).toEqual([]);
  expect(frames()).toBe(0);

  await start.click();
  await expect(saved).toContainText('Launch on Friday.');
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(block.getByRole('alert')).toHaveCount(0);
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('"recording_state":"recorded"');
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone', 'microphone']);
  expect(await page.evaluate(() => window.meetingTestInputs.map(({ track }) => track.readyState))).toEqual(['ended']);
});

async function startWithoutWords(page: Page, integrationsURL: string, silent: boolean) {
  const connection = await mockMeeting(page, { automaticTurn: false, silent });
  const seed = encodeURIComponent(JSON.stringify(desktopMeeting({})));

  await page.goto(new URL(meetingPath + '&seed=' + seed, integrationsURL).href, { waitUntil: 'commit' });
  const saved = page.getByTestId('code-document-snapshot');
  const block = page.locator('.ai-meeting-block');

  await expect(saved).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await block.getByRole('button', { name: 'Start transcribing' }).click();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect.poll(connection.frames).toBeGreaterThan(0);
  await expect(block.getByText(/No sound detected|Waiting for speech/)).toHaveCount(0);
  return { block, saved, ...connection };
}

test('a silent microphone warns while recording and Stop clears the silent backup', async ({ page, integrationsURL }) => {
  const { block, saved, summaryRequests } = await startWithoutWords(page, integrationsURL, true);

  // The worklet is sending real PCM frames, all zero, and the provider stays connected.
  await expect(block.getByText('No sound detected')).toBeVisible({ timeout: 10_000 });
  await expect(block.getByText('Waiting for speech')).toHaveCount(0);
  await expect.poll(async () => (await page.evaluate(readBackup))?.bytes).toBeGreaterThan(0);
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No sound was detected' })).toBeVisible();
  await expect(saved).toContainText('"recording_state":"idle"');
  await expect(saved).not.toContainText('web_recording_id');
  await expect.poll(() => page.evaluate(readBackup)).toBeUndefined();
  expect(summaryRequests).toHaveLength(0);
});

test('switching a silent microphone restores live transcription on the same stream', async ({
  page,
  integrationsURL,
}) => {
  const { block, saved, latestFrame, nextTurn, streamRequests } = await startWithoutWords(page, integrationsURL, true);
  const warning = block.getByText('No sound detected');
  const microphone = block.getByRole('combobox', { name: 'Microphone', exact: true });
  const tracks = () =>
    page.evaluate(() => window.meetingTestInputs.map(({ track }) => [track.getSettings().deviceId, track.readyState]));

  await expect(warning).toBeVisible({ timeout: 10_000 });
  await expect(microphone).toHaveValue('built-in');
  expect(await tracks()).toEqual([['built-in', 'live']]);
  expect(latestFrame().pcm.every((byte) => byte === 0)).toBe(true);
  await microphone.selectOption({ label: 'USB microphone' });
  await expect.poll(tracks).toEqual([
    ['built-in', 'ended'],
    ['usb', 'live'],
  ]);
  // Only emit a provider turn once the replacement's tone reaches the existing socket.
  await expect
    .poll(() => {
      const { pcm, sampleRate } = latestFrame();

      return toneAmplitude(pcm, sampleRate, tones.microphone);
    })
    .toBeCloseTo(0.2, 1);
  await expect(warning).toHaveCount(0);
  await expect(saved).not.toContainText('Launch on Friday.');
  nextTurn();
  await expect(block.locator('.ai-meeting-section-transcription').getByText('Discuss rollout.')).toBeVisible();
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('"recording_state":"recorded"');
  await expect(saved).toContainText('Discuss rollout.');
  expect(streamRequests).toEqual({ tokens: 1, sockets: 1 });
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['microphone', 'microphone']);
  expect(await tracks()).toEqual([
    ['built-in', 'ended'],
    ['usb', 'ended'],
  ]);
});

test('audible input waits for speech until the first provider words arrive', async ({ page, integrationsURL }) => {
  const { block, saved, sendPartial } = await startWithoutWords(page, integrationsURL, false);
  const waiting = block.getByText('Waiting for speech');

  await expect(waiting).toBeVisible({ timeout: 15_000 });
  await expect(block.getByText('No sound detected')).toHaveCount(0);
  sendPartial('The microphone is working.');
  await expect(block.getByText('The microphone is working.', { exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(saved).not.toContainText('The microphone is working.');
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('The microphone is working.');
});

test('Stop retains the audible WAV when no provider words arrive', async ({ page, integrationsURL }) => {
  const { block, saved, summaryRequests } = await startWithoutWords(page, integrationsURL, false);

  await expectLiveStop(block);
  // After eight seconds with signal and no words, keep the take available for download.
  await expect(block.getByText('Waiting for speech')).toBeVisible({ timeout: 15_000 });
  await expect(block.getByText('No sound detected')).toHaveCount(0);
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No words were recognized' })).toBeVisible();
  await expect(saved).toContainText('"recording_state":"idle"');
  await expect(saved).not.toContainText('web_recording_id');
  await expect.poll(async () => (await page.evaluate(readBackup))?.bytes).toBeGreaterThan(0);
  await expectSavedWav(page);
  expect(summaryRequests).toHaveLength(0);
});

test('Transcript shows live words in place before the turn is saved', async ({ page, integrationsURL }) => {
  const { block, saved, sendPartial } = await openMeeting(page, integrationsURL, true);
  const content = block.locator('.ai-meeting-content');

  await block.getByRole('button', { name: 'Start transcribing' }).click();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(content.getByText('Launch on Friday.', { exact: true })).toBeVisible();
  sendPartial('Launch on Friday morning.');
  await expect(content.getByText('Launch on Friday morning.', { exact: true })).toBeVisible();
  await expect(block.getByText('Launch on Friday morning.', { exact: true })).toHaveCount(1);
  await expect(saved).not.toContainText('Launch on Friday');
  await block.evaluate((node) => { node.style.width = '480px'; });
  const picker = block.getByRole('combobox', { name: 'Meeting section' });

  await picker.selectOption('notes');
  await expect(content).not.toContainText('Launch on Friday');
  await block.locator('[data-block-type="ai_meeting_notes"] .text-element').last().click();
  await page.keyboard.type('My notes');
  sendPartial('Launch on Friday morning at nine.');
  await expect(block.getByText('Launch on Friday morning at nine.', { exact: true })).toBeVisible();
  await expect(picker).toHaveValue('notes');
  await page.keyboard.type(' here');
  await expect(content).toContainText('My notes here');
  await expectLiveStop(block);
  await expect(picker).toHaveValue('notes');
  await picker.selectOption('transcript');
  await expect(content.getByText('Launch on Friday morning at nine.', { exact: true })).toBeVisible();
  await block.getByRole('button', { name: 'Stop transcribing' }).click();
  await expect(saved).toContainText('Launch on Friday morning at nine.');
  await expect(content.locator('[aria-live="polite"]')).toHaveCount(0);
});

test('a new AI Meeting Note accepts notes and records a labeled turn only after an explicit click', async ({
  page,
  integrationsURL,
}) => {
  const { block, saved, summaryRequests } = await openMeeting(page, integrationsURL);

  await expect(block.getByText('Transcribe audio file')).toHaveCount(0);
  // Typing must never move focus into a new section or surface a blank Summary.
  await block.evaluate((element) => {
    new MutationObserver(() => element.setAttribute('data-tab-changed', 'true')).observe(element, {
      attributes: true, attributeFilter: ['data-ai-meeting-active'],
    });
  });
  await block.locator('[data-block-type="ai_meeting_notes"] .text-element').last().click();
  await page.keyboard.type('Check release plan');
  await expect(block.getByRole('button', { name: 'Summary', exact: true })).toBeHidden();
  await expect(block.getByRole('button', { name: 'Generate summary' })).toBeHidden();
  await expect(block).not.toHaveAttribute('data-tab-changed', 'true');
  await expect(block.locator('[data-block-type="ai_meeting_notes"]')).toContainText('Check release plan');
  await expect(saved).toContainText('Check release plan');
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual([]);
  await block.evaluate((node) => { node.style.width = '478px'; });
  const start = block.locator('.ai-meeting-header').getByRole('button', { name: 'Start transcribing' });

  await expect(start).toHaveCSS('width', '150px');
  await start.click();
  await expect(block.getByRole('button', { name: /Microphone only|Meeting tab and microphone/ })).toHaveCount(0);
  await expect(saved).toContainText('Launch on Friday.');
  await expect(saved).toContainText('"recording_state":"recording"');
  await expect(saved).toContainText('"speaker_id":"B"');
  await expect(saved).toContainText('"timestamp":2');
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'transcript');
  await expect(block.locator('.ai-meeting-section-transcription').getByText('Launch on Friday.')).toBeVisible();
  // Changing side-peek layout must not detach the live recorder.
  await expectLiveStop(block);
  await block.evaluate((node) => { node.style.width = '720px'; });
  await expect(block.getByRole('button', { name: 'Transcript', exact: true })).toBeVisible();
  await expectLiveStop(block);
  await block.evaluate((node) => { node.style.width = '478px'; });
  await expect(block.getByRole('combobox', { name: 'Meeting section' })).toBeVisible();
  await expectLiveStop(block);
  await expect(saved).toContainText('"recording_state":"recording"');
  expect(await page.evaluate(() => window.meetingTestInputs.map(({ track }) => track.readyState))).toEqual(['live']);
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

  await startWithTabAudio(page);
  await expect(saved).toContainText('Launch on Friday.');
  await expect.poll(frames).toBeGreaterThan(1);
  const bar = page.getByRole('region', { name: 'Meeting', exact: true });
  const open = bar.getByRole('button', { name: 'Open meeting' });
  const stop = bar.getByRole('button', { name: 'Stop transcribing' });
  const bars = stop.locator('[aria-hidden] > span');
  const tracks = () =>
    page.evaluate(() => window.meetingTestInputs.map(({ track }) => [track.readyState, track.enabled]));

  await expectLiveStop(block);
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  await expect(block).toHaveCount(0);
  await expect(bar.getByRole('button')).toHaveCount(2);
  await expect(open).toHaveText('');
  await expectLiveStop(bar);
  const whileAway = frames();

  await expect.poll(frames).toBeGreaterThan(whileAway);
  await open.press('Enter');
  await expect(bar).toHaveCount(0);
  await expectLiveStop(block);
  const afterReturn = frames();

  await expect.poll(frames).toBeGreaterThan(afterReturn);
  await expect(saved).toContainText('"recording_state":"recording"');
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  await expect(bar.getByRole('button')).toHaveCount(2);
  await expectLiveStop(bar);
  await bar.screenshot({ path: testInfo.outputPath('meeting-recording.png') });
  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await bar.screenshot({ path: testInfo.outputPath('meeting-recording-dark.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bars.nth(1)).toHaveCSS('height', '16px');
  await expect(bars.nth(1)).toHaveCSS('transition-property', 'none');
  expect(await tracks()).toEqual([
    ['live', true],
    ['live', true],
  ]);
  nextTurn();
  await expect(saved).toContainText('Discuss rollout.');
  await open.click();
  await expectLiveStop(block);
  expect(await page.evaluate(() => window.meetingCaptureRequests)).toEqual(['tab', 'microphone']);
  await block.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(block.locator('.ai-meeting-section-transcription').getByText('Discuss rollout.')).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.getByRole('button', { name: 'Leave meeting' }).click();
  await stop.click();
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
  await expectSavedWav(page);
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
