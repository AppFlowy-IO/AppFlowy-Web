import * as Y from 'yjs';

type YjsDeepObservable = Pick<Y.AbstractType<unknown>, 'observeDeep' | 'unobserveDeep'>;
type YjsDeepObserver = Parameters<YjsDeepObservable['observeDeep']>[0];
export type YjsDeepEvents = Parameters<YjsDeepObserver>[0];

type SharedObserverEntry = {
  observer: YjsDeepObserver;
  subscribers: Set<(events: YjsDeepEvents) => void>;
};

const sharedObserverEntries = new WeakMap<YjsDeepObservable, SharedObserverEntry>();

/**
 * Shares one underlying Yjs deep observer across all consumers of the same
 * collaborative type. Subscribers can filter transactions and unsubscribe
 * independently without installing their own observer on a shared document.
 */
export function subscribeSharedYjsDeep(
  target: YjsDeepObservable,
  subscriber: () => void,
  matches?: (events: YjsDeepEvents) => boolean
): () => void {
  let entry = sharedObserverEntries.get(target);

  if (!entry) {
    const subscribers: SharedObserverEntry['subscribers'] = new Set();
    const observer: YjsDeepObserver = (events) => {
      Array.from(subscribers).forEach((notify) => notify(events));
    };

    entry = { observer, subscribers };
    sharedObserverEntries.set(target, entry);
    target.observeDeep(observer);
  }

  // Wrap the callback so subscribing the same function more than once still
  // produces independent subscriptions and cleanups.
  const notify = (events: YjsDeepEvents) => {
    if (!matches || matches(events)) subscriber();
  };

  entry.subscribers.add(notify);

  let active = true;

  return () => {
    if (!active) return;
    active = false;

    entry?.subscribers.delete(notify);
    if (entry && entry.subscribers.size === 0) {
      target.unobserveDeep(entry.observer);
      sharedObserverEntries.delete(target);
    }
  };
}
