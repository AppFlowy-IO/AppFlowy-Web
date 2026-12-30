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
  const { navigateToView, loadViewMeta, getViewIdFromDatabaseId, variant, workspaceId } = useEditorContext();
  const { t } = useTranslation();
  // Keyed by the fallback inputs so a stale fetch result is never applied to
  // a different mention's ids.
  const fallbackKey = `${databaseId ?? ''}:${rowDocumentId ?? ''}`;
  const [fetchedView, setFetchedView] = useState<{ key: string; viewId?: string } | null>(null);
  const resolvedViewId =
    databaseViewId || (fetchedView && fetchedView.key === fallbackKey ? fetchedView.viewId : undefined);
  const content = title || rowId || databaseId || 'Database';
  const canNavigate = Boolean(resolvedViewId);
  const databaseTarget = useVerificationTarget(resolvedViewId);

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
      if (!resolvedViewId) return;

      setTimeout(() => {
        void openView(resolvedViewId).catch(() => {
          notify.error(t('chat.openPagePreviewFailedToast'));
        });
      }, 0);
    },
    [openView, resolvedViewId, t]
  );

  return (
    <span
      onClick={handleClick}
      className={cn(
        'mention-inline select-none pr-1 underline',
        canNavigate ? 'cursor-pointer' : 'cursor-default',
        cell && 'text-text-primary'
      )}
      contentEditable={false}
      data-mention-id={rowId ?? databaseId}
    >
      <span className={'mention-icon'}>
        <RefPageIcon
          className={cn('h-[1.25em] w-[1.25em]', cell ? 'cell-reference-icon text-icon-secondary' : 'text-text-primary')}
        />
      </span>
      <span className={cn('mention-content max-w-[330px] truncate', !cell && 'opacity-80')}>{content}</span>
      <VerificationMark targetId={rowId || databaseTarget} workspaceId={workspaceId} />
    </span>
  );
}

export default MentionDatabase;
