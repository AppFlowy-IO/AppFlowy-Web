import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { useState } from 'react';

import { loadSavedDeck } from '../presentation-client';
import PresentationShell from '../PresentationShell';
import PresentationStudio from '../PresentationStudio';

import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { SlideHistoryEntry } from '../server-contract';
import type { PageSnapshot, SavedDeck } from '../types';
import type { AxiosRequestConfig } from 'axios';

const mockRequest = jest.fn();

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 0, userId: 'member' }),
  isTokenSessionCurrent: () => true,
}));
jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));

/** A result as the server keeps it, with the brief it was made from. */
type Result = SlideHistoryEntry & { brief?: string };

const page: PageSnapshot = { pageId: 'page', title: 'Page', revision: 'revision', kind: 'document', blocks: [], properties: [], warnings: [] };
const theme = {
  id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF', textColor: '#112233',
  font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', slideCount: null, instructions: '', tone: 'auto',
  contentDensity: 'auto', reviewOutline: false, includeProperties: false, templateReuse: 'auto',
};
const thisYear = new Date().getFullYear();
const at = (month: number, day: number, hour: number, minute: number, year = thisYear) => new Date(year, month - 1, day, hour, minute).toISOString();
const result = (version: number, title: string, createdAt: string, more: Partial<Result> = {}): Result => ({
  id: 'deck', version, title, createdAt, latest: false, slideCount: 3, pageIds: ['page'], edit: false, own: true, canDelete: more.own !== false, ...more,
});
const refusal = (status: number, reason?: string) => ({
  isAxiosError: true,
  response: { status, headers: {}, data: reason ? { code: 1008, message: reason, reason, retryable: false } : '' },
});

/** What the server knows about the page. The newest result comes first. */
let results: Result[];
let pageRevision: string;
/** Answers a request instead of the server, if it returns something. */
let instead: (path: string, params: Record<string, unknown>) => unknown;

function serve({ method, url, params = {}, data }: AxiosRequestConfig): unknown {
  const path = url!.replace('/api/presentation/workspace', '');
  const [, id, part] = /^\/artifacts\/([^/]+)\/?(.*)$/.exec(path) ?? [];

  if (path === '/slides/history') {
    const start = Number(params.after ?? 0);
    const items = results.slice(start, start + params.limit).map(({ brief: _, ...entry }) => entry);

    return { items, nextCursor: items.length === params.limit ? String(start + params.limit) : null };
  }

  if (path === '/status') return {
    plan: 'paid', isPro: true, promptBundleVersion: 'bundle', remainingSlides: 20, maxSlides: 20, themes: [theme], slideSchemas: [1],
    usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 }, aiResponses: { accountingReady: true, limit: null, remaining: null },
  };
  if (path === '/decks') return { items: results.filter((entry) => entry.latest).map(({ id, version, createdAt, own }) => ({ id, version, createdAt, own, kind: 'deck' })), nextCursor: null };
  if (path === '/session') return {
    workspaceId: 'workspace', actorId: 'member', revision: 1, updatedAt: '',
    payload: method === 'PUT' ? data.session : { artifact: null, narrative: null, style: null, options, mapStyle: { structure: 'two-sided', branchLine: 'curved' } },
  };
  if (path === '/sources') return {
    schemaVersion: 1, title: 'Page', revision: pageRevision, blocks: [], assets: [], databaseViews: [], references: {}, dependencyRevisions: [], coverage: [],
    sources: [{ pageId: 'page', title: 'Page', kind: 'document', revision: 'native', original: null }],
  };
  if (path === '/slides/assess') return { assessment: { condition: 'concise', recommendedSlideCount: 3 }, sourceRevision: pageRevision, promptBundleVersion: 'bundle', coverage: [] };
  if (path === '/generate') {
    const replaced = data.artifact && results.find((entry) => entry.id === data.artifact.id && entry.latest);

    if (data.artifact && replaced?.version !== data.artifact.version) throw refusal(409, 'ARTIFACT_VERSION_CONFLICT');
    if (replaced) replaced.latest = false;
    results = [result((replaced?.version ?? 0) + 1, 'The new plan', at(12, 23, 15, 30), { id: data.artifact?.id ?? 'new-deck', latest: true }), ...results];
    return { id: 'job', kind: 'slides', state: 'succeeded', artifactId: results[0].id, resultVersion: results[0].version };
  }

  if (path === '/download') return { id: 'export', kind: 'export', state: 'failed' };
  if (method === 'DELETE') {
    const gone = results.find((item) => item.id === id && part === `versions/${item.version}`);

    if (!gone) throw refusal(404, 'RESOURCE_NOT_FOUND');
    results = results.filter((item) => item !== gone);
    const before = results.find((item) => item.id === id);

    if (gone.latest && before) before.latest = true;
    return { deleted: true };
  }

  if (!id) return path === '/styles' ? { items: [], nextCursor: null } : null;

  const entry = results.find((item) => item.id === id && (params.version ? item.version === params.version : item.latest));

  if (part === 'feedback') return data ?? { version: params.version, rating: entry?.rating ?? null };
  if (!entry) throw refusal(404, 'RESOURCE_NOT_FOUND');
  if (part === 'scene') return { schemaVersion: 1, width: 1280, height: 720, title: entry.title, theme, style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, warnings: [], slides: [] };
  return {
    id, version: entry.version, workspaceId: 'workspace', sourceRevision: 'revision', origin: 'ai', createdAt: entry.createdAt,
    options: { ...options, instructions: entry.brief ?? '' },
    content: {
      schemaVersion: 1, title: entry.title,
      slides: Array.from({ length: entry.slideCount }, (_, index) => ({
        id: `slide-${index}`, title: `Slide ${index + 1} of version ${entry.version}`, layout: 'title', message: '', points: [], sourceIds: ['block'], notes: `Note ${index + 1} of version ${entry.version}`, warnings: [],
      })),
    },
  };
}

const requests = (path: string) => mockRequest.mock.calls.map(([config]) => config as AxiosRequestConfig).filter(({ url }) => url!.endsWith(path));
const reads = () => requests('/slides/history').map(({ params }) => [params.after, params.limit]);
const forget = () => mockRequest.mockClear();

const onClose = jest.fn();

/** The dialog of a page as the app shows it. */
function Page({ deck, canWrite = true }: { deck?: SavedDeck; canWrite?: boolean }) {
  const [setup, setSetup] = useState(false);

  return (
    <PresentationShell setup={setup} preview onClose={onClose}>
      <PresentationStudio workspaceId='workspace' userId='member' snapshot={page} canWrite={canWrite} initialDeck={deck} onSetupChange={setSetup} />
    </PresentationShell>
  );
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const history = () => screen.queryByRole('button', { name: 'History' });
// Queries by role are slow in a long list.
const list = () => document.querySelector<HTMLElement>('.ps-history');
const text = (element?: Element | null) => element?.textContent!.replace(/\s+/g, ' ');
const rows = () => [...list()!.querySelectorAll('li')].map(text);
const told = (role: 'alert' | 'status') => list()!.querySelector<HTMLElement>(`[role='${role}']`);
const title = () => text(document.querySelector('.ps-preview-title h2'));
const subtitle = () => text(document.querySelector('.ps-preview-title p'));
/** The button that opens the version with this title. */
const row = (name: string) => within(list()!).getByRole<HTMLButtonElement>('button', { name: (text) => text.startsWith(name) });
/** These buttons of all rows. */
const openers = () => [...list()!.querySelectorAll<HTMLButtonElement>('.ps-history-row > button:first-child')];

/** Lets the page take in the answers that are there. */
const settle = () => act(async () => undefined);

async function open(canWrite?: boolean) {
  render(<Page canWrite={canWrite} />);
  await waitFor(() => expect(title()).toBe(results[0].title));
  await waitFor(() => expect(requests('/slides/history')).toHaveLength(1));
  await settle();
}

async function openList() {
  fireEvent.click(history()!);
  await waitFor(() => expect(told('status')).toBeNull());
}

async function show(name: string) {
  await openList();
  fireEvent.click(row(name));
  await waitFor(() => expect(list()).toBeNull());
  await settle();
}

const dots = (name: string) => list()!.querySelector<HTMLButtonElement>(`[aria-label^='More · ${name} · ']`)!;
const items = () => [...document.querySelectorAll<HTMLElement>('[role=menu] [role=menuitem]')];

/** Opens the menu with the keyboard, because jsdom does not know the pointer events that open it. */
async function openMenu(name: string) {
  dots(name).focus();
  fireEvent.keyDown(dots(name), { key: 'Enter' });
  await waitFor(() => expect(items()).not.toEqual([]));
}

async function choose(name: string, action: 'Download' | 'Delete') {
  await openMenu(name);
  fireEvent.click(items().find((item) => text(item) === action)!);
  await waitFor(() => expect(items()).toEqual([]));
}

const question = () => document.querySelector<HTMLElement>('[data-slot=dialog-content]');
const answer = (name: string) => [...question()!.querySelectorAll('button')].find((item) => text(item) === name)!;

/** Deletes a version and waits until the page shows what is left. */
async function remove(name: string) {
  await choose(name, 'Delete');
  fireEvent.click(answer('Delete'));
  await waitFor(() => expect(question()).toBeNull());
  await settle();
}

const deletions = () => mockRequest.mock.calls.filter(([{ method }]) => method === 'DELETE').map(([{ url }]) => url.split('/artifacts/')[1]);

beforeAll(() => {
  window.ResizeObserver = class { observe() { /* jsdom has no layout. */ } unobserve() { /* jsdom has no layout. */ } disconnect() { /* jsdom has no layout. */ } };
  Element.prototype.scrollIntoView = jest.fn();
  Object.assign(crypto, { randomUUID: () => '00000000-0000-4000-8000-000000000001' });
});

beforeEach(() => {
  sessionStorage.clear();
  onClose.mockClear();
  pageRevision = 'revision';
  instead = () => undefined;
  results = [
    result(3, 'Open in May', at(12, 23, 14, 5), { latest: true, brief: 'For the council' }),
    result(2, 'A shorter plan', at(12, 23, 9, 2), { edit: true, slideCount: 2, brief: 'Two slides' }),
    result(1, 'First ideas', at(11, 30, 16, 30, thisYear - 1), { slideCount: 1 }),
  ];
  mockRequest.mockReset().mockImplementation(async (config: AxiosRequestConfig) => {
    if (config.responseType === 'blob' && config.url?.endsWith('/exports/export/download')) {
      return { status: 200, headers: {}, data: new Blob(['pptx']) };
    }

    const answer = (await instead(config.url!.replace('/api/presentation/workspace', ''), config.params ?? {})) ?? serve(config);

    return { status: 200, headers: {}, data: { code: 0, data: answer } };
  });
});

test('a deck that was opened from Share, perhaps of another page, has no history here', async () => {
  const shared = await loadSavedDeck({ workspaceId: 'workspace', pageId: 'page' }, 'deck', 3);

  render(<Page deck={shared} />);
  await waitFor(() => expect(title()).toBe('Open in May'));
  await settle();
  expect(reads()).toEqual([]);
  expect(history()).toBeNull();
});

describe('the button', () => {
  test('stands there for a single result too, which has a menu as well', async () => {
    results = [results[0]];
    await open();
    await openList();
    expect(rows()).toEqual(['Open in May Latest 3 slides · Dec 23, 2:05 PM']);
  });

  test('is hidden when the server does not know the route', async () => {
    instead = (path) => { if (path === '/slides/history') throw refusal(404); };

    await open();
    expect(history()).toBeNull();
  });

  test('costs one small question, and the list is read only when it opens', async () => {
    await open();
    expect(history()!.getAttribute('aria-expanded')).toBe('false');
    expect(reads()).toEqual([[undefined, 2]]);
    expect(list()).toBeNull();
    // The settings and back: the page still opens with the same deck.
    fireEvent.click(button('Regenerate'));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to presentation' }));
    await openList();
    expect(reads()).toEqual([[undefined, 2], [undefined, 30]]);
    expect(history()!.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Presentation history' })).toBe(list());
    // A screen reader reads nothing outside the open dialog.
    expect(list()!.closest('[aria-modal=true]')).toBeTruthy();
  });

  test('does not hold the deck back', async () => {
    instead = (path) => (path === '/slides/history' ? new Promise(() => undefined) : undefined);
    await open();
    expect(title()).toBe('Open in May');
    expect(button('Present').disabled).toBe(false);
    expect(history()).toBeNull();
  });
});

describe('a row', () => {
  test('tells what it opens', async () => {
    results.splice(1, 0, result(7, 'Budget', at(12, 22, 17, 41), { id: 'other', latest: true, own: false, rating: 'down' }));
    results[0].rating = 'up';
    await open();
    await openList();
    expect(rows()).toEqual([
      'Open in May Latest 3 slides · Dec 23, 2:05 PM',
      'Budget 3 slides · Dec 22, 5:41 PM · By another member',
      'A shorter plan 2 slides · Dec 23, 9:02 AM · Edited',
      `First ideas 1 slide · Nov 30, ${thisYear - 1}, 4:30 PM`,
    ]);
    expect(openers().map((item) => item.getAttribute('aria-current'))).toEqual(['true', null, null, null]);
    expect(within(row('Open in May')).getByRole('img', { name: 'Good presentation' })).toBeTruthy();
    expect(within(row('Budget')).getByRole('img', { name: 'Bad presentation' })).toBeTruthy();
    expect(within(row('A shorter plan')).queryByRole('img')).toBeNull();
  });

  test('has the date of the English that the member reads', async () => {
    const languages = jest.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE', 'en-GB', 'en']);

    await open();
    await openList();
    expect(rows()[0]).toBe('Open in May Latest 3 slides · 23 Dec, 14:05');
    languages.mockRestore();
  });
});

describe('an earlier version', () => {
  test('opens in place of the deck, with its own slides, notes, vote, export and presenter', async () => {
    await open();
    fireEvent.click(button('Next slide'));
    expect(screen.getByText('2 / 3')).toBeTruthy();
    const slides = screen.getByRole('navigation', { name: 'Slides' });
    const slide = document.querySelector('.ps-preview-main')!;

    slides.scrollTop = slides.scrollLeft = slide.scrollTop = 300;
    forget();
    await show('A shorter plan');
    expect([slides.scrollTop, slides.scrollLeft, slide.scrollTop]).toEqual([0, 0, 0]);
    expect(title()).toBe('A shorter plan');
    expect(subtitle()).toBe('Earlier version · Dec 23, 9:02 AMBack to latest');
    expect(screen.getByText('1 / 2')).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Slides' })).getAllByRole('button')).toHaveLength(2);
    expect(screen.getByText('Note 1 of version 2')).toBeTruthy();
    await waitFor(() => expect(requests('/feedback').map(({ params }) => params)).toEqual([{ version: 2 }]));
    fireEvent.click(button('Good presentation'));
    await waitFor(() => expect(button('Good presentation').getAttribute('aria-pressed')).toBe('true'));
    await settle();
    expect(requests('/artifacts/deck/feedback').at(-1)).toMatchObject({ method: 'PUT', data: { version: 2, rating: 'up' } });
    // The page still opens with its own deck the next time.
    expect(requests('/session')).toEqual([]);

    await openList();
    expect(row('A shorter plan').getAttribute('aria-current')).toBe('true');
    expect(rows()[0]).toContain('Latest');
    expect(row('Open in May').getAttribute('aria-current')).toBeNull();
    fireEvent.click(row('A shorter plan'));
    expect(list()).toBeNull();

    fireEvent.click(button('Present'));
    expect(text(document.querySelector('.ps-presenter'))).toMatch(/^A shorter plan.*1 \/ 2/);
    fireEvent.click(button('Exit presentation'));
    fireEvent.click(await screen.findByRole('button', { name: 'Export PPTX' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Download PowerPoint (.pptx)' }));
    await waitFor(() => expect(requests('/download').map(({ data }) => data.artifact)).toEqual([{ id: 'deck', version: 2 }]));
  });

  test.each([
    ['its button', async () => fireEvent.click(button('Back to latest'))],
    ['the row of the latest', () => show('Open in May')],
  ])('gives way to the latest by %s without reading it again, and the typed settings are still there', async (_, back) => {
    await open();
    fireEvent.click(button('Regenerate'));
    const brief = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Additional instructions' });

    expect((await brief()).value).toBe('For the council');
    fireEvent.change(await brief(), { target: { value: 'For the neighbours' } });
    fireEvent.click(button('Back to presentation'));
    await show('A shorter plan');
    fireEvent.click(button('Regenerate'));
    expect((await brief()).value).toBe('Two slides');
    fireEvent.click(button('Back to presentation'));
    forget();
    await back();
    expect(title()).toBe('Open in May');
    expect(subtitle()).toBe('Paper · 3 slides · Saved presentation');
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to latest' })).toBeNull();
    // Only the vote on it is read.
    expect(mockRequest.mock.calls.map(([{ url }]) => url).filter((url) => /artifacts/.test(url) && !/feedback/.test(url))).toEqual([]);
    fireEvent.click(button('Regenerate'));
    expect((await brief()).value).toBe('For the neighbours');
  });

  /** Another tab makes a new version of the deck that this one shows. */
  const replaceElsewhere = () => {
    results[0].latest = false;
    results.unshift(result(4, 'Open in June', at(12, 23, 15, 0), { latest: true }));
  };

  test.each([
    ['the deck of the page', 3],
    ['the version that another tab has made of it meanwhile', 4],
  ])('is not replaced by a new result, but %s is', async (_, version) => {
    await open();
    if (version === 4) replaceElsewhere();
    await show('First ideas');
    fireEvent.click(button('Regenerate'));
    await waitFor(() => expect(button('Regenerate presentation').disabled).toBe(false));
    forget();
    fireEvent.click(button('Regenerate presentation'));
    await waitFor(() => expect(title()).toBe('The new plan'));
    expect(requests('/generate').map(({ data }) => data.artifact)).toEqual([{ id: 'deck', version }]);
    expect(subtitle()).toBe('Paper · 3 slides · Saved presentation');
    await waitFor(() => expect(reads()).toEqual([[undefined, 2]]));
    await openList();
    expect(rows().map((line) => line!.includes('Latest'))).toEqual([true, ...Array(version).fill(false)]);
    expect(row('The new plan').getAttribute('aria-current')).toBe('true');
  });

  test('is also the version that a new result has just replaced, before the server has listed that result', async () => {
    const answers: Array<(value?: unknown) => void> = [];
    const regenerate = async () => {
      fireEvent.click(button('Regenerate'));
      await waitFor(() => expect(button('Regenerate presentation').disabled).toBe(false));
      fireEvent.click(button('Regenerate presentation'));
      await waitFor(() => expect(title()).toBe('The new plan'));
    };

    await open();
    instead = (path) => (path === '/slides/history' ? new Promise((resolve) => { answers.push(resolve); }) : undefined);
    await regenerate();
    fireEvent.click(history()!);
    // The rows that are known would show the replaced version as the latest.
    expect(rows()).toEqual([]);
    expect(text(told('status'))).toBe('Loading history…');
    await act(async () => answers.forEach((give) => give()));
    expect(rows().map((line) => line!.includes('Latest'))).toEqual([true, false, false, false]);
    fireEvent.click(row('Open in May'));
    await waitFor(() => expect(subtitle()).toBe('Earlier version · Dec 23, 2:05 PMBack to latest'));
    await regenerate();
    expect(requests('/generate').map(({ data }) => data.artifact.version)).toEqual([3, 4]);
    await settle();
  });

  test('does not make a new result replace the deck of a page that has changed', async () => {
    pageRevision = 'edited';
    await open();
    expect(await screen.findByText(/^The page has changed/)).toBeTruthy();
    await show('First ideas');
    expect(screen.queryByText(/^The page has changed/)).toBeNull();
    fireEvent.click(button('Regenerate'));
    await waitFor(() => expect(button('Regenerate presentation').disabled).toBe(false));
    fireEvent.click(button('Regenerate presentation'));
    await waitFor(() => expect(title()).toBe('The new plan'));
    expect(requests('/generate').map(({ data }) => data.artifact)).toEqual([undefined]);
  });

  test('only shows its settings, and a change is saved without them', async () => {
    await open();
    await show('A shorter plan');
    fireEvent.click(button('Regenerate'));
    fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
    const saves = () => requests('/session').filter(({ method }) => method === 'PUT').map(({ data }) => data.session);

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({ artifact: null, options: { design: 'template', instructions: '' } });
  });

  test('leads back to the version that another tab has made meanwhile', async () => {
    results.forEach((entry) => { entry.slideCount = 3; });
    await open();
    replaceElsewhere();
    await show('First ideas');
    button('Back to latest').focus();
    fireEvent.click(button('Back to latest'));
    expect(title()).toBe('Open in June');
    expect(subtitle()).toBe('Paper · 3 slides · Saved presentation');
    // The button is gone, so the presentation takes its focus.
    expect(document.activeElement).toBe(document.querySelector('.ps-deck-preview'));
    await settle();
  });

  test('is also the deck of the page once another tab has replaced it', async () => {
    await open();
    await show('First ideas');
    replaceElsewhere();
    await show('Open in May');
    expect(subtitle()).toBe('Earlier version · Dec 23, 2:05 PMBack to latest');
    fireEvent.click(button('Back to latest'));
    expect(title()).toBe('Open in June');
    await settle();
  });

  test.each([
    ['a later deck of the member is what the page opens with now', true, 'Paper · 3 slides · Saved presentation'],
    ['a later deck of another member is not earlier', false, 'Other version · Dec 23, 6:00 PMBack to latest'],
  ])('%s', async (_, own, line) => {
    await open();
    results.unshift(result(1, 'Winter menu', at(12, 23, 18, 0), { id: 'other', latest: true, own }));
    await show('Winter menu');
    expect(title()).toBe('Winter menu');
    expect(subtitle()).toBe(line);
  });

  test('does not hide that the latest could not be opened, and the next try opens it', async () => {
    const failure = () => screen.queryByText(/couldn’t open the latest presentation/);
    let broken = true;

    results = [
      result(1, 'Winter menu', at(12, 23, 18, 0), { id: 'winter', latest: true }),
      ...results,
      result(1, 'A first draft', at(10, 2, 9, 0, thisYear - 1), { id: 'draft', latest: true }),
    ];
    instead = (path) => {
      if (broken && path.startsWith('/artifacts/winter')) throw refusal(503);
      // The member opened an older deck last.
      return path === '/session' ? { revision: 1, updatedAt: at(12, 23, 16, 0), payload: { artifact: { id: 'deck', version: 3 }, options } } : undefined;
    };

    render(<Page />);
    await waitFor(() => expect(title()).toBe('Open in May'));
    await waitFor(() => expect(history()).toBeTruthy());
    expect(failure()).toBeTruthy();
    await show('A first draft');
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(button('Try again').disabled).toBe(false));
    expect(title()).toBe('A first draft');
    expect(failure()).toBeTruthy();
    fireEvent.click(button('Back to latest'));
    expect(title()).toBe('Open in May');
    expect(failure()).toBeTruthy();
    await show('A first draft');
    broken = false;
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(title()).toBe('Winter menu'));
    expect(failure()).toBeNull();
    expect(subtitle()).toBe('Paper · 3 slides · Saved presentation');
  });
});

describe('the list', () => {
  const layout = (scrollHeight: number) => {
    jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
    jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  };

  const scrollTo = (top: number) => {
    list()!.scrollTop = top;
    fireEvent.scroll(list()!);
  };

  beforeEach(() => {
    results = Array.from({ length: 70 }, (_, index) => result(70 - index, `Plan ${70 - index}`, at(12, 23, 14, 5), { latest: !index }));
  });
  afterEach(() => jest.restoreAllMocks());

  test('starts with the known rows and reads on near its end', async () => {
    let give: (value?: unknown) => void = () => undefined;

    layout(1500);
    await open();
    instead = (path) => (path === '/slides/history' ? new Promise((resolve) => { give = resolve; }) : undefined);
    fireEvent.click(history()!);
    expect(rows()).toHaveLength(2);
    expect(text(told('status'))).toBe('Loading history…');
    await act(async () => give());
    expect(rows()).toHaveLength(30);
    expect(told('status')).toBeNull();
    scrollTo(800);
    expect(reads()).toEqual([[undefined, 2], [undefined, 30]]);
    scrollTo(950);
    expect(text(told('status'))).toBe('Loading history…');
    scrollTo(1100);
    await act(async () => give());
    expect(rows()).toHaveLength(60);
    scrollTo(1000);
    await act(async () => give());
    expect(rows()).toHaveLength(70);
    scrollTo(1100);
    expect(reads()).toEqual([[undefined, 2], [undefined, 30], ['30', 30], ['60', 30]]);
  });

  test('reads on by itself while it is too short to scroll', async () => {
    await open();
    await openList();
    await waitFor(() => expect(rows()).toHaveLength(70));
  });

  test('reads on when a deletion leaves it too short to scroll', async () => {
    layout(1500);
    await open();
    await openList();
    expect(rows()).toHaveLength(30);
    layout(500);
    await remove('Plan 69');
    await waitFor(() => expect(rows().length).toBeGreaterThan(30));
  });

  test('starts again from the top, without an error, when its cursor has expired', async () => {
    layout(1500);
    await open();
    await openList();
    instead = (path, { after }) => { if (path === '/slides/history' && after) throw refusal(400, 'INVALID_CURSOR'); };

    results.unshift(result(1, 'Winter menu', at(12, 23, 18, 0), { id: 'other', latest: true, own: false }));
    row('Plan 41').focus();
    scrollTo(1100);
    await waitFor(() => expect(rows()[0]).toContain('Winter menu'));
    expect(rows()).toHaveLength(30);
    expect(told('alert')).toBeNull();
    // The focused row is gone, but the keyboard stays in the list.
    expect(document.activeElement).toBe(list());
  });

  test('keeps its rows and the deck when it cannot read on, and tries again from there', async () => {
    layout(1500);
    await open();
    await openList();
    instead = (path) => { if (path === '/slides/history') throw refusal(503, 'POOL_EXHAUSTED'); };

    scrollTo(1100);
    await waitFor(() => expect(text(told('alert'))).toBe('Couldn’t load the history. Try again'));
    expect(document.body.textContent).not.toContain('POOL');
    expect(rows()).toHaveLength(30);
    expect(title()).toBe('Plan 70');
    instead = () => undefined;
    const again = within(told('alert')!).getByRole('button');

    again.focus();
    fireEvent.click(again);
    // The button is gone, but the keyboard stays in the list.
    expect(document.activeElement).toBe(list());
    await waitFor(() => expect(rows()).toHaveLength(60));
    expect(reads().slice(0, 4)).toEqual([[undefined, 2], [undefined, 30], ['30', 30], ['30', 30]]);
  });

  test('can be opened while nobody knows whether there is a history', async () => {
    instead = (path) => { if (path === '/slides/history') throw refusal(503); };

    await open();
    fireEvent.click(history()!);
    await waitFor(() => expect(text(told('alert'))).toBe('Couldn’t load the history. Try again'));
    results = [];
    instead = () => undefined;
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(text(told('status'))).toBe('No earlier versions yet.'));
    expect(title()).toBe('Plan 70');
  });
});

test('a version that was deleted or cannot be opened says so below its row, and the open deck stays', async () => {
  await open();
  await openList();
  results = results.filter((entry) => entry.version !== 2);
  fireEvent.click(row('A shorter plan'));
  await waitFor(() => expect(told('alert')).toBeTruthy());
  expect(rows()[1]).toBe('A shorter plan 2 slides · Dec 23, 9:02 AM · EditedThis version is no longer available.');
  expect(title()).toBe('Open in May');

  instead = (path) => { if (path === '/artifacts/deck/scene') throw refusal(400, 'UNSUPPORTED_RENDER_VERSION'); };

  fireEvent.click(row('First ideas'));
  await waitFor(() => expect(rows()[2]).toContain('Couldn’t open this version. Try again.'));
  expect(list()!.querySelectorAll('[role=alert]')).toHaveLength(1);
  expect(document.body.textContent).not.toContain('UNSUPPORTED');
  expect(title()).toBe('Open in May');
  instead = () => undefined;
  fireEvent.click(row('First ideas'));
  await waitFor(() => expect(title()).toBe('First ideas'));
  expect(list()).toBeNull();
  await settle();
});

test('the last of two clicks decides, and a closed list opens nothing', async () => {
  const slow: Array<(value?: unknown) => void> = [];

  await open();
  await openList();
  instead = (path, { version }) => (path === '/artifacts/deck' && version === 1 ? new Promise((resolve) => { slow.push(resolve); }) : undefined);
  fireEvent.click(row('First ideas'));
  fireEvent.click(row('A shorter plan'));
  await waitFor(() => expect(title()).toBe('A shorter plan'));
  await act(async () => slow[0]());
  expect(title()).toBe('A shorter plan');

  await openList();
  fireEvent.click(row('First ideas'));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(list()).toBeNull());
  await act(async () => slow[1]());
  expect(title()).toBe('A shorter plan');
});

test('a double click reads a version only once', async () => {
  let answer: (value?: unknown) => void;

  await open();
  await openList();
  instead = (path, { version }) => (path === '/artifacts/deck' && version === 1 ? new Promise((resolve) => { answer = resolve; }) : undefined);
  forget();
  fireEvent.click(row('First ideas'));
  fireEvent.click(row('First ideas'));
  await act(async () => answer());
  expect(title()).toBe('First ideas');
  expect(requests('/artifacts/deck')).toHaveLength(1);
});

const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

test('the arrows move over the rows, and Escape closes the list but not the presentation', async () => {
  await open();
  await openList();
  const focused = () => openers().findIndex((item) => item === document.activeElement);

  await waitFor(() => expect(focused()).toBe(0));
  for (const [key, index] of [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowDown', 2], ['ArrowUp', 1], ['End', 2], ['Home', 0], ['ArrowUp', 0]] as const) {
    // The browser does not scroll the list as well.
    expect(press(key)).toBe(false);
    expect(focused()).toBe(index);
  }

  // Tab leads to the three dots of a row. The arrows go on from that row.
  dots('First ideas').focus();
  press('ArrowUp');
  expect(focused()).toBe(1);
  press('Escape');
  await waitFor(() => expect(list()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(history()));
  expect(onClose).not.toHaveBeenCalled();
  press('Escape');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Escape closes the menu, the question, the list and the presentation, one after the other', async () => {
  await open();
  await openList();
  await openMenu('A shorter plan');
  press('Escape');
  await waitFor(() => expect(items()).toEqual([]));
  await openMenu('A shorter plan');
  const back = jest.fn();

  dots('A shorter plan').addEventListener('focus', back);
  fireEvent.click(items()[1]);
  await waitFor(() => expect(question()!.contains(document.activeElement)).toBe(true));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 10); }));
  // The closed menu does not take the focus back from the question.
  expect(back).not.toHaveBeenCalled();
  press('Escape');
  await waitFor(() => expect(question()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(dots('A shorter plan')));
  press('Escape');
  await waitFor(() => expect(list()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(history()));
  expect(onClose).not.toHaveBeenCalled();
  press('Escape');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Escape does not close the presentation while a new menu does not listen yet', async () => {
  const listen = document.addEventListener.bind(document);

  await open();
  await openList();
  const deaf = jest.spyOn(document, 'addEventListener').mockImplementation((type: string, ...rest: [EventListener]) => {
    if (type !== 'keydown') listen(type, ...rest);
  });

  await openMenu('A shorter plan');
  deaf.mockRestore();
  press('Escape');
  expect(items()).toHaveLength(2);
  expect(onClose).not.toHaveBeenCalled();
});

describe('the three dots of a row', () => {
  test.each([
    ['can edit the page and may delete the slides', true, true, ['Download', 'Delete']],
    ['can edit the page only', true, false, ['Download']],
    ['works with an older server, which cannot delete a version', true, undefined, ['Download']],
    ['can only read the page, but may delete the slides', false, true, ['Download (off)', 'Delete']],
  ])('offer what a member can do who %s', async (_, canWrite, canDelete, offered) => {
    results.forEach((entry, index) => { entry.canDelete = index === 1 ? canDelete : !canDelete; });
    await open(canWrite);
    await openList();
    forget();
    fireEvent.click(dots('A shorter plan'));
    await openMenu('A shorter plan');
    expect(items().map((item) => text(item)! + (item.getAttribute('aria-disabled') ? ' (off)' : ''))).toEqual(offered);
    fireEvent.click(items()[0]);
    await settle();
    // Nothing of this opens the version.
    expect(mockRequest).not.toHaveBeenCalled();
    expect(title()).toBe('Open in May');
  });

  test('are not there for a member who can do neither', async () => {
    results[1].canDelete = false;
    await open(false);
    await openList();
    expect([...list()!.querySelectorAll('[aria-haspopup=menu]')]).toEqual([dots('Open in May'), dots('First ideas')]);
  });

  test('say which version they are for', async () => {
    await open();
    await openList();
    expect(dots('A shorter plan').getAttribute('aria-label')).toBe('More · A shorter plan · Dec 23, 9:02 AM');
  });
});

describe('a download from the list', () => {
  const dialog = () => document.querySelector('.ps-download-dialog');
  const start = (name = 'Download PowerPoint (.pptx)') => {
    fireEvent.click(button(name));
    return settle();
  };

  const downloads = () => requests('/download').filter(({ method }) => method === 'POST').map(({ data }) => [data.artifact.version, data.requestId]);

  test('is for the version of its row, while the one on the screen stays', async () => {
    let id = 0;
    const ids = jest.spyOn(crypto, 'randomUUID').mockImplementation(() => `0-0-0-0-${++id}`);
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const files = () => click.mock.instances.map((link) => (link as unknown as HTMLAnchorElement).download);
    let answer: () => unknown = () => { throw refusal(503); };

    Object.assign(URL, { createObjectURL: () => 'blob:file', revokeObjectURL: () => undefined });
    instead = (path) => (path === '/download' ? answer() : undefined);
    try {
      await open();
      await openList();
      await choose('A shorter plan', 'Download');
      expect(list()).toBeNull();
      expect(title()).toBe('Open in May');
      expect(text(dialog())).toContain('A shorter plan · Dec 23, 9:02 AM');
      await start();
      // The first request may have reached the server. The next one must not count as a second export.
      answer = () => ({ id: 'export', kind: 'export', state: 'succeeded' });
      await start('Retry download');
      expect(downloads()).toEqual([[2, '0-0-0-0-1'], [2, '0-0-0-0-1']]);
      expect(files()).toEqual(['A shorter plan.pptx']);
      await waitFor(() => expect(dialog()).toBeNull());
      expect(title()).toBe('Open in May');

      // The button above the slides is for the version on the screen again.
      fireEvent.click(button('Export PPTX'));
      expect(text(dialog())).not.toContain('A shorter plan');
      await start();
      expect(downloads().at(-1)).toEqual([3, '0-0-0-0-2']);
      expect(files().at(-1)).toBe('Open in May.pptx');
    } finally {
      ids.mockRestore();
      click.mockRestore();
    }
  });

  test('of the version on the screen is the same as with the button above the slides', async () => {
    await open();
    await openList();
    await choose('Open in May', 'Download');
    const shown = text(dialog());

    fireEvent.click(button('Back to preview'));
    await waitFor(() => expect(dialog()).toBeNull());
    fireEvent.click(button('Export PPTX'));
    expect(text(dialog())).toBe(shown);
  });

  test('starts anew for another version after a failure', async () => {
    let id = 0;
    const ids = jest.spyOn(crypto, 'randomUUID').mockImplementation(() => `0-0-0-0-${++id}`);

    instead = (path) => { if (path === '/download') throw refusal(503); };

    try {
      await open();
      for (const name of ['A shorter plan', 'First ideas']) {
        await openList();
        await choose(name, 'Download');
        expect(text(dialog())).not.toContain('Try again later');
        await start();
        expect(text(dialog())).toContain('Try again later');
        fireEvent.click(button('Back to preview'));
        await waitFor(() => expect(dialog()).toBeNull());
      }

      expect(downloads()).toEqual([[2, '0-0-0-0-1'], [1, '0-0-0-0-2']]);
    } finally {
      ids.mockRestore();
    }
  });

  test('counts the slides of that version for the limit of a free workspace', async () => {
    const limit = () => text(dialog())!.includes('for a deck of at most 2 slides');

    instead = (path) => (path === '/status' ? {
      ...serve({ url: '/api/presentation/workspace/status' }) as object, plan: 'free', isPro: false, exportAvailable: true, maxExportSlides: 2,
    } : undefined);
    await open();
    for (const [name, limited] of [['Open in May', true], ['A shorter plan', false]] as const) {
      await openList();
      await choose(name, 'Download');
      expect(limit()).toBe(limited);
      await start();
      expect(limit()).toBe(limited);
      fireEvent.click(button('Back to preview'));
      await waitFor(() => expect(dialog()).toBeNull());
    }

    expect(downloads().map(([version]) => version)).toEqual([2]);
  });
});

describe('a deletion', () => {
  const brief = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Additional instructions' });
  /** The version that new slides would replace. */
  const replaced = async () => {
    forget();
    fireEvent.click(button('Regenerate'));
    await waitFor(() => expect(button('Regenerate presentation').disabled).toBe(false));
    fireEvent.click(button('Regenerate presentation'));
    await waitFor(() => expect(requests('/generate')).toHaveLength(1));
    await settle();
    return requests('/generate')[0].data.artifact;
  };

  test('asks first, and says what is lost for whom', async () => {
    await open();
    await openList();
    await choose('A shorter plan', 'Delete');
    expect(screen.getByRole('dialog', { name: 'Delete these slides?' })).toBe(question());
    expect(text(question())).toContain(
      '“A shorter plan” from Dec 23, 9:02 AM will be deleted for everyone who can open this page. This can’t be undone.'
    );
    fireEvent.click(answer('Cancel'));
    await waitFor(() => expect(question()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(dots('A shorter plan')));
    expect(rows()).toHaveLength(3);
    expect(deletions()).toEqual([]);
  });

  test('happens once, and the keyboard goes on with the next row', async () => {
    let finish: (value?: unknown) => void = () => undefined;

    await open();
    await openList();
    list()!.scrollTop = 40;
    await choose('A shorter plan', 'Delete');
    instead = (path) => (path.includes('/versions/') ? new Promise((resolve) => { finish = resolve; }) : undefined);
    forget();
    fireEvent.click(answer('Delete'));
    fireEvent.click(answer('Delete'));
    fireEvent.keyDown(question()!, { key: 'Escape' });
    expect(answer('Delete').disabled).toBe(true);
    expect(answer('Cancel').disabled).toBe(true);
    expect(rows()).toHaveLength(3);
    await act(async () => finish());
    expect(deletions()).toEqual(['deck/versions/2']);
    expect(question()).toBeNull();
    expect(rows()).toEqual(['Open in May Latest 3 slides · Dec 23, 2:05 PM', `First ideas 1 slide · Nov 30, ${thisYear - 1}, 4:30 PM`]);
    expect(list()!.scrollTop).toBe(40);
    await waitFor(() => expect(document.activeElement).toBe(dots('First ideas')));
    // The page still opens with the same deck, so nothing else is read.
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(title()).toBe('Open in May');
    // After the last row comes the one before it.
    instead = () => undefined;
    await remove('First ideas');
    await waitFor(() => expect(document.activeElement).toBe(dots('Open in May')));
  });

  test('that fails says why in the question, and can be tried again', async () => {
    let failure: unknown = refusal(409, 'ARTIFACT_IN_USE');

    instead = (path) => { if (failure && path.includes('/versions/')) throw failure; };

    await open();
    await openList();
    await choose('A shorter plan', 'Delete');
    const reason = async () => {
      fireEvent.click(answer('Delete'));
      await waitFor(() => expect(answer('Delete').disabled).toBe(false));
      return question()!.querySelector('[role=alert]')!.textContent;
    };

    expect(await reason()).toMatch(/^New slides are being made from this version/);
    failure = { isAxiosError: true };
    expect(await reason()).toMatch(/^We couldn’t connect/);
    expect(rows()).toHaveLength(3);
    failure = undefined;
    fireEvent.click(answer('Delete'));
    await waitFor(() => expect(question()).toBeNull());
    expect(rows()).toHaveLength(2);
    await settle();
  });

  test('is neither answered nor called off by the second click of a double click in the menu', async () => {
    const takesClicks = () => question()!.style.pointerEvents !== 'none';
    const pressBeside = () => fireEvent.pointerDown(document.querySelector('[data-slot=dialog-overlay]')!);
    const pass = (time: number) => act(() => { jest.advanceTimersByTime(time); });

    await open();
    await openList();
    await openMenu('A shorter plan');
    jest.useFakeTimers();
    try {
      fireEvent.click(items()[1]);
      pass(499);
      expect(takesClicks()).toBe(false);
      pressBeside();
      expect(question()).toBeTruthy();
      pass(1);
      expect(takesClicks()).toBe(true);
      pressBeside();
      expect(question()).toBeNull();
      expect(list()).toBeTruthy();
      pass(1);
    } finally {
      jest.useRealTimers();
    }

    expect(deletions()).toEqual([]);
  });

  test('keeps the keyboard in the question while it runs and after a failure', async () => {
    let fail: (reason: unknown) => void = () => undefined;

    await open();
    await openList();
    await choose('A shorter plan', 'Delete');
    instead = (path) => (path.includes('/versions/') ? new Promise((_, reject) => { fail = reject; }) : undefined);
    fireEvent.click(answer('Delete'));
    // The disabled button cannot have the focus. Without it the next Escape would close the dialog behind the question.
    expect(document.activeElement).toBe(question());
    await act(async () => fail(refusal(409, 'ARTIFACT_IN_USE')));
    expect(document.activeElement).toBe(answer('Delete'));
  });

  test('of slides that somebody else has deleted meanwhile is done as well', async () => {
    await open();
    await openList();
    results = results.filter((entry) => entry.version !== 2);
    await remove('A shorter plan');
    expect(rows()).toHaveLength(2);
  });

  test('of the latest shows the version before it, until nothing is left', async () => {
    await open();
    await openList();
    forget();
    const preview = jest.spyOn(document.querySelector<HTMLElement>('.ps-deck-preview')!, 'focus');

    await remove('Open in May');
    expect(title()).toBe('A shorter plan');
    // A screen reader would begin to read the slides, while the member is still in the list.
    expect(preview).not.toHaveBeenCalled();
    expect(subtitle()).toBe('Paper · 2 slides · Saved presentation');
    expect(rows()[0]).toBe('A shorter plan Latest 2 slides · Dec 23, 9:02 AM · Edited');
    expect(openers().map((item) => item.getAttribute('aria-current'))).toEqual(['true', null]);
    await waitFor(() => expect(document.activeElement).toBe(dots('A shorter plan')));
    // The vote is for the version on the screen.
    await waitFor(() => expect(requests('/feedback').map(({ params }) => params)).toEqual([{ version: 2 }]));

    await remove('A shorter plan');
    expect(title()).toBe('First ideas');
    expect(rows()).toEqual([`First ideas Latest 1 slide · Nov 30, ${thisYear - 1}, 4:30 PM`]);

    await remove('First ideas');
    expect(await screen.findByRole('button', { name: 'Generate presentation' })).toBeTruthy();
    expect(list()).toBeNull();
    expect(deletions()).toEqual(['deck/versions/3', 'deck/versions/2', 'deck/versions/1']);
  });

  test('of the latest leaves an earlier version on the screen, and new slides replace what is the latest now', async () => {
    await open();
    await show('First ideas');
    await openList();
    await remove('Open in May');
    expect(title()).toBe('First ideas');
    expect(subtitle()).toBe(`Earlier version · Nov 30, ${thisYear - 1}, 4:30 PMBack to latest`);
    expect(rows().map((line) => line!.includes('Latest'))).toEqual([true, false]);
    fireEvent.click(history()!);
    forget();
    fireEvent.click(button('Back to latest'));
    expect(title()).toBe('A shorter plan');
    await settle();
    // Only the vote on it is read.
    expect(mockRequest.mock.calls.map(([{ url }]) => url).filter((url) => /artifacts/.test(url) && !/feedback/.test(url))).toEqual([]);
    await show('First ideas');
    expect(await replaced()).toEqual({ id: 'deck', version: 2 });
  });

  test('can make the version on the screen the latest', async () => {
    await open();
    await show('A shorter plan');
    await openList();
    await remove('Open in May');
    expect(subtitle()).toBe('Paper · 2 slides · Saved presentation');
    // Its settings count now, as those of any latest version. A change is saved with them.
    fireEvent.click(button('Regenerate'));
    fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
    const saves = () => requests('/session').filter(({ method }) => method === 'PUT').map(({ data }) => data.session.options);

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({ design: 'template', instructions: 'Two slides' });
    fireEvent.click(button('Let AI choose'));
    fireEvent.click(button('Back to presentation'));
    expect(await replaced()).toEqual({ id: 'deck', version: 2 });
  });

  test('of an earlier version on the screen leads back to the latest, with the typed settings', async () => {
    await open();
    fireEvent.click(button('Regenerate'));
    fireEvent.change(await brief(), { target: { value: 'For the neighbours' } });
    fireEvent.click(button('Back to presentation'));
    await show('First ideas');
    await openList();
    await remove('First ideas');
    expect(title()).toBe('Open in May');
    expect(subtitle()).toBe('Paper · 3 slides · Saved presentation');
    expect(rows()).toHaveLength(2);
    fireEvent.click(button('Regenerate'));
    expect((await brief()).value).toBe('For the neighbours');
  });

  test('of the deck that the page opens with shows the newest one that is left', async () => {
    results = [result(1, 'Winter menu', at(12, 24, 8, 0), { id: 'winter', latest: true }), ...results];
    await open();
    await openList();
    await remove('Winter menu');
    expect(title()).toBe('Open in May');
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain('Open in May Latest');
  });

  describe('that is done, while nobody can read what is left,', () => {
    const notice = () => screen.queryByText(/couldn’t open the latest presentation/);
    let broken: boolean;

    beforeEach(() => {
      broken = false;
      instead = (path) => {
        if (path.includes('/versions/')) broken = true;
        else if (broken && path === '/decks') throw refusal(400);
      };
    });

    test('keeps an earlier version on the screen, says so, and the next try opens the latest', async () => {
      await open();
      await show('First ideas');
      await openList();
      await remove('Open in May');
      expect(title()).toBe('First ideas');
      expect(notice()).toBeTruthy();
      // Nobody knows which version new slides would replace, or what "Back to latest" would open.
      expect(history()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Back to latest' })).toBeNull();
      broken = false;
      fireEvent.click(button('Try again'));
      await waitFor(() => expect(title()).toBe('A shorter plan'));
      expect(notice()).toBeNull();
      await openList();
      expect(rows()).toHaveLength(2);
    });

    test('goes back to the latest from an earlier version that was deleted', async () => {
      await open();
      await show('First ideas');
      await openList();
      await remove('First ideas');
      expect(title()).toBe('Open in May');
      expect(notice()).toBeNull();
      expect(rows()).toHaveLength(2);
    });

    test('says that the slides could not be opened, and the next try opens what is left', async () => {
      await open();
      await openList();
      await remove('Open in May');
      const again = await screen.findByRole('button', { name: 'Retry' });

      expect(title()).toBeUndefined();
      broken = false;
      fireEvent.click(again);
      await waitFor(() => expect(title()).toBe('A shorter plan'));
    });
  });

  test('takes the deck out of the settings, which the server would refuse otherwise', async () => {
    instead = (path, params) => (path === '/session' && !('session' in params) && !requests('/session').some(({ method }) => method === 'PUT')
      ? { revision: 1, updatedAt: at(12, 23, 16, 0), payload: { artifact: { id: 'deck', version: 3 }, options } } : undefined);
    await open();
    await openList();
    await remove('Open in May');
    fireEvent.click(button('Regenerate'));
    fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
    await waitFor(() => expect(requests('/session').some(({ method }) => method === 'PUT')).toBe(true));
    expect(requests('/session').at(-1)!.data.session.artifact).toBeNull();
  });

  test('is not undone by rows from before, in this list and in the next one', async () => {
    let late: (value: unknown) => void = () => undefined;

    await open();
    const before = serve({ url: '/api/presentation/workspace/slides/history', params: { limit: 30 } });

    instead = (path) => (path === '/slides/history' ? new Promise((resolve) => { late = resolve; }) : undefined);
    fireEvent.click(history()!);
    expect(rows()).toHaveLength(2);
    await remove('A shorter plan');
    expect(rows()).toHaveLength(1);
    await act(async () => late(before));
    expect(rows()).toHaveLength(2);
    expect(rows().join()).not.toContain('A shorter plan');
    fireEvent.click(history()!);
    await waitFor(() => expect(list()).toBeNull());
    fireEvent.click(history()!);
    expect(rows()).toHaveLength(1);
    await act(async () => late(before));
    expect(rows().join()).not.toContain('A shorter plan');
  });

  test('stays in question while another version still opens', async () => {
    let opened: (value?: unknown) => void = () => undefined;

    await open();
    await openList();
    instead = (path, { version }) => (path === '/artifacts/deck' && version === 1 ? new Promise((resolve) => { opened = resolve; }) : undefined);
    fireEvent.click(row('First ideas'));
    await choose('A shorter plan', 'Delete');
    await act(async () => opened());
    expect(question()).toBeTruthy();
    expect(title()).toBe('Open in May');
  });
});

test('every text of the history has a translation', async () => {
  const digits = (entry: Result, index: number): Result => ({ ...entry, title: String(index), rating: index ? 'up' : 'down', own: !index });

  results = results.map(digits);
  await act(async () => { await i18next.changeLanguage(MARKED_LANGUAGE); });
  const months = jest.spyOn(Intl.DateTimeFormat.prototype, 'format', 'get').mockReturnValue(() => '23.12.');

  try {
    await open();
    const actions = () => screen.getByRole('group', { name: '«Presentation preview actions»' });

    fireEvent.click(within(actions()).getByRole('button', { name: '«History»' }));
    const shown = () => screen.getByRole('dialog', { name: '«Presentation history»' });

    await waitFor(() => expect(within(shown()).queryByRole('status')).toBeNull());
    expect(untranslated(shown())).toEqual([]);
    const more = list()!.querySelectorAll('[aria-haspopup=menu]')[1];

    fireEvent.keyDown(more, { key: 'Enter' });
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(untranslated(items()[0].parentElement!)).toEqual([]);
    fireEvent.click(items()[1]);
    await waitFor(() => expect(question()).toBeTruthy());
    instead = (path) => { if (path.includes('/versions/')) throw refusal(409, 'ARTIFACT_IN_USE'); };

    fireEvent.click(answer('«Delete»'));
    await waitFor(() => expect(question()!.querySelector('[role=alert]')).toBeTruthy());
    expect(untranslated(question()!)).toEqual([]);
    fireEvent.click(answer('«Cancel»'));
    await waitFor(() => expect(question()).toBeNull());
    results = results.filter((entry) => entry.version !== 2);
    fireEvent.click(openers()[1]);
    await within(shown()).findByRole('alert');
    expect(untranslated(shown())).toEqual([]);
    fireEvent.click(openers()[2]);
    await screen.findByRole('button', { name: '«Back to latest»' });
    expect(untranslated(screen.getByRole('heading', { level: 2 }).parentElement!)).toEqual([]);
    expect(untranslated(actions())).toEqual([]);
  } finally {
    months.mockRestore();
    await act(async () => { await i18next.changeLanguage('en'); });
  }
});
