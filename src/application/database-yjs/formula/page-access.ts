import { APP_EVENTS } from '@/application/constants';
import type { LoadViewMeta } from '@/application/types';

import type EventEmitter from 'events';

interface Access {
  denied: Set<string>;
  checks?: Map<string, Promise<boolean>>;
}

interface Subscription {
  access: Access;
  listeners: Set<() => void>;
  dispose: () => void;
}

// Hundreds of visible cells can reference the same database. Share one listener
// and one authoritative access check per view for each permission change.
const subscriptions = new WeakMap<EventEmitter, Subscription>();

function subscribe(emitter: EventEmitter): Subscription {
  const access: Access = { denied: new Set() };
  const listeners = new Set<() => void>();
  const revoke = ({ viewId }: { viewId?: string } = {}) => {
    if (viewId) access.denied.add(viewId);
    listeners.forEach((notify) => notify());
  };

  const restore = ({ viewId }: { viewId?: string } = {}) => {
    if (viewId) {
      access.denied.delete(viewId);
      access.checks?.delete(viewId);
    }

    listeners.forEach((notify) => notify());
  };

  const changed = ({ objectId, reason }: { objectId?: string; reason?: number } = {}) => {
    // Cloud AccessChangedReason: 0 denied, 1 deleted, 2 permissions changed.
    // A role change can also affect databases nested under the changed view.
    if (reason !== 2) return revoke({ viewId: objectId });
    access.checks = new Map();
    restore({ viewId: objectId });
  };

  emitter.on(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
  emitter.on(APP_EVENTS.PERMISSION_CHANGED, changed);
  emitter.on(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
  return {
    access,
    listeners,
    dispose: () => {
      emitter.off(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
      emitter.off(APP_EVENTS.PERMISSION_CHANGED, changed);
      emitter.off(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
      subscriptions.delete(emitter);
    },
  };
}

export function watchFormulaAccess(emitter: EventEmitter | undefined, reset: () => void) {
  if (!emitter) return { denied: new Set<string>(), dispose: () => undefined, canRead: () => true };
  const subscription = subscriptions.get(emitter) ?? subscribe(emitter);
  const { access, listeners } = subscription;

  subscriptions.set(emitter, subscription);
  listeners.add(reset);
  return {
    denied: access.denied,
    canRead: (viewId: string, databaseId: string, loadMeta?: LoadViewMeta) => {
      if (access.denied.has(viewId) || access.denied.has(databaseId)) return false;
      const checks = access.checks;

      if (!checks || !loadMeta) return true;
      let check = checks.get(viewId);

      if (!check) {
        check = loadMeta(viewId, undefined, { metadataOnly: true, authoritative: true })
          .then((view) => Boolean(view))
          .catch((error: unknown) => {
            checks.delete(viewId);
            throw error;
          });
        checks.set(viewId, check);
      }

      return check;
    },
    dispose: () => {
      listeners.delete(reset);
      if (!listeners.size) subscription.dispose();
    },
  };
}
