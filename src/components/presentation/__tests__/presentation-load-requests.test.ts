import { ReadableStream } from 'node:stream/web';

import type { AxiosRequestConfig } from 'axios';

import { deckBelongsToPage, listSavedDecks, loadPresentation, loadSavedDeck, loadSavedMap, runGeneration } from '../presentation-client';
import { sourceToSnapshot } from '../server-adapter';

import type { Artifact, JobStatus, PresentationStatus, ServerSlidePlan, SourceEnvelope, StoredSession, Theme } from '../server-contract';
import type { DeckScene } from '../server-scene';
import type { MindMap } from '../types';

const mockRequest = jest.fn();

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({ captureTokenSession: () => ({ id: 'session' }), isTokenSessionCurrent: () => true }));

const scope = { workspaceId: 'workspace', pageId: 'page' };
const root = `/api/presentation/${scope.workspaceId}`;
const theme: Theme = { id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF', textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '' };
const status = { schemaVersion: 1, promptBundleVersion: 'bundle', plan: 'free', remainingSlides: 10, themes: [theme], maxSlides: 20 } as unknown as PresentationStatus;
const plan: ServerSlidePlan = { schemaVersion: 1, title: 'Deck', slides: [{ id: 'slide', title: 'Title', layout: 'title', message: '', points: [], sourceIds: [], notes: '', warnings: [] }] };
const map: MindMap = { schemaVersion: 1, nodes: [{ id: 'root', parentId: null, label: 'Map', summary: '', sourceIds: [] }], warnings: [] };
const scene: DeckScene = { schemaVersion: 1, width: 1280, height: 720, title: 'Deck', style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, theme, slides: [], warnings: [] };
const source: SourceEnvelope = {
  schemaVersion: 1, title: 'Page', revision: 'revision', blocks: [], databaseViews: [], assets: [], dependencyRevisions: [], coverage: [], references: {},
  sources: [{ pageId: scope.pageId, title: 'Page', kind: 'document', revision: 'native', original: {} }],
};

function artifact<T>(id: string, content: T, version = 3): Artifact<T> {
  return { id, workspaceId: scope.workspaceId, version, content, resultHash: 'hash', sourceRevision: 'revision', generationJobId: null, origin: 'ai', createdAt: '2026-10-28T00:00:00Z',
    mapStyle: { structure: 'right-facing', branchLine: 'rounded' }, promptBundleVersion: null, compiledPromptChecksum: null, providerModel: null };
}
function ok(data: unknown) { return Promise.resolve({ status: 200, headers: {}, data: { code: 0, message: 'OK', data } }); }
function denied() { return Promise.reject({ isAxiosError: true, response: { status: 404, headers: {}, data: { code: 1024, reason: 'ARTIFACT_NOT_FOUND', retryable: false } } }); }
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((done) => { resolve = done; });

  return { promise, resolve };
}
const calls = () => mockRequest.mock.calls.map(([config]: [AxiosRequestConfig]) => `${config.method ?? 'GET'} ${config.url}`);
// Lets pending request chains advance; Jest also fails the test if an abandoned read rejects unhandled meanwhile.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => mockRequest.mockReset());

test('listing 30 catalog decks reads metadata without fetching any slide scenes', async () => {
  const items = Array.from({ length: 30 }, (_, index) => ({ id: `deck-${index}`, version: 3, createdAt: '2026-10-28T00:00:00Z' }));

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/decks`) return ok({ items, nextCursor: null });
    const item = items.find((item) => config.url === `${root}/artifacts/${item.id}`);

    if (item) return ok(artifact(item.id, { ...plan, title: item.id }));
    throw new Error(`Unexpected request ${config.url}`);
  });
  const decks = await listSavedDecks(scope);

  expect(decks.map((deck) => deck.title)).toEqual(items.map((item) => item.id));
  expect(decks.every((deck) => deck.slideCount === 1 && !deck.error)).toBe(true);
  expect(mockRequest).toHaveBeenCalledTimes(31);
  expect(calls().some((call) => call.endsWith('/scene'))).toBe(false);
});

test('one unavailable catalog artifact does not discard healthy decks', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/decks`) return ok({ items: [
      { id: 'unavailable', version: 3, createdAt: '' }, { id: 'healthy', version: 3, createdAt: '' },
    ], nextCursor: null });
    if (config.url === `${root}/artifacts/unavailable`) return denied();
    if (config.url === `${root}/artifacts/healthy`) return ok(artifact('healthy', plan));
    throw new Error(`Unexpected request ${config.url}`);
  });
  await expect(listSavedDecks(scope)).resolves.toEqual([
    expect.objectContaining({ id: 'unavailable', error: expect.any(String) }),
    expect.objectContaining({ id: 'healthy', title: 'Deck', slideCount: 1 }),
  ]);
});

test('a deck belongs to a page when that page’s own list names it, on whichever page of the list', async () => {
  const summary = (id: string) => ({ id, kind: 'deck', version: 1, createdAt: '', origin: 'ai', sourceRevision: 'revision' });

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url !== `${root}/decks`) throw new Error(`Unexpected request ${config.url}`);
    return ok(config.params.after ? { items: [summary('second')], nextCursor: null } : { items: [summary('first')], nextCursor: 'first' });
  });
  await expect(deckBelongsToPage(scope, 'first')).resolves.toBe(true);
  // Found on the first page of the list: the rest is not read.
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0][0].params).toEqual({ after: undefined, limit: 100, pageId: scope.pageId });
  await expect(deckBelongsToPage(scope, 'second')).resolves.toBe(true);
  expect(mockRequest.mock.calls[2][0].params).toEqual({ after: 'first', limit: 100, pageId: scope.pageId });
  mockRequest.mockClear();
  // The workspace catalog would name this deck. The page's own list does not.
  await expect(deckBelongsToPage(scope, 'made-from-another-page')).resolves.toBe(false);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(calls()).toEqual([`GET ${root}/decks`, `GET ${root}/decks`]);
});

test('opening the studio reads no deck catalog and reads the saved narrative as soon as the session arrives', async () => {
  const statusRead = deferred();
  const session = { workspaceId: scope.workspaceId, actorId: 'user', revision: 2, updatedAt: '', payload: { artifact: null, narrative: { id: 'map', version: 4 }, style: null, options: {}, mapStyle: {} } } as unknown as StoredSession;

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/status`) return statusRead.promise;
    if (config.url === `${root}/session`) return ok(session);
    if (config.url === `${root}/styles`) return ok({ items: [], nextCursor: null });
    if (config.url === `${root}/map`) return ok({ items: [artifact('map', map, 4)], nextCursor: null });
    if (config.url === `${root}/artifacts/map`) return ok(artifact('map', map, 4));
    throw new Error(`Unexpected request ${config.url}`);
  });
  const loading = loadPresentation(scope);

  await settle();
  // The narrative does not wait for the slower status read.
  expect(calls()).toContain(`GET ${root}/artifacts/map`);
  statusRead.resolve({ status: 200, headers: {}, data: { code: 0, message: 'OK', data: status } });
  const loaded = await loading;

  expect(loaded.mapArtifact?.id).toBe('map');
  expect(loaded.map).toEqual(map);
  expect(loaded).not.toHaveProperty('decks');
  expect(calls().some((call) => call.endsWith('/decks'))).toBe(false);
  expect(mockRequest).toHaveBeenCalledTimes(5);
});

test('slides start the page catalog while the session is pending and wait to choose a deck', async () => {
  const session = deferred();
  const items = ['other', 'selected'].map((id) => ({ id, version: 3, createdAt: '2026-10-28T00:00:00Z', own: false }));

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/session`) return session.promise;
    if (config.url === `${root}/status`) return ok(status);
    if (config.url === `${root}/styles`) return ok({ items: [], nextCursor: null });
    if (config.url === `${root}/decks`) return ok({ items, nextCursor: null });
    if (config.url === `${root}/artifacts/selected`) return ok(artifact('selected', plan));
    if (config.url === `${root}/artifacts/selected/scene`) return ok(scene);
    throw new Error(`Unexpected request ${config.url}`);
  });
  const loading = loadPresentation(scope, undefined, true, false);

  await settle();
  const early = calls();

  session.resolve(ok({ payload: { artifact: { id: 'selected', version: 3 } }, updatedAt: '2026-10-29T00:00:00Z' }));
  await expect(loading).resolves.toMatchObject({ deck: { id: 'selected' } });
  expect(early).toContain(`GET ${root}/decks`);
  expect(early.some((call) => call.includes('/artifacts/'))).toBe(false);
  expect(calls().filter((call) => call.endsWith('/decks'))).toHaveLength(1);
});

test('PPT loads independently of a missing saved mind map without clearing its session pointer', async () => {
  const session = { payload: { narrative: { id: 'missing-map', version: 4 } } };

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/status`) return ok(status);
    if (config.url === `${root}/session`) return ok(session);
    if (config.url === `${root}/styles` || config.url === `${root}/decks`) return ok({ items: [], nextCursor: null });
    throw new Error(`Unexpected request ${config.url}`);
  });
  const loaded = await loadPresentation(scope, undefined, true, false);

  expect(loaded.session).toEqual(session);
  expect(loaded.mapArtifact).toBeUndefined();
  expect(calls().some((call) => call.includes('/artifacts/'))).toBe(false);
  expect(mockRequest).toHaveBeenCalledTimes(4);
});

describe.each([['that marks own decks', true], ['of an older release', false]])('the deck that opens on a server %s', (_, marks) => {
  /** `own` is null for an imported deck, which no job made. */
  const deck = (id: string, hour: number, own: boolean | null = true) => ({
    id, kind: 'deck', version: 3, createdAt: `2026-10-28T${hour}:00:00Z`, origin: 'ai', sourceRevision: 'revision', company: false, own,
  });
  const selected = deck('selected', 10);

  /** Cloud lists the decks of every member, but reports progress only to the author of a job. */
  function serve(decks: ReturnType<typeof deck>[], { selects = 'selected', savedAt = '2026-10-28T12:00:00.123456Z', revision = 2, unreadable = [] as string[] } = {}) {
    const listed = marks ? decks : decks.map(({ own: _own, ...item }) => item);

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      const [, kind, id, part] = config.url!.replace(root, '').split('/');

      if (kind === 'status') return ok(status);
      if (kind === 'session') return ok({ revision, updatedAt: savedAt, payload: { artifact: { id: selects, version: 3 } } });
      if (kind === 'styles') return ok({ items: [], nextCursor: null });
      // Two catalog pages, in no particular order of dates.
      if (kind === 'decks') return ok(config.params.after ? { items: listed.slice(1), nextCursor: null } : { items: listed.slice(0, 1), nextCursor: 'more' });
      if (part === 'scene' && unreadable.includes(id)) return denied();
      const made = decks.find((item) => id === item.id || id === `job-of-${item.id}`);

      if (kind === 'artifacts') return ok(part === 'scene' ? scene : { ...artifact(id, plan), generationJobId: made?.own === null ? null : `job-of-${id}` });
      if (kind === 'jobs' && part === 'events' && made?.own) return Promise.resolve({
        status: 200, headers: { 'content-type': 'text/event-stream' },
        data: new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id, stage: 'done' })}\n\n`)); stream.close(); } }),
      });
      if (kind === 'jobs') return denied();
      throw new Error(`Unexpected request ${config.url}`);
    });
    return loadPresentation(scope, undefined, true, false);
  }

  test('is one that finished after its panel closed instead of the older selection', async () => {
    const loaded = await serve([selected, deck('finished', 13)]);

    expect(loaded).toMatchObject({ deck: { id: 'finished', version: 3 }, own: true, unopened: true });
  });

  test('is one that finished before a setting was saved, because only a selection moves the date of the session', async () => {
    const loaded = await serve([selected, deck('finished', 13)], { revision: 9 });

    expect(loaded).toMatchObject({ deck: { id: 'finished' }, session: { revision: 9 }, unopened: true });
  });

  test('is the newest one when several finished', async () => {
    const loaded = await serve([deck('newest', 15), deck('older', 13), selected]);

    expect(loaded).toMatchObject({ deck: { id: 'newest' }, unopened: true });
  });

  test('is found behind a newer deck that another member made', async () => {
    const loaded = await serve([deck('colleague', 15, false), selected, deck('finished', 13)]);

    expect(loaded).toMatchObject({ deck: { id: 'finished' }, unopened: true });
  });

  test.each([['another member made', false], ['somebody imported', null]])('stays the selection when %s a newer one', async (_, own) => {
    const loaded = await serve([selected, deck('colleague', 13, own)]);

    expect(loaded).toMatchObject({ deck: { id: 'selected' }, own: true, unopened: false });
  });

  test('is the older selection when the finished one cannot be read', async () => {
    const loading = serve([selected, deck('finished', 13)], { unreadable: ['finished'] });

    await expect(loading).resolves.toMatchObject({ deck: { id: 'selected' }, own: true, unopened: false, unreadable: expect.stringContaining('latest presentation') });
  });

  test('stays a selection made after another one finished, without further reads', async () => {
    const loaded = await serve([selected, deck('finished', 13)], { savedAt: '2026-10-28T14:00:00Z' });

    expect(loaded).toMatchObject({ deck: { id: 'selected' }, unopened: false });
    expect(calls().some((call) => call.includes('finished'))).toBe(false);
  });

  test('is the member’s newest one when the session selects a deck of another page', async () => {
    const loaded = await serve([deck('older', 10), deck('mine', 11), deck('colleague', 13, false)], { selects: 'other-page' });

    // The next visit finds it in the same way, so the selection of the other page stays.
    expect(loaded).toMatchObject({ deck: { id: 'mine' }, own: true, unopened: false });
  });

  test('is the page’s newest one when nothing is selected and the member made none', async () => {
    const loaded = await serve([deck('older', 10, false), deck('newer', 11, false)], { selects: 'other-page' });

    expect(loaded).toMatchObject({ deck: { id: 'newer' }, own: false, unopened: false, unreadable: '' });
  });

  test('is read once when it cannot be opened', async () => {
    const loaded = await serve([deck('mine', 11), deck('older', 10, false)], { selects: 'other-page', unreadable: ['mine'] });

    expect(loaded.deck).toBeUndefined();
    expect(loaded).toMatchObject({ unopened: false, unreadable: expect.stringContaining('latest presentation') });
    expect(calls().filter((call) => call.endsWith('/mine/scene'))).toHaveLength(1);
  });

  test('needs few reads on a page where other members keep making decks', async () => {
    await serve([selected, ...[13, 14, 15, 16, 17].map((hour) => deck(`colleague-${hour}`, hour, false))]);
    const reads = calls().filter((call) => call.includes('colleague')).map((call) => call.replace(`GET ${root}`, ''));

    expect(reads.sort()).toEqual(marks ? [] : [
      '/artifacts/colleague-15', '/artifacts/colleague-16', '/artifacts/colleague-17',
      '/jobs/job-of-colleague-15/events', '/jobs/job-of-colleague-16/events', '/jobs/job-of-colleague-17/events',
    ]);
  });

  test('does not wait for repeated reads of another member’s deck', async () => {
    await serve([selected, deck('colleague', 13, false)]);
    const reads = mockRequest.mock.calls.filter(([config]) => config.url.includes('colleague'));

    // The app repeats a failed read for seven seconds. Only the deck that opens is worth that.
    expect(reads).toHaveLength(marks ? 0 : 2);
    expect(reads.every(([config]) => config.skipTransportRetry)).toBe(true);
    expect(mockRequest.mock.calls.filter(([config]) => config.url.includes('selected')).some(([config]) => config.skipTransportRetry)).toBe(false);
  });
});

describe('saved work that cannot be read', () => {
  const unsupported = { status: 400, headers: {}, data: { code: 1008, message: 'UNSUPPORTED_RENDER_VERSION', reason: 'UNSUPPORTED_RENDER_VERSION', retryable: false } };
  const unavailable = { status: 503, headers: {}, data: { code: 1032, message: 'PERSISTENCE_UNAVAILABLE', reason: 'PERSISTENCE_UNAVAILABLE', retryable: true } };
  const template = (id: string) => ({ ...artifact(id, { reference: { id, version: 3 }, theme, templateSlides: [] }), origin: 'reviewed_style' });

  /** A page with one selected deck and two templates. `broken` maps a path to its lasting failure. */
  function serve(broken: Record<string, unknown>) {
    const paths: Record<string, unknown> = {
      '/status': status,
      '/session': { revision: 2, updatedAt: '2026-10-28T12:00:00Z', payload: { artifact: { id: 'deck', version: 3 } } },
      '/decks': { items: [{ ...artifact('deck', null), kind: 'deck' }], nextCursor: null },
      '/styles': { items: [{ id: 'first', version: 3 }, { id: 'second', version: 3 }], nextCursor: null },
      '/artifacts/deck': artifact('deck', plan),
      '/artifacts/deck/scene': scene,
      '/artifacts/first': template('first'),
      '/artifacts/second': template('second'),
    };

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      const path = config.url!.replace(root, '');

      if (path in broken) return Promise.reject({ isAxiosError: true, response: broken[path] });
      if (path in paths) return ok(paths[path]);
      throw new Error(`Unexpected request ${path}`);
    });
    return loadPresentation(scope, undefined, true, false);
  }

  test('an unreadable deck leaves the rest of the panel usable', async () => {
    const loaded = await serve({ '/artifacts/deck/scene': unsupported });

    expect(loaded.deck).toBeUndefined();
    expect(loaded).toMatchObject({ status, session: { revision: 2 }, unopened: false, unreadable: expect.stringContaining('couldn’t open the latest presentation') });
    expect(loaded.styles.map((style) => style.id)).toEqual(['first', 'second']);
  });

  test('an unreadable template leaves the deck and the other templates usable', async () => {
    const loaded = await serve({ '/artifacts/first': unavailable });

    expect(loaded).toMatchObject({ deck: { id: 'deck' }, unreadable: expect.stringContaining('couldn’t load some of your templates') });
    expect(loaded.styles.map((style) => style.id)).toEqual(['second']);
  });

  // An older server only says that something is missing.
  test.each(['TEMPLATE_DELETED', 'RESOURCE_NOT_FOUND'])('a template that was deleted since the list was read is not reported (%s)', async (reason) => {
    const deleted = { status: 404, headers: {}, data: { code: -2, message: reason, reason, retryable: false } };
    const loaded = await serve({ '/artifacts/first': deleted });

    expect(loaded).toMatchObject({ deck: { id: 'deck' }, unreadable: '' });
    expect(loaded.styles.map((style) => style.id)).toEqual(['second']);
    // That does not hide another one that is there and cannot be read.
    await expect(serve({ '/artifacts/first': unavailable, '/artifacts/second': deleted })).resolves.toMatchObject({
      styles: [], unreadable: expect.stringContaining('couldn’t load some of your templates'),
    });
  });

  test('nothing is reported when everything can be read', async () => {
    expect(await serve({})).toMatchObject({ deck: { id: 'deck' }, unreadable: '' });
  });

  test.each(['/status', '/session', '/decks', '/styles'])('a failed read of %s still fails the load', async (path) => {
    await expect(serve({ [path]: unavailable })).rejects.toMatchObject({ code: 'PERSISTENCE_UNAVAILABLE' });
  });
});

test('restores the selected version only from this page, otherwise its latest AI map across catalog pages', async () => {
  const item = (id: string, day: number, origin = 'ai') => ({
    id, version: 7, origin, createdAt: '2026-11-' + day + 'T00:00:00Z',
  });
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/map`) {
      expect(config.params.pageId).toBe(scope.pageId);
      return ok(config.params.after
        ? { items: [item('selected', 10), item('newest', 20, 'imported')], nextCursor: null }
        : { items: [item('old', 11), item('structure', 28, 'structural')], nextCursor: 'more' });
    }
    const id = config.url?.split('/').pop();
    if (id === 'selected' || id === 'newest') return ok(artifact(id, map, config.params.version));
    throw new Error(`Unexpected request ${config.url}`);
  });
  await expect(loadSavedMap(scope, { id: 'selected', version: 4 })).resolves.toMatchObject({ id: 'selected', version: 4 });
  await expect(loadSavedMap(scope, { id: 'other-pages-map', version: 2 })).resolves.toMatchObject({ id: 'newest', version: 7 });
  await expect(loadSavedMap(scope, null)).resolves.toMatchObject({ id: 'newest', version: 7 });
});

test('a failed map catalog or artifact read is an error, and an empty authorized catalog has no map', async () => {
  mockRequest.mockImplementation(() => denied());
  await expect(loadSavedMap(scope, null)).rejects.toMatchObject({ status: 404 });
  mockRequest.mockImplementationOnce(() => ok({ items: [], nextCursor: null }));
  await expect(loadSavedMap(scope, { id: 'other-page', version: 1 })).resolves.toBeUndefined();
  mockRequest.mockImplementationOnce(() => ok({ items: [artifact('missing', map)], nextCursor: null }));
  await expect(loadSavedMap(scope, null)).rejects.toMatchObject({ status: 404 });
  mockRequest.mockImplementationOnce(() => ok({ items: [artifact('wrong-kind', map)], nextCursor: null }))
    .mockImplementationOnce(() => ok(artifact('wrong-kind', plan)));
  await expect(loadSavedMap(scope, null)).rejects.toMatchObject({ code: 'ARTIFACT_KIND_MISMATCH' });
});

test('skips a legacy structural map even when it is selected', async () => {
  const legacy = { ...artifact('legacy', map, 1), kind: 'map', origin: 'structural' };

  mockRequest.mockImplementationOnce(() => ok({ items: [legacy], nextCursor: null }));
  await expect(loadSavedMap(scope, { id: legacy.id, version: 1 })).resolves.toBeUndefined();
  expect(calls()).toEqual([`GET ${root}/map`]);
});

test('a style edit cannot make a legacy structural map eligible or hide this page’s saved AI map', async () => {
  let includeAI = false;
  const structure = { ...artifact('structure', map, 3), kind: 'map', origin: 'manual' };
  const ai = { ...artifact('ai', map), kind: 'map', createdAt: '2026-10-26T00:00:00Z' };
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/map`)
      return ok(config.params.after
        ? { items: includeAI ? [structure, ai] : [structure], nextCursor: null }
        : { items: [], nextCursor: 'next-authorized-page' });
    if (config.url === `${root}/artifacts/structure`)
      return ok(config.params.version === 1 ? { ...structure, origin: 'structural', version: 1 } : structure);
    if (config.url === `${root}/artifacts/ai`) return ok(ai);
    throw new Error(`Unexpected request ${config.url}`);
  });
  const selected = { id: 'structure', version: 3 };
  await expect(loadSavedMap(scope, selected)).resolves.toBeUndefined();
  expect(mockRequest.mock.calls.filter(([config]) => config.url.endsWith('/structure')).map(([config]) => config.params.version)).toEqual([1]);
  includeAI = true;
  await expect(loadSavedMap(scope, selected)).resolves.toMatchObject({ id: 'ai', origin: 'ai' });
});

test('a style edit on an AI map still opens the selected version', async () => {
  const styled = { ...artifact('styled', map, 3), kind: 'map', origin: 'manual' };

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/map`) return ok({ items: [styled], nextCursor: null });
    if (config.url === `${root}/artifacts/styled`)
      return ok(config.params.version === 1 ? artifact('styled', map, 1) : { ...styled, version: config.params.version });
    throw new Error(`Unexpected request ${config.url}`);
  });
  await expect(loadSavedMap(scope, { id: 'styled', version: 2 })).resolves.toMatchObject({ id: 'styled', version: 2 });
});

test('a saved deck of a known version reads its artifact and scene together', async () => {
  const artifactRead = deferred();

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/artifacts/deck/scene`) return ok(scene);
    if (config.url === `${root}/artifacts/deck`) return artifactRead.promise;
    throw new Error(`Unexpected request ${config.url}`);
  });
  const loading = loadSavedDeck(scope, 'deck', 3);

  await settle();
  // Both reads are in flight while the artifact is still pending.
  expect(calls().sort()).toEqual([`GET ${root}/artifacts/deck`, `GET ${root}/artifacts/deck/scene`]);
  expect(mockRequest.mock.calls.find(([config]) => config.url.endsWith('/scene'))[0].params).toEqual({ version: 3 });
  artifactRead.resolve({ status: 200, headers: {}, data: { code: 0, message: 'OK', data: artifact('deck', plan) } });
  await expect(loading).resolves.toMatchObject({ id: 'deck', version: 3, plan, style: { id: theme.id } });
});

test('without a version the scene read waits for the version the artifact reports', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/artifacts/deck/scene`) return ok(scene);
    if (config.url === `${root}/artifacts/deck`) return ok(artifact('deck', plan, 7));
    throw new Error(`Unexpected request ${config.url}`);
  });
  await loadSavedDeck(scope, 'deck');
  expect(calls()).toEqual([`GET ${root}/artifacts/deck`, `GET ${root}/artifacts/deck/scene`]);
  expect(mockRequest.mock.calls[1][0].params).toEqual({ version: 7 });
});

test('a non-deck artifact reports the kind mismatch, not the failed parallel scene read', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    // The scene endpoint rejects a map before its artifact read completes.
    if (config.url === `${root}/artifacts/map/scene`) return denied();
    if (config.url === `${root}/artifacts/map`) return settle().then(() => ok(artifact('map', map)));
    throw new Error(`Unexpected request ${config.url}`);
  });
  await expect(loadSavedDeck(scope, 'map', 3)).rejects.toMatchObject({ code: 'ARTIFACT_KIND_MISMATCH' });
  await settle();
});

test('a failed artifact read reports its own error and leaves no unhandled scene rejection', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url === `${root}/artifacts/deck/scene`) return settle().then(denied);
    if (config.url === `${root}/artifacts/deck`) return Promise.reject({ isAxiosError: true, response: { status: 403, headers: {}, data: { code: 1012, reason: 'SOURCE_ACCESS_DENIED', retryable: false } } });
    throw new Error(`Unexpected request ${config.url}`);
  });
  await expect(loadSavedDeck(scope, 'deck', 3)).rejects.toMatchObject({ code: 'SOURCE_ACCESS_DENIED' });
  await settle();
  await settle();
});

describe('a finished generation', () => {
  const input = (task: 'slides' | 'mindmap') => ({
    scope, task, requestId: 'request', source: sourceToSnapshot(source),
    options: { audience: '', instructions: '', includeProperties: false, allowWebSearch: false },
  });
  const job = (kind: JobStatus['kind'], id: string): JobStatus => ({ id: 'job', state: 'succeeded', kind, sourceRevision: 'revision', artifactId: id, resultVersion: 3, committedUnits: 1, errorReason: null });

  test('reads a deck scene together with its artifact', async () => {
    const artifactRead = deferred();

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url === `${root}/generate`) return ok(job('slides', 'deck'));
      if (config.url === `${root}/status`) return ok(status);
      if (config.url === `${root}/artifacts/deck/scene`) return ok(scene);
      if (config.url === `${root}/artifacts/deck`) return artifactRead.promise;
      throw new Error(`Unexpected request ${config.url}`);
    });
    const running = runGeneration(input('slides'));

    await settle();
    expect(calls()).toContain(`GET ${root}/artifacts/deck/scene`);
    artifactRead.resolve({ status: 200, headers: {}, data: { code: 0, message: 'OK', data: artifact('deck', plan) } });
    await expect(running).resolves.toMatchObject({ deck: { id: 'deck', version: 3 } });
  });

  test('does not read a scene for a mind map', async () => {
    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url === `${root}/generate`) return ok(job('mindmap', 'map'));
      if (config.url === `${root}/status`) return ok(status);
      if (config.url === `${root}/artifacts/map`) return ok(artifact('map', map));
      throw new Error(`Unexpected request ${config.url}`);
    });
    await expect(runGeneration(input('mindmap'))).resolves.toMatchObject({ map });
    expect(calls().some((call) => call.endsWith('/scene'))).toBe(false);
  });

  test('reports a failed status read without an unhandled scene rejection', async () => {
    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url === `${root}/generate`) return ok(job('slides', 'deck'));
      if (config.url === `${root}/status`) return Promise.reject({ isAxiosError: true, response: { status: 409, headers: {}, data: { code: 4001, reason: 'AI_ACCOUNTING_NOT_READY', retryable: false } } });
      if (config.url === `${root}/artifacts/deck/scene`) return settle().then(denied);
      if (config.url === `${root}/artifacts/deck`) return ok(artifact('deck', plan));
      throw new Error(`Unexpected request ${config.url}`);
    });
    await expect(runGeneration(input('slides'))).rejects.toMatchObject({ code: 'AI_ACCOUNTING_NOT_READY' });
    await settle();
    await settle();
  });
});
