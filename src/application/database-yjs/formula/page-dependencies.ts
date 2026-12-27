import { FieldType } from '@/application/database-yjs/database.type';
import {
  collectPropRefs,
  compileFormula,
  FormulaFieldSchema,
  parseFormulaTypeOption,
  resolveFormulaField,
} from '@/application/database-yjs/fields/formula';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { multiSelectChanged } from '@/application/database-yjs/fields/select-option/multi-select';
import type { YjsDeepEvents } from '@/application/database-yjs/shared-yjs-observer';
import { YjsDatabaseKey as K, YjsEditorKey as E } from '@/application/types';

const rowMetadata = new Map<FieldType, K>([
  [FieldType.CreatedTime, K.created_at],
  [FieldType.LastEditedTime, K.last_modified],
  [FieldType.CreatedBy, K.created_by],
  [FieldType.LastEditedBy, K.last_edited_by],
]);

/** Watch hydration and structural replacements even when no individual cell exists yet. */
export function rowChanges(cells: ReadonlySet<string>, metadata: ReadonlySet<string> = new Set()) {
  return (events: YjsDeepEvents) =>
    events.some((event) => {
      const [row, branch, field] = event.path;

      if (row === undefined) return event.changes.keys.has(E.database_row);
      if (row !== E.database_row) return false;
      if (branch === undefined) {
        // When several people add tags at the same time, some are only on the row.
        if (multiSelectChanged(event, cells)) return true;
        for (const key of event.changes.keys.keys()) {
          if (key === K.cells || key === K.id || key === K.database_id || metadata.has(key)) return true;
        }

        return false;
      }

      if (branch !== K.cells) return false;
      if (field !== undefined) return cells.has(String(field));
      for (const key of event.changes.keys.keys()) {
        if (cells.has(key)) return true;
      }

      return false;
    });
}

/** Resolve local dependencies once per related schema, including formula chains. */
export function linkedRowChanges(schema: FormulaFieldSchema[], names?: ReadonlySet<string>) {
  const cells = new Set<string>();
  const metadata = new Set<string>();
  const pending = new Set(names);
  const primary = schema.find(({ field }) => field.get(K.is_primary));

  // Pages can be compared or formatted using the title in the same expression.
  if (primary) pending.add(primary.id);
  for (const ref of pending) {
    const entry = resolveFormulaField(schema, ref);

    if (!entry || cells.has(entry.id)) continue;
    cells.add(entry.id);
    const key = rowMetadata.get(entry.type);

    if (key) metadata.add(key);
    if (entry.type === FieldType.Formula) {
      const { ast } = compileFormula(parseFormulaTypeOption(entry.field).formula, schema, entry.id);

      if (ast) collectPropRefs(ast).forEach((name) => pending.add(name));
    } else if (entry.type === FieldType.Rollup) {
      const relationId = parseRollupTypeOption(entry.field)?.relation_field_id;

      if (relationId) pending.add(relationId);
    }
  }

  return rowChanges(cells, metadata);
}
