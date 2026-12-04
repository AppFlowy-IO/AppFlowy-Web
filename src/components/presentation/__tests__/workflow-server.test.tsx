import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';

import {
  createGenerationRunner,
  exportDeck,
  loadPresentation,
  loadSavedDeck,
  loadSourceSnapshot,
  getPresentationStatus,
  PresentationAPIError,
  saveSession,
  tryOpenReusableGeneration,
} from '../presentation-client';
import PresentationStudio from '../PresentationStudio';
import { regenerationReference } from '../workflow-state';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { PageSnapshot, SavedDeck } from '../types';

jest.mock('../server-client', () => ({
  PresentationAPIError: class extends Error {
    constructor(message: string, public code: string, public status: number) {
      super(message);
    }
  },
}));
jest.mock('../presentation-client', () => ({
  PresentationAPIError: jest.requireMock('../server-client').PresentationAPIError,
  createGenerationRunner: jest.fn(),
  loadPresentation: jest.fn(),
  loadSavedDeck: jest.fn(),
  loadSourceSnapshot: jest.fn(),
  getPresentationStatus: jest.fn(),
  loadStructuralMap: jest.fn(),
  editMap: jest.fn(),
  exportDeck: jest.fn(),
  saveSession: jest.fn(),
  tryOpenReusableGeneration: jest.fn(),
  serverOptions: jest.fn(() => ({})),
  styleReference: jest.fn(() => undefined),
  uiOptions: jest.fn(),
  themeToStyle: (theme: unknown) => theme,
}));
jest.mock('../SlidesWorkflow', () => ({
  __esModule: true,
  default: (props: SlidesWorkflowProps) => (
    <div>
      <span data-testid='stage'>{props.stage}</span>
      <span data-testid='deck'>
        {props.activeDeck?.id}:{props.activeDeck?.version}
      </span>
      <button disabled={!props.canGenerate} onClick={() => props.onGenerate()}>
        Generate
      </button>
      <button onClick={() => props.onOptions({ ...props.options, reviewOutline: true })}>Review first</button>
      <button disabled={!props.canEdit} onClick={() => props.onStage('story')}>Edit story</button>
      <button onClick={() => props.onPlan({ ...props.plan!, title: 'Edited title' })}>Change story</button>
      <button onClick={() => void props.onApplyOutline()}>Accept story</button>
      <button onClick={() => void props.onDownload?.('export-retry-id', new AbortController().signal)}>Download</button>
      <span data-testid='outline-error'>{props.outlineError?.message}</span>
      <span data-testid='allowance'>{props.remainingSlides}</span>
      <span data-testid='draft'>{props.plan?.title}</span>
      <span data-testid='can-edit'>{String(props.canEdit)}</span>
      <button onClick={() => void props.onPrepareGeneration?.(new AbortController().signal)}>Prepare</button>
    </div>
  ),
}));
jest.mock('../DocumentPresenter', () => ({ __esModule: true, default: () => null, BlockContent: () => null }));
jest.mock('../DocumentContentProvider', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../DocumentOutline', () => ({
  DocumentOutlineContext: jest.requireActual<typeof import('react')>('react').createContext({}),
}));
jest.mock('../document-outline', () => ({ documentOutline: () => ({ headings: [] }) }));
jest.mock('../source', () => ({
  flattenBlocks: () => [],
  splitDocument: () => [],
}));
jest.mock('../mindmap-references', () => ({ resolveMapReferences: () => new Map() }));
jest.mock('../MindMapViewer', () => ({
  __esModule: true,
  default: ({ onSlides }: { onSlides: () => void }) => <button onClick={onSlides}>Create presentation</button>,
}));
jest.mock('../StyleSettings', () => ({ __esModule: true, default: () => null }));
jest.mock('../ui', () => ({
  Action: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Notice: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('../PresentationPaywall', () => ({
  __esModule: true,
  default: ({ message }: { message: string }) => <div>{message}</div>,
}));
jest.mock('@mui/material/Dialog', () => ({ __esModule: true, default: () => null }));

const source = {
  pageId: 'page',
  title: 'Source',
  revision: 'server-revision',
  kind: 'document',
  blocks: [],
  properties: [],
  warnings: [],
  serverSource: { revision: 'server-revision' },
} as unknown as PageSnapshot;
const style = {
  id: 'trusted-theme',
  name: 'Server theme',
  color: '#000000',
  background: '#ffffff',
  font: 'Arial',
  footer: '',
  guidelines: '',
  description: '',
};
const deck: SavedDeck = {
  id: 'saved-deck',
  version: 1,
  plan: {
    title: 'Saved story',
    slides: [
      {
        id: 'slide',
        title: 'Title',
        message: 'Message',
        points: [],
        layout: 'title',
        sourceIds: ['page'],
        notes: '',
        warnings: [],
      },
    ],
  },
  style,
  sourceRevision: source.revision,
  source,
  createdAt: '2026-10-28',
};
const status = {
  plan: 'free',
  remainingSlides: 12,
  themes: [style],
  usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
  aiResponses: { accountingReady: true, limit: 20, remaining: 20 },
};
let run: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(global, 'structuredClone', {
    configurable: true,
    value: (value: unknown) => JSON.parse(JSON.stringify(value)),
  });
  run = jest.fn().mockResolvedValue({ deck, artifact: { id: deck.id, version: 1 }, status });
  (createGenerationRunner as jest.Mock).mockReturnValue(run);
  (loadPresentation as jest.Mock).mockResolvedValue({ status, session: null, decks: [], styles: [] });
  (loadSourceSnapshot as jest.Mock).mockResolvedValue(source);
  (loadSavedDeck as jest.Mock).mockResolvedValue(deck);
  (saveSession as jest.Mock).mockResolvedValue({ revision: 1 });
  (exportDeck as jest.Mock).mockResolvedValue({ blob: new Blob(['pptx']), fileName: 'deck.pptx', status });
  (getPresentationStatus as jest.Mock).mockResolvedValue(status);
  (tryOpenReusableGeneration as jest.Mock).mockResolvedValue(null);
});

const open = (initialDeck?: SavedDeck) =>
  render(
    <PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialDeck={initialDeck} />
  );

test('402 refreshes allowance without reloading or losing the story draft and previous deck', async () => {
  run.mockRejectedValue(new PresentationAPIError('Choose fewer slides or upgrade.', 'SLIDE_GENERATION_LIMIT', 402));
  jest.mocked(getPresentationStatus).mockResolvedValue({ ...status, remainingSlides: 4 } as never);
  open(deck);
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(getPresentationStatus).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByTestId('allowance').textContent).toBe('4'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(screen.getByTestId('stage').textContent).toBe('story');
  expect(loadPresentation).toHaveBeenCalledTimes(1);
});

test('zero slides still opens the saved deck and permits story editing without generation', async () => {
  jest.mocked(loadPresentation).mockResolvedValue({ status: { ...status, remainingSlides: 0 }, session: null, styles: [] } as never);
  open(deck);
  await waitFor(() => expect(screen.getByTestId('allowance').textContent).toBe('0'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(run).not.toHaveBeenCalled();
});

const deferredSource = { ...source, revision: '', serverSource: undefined };

function openSavedStory(canWrite = true) {
  jest.mocked(loadPresentation).mockResolvedValue({ status, session: null, styles: [], deck: { ...deck, source: undefined } } as never);
  return render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite={canWrite} />);
}

test('reopened story can be edited before loading source and binds fresh evidence on save', async () => {
  openSavedStory();
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  expect(screen.getByText<HTMLButtonElement>('Edit story').disabled).toBe(false);
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][0]).toMatchObject({
    source, artifact: { id: deck.id, version: 1 },
    storyPlan: { title: 'Edited title' }, storyPlanSourceRevision: source.revision,
  });
});

test('a reopened story retains its draft when fresh evidence no longer matches the saved revision', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue({ ...source, revision: 'changed', serverSource: { ...source.serverSource!, revision: 'changed' } });
  openSavedStory();
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toContain('The source changed'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  expect(run).not.toHaveBeenCalled();
});

test('source read failures retain the reopened story draft and allow retry', async () => {
  jest.mocked(loadSourceSnapshot).mockRejectedValueOnce(new PresentationAPIError('Source unavailable', 'SOURCE_ACCESS_DENIED', 403));
  openSavedStory();
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toBe('Source unavailable'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
});

test('a read-only reopened deck cannot enter story editing', async () => {
  openSavedStory(false);
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  expect(screen.getByText<HTMLButtonElement>('Edit story').disabled).toBe(true);
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

test('losing edit access while a reopened story resolves evidence does not start regeneration', async () => {
  let resolveSource!: (snapshot: PageSnapshot) => void;

  jest.mocked(loadSourceSnapshot).mockReturnValueOnce(new Promise((resolve) => { resolveSource = resolve; }));
  const view = openSavedStory();

  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledTimes(1));
  view.rerender(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite={false} />);
  await act(async () => resolveSource(source));

  expect(run).not.toHaveBeenCalled();
  expect(screen.getByTestId('stage').textContent).toBe('story');
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  expect(screen.getByTestId('outline-error').textContent).toContain('Editor access');
});

test('generated outline acceptance reuses the durable artifact without another generation or import', async () => {
  open();
  await waitFor(() => expect(loadPresentation).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Review first'));
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('outline'));
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][0]).toMatchObject({
    task: 'slides',
    scope: { workspaceId: 'workspace', pageId: 'page' },
    source,
    style,
  });
  expect(run.mock.calls[0][0]).not.toHaveProperty('system');
  expect(run.mock.calls[0][0]).not.toHaveProperty('aiUsage');
});

test('edited story binds artifact version and retains previous durable deck after failure', async () => {
  open(deck);
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  run.mockRejectedValueOnce(new Error('Provider unavailable'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toBe('Provider unavailable'));
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(run.mock.calls[0][0]).toMatchObject({
    artifact: { id: deck.id, version: 1 },
    storyPlan: { title: 'Edited title' },
    storyPlanSourceRevision: source.revision,
  });
});

test('cancel aborts the active job observer and leaves the saved deck intact', async () => {
  open(deck);
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  run.mockImplementationOnce(
    (_input, signal: AbortSignal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('Canceled', 'AbortError')))
      )
  );
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Cancel'));
  expect(run.mock.calls[0][1].aborted).toBe(true);
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
});

test('download references the saved artifact and returns the server binary without regenerating', async () => {
  open(deck);
  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  fireEvent.click(screen.getByText('Download'));
  await waitFor(() =>
    expect(exportDeck).toHaveBeenCalledWith(
      { workspaceId: 'workspace', pageId: 'page' },
      { id: deck.id, version: 1 },
      'export-retry-id',
      expect.any(AbortSignal),
      undefined
    )
  );
  expect(run).not.toHaveBeenCalled();
});

test('workspace switch clears saved content while new authority is loading', async () => {
  const view = open(deck);

  await waitFor(() => expect(screen.getByText('Generate').disabled).toBe(false));
  (loadPresentation as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
  view.rerender(<PresentationStudio workspaceId='other-workspace' userId='user' snapshot={source} canWrite />);
  await screen.findByText('Loading saved presentation…');
  expect(screen.queryByTestId('deck')).toBeNull();
});

test('reopened artifact can bind an exact server source hash but foreign or local snapshots cannot', () => {
  expect(regenerationReference({ ...deck, source: undefined }, source)).toEqual({ id: deck.id, version: 1 });
  expect(() => regenerationReference(deck, { ...source, revision: 'other' })).toThrow('original');
  expect(() => regenerationReference(deck, { ...source, serverSource: undefined })).toThrow('original');
  expect(() => regenerationReference({ ...deck, version: undefined }, source)).toThrow('original');
});

test('a late previous-actor response cannot restore private content or stale allowance', async () => {
  let resolvePrevious!: (value: unknown) => void;

  (loadPresentation as jest.Mock).mockReturnValueOnce(
    new Promise((resolve) => {
      resolvePrevious = resolve;
    })
  );
  const view = open();

  (loadPresentation as jest.Mock).mockResolvedValueOnce({
    status: { ...status, remainingSlides: 0 },
    session: null,
    decks: [],
    styles: [],
  });
  view.rerender(<PresentationStudio workspaceId='workspace' userId='different-user' snapshot={source} canWrite />);
  await waitFor(() => expect(loadPresentation).toHaveBeenCalledTimes(2));
  await act(async () => {
    resolvePrevious({ status, session: null, decks: [deck], styles: [] });
  });
  expect((screen.getByText('Generate')).disabled).toBe(true);
  expect(screen.getByTestId('deck').textContent).toBe(':');
});

const reference = { id: 'saved-narrative', version: 4 };

function savedMap(sourceRevision: string | null = source.revision) {
  (loadPresentation as jest.Mock).mockResolvedValue({
    status, session: null, decks: [], styles: [],
    mapArtifact: {
      ...reference, sourceRevision, origin: 'ai',
      content: { nodes: [{ id: 'root', parentId: null, label: 'Source', summary: '', sourceIds: [] }], warnings: [] },
      mapStyle: { structure: 'two-sided', branchLine: 'curved' },
    },
  });
}

const ready = () => waitFor(() => expect(screen.getByText<HTMLButtonElement>('Generate').disabled).toBe(false));

test.each([source.revision, null, 'older-revision'])('PPT generation and reuse never use a saved mind map (%s)', async (mapRevision) => {
  savedMap(mapRevision);
  open();
  await ready();
  fireEvent.click(screen.getByText('Prepare'));
  await waitFor(() => expect(tryOpenReusableGeneration).toHaveBeenCalledTimes(1));
  expect(jest.mocked(tryOpenReusableGeneration).mock.calls[0][0]).not.toHaveProperty('narrative');
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).not.toHaveProperty('narrative');
  expect(run.mock.calls[0][0].source).toEqual(source);
});

test('an outdated mind map does not block PPT from the current document', async () => {
  savedMap();
  const updated = { ...source, revision: 'new-revision', serverSource: { ...source.serverSource!, revision: 'new-revision' } };

  jest.mocked(loadSourceSnapshot).mockResolvedValue(updated);
  open();
  await ready();
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).not.toHaveProperty('narrative');
  expect(run.mock.calls[0][0].source).toEqual(updated);
});

test('deferred document loading uses fresh evidence without a mind-map reference', async () => {
  savedMap();
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite />);
  await ready();
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).not.toHaveProperty('narrative');
  expect(run.mock.calls[0][0].source).toEqual(source);
});

test('Create presentation from a mind map uses the original document', async () => {
  savedMap();
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialMode='mindmap' />);
  fireEvent.click(await screen.findByText('Create presentation'));
  await ready();
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).not.toHaveProperty('narrative');
  expect(run.mock.calls[0][0].source).toEqual(source);
});
