/**
 * Formula values that live outside the row document: member names, related
 * row titles and rollup results. Cells, the editor preview, filters, sorts,
 * footers and type conversion all read them through a
 * `ReadFieldValueContext` built here.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { AttributionNameLookup } from '@/application/database-yjs/attribution';
import { useDatabase, useDatabaseContext } from '@/application/database-yjs/context';
import {
  FormulaExternalReferences,
  formulaExternalReferencesKey,
  ReadFieldValueContext,
} from '@/application/database-yjs/fields/formula';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { useFormulaClock } from '@/application/database-yjs/formula/clock';
import { useDatabaseFieldsVersion } from '@/application/database-yjs/hooks/useDatabaseFieldsVersion';
import { useRollupFieldObservers } from '@/application/database-yjs/hooks/useRollupFieldObservers';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { RelatedLoaders } from '@/application/database-yjs/related-databases';
import {
  ensureRelationGroupLabel,
  readFormulaRelationTitle,
  relationTitleEmptySince,
  retainRelationGroupLabels,
  subscribeRelationGroupLabel,
} from '@/application/database-yjs/relation/cache';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import { readHistoricalRelationText } from '@/application/database-yjs/relation/history';
import {
  invalidateRollupCell,
  isRollupValueReady,
  readRollupCell,
  readRollupCellSync,
  RollupCellValue,
  subscribeRollupCell,
} from '@/application/database-yjs/rollup/cache';
import {
  MentionablePerson,
  UIVariant,
  YDatabase,
  YDatabaseField,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
} from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';

import { useFormulaPages } from './useFormulaPages';

export interface RelatedRowLoaders extends RelatedLoaders {
  /** Computed rollup targets resolve people in the owning workspace. */
  workspaceId?: string;
}

export interface MemberNames {
  getUserName: AttributionNameLookup;
  getPersonName: AttributionNameLookup;
}

/** Published pages have no member list, so a name that is missing there never arrives. */
const NO_MEMBER_NAMES: MemberNames = { getUserName: () => null, getPersonName: () => null };

/** Name lookups over a workspace member list (name, else email). */
export function memberNames(users: readonly MentionablePerson[], variant?: UIVariant): MemberNames {
  if (variant === UIVariant.Publish) return NO_MEMBER_NAMES;
  const byUid = new Map<string, string>();
  const byPersonId = new Map<string, string>();

  users.forEach((user) => {
    const name = user.name?.trim() || user.email?.trim();

    if (!name) return;
    const uid = canonicalizeUserUid(user.uid);

    if (uid !== null) byUid.set(uid, name);
    if (user.person_id) byPersonId.set(user.person_id, name);
  });

  return {
    getUserName: (uid) => byUid.get(canonicalizeUserUid(uid) ?? uid),
    getPersonName: (personId) => byPersonId.get(personId),
  };
}

/**
 * Title of a related row from the shared label cache. A missing title starts
 * one bounded lookup; its result is published on the group-label channel.
 */
export function relatedRowTitle(
  relationField: YDatabaseField,
  relatedRowId: string,
  loaders: RelatedRowLoaders
): string | null | undefined {
  if (relationField.doc && isDatabaseHistoryDocumentImmutable(relationField.doc as YDoc)) return relatedRowId;
  const title = readFormulaRelationTitle({ relationField, relatedRowId });

  if (title === null) return null;
  if (!title) ensureRelationGroupLabel({ relationField, relatedRowId, ...loaders });
  return title || undefined;
}

/** Snapshot-only dependencies: unresolved people and external rows retain their saved IDs. */
export function historicalFormulaRowContext(
  rowId: string,
  row: YDatabaseRow | undefined,
  { database, baseDoc, rows }: { database?: YDatabase; baseDoc: YDoc; rows?: Record<string, YDoc> | null }
): ReadFieldValueContext {
  return {
    getRelatedRowTitle: (relationField, relatedRowId) => database
      ? readHistoricalRelationText(database, parseRelationTypeOption(relationField).database_id, [relatedRowId], rows ?? {})
      : relatedRowId,
    getRollupValue: (fieldId) => {
      const rollupField = database?.get(YjsDatabaseKey.fields)?.get(fieldId);

      return database && row && rollupField
        ? readRollupCellSync({ baseDoc, database, rollupField, row, rowId, fieldId })
        : undefined;
    },
  };
}

/**
 * Context for evaluating formulas outside React (filters, sorts, footers).
 * `getRollupValue` reads the rollup cache for the given row.
 */
export function formulaConditionContext(
  rowId: string,
  options: {
    members?: MemberNames;
    loaders: RelatedRowLoaders;
    getRollupValue?: (rowId: string, fieldId: string) => RollupCellValue | undefined;
  }
): ReadFieldValueContext {
  const { members, loaders, getRollupValue } = options;

  return {
    getUserName: members?.getUserName,
    getPersonName: members?.getPersonName,
    getRelatedRowTitle: (relationField, relatedRowId) => relatedRowTitle(relationField, relatedRowId, loaders),
    getRollupValue: getRollupValue ? (fieldId) => getRollupValue(rowId, fieldId) : undefined,
  };
}

/**
 * `formulaConditionContext` for one row whose rollups are read straight from
 * the rollup cache (footers and type conversion).
 */
export function formulaRowContext(
  rowId: string,
  row: YDatabaseRow,
  options: {
    members?: MemberNames;
    database?: YDatabase;
    baseDoc: YDoc;
    loaders: RelatedRowLoaders;
    rows?: Record<string, YDoc> | null;
  }
): ReadFieldValueContext {
  const { members, database, baseDoc, loaders } = options;

  if (isDatabaseHistoryDocumentImmutable(baseDoc)) return historicalFormulaRowContext(rowId, row, options);
  return formulaConditionContext(rowId, {
    members,
    loaders,
    getRollupValue: database
      ? (_rowId, fieldId) => {
          const rollupField = database.get(YjsDatabaseKey.fields)?.get(fieldId);

          return rollupField
            ? readRollupCellSync({ baseDoc, database, rollupField, row, rowId, fieldId, ...loaders })
            : undefined;
        }
      : undefined,
  });
}

type RelatedRow = { relationField: YDatabaseField; relatedRowId: string };

/** How long a formula waits for a title that it reads. */
const TITLE_WAIT_MS = 25_000;

const noopUnsubscribe = () => undefined;

/**
 * The read context of one formula evaluation (a cell or the editor preview).
 * It loads only what `references` reach and returns a `revision` that changes
 * when a member list, one of this row's related titles or a rollup result
 * arrives. Pass `NO_EXTERNAL_REFERENCES` when there is nothing to load.
 */
export function useFormulaReadContext({
  references: nextReferences,
  row,
  rowId,
  rowClock,
  preview = false,
}: {
  references: FormulaExternalReferences;
  row?: YDatabaseRow;
  rowId: string;
  /** Bumps when the row's cells change. */
  rowClock: number;
  /** Let the editor validate the expression before preview rows finish loading. */
  preview?: boolean;
}): {
  context: ReadFieldValueContext;
  revision: string;
  /** Names, rollups or related pages that the formula reads are still on their way. */
  isWaiting: boolean;
  /** Only related pages are missing, which may never come. */
  isPending: boolean;
  /** It is known that some of them cannot be read. */
  isUnavailable: boolean;
} {
  const database = useDatabase();
  const { databaseDoc, dataSource, rowMap, loadView, createRow, getViewIdFromDatabaseId, workspaceId, variant } =
    useDatabaseContext();
  const history = dataSource?.type === 'history' || isDatabaseHistoryDocumentImmutable(databaseDoc);
  // Recomputed references to the same fields keep one identity, so a draft
  // being typed does not re-subscribe on every keystroke.
  const referencesKey = formulaExternalReferencesKey(nextReferences);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const references = useMemo(() => nextReferences, [referencesKey]);
  const observedRows = useMemo(() => (row?.doc ? { [rowId]: row.doc as YDoc } : {}), [row, rowId]);
  const pages = useFormulaPages(references, { rows: observedRows }, preview);
  const externalRevision = useDatabaseFieldsVersion(!history && Boolean(references.external));
  const clock = useFormulaClock(!history && (references.clock || pages.clock));
  const loaders = useMemo<RelatedRowLoaders>(
    () => ({ loadView, createRow, getViewIdFromDatabaseId, workspaceId }),
    [loadView, createRow, getViewIdFromDatabaseId, workspaceId]
  );

  // Member names (Person, Created by, Last edited by).
  const { users, loading } = useMentionableUsersWithAutoFetch(!history && (references.people || pages.people));
  const members = useMemo(() => memberNames(history ? [] : users, variant), [history, users, variant]);

  // Related row titles: re-render only when one of this row's titles changes.
  const relatedRowIdsKey = useMemo(() => {
    if (references.pages?.length) return '[]';
    void rowClock;
    const cells = row?.get(YjsDatabaseKey.cells);

    return JSON.stringify(references.relations.map((entry) => getRelationRowIdsFromCell(cells?.get(entry.id))));
  }, [references, row, rowClock]);
  const relatedRows = useMemo<RelatedRow[]>(() => {
    if (references.pages?.length) return [];
    const idsByField: string[][] = JSON.parse(relatedRowIdsKey);

    return references.relations.flatMap((entry, index) =>
      idsByField[index].map((relatedRowId) => ({
        relationField: entry.field,
        relatedRowId,
      }))
    );
  }, [references, relatedRowIdsKey]);
  const titleStore = useMemo(() => {
    if (history) return { getSnapshot: () => 0, isLoading: () => false, subscribe: () => noopUnsubscribe };
    const read = (key: RelatedRow) => ({
      value: readFormulaRelationTitle(key),
      emptySince: relationTitleEmptySince(key) ?? -Infinity,
    });
    const found = relatedRows.map(read);
    let revision = 0;
    /** Until when a title may still come: without an end while it is being looked up, then for a while. */
    const waitsUntil = () =>
      Math.max(...found.map(({ value, emptySince }) => (value === undefined ? Infinity : emptySince + TITLE_WAIT_MS)));

    return {
      // Snapshot reads stay constant-time as individual titles arrive.
      getSnapshot: () => revision,
      isLoading: () => Date.now() < waitsUntil(),
      subscribe: (notify: () => void) => {
        if (relatedRows.length === 0) return noopUnsubscribe;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const publish = () => {
          const until = waitsUntil();

          clearTimeout(timer);
          if (Number.isFinite(until) && Date.now() < until) timer = setTimeout(publish, until - Date.now());
          revision += 1;
          notify();
        };

        const release = retainRelationGroupLabels(relatedRows, loaders);
        const unsubscribes = relatedRows.map((key, index) => {
          const refresh = () => {
            // Only a changed title needs another lookup after invalidation.
            ensureRelationGroupLabel({ ...key, ...loaders });
            const title = read(key);

            if (title.value === found[index].value && title.emptySince === found[index].emptySince) return;
            found[index] = title;
            publish();
          };

          const unsubscribe = subscribeRelationGroupLabel(key, refresh);

          // Close the render-to-subscribe gap and start cold lookups.
          refresh();
          return unsubscribe;
        });

        return () => {
          clearTimeout(timer);
          unsubscribes.forEach((unsubscribe) => unsubscribe());
          release();
        };
      },
    };
  }, [history, relatedRows, loaders]);
  const titles = useSyncExternalStore(titleStore.subscribe, titleStore.getSnapshot, titleStore.getSnapshot);

  // Rollup results.
  const [rollupValues, setRollupValues] = useState<Record<string, RollupCellValue>>({});
  const rollupFieldIds = useMemo(() => history ? [] : references.rollups.map((entry) => entry.id), [history, references.rollups]);
  const rollupContexts = useMemo(() => {
    if (history || !database || !row) return [];
    return references.rollups.map(({ id: fieldId, field: rollupField }) => ({
      baseDoc: databaseDoc,
      database,
      rollupField,
      row,
      rowId,
      fieldId,
      ...loaders,
    }));
  }, [history, database, databaseDoc, row, rowId, references.rollups, loaders]);
  const refreshRollups = useCallback(() => {
    rollupContexts.forEach((rollupContext) => {
      void readRollupCell(rollupContext).catch((error: unknown) =>
        console.error('[Formula] Failed to refresh rollup', error)
      );
    });
  }, [rollupContexts]);

  // The observer tracks relation membership; unrelated row edits need no reload.
  useRollupFieldObservers(refreshRollups, 0, {
    rows: observedRows,
    rollupFieldIds,
    observeConditions: false,
  });

  useEffect(() => {
    if (rollupContexts.length === 0) return;
    let cancelled = false;

    setRollupValues({});
    const unsubscribes = rollupContexts.map((rollupContext) => {
      const { fieldId } = rollupContext;
      const cellId = `${rowId}:${fieldId}`;
      const apply = (value: RollupCellValue) => {
        if (cancelled) return;
        setRollupValues((previous) => (previous[fieldId] === value ? previous : { ...previous, [fieldId]: value }));
      };

      // Both row contents and field options can change what this cell reads.
      invalidateRollupCell(cellId);
      return subscribeRollupCell(cellId, apply, rollupContext);
    });

    refreshRollups();

    return () => {
      cancelled = true;
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [rollupContexts, rowId, refreshRollups]);

  const hasRelations = !references.pages?.length && references.relations.length > 0;
  const hasRollups = references.rollups.length > 0;
  const context = useMemo<ReadFieldValueContext>(
    () => history ? historicalFormulaRowContext(rowId, row, { database, baseDoc: databaseDoc, rows: rowMap }) : ({
      getUserName: members.getUserName,
      getPersonName: members.getPersonName,
      getRelatedRowTitle: hasRelations
        ? (relationField, relatedRowId) => readFormulaRelationTitle({ relationField, relatedRowId })
        : undefined,
      getRollupValue: hasRollups ? (fieldId) => rollupValues[fieldId] : undefined,
      ...pages.context,
    }),
    [history, rowId, row, database, databaseDoc, rowMap, members, hasRelations, hasRollups, rollupValues, pages]
  );

  const rollupsRead = history ? [] : references.rollups.map(({ id }) => rollupValues[id]);
  const lacksConnection = rollupsRead.some((value) => value?.unavailable === 'connection');
  const isPending = !lacksConnection && (Boolean(pages.isPending) || rollupsRead.some((value) => value?.pending));
  const isWaiting =
    isPending || (!history && (loading || titleStore.isLoading() || !rollupsRead.every(isRollupValueReady)));

  return {
    context,
    revision: `${clock}:${titles}:${externalRevision}`,
    isWaiting,
    isPending,
    isUnavailable: Boolean(pages.isUnavailable),
  };
}
