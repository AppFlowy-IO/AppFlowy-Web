import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getActiveRowPage } from '@/application/row-document/row-page-state';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { notify } from '@/components/_shared/notify';
import { useAppOperations, useAppView, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { useViewActionPermissions } from '@/components/app/view-actions/useViewActionPermissions';
import { revealDocumentBlock } from '@/components/editor/utils/reveal-document-block';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';

import { loadSourceSnapshot } from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { loadDocumentPresenter, loadPresentationStudio } from './presentation-preload';
import PresentationLoading, { MindMapLoading, PresentationState } from './PresentationLoading';
import PresentationShell from './PresentationShell';
import { snapshotFromSlate } from './snapshot-adapter';
import { DeckAction, Mode, PageSnapshot, SavedDeck, SourceProperty } from './types';
import { usePresentationAccess } from './usePresentationAccess';

import type { Element as SlateElement } from 'slate';

const PresentationStudio = lazy(loadPresentationStudio);
const DocumentPresenter = lazy(loadDocumentPresenter);

/**
 * AI modes present the server's resolved source. Document mode reads its content once; the
 * title and cover stay live, so a rename never reloads or remounts an open presentation.
 */
type SourceRead =
  | { kind: 'server'; snapshot: PageSnapshot }
  | { kind: 'document'; content?: SlateElement; rowTitle?: string; properties?: SourceProperty[] };

export interface PresentationSourceProps {
  viewId: string;
  title?: string;
  isRow?: boolean;
  permissionViewId?: string;
  deck?: SavedDeck;
  action?: DeckAction;
}

export default function PresentationDialog({
  viewId,
  title,
  isRow = false,
  permissionViewId = viewId,
  deck,
  action,
  mode,
  onClose,
  anchorEl,
}: PresentationSourceProps & { mode: Mode; onClose: () => void; anchorEl?: HTMLElement | null }) {
  const { t } = useTranslation();
  const view = useAppView(permissionViewId);
  const sourceView = useAppView(viewId);
  const rawCover = sourceView?.extra?.cover;
  // Outline refreshes rebuild every view object. Depend on the cover's content, not its identity,
  // or each workspace change would reload an open presentation and re-resolve its sources.
  const coverJson = rawCover ? JSON.stringify(rawCover) : undefined;
  const cover = useMemo(() => (coverJson ? (JSON.parse(coverJson) as typeof rawCover) : undefined), [coverJson]);
  const workspaceId = useCurrentWorkspaceId();
  const user = useCurrentUserOptional();
  const { loadView, loadRowDocument, toView } = useAppOperations();
  const sourceReaders = useRef({ loadView, loadRowDocument });

  sourceReaders.current = { loadView, loadRowDocument };
  const identity = `${workspaceId}:${user?.uid}:${viewId}:${mode}`;
  const [readResult, setReadResult] = useState<{ identity: string; value: SourceRead }>();
  const read = readResult?.identity === identity ? readResult.value : undefined;
  const name = sourceView?.name;
  const untitled = t('menuAppHeader.defaultNewPageName');
  const sourceTitle = useRef(title || name || untitled);

  sourceTitle.current = title || name || untitled;
  const snapshot = useMemo(
    () =>
      read?.kind === 'document'
        ? snapshotFromSlate(
            viewId,
            // An empty row takes its title from the row, never from a view name.
            title || read.rowTitle || (read.content && name) || untitled,
            read.content,
            isRow,
            read.properties,
            cover
          )
        : read?.snapshot,
    [read, viewId, title, name, untitled, isRow, cover]
  );
  const [error, setError] = useState('');
  const [setupPopover, setSetupPopover] = useState(false);
  const permissions = useViewActionPermissions(view, !!mode, permissionViewId);
  const { hasLoadedViewActionPermissions } = permissions;
  // An access notification makes the permission report "not loaded" until the server answers again.
  // The last answer for this source counts until then, so a re-check never tears down the studio,
  // its analysis, a template upload, or a running generation. The server checks every request itself.
  const [answered, setAnswered] = useState<{ identity: string; canRead: boolean; canWrite: boolean }>();
  const { canRead, canWrite } =
    !hasLoadedViewActionPermissions && answered?.identity === identity ? answered : permissions;

  useEffect(() => {
    if (hasLoadedViewActionPermissions) setAnswered({ identity, canRead, canWrite });
  }, [hasLoadedViewActionPermissions, canRead, canWrite, identity]);
  // Only onUpgrade and canManageStyles are used here; the studio reads presentation status itself.
  const access = usePresentationAccess(false);

  const readSource = useCallback(
    async (signal?: AbortSignal): Promise<SourceRead> => {
      if (!canRead) throw new Error(presentationMessage('pageAccess'));
      if (mode === 'slides') {
        // Open the scene immediately. The studio resolves citations once it knows the saved deck.
        return {
          kind: 'server',
          snapshot: {
            pageId: viewId,
            title: sourceTitle.current,
            kind: isRow ? 'row' : 'document',
            revision: '',
            blocks: [],
            properties: [],
            warnings: [],
          },
        };
      }

      if (mode !== 'document') {
        if (!workspaceId) throw new Error(presentationMessage('general'));
        // A row map may cite its properties. Read their current native revisions for the freshness check.
        const resolved = await loadSourceSnapshot(workspaceId, viewId, isRow ? { includeProperties: true } : undefined, signal);

        return { kind: 'server', snapshot: isRow ? { ...resolved, kind: 'row' as const } : resolved };
      }

      const activeRow = getActiveRowPage();
      const row = isRow && activeRow?.documentId === viewId ? activeRow : undefined;
      const readers = sourceReaders.current;

      // An empty row has properties and a title but no document to fetch/create.
      if (row && !row.hasDocument) return { kind: 'document', rowTitle: row.title, properties: row.getProperties?.() };
      const doc =
        isRow && readers.loadRowDocument
          ? await readers.loadRowDocument(viewId, {
              requireServerFetch: true,
              rowDocumentSource: row?.source ?? undefined,
            })
          : await readers.loadView(viewId, false, false);

      if (!doc) throw new Error(presentationMessage('sourceMissing'));
      const content = yDocToSlateContent(doc);

      if (!content) throw new Error(presentationMessage('pageLoading'));
      return { kind: 'document', content, rowTitle: row?.title, properties: row?.getProperties?.() };
    },
    // Reader callbacks can change as background database rows load. Only the selected source
    // changes this read; callback churn must not cancel and restart expensive preparation.
    [canRead, mode, workspaceId, viewId, isRow]
  );

  useEffect(() => {
    if (!mode || !canRead) return;
    const controller = new AbortController();

    // A refresh for the same identity keeps presenting the previous source until the new one arrives.
    setError('');
    void readSource(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setReadResult({ identity, value: next });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setReadResult(undefined);
        setError(e instanceof Error ? e.message : presentationMessage('general'));
      });
    return () => {
      controller.abort();
    };
  }, [mode, canRead, identity, readSource]);

  function close() {
    onClose();
  }

  const failure =
    error || (hasLoadedViewActionPermissions && !canRead ? presentationMessage('pageAccess') : '');
  // Mind maps and documents present full screen; a source that cannot open returns to the page
  // and says why there. The slides window is a dialog, so it shows the error in place.
  const fullScreenFailure = mode !== 'slides' && !!failure;
  const closeRef = useRef(onClose);

  closeRef.current = onClose;
  useEffect(() => {
    if (!fullScreenFailure) return;
    notify.error(failure);
    closeRef.current();
  }, [fullScreenFailure, failure]);

  function source(referenceId: string, resolved = snapshot, saved?: import('./server-scene').SavedCitation) {
    const location = resolved?.serverSource?.references[referenceId]?.location;

    if (resolved?.serverSource && !location && !saved?.url) return;
    const external = saved?.url ?? (location?.kind === 'web' ? location.url : undefined);

    if (external) {
      try {
        const url = new URL(external);

        if (url.protocol === 'https:' || url.protocol === 'http:')
          window.open(url.href, '_blank', 'noopener,noreferrer');
      } catch {
        /* Invalid source URLs are not navigable. */
      }

      return;
    }

    if (location?.kind === 'web') return;
    if (location?.kind === 'database_cell') {
      // Database IDs are not navigable view IDs. Use the authorized prepared view and let
      // the normal database navigation open the row via its row parameter.
      const database = resolved?.serverSource?.databaseViews.find(
        (candidate) =>
          candidate.databaseId === location.databaseId &&
          candidate.rows.some(
            (row) => row.rowId === location.rowId && row.cells[location.fieldId]?.sourceId === referenceId
          )
      );

      if (!database) return;
      close();
      void toView(database.viewId, location.rowId).catch(() => undefined);
      return;
    }

    const pageId = location?.pageId ?? viewId;
    const blockId =
      location && (location.kind === 'document' || location.kind === 'code')
        ? location.blockId ?? undefined
        : location
        ? // An image or a file is on the page in the block that holds it.
          resolved?.serverSource?.assets?.find(
            (asset) => asset.assetId === location.assetId && asset.pageId === location.pageId
          )?.blockId ?? undefined
        : referenceId === viewId || referenceId.startsWith('property:')
        ? undefined
        : referenceId;

    close();
    if (blockId && revealDocumentBlock(pageId, blockId)) return;
    void toView(pageId, blockId).catch(() => undefined);
  }

  return (
    <PresentationShell
      setup={setupPopover}
      preview={mode === 'slides'}
      onClose={close}
      anchorEl={anchorEl}
      paperClassName={mode === 'mindmap' ? 'ps-map-preview-dialog' : undefined}
    >
      {snapshot && canRead ? (
        <Suspense
          fallback={
            mode === 'mindmap' ? (
              <MindMapLoading onClose={close} />
            ) : (
              <PresentationLoading message={t('presentation.deck.opening')} />
            )
          }
        >
          {mode === 'document' ? (
            <DocumentPresenter snapshot={snapshot} onClose={close} onSource={source} />
          ) : workspaceId ? (
            <PresentationStudio
              key={identity}
              workspaceId={workspaceId}
              userId={String(user?.uid ?? '')}
              snapshot={snapshot}
              onSetupChange={setSetupPopover}
              initialMode={mode}
              presentMindMap={mode === 'mindmap'}
              canWrite={canWrite}
              onUpgrade={access.onUpgrade}
              canManageStyles={access.canManageStyles}
              initialDeck={deck}
              initialAction={action}
              onClose={close}
              onSource={source}
            />
          ) : null}
        </Suspense>
      ) : failure && !fullScreenFailure ? (
        <PresentationState
          variant='error'
          title={t('presentation.deck.openFailed')}
          message={failure}
          actions={
            <Button variant='outline' onClick={close}>
              {t('presentation.deck.backToPage')}
            </Button>
          }
        />
      ) : mode === 'mindmap' ? (
        <MindMapLoading onClose={close} />
      ) : (
        <PresentationLoading message={t('presentation.deck.opening')} onClose={mode === 'slides' ? undefined : close} />
      )}
    </PresentationShell>
  );
}
