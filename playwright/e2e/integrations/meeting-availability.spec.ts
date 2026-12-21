import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

const path = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
const transcriptionUnavailable = 'Meeting transcription is unavailable. Contact your workspace administrator to enable AssemblyAI.';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/workspace/*/usage-and-limit', (route) =>
    route.fulfill({ json: { code: 0, data: {} } })
  );
  await page.route(`**${path}?server-info*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') })
  );
});

for (const enabled of [false, undefined, true]) {
  test(`AI Transcript follows enable_meeting=${enabled}`, async ({ page, integrationsURL }) => {
    const server = await mockServerInfo(page, { ai_enabled: true, enable_meeting: enabled });

    await page.goto(`${integrationsURL}${path}?server-info`, { waitUntil: 'commit' });
    await expect(page.getByTestId('code-document-snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await page.getByTestId('editor-content').locator('.text-element').last().click();
    await page.keyboard.type('/transcript');

    const option = page.getByTestId('slash-menu-aiTranscript');
    const block = page.locator('.ai-meeting-block');

    if (enabled) {
      await expect(option).toBeEnabled();
      await page.keyboard.press('Enter');
      const upload = block.getByRole('button', { name: 'Transcribe audio file' });

      await expect(upload).toBeEnabled();
      await expect(block.getByRole('button', { name: 'New AI meeting notes' })).toBeEnabled();
      await expect(block.getByRole('button', { name: 'Microphone only' })).toBeHidden();
      await block.getByRole('textbox').fill('Saved meeting');
      await block.getByRole('textbox').press('Enter');
      server.setServerInfo({ enable_meeting: false });
      await page.reload({ waitUntil: 'commit' });
      await expect(block.getByRole('textbox')).toHaveValue('Saved meeting');
      await expect(upload).toBeDisabled();
      await upload.hover({ force: true });
      await expect(page.getByRole('tooltip')).toHaveText(transcriptionUnavailable);
    } else {
      await expect(option).toBeDisabled();
      await option.hover();
      await expect(page.getByRole('tooltip')).toHaveText(transcriptionUnavailable);
      await option.click({ force: true });
      await page.keyboard.press('Enter');
      await expect(option).toBeVisible();
      await expect(block).toHaveCount(0);
    }
  });
}

test('Calendar opens the chooser in notes mode without capturing audio on mount', async ({ page, integrationsURL }) => {
  await mockServerInfo(page, { ai_enabled: true, enable_meeting: true });
  await page.route('**/api/workspace/*/settings/meeting-notes', (route) => route.fulfill({ status: 404 }));
  await page.goto(`${integrationsURL}${path}?server-info&preferences`, { waitUntil: 'commit' });
  await expect(page.getByTestId('code-document-snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  // A local Calendar action opens only the chooser. No capture starts on mount.
  await page.evaluate(
    async ({ moduleUrl, workspaceId, documentId }) => {
      const { requestMeetingStart } = await import(moduleUrl);

      requestMeetingStart({ workspaceId, documentId, userId: 'fixture' });
    },
    { moduleUrl: '/src/application/integrations/meeting-start.ts', workspaceId: path.split('/')[2], documentId: path.split('/')[3] }
  );

  await page.getByTestId('editor-content').locator('.text-element').last().click();
  await page.keyboard.type('/meeting');
  await page.getByTestId('slash-menu-aiMeetingNote').click();
  const block = page.locator('.ai-meeting-block');

  await expect(block.getByRole('button', { name: 'Microphone only' })).toBeVisible();
  await expect(block.getByRole('button', { name: 'Meeting tab and microphone' })).toBeVisible();
  const start = block.getByRole('button', { name: 'Start transcribing' });

  await block.getByRole('button', { name: 'Microphone only' }).press('Escape');
  await expect(start).toBeFocused();
  await expect(start).toHaveAttribute('aria-expanded','false');
  await start.press('Enter');
  await block.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(start).toBeFocused();
  await expect(block.getByRole('button', { name: 'Notes', exact:true })).toHaveAttribute('aria-pressed','true');
});

test('saved meeting summary actions explain that AI meeting notes are unavailable', async ({ page, integrationsURL }) => {
  await mockServerInfo(page, { enable_meeting: false });
  const seed = {
    type: 'ai_meeting',
    data: { title: 'Saved meeting' },
    children: [{
      type: 'ai_meeting_summary',
      children: [{ type: 'paragraph', children: [{ type: 'text', children: [{ text: 'Saved summary' }] }] }],
    }],
  };

  await page.goto(`${integrationsURL}${path}?server-info&seed=${encodeURIComponent(JSON.stringify(seed))}`, { waitUntil: 'commit' });
  const regenerate = page.getByRole('button', { name: 'Regenerate', exact: true });

  await expect(regenerate).toBeDisabled();
  await regenerate.hover({ force: true });
  await expect(page.getByRole('tooltip')).toHaveText('AI meeting notes are unavailable. Contact your workspace administrator to enable AssemblyAI.');
});
