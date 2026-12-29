import { useEffect } from 'react';

import { AUTOMATION_ATTRIBUTION, normalizeAttributionUid } from '@/application/database-yjs/attribution';
import { CellProps, Cell as CellType } from '@/application/database-yjs/cell.type';
import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { useFieldType, useRowDataSelector } from '@/application/database-yjs/selector';
import { UIVariant, YjsDatabaseKey } from '@/application/types';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

import { useMentionableUsersWithAutoFetch } from '../person/useMentionableUsers';

export function AttributionCell({ fieldId, onTextChange, rowId, style, wrap }: CellProps<CellType>) {
  const fieldType = useFieldType(fieldId);
  const { row } = useRowDataSelector(rowId);
  const attribute = fieldType === FieldType.CreatedBy ? YjsDatabaseKey.created_by : YjsDatabaseKey.last_edited_by;
  const uid = normalizeAttributionUid(row?.get(attribute));
  const automation = uid === AUTOMATION_ATTRIBUTION.uid ? AUTOMATION_ATTRIBUTION : undefined;
  const { usersByUid } = useMentionableUsersWithAutoFetch(uid !== null && !automation, uid);
  const user = automation ?? (uid === null ? undefined : usersByUid.get(uid));
  // A published page has no member list: a stand-in for the name would stay there for good.
  const isPublished = useDatabaseContextOptional()?.variant === UIVariant.Publish;
  const displayName = user?.name || user?.email || (uid === null || isPublished ? '' : `User ${uid}`);

  useEffect(() => {
    onTextChange?.(displayName);
  }, [displayName, onTextChange]);

  if (!displayName) return null;

  return (
    <div
      className={cn(
        'flex w-full select-text items-center gap-1',
        wrap ? 'flex-wrap overflow-x-hidden' : 'h-full flex-nowrap overflow-hidden'
      )}
      data-testid={`attribution-cell-${rowId}-${fieldId}`}
      style={style}
    >
      <Avatar className='h-5 w-5 shrink-0'>
        <AvatarImage src={user?.avatar_url || undefined} alt={displayName} />
        <AvatarFallback className='text-xs'>{displayName}</AvatarFallback>
      </Avatar>
      <span className='attribution-name truncate text-sm'>{displayName}</span>
    </div>
  );
}
