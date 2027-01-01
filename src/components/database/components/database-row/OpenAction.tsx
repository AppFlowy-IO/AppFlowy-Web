import { useDatabaseContextOptional, useNavigateToRow } from '@/application/database-yjs';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';

import { RowPeekButton } from './RowPeekButton';

function OpenAction({ rowId }: { rowId: string }) {
  const navigateToRow = useNavigateToRow();
  const context = useDatabaseContextOptional();
  const layout = useRowPeekLayout();
  const side = layout?.canShow === true && !context?.openPageModalViewId;

  return <RowPeekButton side={side} onOpen={() => navigateToRow?.(rowId)} />;
}

export default OpenAction;
