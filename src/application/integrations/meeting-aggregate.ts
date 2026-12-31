import { Dexie, liveQuery, type Table } from 'dexie';
import { useMemo, useSyncExternalStore } from 'react';

import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { EventType, on } from '@/application/session/event';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { getCurrentOutboxSession } from '@/application/sync-outbox';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { isUnsupportedRouteError } from '@/utils/errors';

import {
  type AggregateEditor,
  type AggregateSnapshot,
  type AggregateUpdate,
  editAggregate,
  meetingKind,
  mergeAggregate,
  readAggregate,
} from './meeting-aggregate-state';

export type { AggregatePatch, AggregateSnapshot, AggregateUpdate } from './meeting-aggregate-state';

interface Replica {
  key: string;
  state: string;
  pending: boolean;
}

class AggregateStorage extends Dexie {
  replicas!: Table<Replica, string>;

  constructor() {
    super('appflowy-aggregate-databases');
    this.version(1).stores({ replicas: 'key' });
  }
}

const storage = new AggregateStorage();
const empty: AggregateSnapshot = { sources: {}, settings: {}, widths: {}, filters: {} };
const mounted = new Map<string, MeetingAggregate>();

// IndexedDB serializes edits and acknowledgements across tabs. Never hold a
// transaction over the network or replace local edits with a late response.
class MeetingAggregate {
  readonly key: string;
  private readonly editor: AggregateEditor = {};
  private state = { snapshot: empty, ready: false, failed: false, synced: false };
  // A cached snapshot can be rendered before the first GET. Only allow first-use
  // setup when the displayed replica matches the latest successful merge.
  private confirmed?: string;
  private displayed?: string;
  private notify?: () => void;
  private request?: AbortController;
  private refresh?: ReturnType<typeof setTimeout>;
  private publish?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private queued = false;
  private uploading = false;

  constructor(
    private readonly workspaceId: string,
    private readonly session = captureTokenSession(),
    private readonly server = getCloudBaseURL()
  ) {
    this.key = JSON.stringify([this.server, this.session.userId, workspaceId, meetingKind]);
  }

  current() {
    const workspace = getCurrentOutboxSession();

    return (
      !!this.session.userId &&
      !!this.workspaceId &&
      isTokenSessionCurrent(this.session) &&
      getCloudBaseURL() === this.server &&
      (!workspace || (workspace.workspaceId === this.workspaceId && workspace.userId === this.session.userId))
    );
  }

  private assertCurrent() {
    if (!this.current()) throw new Error('Meeting account or workspace changed');
  }

  getSnapshot = () => this.state;

  private setState(change: Partial<typeof this.state>) {
    const next = { ...this.state, ...change };

    if (
      next.snapshot === this.state.snapshot &&
      next.ready === this.state.ready &&
      next.failed === this.state.failed &&
      next.synced === this.state.synced
    ) return;
    this.state = next;
    this.notify?.();
  }

  subscribe = (notify: () => void) => {
    this.notify = notify;
    mounted.set(this.key, this);
    this.displayed = undefined;
    const subscription = liveQuery(() => storage.replicas.get(this.key)).subscribe({
      next: (replica) => {
        if (!this.current() || !replica || this.displayed === replica.state) return;
        try {
          this.setState({
            snapshot: readAggregate(replica.state, this.state.snapshot),
            ready: true,
            synced: !replica.pending && this.confirmed === replica.state && navigator.onLine !== false,
          });
          this.displayed = replica.state;
        } catch {
          this.setState({ ready: true, failed: true });
        }
      },
      error: () => this.setState({ ready: true, failed: true }),
    });

    this.retry();
    window.addEventListener('online', this.resume);
    window.addEventListener('focus', this.resume);
    document.addEventListener('visibilitychange', this.resume);
    return () => {
      if (mounted.get(this.key) === this) mounted.delete(this.key);
      window.removeEventListener('online', this.resume);
      window.removeEventListener('focus', this.resume);
      document.removeEventListener('visibilitychange', this.resume);
      subscription.unsubscribe();
      this.notify = undefined;
      clearTimeout(this.refresh);
      if (this.request && !this.uploading) {
        this.request.abort();
        this.request = undefined;
      }

      if (this.publish) this.flush();
    };
  };

  private resume = () => {
    if (!this.stopped && !document.hidden && !this.request) void this.sync();
  };

  retry = () => {
    if (!this.notify) return;
    this.stopped = false;
    void this.sync();
  };

  update = (change: AggregateUpdate) => {
    if (!this.notify || !this.current()) return;
    void this.edit(change).catch(() => this.setState({ failed: true }));
  };

  async edit(change: AggregateUpdate) {
    const changed = await storage.transaction('rw', storage.replicas, async () => {
      const previous = await storage.replicas.get(this.key);

      this.assertCurrent();
      const state = editAggregate(previous?.state, change, this.editor);

      if (!state || state === previous?.state) return false;
      await storage.replicas.put({ key: this.key, state, pending: true });
      this.assertCurrent();
      return true;
    });

    if (!changed || !this.current()) return;
    const active = mounted.get(this.key);

    (active?.current() ? active : this).schedulePublish();
  }

  private schedulePublish() {
    if (this.stopped) return;
    clearTimeout(this.publish);
    if (this.notify) this.publish = setTimeout(this.flush, 250);
    else this.flush();
  }

  private flush = () => {
    clearTimeout(this.publish);
    this.publish = undefined;
    void this.sync();
  };

  private async sync() {
    if (this.request) {
      this.queued = true;
      return;
    }

    clearTimeout(this.refresh);
    const request = new AbortController();

    this.request = request;
    try {
      const replica = await storage.replicas.get(this.key);

      if (request.signal.aborted) return;
      this.assertCurrent();
      const sent = replica?.pending ? replica.state : undefined;
      const path = `/api/workspace/${encodeURIComponent(this.workspaceId)}/aggregate-databases/${meetingKind}`;
      const config = {
        signal: request.signal,
        authSessionWitness: this.session,
        skipResponseCache: true,
        timeout: 15_000,
      };

      this.uploading = !!sent;
      const incoming = await executeAPIRequest<string>(
        () => (sent ? getAxios()?.put(path, JSON.stringify(sent), config) : getAxios()?.get(path, config)),
        { suppressResponseDataLogging: true }
      );

      if (request.signal.aborted) return;
      this.assertCurrent();
      if (typeof incoming !== 'string' || (sent && !incoming)) throw new Error('Missing meeting aggregate response');
      let merged = replica;

      if (incoming) {
        merged = await storage.transaction('rw', storage.replicas, async () => {
          const latest = await storage.replicas.get(this.key);

          if (request.signal.aborted) return;
          this.assertCurrent();
          const state = mergeAggregate(latest?.state, incoming);
          const pending = !!latest?.pending && latest.state !== sent;
          const next = { key: this.key, state, pending };

          if (state !== latest?.state || pending !== latest.pending) {
            await storage.replicas.put(next);
            this.assertCurrent();
          }

          return next;
        });
      }

      if (!request.signal.aborted && this.current()) {
        // A later local edit may already be in the merged document. Indexed
        // search must wait for the upload that actually includes that edit.
        this.confirmed = merged?.pending ? undefined : merged?.state;
        this.setState({
          ready: this.state.ready || !merged,
          failed: false,
          synced: !merged?.pending && this.displayed === this.confirmed && navigator.onLine !== false,
        });
      }
    } catch (error) {
      if (request.signal.aborted) return;
      const status = (error as { httpStatus?: number })?.httpStatus;

      this.stopped =
        isUnsupportedRouteError(error) ||
        (!!status && status >= 400 && status < 500 && status !== 408 && status !== 429);
      this.setState({ failed: true, ready: true });
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.uploading = false;
        const queued = this.queued;

        this.queued = false;
        if (!this.stopped && this.current()) {
          if (queued) void this.sync();
          else if (this.notify) this.refresh = setTimeout(this.resume, 30_000);
        }
      }
    }
  }
}

// Creation can run outside the Meetings page. Only wait for the durable
// local edit. A failed upload is retried on the next open.
export async function linkMeetingDatabase(workspaceId: string, databaseId: string, viewId: string) {
  const replica = new MeetingAggregate(workspaceId);

  await replica.edit({ sources: { [databaseId]: viewId } });
}

function subscribeLogin(refresh: () => void) {
  const stopRefresh = on(EventType.SESSION_REFRESH, refresh);
  const stopInvalid = on(EventType.SESSION_INVALID, refresh);

  window.addEventListener('storage', refresh);
  return () => {
    stopRefresh();
    stopInvalid();
    window.removeEventListener('storage', refresh);
  };
}

const skip = () => () => undefined;
const generation = () => captureTokenSession().generation;

export function useMeetingAggregate(workspaceId: string, active: boolean) {
  const login = useSyncExternalStore(subscribeLogin, generation);
  const { userId } = captureTokenSession();
  const server = getCloudBaseURL();
  const replica = useMemo(
    () => new MeetingAggregate(active ? workspaceId : '', { generation: login, userId }, server),
    [workspaceId, active, login, server, userId]
  );
  const state = useSyncExternalStore(active && workspaceId ? replica.subscribe : skip, replica.getSnapshot);

  return { ...state, retry: replica.retry, update: replica.update };
}
