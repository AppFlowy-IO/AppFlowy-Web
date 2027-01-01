import { expect, type Page } from '@playwright/test';

import { fixtureHTML } from './integrations-server';
import { mockServerInfo } from './server-info-helpers';

export const tones = { microphone: 440, tab: 880 };

type Source = keyof typeof tones;

declare global {
  interface Window {
    meetingCaptureRequests: Source[];
    meetingTestInputs: { source: Source; track: MediaStreamTrack }[];
  }
}

// Replace the device pickers with independent, silent-to-the-user Web Audio sources.
// The recorder still builds the mix, runs its worklet and sends the actual PCM over a WebSocket.
export function installAudioSources(frequencies: typeof tones & { usbMicrophone?: number; invertedStereo?: boolean }) {
  window.meetingCaptureRequests = [];
  window.meetingTestInputs = [];
  const context = new AudioContext();
  const microphones = [{ deviceId: 'built-in', label: 'Built-in microphone' }];

  if (frequencies.usbMicrophone !== undefined) microphones.push({ deviceId: 'usb', label: 'USB microphone' });
  const capture = async (source: Source, deviceId?: string) => {
    window.meetingCaptureRequests.push(source);
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const output = context.createMediaStreamDestination();
    const track = output.stream.getAudioTracks()[0];
    const frequency = deviceId === 'usb' ? frequencies.usbMicrophone : frequencies[source];

    if (source === 'microphone') {
      const input = deviceId ? microphones.find((device) => device.deviceId === deviceId) : microphones[0];

      if (!input) throw new DOMException('No such microphone', 'OverconstrainedError');
      const settings = track.getSettings();

      Object.defineProperties(track, {
        label: { value: input.label },
        getSettings: { value: () => ({ ...settings, deviceId: input.deviceId }) },
      });
    }
    oscillator.frequency.value = frequency ?? 0;
    gain.gain.value = frequency ? 0.2 : 0;
    oscillator.connect(gain);
    if (source === 'microphone' && frequencies.invertedStereo) {
      // Equal and opposite microphone channels cancel if the browser averages them into mono.
      const stereo = context.createChannelMerger(2);
      const inverse = context.createGain();

      inverse.gain.value = -1;
      gain.connect(stereo, 0, 0);
      gain.connect(inverse).connect(stereo, 0, 1);
      stereo.connect(output);
    } else {
      gain.connect(output);
    }
    oscillator.start();
    window.meetingTestInputs.push({ source, track });
    return output.stream;
  };

  Object.defineProperties(navigator.mediaDevices, {
    enumerateDevices: {
      value: async () => microphones.map((device) => ({ ...device, kind: 'audioinput', groupId: device.deviceId })),
    },
    getUserMedia: {
      configurable: true,
      value: ({ audio }: MediaStreamConstraints) => {
        const id = typeof audio === 'object' ? audio.deviceId : undefined;
        const requested = typeof id === 'object' && !Array.isArray(id) ? id.exact : id;

        return capture('microphone', Array.isArray(requested) ? requested[0] : requested);
      },
    },
    getDisplayMedia: { value: () => capture('tab') },
  });
}

export async function startWithTabAudio(page: Page) {
  // A read-only feed preview of this note can have its own More actions button.
  const editor = page.locator('.ai-meeting-block').filter({
    has: page.getByRole('button', { name: 'Start transcribing', exact: true }),
  });

  await editor.getByRole('button', { name: 'More actions', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'More actions' });

  await menu.getByRole('button', { name: 'Meeting tab and microphone', exact: true }).click();
  await expect(menu).toBeHidden();
}

export const meetingPath =
  '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002?server-info&recording';

export async function mockMeeting(
  page: Page,
  { partial = false, speakerLabels = true, hosted = false, automaticTurn = true, silent = false } = {}
) {
  let frameCount = 0;
  let latestFrame: { pcm: Buffer; sampleRate: number };
  const streamRequests = { tokens: 0, sockets: 0 };
  let nextTurn: () => void;
  let sendPartial: (text: string) => void;

  const server = await mockServerInfo(page, { self_hosted: !hosted, enable_server_prompts: true });

  await page.addInitScript(
    installAudioSources,
    silent ? { ...tones, microphone: 0, usbMicrophone: tones.microphone } : tones
  );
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
  await page.route('**/v2/streaming-token', (route) => {
    streamRequests.tokens++;
    return route.fulfill({ json: { code: 0, data: { token: 'local' } } });
  });
  await page.route('**/v2/update-used-transcribe-duration', (route) =>
    route.fulfill({ json: { code: 0, data: { remaining_duration: 3600 } } })
  );
  await page.routeWebSocket('wss://streaming.assemblyai.com/**', (socket) => {
    const params = new URL(socket.url()).searchParams;
    const sampleRate = Number(params.get('sample_rate'));
    let sent = false;

    streamRequests.sockets++;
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

    expect(params.get('speaker_labels')).toBe(String(speakerLabels));
    socket.send(JSON.stringify({ type: 'Begin' }));
    socket.onMessage((message) => {
      if (typeof message === 'string') {
        socket.send(JSON.stringify({ type: 'Termination' }));
        return;
      }
      frameCount++;
      latestFrame = { pcm: message, sampleRate };
      if (automaticTurn && !sent) {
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
    streamRequests,
    latestFrame: () => latestFrame,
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
