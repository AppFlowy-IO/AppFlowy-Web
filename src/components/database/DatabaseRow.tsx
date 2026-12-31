import { Suspense, useCallback, useContext, useRef } from 'react';

import { useReadOnly } from '@/application/database-yjs';
import { AppendBreadcrumb } from '@/application/types';
import { EditorSkeleton } from '@/components/_shared/skeleton/EditorSkeleton';
import TableSkeleton from '@/components/_shared/skeleton/TableSkeleton';
import { usePreloadRichTextCellEditor } from '@/components/database/components/cell/text/rich-text/load';
import { DatabaseRowProperties, RowSubDocument } from '@/components/database/components/database-row';
import { RowCommentList } from '@/components/database/components/database-row/comment';
import DatabaseRowHeader from '@/components/database/components/header/DatabaseRowHeader';
import { DatabaseHistoryScope } from '@/components/database/DatabaseHistoryScope';
import { FeedMembersProvider } from '@/components/database/feed/FeedMembersContext';
import { FeedRowReactions } from '@/components/database/feed/FeedRowReactions';
import { RowPeekLoading, RowSidePeekContext } from '@/components/database/row-peek/RowPeekLoading';
import { useRowPeekNavigationGuard } from '@/components/database/row-peek/RowPeekNavigation';
import { cn } from '@/lib/utils';

import { Separator } from '../ui/separator';

import type { CSSProperties, ReactNode } from 'react';

export function DatabaseRow({
  appendBreadcrumb,
  rowId,
  compact = false,
  leadingProperty,
}: {
  rowId: string;
  appendBreadcrumb?: AppendBreadcrumb;
  compact?: boolean;
  leadingProperty?: ReactNode;
}) {
  const readOnly = useReadOnly();
  const side = useContext(RowSidePeekContext);
  const flushDocumentMeta = useRef<(() => void) | null>(null);
  const registerMetaFlush = useCallback((flush: (() => void) | null) => {
    flushDocumentMeta.current = flush;
  }, []);

  useRowPeekNavigationGuard(() => {
    flushDocumentMeta.current?.();
    return true;
  });

  // The title and Text properties are editable at once; this warms their
  // menus (toolbar, mentions, links).
  usePreloadRichTextCellEditor(!readOnly);

  return (
    <DatabaseHistoryScope
      className={'flex w-full justify-center'}
      rowId={rowId}
      style={{ '--row-page-inset': compact ? '44px' : undefined } as CSSProperties}
    >
      <div className={cn('row-page-content relative flex w-[952px] min-w-0 max-w-full flex-col gap-4')}>
        <DatabaseRowHeader appendBreadcrumb={appendBreadcrumb} rowId={rowId} />

        <div className={'row-page-body flex w-full flex-1 flex-col gap-4'}>
          <Suspense fallback={side ? null : <TableSkeleton columns={2} rows={4} />}>
            <DatabaseRowProperties rowId={rowId} leadingProperty={leadingProperty} />
          </Suspense>
          <div className={'row-properties-divider px-[var(--row-page-inset,96px)] max-sm:px-6'}>
            <Separator />
          </div>

          <Suspense
            fallback={
              side ? null : <div className={'px-24 py-4 text-center text-sm text-text-tertiary max-sm:px-6'}>...</div>
            }
          >
            <div className={'row-comments px-[var(--row-page-inset,96px)] max-sm:px-6'}>
              <FeedMembersProvider>
                <FeedRowReactions rowId={rowId} testIdPrefix='detail' showAddReaction={false} />
              </FeedMembersProvider>
              <RowCommentList rowId={rowId} />
            </div>
          </Suspense>

          <div className={'row-document-divider px-[var(--row-page-inset,96px)] max-sm:px-6'}>
            <Separator />
          </div>

          <Suspense fallback={<RowPeekLoading fallback={<EditorSkeleton />} />}>
            <div className={cn('min-h-[300px]', !readOnly && 'row-document-editable')}>
              <RowSubDocument rowId={rowId} onRegisterPendingMetaFlush={registerMetaFlush} />
            </div>
          </Suspense>
        </div>
      </div>
    </DatabaseHistoryScope>
  );
}

export default DatabaseRow;
