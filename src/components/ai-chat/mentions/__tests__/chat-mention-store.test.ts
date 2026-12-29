import { EventEmitter } from 'events';

import { APP_EVENTS } from '@/application/constants';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { type MentionablePerson, MentionPersonRole, type View, ViewLayout } from '@/application/types';

import { type ChatMentionReader, createChatMentionStore, MENTION_FAILURE_TTL_MS } from '../chat-mention-store';

const WORKSPACE = 'workspace';
const PLAN = '11111111-1111-4111-8111-111111111111';
const NOTES = '33333333-3333-4333-8333-333333333333';
const BUDGET = '44444444-4444-4444-8444-444444444444';
const ANNIE = '22222222-2222-4222-8222-222222222222';

// The server's batched read of several pages, and what the app already holds of a page.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();
let mockIndexed = new Set<string>();

jest.mock('@/application/services/domains', () => ({
  ViewService: {
    getMultiple: (...args: [string, string[], number]) => mockGetMultiple(...args),
    getCachedMetadata: (_workspaceId: string, viewId: string) => (mockIndexed.has(viewId) ? {} : undefined),
    getCached: () => undefined,
  },
}));

function view(id: string, name: string, more: Partial<View> = {}): View {
  return {
    view_id: id,
    name,
    icon: null,
    layout: ViewLayout.Document,
    extra: null,
    children: [],
    is_published: false,
    is_private: false,
    ...more,
  };
}

function person(more: Partial<MentionablePerson> = {}): MentionablePerson {
  return {
    uid: '7',
    person_id: ANNIE,
    name: 'Annie Lee',
    email: 'annie@example.com',
    role: MentionPersonRole.Member,
    avatar_url: null,
    cover_image_url: null,
    custom_image_url: null,
    description: null,
    invited: false,
    last_mentioned_at: null,
    ...more,
  };
}

/** A workspace with one space, whose page "Q3 Plan" has the page "Notes" under it. */
function outlineWith(...plan: View[]): View[] {
  return [view('space', 'General', { extra: { is_space: true }, children: plan })];
}

const plan = view(PLAN, 'Q3 Plan', { children: [view(NOTES, 'Notes')] });

/** Lets every answer that is on its way arrive. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// The app's lookup of one page: what answers a page alone, and what the server is asked through.
const loadViewMeta = jest.fn<Promise<View | null>, [string, unknown?, unknown?]>();
const getMentionUser = jest.fn<Promise<MentionablePerson | undefined>, [string]>();
let outline: View[] | undefined;
let clock = 0;

function createStore(reader: ChatMentionReader = 'member') {
  const emitter = new EventEmitter();
  const store = createChatMentionStore({
    workspaceId: WORKSPACE,
    reader,
    readOutline: () => outline,
    loadViewMeta,
    getMentionUser,
    now: () => clock,
  });

  store.connect(emitter);
  return { store, emitter };
}

/** The requests the store has made for pages: how many batched reads, and how many pages asked for alone. */
const pageRequests = () => ({ batched: mockGetMultiple.mock.calls.length, alone: loadViewMeta.mock.calls.length });

beforeEach(() => {
  jest.clearAllMocks();
  mockIndexed = new Set();
  outline = outlineWith(plan);
  clock = 1_000_000;
  mockGetMultiple.mockResolvedValue([]);
  loadViewMeta.mockRejectedValue(new ViewMetadataError('not_found'));
  getMentionUser.mockResolvedValue(person());
});

describe('database names returned with a tab id', () => {
  const extra = { is_space: false, database_id: 'db' };
  const tab = view(NOTES, 'Completed Project', { layout: ViewLayout.Grid, extra });
  const database = view(PLAN, 'projects', {
    layout: ViewLayout.Grid,
    extra: { ...extra, is_database_container: true },
    children: [tab],
  });

  it('resolves only the database named by this pick, using the visible outline alone', () => {
    outline = outlineWith(database);
    const { store } = createStore('guest');

    expect(store.resolvePageId(NOTES, 'projects', 'db')).toBe(PLAN);
    expect(store.resolvePageId(NOTES, 'Completed Project', 'db')).toBe(NOTES);
    expect(store.resolvePageId(NOTES, 'projects', 'other-db')).toBe(NOTES);
    expect(store.resolvePageId(NOTES, 'unrelated')).toBe(NOTES);
    expect(store.resolvePageId(BUDGET, 'projects', 'db')).toBe(BUDGET);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('uses the database kind to disambiguate a fresh pick when a tab and its container share a title', () => {
    outline = outlineWith({ ...database, children: [{ ...tab, name: 'projects' }] });
    const { store } = createStore();

    expect(store.resolvePageId(NOTES, 'projects', 'db')).toBe(PLAN);
    expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);
  });

  it('leaves a linked view, a different database and a document alone', () => {
    const { store } = createStore();

    for (const child of [
      { ...tab, extra: { ...extra, embedded: true } },
      { ...tab, extra: { ...extra, database_id: 'other-db' } },
      { ...tab, layout: ViewLayout.Document },
    ]) {
      outline = outlineWith({ ...database, children: [child] });
      expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);
    }
  });

  it.each([PLAN, NOTES])('ignores stale outline entries after access to %s is lost', (viewId) => {
    outline = outlineWith(database);
    const { store, emitter } = createStore();

    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId });
    expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);
  });

  it('rechecks a database through its tab only while its saved question is visible', async () => {
    outline = outlineWith(database);
    const { store, emitter } = createStore();
    const stop = store.watchOutline(jest.fn(), [{ id: NOTES, title: 'projects' }]);
    const hide = store.watchPage(PLAN, jest.fn());

    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    hide();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    clock += MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();
    expect(loadViewMeta.mock.calls).toEqual([[PLAN, undefined, { authoritative: true }]]);
    expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);

    stop();
    clock += MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });
    await settle();
    expect(pageRequests()).toEqual({ batched: 0, alone: 1 });
  });

  it.each(['guest', 'unknown'] as const)('never checks the parent on the server for a %s reader', async (reader) => {
    outline = outlineWith(database);
    const { store, emitter } = createStore(reader);
    const stop = store.watchOutline(jest.fn(), [{ id: NOTES, title: 'projects' }]);

    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    clock += MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });
    await settle();
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    stop();
  });

  it('leaves a tab alone when the container is in the trash', () => {
    outline = outlineWith(database);
    const { store, emitter } = createStore();

    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [database] });
    expect(store.resolvePageId(NOTES, 'projects')).toBe(NOTES);
  });
});

describe('a page of the outline', () => {
  it('alerts a draft to cached changes without scheduling a page lookup, even when the outline shrinks', async () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();
    const stop = store.watchCachedPage(BUDGET, listener);

    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(view(BUDGET, 'Budget')));
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [view(BUDGET, 'Budget')] });
    await settle();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('is known at once, without a request', async () => {
    const { store } = createStore();

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(store.pageState(NOTES)).toEqual({ status: 'available', view: plan.children[0] });

    store.watchPage(PLAN, jest.fn());
    store.watchPage(NOTES, jest.fn());
    await settle();

    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('indexes an unchanged outline only once for all the pills in the history', async () => {
    let visited = 0;

    outline = Array.from({ length: 5000 }, (_, i) => {
      const entry = view('v' + i, 'Example');

      Object.defineProperty(entry, 'view_id', {
        get() {
          visited++;
          return 'v' + i;
        },
      });
      return entry;
    });
    const { store } = createStore();

    expect(visited).toBe(0);
    // Model the initial snapshot and subscription for each distinct page in the history.
    for (let i = 0; i < 25; i++) {
      const id = 'absent' + i;

      store.pageState(id);
      store.watchPage(id, jest.fn());
    }

    await settle();
    expect(visited).toBe(outline.length);
  });

  it('keeps one answer, so that a pill is not drawn again for nothing', () => {
    const { store } = createStore();

    expect(store.pageState(PLAN)).toBe(store.pageState(PLAN));
    expect(store.pageState(BUDGET)).toBe(store.pageState(BUDGET));
  });
});

describe("a member's pages outside the outline", () => {
  const ids = [BUDGET, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];

  beforeEach(() => {
    outline = outlineWith();
  });

  it('are looked up together, in one request for the pills of one tick', async () => {
    mockGetMultiple.mockResolvedValue(ids.map((id, index) => view(id, `Page ${index}`)));
    const { store } = createStore();
    // Several pills of several questions, some of them of the same page.
    const pills = [...ids, ...ids].map((id) => ({ id, listener: jest.fn() }));

    for (const { id, listener } of pills) store.watchPage(id, listener);
    expect(ids.map((id) => store.pageState(id).status)).toEqual(['resolving', 'resolving', 'resolving']);
    await settle();

    expect(mockGetMultiple.mock.calls).toEqual([[WORKSPACE, ids, 1]]);
    expect(loadViewMeta).not.toHaveBeenCalled();
    expect(ids.map((id) => store.pageState(id))).toEqual(
      ids.map((id, index) => ({ status: 'available', view: view(id, `Page ${index}`) }))
    );
    // Each pill hears of its own page once.
    expect(pills.map(({ listener }) => listener.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('are not asked for before a pill shows them', async () => {
    const { store } = createStore();

    expect(store.pageState(BUDGET)).toEqual({ status: 'resolving' });
    await settle();

    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('are asked for once, however many pills show the same page', async () => {
    loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget'));
    const { store } = createStore();
    const stop = store.watchPage(BUDGET, jest.fn());

    // A pill that goes and comes back while the answer is on its way.
    stop();
    store.watchPage(BUDGET, jest.fn());
    store.watchPage(BUDGET, jest.fn());
    await settle();

    // One page alone needs no batch: the app's own lookup answers it.
    expect(pageRequests()).toEqual({ batched: 0, alone: 1 });
    expect(loadViewMeta).toHaveBeenCalledWith(BUDGET);
    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: view(BUDGET, 'Budget') });
  });

  it('are read from what the app already holds, without a request', async () => {
    mockIndexed = new Set(ids);
    loadViewMeta.mockImplementation(async (id) => view(id, 'Indexed'));
    const { store } = createStore();

    for (const id of ids) store.watchPage(id, jest.fn());
    await settle();

    expect(mockGetMultiple).not.toHaveBeenCalled();
    expect(loadViewMeta.mock.calls).toEqual(ids.map((id) => [id, undefined, { metadataOnly: true }]));
  });

  it.each<[string, () => Promise<View | null>, string]>([
    ['is in the trash', () => Promise.reject(new ViewMetadataError('in_trash')), 'in_trash'],
    ['is not in the workspace', () => Promise.reject(new ViewMetadataError('not_found')), 'not_found'],
    ['is refused to the reader', () => Promise.reject({ code: 403 }), 'denied'],
    ['does not exist', () => Promise.reject({ code: 404 }), 'not_found'],
    ['was deleted', () => Promise.reject({ code: 410 }), 'deleted'],
    ['needs the reader to sign in', () => Promise.reject({ code: 401 }), 'unauthorized'],
    ['could not be loaded', () => Promise.reject(new Error('Network Error')), 'load_failed'],
    ['has no answer', () => Promise.resolve(null), 'not_found'],
  ])('say why, with no title, when a page %s', async (_case, answer, reason) => {
    // The batched read leaves out a page the reader cannot have. The app's own lookup says why.
    mockGetMultiple.mockResolvedValue([view(ids[1], 'Readable')]);
    loadViewMeta.mockImplementation(answer);
    const { store } = createStore();

    store.watchPage(BUDGET, jest.fn());
    store.watchPage(ids[1], jest.fn());
    await settle();

    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason });
    expect(store.pageState(ids[1])).toEqual({ status: 'available', view: view(ids[1], 'Readable') });
    expect(loadViewMeta.mock.calls).toEqual([[BUDGET]]);
  });

  it('are not asked for again within 30 seconds of a failure, and are after that', async () => {
    loadViewMeta.mockRejectedValue({ code: 403 });
    const { store } = createStore();

    store.watchPage(BUDGET, jest.fn())();
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(loadViewMeta).toHaveBeenCalledTimes(1);

    // The question scrolls away and back, or another question mentions the page.
    clock += MENTION_FAILURE_TTL_MS - 1;
    store.watchPage(BUDGET, jest.fn())();
    await settle();
    expect(loadViewMeta).toHaveBeenCalledTimes(1);
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });

    clock += 1;
    loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget'));
    const listener = jest.fn();

    store.watchPage(BUDGET, listener);
    expect(store.pageState(BUDGET)).toEqual({ status: 'resolving' });
    await settle();

    expect(loadViewMeta).toHaveBeenCalledTimes(2);
    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: view(BUDGET, 'Budget') });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('are asked of the server itself when the reader retries', async () => {
    loadViewMeta.mockRejectedValue(new Error('Network Error'));
    const { store } = createStore();
    const listener = jest.fn();

    store.watchPage(BUDGET, listener);
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'load_failed' });

    loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget'));
    store.retryPage(BUDGET);
    // A second press while the answer is on its way asks for nothing more.
    store.retryPage(BUDGET);
    expect(store.pageState(BUDGET)).toEqual({ status: 'resolving' });
    await settle();

    expect(loadViewMeta.mock.calls).toEqual([[BUDGET], [BUDGET, undefined, { authoritative: true }]]);
    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: view(BUDGET, 'Budget') });
  });
});

describe("a guest's pages", () => {
  it('come from the outline alone: a page outside it is one the guest has no access to', async () => {
    const { store, emitter } = createStore('guest');
    const listener = jest.fn();

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });

    store.watchPage(PLAN, listener);
    store.watchPage(BUDGET, listener);
    store.watchPage(NOTES, listener);
    await settle();
    // Not later, not when asked to try again, and not when access is said to be back.
    clock += 10 * MENTION_FAILURE_TTL_MS;
    store.watchPage(BUDGET, listener);
    store.retryPage(BUDGET);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: BUDGET });
    await settle();

    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('wait for the outline before they are called closed to the guest', async () => {
    outline = [];
    const { store, emitter } = createStore('guest');
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    store.watchPage(BUDGET, listener);
    expect(store.pageState(PLAN)).toEqual({ status: 'resolving' });
    expect(store.pageState(BUDGET)).toEqual({ status: 'resolving' });

    outline = outlineWith(plan);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(listener).toHaveBeenCalledTimes(2);
    await settle();
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('are closed to the guest as soon as the outline no longer lists them', () => {
    const { store, emitter } = createStore('guest');

    store.watchPage(PLAN, jest.fn());
    outline = outlineWith();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);

    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
  });

  it('are open again once access is given back and the outline lists them', () => {
    const { store, emitter } = createStore('guest');

    store.watchPage(PLAN, jest.fn());
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });

    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });
});

describe('the pages of a reader the app has not placed in the workspace yet', () => {
  it('come from the outline, and are neither asked for nor called closed', async () => {
    const { store, emitter } = createStore('unknown');
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    store.watchPage(BUDGET, listener);
    await settle();
    clock += 10 * MENTION_FAILURE_TTL_MS;
    store.watchPage(BUDGET, jest.fn());
    store.retryPage(BUDGET);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: BUDGET });
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    // A guest would have no access to it, and a member's would be looked up. Which it is will be known.
    expect(store.pageState(BUDGET)).toEqual({ status: 'resolving' });
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('what the app tells the store', () => {
  it('is heard by one listener for each event, however many pills there are', () => {
    const emitter = new EventEmitter();
    const store = createChatMentionStore({
      workspaceId: WORKSPACE,
      reader: 'member',
      readOutline: () => outline,
      loadViewMeta,
      getMentionUser,
    });
    const events = [
      APP_EVENTS.OUTLINE_LOADED,
      APP_EVENTS.VIEW_META_CHANGED,
      APP_EVENTS.TRASH_UPDATED,
      APP_EVENTS.VIEW_ACCESS_REVOKED,
      APP_EVENTS.VIEW_ACCESS_RESTORED,
      APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED,
      APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED,
    ];
    const disconnect = store.connect(emitter);

    for (let pill = 0; pill < 40; pill++) {
      store.watchPage(pill % 2 ? PLAN : NOTES, jest.fn());
      store.watchPerson(ANNIE, jest.fn());
    }

    for (const event of events) expect(emitter.listenerCount(event)).toBe(1);
    expect(emitter.eventNames()).toHaveLength(events.length);

    disconnect();
    expect(emitter.eventNames()).toEqual([]);
  });

  it('renames a page the reader can open', () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();
    const renamed = view(PLAN, 'Q4 Plan');

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.VIEW_META_CHANGED, renamed);
    emitter.emit(APP_EVENTS.VIEW_META_CHANGED, view('another-page', 'Unrelated'));

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: renamed });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('gives no title to a reader who cannot open the page, even when the page is renamed', async () => {
    outline = outlineWith();
    loadViewMeta.mockRejectedValue({ code: 403 });
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    emitter.emit(APP_EVENTS.VIEW_META_CHANGED, view(BUDGET, 'Salaries 2027'));

    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
  });

  it('follows the outline: a new title, a page that appears, and nothing for a page that is unchanged', async () => {
    loadViewMeta.mockRejectedValue({ code: 404 });
    const { store, emitter } = createStore();
    const planListener = jest.fn();
    const notesListener = jest.fn();
    const budgetListener = jest.fn();

    store.watchPage(PLAN, planListener);
    store.watchPage(NOTES, notesListener);
    store.watchPage(BUDGET, budgetListener);
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'not_found' });
    budgetListener.mockClear();
    const notesBefore = store.pageState(NOTES);

    // The app builds the outline anew for every change in the folder.
    const budget = view(BUDGET, 'Budget');
    const renamed = view(PLAN, 'Q4 Plan', { children: [view(NOTES, 'Notes')] });

    outline = outlineWith(renamed, budget);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: renamed });
    expect(planListener).toHaveBeenCalledTimes(1);
    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: budget });
    expect(budgetListener).toHaveBeenCalledTimes(1);
    expect(store.pageState(NOTES)).toBe(notesBefore);
    expect(notesListener).not.toHaveBeenCalled();
  });

  it('follows what a pill shows of a page: its icon, cover, lock and privacy', () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();
    const changes: Partial<View>[] = [
      { icon: { ty: 0, value: '📈' } },
      { extra: { is_space: false, cover: { type: 'color', value: '0xff00ff00' } } as View['extra'] },
      { is_locked: true },
      { is_private: true },
      { layout: ViewLayout.Grid },
    ];

    store.watchPage(PLAN, listener);
    for (const change of changes) {
      outline = outlineWith(view(PLAN, 'Q3 Plan', change));
      emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    }

    expect(listener).toHaveBeenCalledTimes(changes.length);
    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: view(PLAN, 'Q3 Plan', { layout: ViewLayout.Grid }) });
  });

  it('asks again for a page that the outline no longer lists', async () => {
    loadViewMeta.mockRejectedValue(new ViewMetadataError('in_trash'));
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    outline = outlineWith();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);

    // The title is gone at once: whether the reader may still have it is not known.
    expect(store.pageState(PLAN)).toEqual({ status: 'resolving' });
    await settle();
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'in_trash' });
    expect(loadViewMeta.mock.calls).toEqual([[PLAN]]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('asks again for a page that could not be loaded, once the outline loads 30 seconds later', async () => {
    outline = outlineWith();
    loadViewMeta.mockRejectedValue(new Error('Network Error'));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'load_failed' });

    // The outline loads when the app is in touch with the server again. Too soon, nothing is asked.
    clock += MENTION_FAILURE_TTL_MS - 1;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();
    expect(loadViewMeta).toHaveBeenCalledTimes(1);

    clock += 1;
    loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget'));
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();

    expect(loadViewMeta).toHaveBeenCalledTimes(2);
    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: view(BUDGET, 'Budget') });
  });

  it('does not ask again, when the outline loads, for a page no pill shows or one the server refused', async () => {
    outline = outlineWith();
    loadViewMeta.mockImplementation((id) => Promise.reject(id === BUDGET ? { code: 403 } : new Error('Network Error')));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    // The pill of the second page went away with its question.
    store.watchPage(NOTES, jest.fn())();
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(store.pageState(NOTES)).toEqual({ status: 'unavailable', reason: 'load_failed' });
    loadViewMeta.mockClear();
    mockGetMultiple.mockClear();

    clock += 10 * MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();

    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('leaves a page alone that it looked up, when the outline does not list it', async () => {
    outline = outlineWith();
    loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget'));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(plan));
    await settle();

    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: view(BUDGET, 'Budget') });
    expect(loadViewMeta).toHaveBeenCalledTimes(1);
  });

  it('takes the answer of the outline over a lookup that started before it', async () => {
    let answer!: (view: View) => void;

    outline = outlineWith();
    loadViewMeta.mockReturnValue(new Promise<View>((resolve) => (answer = resolve)));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    const current = view(BUDGET, 'Budget 2027');

    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(current));
    answer(view(BUDGET, 'Budget 2026'));
    await settle();

    expect(store.pageState(BUDGET)).toEqual({ status: 'available', view: current });
  });

  it('closes a page at once when the reader loses access to it, whatever the outline still lists', async () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });

    // An outline that was read before access was taken away still has the page and its title.
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(plan));
    emitter.emit(APP_EVENTS.VIEW_META_CHANGED, view(PLAN, 'Q4 Plan'));
    await settle();

    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('does not believe the outline for a page whose access was taken away before a pill showed it', async () => {
    loadViewMeta.mockRejectedValue({ code: 403 });
    const { store, emitter } = createStore();

    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    expect(store.pageState(PLAN)).toEqual({ status: 'resolving' });

    store.watchPage(PLAN, jest.fn());
    await settle();

    expect(loadViewMeta.mock.calls).toEqual([[PLAN, undefined, { authoritative: true }]]);
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
  });

  it('drops the answer of a lookup that started before access was taken away', async () => {
    let answer!: (view: View) => void;

    outline = outlineWith();
    loadViewMeta.mockReturnValue(new Promise<View>((resolve) => (answer = resolve)));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: BUDGET });
    answer(view(BUDGET, 'Budget'));
    await settle();

    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'denied' });
  });

  it('asks the server itself before it opens a page whose access was given back', async () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();
    const restored = view(PLAN, 'Q3 Plan (restored)');

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    loadViewMeta.mockResolvedValue(restored);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });

    expect(store.pageState(PLAN)).toEqual({ status: 'resolving' });
    await settle();

    expect(loadViewMeta.mock.calls).toEqual([[PLAN, undefined, { authoritative: true }]]);
    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: restored });

    // From here on the outline is believed again.
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(plan));
    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
  });

  it('keeps a page closed when the server still refuses it after access was said to be back', async () => {
    const { store, emitter } = createStore();

    store.watchPage(PLAN, jest.fn());
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    loadViewMeta.mockRejectedValue({ code: 403 });
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });
    await settle();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(plan));

    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
  });

  it('rechecks with the server after access returns through a parent', async () => {
    const { store, emitter } = createStore();

    store.watchPage(PLAN, jest.fn());
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    outline = outlineWith();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
    clock += MENTION_FAILURE_TTL_MS + 1;
    loadViewMeta.mockResolvedValue(plan);
    outline = outlineWith(plan);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: 'space' });
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();
    expect(loadViewMeta).toHaveBeenCalledWith(PLAN, undefined, { authoritative: true });
    expect(store.pageState(PLAN).status).toBe('available');
  });

  it('keeps a revoked page closed after an empty answer, and drops a late answer after a move to Trash', async () => {
    const { store, emitter } = createStore();

    store.watchPage(PLAN, jest.fn());
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    clock += MENTION_FAILURE_TTL_MS;
    loadViewMeta.mockResolvedValueOnce(null);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(loadViewMeta).toHaveBeenCalledTimes(1);
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
    await settle();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'not_found' });

    clock += MENTION_FAILURE_TTL_MS;
    loadViewMeta.mockResolvedValue(plan);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(loadViewMeta).toHaveBeenCalledTimes(2);
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [plan] });
    await settle();
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'in_trash' });
  });

  it.each(['guest', 'unknown'] as const)('never probes revoked pages for a %s reader', async (reader) => {
    const { store, emitter } = createStore(reader);

    store.watchPage(PLAN, jest.fn());
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: PLAN });
    clock += MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'denied' });
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('asks nothing when access is given back to a page the reader has open', async () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: PLAN });
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: 'a-page-no-question-mentions' });
    await settle();

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(listener).not.toHaveBeenCalled();
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('shows a page as in the trash while the trash lists it, and as it is once it is restored', () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [view(PLAN, 'Q3 Plan')] });
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'in_trash' });

    // A stale outline, a rename and a retry cannot override the current trash list.
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outlineWith(plan));
    emitter.emit(APP_EVENTS.VIEW_META_CHANGED, plan);
    store.retryPage(PLAN);
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'in_trash' });
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });

    // The trash of another workspace says nothing of this one.
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'another-workspace', trashItems: [] });
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'another-workspace', trashItems: [view(NOTES, 'Notes')] });
    expect(store.pageState(PLAN)).toEqual({ status: 'unavailable', reason: 'in_trash' });
    expect(store.pageState(NOTES)).toEqual({ status: 'available', view: plan.children[0] });

    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [] });
    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('asks again for a page that left the trash and is not in the outline', async () => {
    outline = outlineWith();
    loadViewMeta.mockRejectedValue(new ViewMetadataError('in_trash'));
    const { store, emitter } = createStore();

    store.watchPage(BUDGET, jest.fn());
    await settle();
    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'in_trash' });

    // Deleted for good.
    loadViewMeta.mockRejectedValue({ code: 404 });
    emitter.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [] });
    await settle();

    expect(store.pageState(BUDGET)).toEqual({ status: 'unavailable', reason: 'not_found' });
  });

  it('ignores a change of access that names no page', () => {
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPage(PLAN, listener);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: null });
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED);
    emitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, {});

    expect(store.pageState(PLAN)).toEqual({ status: 'available', view: plan });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('the place of a page', () => {
  it('is the pages above it in the outline, the topmost first', () => {
    const { store } = createStore();

    expect(store.pageAncestors(NOTES).map(({ name }) => name)).toEqual(['General', 'Q3 Plan']);
    expect(store.pageAncestors(PLAN).map(({ name }) => name)).toEqual(['General']);
  });

  it('keeps the first matching path and follows a child loaded only under another occurrence', () => {
    outline = [
      view('space', 'General', { children: [view(PLAN, 'First')] }),
      view('shared', 'Shared', { children: [plan] }),
    ];
    const { store, emitter } = createStore();
    const listener = jest.fn();
    const stop = store.watchOutline(listener);
    const first = store.pageAncestors(PLAN);

    expect(first.map(({ name }) => name)).toEqual(['General']);
    expect(store.pageAncestors(PLAN)).toBe(first);
    expect(store.pageState(PLAN)).toMatchObject({ view: { name: 'First' } });
    expect(store.pageAncestors(NOTES).map(({ name }) => name)).toEqual(['Shared', 'Q3 Plan']);
    outline = outlineWith(plan);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(store.pageAncestors(NOTES).map(({ name }) => name)).toEqual(['General', 'Q3 Plan']);
    stop();
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('is unknown for a page the outline does not hold', () => {
    const { store } = createStore();

    expect(store.pageAncestors(BUDGET)).toEqual([]);
    outline = undefined;
    expect(store.pageAncestors(PLAN)).toEqual([]);
  });

  it('leaves out the view of a dashboard widget, which no list shows', () => {
    const extra = { is_space: false, dashboard_owner: 'dashboard' };
    const widget = view('widget', 'Grid', { extra, children: [plan] });

    outline = outlineWith(widget);
    const { store } = createStore();

    expect(store.pageAncestors(NOTES).map(({ name }) => name)).toEqual(['General', 'Q3 Plan']);
  });

  it('leaves out the space that only holds what was shared with the reader', () => {
    outline = [view('shared', 'Shared with me', { extra: { is_space: true, is_hidden_space: true }, children: [plan] })];
    const { store } = createStore();

    expect(store.pageAncestors(NOTES).map(({ name }) => name)).toEqual(['Q3 Plan']);
  });
});

describe('a person', () => {
  it('drops a late roster result after removal and refreshes on rejoining or changing role', async () => {
    const { store, emitter } = createStore();
    let finish!: (result: MentionablePerson) => void;

    const pending = new Promise<MentionablePerson>((resolve) => {
      finish = resolve;
    });

    getMentionUser.mockReturnValueOnce(pending);
    store.watchPerson(ANNIE, jest.fn());
    store.watchPerson(ANNIE, jest.fn());
    emitter.emit(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, { removedMember: { userUuid: ANNIE } });
    expect(store.personState(ANNIE)).toEqual({ status: 'left' });

    const guest = person({ role: MentionPersonRole.Guest });

    getMentionUser.mockResolvedValueOnce(guest);
    emitter.emit(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, { newMember: { userUuid: ANNIE } });
    await settle();
    finish(person());
    await settle();
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: guest });

    emitter.emit(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, { updateMemberRole: { userUuid: ANNIE } });
    await settle();
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: person() });
    expect(getMentionUser).toHaveBeenCalledTimes(3);
  });

  it('refreshes only visible affected people and ignores page mention notifications', async () => {
    const { store, emitter } = createStore();

    store.watchPerson(ANNIE, jest.fn());
    store.watchPerson('other', jest.fn())();
    await settle();
    getMentionUser.mockClear();
    emitter.emit(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, { pageMention: {} });
    emitter.emit(APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED, { userUuid: 'other' });
    expect(getMentionUser).not.toHaveBeenCalled();
    const renamed = person({ name: 'Updated name' });

    getMentionUser.mockResolvedValueOnce(renamed);
    emitter.emit(APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED, { userUuid: ANNIE });
    await settle();
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: renamed });
    expect(getMentionUser.mock.calls).toEqual([[ANNIE]]);
    store.watchPerson('other', jest.fn());
    expect(getMentionUser).toHaveBeenCalledWith('other');
  });

  it('is read from the roster once, however many pills name them', async () => {
    const { store } = createStore();
    const first = jest.fn();
    const second = jest.fn();
    const gone = jest.fn();

    expect(store.personState(ANNIE)).toEqual({ status: 'resolving' });
    await settle();
    expect(getMentionUser).not.toHaveBeenCalled();

    store.watchPerson(ANNIE, first);
    store.watchPerson(ANNIE, second);
    // A pill that is gone before the roster answers hears nothing.
    store.watchPerson(ANNIE, gone)();
    await settle();
    store.watchPerson(ANNIE, jest.fn());
    await settle();

    expect(getMentionUser.mock.calls).toEqual([[ANNIE]]);
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: person() });
    expect(store.personState(ANNIE)).toBe(store.personState(ANNIE));
    expect([first, second, gone].map((listener) => listener.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('has left the workspace when the roster does not list them', async () => {
    getMentionUser.mockResolvedValue(undefined);
    const { store } = createStore();

    store.watchPerson(ANNIE, jest.fn())();
    await settle();
    clock += 10 * MENTION_FAILURE_TTL_MS;
    store.watchPerson(ANNIE, jest.fn());
    await settle();

    expect(store.personState(ANNIE)).toEqual({ status: 'left' });
    // The roster was asked once: that it lists no such person is an answer, not a failure.
    expect(getMentionUser).toHaveBeenCalledTimes(1);
  });

  it('is unknown while the roster cannot be loaded, which is tried again after 30 seconds', async () => {
    getMentionUser.mockRejectedValue(new Error('Network Error'));
    const { store } = createStore();
    const listener = jest.fn();

    store.watchPerson(ANNIE, listener);
    await settle();
    expect(store.personState(ANNIE)).toEqual({ status: 'unknown' });

    clock += MENTION_FAILURE_TTL_MS - 1;
    store.watchPerson(ANNIE, jest.fn());
    await settle();
    expect(getMentionUser).toHaveBeenCalledTimes(1);

    clock += 1;
    getMentionUser.mockResolvedValue(person());
    store.watchPerson(ANNIE, jest.fn());
    // Nothing is known of the person until the roster answers.
    expect(store.personState(ANNIE)).toEqual({ status: 'unknown' });
    await settle();

    expect(getMentionUser).toHaveBeenCalledTimes(2);
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: person() });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('is read again once the outline loads, 30 seconds after the roster could not be loaded', async () => {
    getMentionUser.mockRejectedValue(new Error('Network Error'));
    const { store, emitter } = createStore();
    const listener = jest.fn();

    store.watchPerson(ANNIE, listener);
    await settle();
    expect(store.personState(ANNIE)).toEqual({ status: 'unknown' });

    clock += MENTION_FAILURE_TTL_MS - 1;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();
    expect(getMentionUser).toHaveBeenCalledTimes(1);

    clock += 1;
    getMentionUser.mockResolvedValue(person());
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();

    expect(getMentionUser).toHaveBeenCalledTimes(2);
    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: person() });
  });

  it('is not read again for someone who left, or for someone no pill shows', async () => {
    getMentionUser.mockImplementation((id) => (id === ANNIE ? Promise.resolve(undefined) : Promise.reject(new Error('down'))));
    const { store, emitter } = createStore();

    store.watchPerson(ANNIE, jest.fn());
    store.watchPerson('someone-else', jest.fn())();
    await settle();
    getMentionUser.mockClear();

    clock += 10 * MENTION_FAILURE_TTL_MS;
    emitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    await settle();

    expect(getMentionUser).not.toHaveBeenCalled();
    expect(store.personState(ANNIE)).toEqual({ status: 'left' });
  });

  it('is read for a guest as for a member', async () => {
    getMentionUser.mockResolvedValue(person({ role: MentionPersonRole.Guest }));
    const { store } = createStore('guest');

    store.watchPerson(ANNIE, jest.fn());
    await settle();

    expect(store.personState(ANNIE)).toEqual({ status: 'member', person: person({ role: MentionPersonRole.Guest }) });
  });
});
