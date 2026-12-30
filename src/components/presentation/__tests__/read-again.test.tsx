import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import {
  analyzePresentationTemplate, assessPresentation, createGenerationRunner, importPresentationTemplate, loadPresentation,
  loadSourceSnapshot, reviewedStyleToStyle, saveSession, themeToStyle, tryOpenReusableGeneration,
} from '../presentation-client';
import PresentationStudio from '../PresentationStudio';

import type { StoredSession, Theme } from '../server-contract';
import type { PageSnapshot, SavedDeck } from '../types';

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => undefined }));
jest.mock('../presentation-client', () => ({
  ...jest.requireActual('../presentation-client'),
  analyzePresentationTemplate: jest.fn(),
  assessPresentation: jest.fn(),
  createGenerationRunner: jest.fn(),
  importPresentationTemplate: jest.fn(),
  loadPresentation: jest.fn(),
  loadSourceSnapshot: jest.fn(),
  saveSession: jest.fn(),
  tryOpenReusableGeneration: jest.fn(),
}));
jest.mock('../useReusableGeneration', () => ({ useReusableGeneration: () => ({ checking: false, refresh: jest.fn() }) }));
jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const page = {
  pageId: 'page', title: 'Page', revision: 'revision', kind: 'document', blocks: [], properties: [], warnings: [],
  serverSource: { revision: 'revision' },
} as unknown as PageSnapshot;
const theme: Theme = {
  id: 'brand', name: 'Brand', description: '', color: '#112233', background: '#FFFFFF', textColor: '#112233',
  font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const upload = reviewedStyleToStyle({
  reference: { id: 'upload', version: 1 }, theme, templateSlides: [],
  analysis: { name: 'Brand', description: 'Calm', guidelines: 'Space' },
}, true);
const deck: SavedDeck = {
  id: 'deck', version: 1, sourceRevision: 'revision', createdAt: '', style: themeToStyle(theme),
  plan: {
    title: 'Saved story',
    slides: [{ id: 'slide', title: 'Title', message: '', points: [], layout: 'title', sourceIds: [], notes: '', warnings: [] }],
  },
};
const session: StoredSession = {
  workspaceId: 'workspace', actorId: 'user', revision: 3, updatedAt: '',
  payload: { artifact: null, narrative: null, style: null, options: {}, mapStyle: { structure: 'right-facing', branchLine: 'rounded' } },
} as unknown as StoredSession;
const status = {
  plan: 'paid', isPro: true, promptBundleVersion: 'bundle', remainingSlides: 20, maxSlides: 20, themes: [],
  usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
  aiResponses: { accountingReady: true, limit: null, remaining: null },
};
const missing = { status, session, styles: [], warnings: [], unopened: false, unreadable: 'We couldn’t load everything.' };
const found = { ...missing, unreadable: '', deck };
const unsaved = { ...missing, session: undefined, warnings: ['Changes to settings won’t be saved.'] };

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });

  return { promise, resolve };
}

/** The next read by the panel stays open until the test answers it. */
function nextRead() {
  const read = pending<unknown>();

  jest.mocked(loadPresentation).mockReturnValueOnce(read.promise as never);
  return (answer: unknown) => act(async () => read.resolve(answer));
}

const studio = (pageId = 'page', canWrite = true) => (
  <PresentationStudio workspaceId='workspace' userId='user' snapshot={{ ...page, pageId }} canWrite={canWrite} />
);
const again = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' });
const generate = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' });
const brief = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Additional instructions' });
const type = (value: string) => fireEvent.change(brief(), { target: { value } });
const open = async (canWrite = true, first: object = missing) => {
  jest.mocked(loadPresentation).mockResolvedValueOnce(first as never);
  const view = render(studio('page', canWrite));

  await screen.findByText(/couldn’t load everything/);
  return view;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(saveSession).mockImplementation(async (_scope, revision, payload) => ({ ...session, revision: revision + 1, payload }));
  jest.mocked(loadSourceSnapshot).mockResolvedValue(page);
  jest.mocked(tryOpenReusableGeneration).mockResolvedValue(null);
  jest.mocked(assessPresentation).mockResolvedValue({ assessment: { condition: 'clear', recommendedSlideCount: 4 } } as never);
});

test('keeps the settings on screen and a brief that was not saved yet', async () => {
  await open();
  type('Seven slides for the board');
  const answer = nextRead();

  fireEvent.click(again());
  expect(brief().value).toBe('Seven slides for the board');
  expect(again().disabled).toBe(true);
  expect(generate().disabled).toBe(true);
  expect(screen.getByText('Checking for a saved presentation…')).toBeTruthy();
  await answer(missing);
  expect(brief().value).toBe('Seven slides for the board');
  expect(again().disabled).toBe(false);
  expect(generate().disabled).toBe(false);
  await waitFor(() => expect(saveSession).toHaveBeenCalledTimes(1));
  expect(jest.mocked(saveSession).mock.calls[0][2].options.instructions).toBe('Seven slides for the board');
});

test('keeps a template under review and lists the templates that came back', async () => {
  const saved = { ...upload, id: 'saved', name: 'Company', templateName: 'Company', requiresReview: false };

  jest.mocked(importPresentationTemplate).mockResolvedValue(upload);
  jest.mocked(analyzePresentationTemplate).mockResolvedValue(upload);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Import template' }));
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [new File(['x'], 'brand.pptx')] } });
  fireEvent.change(await screen.findByLabelText('Template name'), { target: { value: 'Board template' } });
  const answer = nextRead();

  fireEvent.click(again());
  await answer({ ...missing, unreadable: '', styles: [saved] });
  expect(screen.getByLabelText<HTMLInputElement>('Template name').value).toBe('Board template');
  expect(screen.getByText('Saved templates')).toBeTruthy();
  expect(screen.queryByText(/couldn’t load everything/)).toBeNull();
});

test.each([
  ['brings back the template of slides that opened without it', false],
  ['does not bring back a template that was removed meanwhile', true],
])('%s', async (_, removed) => {
  const cover = { id: 'cover', title: 'Cover', text: '', textSlots: {}, elements: [] };
  const opened = (templateSlides: typeof cover[]) => ({
    ...deck,
    options: { audience: '', instructions: '', allowWebSearch: false, includeProperties: false, designMode: 'template' },
    style: reviewedStyleToStyle({ reference: { id: 'brand', version: 2 }, theme, templateSlides }),
  });

  await open(true, { ...missing, deck: opened([]) });
  fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
  type('Seven slides for the board');
  expect(screen.queryByLabelText('Template name')).toBeNull();
  if (removed) fireEvent.click(screen.getByRole('button', { name: 'Remove template' }));
  const answer = nextRead();

  fireEvent.click(again());
  await answer({ ...found, deck: opened([cover]) });
  expect(screen.queryAllByLabelText('Template name')).toHaveLength(removed ? 0 : 1);
  expect(brief().value).toBe('Seven slides for the board');
});

test('waits while a click on Generate is being prepared', async () => {
  const run = jest.fn().mockReturnValue(new Promise(() => undefined));
  const sources = pending<PageSnapshot>();

  jest.mocked(createGenerationRunner).mockReturnValue(run);
  jest.mocked(loadSourceSnapshot).mockReturnValue(sources.promise);
  await open();
  fireEvent.click(generate());
  expect(screen.getByText('Reading your sources…')).toBeTruthy();
  expect(again().disabled).toBe(true);
  fireEvent.click(again());
  await act(async () => sources.resolve(page));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(again().disabled).toBe(true);
  expect(loadPresentation).toHaveBeenCalledTimes(1);
});

test('is available again when the preparation ends without a generation', async () => {
  jest.mocked(assessPresentation).mockRejectedValue(new Error('Analysis unavailable'));
  await open();
  fireEvent.click(generate());
  expect(again().disabled).toBe(true);
  await screen.findByText('Analysis unavailable');
  expect(again().disabled).toBe(false);
});

test.each([
  ['opens the deck that came back', false, true, 0],
  ['opens and selects a deck of the member that the session does not know yet', true, true, 1],
  ['only opens such a deck for a reader', true, false, 0],
])('%s', async (_, unopened, canWrite, saves) => {
  await open(canWrite);
  const answer = nextRead();

  fireEvent.click(again());
  await answer({ ...found, unopened });
  expect(screen.getByRole('heading', { name: 'Saved story' })).toBeTruthy();
  expect(screen.queryByText(/couldn’t load everything/)).toBeNull();
  await act(async () => undefined);
  expect(saveSession).toHaveBeenCalledTimes(saves);
  if (saves) expect(jest.mocked(saveSession).mock.calls[0][2].artifact).toEqual({ id: 'deck', version: 1 });
});

test.each([
  ['are saved once the session can be read', missing, 1],
  ['keep the warning while the session cannot be read', unsaved, 0],
])('settings that could not be read %s', async (_, second, saves) => {
  await open(true, unsaved);
  const answer = nextRead();

  fireEvent.click(again());
  await answer(second);
  expect(screen.queryAllByText(/won’t be saved/)).toHaveLength(1 - saves);
  type('Seven slides for the board');
  await act(async () => new Promise((resolve) => setTimeout(resolve, 700)));
  expect(saveSession).toHaveBeenCalledTimes(saves);
});

test('reports a failed read and can be used once more', async () => {
  await open();
  jest.mocked(loadPresentation).mockRejectedValueOnce(new Error('No connection.'));
  fireEvent.click(again());
  await screen.findByText('No connection.');
  const answer = nextRead();

  fireEvent.click(again());
  expect(screen.queryByText('No connection.')).toBeNull();
  await answer(found);
  expect(screen.getByRole('heading', { name: 'Saved story' })).toBeTruthy();
});

test('ignores an answer for the previous page', async () => {
  const view = await open();
  const answer = nextRead();

  fireEvent.click(again());
  jest.mocked(loadPresentation).mockResolvedValueOnce({ ...missing, unreadable: '' } as never);
  view.rerender(studio('next-page'));
  await waitFor(() => expect(generate().disabled).toBe(false));
  await answer(found);
  expect(screen.queryByRole('heading', { name: 'Saved story' })).toBeNull();
  expect(generate().disabled).toBe(false);
});
