import { ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { Text } from 'slate';

import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { useLastingViewId } from '@/application/database-yjs/lasting-view';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { useDatabaseMentionLocalRows } from '@/components/database/hooks/useDatabaseMentionLocalRows';
import { LeafContext } from '@/components/editor/components/leaf/leaf.hooks';
import { EditorContextProvider } from '@/components/editor/EditorContext';

import { setCachedPageName } from './page-name-cache';

/**
 * Gives a Text cell's Slate editor the editor context the document's leaf
 * renderers, mention panel and toolbar buttons read, built from the database
 * context the cell lives in (app or publish mode alike). An editable cell's
 * @ picker also gets the database's rows, which it matches by title
 * (MEN-WEB-15).
 */
export function RichTextCellContext({
  rowId,
  readOnly,
  children,
}: {
  rowId: string;
  readOnly: boolean;
  children: ReactNode;
}) {
  const context = useDatabaseContextOptional();
  const getMentionUser = useContext(AppOutlineContext)?.getMentionUser;
  const lastingViewId = useLastingViewId();
  const currentViewId = context?.activeViewId ?? context?.databasePageId ?? '';
  // The mentions, notifications and pages that an editable cell creates outlive a widget.
  const viewId = useMemo(
    () => (readOnly ? currentViewId : lastingViewId(currentViewId)),
    [currentViewId, lastingViewId, readOnly]
  );
  const workspaceId = context?.workspaceId ?? '';
  const onPageMentionNameResolved = useCallback(
    (pageId: string, name: string | undefined) => setCachedPageName(workspaceId, pageId, name),
    [workspaceId]
  );

  const mentionContext = useMemo(
    () => ({
      ...context?.mentionContext,
      view_id: viewId,
      database_view_id: context?.mentionContext?.database_view_id ?? viewId,
      row_id: rowId,
    }),
    [context?.mentionContext, rowId, viewId]
  );
  const mentionLocalRows = useDatabaseMentionLocalRows(context, mentionContext.database_view_id, !readOnly);

  const [linkOpen, setLinkOpen] = useState<Text | undefined>(undefined);
  const openLinkPopover = useCallback((text: Text) => setLinkOpen(text), []);
  const closeLinkPopover = useCallback(() => setLinkOpen(undefined), []);
  const leafContextValue = useMemo(
    () => ({ linkOpen, openLinkPopover, closeLinkPopover }),
    [linkOpen, openLinkPopover, closeLinkPopover]
  );

  return (
    <EditorContextProvider
      workspaceId={workspaceId}
      viewId={viewId}
      readOnly={readOnly}
      navigateToView={context?.navigateToView}
      loadViewMeta={context?.loadViewMeta}
      onPageMentionNameResolved={onPageMentionNameResolved}
      loadView={context?.loadView}
      openPageModal={context?.openPageModal}
      loadViews={context?.loadViews}
      addPage={context?.addPage}
      searchMentions={context?.searchMentions}
      mentionContext={mentionContext}
      mentionLocalRows={mentionLocalRows}
      enableReminderMentions={false}
      getMentionUser={getMentionUser}
      getSubscriptions={context?.getSubscriptions}
      eventEmitter={context?.eventEmitter}
      getViewIdFromDatabaseId={context?.getViewIdFromDatabaseId}
      variant={context?.variant}
    >
      <LeafContext.Provider value={leafContextValue}>{children}</LeafContext.Provider>
    </EditorContextProvider>
  );
}

export default RichTextCellContext;
