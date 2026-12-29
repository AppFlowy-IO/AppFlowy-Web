import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';

import { mockResizeObserver } from '@/__mocks__/resizeObserver';
import { setActiveRowPage } from '@/application/row-document/row-page-state';
import { CoverType, type ViewCover } from '@/application/types';

// Compile lazy chunks before the first interaction's coverage deadline.
import '../DocumentPresenter';
import '../PresentationDialog';
import PresentationStudio from '../PresentationStudio';
import PresentEntry from '../PresentEntry';
import { artifactToDeck } from '../server-adapter';
import { AUTOMATIC_STYLE } from '../automatic-style';

import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { Artifact, ServerSlidePlan, SourceEnvelope, Theme } from '../server-contract';
import type { DeckScene } from '../server-scene';
import type { PageSnapshot } from '../types';

mockResizeObserver();

const mockRequest = jest.fn();
const mockLoadView = jest.fn(async () => ({}));
// Operations may change identity while background database rows load.
const mockOperations = { loadView: mockLoadView, loadRowDocument: jest.fn(), toView: jest.fn(async () => undefined) };
const mockAccess = jest.fn((_enabled?: boolean) => ({ isPro: false, canManageStyles: false, onUpgrade: jest.fn() }));
let mockName = 'Live document';
let mockCover: ViewCover | undefined;
const mockTheme = AUTOMATIC_STYLE as Theme;
const mockContent = {
  type: 'page',
  children: [
    {
      type: 'heading',
      blockId: 'heading-live',
      data: { level: 1 },
      children: [{ type: 'text', children: [{ text: 'Real page heading' }] }],
    },
  ],
};

function mockSource(pageId: string): SourceEnvelope {
  return {
    schemaVersion: 1,
    revision: `server-envelope-${pageId}`,
    title: 'Live document',
    sources: [{ pageId, title: 'Live document', kind: 'document', revision: `native-${pageId}`, original: {} }],
    blocks: [
      {
        id: 'heading-live',
        pageId,
        kind: 'heading',
        text: 'Real page heading',
        sourceIds: ['canonical:heading'],
        children: [],
        semantic: { level: 1 },
      },
    ],
    databaseViews: [],
    assets: [],
    dependencyRevisions: [],
    coverage: [],
    references: {},
  };
}

const mockJob = (state: string) => ({
  id: 'job',
  state,
  kind: 'slides',
  sourceRevision: 'server-envelope-document',
  artifactId: null,
  resultVersion: null,
  committedUnits: 0,
  errorReason: null,
});

function mockWire(config: { url: string; method?: string; data?: { sources?: Array<{ pageId: string }> } }) {
  const method = config.method ?? 'GET';
  let data: unknown;

  if (config.url.endsWith('/sources')) data = mockSource(config.data?.sources?.[0].pageId ?? 'document');
  else if (config.url.endsWith('/status'))
    data = {
      schemaVersion: 1,
      promptBundleVersion: 'bundle',
      plan: 'free',
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
      remainingSlides: 12,
      themes: [],
      slideSchemas: [1, 2],
      maxSlides: 100,
      aiResponses: { metered: true, accountingReady: true, committed: 0, reserved: 0, limit: 30, remaining: 30 },
    };
  else if (config.url.endsWith('/session'))
    data =
      method === 'PUT'
        ? { workspaceId: 'workspace', actorId: 'user', revision: 1, payload: {}, updatedAt: '2026-10-28T00:00:00Z' }
        : null;
  else if (config.url.endsWith('/decks') || config.url.endsWith('/styles') || config.url.endsWith('/map')) data = { items: [], nextCursor: null };
  else if (config.url.endsWith('/reusable')) data = null;
  else if (config.url.endsWith('/slides/assess'))
    data = {
      sourceRevision: 'server-envelope-document',
      promptBundleVersion: 'bundle',
      coverage: [],
      assessment: {
        condition: 'concise',
        rationale: 'Source evidence',
        recommendations: [{ layout: 'summary', reason: 'Summary' }],
        question: null,
        recommendedSlideCount: 4,
        similarTemplate: false,
        templateReason: '',
      },
    };
  // The generation keeps running; only a cancellation ends it.
  else if (config.url.endsWith('/generate')) data = mockJob('running');
  else if (config.url.endsWith('/jobs/job')) data = mockJob(method === 'DELETE' ? 'canceled' : 'running');
  else throw new Error(`Unexpected presentation request ${method} ${config.url}`);
  return Promise.resolve({ status: 200, data: { code: 0, data, message: 'OK' }, headers: {} });
}

const requests = (method: string, path: string) =>
  mockRequest.mock.calls.filter(
    ([config]: [{ url: string; method?: string }]) => (config.method ?? 'GET') === method && config.url.endsWith(path)
  ).length;

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => 'user',
  isTokenSessionCurrent: () => true,
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => true,
  useAppView: (id: string) => ({ view_id: id, name: mockName, extra: { cover: mockCover } }),
  useCurrentWorkspaceId: () => 'workspace',
  useCurrentWorkspaceIdOptional: () => 'workspace',
  useEventEmitterOptional: () => undefined,
  useAppOperations: () => mockOperations,
  useUserWorkspaceInfoOptional: () => undefined,
}));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'user',
  useCurrentUserOptional: () => ({ uid: 'user' }),
}));
const allowed = { canRead: true, canWrite: true, hasLoadedViewActionPermissions: true };
let mockPermissions = allowed;

jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: () => mockPermissions,
}));
jest.mock('../usePresentationAccess', () => ({ usePresentationAccess: (enabled?: boolean) => mockAccess(enabled) }));
jest.mock('@/application/slate-yjs/utils/convert', () => ({ yDocToSlateContent: () => mockContent }));

function presentDocument() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Present', exact: true }), { key: 'Enter' });
  return screen.findByRole('menuitem', { name: 'Present document' }).then((item) => fireEvent.click(item));
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function expectAccessWithoutStatus() {
  expect(mockAccess).toHaveBeenCalled();
  expect(mockAccess.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
}

beforeAll(() => {
  global.structuredClone = (value) => JSON.parse(JSON.stringify(value));
  // jsdom has no randomUUID; generation needs one for its request identity.
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true,
    value: () => '00000000-0000-4000-8000-000000000001',
  });
});
beforeEach(async () => {
  await i18next.changeLanguage('en');
  jest.clearAllMocks();
  mockPermissions = allowed;
  mockOperations.loadView = mockLoadView;
  mockName = 'Live document';
  mockCover = undefined;
  setActiveRowPage(null);
  mockRequest.mockImplementation(mockWire);
});

test('a rename keeps an open AI Slides studio and its running generation', async () => {
  const { rerender, unmount } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  const setup = await screen.findByRole('region', { name: 'Create presentation settings' }, { timeout: 5000 });
  const generate = await screen.findByRole('button', { name: 'Generate presentation' });

  await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(generate);
  await waitFor(() => expect(requests('POST', '/generate')).toBe(1));
  const reads = { sources: requests('POST', '/sources'), status: requests('GET', '/status') };

  // An outline rename, a cover change and RightMenu's row-title prop all reach the dialog together.
  mockName = 'Renamed document';
  mockCover = { type: CoverType.BuildInImage, value: '3', offset: 0.6 };
  rerender(<PresentEntry viewId='document' title='Renamed row' slidesOnly />);
  await flush();

  expect(screen.getByRole('region', { name: 'Create presentation settings' })).toBe(setup);
  expect(generate.getAttribute('aria-busy')).toBe('true');
  expect((generate as HTMLButtonElement).disabled).toBe(true);
  expect(requests('DELETE', '/jobs/job')).toBe(0);
  expect(requests('POST', '/sources')).toBe(reads.sources);
  expect(requests('GET', '/status')).toBe(reads.status);
  expectAccessWithoutStatus();
  unmount();
});

test('AI Slides prepares and analyzes sources only after Generate, then submits that same source once', async () => {
  let finishSource!: () => void;
  let finishAssessment!: () => void;

  mockRequest.mockImplementation((config) => {
    if (config.url.endsWith('/sources')) return new Promise((resolve) => {
      finishSource = () => resolve(mockWire(config));
    });
    if (config.url.endsWith('/slides/assess')) return new Promise((resolve) => {
      finishAssessment = () => resolve(mockWire(config));
    });
    return mockWire(config);
  });
  const { unmount } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await screen.findByRole('region', { name: 'Create presentation settings' });
  const generate = screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' });

  await waitFor(() => expect(generate.disabled).toBe(false));
  expect(requests('POST', '/sources')).toBe(0);
  expect(requests('POST', '/slides/assess')).toBe(0);
  fireEvent.change(screen.getByRole('textbox', { name: 'Additional instructions' }), { target: { value: 'Use 4 slides and a navy background' } });
  await flush();
  expect(requests('POST', '/sources')).toBe(0);
  expect(requests('POST', '/slides/assess')).toBe(0);

  fireEvent.click(generate);
  await waitFor(() => expect(requests('POST', '/sources')).toBe(1));
  expect(screen.getByText('Reading your sources…')).toBeTruthy();
  expect(generate.disabled).toBe(true);
  expect(requests('POST', '/slides/assess')).toBe(0);
  await act(async () => finishSource());
  await waitFor(() => expect(requests('POST', '/slides/assess')).toBe(1));
  expect(screen.getByText('Analyzing your sources…')).toBeTruthy();
  expect(requests('POST', '/generate')).toBe(0);
  await act(async () => finishAssessment());
  await waitFor(() => expect(requests('POST', '/generate')).toBe(1));
  expect((await screen.findByText('Writing your slides…')).closest('footer')).not.toBeNull();
  expect(requests('POST', '/sources')).toBe(1);
  expect(requests('POST', '/slides/assess')).toBe(1);
  const submitted = mockRequest.mock.calls.find(([config]) => config.url.endsWith('/generate'))![0].data;

  expect(submitted.options).toMatchObject({ allowWebSearch: false, instructions: 'Use 4 slides and a navy background', slideCountMode: 'auto', slideCount: null });
  expect(submitted.sources).toEqual([{ pageId: 'document', expectedRevision: 'native-document' }]);
  unmount();
});

test('zero allowance offers an upgrade and keeps the saved presentation readable without AI work', async () => {
    const artifact: Artifact<ServerSlidePlan> = {
      id: 'saved-deck', workspaceId: 'workspace', version: 1,
      content: {
        schemaVersion: 1, title: 'Saved presentation',
        slides: [{ id: 'slide', title: 'Saved slide', message: '', points: [], layout: 'title', sourceIds: [], notes: '', warnings: [] }],
      },
      resultHash: 'saved-hash', sourceRevision: 'server-envelope-document', generationJobId: 'job',
      origin: 'ai', createdAt: '2026-11-03T00:00:00Z',
      mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
      promptBundleVersion: 'bundle', compiledPromptChecksum: null, providerModel: null,
    };
    const scene: DeckScene = {
      schemaVersion: 1, width: 1280, height: 720, title: artifact.content.title,
      style: { id: '00000000-0000-0000-0000-000000000000', version: 1 },
      theme: mockTheme, warnings: [],
      slides: [{ id: 'slide', layout: 'title', background: 'FFFFFF', notes: '', sourceIds: [], warnings: [], elements: [] }],
    };
    const placeholder: PageSnapshot = {
      pageId: 'document', title: 'Live document', kind: 'document', revision: '', blocks: [], properties: [], warnings: [],
    };
    const initialDeck = artifactToDeck(artifact, scene);
    const reply = (data: unknown) => Promise.resolve({ status: 200, data: { code: 0, data, message: 'OK' }, headers: {} });

    mockRequest.mockImplementation(async (config) => {
      if (config.url.endsWith('/status')) {
        const response = await mockWire(config);

        return { ...response, data: { ...response.data, data: { ...response.data.data as object, remainingSlides: 0, maxSlides: 0 } } };
      }

      if (config.url.endsWith('/artifacts/saved-deck')) return reply(artifact);
      if (config.url.endsWith('/scene')) return reply(scene);
      return mockWire(config);
    });
    render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={placeholder} canWrite initialDeck={initialDeck} />);

    await screen.findByRole('heading', { name: 'Saved presentation' });
    await waitFor(() => expect(requests('GET', '/status')).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate', exact: true }));
    await screen.findByRole('region', { name: 'Create presentation settings' });
    expect(screen.getByRole('button', { name: 'Upgrade workspace' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Find saved presentation' })).toBeNull();
    expect(screen.queryByText('No saved presentation matches these settings.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to presentation' }));
    await screen.findByRole('heading', { name: 'Saved presentation' });
    expect(requests('POST', '/sources')).toBe(0);
    expect(requests('POST', '/reusable')).toBe(0);
    expect(requests('POST', '/slides/assess')).toBe(0);
    expect(requests('POST', '/generate')).toBe(0);
});

test('a permission re-check keeps the open AI Slides studio and its source analysis', async () => {
  // Analysis is debounced after source preparation; a busy test runner can need more than a second.
  const generateEnabled = () =>
    waitFor(
      () =>
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' }).disabled).toBe(false),
      { timeout: 5000 }
    );
  const { rerender } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  const setup = await screen.findByRole('region', { name: 'Create presentation settings' }, { timeout: 5000 });

  await generateEnabled();
  const calls = mockRequest.mock.calls.length;

  // An access notification drops the page's permission until the server answers again.
  mockPermissions = { canRead: false, canWrite: false, hasLoadedViewActionPermissions: false };
  rerender(<PresentEntry viewId='document' slidesOnly />);
  await flush();
  expect(screen.getByRole('region', { name: 'Create presentation settings' })).toBe(setup);
  expect(screen.queryByText('Loading presentation…')).toBeNull();

  mockPermissions = allowed;
  rerender(<PresentEntry viewId='document' slidesOnly />);
  await flush();

  expect(screen.getByRole('region', { name: 'Create presentation settings' })).toBe(setup);
  await generateEnabled();
  // The studio never reloads as if it were reopened.
  expect(screen.queryByText('Analyzing your sources…')).toBeNull();
  expect(mockRequest.mock.calls.length).toBe(calls);
});

test('a running template upload outlives a permission re-check, but not the loss of edit access', async () => {
  let signal: AbortSignal | undefined;

  mockRequest.mockImplementation((config) => {
    if (!config.url.endsWith('/template')) return mockWire(config);
    signal = config.signal;
    return new Promise(() => undefined);
  });
  const { rerender } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [new File(['deck'], 'brand.pptx')] } });
  await waitFor(() => expect(signal).toBeDefined());

  mockPermissions = { canRead: false, canWrite: false, hasLoadedViewActionPermissions: false };
  rerender(<PresentEntry viewId='document' slidesOnly />);
  await flush();
  expect(signal?.aborted).toBe(false);

  mockPermissions = { canRead: true, canWrite: false, hasLoadedViewActionPermissions: true };
  rerender(<PresentEntry viewId='document' slidesOnly />);
  await flush();
  expect(signal?.aborted).toBe(true);
});

test('a settled denial still replaces the open AI Slides studio', async () => {
  const { rerender } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  await screen.findByRole('region', { name: 'Create presentation settings' }, { timeout: 5000 });

  mockPermissions = { canRead: false, canWrite: false, hasLoadedViewActionPermissions: true };
  rerender(<PresentEntry viewId='document' slidesOnly />);

  expect(await screen.findByText('You no longer have access to this source page.')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Create presentation settings' })).toBeNull();
});

test('background database loader changes do not restart pending mind-map source preparation', async () => {
  mockRequest.mockImplementation((config) =>
    config.url.endsWith('/sources') ? new Promise(() => undefined) : mockWire(config)
  );
  const { rerender } = render(<PresentEntry viewId='document' />);

  fireEvent.keyDown(screen.getByRole('button', { name: 'Present', exact: true }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Present AI mind map' }));
  await waitFor(() => expect(requests('POST', '/sources')).toBe(1));
  const config = mockRequest.mock.calls.find(([request]) => request.url.endsWith('/sources'))![0];

  mockOperations.loadView = jest.fn(async () => ({}));
  rerender(<PresentEntry viewId='document' />);
  await flush();
  expect(requests('POST', '/sources')).toBe(1);
  expect(config.signal.aborted).toBe(false);
});

test('PPT loading and settings stay in the same large dialog without an intermediate Back button', async () => {
  let finishLookup!: () => void;

  mockRequest.mockImplementation((config) =>
    config.url.endsWith('/decks')
      ? new Promise((resolve) => {
          finishLookup = () => resolve(mockWire(config));
        })
      : mockWire(config)
  );
  render(<PresentEntry viewId='document' slidesOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate AI ppt' }));
  const dialog = await screen.findByRole('dialog', { name: 'Presentation preview' });

  await waitFor(() => expect(finishLookup).toBeDefined());
  expect(dialog.classList.contains('ps-ppt-preview-popover')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Back to page' })).toBeNull();
  await act(async () => finishLookup());
  await screen.findByRole('region', { name: 'Create presentation settings' });
  expect(screen.getByRole('dialog', { name: 'Create presentation' })).toBe(dialog);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(dialog.classList.contains('ps-ppt-preview-popover')).toBe(true);
});

test('the dialog has its texts from the locale files while it loads, after a failure, in the settings and without access', async () => {
  let failLookup: (() => void) | undefined;

  mockName = '頁';
  mockRequest.mockImplementation((config) =>
    config.url.endsWith('/decks') && !failLookup
      ? new Promise((_resolve, reject) => {
          failLookup = () => reject(new Error());
        })
      : mockWire(config)
  );
  await i18next.changeLanguage(MARKED_LANGUAGE);
  const { rerender } = render(<PresentEntry viewId='document' slidesOnly />);

  fireEvent.click(screen.getByRole('button', { name: /Generate AI ppt/ }));
  await screen.findByText(/Loading saved presentation/);
  expect(untranslated()).toEqual([]);
  await waitFor(() => expect(failLookup).toBeDefined());
  await act(async () => failLookup?.());
  await screen.findByRole('alert');
  expect(untranslated()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
  await screen.findByRole('region', { name: /settings/ });
  expect(untranslated()).toEqual([]);
  mockPermissions = { canRead: false, canWrite: false, hasLoadedViewActionPermissions: true };
  rerender(<PresentEntry viewId='document' slidesOnly />);
  await screen.findByRole('alert');
  expect(untranslated()).toEqual([]);
});

test('a rename keeps a document presentation on its slide and shows the new title', async () => {
  const { rerender } = render(<PresentEntry viewId='document' />);

  await presentDocument();
  expect(await screen.findByRole('heading', { name: 'Live document' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
  const slide = screen.getByLabelText('Slide 2 of 2');
  const loads = mockLoadView.mock.calls.length;

  mockName = 'Renamed document';
  rerender(<PresentEntry viewId='document' />);
  await flush();
  expect(screen.getByLabelText('Slide 2 of 2')).toBe(slide);
  fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
  expect(screen.getByRole('heading', { name: 'Renamed document' })).toBeTruthy();

  // RightMenu passes a row page's title as a prop; it takes precedence and is live too.
  rerender(<PresentEntry viewId='document' title='Row title' />);
  await flush();
  expect(screen.getByRole('heading', { name: 'Row title' })).toBeTruthy();
  expect(screen.getByLabelText('Slide 1 of 2')).toBe(slide);
  expect(mockLoadView).toHaveBeenCalledTimes(loads);
  expect(requests('GET', '/status')).toBe(0);
  expectAccessWithoutStatus();
});

test('a cover change shows on the open title slide without reloading the document', async () => {
  const { rerender } = render(<PresentEntry viewId='document' />);

  await presentDocument();
  const slide = await screen.findByLabelText('Slide 1 of 2');
  const loads = mockLoadView.mock.calls.length;

  expect(slide.querySelector('.ps-doc-cover')).toBeNull();
  mockCover = { type: CoverType.BuildInImage, value: '3', offset: 0.6 };
  rerender(<PresentEntry viewId='document' />);
  await flush();
  expect(screen.getByLabelText('Slide 1 of 2')).toBe(slide);
  expect(slide.querySelector('.ps-doc-cover img')?.getAttribute('src')).toBe('/covers/m_cover_image_3.png');
  expect(mockLoadView).toHaveBeenCalledTimes(loads);
});
