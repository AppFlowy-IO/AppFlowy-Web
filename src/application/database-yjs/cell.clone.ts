import dayjs from 'dayjs';
import * as Y from 'yjs';

import { getStoredCellFieldType, isTextWrittenCell, setCellStoredType } from '@/application/database-yjs/cell.field-type';
import { FieldType } from '@/application/database-yjs/database.type';
import { readCellData } from '@/application/database-yjs/fields/select-option/multi-select';
import { YDatabaseCell, YjsDatabaseKey } from '@/application/types';

/**
 * Clone raw cell data without changing the format that cell.field_type describes.
 *
 * Every shared Yjs value is deep-copied: an integrated type cannot be
 * inserted again. A Text-written cell (rich text spec section 0) keeps its
 * stored type identities, so the copy stays Text-written exactly when the
 * original is, and its `rich_text` is copied byte for byte (R47).
 */
export function cloneDatabaseCell(fieldType: FieldType, referenceCell?: YDatabaseCell): YDatabaseCell {
  const cell = new Y.Map() as YDatabaseCell;

  referenceCell?.forEach((value, key) => {
    if (key === '_ms_base' || key === '_ms_data') return;
    let newValue = value;

    if (
      (key === YjsDatabaseKey.field_type || key === YjsDatabaseKey.source_field_type) &&
      (typeof value === 'bigint' || (typeof value === 'string' && /^-?[0-9]+$/.test(value))) &&
      Number.isSafeInteger(Number(value))
    ) {
      // Desktop's i64 and older Web strings must remain integer type IDs on the wire.
      newValue = Number(value);
    } else if (typeof value === 'bigint') {
      newValue = value.toString();
    } else if (value instanceof Y.AbstractType) {
      newValue = value.clone();
    }

    cell.set(key, newValue);
  });

  // A clone has its own row or field id. Snapshot the effective selection,
  // leaving the source row's per-option edits behind.
  if (referenceCell && getStoredCellFieldType(referenceCell) === FieldType.MultiSelect) {
    const projected = readCellData(referenceCell);

    if (typeof projected === 'string') cell.set(YjsDatabaseKey.data, projected);
  }

  if (!referenceCell) {
    setCellStoredType(cell, fieldType);
  } else if (!isTextWrittenCell(referenceCell)) {
    setCellStoredType(cell, getStoredCellFieldType(referenceCell, fieldType));
  }

  cell.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
  cell.set(YjsDatabaseKey.created_at, String(dayjs().unix()));

  return cell;
}
