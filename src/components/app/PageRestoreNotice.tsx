import type EventEmitter from 'events';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NIL, validate as isUuid } from 'uuid';

import { APP_EVENTS } from '@/application/constants';
import { getPageRestoreReason, type PageRestoreReason } from '@/application/services/js-services/http/collab-api';
import { Types, YDocWithMeta } from '@/application/types';
import { getLoadedDocumentVersion } from '@/application/view-loader/loaded-document-version';
import type { CollabDocResetPayload } from '@/components/ws/sync/types';

import { RevertedDialog } from './RevertedDialog';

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

/** Pending sync events and acknowledgements belong to one account and workspace. */
export function PageRestoreNotice(props: PageRestoreNoticeProps) {
  return <WorkspaceNotices key={`${props.workspaceId}:${props.userId}`} {...props} />;
}

/** Keep notices for background views, but only look up a reason when the user visits the page. */
function WorkspaceNotices({ workspaceId, userId, viewId, doc, eventEmitter }: PageRestoreNoticeProps) {
  const [pending, setPending] = useState<ReadonlyMap<string, PageReset>>(() => new Map());
  const reset = pending.get(viewId);
  const dismissedRepair = useRef<string>();
  const handledOpen = useRef<PageReset>();

  // A first HTTP read or IndexedDB may already have the repaired version.
  // Only sync resets can announce a history restore or an unknown change.
  const loadedVersion = workspaceId && doc?._collabType === Types.Document
    ? getLoadedDocumentVersion(doc, workspaceId, viewId) ?? doc.version
    : undefined;
  const opened = useMemo((): PageReset | undefined => {
    if (doc && loadedVersion) return { objectId: doc.guid, version: loadedVersion };
  }, [doc, loadedVersion]);
  const [confirmed, setConfirmed] = useState<PageReset>();
  const current = reset ?? opened;
  const acknowledgement = `page-repair:${userId}:${workspaceId}:${current?.objectId}`;

  useLayoutEffect(() => {
    if (!eventEmitter) return;

    const onReset = ({ objectId, viewId: target = objectId, doc, isExternalRevert }: CollabDocResetPayload) => {
      const type = (doc as YDocWithMeta)._collabType;

      // Database roots and rows share one aggregate notification in DatabaseRestoreNotice.
      if (type !== undefined && type !== Types.Document) return;
      const reset = { objectId, version: doc.version };

      setPending((previous) => {
        if (!isExternalRevert && !previous.has(target)) return previous;
        const next = new Map(previous);

        if (isExternalRevert) next.set(target, reset);
        else next.delete(target);
        return next;
      });
    };

    eventEmitter.on(APP_EVENTS.COLLAB_DOC_RESET, onReset);
    return () => {
      eventEmitter.off(APP_EVENTS.COLLAB_DOC_RESET, onReset);
    };
  }, [eventEmitter]);

  useEffect(() => {
    if (!current || current.reason) return;
    const { objectId, version } = current;
    const acknowledged = () => {
      if (!version) return false;
      if (dismissedRepair.current === `${acknowledgement}:${version}`) return true;
      try {
        return !!userId && localStorage.getItem(acknowledgement) === version;
      } catch {
        return false;
      }
    };

    // History can restore a previously repaired version. Every explicit reset
    // needs a fresh reason even if the user acknowledged an earlier repair.
    if (!reset && (current === handledOpen.current || acknowledged())) return;
    const resolve = (reason: PageRestoreReason) => {
      const duplicate = reason === 'repair' && acknowledged();

      if (!reset) {
        if (reason === 'repair' && !duplicate) setConfirmed(current);
        return;
      }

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
  }, [current, reset, workspaceId, viewId, acknowledgement, userId]);

  const openedReason = confirmed && confirmed === opened ? 'repair' : undefined;
  const reason = reset ? reset.reason : openedReason;

  if (!current || !reason) return null;

  const dismiss = () => {
    // Removing a pending reset reveals the current open again. A generic update
    // covers just this visit and cannot acknowledge a future confirmed repair.
    handledOpen.current = opened;
    if (reason === 'repair' && current.version) {
      dismissedRepair.current = `${acknowledgement}:${current.version}`;
      if (userId && workspaceId) {
        try {
          localStorage.setItem(acknowledgement, current.version);
        } catch {
          // The in-memory acknowledgement still covers this tab.
        }
      }
    }

    setConfirmed(undefined);
    if (!reset) return;

    setPending((previous) => {
      if (previous.get(viewId) !== current) return previous;
      const next = new Map(previous);

      next.delete(viewId);
      return next;
    });
  };

  return <RevertedDialog open kind={reason} onDismiss={dismiss} />;
}
