import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';

import {
  createGenerationRunner,
  resumeMapGeneration,
  resumeSlideGeneration,
  deckBelongsToPage,
  exportDeck,
  loadPresentation,
  loadSavedDeck,
  loadSavedMap,
  loadSourceSnapshot,
  getPresentationStatus,
  PresentationAPIError,
  saveSession,
  slideSetupHash,
  tryOpenReusableGeneration,
  uiOptions,
} from '../presentation-client';
import { DETACH_GENERATION_OBSERVER, pendingMap, pendingSlides } from '../pending-generation';
import PresentationStudio from '../PresentationStudio';
import { sourceToSnapshot } from '../server-adapter';
import { regenerationReference } from '../workflow-state';

import { cellId } from './fixtures/database-source';
import { blockCitation, editedPageSource } from './fixtures/edited-page-source';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { PageSnapshot, SavedDeck } from '../types';

jest.mock('../pending-generation', () => ({ DETACH_GENERATION_OBSERVER: Symbol('detach'), pendingSlides: jest.fn(), pendingMap: jest.fn(), generationLookup: jest.fn() }));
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
  resumeSlideGeneration: jest.fn(),
  resumeMapGeneration: jest.fn(),
  deckBelongsToPage: jest.fn(),
  loadPresentation: jest.fn(),
  loadSavedDeck: jest.fn(),
  loadSavedMap: jest.fn(),
  loadSourceSnapshot: jest.fn(),
  getPresentationStatus: jest.fn(),
  editMap: jest.fn(),
  exportDeck: jest.fn(),
  saveSession: jest.fn(),
  tryOpenReusableGeneration: jest.fn(),
  serverOptions: jest.fn(() => ({})),
  slideSetupHash: jest.requireActual('../presentation-client').slideSetupHash,
  styleReference: jest.fn(() => undefined),
  uiOptions: jest.fn(),
  themeToStyle: (theme: unknown) => theme,
}));
jest.mock('../SlidesWorkflow', () => ({
  __esModule: true,
  default: (props: SlidesWorkflowProps) => (
    <div>
      <span data-testid='stage'>{props.stage}</span>
      <span data-testid='job-progress'>{props.generationStage}</span>
      <span data-testid='instructions'>{props.options.instructions}</span>
      <span data-testid='deck'>
        {props.activeDeck?.id}:{props.activeDeck?.version}
      </span>
      <button disabled={!props.canGenerate} onClick={() => props.onGenerate()}>
        Generate
      </button>
      <button onClick={() => props.onOptions({ ...props.options, reviewOutline: true })}>Review first</button>
      <button onClick={() => props.onOptions({ ...props.options, allowWebSearch: true })}>Search the web</button>
      <button onClick={() => props.onOptions({ ...props.options, includeProperties: false })}>Exclude properties</button>
      <button onClick={() => props.onStage('setup')}>Regenerate deck</button>
      <button onClick={() => props.onStage('preview')}>Return to saved deck</button>
      <button onClick={props.onStyles}>Styles</button>
      <button onClick={() => void props.onDownload?.('export-retry-id', new AbortController().signal)}>Download</button>
      <span data-testid='allowance'>{props.remainingSlides}</span>
      <span data-testid='draft'>{props.plan?.title}</span>
      <span data-testid='source-changed'>{String(props.sourceChanged)}</span>
      <span data-testid='source-status'>{props.sourceStatus ?? 'none'}</span>
      <span data-testid='evidence'>{props.sourceSnapshot?.serverSource ? 'loaded' : 'pending'}</span>
      <button onClick={() => void props.onPrepareGeneration?.(new AbortController().signal, jest.fn())}>Prepare</button>
      {props.plan?.slides.flatMap((slide) => slide.sourceIds).map((id, index) => (
        <button key={id} onClick={() => props.onSource(id)}>Open source {index + 1}</button>
      ))}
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
jest.mock('@mui/material/Dialog', () => ({
  __esModule: true,
  default: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role='dialog'>{children}</div> : null,
}));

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
  (deckBelongsToPage as jest.Mock).mockResolvedValue(true);
  (loadSavedMap as jest.Mock).mockResolvedValue(undefined);
  (uiOptions as jest.Mock).mockReset();
  (saveSession as jest.Mock).mockResolvedValue({ revision: 1 });
  (exportDeck as jest.Mock).mockResolvedValue({ blob: new Blob(['pptx']), fileName: 'deck.pptx', status });
  (getPresentationStatus as jest.Mock).mockResolvedValue(status);
  (tryOpenReusableGeneration as jest.Mock).mockResolvedValue(null);
});

const open = (initialDeck?: SavedDeck) =>
  render(
    <PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialDeck={initialDeck} />
  );

const deferredSource = { ...source, revision: '', serverSource: undefined };

function openSavedDeck(canWrite = true, saved: Partial<SavedDeck> = {}) {
  jest.mocked(loadPresentation).mockResolvedValue({ status, session: null, styles: [], deck: { ...deck, source: undefined, ...saved } } as never);
  return render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite={canWrite} />);
}

const changedSource = { ...source, revision: 'changed', serverSource: { ...source.serverSource!, revision: 'changed' } };
const preview = () => waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });

  return { promise, resolve };
}

const savedOptions = { audience: '', instructions: '', includeProperties: true, allowWebSearch: false };
// Under a web search the same page reads as other evidence.
const readsDifferentlyWithWebSearch = async (_workspace: string, _page: string, read?: { allowWebSearch?: boolean }) =>
  read?.allowWebSearch ? changedSource : source;

test('returning after a failed regeneration restores the properties cited by the saved deck', async () => {
  run.mockRejectedValue(new PresentationAPIError('The AI service is busy.', 'AI_EXECUTION_BUSY', 503));
  openSavedDeck(true, { options: savedOptions });
  await screen.findByText('loaded');
  fireEvent.click(screen.getByText('Regenerate deck'));
  fireEvent.click(screen.getByText('Exclude properties'));
  fireEvent.click(screen.getByText('Generate'));
  await screen.findByText('The AI service is busy.');
  expect(jest.mocked(loadSourceSnapshot).mock.calls.at(-1)?.[2]).toMatchObject({ includeProperties: false });
  fireEvent.click(screen.getByText('Return to saved deck'));
  await waitFor(() => expect(jest.mocked(loadSourceSnapshot).mock.calls.at(-1)?.[2])
    .toMatchObject({ includeProperties: true, allowWebSearch: false }));
});

test('a failed generation under other settings does not report the deck’s page as changed', async () => {
  jest.mocked(loadSourceSnapshot).mockImplementation(readsDifferentlyWithWebSearch);
  run.mockRejectedValue(new PresentationAPIError('The AI service is busy.', 'AI_EXECUTION_BUSY', 503));
  openSavedDeck(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Search the web'));
  fireEvent.click(screen.getByText('Generate'));
  await screen.findByText('The AI service is busy.');
  expect(jest.mocked(loadSourceSnapshot).mock.calls.at(-1)?.[2]).toMatchObject({ allowWebSearch: true });
  // That read searched the web, which the deck never did. It says nothing about the deck's page.
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
});

test('a generation under the deck’s own settings still reports a changed page when it fails', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  run.mockRejectedValue(new PresentationAPIError('The AI service is busy.', 'AI_EXECUTION_BUSY', 503));
  openSavedDeck(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Generate'));
  await screen.findByText('The AI service is busy.');
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
});

const otherPageDeck = { ...deck, source: undefined, sourceRevision: 'another-page' };
const openShared = (shared: SavedDeck) =>
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialDeck={shared} />);

test('a deck that Share opened from another page says so instead of reporting a changed page', async () => {
  const lookup = pending<boolean>();

  jest.mocked(deckBelongsToPage).mockReturnValue(lookup.promise);
  openShared(otherPageDeck);
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
  expect(jest.mocked(deckBelongsToPage).mock.calls[0].slice(0, 2)).toEqual([
    { workspaceId: 'workspace', pageId: 'page' }, deck.id,
  ]);
  // This page's evidence differs from the deck's. Until the deck's page is known, that is not called a change.
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  expect(screen.getByTestId('source-status').textContent).toBe('pending');
  await act(async () => lookup.resolve(false));
  expect(screen.getByTestId('source-status').textContent).toBe('other-page');
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
});

test('a deck that Share opened from this page keeps the changed-page report', async () => {
  openShared({ ...deck, source: undefined, sourceRevision: 'previous-revision' });
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  await waitFor(() => expect(screen.getByTestId('source-status').textContent).toBe('none'));
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
});

test('a reader is never asked which page a Share deck belongs to', async () => {
  // This page's evidence differs from the deck's, which sends an editor's studio to look the deck up.
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} initialDeck={otherPageDeck} />);
  await waitFor(() => expect(screen.getByTestId('allowance').textContent).toBe('12'));
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  expect(screen.getByTestId('source-status').textContent).toBe('none');
  expect(deckBelongsToPage).not.toHaveBeenCalled();
});

const olderDeck: SavedDeck = {
  ...deck,
  source: undefined,
  sourceRevision: 'envelope-earlier',
  plan: {
    ...deck.plan,
    slides: [{ ...deck.plan.slides[0], sourceIds: [cellId, blockCitation('body', 'earlier'), blockCitation('removed', 'earlier')] }],
  },
};
const sourceNotFound = 'This source was not found in this page as it is now, so it cannot be opened from here.';

test('a deck made before the page was edited opens its sources where the page has them now', async () => {
  const onSource = jest.fn();
  const page = sourceToSnapshot(editedPageSource);

  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={page} canWrite initialDeck={olderDeck} onSource={onSource} />);
  await preview();
  fireEvent.click(screen.getByText('Open source 1'));
  expect(onSource).toHaveBeenLastCalledWith(cellId, page);
  fireEvent.click(screen.getByText('Open source 2'));
  expect(onSource).toHaveBeenLastCalledWith(blockCitation('body'), page);
  expect(screen.queryByRole('dialog')).toBeNull();
  // The page no longer has the third one: it says so and shows no citation ID.
  fireEvent.click(screen.getByText('Open source 3'));
  expect(screen.getByRole('dialog').textContent).toContain(sourceNotFound);
  expect(screen.getByRole('dialog').textContent).not.toContain('removed');
  expect(onSource).toHaveBeenCalledTimes(2);
});

test('reopened citations load the current page without repeating research or generating slides', async () => {
  const onSource = jest.fn();
  const page = sourceToSnapshot(editedPageSource);

  jest.mocked(loadSourceSnapshot).mockResolvedValue(page);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource}
    initialDeck={{ ...olderDeck, options: { ...savedOptions, allowWebSearch: true } }} onSource={onSource} />);
  await screen.findByText('loaded');
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(loadSourceSnapshot).toHaveBeenCalledWith('workspace', 'page', {
    includeProperties: true, allowWebSearch: false,
  }, expect.any(AbortSignal));
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  fireEvent.click(screen.getByText('Open source 2'));
  expect(onSource).toHaveBeenCalledWith(blockCitation('body'), page);
  fireEvent.click(screen.getByText('Open source 3'));
  expect(screen.getByRole('dialog').textContent).toContain(sourceNotFound);
  expect(run).not.toHaveBeenCalled();
});

test('saved excerpts keep current page checks and cannot reopen a deleted block', async () => {
  const onSource = jest.fn();
  const page = sourceToSnapshot(editedPageSource);
  const citations = {
    [blockCitation('removed', 'earlier')]: { pageId: 'page', blockId: 'removed', excerpt: 'Original wording' },
  };
  const scene = { id: olderDeck.id, version: olderDeck.version, workspaceId: 'workspace', value: { citations } } as unknown as SavedDeck['scene'];

  jest.mocked(loadSourceSnapshot).mockResolvedValue(page);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite
    initialDeck={{ ...olderDeck, options: savedOptions, scene }} onSource={onSource} />);
  await screen.findByText('loaded');
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  fireEvent.click(screen.getByText('Open source 2'));
  expect(onSource).toHaveBeenCalledWith(blockCitation('body'), page);
  fireEvent.click(screen.getByText('Open source 3'));
  expect(screen.getByRole('dialog').textContent).toContain(sourceNotFound);
  expect(onSource).toHaveBeenCalledTimes(1);
  expect(run).not.toHaveBeenCalled();
});

test('a shared deck with only saved web links opens them without checking or reading the page', async () => {
  const onSource = jest.fn();
  const web = { url: 'https://example.com/report', excerpt: 'Original report' };
  const scene = {
    id: deck.id, version: deck.version, workspaceId: 'workspace', value: { citations: { web } },
  } as unknown as SavedDeck['scene'];
  const plan = { ...deck.plan, slides: [{ ...deck.plan.slides[0], sourceIds: ['web'] }] };

  render(
    <PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite
      initialDeck={{ ...deck, source: undefined, plan, scene }} onSource={onSource} />
  );
  await preview();
  fireEvent.click(screen.getByText('Open source 1'));
  expect(onSource).toHaveBeenCalledWith('web', undefined, web);
  expect(deckBelongsToPage).not.toHaveBeenCalled();
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
});

test('a shared deck from another page never reads the current page for citations', async () => {
  jest.mocked(deckBelongsToPage).mockResolvedValue(false);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} initialDeck={olderDeck} />);
  await screen.findByText('other-page');
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
});

test('leaving preview cancels the pending citation read', async () => {
  jest.mocked(loadSourceSnapshot).mockReturnValue(pending<PageSnapshot>().promise);
  const view = openSavedDeck();

  await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledTimes(1));
  const signal = jest.mocked(loadSourceSnapshot).mock.calls[0][3]!;

  view.unmount();
  expect(signal.aborted).toBe(true);
});

test('a legacy review preference opens the generated deck directly without a second generation', async () => {
  open();
  await waitFor(() => expect(loadPresentation).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Review first'));
  await ready();
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(screen.getByTestId('stage').textContent).toBe('preview'));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][0]).toMatchObject({
    task: 'slides',
    scope: { workspaceId: 'workspace', pageId: 'page' },
    source,
    style: { id: '', name: '' },
  });
  expect(run.mock.calls[0][0]).not.toHaveProperty('system');
  expect(run.mock.calls[0][0]).not.toHaveProperty('aiUsage');
});

test('cancel aborts the active job observer and leaves the saved deck intact', async () => {
  open(deck);
  await ready();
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
  await ready();
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
});

test('download references the saved artifact and returns the server binary without regenerating', async () => {
  open(deck);
  await ready();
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

  await ready();
  (loadPresentation as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
  view.rerender(<PresentationStudio workspaceId='other-workspace' userId='user' snapshot={source} canWrite />);
  await screen.findByText('Loading saved presentation…');
  expect(screen.queryByTestId('deck')).toBeNull();
});

test('reopened artifact can bind an exact server source hash but foreign or local snapshots cannot', () => {
  expect(regenerationReference({ ...deck, source: undefined }, source)).toEqual({ id: deck.id, version: 1 });
  expect(() => regenerationReference(deck, { ...source, revision: 'other' })).toThrow('Refresh it before continuing');
  expect(() => regenerationReference(deck, { ...source, serverSource: undefined })).toThrow('Refresh it before continuing');
  expect(() => regenerationReference({ ...deck, version: undefined }, source)).toThrow('Refresh it before continuing');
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
  expect(screen.getByText<HTMLButtonElement>('Generate').disabled).toBe(true);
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

const savedMapArtifact = {
  ...reference, sourceRevision: source.revision, origin: 'ai',
  content: { nodes: [{ id: 'root', parentId: null, label: 'Source', summary: '', sourceIds: [] }], warnings: [] },
  mapStyle: { structure: 'two-sided', branchLine: 'curved' },
};

/** A studio opened for slides, as the page menu opens it: its load skips the saved map. */
async function openSlidesThenMindMap(narrative: typeof reference | null) {
  jest.mocked(uiOptions).mockReturnValue({ includeProperties: true } as never);
  jest.mocked(loadPresentation).mockResolvedValue({
    status, styles: [],
    session: { revision: 3, payload: { artifact: null, narrative, style: null, options: {}, mapStyle: savedMapArtifact.mapStyle } },
  } as never);
  open();
  await ready();
  expect(jest.mocked(loadPresentation).mock.calls[0].slice(2)).toEqual([true, false]);
  expect(loadSavedMap).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Styles'));
  // The saved-map read this starts may answer before the caller's next wait.
  await act(async () => {
    fireEvent.click(screen.getByText('Mind map'));
  });
}

test('showing the mind map in a studio opened for slides reads the saved map instead of generating one', async () => {
  jest.mocked(loadSavedMap).mockResolvedValue(savedMapArtifact as never);
  await openSlidesThenMindMap(reference);
  // The viewer appears only for a map with nodes: the saved one.
  await screen.findByText('Create presentation');
  expect(loadSavedMap).toHaveBeenCalledTimes(1);
  expect(jest.mocked(loadSavedMap).mock.calls[0].slice(0, 2)).toEqual([{ workspaceId: 'workspace', pageId: 'page' }, reference]);
  expect(run).not.toHaveBeenCalled();
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  // The session still points at the saved map.
  expect(saveSession).not.toHaveBeenCalled();
});

test('a saved map that cannot be read is reported and is not replaced by a generated one', async () => {
  jest.mocked(loadSavedMap).mockRejectedValue(new PresentationAPIError('Artifact not found', 'ARTIFACT_NOT_FOUND', 404));
  await openSlidesThenMindMap(reference);
  await screen.findByText('Couldn’t load your saved mind map');
  expect(run).not.toHaveBeenCalled();
  expect(saveSession).not.toHaveBeenCalled();
});

test('with no saved map, the mind map of a studio opened for slides is generated after that is known', async () => {
  const generated = { ...savedMapArtifact, id: 'new-map', version: 1 };
  const saved = pending<undefined>();

  jest.mocked(loadSavedMap).mockReturnValue(saved.promise);
  run.mockResolvedValue({ map: generated.content, artifact: generated, status });
  await openSlidesThenMindMap(null);
  await screen.findByText('Loading saved mind map…');
  expect(run).not.toHaveBeenCalled();
  await act(async () => saved.resolve(undefined));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).toMatchObject({ task: 'mindmap' });
  await screen.findByText('Create presentation');
});

test('a studio opened on the mind map takes the saved map from its load and reads it once', async () => {
  savedMap();
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialMode='mindmap' />);
  await screen.findByText('Create presentation');
  expect(jest.mocked(loadPresentation).mock.calls[0].slice(2)).toEqual([false, true]);
  expect(loadSavedMap).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

const presentMap = () => render(
  <PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite initialMode='mindmap' presentMindMap />
);

test('a detached map resumes before automatic generation, even with the last response reserved', async () => {
  run.mockImplementationOnce((_input, signal: AbortSignal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Detached', 'AbortError')));
  }));
  const first = presentMap();

  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  first.unmount();
  expect(run.mock.calls[0][1].reason).toBe(DETACH_GENERATION_OBSERVER);
  const completion = pending<{ artifact: typeof savedMapArtifact; status: typeof status }>();

  (loadPresentation as jest.Mock).mockResolvedValueOnce({
    status: { ...status, mindmapJobId: 'map-job', slideJobId: 'deck-job', aiResponses: { ...status.aiResponses, remaining: 0 } },
    session: null, styles: [],
  });
  (pendingMap as jest.Mock).mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ jobId: 'map-job' }) });
  (resumeMapGeneration as jest.Mock).mockImplementationOnce((_scope, _receipt, _signal, update) => {
    update({ state: 'running', progressStage: 'writing' });
    return completion.promise;
  });
  presentMap();
  await screen.findByRole('button', { name: 'Cancel' });
  expect(pendingMap).toHaveBeenLastCalledWith({ workspaceId: 'workspace', pageId: 'page' }, 'map-job');
  expect(resumeSlideGeneration).not.toHaveBeenCalled();
  await act(async () => completion.resolve({ artifact: savedMapArtifact, status }));
  await screen.findByText('Create presentation');
  await waitFor(() => expect(saveSession).toHaveBeenCalledTimes(1));
  expect(jest.mocked(saveSession).mock.calls[0][2]).toMatchObject({ narrative: reference, mapStyle: savedMapArtifact.mapStyle });
  expect(run).toHaveBeenCalledTimes(1);
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
});

test('a lost POST response immediately follows the same request without another click', async () => {
  run.mockRejectedValueOnce(new PresentationAPIError('Offline', 'TRANSPORT_ERROR', 0));
  (pendingMap as jest.Mock).mockReturnValueOnce(undefined).mockReturnValueOnce(undefined)
    .mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ requestId: 'submitted' }) });
  (resumeMapGeneration as jest.Mock).mockResolvedValueOnce({ artifact: savedMapArtifact, status });
  presentMap();
  await screen.findByText('Create presentation');
  expect(resumeMapGeneration).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
});

test('a failed map recovery waits for explicit Retry and never silently starts a replacement', async () => {
  (pendingMap as jest.Mock).mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ jobId: 'map-job' }) });
  (resumeMapGeneration as jest.Mock).mockRejectedValueOnce(new PresentationAPIError('Job failed', 'GENERATION_FAILED', 409));
  run.mockResolvedValue({ map: savedMapArtifact.content, artifact: savedMapArtifact, status });
  presentMap();
  await screen.findByText('Job failed');
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry AI mind map' }));
  await screen.findByText('Create presentation');
  expect(run).toHaveBeenCalledTimes(1);
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
});

test('closing the panel detaches, then reopening follows progress ahead of an old deck and opens the result', async () => {
  const first = openSavedDeck();

  await preview();
  run.mockImplementationOnce((_input, signal: AbortSignal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Detached', 'AbortError')));
  }));
  fireEvent.click(screen.getByText('Regenerate deck'));
  fireEvent.click(screen.getByText('Generate'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  first.unmount();
  expect(run.mock.calls[0][1].reason).toBe(DETACH_GENERATION_OBSERVER);

  const completion = pending<{ deck: SavedDeck; status: typeof status }>();

  (pendingSlides as jest.Mock).mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ jobId: 'running' }) });
  (resumeSlideGeneration as jest.Mock).mockImplementationOnce((_scope, _receipt, _signal, update) => {
    update({ state: 'running', progressStage: 'correcting' });
    return completion.promise;
  });
  openSavedDeck();
  await screen.findByText('correcting');
  expect(screen.getByTestId('stage').textContent).toBe('setup');
  expect(screen.getByText<HTMLButtonElement>('Generate').disabled).toBe(true);
  await act(async () => completion.resolve({ deck: { ...deck, version: 2 }, status }));
  await preview();
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:2');
  expect(run).toHaveBeenCalledTimes(1);
});

test.each([
  ['opens in place of an older deck', { id: 'first', createdAt: '2026-10-28T10:00:00Z' }, true, { id: 'followed', version: 1 }],
  ['leaves a later deck of the member open', { id: 'third', createdAt: '2026-10-28T12:00:00Z' }, true, { id: 'third', version: 1 }],
  ['leaves a later version of its deck open', { id: 'followed', version: 2, createdAt: '2026-10-28T12:00:00Z' }, true, { id: 'followed', version: 2 }],
  ['opens in place of a later deck of another member', { id: 'theirs', createdAt: '2026-10-28T12:00:00Z' }, false, { id: 'followed', version: 1 }],
])('the deck of a followed job %s', async (_, found, own, expected) => {
  const createdAt = '2026-10-28T11:00:00Z';

  jest.mocked(pendingSlides).mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ jobId: 'job' }) } as never);
  jest.mocked(resumeSlideGeneration).mockResolvedValueOnce({
    deck: { ...deck, id: 'followed', createdAt }, status, hidesLaterDeck: own && found.createdAt > createdAt,
  } as never);
  jest.mocked(loadPresentation).mockResolvedValueOnce({ status, session: null, styles: [], deck: { ...deck, ...found }, own } as never);
  open();
  await preview();
  expect(screen.getByTestId('deck').textContent).toBe(`${expected.id}:${expected.version}`);
  await waitFor(() => expect(saveSession).toHaveBeenCalled());
  expect(jest.mocked(saveSession).mock.calls.map((call) => call[2].artifact)).toEqual([expected]);
});

test.each(['new', 'followed'])('the deck of a %s job that would hide a later one is shown but not selected', async (kind) => {
  const result = { deck: { ...deck, id: 'mine' }, status, hidesLaterDeck: true };

  if (kind === 'new') {
    run.mockResolvedValue(result);
    open();
    await waitFor(() => expect(screen.getByText<HTMLButtonElement>('Generate').disabled).toBe(false));
    fireEvent.click(screen.getByText('Generate'));
  } else {
    jest.mocked(pendingSlides).mockReturnValueOnce({ stage: 'checking', receipt: Promise.resolve({ jobId: 'job' }) } as never);
    jest.mocked(resumeSlideGeneration).mockResolvedValueOnce(result as never);
    open();
  }

  await preview();
  expect(screen.getByTestId('deck').textContent).toBe('mine:1');
  expect(saveSession).not.toHaveBeenCalled();
});

test.each([
  { submitted: '', session: '', expected: '' },
  { submitted: 'Compare costs', session: 'Compare costs', expected: 'Compare costs' },
  { submitted: 'Compare costs', session: 'Other page', expected: '' },
  { submitted: 'Prior deck', session: 'Other page', expected: 'Prior deck' },
])('reopening a failed job keeps the previous deck and only matching instructions ($submitted, $session)', async ({ submitted, session, expected }) => {
  const setupHash = slideSetupHash({ ...savedOptions, instructions: submitted });
  const failure = pending<void>();

  (pendingSlides as jest.Mock).mockReturnValueOnce({ stage: 'checking', setupHash, receipt: Promise.resolve({ jobId: 'failed' }) });
  (resumeSlideGeneration as jest.Mock).mockImplementationOnce(async () => {
    await failure.promise;
    throw new Error('An essential figure was missing.');
  });
  (loadPresentation as jest.Mock).mockResolvedValueOnce({
    status, styles: [], deck: { ...deck, options: { ...savedOptions, instructions: 'Prior deck' } },
    session: { payload: { options: { design: 'auto', instructions: session } } },
  });
  jest.mocked(uiOptions).mockReturnValue({ ...savedOptions, instructions: session });
  open();
  await screen.findByText('checking');
  expect(screen.getByTestId('instructions').textContent).toBe(expected);
  await act(async () => failure.resolve());
  await screen.findByText('An essential figure was missing.');
  await ready();
  expect(screen.getByTestId('instructions').textContent).toBe(expected);
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(run).not.toHaveBeenCalled();
});
