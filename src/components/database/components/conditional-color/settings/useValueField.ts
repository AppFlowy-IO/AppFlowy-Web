import { useEffect, useReducer } from 'react';

import { useDatabaseFields } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { useDatabaseFieldsVersion } from '@/application/database-yjs/hooks/useDatabaseFieldsVersion';
import { resolvedRollupTarget, subscribeRollupTarget } from '@/application/database-yjs/rollup/filter';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';

/** A property of the view as it is now. Undefined if there is none with this id. */
export function useRuleField(fieldId: string | null): YDatabaseField | undefined {
  const fields = useDatabaseFields();

  // A property is the same object after a change.
  useDatabaseFieldsVersion();
  return fieldId === null ? undefined : fields?.get(fieldId);
}

/** The property that the values of `fieldId` come from: for a rollup, the one that it collects, or undefined until that is known. */
export function useValueField(fieldId: string | null): YDatabaseField | undefined {
  const field = useRuleField(fieldId);
  const [, onTarget] = useReducer((version: number) => version + 1, 0);

  useEffect(() => subscribeRollupTarget(field, onTarget), [field]);
  return Number(field?.get(YjsDatabaseKey.type)) === FieldType.Rollup ? resolvedRollupTarget(field) : field;
}
