import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseContext } from '@/application/database-yjs';

import { formatCandidatePath, type RelationDatabaseCandidate } from './relationDatabaseCandidates';

export function useCurrentRelationCandidate(candidates: RelationDatabaseCandidate[]) {
  const { databaseDoc, databasePageId } = useDatabaseContext();

  return useMemo(
    () =>
      candidates.find(
        (entry) =>
          entry.databaseId === databaseDoc.guid ||
          entry.viewId === databasePageId ||
          entry.displayView.view_id === databasePageId
      ),
    [candidates, databaseDoc.guid, databasePageId]
  );
}

export function RelationDatabaseLabel({
  candidate,
  current,
}: {
  candidate: RelationDatabaseCandidate;
  current?: RelationDatabaseCandidate;
}) {
  const { t } = useTranslation();

  return (
    <span className='flex min-w-0 flex-1 flex-col'>
      <span className='flex items-center gap-2'>
        <span className='truncate'>{candidate.displayView.name || t('menuAppHeader.defaultNewPageName')}</span>
        {candidate.databaseId === current?.databaseId && (
          <span className='shrink-0 text-xs text-text-secondary'>{t('grid.relation.thisDatabase')}</span>
        )}
      </span>
      {candidate.path.length > 0 && (
        <span data-testid={`relation-database-path-${candidate.databaseId}`} className='truncate text-xs text-text-tertiary'>
          {formatCandidatePath(candidate.path)}
        </span>
      )}
    </span>
  );
}
