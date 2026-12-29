import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { mockResizeObserver } from '@/__mocks__/resizeObserver';
import { setActiveRowPage } from '@/application/row-document/row-page-state';
import { CoverType, type ViewCover } from '@/application/types';

// Compile the real lazy chunks before timed interactions; cold coverage transforms
// otherwise consume the first test's UI deadline on CI.
import '../DocumentPresenter';
import '../PresentationDialog';
import PresentationStudio from '../PresentationStudio';
import PresentEntry from '../PresentEntry';
import { serverOptions, sourceToSnapshot } from '../server-adapter';

import { cellId } from './fixtures/database-source';
import { blockCitation, editedPageSource, mediaCitation } from './fixtures/edited-page-source';

import type { Artifact, SourceEnvelope, StoredSession } from '../server-contract';
import type { MindMap } from '../types';

mockResizeObserver();

const mockLoadView = jest.fn(async () => ({}));
const mockLoadRowDocument = jest.fn(async () => ({}));
const mockUpgrade = jest.fn();
const mockRequest = jest.fn();
let mockUserId = 'user';
let mockSavedMap: Artifact<MindMap> | undefined;
let mockSession: StoredSession | null = null;
// The page as the server reads it now, for a test that needs more than the default document.
let mockPage: SourceEnvelope | undefined;

function mockSource(pageId = 'document'): SourceEnvelope {
  return {
    schemaVersion: 1, revision: `server-envelope-${pageId}`, title: 'Live document',
    sources: [{ pageId, title: 'Live document', kind: 'document', revision: `native-${pageId}`, original: {} }],
    blocks: [
      { id: 'heading-live', pageId, kind: 'heading', text: 'Real page heading', sourceIds: ['canonical:heading'], children: [], semantic: { level: 1 } },
      { id: 'body-live', pageId, kind: 'paragraph', text: 'Actual source content', sourceIds: ['canonical:body'], children: [], semantic: {} },
    ], databaseViews: [], assets: [], dependencyRevisions: [], coverage: [],
    references: Object.fromEntries([['canonical:page', null], ['canonical:heading', 'heading-live'], ['canonical:body', 'body-live']].map(([id, blockId]) => [id!, {
      location: { kind: 'document', pageId, revision: `native-${pageId}`, blockId, propertyId: null }, evidenceKind: 'original', numeric: null,
    }])),
  };
}

function savedMap(map: MindMap, sourceRevision = 'server-envelope-document') {
  mockSavedMap = { id: 'saved-map', workspaceId: 'workspace', version: 2, content: map, sourceRevision,
    origin: 'imported', resultHash: 'validated-map-hash', generationJobId: null, createdAt: '2026-10-28T00:00:00Z',
    mapStyle: { structure: 'right-facing', branchLine: 'rounded' }, promptBundleVersion: null, compiledPromptChecksum: null, providerModel: null };
  mockSession = { workspaceId: 'workspace', actorId: 'user', revision: 1, updatedAt: '2026-10-28T00:00:00Z', payload: {
    artifact: null, narrative: { id: 'saved-map', version: 2 }, style: null, options: serverOptions(), mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
  } };
}

function mockWire(config: { url: string; method?: string; data?: { sources?: Array<{ pageId: string }>; session?: StoredSession['payload'] } }) {
  let data: unknown;

  if (config.url.endsWith('/sources')) data = mockPage ?? mockSource(config.data?.sources?.[0].pageId ?? 'document');
  else if (config.url.endsWith('/status')) data = { schemaVersion: 1, promptBundleVersion: 'bundle', plan: 'free',
    usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 }, remainingSlides: 12, themes: [], slideSchemas: [1, 2], maxSlides: 100,
    aiResponses: { metered: true, accountingReady: true, committed: 0, reserved: 0, limit: 30, remaining: 30 } };
  else if (config.url.endsWith('/session')) data = config.method === 'PUT'
    ? { workspaceId: 'workspace', actorId: mockUserId, revision: (mockSession?.revision ?? 0) + 1, payload: config.data?.session, updatedAt: '2026-10-28T00:00:00Z' } : mockSession;
  else if (config.url.endsWith('/map')) data = { items: mockSavedMap ? [mockSavedMap] : [], nextCursor: null };
  else if (config.url.endsWith('/decks') || config.url.endsWith('/styles')) data = { items: [], nextCursor: null };
  else if (config.url.endsWith('/artifacts/saved-map')) data = mockSavedMap;
  else if (config.url.endsWith('/reusable')) data = null;
  else if (config.url.endsWith('/slides/assess')) data = { sourceRevision: 'server-envelope-document', promptBundleVersion: 'bundle', coverage: [],
    assessment: { condition: 'concise', rationale: 'Source evidence', recommendations: [{ layout: 'summary', reason: 'Summary' }], question: null, recommendedSlideCount: 4, similarTemplate: false, templateReason: '' } };
  else throw new Error(`Unexpected presentation request ${config.method ?? 'GET'} ${config.url}`);
  return Promise.resolve({ status: 200, data: { code: 0, data, message: 'OK' }, headers: {} });
}

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 0, userId: mockUserId }),
  isTokenSessionCurrent: (session: { userId: string }) => session.userId === mockUserId,
}));
const mockToView = jest.fn(async () => undefined);
let mockCover: ViewCover | undefined;
const mockPermissions = { canRead: true, canWrite: true, hasLoadedViewActionPermissions: true };
let mockWorkspaceRole: string | undefined = 'Member';
let mockAIEnabled = true;
const mockPermissionHook = jest.fn((..._args: unknown[]) => mockPermissions);
const mockContent = {
  type: 'page',
  children: [
    {
      type: 'heading',
      blockId: 'heading-live',
      data: { level: 1 },
      children: [{ type: 'text', children: [{ text: 'Real page heading' }] }],
    },
    {
      type: 'paragraph',
      blockId: 'body-live',
      children: [{ type: 'text', children: [{ text: 'Actual source content' }] }],
    },
  ],
};

jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => mockAIEnabled,
  useAppView: (id: string) => ({
    view_id: id,
    name: 'Live document',
    extra: { cover: id === 'document' ? mockCover : undefined },
  }),
  useCurrentWorkspaceId: () => 'workspace',
  useCurrentWorkspaceIdOptional: () => 'workspace',
  useEventEmitterOptional: () => undefined,
  useAppOperations: () => ({ loadView: mockLoadView, loadRowDocument: mockLoadRowDocument, toView: mockToView }),
  useUserWorkspaceInfoOptional: () => ({ selectedWorkspace: { role: mockWorkspaceRole } }),
}));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUserOptional: () => ({ uid: mockUserId }),
  useAuthenticatedUserIdOptional: () => mockUserId,
}));
jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: (...args: unknown[]) => mockPermissionHook(...args),
}));
jest.mock('../usePresentationAccess', () => ({
  usePresentationAccess: () => ({ isPro: false, canManageStyles: false, onUpgrade: mockUpgrade }),
}));
jest.mock('@/application/slate-yjs/utils/convert', () => ({ yDocToSlateContent: () => mockContent }));

function openPresentMenu() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Present' }), { key: 'Enter' });
}

async function presentMindMap() {
  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present AI mind map' }));
}

beforeAll(() => {
  global.structuredClone = <T,>(value: T) => JSON.parse(JSON.stringify(value));
});
beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  mockPermissions.canRead = true;
  mockPermissions.canWrite = true;
  mockWorkspaceRole = 'Member';
  mockAIEnabled = true;
  mockCover = undefined;
  setActiveRowPage(null);
  mockUserId = 'user';
  mockSession = null;
  mockSavedMap = undefined;
  mockPage = undefined;
  mockRequest.mockImplementation(mockWire);
});

it('hides AI presentation actions when server AI is disabled and keeps document presentation available', async () => {
  mockAIEnabled = false;
  render(<PresentEntry viewId='document' />);
  openPresentMenu();
  const documentItem = await screen.findByRole('menuitem', { name: 'Present document' });

  expect(screen.queryByRole('menuitem', { name: 'Present AI mind map' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Generate AI ppt' })).toBeNull();
  fireEvent.click(documentItem);
  expect(await screen.findByLabelText('Slide 1 of 2')).toBeTruthy();
  expect(mockRequest).not.toHaveBeenCalled();
});

it('hides the direct AI generation button when server AI is disabled', () => {
  mockAIEnabled = false;
  render(<PresentEntry viewId='document' slidesOnly />);
  expect(screen.queryByRole('button', { name: 'Generate AI ppt' })).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

it('updates AI menu visibility when the server capability changes', async () => {
  mockAIEnabled = false;
  const view = render(<PresentEntry viewId='document' />);

  openPresentMenu();
  await screen.findByRole('menuitem', { name: 'Present document' });
  expect(screen.queryByRole('menuitem', { name: 'Generate AI ppt' })).toBeNull();
  mockAIEnabled = true;
  view.rerender(<PresentEntry viewId='document' />);
  expect(screen.getByRole('menuitem', { name: 'Generate AI ppt' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Present AI mind map' })).toBeTruthy();
  expect(mockRequest).not.toHaveBeenCalled();
});

it('opens compact AI ppt settings on the authorized page and closes back to the page', async () => {
  render(<PresentEntry viewId='document' slidesOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await screen.findByRole('region', { name: 'Create presentation settings' }, { timeout: 5000 });
  expect(mockLoadView).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalledWith(expect.objectContaining({ url: '/api/presentation/workspace/sources' }));
  expect(mockRequest).not.toHaveBeenCalledWith(expect.objectContaining({ url: '/api/presentation/workspace/slides/assess' }));
  expect(screen.queryByLabelText('Test scenario')).toBeNull();
  expect(screen.queryByText('Q3 Product Review')).toBeNull();
  expect(screen.getByText('Live document')).toBeTruthy();
  expect(screen.queryByText('Number of slides')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Additional instructions' })).toBeTruthy();
  expect(mockUpgrade).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close generation settings' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Create presentation settings' })).toBeNull());
});

it('does not load source data after access is denied', async () => {
  mockPermissions.canRead = false;
  render(<PresentEntry viewId='document' slidesOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  expect(await screen.findByText('You no longer have access to this source page.')).toBeTruthy();
  expect(mockLoadView).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalled();
});

it('opens Present document from the page menu and exits directly back to the page', async () => {
  render(<PresentEntry viewId='document' />);
  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present document' }));
  expect(await screen.findByLabelText('Slide 1 of 2')).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: 'Page presentation tools' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Exit presentation' }));
  await waitFor(() => expect(screen.queryByLabelText('Slide 1 of 2')).toBeNull());
  expect(await screen.findByRole('button', { name: 'Present' })).toBeTruthy();
});

it.each([
  [{ metered: true, accountingReady: true, limit: 30, remaining: 0 }, /no AI responses left/, true],
  [{ metered: true, accountingReady: false, retryable: true }, /AI usage can't be checked/, false],
] as const)('offers no alternate generation when AI is unavailable (%j)', async (aiResponses, reason, upgrade) => {
  mockRequest.mockImplementation(async (config) => {
    const response = await mockWire(config);

    if (config.url.endsWith('/status')) Object.assign(response.data.data as object, { aiResponses });
    return response;
  });
  render(<PresentEntry viewId='document' />);
  await presentMindMap();
  const state = await screen.findByRole('region', { name: 'Mind map availability' });

  expect(screen.getAllByText(reason)).toHaveLength(1);
  expect(state.textContent).not.toMatch(/page[- ]structure/i);
  expect(!!screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBe(upgrade);
  expect(screen.queryByRole('button', { name: /generate|retry/i })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull();
  fireEvent.click(screen.getByText('Back to page'));
  await waitFor(() => expect(screen.queryByLabelText('Mind map availability')).toBeNull());
  expect(mockRequest.mock.calls.some(([config]) => /\/(generate|map\/structure)$/.test(config.url))).toBe(false);
});

it('opens Present AI mind map directly in the enlarged view and closes back to the page', async () => {
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'root', parentId: null, label: 'Saved topic', summary: '', sourceIds: ['canonical:page'] },
  ], warnings: [] });
  render(<PresentEntry viewId='document' />);
  await presentMindMap();
  const canvas = await screen.findByRole('region', { name: 'Interactive mind map' });

  expect(canvas.classList.contains('ps-map-expanded')).toBe(true);
  expect(screen.queryByRole('navigation', { name: 'Page presentation tools' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Generate with AI' })).toBeNull();
  fireEvent.keyDown(canvas, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull());
  await presentMindMap();
  fireEvent.click(await screen.findByRole('button', { name: 'Close enlarged mind map' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull());
  expect(screen.getByRole('button', { name: 'Present' })).toBeTruthy();
});

it('automatically restores a running mind map after pagehide only if its panel was open', async () => {
  const job = { id: 'running-map', kind: 'mindmap', state: 'running' };
  const jobs: string[] = [];

  mockRequest.mockImplementation((config) => {
    if (config.url.endsWith('/generate') || config.url.endsWith('/jobs/running-map')) {
      jobs.push(config.method ?? 'GET');
      return Promise.resolve({ status: 200, data: { code: 0, data: job }, headers: {} });
    }

    return mockWire(config);
  });
  const entry = render(<PresentEntry viewId='document' />);

  await presentMindMap();
  await waitFor(() => expect(jobs).toEqual(['POST']));
  fireEvent(window, new Event('pagehide'));
  entry.unmount();

  const restored = render(<PresentEntry viewId='document' />);

  await screen.findByRole('button', { name: 'Cancel' });
  expect(jobs).toContain('GET');
  fireEvent.click(screen.getByRole('button', { name: 'Back to page' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent(window, new Event('pagehide'));
  restored.unmount();

  // The running job is still available, but a deliberate close leaves the panel closed.
  render(<PresentEntry viewId='document' />);
  expect(screen.queryByRole('dialog')).toBeNull();
  await presentMindMap();
  await screen.findByRole('button', { name: 'Cancel' });
  expect(jobs.filter((method) => method !== 'GET')).toEqual(['POST']);
});

it('opens the server-saved mind map with canonical source numbers and native source navigation', async () => {
  savedMap({ schemaVersion: 1, warnings: [], nodes: [
    { id: 'root', parentId: null, label: 'Saved map', summary: '', sourceIds: ['canonical:page'] },
    { id: 'first', parentId: 'root', label: 'First topic', summary: 'First finding', sourceIds: ['canonical:heading', 'canonical:body'] },
    { id: 'second', parentId: 'root', label: 'Second topic', summary: 'Second finding', sourceIds: ['canonical:body'] },
  ] });
  render(<PresentEntry viewId='document' />);
  await presentMindMap();
  fireEvent.click(await screen.findByRole('button', { name: 'First topic' }));
  expect(screen.getByLabelText('Open source 3: Live document · Real page heading').textContent).toBe('3');
  fireEvent.click(screen.getByRole('button', { name: 'Second topic' }));
  const source = screen.getByLabelText('Open source 3: Live document · Real page heading');

  expect(source.textContent).toBe('3');
  fireEvent.click(source);
  expect(mockToView).toHaveBeenCalledWith('document', 'body-live');
  expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ url: '/api/presentation/workspace/artifacts/saved-map', params: { version: 2 } }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull());
});

it('restores each page’s map and generates once when its synced content changes', async () => {
  let roadmap = mockSource('roadmap');
  const interviews = mockSource('interviews');
  const maps = new Map<string, { pageId: string; artifact: Artifact<MindMap> }>();
  const generated: string[] = [];

  function recordMap(page: SourceEnvelope, id: string, label: string) {
    const content: MindMap = { schemaVersion: 1, warnings: [], nodes: [
      { id: 'root', parentId: null, label, summary: '', sourceIds: ['canonical:page'] },
    ] };
    const record = { ...mockSavedMap!, id, version: 1, origin: 'ai', options: serverOptions(),
      createdAt: new Date(1_800_000_000_000 + maps.size * 1_000).toISOString(), content, sourceRevision: page.revision };

    maps.set(id, { pageId: page.sources[0].pageId, artifact: record });
    return record;
  }

  savedMap({ schemaVersion: 1, nodes: [], warnings: [] });
  const first = recordMap(roadmap, 'map-roadmap', 'June launch');

  mockSession!.payload.narrative = { id: first.id, version: first.version };
  mockRequest.mockImplementation((config) => {
    const path = config.url as string;
    const reply = (data: unknown) => Promise.resolve({ status: 200, data: { code: 0, data }, headers: {} });
    const page = config.data?.sources?.[0].pageId === 'interviews' ? interviews : roadmap;

    if (path.endsWith('/sources')) return reply(page);
    if (path.endsWith('/map')) {
      const items = Array.from(maps.values()).filter(({ pageId }) => pageId === config.params?.pageId)
        .map(({ artifact }) => ({ id: artifact.id, version: artifact.version, origin: artifact.origin, createdAt: artifact.createdAt, kind: 'map' }));

      return reply({ items, nextCursor: null });
    }

    if (path.includes('/artifacts/')) return reply(maps.get(path.split('/').pop()!)!.artifact);
    if (path.endsWith('/generate')) {
      expect(config.data.task).toBe('mindmap');
      expect(config.data.sources).toEqual([{ pageId: page.sources[0].pageId, expectedRevision: page.sources[0].revision }]);
      generated.push(page.sources[0].pageId);
      const record = recordMap(page, 'generated-' + generated.length, page.blocks[1].text);

      return reply({ id: 'job-' + generated.length, state: 'succeeded', kind: 'mindmap', artifactId: record.id, resultVersion: 1 });
    }

    if (path.endsWith('/session') && config.method === 'PUT') {
      mockSession = { ...mockSession!, payload: config.data.session, revision: mockSession!.revision + 1 };
      return reply(mockSession);
    }

    return mockWire(config);
  });

  const open = async (pageId: string, label: string) => {
    const entry = render(<PresentEntry viewId={pageId} />);

    await presentMindMap();
    await screen.findByRole('button', { name: label }, { timeout: 3_000 });
    fireEvent.click(screen.getByRole('button', { name: 'Close enlarged mind map' }));
    entry.unmount();
  };

  interviews.blocks[1].text = 'Customer interviews';
  await open('roadmap', 'June launch');
  await open('interviews', 'Customer interviews');
  expect(generated).toEqual(['interviews']);
  await open('roadmap', 'June launch');
  roadmap = { ...roadmap, revision: 'edited-roadmap', sources: [{ ...roadmap.sources[0], revision: 'native-roadmap-2' }],
    blocks: [roadmap.blocks[0], { ...roadmap.blocks[1], text: 'September launch' }] };
  await open('roadmap', 'September launch');
  await open('interviews', 'Customer interviews');
  await open('roadmap', 'September launch');
  expect(generated).toEqual(['interviews', 'roadmap']);
});

it('opens slide settings from a mind map without the narrative notice', async () => {
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'root', parentId: null, label: 'Saved topic', summary: '', sourceIds: ['canonical:page'] },
  ], warnings: [] });
  render(
    <PresentationStudio
      workspaceId='workspace'
      userId='user'
      snapshot={sourceToSnapshot(mockSource())}
      initialMode='mindmap'
      canWrite
    />
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Create AI Slides from this mind map' }));
  expect((await screen.findByLabelText('Selected source')).textContent).toContain('Live document');
  expect(screen.getByRole('group', { name: 'Customize your design' })).toBeTruthy();
  expect(screen.queryByText(/Mind-map branches are included/)).toBeNull();
});

it('opens the sources of a map made before the page was edited where the page has them now', async () => {
  mockPage = editedPageSource;
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'older', parentId: null, label: 'Older map', summary: '', sourceIds: [cellId, blockCitation('body', 'earlier'), mediaCitation] },
  ], warnings: [] }, 'envelope-earlier');
  render(<PresentEntry viewId='page' />);
  await presentMindMap();
  fireEvent.click(await screen.findByRole('button', { name: 'Older map' }));
  // Each source is named by what the page has for it now: the row, the block and the image.
  expect(screen.getByLabelText('Open source 1: LLM Experiments · v4 Hard examples › Passing answers')).toBeTruthy();
  expect(screen.getByLabelText('Open source 3: Lab · Iteration process')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Open source 2: Lab · Iteration process'));
  expect(mockToView).toHaveBeenCalledWith('page', 'body');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull());
});

it('says that a source is gone when the page no longer has it, and never shows its ID', async () => {
  const removed = blockCitation('removed', 'earlier');

  mockPage = editedPageSource;
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'older', parentId: null, label: 'Older map', summary: '', sourceIds: [removed, 'canonical:other-page'] },
  ], warnings: [] }, 'envelope-earlier');
  render(<PresentEntry viewId='page' />);
  await presentMindMap();
  fireEvent.click(await screen.findByRole('button', { name: 'Older map' }));
  expect(screen.getByLabelText('Open source 2: Source unavailable')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Open source 1: Source unavailable'));
  const message = 'This source was not found in this page as it is now, so it cannot be opened from here.';

  expect(await screen.findByText(message)).toBeTruthy();
  expect(document.body.textContent).not.toContain(removed);
  expect(mockToView).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByText(message)).toBeNull());
  expect(await screen.findByRole('region', { name: 'Interactive mind map' })).toBeTruthy();
});

it('says on the page that a saved map is older, and passes each source on as the page has it now', async () => {
  const onSource = jest.fn();
  const page = sourceToSnapshot(editedPageSource);

  savedMap({ schemaVersion: 1, nodes: [
    { id: 'older', parentId: null, label: 'Older map', summary: '',
      sourceIds: [cellId, blockCitation('script', 'earlier', ':lines:1-9'), mediaCitation] },
  ], warnings: [] }, 'envelope-earlier');
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={page} initialMode='mindmap' canWrite onSource={onSource} />);
  expect(await screen.findByText(/^This map is not based on the page as it is now\./)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Older map' }));
  fireEvent.click(screen.getByLabelText(/^Open source 1:/));
  expect(onSource).toHaveBeenLastCalledWith(cellId, page);
  // The code block has other lines now, so its citation is the block.
  fireEvent.click(screen.getByLabelText(/^Open source 2:/));
  expect(onSource).toHaveBeenLastCalledWith(blockCitation('script'), page);
  fireEvent.click(screen.getByLabelText(/^Open source 3:/));
  expect(onSource).toHaveBeenLastCalledWith(mediaCitation, page);
  expect(onSource).toHaveBeenCalledTimes(3);
});

it('shows the notes and summaries of a saved map with names where the model wrote citation IDs', async () => {
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'older', parentId: null, label: 'Older map', summary: `Rows such as ${cellId}.`, sourceIds: [cellId] },
  ], warnings: [`Figures are examples (see ${blockCitation('body', 'earlier')} and ${blockCitation('removed', 'earlier')}).`] }, 'envelope-earlier');
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={sourceToSnapshot(editedPageSource)} initialMode='mindmap' canWrite />);
  expect(await screen.findByText('Figures are examples (see “Iteration process” and [source unavailable]).')).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Older map' }));
  expect(screen.getByText('Rows such as “v4 Hard examples › Passing answers”.')).toBeTruthy();
  expect(document.body.textContent).not.toContain(':rev:');
  expect(document.body.textContent).not.toContain(cellId);
});

it('navigates an imported map only through its server-validated canonical reference', async () => {
  savedMap({ schemaVersion: 1, nodes: [
    { id: 'article', parentId: null, label: 'Imported AI article', summary: '', sourceIds: ['canonical:body'] },
  ], warnings: [] });
  render(<PresentEntry viewId='document' />);
  await presentMindMap();
  fireEvent.click(await screen.findByRole('button', { name: 'Imported AI article' }));
  fireEvent.click(screen.getByLabelText('Open source 1: Live document · Real page heading'));
  expect(mockToView).toHaveBeenCalledWith('document', 'body-live');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Interactive mind map' })).toBeNull());
});

it('includes the source page cover on the title slide even when permissions come from another view', async () => {
  mockCover = { type: CoverType.BuildInImage, value: '3', offset: 0.6 };
  render(<PresentEntry viewId='document' permissionViewId='permission-view' />);
  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present document' }));
  const slide = await screen.findByLabelText('Slide 1 of 2');
  const image = slide.querySelector('.ps-doc-cover img') as HTMLImageElement;

  expect(image.getAttribute('src')).toBe('/covers/m_cover_image_3.png');
  expect(image.style.objectPosition).toBe('50% 80%');
  // Measuring the title must not cause a duplicate authenticated image load.
  expect(document.querySelectorAll('.ps-doc-measure img')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
  expect(screen.getByLabelText('Slide 2 of 2').querySelector('.ps-doc-cover')).toBeNull();
});

it('keeps an open presentation when an outline refresh rebuilds an unchanged cover', async () => {
  mockCover = { type: CoverType.BuildInImage, value: '3', offset: 0.6 };
  const { rerender } = render(<PresentEntry viewId='document' permissionViewId='permission-view' />);

  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present document' }));
  await screen.findByLabelText('Slide 1 of 2');
  fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
  await screen.findByLabelText('Slide 2 of 2');
  const loads = mockLoadView.mock.calls.length;

  // A refreshed outline carries an equal cover in a new object.
  mockCover = { ...mockCover };
  rerender(<PresentEntry viewId='document' permissionViewId='permission-view' />);
  await act(async () => { await Promise.resolve(); });

  expect(mockLoadView).toHaveBeenCalledTimes(loads);
  expect(screen.getByLabelText('Slide 2 of 2')).toBeTruthy();
});

it('prepares a properties-only row and assesses its server revision without creating a client document', async () => {
  mockPage = mockSource('row-document');
  mockPage.sources[0].kind = 'row';
  mockPage.blocks = [{
    id: 'properties:row-document', pageId: 'row-document', kind: 'row_properties', text: '',
    children: [], sourceIds: ['property:row-document:budget'],
    semantic: [{ fieldId: 'budget', name: 'Budget', sourceId: 'property:row-document:budget', value: { type: 'number', value: 0, unit: '' } }],
  }];
  mockRequest.mockImplementation((config) => {
    if (config.url.endsWith('/slides/assess')) return new Promise(() => undefined);
    return mockWire(config);
  });
  setActiveRowPage({
    rowId: 'row',
    documentId: 'row-document',
    title: 'Live project',
    hasDocument: false,
    source: null,
    getProperties: () => [{ id: 'property:budget', name: 'Budget', type: 'Number', value: null }],
  });
  render(<PresentEntry viewId='row-document' permissionViewId='database-view' isRow slidesOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await screen.findByRole('region', { name: 'Create presentation settings' });
  expect(mockPermissionHook).toHaveBeenLastCalledWith(
    expect.objectContaining({ view_id: 'database-view' }),
    true,
    'database-view'
  );
  expect(screen.getByLabelText<HTMLInputElement>('Include database properties').checked).toBe(true);
  const generate = screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' });

  await waitFor(() => expect(generate.disabled).toBe(false));
  fireEvent.click(generate);
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({
    url: expect.stringMatching(/\/slides\/assess$/),
    data: expect.objectContaining({
      sources: [{ pageId: 'row-document', expectedRevision: 'native-row-document' }],
      options: expect.objectContaining({ includeProperties: true }),
    }),
  })));
  expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({
    url: expect.stringMatching(/\/sources$/),
    data: expect.objectContaining({
      sources: [{ pageId: 'row-document' }],
      options: expect.objectContaining({ includeProperties: true }),
    }),
  }));
  expect(mockLoadView).not.toHaveBeenCalled();
  expect(mockLoadRowDocument).not.toHaveBeenCalled();
});

it('retains viewer presentation access while disabling source-based generation', async () => {
  mockPermissions.canWrite = false;
  render(<PresentEntry viewId='document' slidesOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await screen.findByRole('region', { name: 'Create presentation settings' });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Close generation settings' }));
  render(<PresentEntry viewId='document' />);
  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present document' }));
  expect(await screen.findByLabelText('Slide 1 of 2')).toBeTruthy();
});


it('presents an empty row locally with typed missing properties and never creates a document', async () => {
  setActiveRowPage({ rowId: 'row', documentId: 'row-document', title: 'Live project', hasDocument: false, source: null,
    getProperties: () => [{ id: 'property:budget', name: 'Budget', type: 'Number', value: null }] });
  render(<PresentEntry viewId='row-document' permissionViewId='database-view' isRow />);
  openPresentMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present document' }));
  expect(await screen.findByRole('heading', { name: 'Live project' })).toBeTruthy();
  expect(screen.getAllByText('Not provided').length).toBeGreaterThan(0);
  expect(mockLoadView).not.toHaveBeenCalled();
  expect(mockLoadRowDocument).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalled();
});


it('cancels old-actor source reads and never renders their late content after identity changes', async () => {
  let finishOld: ((value: unknown) => void) | undefined;
  let oldSignal: AbortSignal | undefined;
  let firstSource = true;

  mockRequest.mockImplementation((config) => {
    if (config.url.endsWith('/sources')) {
      if (firstSource) {
        firstSource = false;
        oldSignal = config.signal;
        return new Promise((resolve) => { finishOld = resolve; });
      }

      return Promise.resolve({ status: 200, data: { code: 0, data: { ...mockSource(), title: 'New actor source' } }, headers: {} });
    }

    return mockWire(config);
  });
  const rendered = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  await waitFor(() => expect(finishOld).toBeDefined());
  mockUserId = 'new-user';
  rendered.rerender(<PresentEntry viewId='document' slidesOnly />);
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  expect(await screen.findByText('New actor source')).toBeTruthy();
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { finishOld?.({ status: 200, data: { code: 0, data: { ...mockSource(), title: 'Old private actor content' } }, headers: {} }); });
  expect(screen.queryByText('Old private actor content')).toBeNull();
});

beforeAll(() => { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '00000000-0000-4000-8000-000000000001' }); });

describe('AI options without permission', () => {
  async function openMenu() {
    render(<PresentEntry viewId='document' />);
    openPresentMenu();
    return screen.findByRole('menuitem', { name: 'Present AI mind map' });
  }

  it('keeps AI rows visible but unavailable for a page the user cannot edit, and explains why', async () => {
    mockPermissions.canWrite = false;
    const mindMap = await openMenu();
    const slides = screen.getByRole('menuitem', { name: 'Generate AI ppt' });

    expect(mindMap.getAttribute('aria-disabled')).toBe('true');
    expect(slides.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: 'Present document' }).getAttribute('aria-disabled')).toBeNull();
    fireEvent.focus(mindMap);
    expect((await screen.findAllByText(/You need edit access to this page/)).length).toBeGreaterThan(0);
    fireEvent.click(mindMap);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('tells a workspace guest with edit access that AI needs membership', async () => {
    mockWorkspaceRole = 'Guest';
    const mindMap = await openMenu();

    expect(mindMap.getAttribute('aria-disabled')).toBe('true');
    fireEvent.focus(mindMap);
    expect((await screen.findAllByText(/Guests can’t use AI mind maps or slides/)).length).toBeGreaterThan(0);
  });
});
