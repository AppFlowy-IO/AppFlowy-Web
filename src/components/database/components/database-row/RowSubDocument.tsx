import { memo, useState } from 'react';

import { useDatabaseContext, useRowMetaSelector } from '@/application/database-yjs';
import { UIVariant } from '@/application/types';
import { PublishRowSubDocument } from '@/components/publish/PublishRowSubDocument';

import { DatabaseRowSubDocument } from './DatabaseRowSubDocument';

import type { EditorContentPadding } from '@/components/editor/EditorContext';
import type { RegisterPendingRowDocumentMetaFlush } from './DatabaseRowSubDocument';

interface RowSubDocumentProps {
  rowId: string;
  contentPadding?: EditorContentPadding;
  onRegisterPendingMetaFlush?: RegisterPendingRowDocumentMetaFlush;
}

/**
 * Authenticated readers can sync an authored body even if the view is read-only.
 * Public snapshots and empty read-only rows use the static reader. Once mounted,
 * keep the live editor for that row through temporary access or metadata changes.
 */
export const RowSubDocument = memo(({ rowId, contentPadding, onRegisterPendingMetaFlush }: RowSubDocumentProps) => {
  const context = useDatabaseContext();
  const meta = useRowMetaSelector(rowId);
  const canReadLiveBody =
    context.variant !== UIVariant.Publish && Boolean(context.bindViewSync) && meta?.isEmptyDocument === false;
  const showLiveDocument = context.readOnly === false || canReadLiveBody;
  const [liveRowId, setLiveRowId] = useState<string | null>(showLiveDocument ? rowId : null);

  if (showLiveDocument && liveRowId !== rowId) {
    setLiveRowId(rowId);
  }

  if (!showLiveDocument && liveRowId !== rowId) {
    return <PublishRowSubDocument rowId={rowId} contentPadding={contentPadding} />;
  }

  return (
    <DatabaseRowSubDocument
      rowId={rowId}
      contentPadding={contentPadding}
      onRegisterPendingMetaFlush={onRegisterPendingMetaFlush}
    />
  );
});

RowSubDocument.displayName = 'RowSubDocument';

export default RowSubDocument;
