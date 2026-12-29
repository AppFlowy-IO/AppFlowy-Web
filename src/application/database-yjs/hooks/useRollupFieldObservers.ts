import { debounce } from 'lodash-es';
import { useEffect, useState } from 'react';

import { hasRowConditionData } from '@/application/database-yjs/condition-value-cache';
import {
  useDatabase,
  useDatabaseContext,
  useDatabaseFields,
  useDatabaseView,
  useRowMap,
  useReadOnly,
} from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { parseRelationTypeOption, parseRollupTypeOption } from '@/application/database-yjs/fields';
import { collectFormulaExternalReferences, readFormulaSchema } from '@/application/database-yjs/fields/formula';
import { getEffectiveFiltersSnapshot } from '@/application/database-yjs/filter';
import type { FormulaRowSources } from '@/application/database-yjs/formula/useFormulaRelationTitles';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { observedSources } from '@/application/database-yjs/related-databases';
import { invalidateRelationCell } from '@/application/database-yjs/relation/cache';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import { useDatabaseDependencyRestoreRevision } from '@/application/database-yjs/restore-dependencies';
import { observeRollupCell } from '@/application/database-yjs/rollup/observe';
import { retainRollupSource } from '@/application/database-yjs/rollup/source-sync';
import { invalidateRollupCell } from '@/application/database-yjs/rollup/cache';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { subscribeSharedYjsDeep } from '@/application/database-yjs/shared-yjs-observer';
import { YDatabase, YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { rememberRollupTarget, migrateRollupFilters, resolvedRollupSourceType } from '../rollup/filter';

const NO_ROLLUP_FIELDS: readonly string[] = [];

interface RollupObserverOptions extends FormulaRowSources {
  /** Formula cells/previews can observe just their own row and dependencies. */
  rollupFieldIds?: readonly string[];
  observeConditions?: boolean;
}

/**
 * Hook that sets up observers for rollup fields used in sorts/filters.
 * When related row data changes, the rollup values need to be invalidated
 * and recalculated.
 *
 * @param onConditionsChange - Callback to trigger when rollup data changes
 * @param rollupWatchVersion - Version counter to trigger re-setup of observers
 */
export function useRollupFieldObservers(
  onConditionsChange: () => void,
  rollupWatchVersion: number,
  options: RollupObserverOptions = {}
) {
  const rowMap = useRowMap();
  const liveRows = options.rows ?? rowMap;
  const { getCachedRowDocs, subscribeToCachedRowDocChanges } = options;
  // Condition passes can publish a fresh array with identical row membership.
  // Rebuilding here would invalidate rollups, publish another pass, and repeat.
  const rowIdsKey = options.rowIds ? JSON.stringify(options.rowIds) : undefined;
  const additionalRollupFieldIds = options.rollupFieldIds ?? NO_ROLLUP_FIELDS;
  const observeConditions = options.observeConditions ?? true;
  const readOnly = useReadOnly();
  const fields = useDatabaseFields();
  const database = useDatabase();
  const view = useDatabaseView();
  const sorts = view?.get(YjsDatabaseKey.sorts);
  const filters = view?.get(YjsDatabaseKey.filters);
  const {
    dataSource,
    databaseDoc,
    loadView,
    createRow,
    getViewIdFromDatabaseId,
    workspaceId,
    bindViewSync,
    scheduleDeferredCleanup,
  } = useDatabaseContext();
  const history = dataSource?.type === 'history' || isDatabaseHistoryDocumentImmutable(databaseDoc);
  const [observerRevision, setObserverRevision] = useState(0);
  const restoreRevision = useDatabaseDependencyRestoreRevision(!history);

  useEffect(() => {
    if (history) return;
    if ((!liveRows && !getCachedRowDocs) || !fields || !database || !loadView || !createRow || !getViewIdFromDatabaseId)
      return;
    if (!observeConditions && additionalRollupFieldIds.length === 0) return;

    // Find relation and rollup fields used in sorts/filters.
    const relationFieldIds = new Set<string>();
    const rollupFieldIds = new Set(additionalRollupFieldIds);
    const schema = readFormulaSchema(fields);

    const addConditionField = (fieldId?: string) => {
      if (!fieldId) return;
      const field = fields.get(fieldId);

      if (field && Number(field.get(YjsDatabaseKey.type)) === FieldType.Relation) {
        relationFieldIds.add(fieldId);
      }

      if (field && Number(field.get(YjsDatabaseKey.type)) === FieldType.Rollup) {
        rollupFieldIds.add(fieldId);
      }

      if (field && Number(field.get(YjsDatabaseKey.type)) === FieldType.Formula) {
        const references = collectFormulaExternalReferences(field, schema);

        references.relations.forEach((entry) => relationFieldIds.add(entry.id));
        references.rollups.forEach((entry) => rollupFieldIds.add(entry.id));
      }
    };

    const visitFilter = (filter: ReturnType<typeof getEffectiveFiltersSnapshot>[number]) => {
      addConditionField(filter.fieldId);
      filter.children?.forEach(visitFilter);
    };

    if (observeConditions) {
      sorts?.forEach((sort) => addConditionField(sort.get(YjsDatabaseKey.field_id)));
      getEffectiveFiltersSnapshot(filters, fields).forEach(visitFilter);
    }

    if (relationFieldIds.size === 0 && rollupFieldIds.size === 0) return;

    let cancelled = false;
    const observerCleanups: Array<() => void> = [];
    const retainedMetadata = new Set<YDoc>();
    const report = (error: unknown) => {
      if (cancelled) return;
      console.error('[Database] failed to set up rollup condition observers', error);
    };

    const sources = observedSources({
      loadView,
      createRow,
      getViewIdFromDatabaseId,
      onError: report,
      onOpen: () => setObserverRevision((revision) => revision + 1),
    });
    const debouncedChange = debounce(onConditionsChange, 200);
    const selectedIds = rowIdsKey ? new Set<string>(JSON.parse(rowIdsKey)) : undefined;
    const cachedRows = getCachedRowDocs?.() ?? {};
    const sourceIds = new Set([...Object.keys(cachedRows), ...Object.keys(liveRows ?? {})]);
    const rows: Record<string, YDoc> = {};
    const rowSource = (rowId: string) => {
      const live = liveRows?.[rowId];
      const cached = cachedRows[rowId];

      return live && (hasRowConditionData(live) || !cached) ? live : cached;
    };

    sourceIds.forEach((rowId) => {
      if (selectedIds && !selectedIds.has(rowId)) return;
      const doc = rowSource(rowId);

      if (doc) rows[rowId] = doc;
    });
    const unsubscribeCached = subscribeToCachedRowDocChanges?.(({ added, removed }) => {
      if ([...Object.keys(added), ...Object.keys(removed)].some((id) => !selectedIds || selectedIds.has(id))) {
        setObserverRevision((revision) => revision + 1);
      }
    });

    if (unsubscribeCached) observerCleanups.push(unsubscribeCached);

    if (!observeConditions) {
      // A footer can be the only mounted consumer of a formula column. Keep
      // its rollup sources in step with edits to the owning rows as well.
      const relationIds = [...rollupFieldIds].flatMap((fieldId) => {
        const field = fields.get(fieldId);
        const relationId = field && parseRollupTypeOption(field)?.relation_field_id;

        return relationId ? [relationId] : [];
      });

      Object.keys(rows).forEach((rowId) => {
        const relationKey = () => {
          const row = rowSource(rowId)?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
            | YDatabaseRow
            | undefined;

          return JSON.stringify(
            relationIds.map((id) => getRelationRowIdsFromCell(row?.get(YjsDatabaseKey.cells)?.get(id)))
          );
        };

        let previousDoc = rowSource(rowId);
        let previousRelations = relationKey();
        const handleRowChange = () => {
          const nextDoc = rowSource(rowId);
          const nextRelations = relationKey();

          if (previousDoc === nextDoc && previousRelations === nextRelations) return;
          previousDoc = nextDoc;
          previousRelations = nextRelations;
          rollupFieldIds.forEach((fieldId) => invalidateRollupCell(`${rowId}:${fieldId}`));
          debouncedChange();
          setObserverRevision((revision) => revision + 1);
        };

        // A populated live doc replaces its detached seed after hydration.
        new Set([liveRows?.[rowId], cachedRows[rowId]]).forEach((doc) => {
          if (!doc) return;
          observerCleanups.push(subscribeSharedYjsDeep(doc.getMap(YjsEditorKey.data_section), handleRowChange));
        });
      });
    }

    const getRelatedDoc = async (databaseId: string) => {
      const doc = await sources.database(databaseId);

      if (cancelled) return null;
      if (doc && !retainedMetadata.has(doc)) {
        retainedMetadata.add(doc);
        observerCleanups.push(retainRollupSource({ bindViewSync, scheduleDeferredCleanup }, doc));
      }

      return doc;
    };

    /** Observes the pages that a relation leads to. False if its database is missing. */
    const observeRelation = async (relationFieldId: string) => {
      const relationField = fields.get(relationFieldId);
      const relationOption = relationField ? parseRelationTypeOption(relationField) : null;

      if (!relationOption?.database_id) return false;
      const relatedDoc = await getRelatedDoc(relationOption.database_id);

      if (cancelled || !relatedDoc) return false;
      const invalidateRelatedRelationValues = () => {
        Object.keys(rows).forEach((rowId) => {
          invalidateRelationCell(`${rowId}:${relationFieldId}`);
        });
        debouncedChange();
      };

      observerCleanups.push(
        subscribeSharedYjsDeep(relatedDoc.getMap(YjsEditorKey.data_section), invalidateRelatedRelationValues)
      );

      const observeRelatedRow = async (rowId: string, relatedRowId: string) => {
        const relatedRowDoc = await sources.page(getRowKey(relatedDoc.guid, relatedRowId));

        if (cancelled || !relatedRowDoc) return;
        const handler = () => {
          invalidateRelationCell(`${rowId}:${relationFieldId}`);
          debouncedChange();
        };

        observerCleanups.push(subscribeSharedYjsDeep(relatedRowDoc.getMap(YjsEditorKey.data_section), handler));
      };

      await Promise.all(
        Object.entries(rows).flatMap(([rowId, rowDoc]) => {
          const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
            | YDatabaseRow
            | undefined;
          const relationCell = row?.get(YjsDatabaseKey.cells)?.get(relationFieldId);

          return getRelationRowIdsFromCell(relationCell).map((relatedRowId) => observeRelatedRow(rowId, relatedRowId));
        })
      );
      return true;
    };

    /** Observes the pages that a rollup collects. False if their database is missing. */
    const observeRollup = async (rollupFieldId: string) => {
      const rollupField = fields.get(rollupFieldId);
      const rollupOption = rollupField ? parseRollupTypeOption(rollupField) : null;

      if (!rollupField || !rollupOption?.relation_field_id || !rollupOption.target_field_id) return false;
      const relationField = fields.get(rollupOption.relation_field_id);
      const relationOption = relationField ? parseRelationTypeOption(relationField) : null;

      if (!relationOption?.database_id) return false;

      const relatedDoc = await getRelatedDoc(relationOption.database_id);

      if (cancelled || !relatedDoc) return false;
      const docGuid = relatedDoc.guid;
      const invalidateRelatedRollupValues = () => {
        Object.keys(rows).forEach((rowId) => {
          invalidateRollupCell(`${rowId}:${rollupFieldId}`);
        });
        debouncedChange();
      };

      const targetFieldType = () =>
        Number(
          (relatedDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined)
            ?.get(YjsDatabaseKey.fields)
            ?.get(rollupOption.target_field_id)
            ?.get(YjsDatabaseKey.type)
        );

      if (targetFieldType() === FieldType.Formula) {
        for (const [rowId, rowDoc] of Object.entries(rows)) {
          const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
            | YDatabaseRow
            | undefined;

          if (!row) continue;
          observerCleanups.push(
            observeRollupCell(
              {
                baseDoc: database.doc as YDoc,
                database,
                rollupField,
                row,
                rowId,
                fieldId: rollupFieldId,
                loadView,
                createRow,
                getViewIdFromDatabaseId,
                workspaceId,
                bindViewSync,
                scheduleDeferredCleanup,
              },
              () => {
                const sourceType = resolvedRollupSourceType(rollupField);

                if (!readOnly && sourceType !== undefined) {
                  database.doc?.transact(() => migrateRollupFilters(database, rollupFieldId, sourceType));
                }

                debouncedChange();
              }
            )
          );
        }

        return true;
      }

      let observedTargetType = targetFieldType();
      const readTargetRelationOption = () => {
        const relatedDatabase = relatedDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as
          | YDatabase
          | undefined;
        const targetField = relatedDatabase?.get(YjsDatabaseKey.fields)?.get(rollupOption.target_field_id);

        if (targetField) {
          rememberRollupTarget(rollupField, targetField);
          if (!readOnly)
            database.doc?.transact(() =>
              migrateRollupFilters(database, rollupFieldId, Number(targetField.get(YjsDatabaseKey.type)))
            );
        }

        return targetField && Number(targetField.get(YjsDatabaseKey.type)) === FieldType.Relation
          ? parseRelationTypeOption(targetField)
          : null;
      };

      let observedTargetDatabaseId = readTargetRelationOption()?.database_id ?? '';
      const handleRelatedSchemaChange = () => {
        invalidateRelatedRollupValues();
        const nextTargetDatabaseId = readTargetRelationOption()?.database_id ?? '';

        if (nextTargetDatabaseId !== observedTargetDatabaseId || targetFieldType() !== observedTargetType) {
          observedTargetType = targetFieldType();
          observedTargetDatabaseId = nextTargetDatabaseId;
          setObserverRevision((revision) => revision + 1);
        }
      };

      // Metadata can hydrate after loadView resolves. Observe it before
      // discovering a Relation target so a target that appears in that gap
      // schedules a complete observer rebuild.
      observerCleanups.push(
        subscribeSharedYjsDeep(relatedDoc.getMap(YjsEditorKey.data_section), handleRelatedSchemaChange)
      );
      const targetRelationOption = readTargetRelationOption();
      const nestedRelatedDoc = targetRelationOption?.database_id
        ? await getRelatedDoc(targetRelationOption.database_id)
        : null;

      if (cancelled) return false;
      if (nestedRelatedDoc) {
        observerCleanups.push(
          subscribeSharedYjsDeep(nestedRelatedDoc.getMap(YjsEditorKey.data_section), invalidateRelatedRollupValues)
        );
      }

      const observeRelatedRow = async (rowId: string, relatedRowId: string) => {
        const relatedRowDoc = await sources.page(getRowKey(docGuid, relatedRowId));

        if (cancelled || !relatedRowDoc) return;
        const readNestedRowIds = () => {
          const relatedRow = relatedRowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
            | YDatabaseRow
            | undefined;
          const targetCell = relatedRow?.get(YjsDatabaseKey.cells)?.get(rollupOption.target_field_id);

          return getRelationRowIdsFromCell(targetCell);
        };

        let observedNestedRowIdsKey = readNestedRowIds().join(',');
        const handleRelatedRowChange = () => {
          invalidateRollupCell(`${rowId}:${rollupFieldId}`);
          debouncedChange();

          if (nestedRelatedDoc) {
            const nextNestedRowIdsKey = readNestedRowIds().join(',');

            if (nextNestedRowIdsKey !== observedNestedRowIdsKey) {
              observedNestedRowIdsKey = nextNestedRowIdsKey;
              setObserverRevision((revision) => revision + 1);
            }
          }
        };

        const handleNestedRowChange = () => {
          invalidateRollupCell(`${rowId}:${rollupFieldId}`);
          debouncedChange();
        };

        observerCleanups.push(
          subscribeSharedYjsDeep(relatedRowDoc.getMap(YjsEditorKey.data_section), handleRelatedRowChange)
        );

        if (!nestedRelatedDoc) return;
        await Promise.all(
          readNestedRowIds().map(async (nestedRowId) => {
            const nestedRowDoc = await sources.page(getRowKey(nestedRelatedDoc.guid, nestedRowId));

            if (cancelled || !nestedRowDoc) return;
            observerCleanups.push(
              subscribeSharedYjsDeep(nestedRowDoc.getMap(YjsEditorKey.data_section), handleNestedRowChange)
            );
          })
        );
      };

      await Promise.all(
        Object.entries(rows).flatMap(([rowId, rowDoc]) => {
          const row = rowDoc.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database_row) as
            | YDatabaseRow
            | undefined;
          const relationCell = row?.get(YjsDatabaseKey.cells)?.get(rollupOption.relation_field_id);

          return getRelationRowIdsFromCell(relationCell).map((relatedRowId) => observeRelatedRow(rowId, relatedRowId));
        })
      );
      return true;
    };

    let unfinished = relationFieldIds.size + rollupFieldIds.size;
    // A rollup read can start before the asynchronous observer discovery
    // above finishes. Re-read only after every discovered row is observed,
    // invalidating the earlier generation so an edit from that gap cannot be
    // committed as the current condition value. A field whose database is
    // missing does not hold up the others.
    const readAgainOnce = async (observing: Promise<boolean>, invalidate: (rowId: string) => void) => {
      const isObserved = await observing.catch(report);

      unfinished -= 1;
      if (cancelled || !isObserved) return;
      Object.keys(rows).forEach(invalidate);
      if (unfinished > 0) {
        debouncedChange();
        return;
      }

      debouncedChange.cancel();
      onConditionsChange();
    };

    relationFieldIds.forEach((fieldId) => {
      void readAgainOnce(observeRelation(fieldId), (rowId) => invalidateRelationCell(`${rowId}:${fieldId}`));
    });
    rollupFieldIds.forEach((fieldId) => {
      void readAgainOnce(observeRollup(fieldId), (rowId) => invalidateRollupCell(`${rowId}:${fieldId}`));
    });

    return () => {
      cancelled = true;
      sources.close();
      debouncedChange.cancel();
      observerCleanups.forEach((cleanup) => cleanup());
    };
  }, [
    history,
    liveRows,
    rowIdsKey,
    getCachedRowDocs,
    subscribeToCachedRowDocChanges,
    fields,
    database,
    loadView,
    createRow,
    getViewIdFromDatabaseId,
    workspaceId,
    bindViewSync,
    scheduleDeferredCleanup,
    sorts,
    filters,
    onConditionsChange,
    rollupWatchVersion,
    observerRevision,
    restoreRevision,
    readOnly,
    additionalRollupFieldIds,
    observeConditions,
  ]);
}
