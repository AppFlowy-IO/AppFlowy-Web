import { type MouseEvent, useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getRowDocumentSourceFromView } from '@/application/row-document/lifecycle';
import { loadStoredRowView } from '@/application/row-document/stored-view';
import { ViewService } from '@/application/services/domains';
import { UIVariant } from '@/application/types';
import { ReactComponent as RefPageIcon } from '@/assets/icons/ref_page.svg';
import { notify } from '@/components/_shared/notify';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useVerificationTarget } from '@/components/page-verification/useVerificationTarget';
import { VerificationMark } from '@/components/page-verification/VerificationMark';
import { cn } from '@/lib/utils';

import { CellMentionContext } from './CellMentionContext';
import { cellPageMentionClassName, CellPagePreview } from './CellMentionPreviews';
import { MentionPageIcon, pageMentionClassName } from './MentionLabel';
import { PageMentionPreview } from './PageMentionPreview';
import { PageReferenceError } from './PageReferenceError';
import { useMentionParent } from './useMentionParent';
import { usePageReferenceMetadata } from './usePageReferenceMetadata';
import './style.css';

interface MentionDatabaseProps {
  databaseId?: string;
  databaseViewId?: string;
  rowId?: string;
  rowDocumentId?: string;
  title?: string;
}

function MentionDatabase({ databaseId, databaseViewId, rowId, rowDocumentId, title }: MentionDatabaseProps) {
  const cell = useContext(CellMentionContext);
  const {
    navigateToView, loadViewMeta, getViewIdFromDatabaseId, variant, workspaceId, loadTrashViews, eventEmitter,
  } = useEditorContext();
  const { t } = useTranslation();
  // Keyed by the fallback inputs so a stale fetch result is never applied to
  // a different mention's ids.
  const fallbackKey = `${databaseId ?? ''}:${rowDocumentId ?? ''}`;
  const [fetchedView, setFetchedView] = useState<{ key: string; viewId?: string } | null>(null);
  const resolvedViewId =
    databaseViewId || (fetchedView && fetchedView.key === fallbackKey ? fetchedView.viewId : undefined);
  const databaseTarget = useVerificationTarget(resolvedViewId);
  const { view, error, loading, retry, accessFenced } = usePageReferenceMetadata({
    pageId: rowId || !loadViewMeta ? '' : resolvedViewId || '',
    loadViewMeta,
    eventEmitter,
    metadataOnly: true,
  });
  const parent = useMentionParent(view);
  // The stored title is a snapshot. Rows have their own name, independent of the tab.
  const page = parent.container ?? view;
  const content = page
    ? page.name?.trim() || t('menuAppHeader.defaultNewPageName')
    : accessFenced ? t('menuAppHeader.defaultNewPageName') : title || rowId || t('menuAppHeader.defaultNewPageName');
  const canNavigate = Boolean(resolvedViewId) && !accessFenced;

  useEffect(() => {
    if (databaseViewId || (!databaseId && !rowDocumentId)) return;

    let cancelled = false;

    const resolve = async () => {
      let viewId: string | undefined;

      if (databaseId && getViewIdFromDatabaseId) {
        try {
          viewId = (await getViewIdFromDatabaseId(databaseId)) ?? undefined;
        } catch {
          // fall through to the row-document fallback
        }
      }

      // Desktop-parity fallback: mentions written without a database view id
      // can still resolve through the materialized row-document view, whose
      // extra carries the source database_view_id.
      if (!viewId && rowDocumentId && workspaceId) {
        try {
          const view = await ViewService.get(workspaceId, rowDocumentId);

          viewId = getRowDocumentSourceFromView(view)?.database_view_id;
        } catch {
          // leave unresolved; the chip renders non-clickable
        }
      }

      if (!cancelled) {
        setFetchedView({ key: fallbackKey, viewId });
      }
    };

    void resolve();

    return () => {
      cancelled = true;
    };
  }, [databaseId, databaseViewId, fallbackKey, getViewIdFromDatabaseId, rowDocumentId, workspaceId]);

  const openView = useCallback(
    async (viewId: string) => {
      let targetViewId = viewId;

      // The view of a mention can be gone while its row is still in the database.
      if (rowId && loadViewMeta && getViewIdFromDatabaseId && variant !== UIVariant.Publish) {
        const lookup = { loadView: loadViewMeta, getViewIdFromDatabaseId };
        const view = await loadStoredRowView({ viewId, rowId, databaseId }, lookup).catch(() => null);

        if (view) targetViewId = view.view_id;
      }

      await navigateToView?.(targetViewId, rowId);
    },
    [databaseId, getViewIdFromDatabaseId, loadViewMeta, navigateToView, rowId, variant]
  );

  const handleClick = useCallback(
    (event: MouseEvent<HTMLSpanElement>) => {
      event.stopPropagation();
      if (!resolvedViewId || accessFenced) return;

      setTimeout(() => {
        void openView(resolvedViewId).catch(() => {
          notify.error(t('chat.openPagePreviewFailedToast'));
        });
      }, 0);
    },
    [accessFenced, openView, resolvedViewId, t]
  );

  if (error && resolvedViewId && !rowId) {
    return (
      <span
        className={cn(pageMentionClassName, 'mention-reference-status select-none')}
        contentEditable={false}
        data-mention-id={databaseId}
        onClick={(event) => event.stopPropagation()}
      >
        {cell && error !== 'load_failed' ? (
          <CellPagePreview pageId={resolvedViewId} view={null} name='' error={error} />
        ) : (
          <PageReferenceError
            key={`${resolvedViewId}:${error}`}
            pageId={resolvedViewId}
            error={error}
            accessFenced={accessFenced}
            loading={loading}
            retry={retry}
            loadTrashViews={loadTrashViews}
          />
        )}
      </span>
    );
  }

  if (cell && view && resolvedViewId && !rowId) {
    return (
      <PageMentionPreview key={resolvedViewId} view={view} parent={parent}>
        <span
          onClick={handleClick}
          className={cn(cellPageMentionClassName, 'text-text-primary')}
          contentEditable={false}
          data-mention-id={databaseId}
        >
          <CellPagePreview pageId={resolvedViewId} view={view} name={content} error={null} />
          <VerificationMark targetId={databaseTarget} workspaceId={workspaceId} />
        </span>
      </PageMentionPreview>
    );
  }

  const trigger = (
    <span
      onClick={handleClick}
      className={cn(
        'mention-inline select-none pr-1 underline',
        canNavigate ? 'cursor-pointer' : 'cursor-default',
        cell ? 'text-text-primary' : !rowId && 'mention-page-label'
      )}
      contentEditable={false}
      data-mention-id={rowId ?? databaseId}
      data-cell-copy-label={cell && !rowId ? content : undefined}
    >
      <span className={cn('mention-icon', cell && 'cell-reference-icon relative [&_svg]:text-icon-secondary')}>
        {view && !rowId ? (
          <MentionPageIcon view={view} linked={!view.icon?.value} documentLabel={!cell} />
        ) : (
          <RefPageIcon className={cn('size-[1.25em]', cell ? 'cell-reference-icon text-icon-secondary' : 'text-text-primary')} />
        )}
      </span>
      <span className={cn('mention-content max-w-[330px] truncate', !cell && 'opacity-80')}>{content}</span>
      <VerificationMark targetId={rowId || databaseTarget} workspaceId={workspaceId} />
    </span>
  );

  if (rowId || !resolvedViewId) return trigger;

  return (
    <PageMentionPreview key={resolvedViewId} view={view} parent={parent}>
      {trigger}
    </PageMentionPreview>
  );
}

export default MentionDatabase;
