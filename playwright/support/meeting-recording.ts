import { expect, type Page } from '@playwright/test';

import { fixtureHTML } from './integrations-server';
import { mockServerInfo } from './server-info-helpers';

export const tones = { microphone: 440, tab: 880 };

type Source = keyof typeof tones;

declare global {
  interface Window {
    meetingTestInputs: { source: Source; track: MediaStreamTrack }[];
  }
}

// Replace the device pickers with independent, silent-to-the-user Web Audio sources.
// The recorder still builds the mix, runs its worklet and sends the actual PCM over a WebSocket.
export function installAudioSources(frequencies: typeof tones) {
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

export const meetingPath =
  '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002?server-info&recording';

export async function mockMeeting(page: Page, { partial = false, speakerLabels = true, hosted = false } = {}) {
  let frameCount = 0;
  let nextTurn: () => void;
  let sendPartial: (text: string) => void;

  const server = await mockServerInfo(page, { self_hosted: !hosted });

  await page.addInitScript(installAudioSources, tones);
  await page.route('**' + meetingPath + '*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') })
  );
  await page.route('**/api/workspace/*/usage-and-limit', (route) => route.fulfill({ json: { code: 0, data: {} } }));
  const summaryRequests: string[] = [];

  await page.route('**/api/ai/*/v2/complete/stream', (route) => {
    const { text } = route.request().postDataJSON() as { text: string };

    summaryRequests.push(text);
    const response =
      summaryRequests.length === 1
        ? JSON.stringify({ speakers: {}, title: 'Release planning' })
        : 'Friday launch confirmed.';

    return route.fulfill({ contentType: 'application/octet-stream', body: JSON.stringify({ '1': response }) });
  });
  await page.route('**/api/meeting/summary_templates', (route) => route.fulfill({ json: { code: 0, data: null } }));
  await page.route('**/v2/streaming-token', (route) => route.fulfill({ json: { code: 0, data: { token: 'local' } } }));
  await page.route('**/v2/update-used-transcribe-duration', (route) =>
    route.fulfill({ json: { code: 0, data: { remaining_duration: 3600 } } })
  );
  await page.routeWebSocket('wss://streaming.assemblyai.com/**', (socket) => {
    let sent = false;

    sendPartial = (transcript) =>
      socket.send(JSON.stringify({ type: 'Turn', turn_order: 0, end_of_turn: false, transcript }));
    nextTurn = () =>
      socket.send(
        JSON.stringify({
          type: 'Turn',
          turn_order: 1,
          end_of_turn: true,
          transcript: 'Discuss rollout.',
          speaker_label: 'A',
        })
      );

    expect(new URL(socket.url()).searchParams.get('speaker_labels')).toBe(String(speakerLabels));
    socket.send(JSON.stringify({ type: 'Begin' }));
    socket.onMessage((message) => {
      if (typeof message !== 'string') frameCount++;
      if (typeof message === 'string') {
        socket.send(JSON.stringify({ type: 'Termination' }));
      } else if (!sent) {
        sent = true;
        socket.send(
          JSON.stringify({
            type: 'Turn',
            turn_order: 0,
            end_of_turn: !partial,
            transcript: 'Launch on Friday.',
            speaker_label: 'B',
            words: [{ start: 2000, end: 3800 }],
            language_code: 'en',
          })
        );
      }
    });
  });

  return {
    server,
    summaryRequests,
    nextTurn: () => nextTurn(),
    sendPartial: (text: string) => sendPartial(text),
    frames: () => frameCount,
  };
}

export async function openMeeting(page: Page, integrationsURL: string, partial = false) {
  const connection = await mockMeeting(page, { partial });

  await page.goto(new URL(meetingPath, integrationsURL).href, { waitUntil: 'commit' });
  const saved = page.getByTestId('code-document-snapshot');
  const block = page.locator('.ai-meeting-block');

  await expect(saved).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.getByTestId('editor-content').locator('.text-element').last().click();
  await page.keyboard.type('/meeting');
  await page.getByTestId('slash-menu-aiMeetingNote').click();
  await expect(block).toHaveAttribute('data-ai-meeting-active', 'notes');
  return { block, saved, ...connection };
}

export async function readBackup() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('appflowy-meeting-recovery');

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  try {
    return await new Promise<{ bytes: number; recovered?: boolean; pending?: { text: string } } | undefined>(
      (resolve, reject) => {
        const request = db.transaction('sessions').objectStore('sessions').getAll();

        request.onsuccess = () => resolve(request.result[0]);
        request.onerror = () => reject(request.error);
      }
    );
  } finally {
    db.close();
  }
}
