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
import { formulaScope, relationPath } from '@/application/database-yjs/fields/formula/values';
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
  /** Null for a page that is left out, undefined for one that is still on its way. */
  rows: Map<string, YDatabaseRow | null | undefined>;
}

interface PageInputs extends RelatedRowLoaders {
  /** Gets a related database from somebody who opened it already. By default it is loaded. */
  openDatabase?: (databaseId: string) => YDoc | null | Promise<YDoc | null>;
  /** Whether a document without content is still waited for. By default it always is. */
  awaits?: (doc: YDoc) => boolean;
  observe?: (doc: YDoc) => void;
  observeRow?: (doc: YDoc, schema: FormulaFieldSchema[], names: ReadonlySet<string> | undefined) => void;
  onSchemasReady?: (getRelatedSchema: NonNullable<ReadFieldValueContext['getRelatedSchema']>) => void;
  isRowDenied?: (databaseId: string, rowId: string) => boolean;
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
  const {
    signal,
    openDatabase,
    awaits,
    observe,
    observeRow,
    onSchemasReady,
    requireLoadedSources: strict,
    computeRollup,
    usesClock,
    usesPeople,
    ...loaders
  } = inputs;
  const targets = new Map<string, Target | undefined>();
  const rollups = new Map<YDatabaseRow, Map<string, RollupCellValue>>();
  const loadDatabase = async (id: string) => {
    const viewId = await loaders.getViewIdFromDatabaseId?.(id);

    return viewId
      ? loaders.loadView?.(viewId, false, false, { databaseId: id, databaseMetadataOnly: true, signal })
      : null;
  };

  const loadTarget = async (id: string) => {
    throwIfAborted(signal);
    const doc = await (openDatabase ?? loadDatabase)(id);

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
      if (doc && !database) awaits?.(doc);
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
  const paths = new Map<string, Set<string>>();
  const include = (index: Map<string, Set<string>>, key: string, names: Set<string>) => {
    const refs = index.get(key) ?? new Set<string>();

    names.forEach((name) => refs.add(name));
    index.set(key, refs);
  };

  // Resolving one schema can give a nested current.prop() its receiver type.
  for (let depth = 0; depth <= FORMULA_MAX_DEPTH; depth++) {
    for (const { expression, schema, ownerId } of references.pages ?? []) {
      const compiled = compileFormula(expression, schema, ownerId, undefined, { getRelatedSchema });

      compiled.relatedAccesses?.forEach((names, id) => include(accesses, id, names));
      compiled.relatedPaths?.forEach((names, path) => include(paths, path, names));
    }

    const missing = [...accesses.keys()].filter((id) => !targets.has(id));

    if (!missing.length) break;
    await Promise.all(missing.map(loadTarget));
  }

  throwIfAborted(signal);
  onSchemasReady?.(getRelatedSchema);

  // Only follow properties reached on this path. In a self-relation the
  // immediate children and their children share a schema, but different reads.
  const planFor = (id: string, target: Target, path: string) => {
    const relations = new Map<string, FormulaFieldSchema[]>();
    const computed = new Map<string, FormulaFieldSchema>();

    for (const name of paths.get(path) ?? []) {
      const entry = resolveFormulaField(target.schema, name);

      if (!entry) continue;
      if (entry.type === FieldType.Relation) {
        const fields = relations.get(path) ?? [];

        fields.push(entry);
        relations.set(path, fields);
      }

      if (entry.type === FieldType.Rollup) computed.set(entry.id, entry);
      if ([FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(entry.type)) usesPeople?.();
      if (entry.type === FieldType.Formula) {
        const nested = collectFormulaExternalReferences(entry.field, target.schema);

        if (nested.people) usesPeople?.();
        if (nested.clock) usesClock?.();
        if (nested.relations.length) relations.set(formulaScope(id, entry.id), nested.relations);
        nested.rollups.forEach((field) => computed.set(field.id, field));
      }
    }

    return { relations, computed: [...computed.values()] };
  };

  // Combine repeated links across rows, preserving each distinct traversal.
  const missingRows = new Map<string, Map<string, Set<string>>>();
  const enqueue = (relations: FormulaFieldSchema[], sources: YDatabaseRow[], parent = '') => {
    for (const entry of relations) {
      const id = parseRelationTypeOption(entry.field).database_id;

      if (!id) continue;
      const path = relationPath(parent, entry.id);
      const ids = missingRows.get(id) ?? new Map<string, Set<string>>();

      for (const source of sources) {
        for (const rowId of getRelationRowIdsFromCell(source.get(K.cells)?.get(entry.id))) {
          if (loaders.isRowDenied?.(id, rowId)) continue;
          const rowPaths = ids.get(rowId) ?? new Set<string>();

          rowPaths.add(path);
          ids.set(rowId, rowPaths);
        }
      }

      if (ids.size) missingRows.set(id, ids);
    }
  };

  const loadRow = async (id: string, target: Target, rowId: string) => {
    if (target.rows.has(rowId)) return target.rows.get(rowId);
    const doc = await loaders.createRow?.(getRowKey(target.doc.guid, rowId));

    throwIfAborted(signal);
    if (doc && observeRow) observeRow(doc, target.schema, accesses.get(id));
    else if (doc) observe?.(doc);
    if (doc && strict) await waitForDatabaseRowHydration(doc);
    const row = doc?.getMap(E.data_section).get(E.database_row) as YDatabaseRow | undefined;
    const databaseId = row?.get(K.database_id);

    if (!row || (row.get(K.id) && row.get(K.id) !== rowId) || (databaseId && databaseId !== id)) {
      if (strict) throw new Error(`Related row ${rowId} could not be loaded for formula conversion`);
      target.rows.set(rowId, doc && !row && awaits?.(doc) === false ? null : undefined);
      return;
    }

    target.rows.set(rowId, row);
    return row;
  };

  const traversed = new Map<YDatabaseRow, Set<string>>();

  enqueue(references.relations, rows);
  for (let depth = 0; missingRows.size && depth < FORMULA_MAX_DEPTH; depth++) {
    const queue: Array<() => Promise<void>> = [];
    const batch = [...missingRows];

    missingRows.clear();
    await Promise.all(batch.filter(([id]) => !targets.has(id)).map(([id]) => loadTarget(id)));
    for (const [id, ids] of batch) {
      const target = targets.get(id);

      if (!target?.membership) continue;
      if (strict && !target.primary && !accesses.has(id)) {
        throw new Error(`Related database ${id} title property could not be loaded for formula conversion`);
      }

      const plans = new Map<string, ReturnType<typeof planFor>>();

      for (const [rowId, rowPaths] of ids) {
        if (!target.membership.has(rowId)) continue;
        queue.push(async () => {
          throwIfAborted(signal);
          const row = await loadRow(id, target, rowId);

          if (!row) return;
          const seen = traversed.get(row) ?? new Set<string>();

          traversed.set(row, seen);
          const computed = new Map<string, FormulaFieldSchema>();

          for (const path of rowPaths) {
            if (seen.has(path) || !paths.has(path)) continue;
            seen.add(path);
            const plan = plans.get(path) ?? planFor(id, target, path);

            plans.set(path, plan);
            plan.relations.forEach((fields, scope) => enqueue(fields, [row], scope));
            plan.computed.forEach((field) => computed.set(field.id, field));
          }

          if (!computed.size) return;
          const values = rollups.get(row) ?? new Map<string, RollupCellValue>();

          rollups.set(row, values);
          await Promise.all(
            [...computed.values()].map(async (entry) => {
              if (values.has(entry.id)) return;
              const value = await computeRollup({
                ...loaders,
                baseDoc: target.doc,
                database: target.database,
                row,
                rowId,
                fieldId: entry.id,
                rollupField: entry.field,
              });

              values.set(entry.id, value);
            })
          );
        });
      }
    }

    // Bound row loads across all independent databases in the same hop.
    const worker = async () => {
      while (queue.length) await queue.pop()!();
    };

    await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
  }

  const getRelatedRow = (id: string, rowId: string) => {
    const target = targets.get(id);

    if (loaders.isRowDenied?.(id, rowId) || (target?.membership && !target.membership.has(rowId))) return null;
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
