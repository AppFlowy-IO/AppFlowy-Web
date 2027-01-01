import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Y from 'yjs';

import { CollabVersionRecord } from '@/application/collab-version.type';
import { Types, ViewIcon, type YDoc } from '@/application/types';
import { isSameUserUid } from '@/application/user-uid';
import { ConfirmModal } from '@/components/_shared/modal/ConfirmModal';
import ComponentLoading from '@/components/_shared/progress/ComponentLoading';
import { VersionHistoryDialog, VersionHistoryEmptyState } from '@/components/_shared/version-history';
import {
  useAppOperations,
  useCollabHistory,
  useGetSubscriptions,
  useCurrentWorkspaceId,
  useEventEmitter,
  useGetMentionUser,
  useLoadDatabaseRelations,
} from '@/components/app/app.hooks';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import { Editor } from '@/components/editor';
import { EditorContextState } from '@/components/editor/EditorContext';
import { useCurrentUser } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { VersionList } from './DocumentHistoryVersionList';

type PreviewEditorProps = Pick<
  EditorContextState,
  | 'loadView'
  | 'bindViewSync'
  | 'loadViewMeta'
  | 'createRow'
  | 'eventEmitter'
  | 'getMentionUser'
  | 'getViewIdFromDatabaseId'
  | 'loadDatabaseRelations'
>;

type VersionPreview = { viewId: string; versionId: string } & (
  | { doc: Y.Doc; error?: never }
  | { doc?: never; error: string }
);

type VersionPreviewBodyProps = {
  loading: boolean;
  emptyMessage?: string;
  error: string | null;
  onRetry?: () => void;
  activeDoc: YDoc | null;
  workspaceId?: string;
  viewId: string;
} & PreviewEditorProps;

const VersionPreviewBody = memo(function VersionPreviewBody({
  loading,
  emptyMessage,
  error,
  onRetry,
  activeDoc,
  workspaceId,
  viewId,
  ...editorProps
}: VersionPreviewBodyProps) {
  const { t } = useTranslation();

  if (loading) {
    return <ComponentLoading />;
  }

  if (error) {
    return (
      <VersionHistoryEmptyState role='alert'>
        <div className='flex flex-col items-center gap-3'>
          {error}
          {onRetry && <Button variant='outline' size='sm' onClick={onRetry}>{t('button.retry')}</Button>}
        </div>
      </VersionHistoryEmptyState>
    );
  }

  if (!activeDoc) {
    return emptyMessage ? <VersionHistoryEmptyState role='status'>{emptyMessage}</VersionHistoryEmptyState> : null;
  }

  return (
    <div
      className='appflowy-scroller h-full overflow-y-auto overflow-x-hidden'
      data-testid={`version-history-preview-${activeDoc.version}`}
    >
      <Editor
        workspaceId={workspaceId || ''}
        viewId={viewId}
        readOnly
        preview
        doc={activeDoc}
        fullWidth
        {...editorProps}
        uploadFile={undefined}
      />
    </div>
  );
});

export function DocumentHistoryModal({
  open,
  onOpenChange,
  viewId,
  view,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  viewId: string;
  view?: {
    name: string;
    icon: ViewIcon | null;
  };
}) {
  const { loadViewMeta, createRow, getViewIdFromDatabaseId, loadView, bindViewSync } = useAppOperations();
  const { getCollabHistory, previewCollabVersion, revertCollabVersion } = useCollabHistory();
  const getSubscriptions = useGetSubscriptions();
  const eventEmitter = useEventEmitter();
  const getMentionUser = useGetMentionUser();
  const loadDatabaseRelations = useLoadDatabaseRelations();
  const workspaceId = useCurrentWorkspaceId();
  const currentUser = useCurrentUser();
  const { isPro } = useSubscriptionPlan(getSubscriptions);
  const { t } = useTranslation();
  const [versions, setVersions] = useState<CollabVersionRecord[]>([]);
  const [loading, setLoading] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<'all' | 'last7Days' | 'last30Days' | 'last60Days'>('all');
  const [onlyShowMine, setOnlyShowMine] = useState(false);
  const previewYDocRef = useRef<Map<string, Y.Doc>>(new Map());
  const [preview, setPreview] = useState<VersionPreview | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [restoreTarget, setRestoreTarget] = useState<VersionPreview | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const selectedVersionIdRef = useRef(selectedVersionId);
  const activeViewIdRef = useRef(viewId);
  const versionsRef = useRef(versions);

  selectedVersionIdRef.current = selectedVersionId;
  activeViewIdRef.current = viewId;
  versionsRef.current = versions;

  const visibleVersions = useMemo(() => {
    let filtered = [...versions];

    if (onlyShowMine && currentUser) {
      filtered = filtered.filter((version) => version.editors.some((editor) => isSameUserUid(editor, currentUser.uid)));
    }

    const now = new Date();

    filtered = filtered.filter((version) => {
      if (dateFilter === 'all') {
        return true;
      }

      const diffTime = Math.abs(now.getTime() - version.createdAt.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (dateFilter === 'last7Days') {
        return diffDays <= 7;
      } else if (dateFilter === 'last30Days') {
        return diffDays <= 30;
      } else if (dateFilter === 'last60Days') {
        return diffDays <= 60;
      }

      return true;
    });

    return filtered;
  }, [versions, onlyShowMine, currentUser, dateFilter]);

  const refreshVersions = useCallback(async () => {
    if (!viewId || !getCollabHistory) {
      return [];
    }

    const requestViewId = viewId;

    setLoading(true);
    setError(null);
    try {
      const data = await getCollabHistory(requestViewId);

      if (activeViewIdRef.current !== requestViewId) {
        return [];
      }

      const activeVersions = data.filter((version) => !version.deletedAt);

      setVersions(activeVersions);
      return activeVersions;
    } catch (error) {
      if (activeViewIdRef.current !== requestViewId) {
        return [];
      }

      setError(getErrorMessage(error));
      return [];
    } finally {
      if (activeViewIdRef.current === requestViewId) {
        setLoading(false);
      }
    }
  }, [viewId, getCollabHistory]);

  const clearPreviewDocs = useCallback(() => {
    previewYDocRef.current.forEach((doc) => {
      doc.destroy();
    });
    previewYDocRef.current.clear();
  }, []);

  const handleRestore = useCallback(async () => {
    const versionId = selectedVersionIdRef.current;

    if (!viewId || !versionId || !revertCollabVersion) {
      return;
    }

    setIsRestoring(true);
    setError(null);
    try {
      const versionRecord = versionsRef.current.find((v) => v.versionId === versionId);

      Log.debug('[Version] Reverting document to version', { viewId, versionId, createdAt: versionRecord?.createdAt });
      await revertCollabVersion(viewId, versionId);
      Log.debug('[Version] Document reverted to version', { viewId, versionId, createdAt: versionRecord?.createdAt });

      // Wait for the server to broadcast the reverted state over WebSocket before
      // closing the dialog. Without this, replayQueuedMessages() inside
      // revertCollabVersion may have re-applied in-flight messages that overwrite
      // the revert; the network round-trip here gives the sync layer time to
      // re-deliver the correct state so the editor shows reverted content on close.
      await refreshVersions();

      onOpenChange(false);
    } catch (err) {
      Log.error('Failed to restore document version', err);
      setError(getErrorMessage(err));
    } finally {
      setIsRestoring(false);
    }
  }, [viewId, revertCollabVersion, refreshVersions, onOpenChange]);

  const handleClose = useCallback(() => onOpenChange(false), [onOpenChange]);
  const retryPreview = useCallback(() => {
    setPreview(null);
    setPreviewAttempt((attempt) => attempt + 1);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    void refreshVersions();
  }, [open, refreshVersions]);

  useEffect(() => {
    if (visibleVersions.length === 0) {
      if (selectedVersionIdRef.current) {
        setSelectedVersionId('');
      }

      return;
    }

    if (!visibleVersions.some((v) => v.versionId === selectedVersionIdRef.current)) {
      setSelectedVersionId(visibleVersions[0].versionId);
    }
  }, [visibleVersions]);

  useEffect(() => {
    if (!open || !selectedVersionId || !viewId || !previewCollabVersion) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    const selection = { viewId, versionId: selectedVersionId };
    const cachedDoc = previewYDocRef.current.get(selectedVersionId);

    if (cachedDoc) {
      setPreview({ ...selection, doc: cachedDoc });
      return;
    }

    setPreview(null);
    void (async () => {
      try {
        const doc = await previewCollabVersion(viewId, selectedVersionId, Types.Document);

        if (cancelled) {
          doc?.destroy();
          return;
        }

        if (!doc) {
          throw new Error('Document history preview returned no document');
        }

        previewYDocRef.current.set(selectedVersionId, doc);
        setPreview({ ...selection, doc });
      } catch (error) {
        if (!cancelled) {
          Log.warn('Failed to preview document version', error);
          setPreview({ ...selection, error: getErrorMessage(error) });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, previewCollabVersion, selectedVersionId, viewId, previewAttempt]);

  useEffect(() => {
    setVersions([]);
    setSelectedVersionId('');
    setError(null);
    setLoading(open);
    setRestoreTarget(null);
    setPreview(null);
    clearPreviewDocs();
  }, [viewId, open, clearPreviewDocs]);

  useEffect(() => {
    return () => {
      clearPreviewDocs();
    };
  }, [clearPreviewDocs]);

  // Never show or restore the previous selection while the next preview is loading.
  const hasSelection = visibleVersions.some((version) => version.versionId === selectedVersionId);
  const currentPreview =
    hasSelection && preview?.viewId === viewId && preview.versionId === selectedVersionId ? preview : null;
  const canRestore = open && !!currentPreview?.doc && !loading && !isRestoring && !!revertCollabVersion;
  // A confirmation belongs to the exact preview the user inspected, even when a new page has the same version ID.
  const confirming = canRestore && restoreTarget === currentPreview;
  const previewLoading = Boolean(visibleVersions.length && previewCollabVersion && !currentPreview);
  const emptyMessage = visibleVersions.length
    ? undefined
    : t(versions.length ? 'versionHistory.noMatches' : 'versionHistory.noVersions');

  return (
    <VersionHistoryDialog
      open={open}
      onClose={handleClose}
      title={view?.name || t('untitled')}
      testId='version-history-modal'
      sidebar={
        <VersionList
          versions={visibleVersions}
          selectedVersionId={selectedVersionId}
          onSelect={setSelectedVersionId}
          dateFilter={dateFilter}
          onlyShowMine={onlyShowMine}
          onDateFilterChange={setDateFilter}
          onOnlyShowMineChange={setOnlyShowMine}
          onRestoreClicked={canRestore ? () => setRestoreTarget(currentPreview) : undefined}
          isRestoring={isRestoring}
          onClose={handleClose}
          isPro={isPro}
        />
      }
    >
      <VersionPreviewBody
        loading={loading || (!error && previewLoading)}
        emptyMessage={emptyMessage}
        error={error ?? currentPreview?.error ?? null}
        onRetry={!error && currentPreview?.error ? retryPreview : undefined}
        activeDoc={currentPreview?.doc ?? null}
        workspaceId={workspaceId}
        viewId={viewId}
        loadView={loadView}
        bindViewSync={bindViewSync}
        loadViewMeta={loadViewMeta}
        createRow={createRow}
        eventEmitter={eventEmitter}
        getMentionUser={getMentionUser}
        getViewIdFromDatabaseId={getViewIdFromDatabaseId}
        loadDatabaseRelations={loadDatabaseRelations}
      />
      <ConfirmModal
        open={confirming}
        title={t('versionHistory.confirmRestoreTitle', 'Restore to this version?')}
        description={t(
          'versionHistory.confirmRestoreDescription',
          'The contents of the page excluding database and linked content will be restored.'
        )}
        confirmText={t('versionHistory.restore')}
        confirmTestId='version-history-confirm-restore'
        onClose={() => setRestoreTarget(null)}
        onConfirm={() => {
          setRestoreTarget(null);
          if (confirming) {
            void handleRestore();
          }
        }}
      />
    </VersionHistoryDialog>
  );
}

export default DocumentHistoryModal;
