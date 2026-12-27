import { FormulaExternalReferences, ReadFieldValueContext } from '@/application/database-yjs/fields/formula';
import { memberNames, RelatedRowLoaders } from '@/application/database-yjs/formula/read-context';
import { resolveRollupCell } from '@/application/database-yjs/rollup/cache';
import { YDatabase, YDatabaseRow, YDoc } from '@/application/types';
import { loadMentionableUsers } from '@/components/database/components/cell/person/useMentionableUsers';

import { resolveFormulaPages } from './related-pages';

/** Watch related rows and schemas before their values are read, for one conversion pass. */
export function observeFormulaRelatedDocuments(loaders: RelatedRowLoaders, changed: () => void) {
  const { loadView, createRow } = loaders;
  const documents = new Set<YDoc>();
  let active = true;
  const observe = <T extends YDoc | null>(doc: T): T => {
    if (active && doc && !documents.has(doc)) {
      documents.add(doc);
      doc.on('update', changed);
    }

    return doc;
  };

  return {
    loaders: {
      ...loaders,
      loadView: loadView ? async (...args) => observe(await loadView(...args)) : undefined,
      createRow: createRow ? async (...args) => observe(await createRow(...args)) : undefined,
    } satisfies RelatedRowLoaders,
    dispose: () => {
      // A sibling read may still settle after another read fails. It must not
      // attach observers after this pass has already been released.
      active = false;
      documents.forEach((doc) => doc.off('update', changed));
      documents.clear();
    },
  };
}

/** Resolve external values before a formula's result becomes a stored cell. */
export async function resolveFormulaRowContext({
  references,
  row,
  rowId,
  database,
  baseDoc,
  loaders,
  workspaceId,
}: {
  references: FormulaExternalReferences;
  row: YDatabaseRow;
  rowId: string;
  database: YDatabase;
  baseDoc: YDoc;
  loaders: RelatedRowLoaders;
  workspaceId?: string;
}): Promise<ReadFieldValueContext> {
  let usesPeople = references.people;
  const [rollups, pages] = await Promise.all([
    Promise.all(
      references.rollups.map(
        async (entry) =>
          [
            entry.id,
            await resolveRollupCell({
              baseDoc,
              database,
              rollupField: entry.field,
              fieldId: entry.id,
              row,
              rowId,
              ...loaders,
              workspaceId,
            }),
          ] as const
      )
    ),
    resolveFormulaPages(references, [row], {
      ...loaders,
      workspaceId,
      requireLoadedSources: true,
      computeRollup: resolveRollupCell,
      usesPeople: () => {
        usesPeople = true;
      },
    }),
  ]);
  const rollupValues = new Map(rollups);

  return {
    ...pages,
    ...(usesPeople ? memberNames(await loadMentionableUsers(workspaceId)) : {}),
    getRollupValue: (fieldId) => rollupValues.get(fieldId),
  };
}
