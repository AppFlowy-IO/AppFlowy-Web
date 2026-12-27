import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AUTOMATION_ATTRIBUTION } from '@/application/database-yjs/attribution';
import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { parseRollupPersonIds } from '@/application/database-yjs/fields/rollup/person';
import { UIVariant } from '@/application/types';
import { getPersonIndex } from '@/components/database/components/cell/person/personIndex';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

// Shared storage contract with PersonCell and the cloud form-submission handler.
const ANONYMOUS_RESPONDENT_ID = '00000000-0000-0000-0000-000000000000';

export function RollupPersonList({ value, type }: { value: string; type: FieldType }) {
  const { t } = useTranslation();
  // A published page has no member list: an id would stay in the place of the name for good.
  const isPublished = useDatabaseContextOptional()?.variant === UIVariant.Publish;
  const ids = useMemo(() => parseRollupPersonIds(value), [value]);
  const isAttribution = type === FieldType.CreatedBy || type === FieldType.LastEditedBy;
  const shouldFetch = ids.some((id) =>
    isAttribution ? id !== AUTOMATION_ATTRIBUTION.uid : id !== ANONYMOUS_RESPONDENT_ID
  );
  const { users, usersByUid } = useMentionableUsersWithAutoFetch(shouldFetch);
  const byId = isAttribution ? usersByUid : getPersonIndex(users);

  return (
    <>
      {ids.map((id, index) => {
        const isAnonymous = type === FieldType.Person && id === ANONYMOUS_RESPONDENT_ID;
        const user = isAttribution && id === AUTOMATION_ATTRIBUTION.uid ? AUTOMATION_ATTRIBUTION : byId.get(id);
        const label = isAnonymous ? t('signIn.anonymous') : user?.name || user?.email || (isPublished ? '' : id);

        if (!label) return null;

        return (
          <span
            key={`${id}-${index}`}
            data-testid='rollup-person-item'
            className='flex min-w-0 max-w-[160px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-fill-secondary px-1'
          >
            {user || isAnonymous ? (
              <Avatar className='h-5 w-5 shrink-0'>
                <AvatarImage src={isAnonymous ? undefined : user?.avatar_url || undefined} alt={label} />
                <AvatarFallback className='text-xs' name={label}>
                  {isAnonymous ? '·' : label.charAt(0)}
                </AvatarFallback>
              </Avatar>
            ) : null}
            <span className='rollup-person-name truncate text-sm'>{label}</span>
          </span>
        );
      })}
    </>
  );
}
