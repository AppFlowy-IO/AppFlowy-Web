import {
  addReader,
  computeWithRelatedDatabases,
  forgetRelatedDatabases,
  isViewClosed,
  observedSources,
  openRelatedDatabase,
  openRelatedDatabaseToObserve,
  peekRelatedDatabase,
  RelatedLoaders,
  retryMissingDatabases,
  stillCounts,
  waitForRelatedDatabase,
  watchReaders,
} from '@/application/database-yjs/related-databases';
import { Semaphore } from '@/application/database-yjs/semaphore';
import { YDoc } from '@/application/types';

import { databaseDoc, Failure, NO_ACCESS, NO_CONNECTION, NOT_FOUND, rowDoc } from './database-documents';

const START = new Date(2026, 11, 27, 12, 0).getTime();
const seconds = () => Math.round((Date.now() - START) / 100) / 10;
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The databases of an app, of which some cannot be opened. */
function openApp(away: Record<string, Failure> = {}) {
  const docs: Record<string, YDoc> = {};
  /** When somebody asked for a database, in seconds. */
  const asked: Record<string, number[]> = {};
  const loadView = jest.fn(async (databaseId: string) => {
    (asked[databaseId] ??= []).push(seconds());
    if (away[databaseId]) {
      const { error, takes } = away[databaseId];

      if (takes) await sleep(takes);
      if (away[databaseId]) throw error;
    }

    return (docs[databaseId] ??= databaseDoc());
  });

  return {
    away,
    asked,
    docs,
    loadView,
    /** The loaders of a view, which has only the one for pages for itself. */
    openView: (loaders: RelatedLoaders = {}): RelatedLoaders => ({
      loadView,
      getViewIdFromDatabaseId: async (databaseId) => databaseId,
      createRow: async () => rowDoc({}),
      ...loaders,
    }),
  };
}

/** A failure without a delay. */
const AT_ONCE: Failure = { ...NO_ACCESS, takes: 0 };

const goOnline = () => window.dispatchEvent(new Event('online'));

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(START);
});

afterEach(() => {
  forgetRelatedDatabases();
  jest.useRealTimers();
});

describe('opening a related database', () => {
  it('takes one request for everybody, and none later', async () => {
    const app = openApp();
    const opened = await Promise.all([1, 2, 3].map(() => openRelatedDatabase('tasks', app.openView())));

    expect(opened.map(({ doc }) => doc)).toEqual([app.docs.tasks, app.docs.tasks, app.docs.tasks]);
    await pass(3_600_000);
    expect(peekRelatedDatabase('tasks', app.openView())).toEqual({ doc: app.docs.tasks, viewId: 'tasks' });
    await openRelatedDatabase('tasks', app.openView());
    expect(app.asked.tasks).toEqual([0]);
  });

  it('tells why there is none', async () => {
    const app = openApp({ tasks: AT_ONCE, people: { ...NO_CONNECTION, takes: 0 } });
    const view = app.openView();

    expect(peekRelatedDatabase('tasks', view)).toBeUndefined();
    expect(await openRelatedDatabase('tasks', view)).toEqual({ doc: null, reason: 'source', error: AT_ONCE.error });
    expect(await openRelatedDatabase('people', view)).toEqual({
      doc: null,
      reason: 'connection',
      error: NO_CONNECTION.error,
    });
    expect(await openRelatedDatabase('steps', {})).toEqual({ doc: null, reason: 'source' });
  });

  it('gives a failure as the answer to everybody for a second', async () => {
    const app = openApp({ tasks: NO_ACCESS });
    const failure = openRelatedDatabase('tasks', app.openView());

    await pass(500);
    expect(await failure).toMatchObject({ doc: null });
    expect(peekRelatedDatabase('tasks', app.openView())).toMatchObject({ doc: null });
    await openRelatedDatabase('tasks', app.openView());
    expect(app.asked.tasks).toEqual([0]);
    await pass(1_000);
    expect(peekRelatedDatabase('tasks', app.openView())).toBeUndefined();
  });

  it('takes one more attempt for a view that has just been opened, although others wait', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const [first, second] = [app.openView(), app.openView()];

    await openRelatedDatabase('tasks', first);
    waitForRelatedDatabase('tasks', first, () => undefined);
    await pass(100_000);
    // It knows, so it does not ask.
    expect(await openRelatedDatabase('tasks', first)).toMatchObject({ doc: null });
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 62]);
    expect(await openRelatedDatabase('tasks', second)).toMatchObject({ doc: null });
    await pass(20_000);
    expect(await openRelatedDatabase('tasks', second)).toMatchObject({ doc: null });
    // The others go on as if nothing had happened.
    await pass(10_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 62, 100, 126]);
  });

  it('gives an observer the document that is open now', async () => {
    const app = openApp();
    const view = app.openView();

    await openRelatedDatabase('tasks', view);
    const before = app.docs.tasks;

    expect(await openRelatedDatabaseToObserve('tasks', view)).toEqual({ doc: before, viewId: 'tasks' });
    app.docs.tasks = databaseDoc();
    expect((await openRelatedDatabaseToObserve('tasks', view)).doc).toBe(app.docs.tasks);
    expect(peekRelatedDatabase('tasks', view)?.doc).toBe(app.docs.tasks);
    app.away.tasks = NO_CONNECTION;
    const known = openRelatedDatabaseToObserve('tasks', view);

    await pass(NO_CONNECTION.takes);
    expect((await known).doc).toBe(app.docs.tasks);
  });

  it.each([
    ['is gone', NOT_FOUND],
    ['this person may not open any more', NO_ACCESS],
  ])('gives nobody the known document of a database that %s', async (_what, failure) => {
    const app = openApp();
    const view = app.openView();

    await openRelatedDatabase('tasks', view);
    app.away.tasks = failure;
    const observed = openRelatedDatabaseToObserve('tasks', view);

    await pass(2 * failure.takes);
    expect(await observed).toEqual({ doc: null, reason: 'source', error: failure.error });
    expect(peekRelatedDatabase('tasks', view)).toMatchObject({ doc: null, reason: 'source' });
  });

  it('asks again, once for everybody, after a document was closed', async () => {
    const app = openApp();
    const view = app.openView();
    const close = () => {
      app.docs.tasks.destroy();
      delete app.docs.tasks;
    };

    await openRelatedDatabase('tasks', view);
    close();
    expect(peekRelatedDatabase('tasks', view)).toBeUndefined();
    const opened = await Promise.all([1, 2, 3].map(() => openRelatedDatabaseToObserve('tasks', app.openView())));

    expect(opened.every(({ doc }) => doc === app.docs.tasks)).toBe(true);
    expect(app.asked.tasks).toEqual([0, 0]);

    // While somebody asks for it, and without a connection.
    app.away.tasks = NO_CONNECTION;
    const observed = openRelatedDatabaseToObserve('tasks', view);

    close();
    await pass(2 * NO_CONNECTION.takes);
    expect(await observed).toMatchObject({ doc: null, reason: 'connection' });
  });

  it('is not held up by an observer that has to look for its view', async () => {
    const app = openApp();
    const observed = openRelatedDatabaseToObserve(
      'tasks',
      app.openView({ getViewIdFromDatabaseId: () => sleep(7_000).then(() => 'tasks') })
    );

    expect((await openRelatedDatabase('tasks', app.openView())).doc).toBe(app.docs.tasks);
    await pass(7_000);
    expect((await observed).doc).toBe(app.docs.tasks);
  });

  it('keeps the fifty databases that were needed last', async () => {
    const app = openApp();
    const view = app.openView();

    for (let number = 0; number < 50; number += 1) await openRelatedDatabase(`database-${number}`, view);
    peekRelatedDatabase('database-0', view);
    await openRelatedDatabase('one-more', view);
    expect(peekRelatedDatabase('database-0', view)?.doc).toBeTruthy();
    expect(peekRelatedDatabase('database-1', view)).toBeUndefined();
  });
});

describe('waiting for a related database', () => {
  /** Several views that found it missing. Tells how often each of them was told that it is open. */
  const waitFor = async (app: ReturnType<typeof openApp>, count: number) => {
    const views = Array.from({ length: count }, () => ({ loaders: app.openView(), told: [] as number[] }));

    const stops = views.map(({ loaders, told }) => {
      void openRelatedDatabase('tasks', loaders);
      return waitForRelatedDatabase('tasks', loaders, () => told.push(seconds()));
    });

    await pass(app.away.tasks?.takes ?? 0);
    return { told: () => views.map(({ told }) => told), stops };
  };

  it('tries again less and less often, once for all who wait', async () => {
    const app = openApp({ tasks: AT_ONCE });

    await waitFor(app, 100);
    await pass(2_300_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 62, 126, 254, 510, 1_022, 1_622, 2_222]);
    expect(jest.getTimerCount()).toBe(1);
  });

  it('tries again every half a minute at least while it is out of reach', async () => {
    const app = openApp({ tasks: { ...NO_CONNECTION, takes: 0 } });

    await waitFor(app, 100);
    await pass(200_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 60, 90, 120, 150, 180]);
    // From now on, nobody may open it.
    app.away.tasks = AT_ONCE;
    await pass(300_000);
    expect(app.asked.tasks!.slice(10)).toEqual([210, 270, 390]);
  });

  it('tells everybody once as soon as it is open, and leaves nothing behind', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { told } = await waitFor(app, 3);

    await pass(3_000);
    delete app.away.tasks;
    await pass(3_600_000);
    expect(told()).toEqual([[6], [6], [6]]);
    expect(app.asked.tasks).toEqual([0, 2, 6]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('tells everybody when somebody else has opened it', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { told } = await waitFor(app, 2);

    await pass(40_000);
    delete app.away.tasks;
    await openRelatedDatabase('tasks', app.openView());
    expect(told()).toEqual([[40], [40]]);
  });

  it('tells somebody who begins to wait when it is open already', async () => {
    const app = openApp();
    const onOpen = jest.fn();

    await openRelatedDatabase('tasks', app.openView());
    waitForRelatedDatabase('tasks', app.openView(), onOpen);
    waitForRelatedDatabase('tasks', app.openView(), onOpen)();
    expect(onOpen).not.toHaveBeenCalled();
    await pass(0);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('tries at once when the browser comes online, and soon again if that fails', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { told } = await waitFor(app, 2);

    await pass(100_000);
    goOnline();
    await pass(1_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 62, 100]);
    delete app.away.tasks;
    await pass(1_000);
    expect(told()).toEqual([[102], [102]]);
  });

  it('tries at once when this person may have got access, and soon again if that fails', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { told } = await waitFor(app, 2);

    await pass(100_000);
    retryMissingDatabases(app.openView());
    await pass(1_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 62, 100]);
    delete app.away.tasks;
    await pass(3_000);
    expect(told()).toEqual([[104], [104]]);
  });

  it('tries at once when the browser comes online, although a view was opened in the meantime', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { told } = await waitFor(app, 1);

    await pass(50_000);
    await openRelatedDatabase('tasks', app.openView());
    await pass(50_000);
    delete app.away.tasks;
    goOnline();
    await pass(0);
    expect(told()).toEqual([[100]]);
  });

  it.each<[string, Failure, number]>([
    ['not again', AT_ONCE, 6],
    ['without a word why, once that has lasted for a while', { error: undefined, takes: 0 }, 30],
  ])('tells once that a database is gone that was out of reach: %s', async (_when, refusal, second) => {
    const app = openApp({ tasks: { ...NO_CONNECTION, takes: 0 } });
    const getViewIdFromDatabaseId = async (id: string) => (app.away.tasks === refusal && !refusal.error ? null : id);
    const view = app.openView({ getViewIdFromDatabaseId });
    const gone: number[] = [];

    expect(await openRelatedDatabase('tasks', view)).toMatchObject({ reason: 'connection' });
    const stop = waitForRelatedDatabase(
      'tasks',
      view,
      () => undefined,
      () => gone.push(seconds())
    );

    await pass(3_000);
    app.away.tasks = refusal;
    await pass(3_600_000);
    expect(gone).toEqual([second]);
    expect(peekRelatedDatabase('tasks', view)).toMatchObject({ reason: 'source' });
    stop();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('goes on with the loaders of those who are still there', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const used: string[] = [];
    const [first, second] = ['first', 'second'].map((view) =>
      app.openView({
        getViewIdFromDatabaseId: async (databaseId) => {
          used.push(`${view} at ${seconds()}`);
          return databaseId;
        },
      })
    );
    const onOpen = jest.fn();

    await openRelatedDatabase('tasks', first);
    const stop = waitForRelatedDatabase('tasks', first, onOpen);

    await pass(1_000);
    waitForRelatedDatabase('tasks', second, () => onOpen('second'));
    await pass(2_000);
    stop();
    delete app.away.tasks;
    await pass(10_000);
    expect(used).toEqual(['first at 0', 'first at 2', 'second at 6']);
    expect(onOpen.mock.calls).toEqual([['second']]);
  });

  it('costs nothing when nobody waits any more', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { stops, told } = await waitFor(app, 2);

    await pass(3_000);
    stops.forEach((stop) => stop());
    await pass(0);
    expect(jest.getTimerCount()).toBe(0);
    delete app.away.tasks;
    goOnline();
    await pass(3_600_000);
    expect(app.asked.tasks).toEqual([0, 2]);
    expect(told()).toEqual([[], []]);
  });

  it('keeps its pause for somebody who only subscribes anew, but not for somebody who comes later', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const { stops } = await waitFor(app, 1);
    const view = app.openView();

    await pass(20_000);
    stops[0]();
    await pass(100);
    const stop = waitForRelatedDatabase('tasks', view, () => undefined);

    await pass(900);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14]);
    await pass(9_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30]);
    stop();
    await pass(10_000);
    waitForRelatedDatabase('tasks', view, () => undefined);
    await pass(7_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14, 30, 40, 44]);
  });

  it('ends after a restore, and everybody has to ask again', async () => {
    const app = openApp({ tasks: AT_ONCE, people: AT_ONCE });
    const { told } = await waitFor(app, 2);

    await openRelatedDatabase('steps', app.openView());
    await pass(20_000);
    forgetRelatedDatabases();
    expect(told()).toEqual([[20], [20]]);
    await pass(3_600_000);
    expect(app.asked.tasks).toEqual([0, 2, 6, 14]);
    expect(jest.getTimerCount()).toBe(0);
    expect(peekRelatedDatabase('steps', app.openView())).toBeUndefined();
  });
});

describe('something that was read without a database', () => {
  it('counts while the database is known to be missing, and not any more when it is open', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const view = app.openView();
    const read = { missing: ['tasks'], updatedAt: Date.now() };

    await openRelatedDatabase('tasks', view);
    waitForRelatedDatabase('tasks', view, () => undefined);
    await pass(300_000);
    expect(stillCounts(read, 5_000, view)).toBe(true);
    // Another view asks for itself.
    expect(stillCounts(read, 5_000, app.openView())).toBe(false);
    delete app.away.tasks;
    goOnline();
    await pass(0);
    expect(stillCounts(read, Infinity, view)).toBe(false);
  });

  it('counts for a while if nothing was missing', () => {
    const view = openApp().openView();
    const read = { missing: [], updatedAt: Date.now() - 5_000 };

    expect(stillCounts(read, 5_000, view)).toBe(true);
    expect(stillCounts(read, 4_999, view)).toBe(false);
  });
});

describe('the readers of a view', () => {
  it('are gone when each of them has said so, and can come back', () => {
    const [view, other] = [openApp().openView(), openApp().openView()];

    // Whoever asks without a subscription gets an answer.
    expect(isViewClosed(view)).toBe(false);
    const [first, second] = [addReader(view), addReader(view)];

    first();
    first();
    expect(isViewClosed(view)).toBe(false);
    second();
    expect(isViewClosed(view)).toBe(true);
    expect(isViewClosed(other)).toBe(false);
    addReader(view);
    expect(isViewClosed(view)).toBe(false);
  });

  it('may still be about to come', () => {
    const view = openApp().openView();

    addReader(view)();
    const haveLeft = watchReaders(view);

    expect(haveLeft()).toBe(false);
    const leave = addReader(view);

    expect(haveLeft()).toBe(false);
    leave();
    expect(haveLeft()).toBe(true);
    addReader(view);
    expect(haveLeft()).toBe(false);
  });
});

describe('computing from related databases', () => {
  type Need = (relatedDatabase: Parameters<Parameters<typeof computeWithRelatedDatabases>[0]>[0]) => Promise<unknown>;

  const computeIn = (view: RelatedLoaders, compute: Need, rest: { slots?: Semaphore; isNeeded?: () => boolean } = {}) =>
    computeWithRelatedDatabases(compute, {
      peek: (databaseId) => peekRelatedDatabase(databaseId, view),
      open: (databaseId) => openRelatedDatabase(databaseId, view),
      ...rest,
    });

  /** Needs all of these databases, one after the other. */
  const needs =
    (...databaseIds: string[]): Need =>
    async (relatedDatabase) =>
      databaseIds.map((databaseId) => Boolean(relatedDatabase(databaseId).doc));

  /** Needs all of them, and says so at once. */
  const needsAtOnce =
    (...databaseIds: string[]): Need =>
    (relatedDatabase) =>
      Promise.all(databaseIds.map(async (databaseId) => Boolean(relatedDatabase(databaseId).doc)));

  it('tells which of them are missing', async () => {
    const app = openApp({ tasks: AT_ONCE, steps: AT_ONCE });
    const result = computeIn(app.openView(), needs('people', 'tasks', 'steps'));

    await pass(0);
    expect(await result).toEqual({ result: [true, false, false], missing: ['tasks', 'steps'] });
  });

  it('holds no slot while a database is being opened', async () => {
    const app = openApp({ tasks: NO_CONNECTION });
    const view = app.openView();
    const slots = new Semaphore(1);
    const done: string[] = [];
    const run = (name: string, compute: Need) => computeIn(view, compute, { slots }).then(() => done.push(name));

    void run('tasks', needs('tasks'));
    void run('people, then tasks', needs('people', 'tasks'));
    void run('people', needs('people'));
    await pass(100);
    expect(done).toEqual(['people']);
    await pass(NO_CONNECTION.takes);
    expect(done).toEqual(['people', 'tasks', 'people, then tasks']);
  });

  it('opens all databases of a round at the same time', async () => {
    const app = openApp({ tasks: { ...NO_ACCESS, takes: 3_000 }, people: { ...NO_ACCESS, takes: 3_000 } });
    const done = jest.fn();

    void computeIn(app.openView(), needsAtOnce('tasks', 'people')).then(done);
    await pass(3_000);
    expect(done).toHaveBeenCalledWith({ result: [false, false], missing: ['tasks', 'people'] });
  });

  it('is dropped when nobody needs it any more', async () => {
    const app = openApp({ tasks: NO_CONNECTION });
    const compute = jest.fn(needs('tasks'));
    let isNeeded = true;
    const result = computeIn(app.openView(), compute, { isNeeded: () => isNeeded });

    await pass(1_000);
    isNeeded = false;
    await pass(NO_CONNECTION.takes);
    expect(await result).toBeUndefined();
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('passes on what goes wrong in between, and gives its slot back', async () => {
    const slots = new Semaphore(1);
    const view = openApp().openView();
    const broken = computeIn(
      view,
      async (relatedDatabase) => {
        relatedDatabase('tasks');
        throw new Error('No page');
      },
      { slots }
    );

    await expect(broken).rejects.toThrow('No page');
    await expect(computeIn(view, needs('people'), { slots })).resolves.toMatchObject({ missing: [] });
  });
});

describe('observing related databases and pages', () => {
  const observe = (view: RelatedLoaders) => {
    const [onError, onOpen] = [jest.fn(), jest.fn()];

    return { ...observedSources({ ...view, onError, onOpen }), onError, onOpen };
  };

  it('has what can be opened, although something else is missing', async () => {
    const app = openApp({ tasks: NO_CONNECTION });
    const sources = observe(app.openView());
    const [tasks, people] = [sources.database('tasks'), sources.database('people')];

    expect(await people).toBe(app.docs.people);
    expect(await sources.page('people_rows_ann')).toBeTruthy();
    delete app.away.tasks;
    await pass(NO_CONNECTION.takes);
    expect(await tasks).toBe(app.docs.tasks);
    expect(sources.onError).not.toHaveBeenCalled();
    expect(sources.onOpen).not.toHaveBeenCalled();
  });

  it('asks for each only once, and loads four pages at a time', async () => {
    const app = openApp();
    const createRow = jest.fn(() => sleep(1_000).then(() => rowDoc({})));
    const sources = observe(app.openView({ createRow }));

    for (let round = 0; round < 3; round += 1) {
      void sources.database('tasks');
      for (let page = 0; page < 10; page += 1) void sources.page(`tasks_rows_${page}`);
    }

    await pass(500);
    expect(createRow).toHaveBeenCalledTimes(4);
    await pass(1_000);
    expect(createRow).toHaveBeenCalledTimes(8);
    await pass(5_000);
    expect(createRow).toHaveBeenCalledTimes(10);
    expect(app.asked.tasks).toEqual([0]);
  });

  it('tells when a missing database can be opened, and mentions the error only once', async () => {
    const app = openApp({ tasks: AT_ONCE });
    const view = app.openView();
    const sources = observe(view);
    const database = sources.database('tasks');

    await pass(0);
    expect(await database).toBeNull();
    expect(sources.onError.mock.calls).toEqual([[NO_ACCESS.error]]);
    const again = observe(view);
    const known = again.database('tasks');

    await pass(0);
    expect(await known).toBeNull();
    expect(again.onError).not.toHaveBeenCalled();
    await pass(3_000);
    delete app.away.tasks;
    await pass(3_000);
    expect([sources, again].map(({ onOpen }) => onOpen.mock.calls.length)).toEqual([1, 1]);
    expect(app.asked.tasks).toEqual([0, 2, 6]);
  });

  it('tries missing pages again until one of them is there', async () => {
    const app = openApp();
    const isThere = new Set(['tasks_rows_1']);
    const createRow = jest.fn(async (rowKey: string) => {
      if (isThere.has(rowKey)) return rowDoc({});
      throw new Error(`No ${rowKey}`);
    });
    const sources = observe(app.openView({ createRow }));
    const pages = [1, 2, 3].map((page) => sources.page(`tasks_rows_${page}`));

    expect(await Promise.all(pages)).toEqual([expect.anything(), null, null]);
    expect(sources.onError).toHaveBeenCalledTimes(2);
    await pass(5_000);
    expect(createRow).toHaveBeenCalledTimes(3 + 2);
    isThere.add('tasks_rows_3');
    await pass(1_000);
    expect(sources.onOpen).toHaveBeenCalledTimes(1);
    await pass(3_600_000);
    expect(createRow).toHaveBeenCalledTimes(3 + 2 + 2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('is told nothing and costs nothing after it was closed', async () => {
    const app = openApp({ tasks: AT_ONCE, people: NO_ACCESS });
    const createRow = jest.fn(() => sleep(1_000).then(() => Promise.reject(new Error('Closed'))));
    const sources = observe(app.openView({ createRow }));

    void sources.database('tasks');
    await pass(0);
    sources.onError.mockClear();
    void sources.database('people');
    for (let page = 0; page < 10; page += 1) void sources.page(`tasks_rows_${page}`);
    await pass(1);
    sources.close();
    await pass(3_600_000);
    expect(createRow).toHaveBeenCalledTimes(4);
    expect(app.asked).toEqual({ tasks: [0], people: [0] });
    expect(sources.onError).not.toHaveBeenCalled();
    expect(sources.onOpen).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
