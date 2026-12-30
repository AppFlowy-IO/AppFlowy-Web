import { useCallback, useSyncExternalStore } from 'react';

import { ERROR_CODE } from '@/application/constants';
import {
  batchPageVerification,
  getPageVerification,
} from '@/application/services/js-services/http/page-verification-api';

import { PageVerification, verificationStatus } from './types';

interface Snapshot {
  data?: PageVerification;
  error?: string;
  loading: boolean;
}
interface Entry {
  snapshot: Snapshot;
  listeners: Set<() => void>;
  fetchedAt: number;
  failures: number;
  subscriptionEpoch: number;
  claimVersion: symbol;
}
export const POLL_MS = 30_000;
export const RETRY_MS = 5_000;
const EMPTY: Snapshot = Object.freeze({ loading: true });

/** Pages that this client has created and Cloud has not answered for yet. Nobody can have verified them. */
const newPages = new Set<string>();

export function addNewPage(id: string) {
  newPages.add(id);
}

export function isNewPage(id: string) {
  return newPages.has(id);
}

/** Only such an answer takes a status away. A request that failed says nothing about it. */
export function isAccessError(error: unknown) {
  const code = (error as { code?: number } | undefined)?.code;

  return code === ERROR_CODE.NOT_HAS_PERMISSION || code === ERROR_CODE.RECORD_NOT_FOUND || code === ERROR_CODE.WORKSPACE_NOT_FOUND;
}

/** An authenticated workspace owns one cache. Row/document aliases publish into the same state. */
export class VerificationStore {
  private entries = new Map<string, Entry>();
  private pending = new Set<string>();
  private inFlight = new Map<string, { entry: Entry; epoch: number; revision: number }>();
  private timer?: ReturnType<typeof setInterval>;
  private queued = false;
  private flushing = false;
  private mutationRevision = 0;
  private hintRevision = 0;
  private onFocus = () => this.invalidate();

  constructor(readonly workspaceId: string) {}

  private entry(id: string): Entry {
    let entry = this.entries.get(id);

    if (!entry) {
      entry = { snapshot: EMPTY, listeners: new Set(), fetchedAt: 0, failures: 0, subscriptionEpoch: 0, claimVersion: Symbol() };
      this.entries.set(id, entry);
    }

    return entry;
  }

  snapshot(id: string): Snapshot {
    return this.entry(id).snapshot;
  }

  claimVersion(id: string): symbol {
    return this.entry(id).claimVersion;
  }

  /** A response cannot supersede a claim changed by another control while it was pending. */
  acceptMutation(data: PageVerification, alias: string, expectedVersion: symbol): boolean {
    if (this.entries.get(alias)?.claimVersion !== expectedVersion) return false;
    this.accept(data, alias);
    return true;
  }

  subscribe(id: string, listener: () => void): () => void {
    this.entry(id).listeners.add(listener);
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), 1_000);
      window.addEventListener('focus', this.onFocus);
    }

    this.queue(id);
    return () => {
      const entry = this.entry(id);

      entry.listeners.delete(listener);
      if (!entry.listeners.size) {
        // A closed view cannot keep permission-sensitive claims authorized.
        // Fence in-flight reads so reopening starts from a fresh Cloud response.
        entry.subscriptionEpoch++;
        entry.claimVersion = Symbol();
        entry.snapshot = EMPTY;
        entry.fetchedAt = 0;
        this.pending.delete(id);
      }

      if (![...this.entries.values()].some((entry) => entry.listeners.size)) {
        clearInterval(this.timer);
        this.timer = undefined;
        window.removeEventListener('focus', this.onFocus);
      }

      // Bound inactive cache retention when scrolling large databases/search result sets.
      if (this.entries.size > 1_000) {
        for (const [key, entry] of this.entries) {
          if (!entry.listeners.size) this.entries.delete(key);
          if (this.entries.size <= 1_000) break;
        }
      }
    };
  }

  private publish(entry: Entry, snapshot: Snapshot) {
    // Every open view recalculates on a notification, and most polls bring nothing new.
    if (JSON.stringify(entry.snapshot) === JSON.stringify(snapshot)) return;
    const previous = entry.snapshot.data;
    const current = snapshot.data;

    // Polling an unchanged claim or ticking its expiry must not cancel a pending
    // renewal. Claim replacement and authorization invalidation must cancel it.
    if (
      previous?.target_id !== current?.target_id ||
      previous?.database_id !== current?.database_id ||
      previous?.property?.id !== current?.property?.id ||
      previous?.verification?.id !== current?.verification?.id ||
      previous?.verification?.verified_at !== current?.verification?.verified_at ||
      previous?.verification?.expires_at !== current?.verification?.expires_at
    ) entry.claimVersion = Symbol();
    entry.snapshot = snapshot;
    entry.listeners.forEach((listener) => listener());
  }

  accept(data: PageVerification, alias = data.target_id, fromBatch = false) {
    if (!fromBatch) this.mutationRevision++;
    this.entry(alias);
    for (const [id, entry] of this.entries) {
      if (fromBatch && id !== alias && !entry.listeners.size) continue;
      if (id === alias || id === data.target_id || entry.snapshot.data?.target_id === data.target_id) {
        if (!fromBatch) entry.claimVersion = Symbol();
        newPages.delete(id);
        entry.fetchedAt = Date.now();
        this.publish(entry, { data: { ...data, status: verificationStatus(data.verification) }, loading: false });
      }
    }
  }

  async refresh(id: string): Promise<PageVerification> {
    const revision = this.mutationRevision;
    const hint = this.hintRevision;
    const entry = this.entry(id);
    const epoch = entry.subscriptionEpoch;
    const data = await getPageVerification(this.workspaceId, id);

    // A read is not a mutation: unrelated concurrent reads may both publish. After a hint, this answer may
    // be older than the change that somebody else just made, and the page has already been asked for again.
    if (
      revision === this.mutationRevision &&
      hint === this.hintRevision &&
      this.entries.get(id) === entry &&
      epoch === entry.subscriptionEpoch
    ) {
      this.accept(data, id, true);
    }

    return data;
  }

  /**
   * The rows ask again. What already belongs to the property `currentId` stays, and so does a request on its
   * way when the property is no news but the first answer about it.
   */
  invalidateDatabase(
    databaseId: string,
    { deleted = false, currentId, isFirst = false }: { deleted?: boolean; currentId?: string; isFirst?: boolean } = {}
  ) {
    const outdated = [...this.entries].filter(
      ([, { snapshot: { data } }]) => data?.database_id === databaseId && (!currentId || data.property?.id !== currentId)
    );

    if (!isFirst || outdated.length) this.mutationRevision++;
    for (const [id, entry] of outdated) {
      const { data } = entry.snapshot;

      if (deleted && data)
        this.publish(entry, {
          loading: false,
          data: { ...data, property: null, verification: null, status: 'unverified' },
        });
      else this.publish(entry, EMPTY);
      entry.fetchedAt = 0;
      if (entry.listeners.size) this.queue(id);
    }
  }

  /** Ask for everything again. What is shown stays until the answer arrives, unless permissions changed. */
  invalidate(clear = false) {
    if (clear) this.mutationRevision++;
    else this.hintRevision++;
    for (const [id, entry] of this.entries) {
      entry.fetchedAt = 0;
      if (clear) this.publish(entry, EMPTY);
      if (entry.listeners.size) this.queue(id);
    }
  }

  private tick() {
    for (const [id, entry] of this.entries) {
      if (!entry.listeners.size) continue;
      const data = entry.snapshot.data;

      if (data && data.status !== verificationStatus(data.verification)) {
        this.publish(entry, { ...entry.snapshot, data: { ...data, status: verificationStatus(data.verification) } });
      }

      if (Date.now() - entry.fetchedAt > POLL_MS) this.queue(id);
    }
  }

  /** Ask again after 5, 10 and 20 seconds, then at the normal pace. */
  private retrySoon(entry: Entry) {
    entry.fetchedAt = Date.now() - POLL_MS + Math.min(POLL_MS, RETRY_MS * 2 ** entry.failures++);
  }

  private queue(id: string) {
    const entry = this.entry(id);
    const request = this.inFlight.get(id);

    if (Date.now() - entry.fetchedAt < POLL_MS) return;
    // Share the current read, but allow a fresh read after invalidation or a
    // close/reopen cycle even while an obsolete request is still finishing.
    if (request?.entry === entry && request.epoch === entry.subscriptionEpoch && request.revision === this.mutationRevision) return;
    this.pending.add(id);
    if (this.queued || this.flushing) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      void this.flush();
    });
  }

  private async flush() {
    this.flushing = true;
    while (this.pending.size) {
      const ids: string[] = [];

      for (const id of this.pending) {
        this.pending.delete(id);
        const entry = this.entries.get(id);

        if (entry?.listeners.size && Date.now() - entry.fetchedAt >= POLL_MS) ids.push(id);
        if (ids.length === 200) break;
      }

      if (!ids.length) continue;

      const revision = this.mutationRevision;
      const hint = this.hintRevision;
      const epochs = new Map(ids.map((id) => [id, this.entry(id).subscriptionEpoch]));
      const entries = new Map(ids.map((id) => [id, this.entry(id)]));

      ids.forEach((id) => this.inFlight.set(id, { entry: this.entry(id), epoch: this.entry(id).subscriptionEpoch, revision }));
      try {
        const result = await batchPageVerification(this.workspaceId, ids);

        if (revision !== this.mutationRevision) {
          ids.forEach((id) => {
            if (this.entry(id).listeners.size) this.pending.add(id);
          });
          continue;
        }

        const items = new Map(result.items.map((item) => [item.target_id, item]));

        for (const id of ids) {
          const entry = this.entries.get(id);

          if (!entry?.listeners.size || entry !== entries.get(id) || entry.subscriptionEpoch !== epochs.get(id)) continue;
          const data = items.get(result.targets[id]);

          if (data) {
            entry.failures = 0;
            this.accept(data, id, true);
          } else {
            // Often a new row that has not reached the server yet.
            this.retrySoon(entry);
            this.publish(entry, { loading: false });
          }

          // The answer may be older than the change that somebody else just made.
          if (hint !== this.hintRevision) {
            entry.fetchedAt = 0;
            this.pending.add(id);
          }
        }
      } catch (error) {
        // An obsolete failure must not erase a newer Verify/Unverify response
        // or permission invalidation, just as an obsolete success must not.
        if (revision !== this.mutationRevision) {
          ids.forEach((id) => {
            if (this.entry(id).listeners.size && this.entry(id).fetchedAt === 0) this.pending.add(id);
          });
          continue;
        }

        for (const id of ids) {
          const entry = this.entry(id);

          if (!entry.listeners.size || entry !== entries.get(id) || entry.subscriptionEpoch !== epochs.get(id)) continue;
          this.retrySoon(entry);
          this.publish(entry, {
            data: isAccessError(error) ? undefined : entry.snapshot.data,
            loading: false,
            error: error instanceof Error ? error.message : 'Could not load verification',
          });
        }
      } finally {
        ids.forEach((id) => this.inFlight.delete(id));
      }
    }

    this.flushing = false;
  }
}

const stores = new Map<string, VerificationStore>();

export function verificationStore(workspaceId: string, userId: string): VerificationStore {
  const key = `${userId}:${workspaceId}`;
  let store = stores.get(key);

  if (!store) {
    store = new VerificationStore(workspaceId);
    stores.set(key, store);
  }

  return store;
}

export function useVerification(store: VerificationStore | undefined, targetId: string | undefined) {
  const subscribe = useCallback(
    (listener: () => void) => (store && targetId ? store.subscribe(targetId, listener) : () => undefined),
    [store, targetId]
  );
  const snapshot = useCallback(() => (store && targetId ? store.snapshot(targetId) : EMPTY), [store, targetId]);

  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

/** Somebody changed a verification (nothing is hidden meanwhile) or a permission (everything is, until it is checked). */
export function invalidateActiveVerifications(permissionChanged: boolean) {
  stores.forEach((store) => store.invalidate(permissionChanged));
}
