import { useDatabaseContext } from '@/application/database-yjs/context';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { getLastServerInfo } from '@/utils/server-info';

/** Whether the settings of the view have conditional color. Its rows can have colors either way. */
export function useOffersColorRules(): boolean {
  // The settings say themselves that they need a connection, so they stay while there is none.
  const { info = getLastServerInfo() } = useServerInfoState();
  const { databaseDoc, readOnly, dataSource, templateEditingRowId } = useDatabaseContext();

  if (info?.enable_conditional_colors !== true) return false;
  // The views of a row template do not have it.
  const isDraft = templateEditingRowId !== undefined || templatePreview(databaseDoc) !== undefined;

  return !readOnly && dataSource?.type !== 'history' && !isDraft;
}
