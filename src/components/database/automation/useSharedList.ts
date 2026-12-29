import { useCallback, useRef, useSyncExternalStore } from 'react';

interface Snapshot<T> {
  /** Undefined until the list was read once. */
  items?: T[];
  /** There are more pages. */
  more?: boolean;
  loading?: boolean;
  failed?: boolean;
}
/** Answers the whole list. One that comes in pages adds the next page to `items`. */
type Read<T> = (signal: AbortSignal, items: T[]) => Promise<{ items: T[]; more?: boolean }>;
interface List {
  read: Read<unknown>;
  snapshot: Snapshot<unknown>;
  watchers: Set<() => void>;
  request?: AbortController;
}

const lists = new Map<string, List>();
const unread: Snapshot<never> = { loading: true };
const none: Snapshot<never> = {};

/** A quiet request changes nothing before it has an answer, and nothing at all when it fails. */
async function load(list: List, quiet = false) {
  if (list.request) return;
  const request = new AbortController();
  const before = list.snapshot;
  const publish = (snapshot: Snapshot<unknown>) => {
    list.snapshot = snapshot;
    list.watchers.forEach((notify) => notify());
  };

  list.request = request;
  if (!quiet) publish({ ...before, loading: true, failed: false });
  let after = before;

  try {
    after = await list.read(request.signal, before.items ?? []);
  } catch {
    if (!quiet) after = { ...before, loading: false, failed: true };
  }

  if (request.signal.aborted) return;
  list.request = undefined;
  publish(after);
}

/**
 * A list that several steps of an open form show. It is requested once for all of them and forgotten with the last one.
 * `name` holds everything that `read` depends on. A `live` list is read again when the window gets the focus back.
 */
export function useSharedList<T>(name: string[] | undefined, read: Read<T>, live = false) {
  const key = name && JSON.stringify(name);
  const latest = useRef(read);

  latest.current = read;
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!key) return () => undefined;
      const list = lists.get(key) ?? { read: latest.current as Read<unknown>, snapshot: unread, watchers: new Set() };
      const refresh = () => void load(list, !!list.snapshot.items);

      lists.set(key, list);
      list.watchers.add(notify);
      if (!list.snapshot.items) refresh();
      if (live) window.addEventListener('focus', refresh);
      return () => {
        window.removeEventListener('focus', refresh);
        list.watchers.delete(notify);
        if (list.watchers.size) return;
        list.request?.abort();
        lists.delete(key);
      };
    },
    [key, live]
  );
  const snapshot = useSyncExternalStore(subscribe, () => (key ? lists.get(key)?.snapshot ?? unread : none));
  /** Reads the next page, or again what failed. */
  const next = useCallback(() => {
    const list = key && lists.get(key);

    if (list) void load(list);
  }, [key]);
  /** After a change, which a running request may not have seen. */
  const reload = useCallback(() => {
    const list = key && lists.get(key);

    if (!list) return;
    list.request?.abort();
    list.request = undefined;
    void load(list);
  }, [key]);

  return { ...(snapshot as Snapshot<T>), next, reload };
}
