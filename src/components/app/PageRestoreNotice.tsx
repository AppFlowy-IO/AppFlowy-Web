import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NIL, validate as isUuid } from 'uuid';

import { getPageRestoreReason, type PageRestoreReason } from '@/application/services/js-services/http/collab-api';
import { Types, type YDoc, type YDocWithMeta } from '@/application/types';
import { getLoadedDocumentVersion } from '@/application/view-loader/loaded-document-version';
import { subscribeCollabDocReset } from '@/components/ws/sync/subscribeCollabDocReset';
import type { CollabDocResetPayload } from '@/components/ws/sync/types';

import { RevertedDialog } from './RevertedDialog';

import type EventEmitter from 'events';

interface PageReset {
  objectId: string;
  version?: string;
  reason?: PageRestoreReason;
}

interface PageRestoreNoticeProps {
  workspaceId?: string;
  userId?: string;
  viewId: string;
  doc?: YDocWithMeta;
  eventEmitter: EventEmitter;
}

function removeReset(pending: ReadonlyMap<string, PageReset>, viewId: string, reset: PageReset) {
  if (pending.get(viewId) !== reset) return pending;
  const next = new Map(pending);

  next.delete(viewId);
  return next;
}

/** Pending sync events and acknowledgements belong to one account and workspace. */
export function PageRestoreNotice(props: PageRestoreNoticeProps) {
  return <WorkspaceNotices key={`${props.workspaceId}:${props.userId}`} {...props} />;
}

/** Keep notices for background views, but only look up a reason when the user visits the page. */
function WorkspaceNotices({ workspaceId, userId, viewId, doc, eventEmitter }: PageRestoreNoticeProps) {
  const [pending, setPending] = useState<ReadonlyMap<string, PageReset>>(() => new Map());
  // Routing can commit before the page load. Wait for its snapshot before checking an older reset.
  const reset = doc && pending.get(viewId);
  const dismissedRepairs = useRef(new Set<string>());
  const localRestores = useRef(new WeakMap<YDoc, string>());
  const handledOpen = useRef<PageReset>();

  // A first HTTP read or IndexedDB may already have the repaired version.
  // Only sync resets can announce a history restore or an unknown change.
  const loadedVersion =
    workspaceId && doc?._collabType === Types.Document
      ? getLoadedDocumentVersion(doc, workspaceId, viewId) ?? doc.version
      : undefined;
  const loadedId = doc?.guid;

  // The first sync can replace the HTTP document with another instance of the same version.
  const opened = useMemo((): PageReset | undefined => {
    if (loadedId && loadedVersion) return { objectId: loadedId, version: loadedVersion };
  }, [loadedId, loadedVersion]);
  const [confirmed, setConfirmed] = useState<PageReset>();
  const staleReset = !!(reset && opened && (reset.objectId !== opened.objectId || reset.version !== opened.version));
  const openDoc = reset ? undefined : doc;
  const current = reset ?? opened;
  const acknowledgement = `page-repair:${userId}:${workspaceId}:${current?.objectId}`;

  useLayoutEffect(() => {
    if (!eventEmitter) return;

    const onReset = ({ objectId, viewId: target = objectId, doc, isExternalRevert }: CollabDocResetPayload) => {
      const type = (doc as YDocWithMeta)._collabType;

      // Database roots and rows share one aggregate notification in DatabaseRestoreNotice.
      if (type !== undefined && type !== Types.Document) return;
      if (!isExternalRevert && doc.version) {
        // AppPage passes this replacement back as a prop, but its history restore is already known.
        localRestores.current.set(doc, doc.version);
        setConfirmed((previous) => (previous?.objectId === objectId ? undefined : previous));
      }

      const reset = { objectId, version: doc.version };

      setPending((previous) => {
        if (!isExternalRevert && !previous.has(target)) return previous;
        const next = new Map(previous);

        if (isExternalRevert) next.set(target, reset);
        else next.delete(target);
        return next;
      });
    };

    return subscribeCollabDocReset(eventEmitter, onReset);
  }, [eventEmitter]);

  useEffect(() => {
    if (staleReset && reset) {
      // A background reset can predate a newer snapshot fetched on navigation.
      setPending((previous) => removeReset(previous, viewId, reset));
      return;
    }

    if (!current || current.reason) return;
    const { objectId, version } = current;
    const acknowledged = () => {
      if (!version) return false;
      if (dismissedRepairs.current.has(`${acknowledgement}:${version}`)) return true;
      try {
        return !!userId && localStorage.getItem(acknowledgement) === version;
      } catch {
        return false;
      }
    };

    // History can restore a previously repaired version. Every explicit reset
    // needs a fresh reason even if the user acknowledged an earlier repair.
    if (openDoc && localRestores.current.get(openDoc) === version) return;
    if (!reset && (current === handledOpen.current || acknowledged())) return;
    const resolve = (reason: PageRestoreReason) => {
      const duplicate = reason === 'repair' && acknowledged();

      if (!reset) {
        if (reason === 'repair' && !duplicate) setConfirmed(current);
        return;
      }

      setConfirmed(undefined);
      // Even the same version can be restored again. Only update the exact reset that started this lookup.
      setPending((previous) => {
        if (previous.get(viewId) !== current) return previous;
        const next = new Map(previous);

        if (duplicate) next.delete(viewId);
        else next.set(viewId, { ...current, reason });
        return next;
      });
    };

    if (!workspaceId || !version || [workspaceId, objectId, version].some((id) => !isUuid(id) || id === NIL)) {
      resolve('unknown');
      return;
    }

    const controller = new AbortController();

    void getPageRestoreReason(workspaceId, objectId, version, controller.signal)
      .catch((): PageRestoreReason => 'unknown')
      .then((reason) => {
        if (!controller.signal.aborted) resolve(reason);
      });
    return () => controller.abort();
  }, [current, reset, staleReset, openDoc, workspaceId, viewId, acknowledgement, userId]);

  const openedReason = confirmed && confirmed === opened ? 'repair' : undefined;
  const reason = reset?.reason ?? openedReason;

  if (staleReset || !current || !reason) return null;

  const dismiss = () => {
    // Removing a pending reset reveals the current open again. A generic update
    // covers just this visit and cannot acknowledge a future confirmed repair.
    handledOpen.current = opened;
    if (reason === 'repair' && current.version) {
      dismissedRepairs.current.add(`${acknowledgement}:${current.version}`);
      if (userId && workspaceId) {
        try {
          localStorage.setItem(acknowledgement, current.version);
        } catch {
          // The in-memory acknowledgement still covers this tab.
        }
      }
    }

    setConfirmed(undefined);
    // Keep a matching sync check alive. It may still report a new history restore.
    if (reset?.reason) setPending((previous) => removeReset(previous, viewId, reset));
  };

  return <RevertedDialog open kind={reason} onDismiss={dismiss} />;
}
