/**
 * The databases that relations lead to.
 *
 * Rollups, the names of related pages, and everybody who observes them need these databases. One place
 * opens them for all: a request is shared, and while a database cannot be opened, one loop tries again
 * for everybody who waits for it.
 */
import { Semaphore } from '@/application/database-yjs/semaphore';
import { FIRST_PAUSE_MS, LONGEST_PAUSE_MS, pauseOrOnline, tryAgain } from '@/application/database-yjs/try-again';
import { LoadViewOptions, YDoc } from '@/application/types';
import { determineErrorType, ErrorType } from '@/application/utils/error-utils';

export type RelatedViewLoader = (
  viewId: string,
  isSubDocument?: boolean,
  loadAwareness?: boolean,
  options?: LoadViewOptions
) => Promise<YDoc | null>;

/** What it takes to read related databases and their pages. */
export interface RelatedLoaders {
  loadView?: RelatedViewLoader;
  /** Every view has its own, which fails as soon as the view is closed. */
  createRow?: (rowKey: string) => Promise<YDoc>;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
}

export type OpenDatabase = { doc: YDoc; viewId: string };

/** Why there is no database: it is gone or nobody may read it, or it cannot be reached at the moment. */
export type MissingDatabase = { doc: null; reason: 'source' | 'connection'; error?: unknown };

export type RelatedDatabase = OpenDatabase | MissingDatabase;

const NO_SOURCE: MissingDatabase = { doc: null, reason: 'source' };
const NO_CONNECTION: MissingDatabase = { doc: null, reason: 'connection' };
/** The list of databases does not have it. It looks the same if the list could not be read. */
const NOT_LISTED: MissingDatabase = { doc: null, reason: 'connection' };
/** Answers that will be the same the next time. Any other failure may pass. */
const LASTING_FAILURES: ReadonlySet<ErrorType> = new Set([ErrorType.PageNotFound, ErrorType.Gone, ErrorType.Forbidden]);

/** How long a failure is the answer for everybody, even for a view that has just been opened. */
const FAILURE_COUNTS_MS = 1_000;
/** Whoever waits again this soon has only subscribed anew. */
const BACK_SOON_MS = 200;
/** After this long, a database that is not listed counts as gone. */
const LIST_WAIT_MS = 25_000;
/** The longest pause between two attempts while a database is out of reach, so that it is soon back after that. */
const LONGEST_OUTAGE_PAUSE_MS = 30_000;
const OPEN_DATABASES_MAX = 50;
/** How many pages an observer loads at a time. */
const OBSERVED_PAGES_LOADING = 4;

/** A database that could not be opened the last time. */
type Outage = MissingDatabase & {
  /** When it began. */
  since: number;
  failedAt: number;
  /** How often the browser had come online by then. */
  timesOnline: number;
  /** The views that know it. One that has just been opened is a good reason for another attempt. */
  views: WeakSet<object>;
  /** When the next attempt is due, and how long to wait after that one. */
  dueAt: number;
  pauseMs: number;
};

interface Waiter {
  loaders: RelatedLoaders;
  onOpen: () => void;
  onGone?: () => void;
}

interface Source {
  databaseId: string;
  opened?: OpenDatabase;
  outage?: Outage;
  /** The request that is under way. */
  attempt?: Promise<RelatedDatabase>;
  waiting: Set<Waiter>;
  /** When the last one stopped waiting. */
  leftAt: number;
  /** Ends the loop that tries again. */
  retry?: AbortController;
}

/** Every loader can stand for another workspace. */
let sources = new WeakMap<RelatedViewLoader, Map<string, Source>>();
/** The open databases, beginning with the one that nobody has needed for the longest time. */
const openSources = new Set<Source>();
const retriedSources = new Set<Source>();
/** How many readers a view has, by the loader of its own, and how often the last one of them has left. */
const views = new WeakMap<object, { readers: number; timesLeft: number }>();
let timesOnline = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    timesOnline += 1;
  });
}

/** Notes that a view needs related pages, until the returned function is called. */
export function addReader({ createRow }: RelatedLoaders): () => void {
  if (!createRow) return () => undefined;
  const view = views.get(createRow) ?? { readers: 0, timesLeft: 0 };
  let isThere = true;

  view.readers += 1;
  views.set(createRow, view);
  return () => {
    if (!isThere) return;
    isThere = false;
    view.readers -= 1;
    if (view.readers === 0) view.timesLeft += 1;
  };
}

/** Whether the readers of a view are gone. What fails with its loaders then is not an answer for anybody. */
export function isViewClosed({ createRow }: RelatedLoaders): boolean {
  return createRow !== undefined && views.get(createRow)?.readers === 0;
}

/**
 * Tells whether the readers of a view have left since now. A view without readers may be about to get one,
 * because components read while they render and subscribe afterwards.
 */
export function watchReaders(loaders: RelatedLoaders): () => boolean {
  const timesLeft = () => (loaders.createRow && views.get(loaders.createRow)?.timesLeft) ?? 0;
  const timesLeftBefore = timesLeft();

  return () => isViewClosed(loaders) && timesLeft() > timesLeftBefore;
}

function sourceOf(databaseId: string, loadView: RelatedViewLoader): Source {
  const ofLoader = sources.get(loadView) ?? new Map<string, Source>();
  const source = ofLoader.get(databaseId) ?? { databaseId, waiting: new Set(), leftAt: -Infinity };

  sources.set(loadView, ofLoader);
  ofLoader.set(databaseId, source);
  return source;
}

function isWaitedFor(source: Source): boolean {
  return source.waiting.size > 0 || Date.now() - source.leftAt < BACK_SOON_MS;
}

/** What is known about a database without a request. `maxAgeMs` is how old a failure may be. */
function knownDatabase(source: Source, loaders: RelatedLoaders, maxAgeMs?: number): RelatedDatabase | undefined {
  if (source.opened) {
    openSources.delete(source);
    openSources.add(source);
    return source.opened;
  }

  const { outage } = source;

  if (!outage) return undefined;
  const age = Date.now() - outage.failedAt;
  const view = loaders.createRow ?? source;
  const counts = outage.timesOnline === timesOnline && age < (maxAgeMs ?? FAILURE_COUNTS_MS);

  if (!counts && (maxAgeMs !== undefined || !isWaitedFor(source) || !outage.views.has(view))) return undefined;
  outage.views.add(view);
  return outage;
}

function stopTrying(source: Source) {
  source.retry?.abort();
  source.retry = undefined;
  retriedSources.delete(source);
}

function forgetOpened(source: Source) {
  source.opened = undefined;
  openSources.delete(source);
}

/** A closed document gets no more changes. Whoever needs its database has to open it again. */
function forgetClosed(doc: YDoc) {
  openSources.forEach((source) => {
    if (source.opened?.doc === doc) forgetOpened(source);
  });
}

function noteOpen(source: Source, opened: OpenDatabase) {
  source.opened = opened;
  source.outage = undefined;
  opened.doc.on('destroy', forgetClosed);
  stopTrying(source);
  openSources.delete(source);
  openSources.add(source);
  if (openSources.size > OPEN_DATABASES_MAX) {
    const [oldest] = openSources;

    forgetOpened(oldest);
  }

  const waiting = [...source.waiting];

  source.waiting.clear();
  waiting.forEach(({ onOpen }) => onOpen());
}

function noteFailure(source: Source, failure: MissingDatabase): MissingDatabase {
  const now = Date.now();
  // An outage that nobody waited for is over: the next one begins with short pauses.
  const before = isWaitedFor(source) ? source.outage : undefined;
  const since = before?.since ?? now;
  const missing = failure === NOT_LISTED && now - since >= LIST_WAIT_MS ? NO_SOURCE : failure;

  source.outage = {
    ...missing,
    since,
    failedAt: now,
    timesOnline,
    views: before?.views ?? new WeakSet(),
    dueAt: before?.dueAt ?? now + FIRST_PAUSE_MS,
    pauseMs: before?.pauseMs ?? FIRST_PAUSE_MS,
  };
  void keepTrying(source);
  if (before?.reason === 'connection' && missing.reason === 'source') {
    [...source.waiting].forEach(({ onGone }) => onGone?.());
  }

  return missing;
}

async function load(databaseId: string, loaders: RelatedLoaders): Promise<RelatedDatabase> {
  try {
    const viewId = await loaders.getViewIdFromDatabaseId?.(databaseId);
    const doc = viewId && (await loaders.loadView?.(viewId, false, false, { databaseId, databaseMetadataOnly: true }));

    return doc ? { doc, viewId } : NOT_LISTED;
  } catch (error) {
    return { ...(LASTING_FAILURES.has(determineErrorType(error).type) ? NO_SOURCE : NO_CONNECTION), error };
  }
}

function attempt(source: Source, loaders: RelatedLoaders): Promise<RelatedDatabase> {
  source.attempt = load(source.databaseId, loaders).then((related) => {
    source.attempt = undefined;
    if (!related.doc) return noteFailure(source, related);
    noteOpen(source, related);
    return related;
  });
  return source.attempt;
}

/** Tries to open a database until it works or nobody waits for it any more: less and less often. */
async function keepTrying(source: Source) {
  if (source.retry || !source.outage || source.waiting.size === 0) return;
  const { signal } = (source.retry = new AbortController());

  retriedSources.add(source);
  while (source.outage) {
    const timesOnlineBefore = timesOnline;

    await pauseOrOnline(Math.max(0, source.outage.dueAt - Date.now()), signal);
    if (signal.aborted) return;
    const [{ loaders }] = source.waiting;

    await (source.attempt ?? attempt(source, loaders));
    if (signal.aborted) return;
    const outage: Outage = source.outage;
    const longestPauseMs = outage.reason === 'connection' ? LONGEST_OUTAGE_PAUSE_MS : LONGEST_PAUSE_MS;

    // Right after the browser came online, what fails may work soon.
    outage.pauseMs = timesOnline === timesOnlineBefore ? Math.min(outage.pauseMs * 2, longestPauseMs) : FIRST_PAUSE_MS;
    outage.dueAt = Date.now() + outage.pauseMs;
  }
}

/** A related database as far as it is known: open, or missing. Undefined if it takes a request to find out. */
export function peekRelatedDatabase(databaseId: string, loaders: RelatedLoaders): RelatedDatabase | undefined {
  return loaders.loadView ? knownDatabase(sourceOf(databaseId, loaders.loadView), loaders) : NO_SOURCE;
}

/**
 * Whether something that was read a while ago still counts. If it lacks databases, it stays as it is while
 * all of them are known to be missing, and has to be read again as soon as one of them is open.
 */
export function stillCounts(
  { missing, updatedAt }: { missing: readonly string[]; updatedAt: number },
  maxAgeMs: number,
  loaders: RelatedLoaders
): boolean {
  const related = missing.map((databaseId) => peekRelatedDatabase(databaseId, loaders));

  if (related.some((database) => database?.doc)) return false;
  return (related.length > 0 && related.every(Boolean)) || Date.now() - updatedAt <= maxAgeMs;
}

/**
 * Opens a related database. While it is known to be missing, that is the answer without a request,
 * except for a view that asks for the first time.
 */
export async function openRelatedDatabase(
  databaseId: string,
  loaders: RelatedLoaders,
  maxAgeMs?: number
): Promise<RelatedDatabase> {
  if (!loaders.loadView) return NO_SOURCE;
  const source = sourceOf(databaseId, loaders.loadView);
  const known = knownDatabase(source, loaders, maxAgeMs);

  if (known) return known;
  const related = await (source.attempt ?? attempt(source, loaders));

  source.outage?.views.add(loaders.createRow ?? source);
  return related;
}

/**
 * Opens a related database to observe it. There may be another document of it in the meantime, so this
 * asks for the one that is open now.
 */
export async function openRelatedDatabaseToObserve(
  databaseId: string,
  loaders: RelatedLoaders,
  maxAgeMs?: number
): Promise<RelatedDatabase> {
  const { loadView } = loaders;

  if (!loadView) return NO_SOURCE;
  const source = sourceOf(databaseId, loadView);
  const { opened } = source;

  if (opened) {
    const current = await load(databaseId, { loadView, getViewIdFromDatabaseId: async () => opened.viewId });

    if (current.doc === opened.doc) return opened;
    if (current.doc) {
      if (source.opened === opened) noteOpen(source, current);
      return current;
    }

    // Without a connection, the open document is still the right one.
    if (current.reason === 'connection' && source.opened) return source.opened;
    if (source.opened === opened) forgetOpened(source);
  }

  const known = knownDatabase(source, loaders, maxAgeMs);

  if (known) return known;
  // Whoever shows values must not wait for this lookup, so it is not a part of the shared request.
  const viewId = Promise.resolve(loaders.getViewIdFromDatabaseId?.(databaseId) ?? null);

  await viewId.catch(() => null);
  return openRelatedDatabase(databaseId, { ...loaders, getViewIdFromDatabaseId: () => viewId }, maxAgeMs);
}

/**
 * Tells once when a database can be opened that was missing just now: with the next attempt, or at once
 * when the browser is online again or somebody else has opened it. `onGone` is told when the database was
 * only out of reach so far and turns out to be gone. Nobody is told after the returned function was called.
 */
export function waitForRelatedDatabase(
  databaseId: string,
  loaders: RelatedLoaders,
  onOpen: () => void,
  onGone?: () => void
): () => void {
  if (!loaders.loadView) return () => undefined;
  const source = sourceOf(databaseId, loaders.loadView);
  const waiter: Waiter = { loaders, onOpen, onGone };
  const isFirst = !isWaitedFor(source);

  source.waiting.add(waiter);
  if (source.opened) {
    queueMicrotask(() => {
      if (source.waiting.delete(waiter)) onOpen();
    });
  } else if (!source.outage) {
    noteFailure(source, NO_CONNECTION);
  } else {
    if (isFirst) {
      source.outage.pauseMs = FIRST_PAUSE_MS;
      source.outage.dueAt = source.outage.failedAt + FIRST_PAUSE_MS;
    }

    void keepTrying(source);
  }

  return () => {
    if (!source.waiting.delete(waiter) || source.waiting.size > 0) return;
    source.leftAt = Date.now();
    stopTrying(source);
  };
}

/** Tries at once to open every database that is missing, because this person may have got access to it. */
export function retryMissingDatabases({ loadView }: RelatedLoaders) {
  const ofLoader = loadView && sources.get(loadView);

  ofLoader?.forEach((source) => {
    if (!source.outage) return;
    source.outage.dueAt = Date.now();
    source.outage.pauseMs = FIRST_PAUSE_MS;
    stopTrying(source);
    void keepTrying(source);
  });
}

/** A restored database has other documents. Whoever waits for one of the old ones has to ask again. */
export function forgetRelatedDatabases() {
  const waiting = [...retriedSources].flatMap((source) => [...source.waiting]);

  retriedSources.forEach((source) => {
    source.waiting.clear();
    stopTrying(source);
  });
  sources = new WeakMap();
  openSources.clear();
  waiting.forEach(({ onOpen }) => onOpen());
}

interface ComputeOptions {
  /** What is known about a database without waiting. */
  peek: (databaseId: string) => RelatedDatabase | undefined;
  open: (databaseId: string) => Promise<RelatedDatabase>;
  /** Limits how many are computed at a time. */
  slots?: Semaphore;
  /** Asked before every round. */
  isNeeded?: () => boolean;
}

/**
 * Computes something from related databases, and tells which of them were missing. Those that are not open
 * yet are opened in between, and everything is computed from the beginning. So nobody holds a slot while a
 * database is being opened, and databases do not wait for each other. Undefined if it is not needed any more.
 */
export async function computeWithRelatedDatabases<T>(
  compute: (relatedDatabase: (databaseId: string) => RelatedDatabase) => Promise<T>,
  { peek, open, slots, isNeeded }: ComputeOptions
): Promise<{ result: T; missing: string[] } | undefined> {
  const answers = new Map<string, RelatedDatabase>();

  for (;;) {
    const missing = new Set<string>();
    const needed = new Set<string>();
    const relatedDatabase = (databaseId: string): RelatedDatabase => {
      const related = answers.get(databaseId) ?? peek(databaseId);

      if (!related) {
        needed.add(databaseId);
        throw new Error('A related database is not open yet');
      }

      if (!related.doc) missing.add(databaseId);
      return related;
    };

    const release = await slots?.acquire();

    try {
      if (isNeeded?.() === false) return undefined;
      const result = await compute(relatedDatabase);

      if (needed.size === 0) return { result, missing: [...missing] };
    } catch (error) {
      if (needed.size === 0) throw error;
    } finally {
      release?.();
    }

    await Promise.all(
      [...needed].map(async (databaseId) => {
        answers.set(databaseId, await open(databaseId));
      })
    );
  }
}

interface ObservedSourcesOptions extends RelatedLoaders {
  /** Told when a database or a page could not be opened, but not again while a database is known to be missing. */
  onError: (error: unknown) => void;
  /** Told when something can be opened that was missing. */
  onOpen: () => void;
}

/** The related databases and pages that somebody observes for a while. One that is missing does not stop the others. */
export function observedSources({ onError, onOpen, ...loaders }: ObservedSourcesOptions) {
  const databases = new Map<string, Promise<YDoc | null>>();
  const pages = new Map<string, Promise<YDoc | null>>();
  const missingPages = new Set<string>();
  const waits: Array<() => void> = [];
  const turns = new Semaphore(OBSERVED_PAGES_LOADING);
  const closing = new AbortController();
  const { signal } = closing;

  const openDatabase = async (databaseId: string) => {
    const wasMissing = peekRelatedDatabase(databaseId, loaders)?.doc === null;
    const related = await openRelatedDatabaseToObserve(databaseId, loaders);

    if (signal.aborted) return null;
    if (related.doc) return related.doc;
    if (related.error !== undefined && !wasMissing) onError(related.error);
    waits.push(waitForRelatedDatabase(databaseId, loaders, onOpen));
    return null;
  };

  const loadPage = async (rowKey: string) => {
    const release = await turns.acquire();

    try {
      return signal.aborted ? null : (await loaders.createRow?.(rowKey)) ?? null;
    } finally {
      release();
    }
  };

  const waitForPages = async () => {
    const canLoad = (rowKey: string) => loadPage(rowKey).then(Boolean, () => false);

    await tryAgain(async () => (await Promise.all([...missingPages].map(canLoad))).includes(true), signal);
    if (!signal.aborted) onOpen();
  };

  const openPage = (rowKey: string) =>
    loadPage(rowKey).catch((error: unknown) => {
      if (signal.aborted) return null;
      onError(error);
      missingPages.add(rowKey);
      if (missingPages.size === 1) void waitForPages();
      return null;
    });

  return {
    /** The document of a database, or null while it is missing. */
    database(databaseId: string): Promise<YDoc | null> {
      const database = databases.get(databaseId) ?? openDatabase(databaseId);

      databases.set(databaseId, database);
      return database;
    },

    /** The document of a page, or null while it is missing. Only a few are loaded at a time. */
    page(rowKey: string): Promise<YDoc | null> {
      const page = pages.get(rowKey) ?? openPage(rowKey);

      pages.set(rowKey, page);
      return page;
    },

    close() {
      closing.abort();
      waits.forEach((stopWaiting) => stopWaiting());
    },
  };
}
