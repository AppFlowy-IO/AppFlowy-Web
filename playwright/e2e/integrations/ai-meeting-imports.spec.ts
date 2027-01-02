import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

const path = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002?server-info';
const meeting = (page: Page) => page.locator('.ai-meeting-block');
const saved = (page: Page) => page.getByTestId('code-document-snapshot');

async function insertTranscript(page: Page, origin: string) {
  await mockServerInfo(page, { ai_enabled: true, enable_meeting: true });
  await page.route('**/api/workspace/*/usage-and-limit', (route) =>
    route.fulfill({
      json: { code: 0, data: { ai_transcription_seconds: 0, ai_transcription_seconds_limit: 3600 } },
    })
  );
  await page.route('**/api/meeting/summary_templates{,?**}', (route) => route.fulfill({ json: { code: 0, data: null } }));
  await page.route('**' + path, (route) => route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') }));
  await page.goto(new URL(path, origin).href);
  await expect(saved(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.getByTestId('editor-content').locator('.text-element').last().click();
  await page.keyboard.type('/transcript');
  await expect(page.getByTestId('slash-menu-aiTranscript')).toBeEnabled();
  await page.keyboard.press('Enter');
}

async function verifyAfterReload(page: Page, text: string) {
  await expect(saved(page)).toContainText(text);
  await page.reload();
  await expect(saved(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await meeting(page).getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(meeting(page).getByText(text, { exact: true })).toBeVisible();
}

function oneSecondWav() {
  // One second of unsigned 8-bit mono PCM. Chrome reads its duration using the real audio element.
  const sampleRate = 8000;
  const wav = Buffer.alloc(44 + sampleRate, 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(sampleRate, 40);
  return wav;
}

for (const source of ['audio file', 'media link', 'file into existing notes'] as const) {
  test(`imports a recorded ${source} and reopens its saved transcript`, async ({ page, integrationsURL }) => {
    const wav = oneSecondWav();
    const mediaUrl = 'https://media.example.test/planning.wav';
    const transcript = source === 'audio file' ? '発売日が決まりました。' : 'We agreed on the release date.';
    const words = source === 'audio file'
      ? ['発売日', 'が', '決まり', 'ました', '。'].map((text, index) => ({
        text, start: index * 200, end: (index + 1) * 200, speaker: 'A',
      }))
      : undefined;
    const uploads: Buffer[] = [];
    const submissions: { body: unknown; duration: string }[] = [];
    await page.route('**/api/file_storage/*/create_presigned_url', (route) =>
      route.fulfill({
        json: {
          code: 0,
          data: { upload_url: new URL('/test-storage/upload', integrationsURL).href, download_url: mediaUrl },
        },
      })
    );
    await page.route('**/test-storage/upload', (route) => {
      uploads.push(route.request().postDataBuffer()!);
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/meeting/*/v2/transcribe-audio', (route) => {
      const req = route.request();
      submissions.push({ body: req.postDataJSON(), duration: req.headers()['x-transcription-duration'] });
      return route.fulfill({ json: { code: 0, data: { id: 'job', status: 'queued' } } });
    });
    await page.route('**/api/meeting/*/v2/get-transcript/job', (route) =>
      route.fulfill({
        json: { code: 0, data: { id: 'job', status: 'completed', text: transcript } },
      })
    );
    await page.route('**/api/meeting/*/v2/get-paragraphs/job', (route) =>
      route.fulfill({
        json: { code: 0, data: { paragraphs: [{ text: transcript, start: 0, end: 1000, speaker: 'A', words }] } },
      })
    );

    await insertTranscript(page, integrationsURL);
    const language = meeting(page).getByRole('combobox', { name: 'Transcript language' });
    await expect(language).toHaveValue('auto');
    const agenda = 'Budget cap is 4200 euros';

    if (source === 'file into existing notes') {
      const block = meeting(page);

      await block.getByRole('button', { name: 'New AI meeting notes' }).click();
      await block.locator('[data-block-type="ai_meeting_notes"] .text-element').last().click();
      await page.keyboard.type(agenda);
      await expect(saved(page)).toContainText(agenda);
      await block.evaluate((node) => { node.style.width = '454px'; });
      await block.getByRole('button', { name: 'More actions' }).click();
      const menu = page.getByRole('dialog', { name: 'More actions' });
      const upload = menu.getByRole('button', { name: 'Transcribe audio file' });

      await expect(upload).toBeEnabled();
      const chooser = page.waitForEvent('filechooser');

      await upload.click();
      await (await chooser).setFiles({ name: 'planning.wav', mimeType: 'audio/wav', buffer: wav });
    } else if (source === 'audio file') {
      await language.selectOption({ label: 'Japanese' });
      await expect(language).toHaveValue('ja');
      const chooser = page.waitForEvent('filechooser');
      await meeting(page).getByRole('button', { name: 'Transcribe audio file' }).click();
      await (await chooser).setFiles({ name: 'planning.wav', mimeType: 'audio/wav', buffer: wav });
    } else {
      await meeting(page).getByRole('button', { name: 'Paste YouTube URL' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox').fill(mediaUrl);
      await dialog.getByRole('button', { name: 'Transcribe', exact: true }).click();
    }
    await verifyAfterReload(page, transcript);
    const options = source === 'audio file'
      ? { language_code: 'ja', speech_models: ['assemblyai-stt-3-7'] }
      : { language_detection: true, speech_models: ['assemblyai-stt-3-7', 'universal-2'] };
    expect(submissions).toEqual([{
      body: { audio_url: mediaUrl, speaker_labels: true, ...options },
      duration: source === 'media link' ? '0' : '1',
    }]);
    await expect(language).toHaveValue(source === 'audio file' ? 'ja' : 'auto');
    await expect(language).toBeDisabled();
    expect(uploads).toEqual(source === 'media link' ? [] : [wav]);
    if (source === 'file into existing notes') {
      const block = meeting(page);

      await expect(block).toHaveCount(1);
      await block.getByRole('button', { name: 'Notes', exact: true }).click();
      await expect(block.getByText(agenda, { exact: true })).toBeVisible();
      await block.getByRole('button', { name: 'More actions' }).click();
      await expect(page.getByRole('button', { name: 'Transcribe audio file' })).toHaveCount(0);
    }
  });
}

test('imports an existing YouTube caption track and reopens it without submitting an audio job', async ({
  page,
  integrationsURL,
}) => {
  const videoId = 'abcdefghijk';
  const text = 'La réunion commence.';
  const requests: string[] = [];
  const jobs: string[] = [];
  page.on('request', (req) => {
    if (/\/(transcribe-audio|streaming-token|create_presigned_url)$/.test(new URL(req.url()).pathname))
      jobs.push(req.method());
  });
  await page.route('**/api/youtube-audio?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const action = params.get('action');
    requests.push(action === 'captions' ? 'captions:' + params.get('language') : String(action));
    const data =
      action === 'metadata'
        ? {
            videoId,
            title: 'Planning recording',
            author: 'Team',
            duration: 60,
            captionLanguages: [{ code: 'fr', name: 'French', isAutoGenerated: false }],
          }
        : {
            videoId,
            title: 'Planning recording',
            language: 'fr',
            isAutoGenerated: false,
            segments: [{ text, start: 0, end: 2 }],
          };
    return route.fulfill({ json: { code: 0, data } });
  });

  await insertTranscript(page, integrationsURL);
  await meeting(page).getByRole('button', { name: 'Paste YouTube URL' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('https://youtu.be/' + videoId);
  await expect(dialog.getByText('Planning recording', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Import captions' }).click();
  await verifyAfterReload(page, text);
  expect(requests).toEqual(['metadata', 'captions:fr']);
  expect(jobs).toEqual([]);
});
