import { useCallback } from 'react';
import { validate as uuidValidate } from 'uuid';
import * as Y from 'yjs';

import { releaseRowDocSyncBinding, retainRowDocSyncBinding } from '@/application/database-blob/row-doc-retention';
import { isRowId } from '@/application/database-yjs/row-id';
import { initSync, SyncContext } from '@/application/services/js-services/sync-protocol';
import { Types } from '@/application/types';
import { messages } from '@/proto/messages';
import { Log } from '@/utils/log';

import { SyncRefs } from './syncRefs';
import { RegisterSyncContext } from './types';

/**
 * Manages the lifecycle of sync contexts: registration, ref-counting,
 * deferred cleanup, and teardown.
 *
 * @param refs - Shared mutable state container (see {@link SyncRefs}).
 *   Also provides `latestUserRef` so callbacks always read the freshest user
 *   without depending on a potentially-unstable `currentUser` object reference.
 * @param sendMessage - Sends a protobuf-encoded `messages.IMessage` to the
 *   **server** over the WebSocket connection. Originates from
 *   `useAppflowyWebSocket`. Called whenever the sync protocol needs to push
 *   data outward — initial sync requests, local Y.js updates, awareness
 *   changes, and sync responses to server-initiated requests.
 * @param postMessage - Broadcasts a protobuf-encoded `messages.IMessage` to
 *   **sibling browser tabs** via the BroadcastChannel API. Originates from
 *   `useBroadcastChannel`. Called in tandem with `sendMessage` so that all
 *   tabs sharing the same workspace stay in sync without each maintaining its
 *   own WebSocket connection.
 *
 * Both callbacks are wired into `context.emit` during registration (line
 * `context.emit = (msg) => { sendMessage(msg); postMessage(msg); }`), which
 * the sync protocol (`initSync`, `handleSyncRequest`, `handleUpdate`) invokes
 * whenever it needs to send a message. This dual-emit pattern ensures that:
 *   1. The server receives the update (via WebSocket).
 *   2. Other tabs in the same browser receive it immediately (via
 *      BroadcastChannel), without waiting for a server round-trip.
 */
export function useSyncContextLifecycle(
  refs: SyncRefs,
  sendMessage: (message: messages.IMessage) => void,
  postMessage: (message: messages.IMessage) => void,
  onLocalUpdate?: (objectId: string) => void,
  onManifestSync?: (objectId: string) => void,
  beforeSend?: (objectId: string, collabType: Types, marker?: string) => Promise<boolean>,
  prepareContext?: (context: RegisterSyncContext) => void,
  canRetry?: () => boolean,
  needsContextForHttpSync?: (objectId: string) => boolean
) {
  const cancelDeferredCleanup = useCallback((objectId: string) => {
    const timer = refs.pendingCleanups.current.get(objectId);

    if (timer !== undefined) {
      clearTimeout(timer);
      refs.pendingCleanups.current.delete(objectId);
      Log.debug(`Cancelled deferred cleanup for objectId ${objectId}`);
    }
  }, [refs]);

  const incrementContextRefCount = useCallback((objectId: string): number => {
    const nextRefCount = (refs.contextRefCounts.current.get(objectId) ?? 0) + 1;

    refs.contextRefCounts.current.set(objectId, nextRefCount);
    return nextRefCount;
  }, [refs]);

  const decrementContextRefCount = useCallback((objectId: string): number => {
    const currentRefCount = refs.contextRefCounts.current.get(objectId) ?? 0;

    if (currentRefCount <= 1) {
      refs.contextRefCounts.current.delete(objectId);
      return 0;
    }

    const nextRefCount = currentRefCount - 1;

    refs.contextRefCounts.current.set(objectId, nextRefCount);
    return nextRefCount;
  }, [refs]);

  const unregisterSyncContext = useCallback((
    objectId: string,
    options?: { flushPending?: boolean; docDestroyed?: boolean }
  ) => {
    const ctx = refs.registeredContexts.current.get(objectId);

    if (!ctx) return;

    // Version reset/revert path: callers (useCollabMessageHandler and
    // useCollabVersionRevert) are responsible for `await`-ing the outbox
    // discard BEFORE invoking this unregister. We deliberately do NOT fire a
    // second async discard here: a late-landing purge could otherwise race
    // with the rebuilt doc and wipe fresh post-reset edits.
    //
    // Standard path: pending records are already persisted in the outbox and
    // will drain in the background. No synchronous wait needed.
    if (options?.flushPending !== false && ctx.flush) {
      void ctx.flush();
    }

    // Remove update/awareness observers
    if (ctx._cleanup) {
      ctx._cleanup();
    }

    const destroyListener = refs.destroyListeners.current.get(objectId);

    if (destroyListener) {
      destroyListener.doc.off('destroy', destroyListener.handler);
      refs.destroyListeners.current.delete(objectId);
    }

    const mappingListener = refs.mappingListeners.current.get(objectId);

    if (mappingListener) {
      mappingListener.doc.off('beforeObserverCalls', mappingListener.handler);
      refs.mappingListeners.current.delete(objectId);
    }

    refs.registeredContexts.current.delete(objectId);
    refs.contextRefCounts.current.delete(objectId);
    // The row doc cache keeps a row in memory only while a row map or a sync
    // context references it; this context no longer does.
    if (ctx.collabType === Types.DatabaseRow) {
      releaseRowDocSyncBinding(objectId, ctx.doc, { docDestroyed: options?.docDestroyed });
    }

    Log.debug(`Unregistered sync context for objectId ${objectId}`);
  }, [refs]);

  const scheduleDeferredCleanup = useCallback((objectId: string, delayMs = 10_000) => {
    // Cancel any existing timer for this objectId
    cancelDeferredCleanup(objectId);

    const remainingRefCount = decrementContextRefCount(objectId);

    // Context is still actively used elsewhere; don't schedule teardown yet.
    if (remainingRefCount > 0) {
      Log.debug(`Skipped deferred cleanup for objectId ${objectId}; ${remainingRefCount} active owner(s) remain`);
      return;
    }

    const cleanup = () => {
      refs.pendingCleanups.current.delete(objectId);

      const activeRefCount = refs.contextRefCounts.current.get(objectId) ?? 0;

      if (activeRefCount > 0) {
        Log.debug(`Skipped deferred cleanup for objectId ${objectId}; ref count restored to ${activeRefCount}`);
        return;
      }

      // Keep the ownerless database available to HTTP fallback until its latest edit
      // is covered. A temporary socket reconnect doesn't prove server coverage.
      if (refs.registeredContexts.current.get(objectId)?.collabType === Types.Database && needsContextForHttpSync?.(objectId)) {
        refs.pendingCleanups.current.set(objectId, setTimeout(cleanup, 10_000));
        return;
      }

      unregisterSyncContext(objectId);
    };

    refs.pendingCleanups.current.set(objectId, setTimeout(cleanup, delayMs));
    Log.debug(`Scheduled deferred cleanup for objectId ${objectId} in ${delayMs}ms`);
  }, [refs, cancelDeferredCleanup, decrementContextRefCount, unregisterSyncContext, needsContextForHttpSync]);

  const registerSyncContext = useCallback(
    (context: RegisterSyncContext): SyncContext => {
      const validGuid = context.collabType === Types.DatabaseRow
        ? isRowId(context.doc.guid)
        : uuidValidate(context.doc.guid);

      if (!validGuid) {
        throw new Error(`Invalid Y.Doc guid: ${context.doc.guid}`);
      }

      // Cancel any pending deferred cleanup for this doc
      cancelDeferredCleanup(context.doc.guid);

      const existingContext = refs.registeredContexts.current.get(context.doc.guid);

      // If the context is already registered, check if it's the same doc instance
      if (existingContext !== undefined) {
        // If same doc instance, reuse the existing context
        if (existingContext.doc === context.doc) {
          prepareContext?.(context);
          existingContext.onLocalUpdate = onLocalUpdate;
          existingContext.onManifestSync = onManifestSync;
          const refCount = incrementContextRefCount(context.doc.guid);

          Log.debug(`Reusing existing sync context for objectId ${context.doc.guid}; owner count=${refCount}`);
          return existingContext;
        }

        // Different doc instance - clean up old context and register new one
        Log.debug(`Replacing stale sync context for objectId ${context.doc.guid} (different doc instance)`);
        const ownerCount = refs.contextRefCounts.current.get(context.doc.guid);

        unregisterSyncContext(context.doc.guid);
        // The owners of the old doc release it by its id later. Without their count, that would end the sync of the
        // new doc while its page is open.
        if (ownerCount) refs.contextRefCounts.current.set(context.doc.guid, ownerCount);
      }

      Log.debug(`Registering sync context for objectId ${context.doc.guid} with collabType ${context.collabType}`);
      prepareContext?.(context);
      let retrySendPending = false;

      context.emit = (message, options) => {
        const isActive = () => !refs.isDisposedRef.current &&
          refs.registeredContexts.current.get(context.doc.guid)?.doc === context.doc &&
          (!message.collabMessage?.update || (context as SyncContext).manifestRecovery?.writeAllowed !== false) &&
          (!options?.requireReady || (
            !refs.resettingObjectIds.current.has(context.doc.guid) &&
            (context as SyncContext).manifestRecovery?.writeAllowed !== false &&
            (canRetry?.() ?? false)
          ));

        if (!isActive()) return;
        if (options?.requireReady && retrySendPending) return;
        if (!beforeSend || (context.collabType !== Types.Database && context.collabType !== Types.DatabaseRow)) {
          sendMessage(message);
          postMessage(message);
          return;
        }

        const doc = context.doc;
        const marker = message.collabMessage?.update?.databaseRestoreId ?? doc.databaseRestoreId ??
          '00000000-0000-0000-0000-000000000000';

        if (options?.requireReady) retrySendPending = true;
        void beforeSend(doc.guid, context.collabType, marker).then((allowed) => {
          if (!allowed || !isActive()) return;
          sendMessage(message);
          postMessage(message);
        }).catch((error) => Log.warn('[DatabaseHistory] Sync deferred until restore state is available', error))
          .finally(() => { if (options?.requireReady) retrySendPending = false; });
      };

      // SyncContext extends RegisterSyncContext by attaching the emit function and destroy handler
      const syncContext = context as SyncContext;

      syncContext.onLocalUpdate = onLocalUpdate;
      syncContext.onManifestSync = onManifestSync;
      syncContext.canRetry = () => !refs.isDisposedRef.current &&
        !refs.resettingObjectIds.current.has(syncContext.doc.guid) &&
        refs.registeredContexts.current.get(syncContext.doc.guid) === syncContext &&
        (canRetry?.() ?? false);
      refs.registeredContexts.current.set(syncContext.doc.guid, syncContext);
      if (syncContext.collabType === Types.DatabaseRow) retainRowDocSyncBinding(syncContext.doc.guid);
      const handleDocDestroy = () => {
        const objectId = syncContext.doc.guid;
        const flushPending = !refs.skipFlushOnDestroy.current.has(objectId);

        cancelDeferredCleanup(objectId);
        refs.skipFlushOnDestroy.current.delete(objectId);
        unregisterSyncContext(objectId, { flushPending, docDestroyed: true });
      };

      syncContext.doc.on('destroy', handleDocDestroy);
      refs.destroyListeners.current.set(syncContext.doc.guid, { doc: syncContext.doc, handler: handleDocDestroy });

      const currentUser = refs.latestUserRef.current;

      if (context.collabType === Types.Document && currentUser) {
        const uid = currentUser.uid;
        const onBeforeObserverCalls = (tx: Y.Transaction, doc: Y.Doc) => {
          if (!syncContext.userMappings && tx.local && tx.changed.size > 0) {
            // user mappings were not initialized and the currently committed transaction had some changes
            // made locally
            const userMappings = new Y.PermanentUserData(doc);

            Log.debug('Remember new user mapping', doc.clientID, uid);
            userMappings.setUserMapping(doc, doc.clientID, uid);
            syncContext.userMappings = userMappings;
          }
        };

        context.doc.on('beforeObserverCalls', onBeforeObserverCalls);
        refs.mappingListeners.current.set(syncContext.doc.guid, {
          doc: context.doc,
          handler: onBeforeObserverCalls,
        });
      }

      // Initialize the sync process for the new context
      initSync(syncContext);
      const refCount = incrementContextRefCount(syncContext.doc.guid);

      Log.debug(`Registered sync context for objectId ${syncContext.doc.guid}; owner count=${refCount}`);

      return syncContext;
    },
    [refs, sendMessage, postMessage, onLocalUpdate, onManifestSync, beforeSend, prepareContext, canRetry, cancelDeferredCleanup, unregisterSyncContext, incrementContextRefCount]
  );

  return {
    registerSyncContext,
    unregisterSyncContext,
    scheduleDeferredCleanup,
    cancelDeferredCleanup,
  };
}
