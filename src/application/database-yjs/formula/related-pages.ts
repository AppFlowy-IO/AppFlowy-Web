import { waitForDatabaseHydration } from '@/application/database-yjs/database.hydration';
import { FieldType } from '@/application/database-yjs/database.type';
import { decodeCellToText } from '@/application/database-yjs/decode';
import {
  collectFormulaExternalReferences,
  compileFormula,
  FORMULA_MAX_DEPTH,
  FormulaExternalReferences,
  FormulaFieldSchema,
  readFormulaSchema,
  ReadFieldValueContext,
  resolveFormulaField,
} from '@/application/database-yjs/fields/formula';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { readRelationMembership } from '@/application/database-yjs/relation/cache';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import type { RollupCellValue, RollupComputeContext } from '@/application/database-yjs/rollup/cache';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { YDatabase, YDatabaseRow, YDoc, YjsDatabaseKey as K, YjsEditorKey as E } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';

import type { RelatedRowLoaders } from './read-context';

interface Target {
  doc: YDoc;
  database: YDatabase;
  schema: FormulaFieldSchema[];
  membership: ReadonlySet<string> | null;
  primary?: FormulaFieldSchema;
  rows: Map<string, YDatabaseRow>;
}

interface PageInputs extends RelatedRowLoaders {
  observe?: (doc: YDoc) => void;
  signal?: AbortSignal;
  /** Permanent conversions cannot commit a partial result. */
  requireLoadedSources?: boolean;
  computeRollup: (context: RollupComputeContext) => Promise<RollupCellValue>;
  usesPeople?: () => void;
  usesClock?: () => void;
}

/** A permanent conversion must not mistake unhydrated row orders for live membership. */
function waitForRelationMembership(doc: YDoc): Promise<ReadonlySet<string>> {
  const existing = readRelationMembership(doc);

  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      doc.off('update', changed);
      clearTimeout(timer);
    };

    const changed = () => {
      const ids = readRelationMembership(doc);

      if (!ids) return;
      cleanup();
      resolve(ids);
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Related database row membership could not be loaded for formula conversion'));
    }, 3000);

    doc.on('update', changed);
  });
}

/**
 * Resolve a synchronous evaluation snapshot. Load schemas even for empty relations
 * (the editor must validate them), then follow only the linked rows and properties
 * reached by the expression. Live readers observe shells before inspecting them,
 * so late hydration can complete a pending result without a timeout.
 */
export async function resolveFormulaPages(
  references: FormulaExternalReferences,
  rows: YDatabaseRow[],
  inputs: PageInputs
): Promise<ReadFieldValueContext> {
  const { signal, observe, requireLoadedSources: strict, computeRollup, usesClock, usesPeople, ...loaders } = inputs;
  const targets = new Map<string, Target | undefined>();
  const rollups = new Map<YDatabaseRow, Map<string, RollupCellValue>>();
  const loadTarget = async (id: string) => {
    throwIfAborted(signal);
    const viewId = await loaders.getViewIdFromDatabaseId?.(id);
    const doc = viewId
      ? await loaders.loadView?.(viewId, false, false, { databaseId: id, databaseMetadataOnly: true })
      : null;

    throwIfAborted(signal);
    targets.set(id, undefined);
    if (doc) observe?.(doc);
    const database =
      doc &&
      (strict
        ? await waitForDatabaseHydration(doc)
        : (doc.getMap(E.data_section).get(E.database) as YDatabase | undefined));
    const fields = database?.get(K.fields);

    if (!doc || !database || !fields || (database.get(K.id) && database.get(K.id) !== id)) {
      if (strict) throw new Error(`Related database ${id} could not be loaded for formula conversion`);
      return;
    }

    const schema = readFormulaSchema(fields);

    targets.set(id, {
      doc,
      database,
      schema,
      membership: strict ? await waitForRelationMembership(doc) : readRelationMembership(doc),
      primary: schema.find(({ field }) => field.get(K.is_primary)),
      rows: new Map(),
    });
  };

  const getRelatedSchema = (id: string) => targets.get(id)?.schema;
  const accesses = new Map<string, Set<string>>();

  // Resolving one schema can give a nested current.prop() its receiver type.
  for (let depth = 0; depth <= FORMULA_MAX_DEPTH; depth++) {
    for (const { expression, schema, ownerId } of references.pages ?? []) {
      const compiled = compileFormula(expression, schema, ownerId, undefined, { getRelatedSchema });

      compiled.relatedAccesses?.forEach((names, id) => {
        const refs = accesses.get(id) ?? new Set<string>();

        names.forEach((name) => refs.add(name));
        accesses.set(id, refs);
      });
    }

    const missing = [...accesses.keys()].filter((id) => !targets.has(id));

    if (!missing.length) break;
    await Promise.all(missing.map(loadTarget));
  }

  // Combine repeated links across rows. Each database/row pair is loaded once,
  // including when a relation points back to a database already visited.
  const missingRows = new Map<string, Set<string>>();
  const enqueue = (relations: FormulaFieldSchema[], sources: YDatabaseRow[]) => {
    for (const entry of relations) {
      const id = parseRelationTypeOption(entry.field).database_id;

      if (!id) continue;
      const ids = missingRows.get(id) ?? new Set<string>();

      for (const source of sources) {
        for (const rowId of getRelationRowIdsFromCell(source.get(K.cells)?.get(entry.id))) {
          if (!targets.get(id)?.rows.has(rowId)) ids.add(rowId);
        }
      }

      if (ids.size) missingRows.set(id, ids);
    }
  };

  enqueue(references.relations, rows);
  for (let depth = 0; missingRows.size && depth < FORMULA_MAX_DEPTH; depth++) {
    const batch = [...missingRows];

    missingRows.clear();
    for (const [id, ids] of batch) {
      if (!targets.has(id)) await loadTarget(id);
      const target = targets.get(id);

      if (!target?.membership) continue;
      if (strict && !target.primary && !accesses.has(id)) {
        throw new Error(`Related database ${id} title property could not be loaded for formula conversion`);
      }

      const relations = new Map<string, FormulaFieldSchema>();
      const computed = new Map<string, FormulaFieldSchema>();

      for (const name of accesses.get(id) ?? []) {
        const entry = resolveFormulaField(target.schema, name);

        if (!entry) continue;
        if (entry.type === FieldType.Relation) relations.set(entry.id, entry);
        if (entry.type === FieldType.Rollup) computed.set(entry.id, entry);
        if ([FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(entry.type)) usesPeople?.();
        if (entry.type === FieldType.Formula) {
          const nested = collectFormulaExternalReferences(entry.field, target.schema);

          if (nested.people) usesPeople?.();
          if (nested.clock) usesClock?.();
          nested.relations.forEach((field) => relations.set(field.id, field));
          nested.rollups.forEach((field) => computed.set(field.id, field));
        }
      }

      const loaded: YDatabaseRow[] = [];
      const queue = [...ids].filter((rowId) => target.membership?.has(rowId) && !target.rows.has(rowId));
      const worker = async () => {
        while (queue.length) {
          throwIfAborted(signal);
          const rowId = queue.pop()!;
          const doc = await loaders.createRow?.(getRowKey(target.doc.guid, rowId));

          throwIfAborted(signal);
          if (doc) observe?.(doc);
          if (doc && strict) await waitForDatabaseRowHydration(doc);
          const row = doc?.getMap(E.data_section).get(E.database_row) as YDatabaseRow | undefined;

          const databaseId = row?.get(K.database_id);

          if (!row || (row.get(K.id) && row.get(K.id) !== rowId) || (databaseId && databaseId !== id)) {
            if (strict) throw new Error(`Related row ${rowId} could not be loaded for formula conversion`);
            continue;
          }

          target.rows.set(rowId, row);
          loaded.push(row);
          for (const entry of computed.values()) {
            const value = await computeRollup({
              ...loaders,
              baseDoc: target.doc,
              database: target.database,
              row,
              rowId,
              fieldId: entry.id,
              rollupField: entry.field,
            });
            const values = rollups.get(row) ?? new Map();

            values.set(entry.id, value);
            rollups.set(row, values);
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
      enqueue([...relations.values()], loaded);
    }
  }

  const getRelatedRow = (id: string, rowId: string) => {
    const target = targets.get(id);

    if (target?.membership && !target.membership.has(rowId)) return null;
    return target?.rows.get(rowId);
  };

  return {
    getRelatedSchema,
    getRelatedRow,
    getRelatedRollupValue: (id, rowId, fieldId) => {
      const row = getRelatedRow(id, rowId);

      return row ? rollups.get(row)?.get(fieldId) : undefined;
    },
    getRelatedRowTitle: (field, rowId) => {
      const id = parseRelationTypeOption(field).database_id;
      const row = getRelatedRow(id, rowId);
      const primary = targets.get(id)?.primary;
      const cell = primary && row?.get(K.cells)?.get(primary.id);

      if (!row) return row;
      return cell && primary ? decodeCellToText(cell, primary.field).trim() : '';
    },
  };
}
