import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const tones = { microphone: 440, tab: 880 };

type Source = keyof typeof tones;

declare global {
  interface Window {
    meetingTestInputs: { source: Source; track: MediaStreamTrack }[];
  }
}

// Replace the device pickers with independent, silent-to-the-user Web Audio sources.
// The recorder still builds the mix, runs its worklet and sends the actual PCM over a WebSocket.
function installAudioSources(frequencies: typeof tones) {
  window.meetingTestInputs = [];
  const context = new AudioContext();
  const capture = async (source: Source) => {
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const output = context.createMediaStreamDestination();

    oscillator.frequency.value = frequencies[source];
    gain.gain.value = 0.2;
    oscillator.connect(gain).connect(output);
    oscillator.start();
    window.meetingTestInputs.push({ source, track: output.stream.getAudioTracks()[0] });
    return output.stream;
  };

  Object.defineProperties(navigator.mediaDevices, {
    getUserMedia: { value: () => capture('microphone') },
    getDisplayMedia: { value: () => capture('tab') },
  });
}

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
