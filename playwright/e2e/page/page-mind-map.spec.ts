import { expect, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { waitForDocumentTextOnServer } from '../../support/duplicate-test-helpers';
import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { mockServerInfoPreservingCapabilities } from '../../support/server-info-helpers';
import { generateRandomEmail, TestConfig } from '../../support/test-config';

import type { Artifact, PresentationSession, SourceEnvelope } from '../../../src/components/presentation/server-contract';
import type { MindMap } from '../../../src/components/presentation/types';

test.use({ channel: 'chromium' });

test('Present opens each page’s mind map and regenerates once after a synced edit', async ({ page, request }) => {
  const maps = new Map<string, { pageId: string; artifact: Partial<Artifact<MindMap>> }>();
  const sources = new Map<string, SourceEnvelope>();
  const generations: string[] = [];
  let session: PresentationSession | undefined;

  // The documents, sidebar navigation, Slate edits and persistence are real. Supply deterministic
  // presentation responses so the test can observe every generation without calling an AI model.
  await page.route('**/api/presentation/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });
    if (path.endsWith('/status')) return reply({
      plan: 'paid', remainingSlides: 30, themes: [], usage: {}, aiResponses: { metered: false },
    });
    if (path.endsWith('/styles')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/session')) {
      if (req.method() === 'PUT') session = req.postDataJSON().session;
      return reply(session ? { revision: 1, payload: session } : null);
    }
    if (path.endsWith('/sources')) {
      const { pageId } = req.postDataJSON().sources[0];
      const editor = page.locator('#editor-' + pageId);
      const body = await editor.locator('[data-block-type="paragraph"]').first().innerText();
      const revision = pageId + '-' + body.trim();
      const source: SourceEnvelope = {
        schemaVersion: 1, title: 'Page', revision,
        sources: [{ pageId, kind: 'document', title: 'Page', original: null, revision }],
        blocks: [{ id: 'body', pageId, kind: 'paragraph', text: body.trim(), children: [], sourceIds: [], semantic: null }],
        assets: [], databaseViews: [], references: {}, coverage: [], dependencyRevisions: [{ kind: 'page', id: pageId, revision }],
      };
      sources.set(pageId, source);
      return reply(source);
    }
    if (path.endsWith('/map')) {
      const items = [...maps.values()].filter(({ pageId }) => pageId === url.searchParams.get('pageId'));
      return reply({ items: items.map(({ artifact }) => artifact), nextCursor: null });
    }
    if (path.endsWith('/reusable')) return reply(null);
    if (path.endsWith('/generate')) {
      const body = req.postDataJSON();
      expect(body.task).toBe('mindmap');
      const { pageId, expectedRevision } = body.sources[0];
      const source = sources.get(pageId)!;
      expect(expectedRevision).toBe(source.sources[0].revision);
      generations.push(pageId);
      const id = 'map-' + generations.length;
      maps.set(id, { pageId, artifact: {
        id, version: 1, origin: 'ai', options: body.options, createdAt: new Date().toISOString(),
        sourceRevision: source.revision, mapContentRevisions: source.dependencyRevisions,
        mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
        content: { nodes: [{ id: 'root', parentId: null, label: source.blocks[0].text, summary: '', sourceIds: [] }], warnings: [] },
      } });
      return reply({ id: 'job-' + id, state: 'succeeded', kind: 'mindmap', artifactId: id, resultVersion: 1 });
    }
    const id = path.split('/').pop()!;
    if (path.includes('/artifacts/') && maps.has(id)) return reply(maps.get(id)!.artifact);
    throw new Error('Unexpected presentation request ' + path);
  });

  // The Present AI mind map menu is available on hosted workspaces with AI enabled.
  await mockServerInfoPreservingCapabilities(page, { self_hosted: false, ai_enabled: true });
  await signInAndWaitForApp(page, request, generateRandomEmail());
  async function write(pageId: string, text: string) {
    const paragraph = page.locator('#editor-' + pageId).locator('[data-block-type="paragraph"]').first();
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type(text);
    await expect(paragraph).toContainText(text);
    await waitForDocumentTextOnServer(page, TestConfig.apiUrl, pageId, text);
  }
  async function openMap(label: string) {
    await page.getByTestId('present-button').click();
    await page.getByRole('menuitem', { name: 'Present AI mind map' }).click();
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close enlarged mind map' }).click();
  }

  const roadmap = await createDocumentPageAndNavigate(page, 30_000);
  const roadmapUrl = page.url();
  await write(roadmap, 'June launch');
  await openMap('June launch');
  const interviews = await createDocumentPageAndNavigate(page, 30_000);
  const interviewsUrl = page.url();
  await write(interviews, 'Customer interviews');
  await openMap('Customer interviews');
  await page.goto(roadmapUrl);
  await openMap('June launch');
  expect(generations).toEqual([roadmap, interviews]);
  await write(roadmap, ' moved to September');
  await openMap('June launch moved to September');
  await page.goto(interviewsUrl);
  await openMap('Customer interviews');
  await page.goto(roadmapUrl);
  await openMap('June launch moved to September');
  expect(generations).toEqual([roadmap, interviews, roadmap]);
});
