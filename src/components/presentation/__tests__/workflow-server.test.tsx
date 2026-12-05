import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';

import { WEB_RESULTS_EXPIRED_MESSAGE } from '../deck-evidence';
import {
  createGenerationRunner,
  deckBelongsToPage,
  exportDeck,
  loadPresentation,
  loadSavedDeck,
  loadSavedMap,
  loadSourceSnapshot,
  getPresentationStatus,
  PresentationAPIError,
  saveSession,
  tryOpenReusableGeneration,
  uiOptions,
} from '../presentation-client';
import PresentationStudio from '../PresentationStudio';
import { sourceToSnapshot } from '../server-adapter';
import { regenerationReference } from '../workflow-state';

import { cellId } from './fixtures/database-source';
import { blockCitation, editedPageSource } from './fixtures/edited-page-source';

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
  deckBelongsToPage: jest.fn(),
  loadPresentation: jest.fn(),
  loadSavedDeck: jest.fn(),
  loadSavedMap: jest.fn(),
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
      <button onClick={() => props.onOptions({ ...props.options, allowWebSearch: true })}>Search the web</button>
      <button disabled={!props.canEdit} onClick={() => props.onStage('story')}>Edit story</button>
      <button onClick={() => props.onPlan({ ...props.plan!, title: 'Edited title' })}>Change story</button>
      <button onClick={() => void props.onApplyOutline()}>Accept story</button>
      <button onClick={props.onDiscardOutline}>Discard story</button>
      <button onClick={props.onStyles}>Styles</button>
      <button onClick={() => void props.onDownload?.('export-retry-id', new AbortController().signal)}>Download</button>
      <span data-testid='outline-error'>{props.outlineError?.message}</span>
      <span data-testid='allowance'>{props.remainingSlides}</span>
      <span data-testid='draft'>{props.plan?.title}</span>
      <span data-testid='can-edit'>{String(props.canEdit)}</span>
      <span data-testid='source-changed'>{String(props.sourceChanged)}</span>
      <span data-testid='story-block'>{props.storyBlock ?? 'none'}</span>
      <span data-testid='evidence'>{props.sourceSnapshot?.serverSource ? 'loaded' : 'pending'}</span>
      <button onClick={() => void props.onPrepareGeneration?.(new AbortController().signal)}>Prepare</button>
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
  // Share opened this deck, so its page is looked up once the story editor is open. It is this page's.
  await act(async () => undefined);
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('story-block').textContent).toBe('none');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
});

const deferredSource = { ...source, revision: '', serverSource: undefined };

function openSavedStory(canWrite = true, saved: Partial<SavedDeck> = {}) {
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

const pendingSource = () => pending<PageSnapshot>();

test('a reopened story reads its evidence when the editor opens and binds fresh evidence on save', async () => {
  openSavedStory();
  await preview();
  expect(screen.getByText<HTMLButtonElement>('Edit story').disabled).toBe(false);
  // Showing the saved deck reads no evidence. Opening its story editor does, without waiting for Save.
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('story');
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Change story'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  // Saving reads the source again: the page can change while the story is edited.
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(2);
  // The page restored this deck from its own list, so nothing asks which page it belongs to.
  expect(deckBelongsToPage).not.toHaveBeenCalled();
  expect(run.mock.calls[0][0]).toMatchObject({
    source, artifact: { id: deck.id, version: 1 },
    storyPlan: { title: 'Edited title' }, storyPlanSourceRevision: source.revision,
  });
});

test('a story editor still learns of a changed page after the dialog handed its page over again', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  const view = openSavedStory();

  await preview();
  // The dialog read the page again and passes a new object for the same page.
  view.rerender(<PresentationStudio workspaceId='workspace' userId='user' snapshot={{ ...deferredSource }} canWrite />);
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
});

test('an evidence read that brings no evidence is not asked for again', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(deferredSource);
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  for (let turn = 0; turn < 5; turn++) await act(async () => undefined);
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('evidence').textContent).toBe('pending');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
});

test('a reopened story reports a changed page when its editor opens, before anything is saved', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  expect(screen.getByTestId('stage').textContent).toBe('story');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  expect(screen.getByTestId('outline-error').textContent).toBe('');
  // Text typed before the answer arrived stays on screen; it cannot be saved against the changed page.
  fireEvent.click(screen.getByText('Change story'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  fireEvent.click(screen.getByText('Accept story'));
  await screen.findByText('Select the original, unchanged source before regenerating this saved presentation.');
  expect(run).not.toHaveBeenCalled();
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
});

test('a story saved before its evidence arrives still reports the changed page and keeps the draft', async () => {
  const early = pendingSource();

  jest.mocked(loadSourceSnapshot).mockReturnValueOnce(early.promise).mockResolvedValue(changedSource);
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toContain('The source changed'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  expect(run).not.toHaveBeenCalled();
  // The read that began with the editor answers last, from before the page changed. It must not undo the newer answer.
  await act(async () => early.resolve(source));
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
});

test('source read failures retain the reopened story draft and allow retry', async () => {
  const denied = new PresentationAPIError('Source unavailable', 'SOURCE_ACCESS_DENIED', 403);

  jest.mocked(loadSourceSnapshot).mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  // The read that begins with the editor fails quietly: saving reads again and reports the failure.
  await act(async () => undefined);
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('outline-error').textContent).toBe('');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toBe('Source unavailable'));
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
});

test('closing the story editor ends its evidence read, and reopening reads again until the evidence is known', async () => {
  const early = pendingSource();

  jest.mocked(loadSourceSnapshot).mockReturnValueOnce(early.promise);
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  const signal = jest.mocked(loadSourceSnapshot).mock.calls[0][3]!;

  expect(signal.aborted).toBe(false);
  fireEvent.click(screen.getByText('Discard story'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  // The read belonged to the editor. Answered now, it would change the source under another screen.
  expect(signal.aborted).toBe(true);
  await act(async () => early.resolve(changedSource));
  expect(screen.getByTestId('evidence').textContent).toBe('pending');
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Edit story'));
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  fireEvent.click(screen.getByText('Discard story'));
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('story');
  // Evidence that is known is not read again.
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(2);
});

test('a story editor whose read would search the web reads nothing until the story is saved', async () => {
  openSavedStory();
  await preview();
  fireEvent.click(screen.getByText('Search the web'));
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('story');
  await act(async () => undefined);
  // Opening the editor never starts a web search. The page is checked when the story is saved.
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(jest.mocked(loadSourceSnapshot).mock.calls[0][2]).toMatchObject({ allowWebSearch: true });
});

const savedOptions = { audience: '', slideCount: 8, instructions: '', includeProperties: true, allowWebSearch: false };
// Under a web search the same page reads as other evidence.
const readsDifferentlyWithWebSearch = async (_workspace: string, _page: string, read?: { allowWebSearch?: boolean }) =>
  read?.allowWebSearch ? changedSource : source;

test('a story is checked and saved under its deck’s evidence settings, whatever the settings panel holds', async () => {
  jest.mocked(loadSourceSnapshot).mockImplementation(readsDifferentlyWithWebSearch);
  openSavedStory(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Search the web'));
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  expect(jest.mocked(loadSourceSnapshot).mock.calls[0][2]).toMatchObject({ allowWebSearch: false, includeProperties: true });
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('outline-error').textContent).toBe('');
  expect(jest.mocked(loadSourceSnapshot).mock.calls[1][2]).toMatchObject({ allowWebSearch: false, includeProperties: true });
  // The new version is built on the deck's evidence, so it keeps the settings that evidence was read under.
  expect(run.mock.calls[0][0]).toMatchObject({
    options: { allowWebSearch: false, includeProperties: true },
    storyPlan: { title: 'Edited title' }, storyPlanSourceRevision: source.revision,
  });
});

test('a save that finds the page changed says so at once, whatever the settings panel holds', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValueOnce(source).mockResolvedValue(changedSource);
  openSavedStory(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Search the web'));
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toContain('The source changed'));
  // The save read the page under the deck's settings, so its answer is about the deck's page.
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  for (let turn = 0; turn < 3; turn++) await act(async () => undefined);
  // Nothing has to read the page a third time to learn that.
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(2);
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
});

test('a failed generation under other settings does not report the deck’s page as changed', async () => {
  jest.mocked(loadSourceSnapshot).mockImplementation(readsDifferentlyWithWebSearch);
  run.mockRejectedValue(new PresentationAPIError('The AI service is busy.', 'AI_EXECUTION_BUSY', 503));
  openSavedStory(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Search the web'));
  fireEvent.click(screen.getByText('Generate'));
  await screen.findByText('The AI service is busy.');
  expect(jest.mocked(loadSourceSnapshot).mock.calls[0][2]).toMatchObject({ allowWebSearch: true });
  // That read searched the web, which the deck never did. It says nothing about the deck's page.
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Edit story'));
  // The story editor reads the page again, under the deck's settings.
  await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledTimes(2));
  expect(jest.mocked(loadSourceSnapshot).mock.calls[1][2]).toMatchObject({ allowWebSearch: false });
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  expect(screen.getByTestId('source-changed').textContent).toBe('false');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
});

test('a generation under the deck’s own settings still reports a changed page when it fails', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  run.mockRejectedValue(new PresentationAPIError('The AI service is busy.', 'AI_EXECUTION_BUSY', 503));
  openSavedStory(true, { options: savedOptions });
  await preview();
  fireEvent.click(screen.getByText('Generate'));
  await screen.findByText('The AI service is busy.');
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const webOptions = { ...savedOptions, allowWebSearch: true };

test('a deck whose web results have expired opens its story editor blocked and searches nothing', async () => {
  openSavedStory(true, { options: webOptions, createdAt: minutesAgo(61) });
  await preview();
  // The preview stays as it is: the editor is where the story plan is explained.
  expect(screen.getByTestId('story-block').textContent).toBe('none');
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('story');
  expect(screen.getByTestId('story-block').textContent).toBe('web-results-expired');
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  // Saving would search the web again, for results that cannot be the deck's.
  expect(screen.getByTestId('outline-error').textContent).toBe(WEB_RESULTS_EXPIRED_MESSAGE);
  await act(async () => undefined);
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
  fireEvent.click(screen.getByText('Discard story'));
  expect(screen.getByTestId('story-block').textContent).toBe('none');
});

test('a deck with current web results saves its story with the one read that saving makes', async () => {
  openSavedStory(true, { options: webOptions, createdAt: minutesAgo(5) });
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('story-block').textContent).toBe('none');
  await act(async () => undefined);
  // Opening the editor never starts a web search.
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(loadSourceSnapshot).toHaveBeenCalledTimes(1);
  expect(jest.mocked(loadSourceSnapshot).mock.calls[0][2]).toMatchObject({ allowWebSearch: true });
});

test('web results that expire while the story is edited are reported at save, without a search', async () => {
  openSavedStory(true, { options: webOptions, createdAt: minutesAgo(59) });
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('story-block').textContent).toBe('none');
  fireEvent.click(screen.getByText('Change story'));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60_000);

  try {
    fireEvent.click(screen.getByText('Accept story'));
    expect(screen.getByTestId('outline-error').textContent).toBe(WEB_RESULTS_EXPIRED_MESSAGE);
  } finally {
    clock.mockRestore();
  }

  await act(async () => undefined);
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

test('a source that no longer matches a deck made with web search may be its web results', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  openSavedStory(true, { options: webOptions, createdAt: minutesAgo(5) });
  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() =>
    expect(screen.getByTestId('outline-error').textContent).toBe(
      'The page changed or this presentation’s web results expired. Start a new presentation from the page.'
    )
  );
  expect(run).not.toHaveBeenCalled();
});

const otherPageDeck = { ...deck, source: undefined, sourceRevision: 'another-page' };
const openShared = (shared: SavedDeck) =>
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite initialDeck={shared} />);

test('a deck that Share opened from another page says so instead of reporting a changed page', async () => {
  const lookup = pending<boolean>();

  jest.mocked(deckBelongsToPage).mockReturnValue(lookup.promise);
  openShared(otherPageDeck);
  await waitFor(() => expect(screen.getByTestId('can-edit').textContent).toBe('true'));
  // Showing the deck asks nothing: only its story is tied to the page it was made from.
  expect(deckBelongsToPage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Edit story'));
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
  expect(jest.mocked(deckBelongsToPage).mock.calls[0].slice(0, 2)).toEqual([
    { workspaceId: 'workspace', pageId: 'page' }, deck.id,
  ]);
  // This page's evidence differs from the deck's. Until the deck's page is known, that is not called a change.
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  expect(screen.getByTestId('story-block').textContent).toBe('pending');
  await act(async () => lookup.resolve(false));
  expect(screen.getByTestId('story-block').textContent).toBe('other-page');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  // The answer is kept: leaving the editor does not ask again.
  fireEvent.click(screen.getByText('Discard story'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(screen.getByTestId('story-block').textContent).toBe('other-page');
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
});

test('a save refused before the page of a Share deck is known gives way to the actual reason', async () => {
  const lookup = pending<boolean>();

  jest.mocked(deckBelongsToPage).mockReturnValue(lookup.promise);
  openShared(otherPageDeck);
  await waitFor(() => expect(screen.getByTestId('can-edit').textContent).toBe('true'));
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(screen.getByTestId('outline-error').textContent).toContain('The source changed'));
  expect(run).not.toHaveBeenCalled();
  await act(async () => lookup.resolve(false));
  expect(screen.getByTestId('story-block').textContent).toBe('other-page');
  // Nothing changed on this page: the deck belongs to another one.
  expect(screen.getByTestId('outline-error').textContent).toBe('');
  expect(screen.getByTestId('draft').textContent).toBe('Edited title');
});

test('a deck that Share opened from this page keeps the changed-page report', async () => {
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  openShared({ ...deck, source: undefined });
  await waitFor(() => expect(screen.getByTestId('can-edit').textContent).toBe('true'));
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  await waitFor(() => expect(screen.getByTestId('story-block').textContent).toBe('none'));
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
});

test('a deck from another page that used web search is named without reading this page', async () => {
  jest.mocked(deckBelongsToPage).mockResolvedValue(false);
  openShared({ ...otherPageDeck, options: webOptions, createdAt: minutesAgo(5) });
  await waitFor(() => expect(screen.getByTestId('can-edit').textContent).toBe('true'));
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('story-block').textContent).toBe('other-page'));
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
});

test('when the page of a Share deck cannot be looked up, its story is checked like any other deck’s', async () => {
  jest.mocked(deckBelongsToPage).mockRejectedValue(new Error('offline'));
  jest.mocked(loadSourceSnapshot).mockResolvedValue(changedSource);
  openShared({ ...deck, source: undefined });
  await waitFor(() => expect(screen.getByTestId('can-edit').textContent).toBe('true'));
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('source-changed').textContent).toBe('true'));
  await waitFor(() => expect(screen.getByTestId('story-block').textContent).toBe('none'));
  expect(deckBelongsToPage).toHaveBeenCalledTimes(1);
});

test('a reader is never asked which page a Share deck belongs to', async () => {
  // This page's evidence differs from the deck's, which sends an editor's studio to look the deck up.
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} initialDeck={otherPageDeck} />);
  await waitFor(() => expect(screen.getByTestId('allowance').textContent).toBe('12'));
  expect(screen.getByTestId('source-changed').textContent).toBe('true');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  // A reader cannot change the story, so the answer would change nothing for them.
  expect(screen.getByTestId('story-block').textContent).toBe('none');
  expect(deckBelongsToPage).not.toHaveBeenCalled();
});

test('closing the studio stops the evidence read its story editor started', async () => {
  jest.mocked(loadSourceSnapshot).mockReturnValueOnce(pendingSource().promise);
  const view = openSavedStory();

  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  const signal = jest.mocked(loadSourceSnapshot).mock.calls[0][3]!;

  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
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

test('a deck shown without a page read cannot open a source and does not blame the page', async () => {
  const onSource = jest.fn();

  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite initialDeck={olderDeck} onSource={onSource} />);
  await preview();
  fireEvent.click(screen.getByText('Open source 1'));
  expect(screen.getByRole('dialog').textContent).toContain('This source cannot be opened from here.');
  expect(screen.getByRole('dialog').textContent).not.toContain('not found');
  expect(screen.getByRole('dialog').textContent).not.toContain(cellId);
  expect(onSource).not.toHaveBeenCalled();
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
});

const reopenedDeck = { ...deck, source: undefined };

test('a deck shown before the studio has loaded cannot edit its story until the status arrives', async () => {
  let finishLoad!: (value: unknown) => void;

  jest.mocked(loadPresentation).mockReturnValueOnce(new Promise((resolve) => { finishLoad = resolve; }) as never);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite initialDeck={reopenedDeck} />);
  // Share already read the deck, so it is shown at once. Saving a story needs the status still loading.
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(screen.getByTestId('deck').textContent).toBe('saved-deck:1');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  await act(async () => finishLoad({ status, session: null, styles: [] }));
  expect(screen.getByTestId('can-edit').textContent).toBe('true');
  fireEvent.click(screen.getByText('Edit story'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(run.mock.calls[0][0]).toMatchObject({ storyPlan: { title: 'Edited title' } });
});

test('a deck whose studio failed to load stays read-only instead of offering a save that does nothing', async () => {
  jest.mocked(loadPresentation).mockRejectedValueOnce(new Error('offline'));
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite initialDeck={reopenedDeck} />);
  await screen.findByText('Some presentation controls are unavailable. Close and reopen to try again.');
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(screen.getByTestId('can-edit').textContent).toBe('false');
  fireEvent.click(screen.getByText('Edit story'));
  expect(screen.getByTestId('stage').textContent).toBe('preview');
  expect(loadSourceSnapshot).not.toHaveBeenCalled();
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
  const saving = pendingSource();

  // The editor's own read answers at once; the read that Save starts is the one still pending.
  jest.mocked(loadSourceSnapshot).mockResolvedValueOnce(source).mockReturnValueOnce(saving.promise);
  const view = openSavedStory();

  await preview();
  fireEvent.click(screen.getByText('Edit story'));
  await waitFor(() => expect(screen.getByTestId('evidence').textContent).toBe('loaded'));
  fireEvent.click(screen.getByText('Change story'));
  fireEvent.click(screen.getByText('Accept story'));
  await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledTimes(2));
  view.rerender(<PresentationStudio workspaceId='workspace' userId='user' snapshot={deferredSource} canWrite={false} />);
  await act(async () => saving.resolve(source));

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

const savedMapArtifact = {
  ...reference, sourceRevision: source.revision, origin: 'ai',
  content: { nodes: [{ id: 'root', parentId: null, label: 'Source', summary: '', sourceIds: [] }], warnings: [] },
  mapStyle: { structure: 'two-sided', branchLine: 'curved' },
};

/** A studio opened for slides, as the page menu opens it: its load skips the saved map. */
async function openSlidesThenMindMap(narrative: typeof reference | null) {
  jest.mocked(uiOptions).mockReturnValue({ includeProperties: true, slideCountMode: 'auto', slideCount: 8 } as never);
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
  const saved = pendingSource() as unknown as { promise: Promise<undefined>; resolve: (value: undefined) => void };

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
