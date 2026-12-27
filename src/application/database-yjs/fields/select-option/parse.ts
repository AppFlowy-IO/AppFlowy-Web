import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';

import { getTypeOptions } from '../type_option';

import { readChoices } from './choices';

export function parseSelectOptionTypeOptions(field: YDatabaseField, fieldType?: FieldType) {
  const entry = getTypeOptions(field, fieldType);
  const content = entry?.get(YjsDatabaseKey.content);

  if (!entry || !content)
    return {
      options: [],
    };

  try {
    return readChoices(entry, content);
  } catch (e) {
    return {
      options: [],
    };
  }
}

export function parseSelectOptionCellData(field: YDatabaseField, data: string) {
  const typeOption = parseSelectOptionTypeOptions(field);
  const selectedIds = typeof data === 'string' ? data.split(',') : [];

  return selectedIds
    .map((id) => {
      const option = typeOption?.options?.find((option) => option?.id === id);

      return option?.name ?? '';
    })
    .join(', ');
}
