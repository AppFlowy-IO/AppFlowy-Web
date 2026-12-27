import { subscribeFormulaClock } from '@/application/database-yjs/formula/clock';
import {
  openRelatedDatabaseToObserve,
  RelatedDatabase,
  waitForRelatedDatabase,
} from '@/application/database-yjs/related-databases';
import { subscribeSharedYjsDeep } from '@/application/database-yjs/shared-yjs-observer';
import { YDoc, YjsEditorKey } from '@/application/types';

import { invalidateRollupCell, readRollupSources, RollupComputeContext } from './cache';
import { retainRollupSource } from './source-sync';

const RETRY_MS = 250;
const LONGEST_RETRY_MS = 30_000;

/** Observe the documents evaluation actually reads, including nested computed dependencies. */
export function observeRollupCell(context: RollupComputeContext, changed: () => void): () => void {
  const controller = new AbortController();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_MS;
  let hasRetriedDatabases = false;
  let disposed = false;
  let running = false;
  let dirty = false;
  let needsClock = false;
  let needsPeople = false;
  let lastPeopleRefresh = Date.now();
  let clockCleanup: (() => void) | undefined;
  let observers = new Map<YDoc, () => void>();
  const loadedRows = new Map<string, Promise<YDoc>>();
  const openDatabases = new Map<string, RelatedDatabase>();
  const waits = new Map<string, () => void>();
  const metadataDocuments = new WeakSet<YDoc>();
  const observedContext: RollupComputeContext = {
    ...context,
    createRow: context.createRow
      ? (key) => {
          let promise = loadedRows.get(key);

          if (!promise) {
            promise = context.createRow!(key).catch((error: unknown) => {
              loadedRows.delete(key);
              throw error;
            });
            loadedRows.set(key, promise);
          }

          return promise;
        }
      : undefined,
  };
  const cellId = `${context.rowId}:${context.fieldId}`;
  const notify = () => {
    if (disposed) return;
    invalidateRollupCell(cellId);
    changed();
  };

  const refresh = () => {
    if (disposed) return;
    dirty = true;
    invalidateRollupCell(cellId);
    void run();
  };

  /** Observes databases as soon as they can be opened that were missing the last time. */
  const waitFor = (missing: readonly string[]) => {
    waits.forEach((stopWaiting, databaseId) => {
      if (missing.includes(databaseId)) return;
      stopWaiting();
      waits.delete(databaseId);
    });
    missing.forEach((databaseId) => {
      if (waits.has(databaseId)) return;
      const onOpen = () => {
        waits.delete(databaseId);
        refresh();
      };

      waits.set(databaseId, waitForRelatedDatabase(databaseId, context, onOpen));
    });
  };

  const run = async ({ retriesDatabases = false } = {}) => {
    if (disposed || running) return;
    running = true;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    let missing: readonly string[] = [];
    const openDatabase = async (databaseId: string) => {
      // The first failure may only mean that a database was not there yet.
      const related = await openRelatedDatabaseToObserve(databaseId, context, retriesDatabases ? RETRY_MS : undefined);

      if (related.doc) {
        openDatabases.set(databaseId, related);
        metadataDocuments.add(related.doc);
      }

      return related;
    };

    try {
      do {
        dirty = false;
        const readDocuments = new Set<YDoc>();
        let usesClock = false;
        let usesPeople = false;

        const pass = new AbortController();
        const abortPass = () => pass.abort();

        controller.signal.addEventListener('abort', abortPass);
        try {
          missing = await readRollupSources(
            observedContext,
            {
              signal: pass.signal,
              path: new Set(),
              now: Date.now(),
              observe: (doc) => {
                if (disposed || pass.signal.aborted) return;
                readDocuments.add(doc);
                if (!observers.has(doc)) {
                  const release = metadataDocuments.has(doc) ? retainRollupSource(context, doc) : undefined;
                  const unsubscribe = subscribeSharedYjsDeep(doc.getMap(YjsEditorKey.data_section), refresh);

                  observers.set(doc, () => {
                    unsubscribe();
                    release?.();
                  });
                }
              },
              usesClock: () => {
                usesClock = true;
              },
              usesPeople: () => {
                usesPeople = true;
              },
            },
            openDatabase,
            (databaseId) => openDatabases.get(databaseId)
          );
        } finally {
          // A failed parallel dependency must not attach observers after this pass.
          pass.abort();
          controller.signal.removeEventListener('abort', abortPass);
        }

        if (disposed) return;
        observers.forEach((cleanup, doc) => {
          if (!readDocuments.has(doc)) {
            cleanup();
            observers.delete(doc);
          }
        });
        loadedRows.forEach((promise, key) => {
          void promise.then(
            (doc) => {
              if (!readDocuments.has(doc)) loadedRows.delete(key);
            },
            () => undefined
          );
        });
        openDatabases.forEach(({ doc }, databaseId) => {
          if (!doc || !readDocuments.has(doc)) openDatabases.delete(databaseId);
        });
        needsClock = usesClock;
        needsPeople = usesPeople;
        if ((needsClock || needsPeople) && !clockCleanup)
          clockCleanup = subscribeFormulaClock(() => {
            const refreshPeople = needsPeople && Date.now() - lastPeopleRefresh >= 30_000;

            if (refreshPeople) lastPeopleRefresh = Date.now();
            if (needsClock || refreshPeople) refresh();
          });
        if (!needsClock && !needsPeople && clockCleanup) {
          clockCleanup();
          clockCleanup = undefined;
        }
      } while (dirty && !disposed);

      retryDelay = RETRY_MS;
      waitFor(missing);
      if (missing.length > 0 && !hasRetriedDatabases) {
        hasRetriedDatabases = true;
        retryTimer = setTimeout(() => void run({ retriesDatabases: true }), RETRY_MS);
      }

      // Close the interval between a display read and attaching every source observer.
      notify();
    } catch (error) {
      if (!disposed) {
        console.error('[Database] Failed to observe computed rollup sources', error);
        notify();
        retryTimer = setTimeout(() => {
          void run();
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, LONGEST_RETRY_MS);
      }
    } finally {
      running = false;
    }
  };

  void run();
  return () => {
    disposed = true;
    controller.abort();
    clearTimeout(retryTimer);
    observers.forEach((cleanup) => cleanup());
    observers = new Map();
    waits.forEach((stopWaiting) => stopWaiting());
    clockCleanup?.();
  };
}
