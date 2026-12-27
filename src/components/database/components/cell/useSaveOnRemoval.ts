import { useEffect, useRef, useState } from 'react';

import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { FieldId, YDatabase, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

/**
 * Saves the draft of an editor that disappears while it is open, for example because a filter hides its row. An input
 * that is removed reports no blur.
 *
 * `save` runs whenever the editor goes away, so it must do nothing without a draft. It does not run once the property
 * is deleted or has another type, because the draft is not a value for that.
 *
 * It does run when the page turns read-only, as in a text cell. Every notice about changed access makes it read-only
 * until the new access is known, and nothing else keeps the draft for that moment.
 */
export function useSaveOnRemoval(fieldId: FieldId, save: () => void) {
  const databaseDoc = useDatabaseContextOptional()?.databaseDoc;
  const readFieldType = () => {
    const database = databaseDoc?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;

    return Number(database?.get(YjsDatabaseKey.fields)?.get(fieldId)?.get(YjsDatabaseKey.type));
  };

  const [editedType] = useState(readFieldType);
  const onRemoval = useRef<() => void>();

  onRemoval.current = () => {
    if (Object.is(readFieldType(), editedType)) save();
  };

  useEffect(() => () => onRemoval.current?.(), []);
}
