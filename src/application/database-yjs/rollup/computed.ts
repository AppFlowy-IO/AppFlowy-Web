import { evaluateFormulaCell } from '@/application/database-yjs/fields/formula/evaluate';
import { collectFormulaExternalReferences } from '@/application/database-yjs/fields/formula/references';
import { readFormulaSchema } from '@/application/database-yjs/fields/formula/schema';
import { resolveFormulaPages } from '@/application/database-yjs/formula/related-pages';
import { YDoc, YjsDatabaseKey as K } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';

import type { RollupCellValue, RollupComputeContext } from './cache';

export class ComputedDependencyError extends Error {}

/** One evaluation path crosses database boundaries without sharing an in-flight cache promise. */
export interface ComputedSession {
  signal?: AbortSignal;
  path: ReadonlySet<string>;
  rollupDepth?: number;
  now: number;
  observe?: (doc: YDoc) => void;
  usesClock?: () => void;
  usesPeople?: () => void;
}

export function enterComputedCell(
  context: RollupComputeContext,
  session: ComputedSession,
  formula = false
): ComputedSession {
  if (session.signal?.aborted) throw new DOMException('Rollup observation cancelled', 'AbortError');
  const key = JSON.stringify([context.database.get(K.id) ?? context.baseDoc.guid, context.rowId, context.fieldId]);

  if (session.path.has(key)) throw new ComputedDependencyError('Circular formula and rollup dependency');
  // Match Desktop: the limit counts rollup hops, independently of intervening Formula nodes.
  const rollupDepth = session.rollupDepth ?? 0;

  if (!formula && rollupDepth >= 64) throw new ComputedDependencyError('Formula and rollup dependencies are too deep');
  const path = new Set(session.path);

  path.add(key);
  session.observe?.(context.baseDoc);
  if (context.row.doc) session.observe?.(context.row.doc as YDoc);
  return { ...session, path, rollupDepth: rollupDepth + (formula ? 0 : 1) };
}

/** Resolve external inputs first, then evaluate the formula with their raw typed values. */
export async function evaluateRollupFormula(
  context: RollupComputeContext,
  session: ComputedSession,
  computeRollup: (context: RollupComputeContext, session: ComputedSession) => Promise<RollupCellValue>
) {
  const current = enterComputedCell(context, session, true);
  const schema = readFormulaSchema(context.database.get(K.fields));
  const references = collectFormulaExternalReferences(context.rollupField, schema);
  let usesPeople = references.people;

  if (references.clock) current.usesClock?.();

  const [rollups, pages] = await Promise.all([
    Promise.all(
      references.rollups.map(
        async (entry) =>
          [
            entry.id,
            await computeRollup(
              {
                ...context,
                rollupField: entry.field,
                fieldId: entry.id,
              },
              current
            ),
          ] as const
      )
    ),
    resolveFormulaPages(references, [context.row], {
      loadView: context.loadView,
      createRow: context.createRow,
      getViewIdFromDatabaseId: context.getViewIdFromDatabaseId,
      workspaceId: context.workspaceId,
      observe: current.observe,
      requireLoadedSources: context.requireLoadedSources,
      signal: current.signal,
      isRowDenied: context.isRowDenied,
      usesPeople: () => {
        usesPeople = true;
      },
      usesClock: current.usesClock,
      computeRollup: (target) => computeRollup({ ...context, ...target }, current),
    }),
  ]);

  if (usesPeople) current.usesPeople?.();
  const members =
    usesPeople && (context.workspaceId || context.requireLoadedSources)
      ? await import('@/components/database/components/cell/person/useMentionableUsers').then(
          ({ loadMentionableUsers }) => loadMentionableUsers(context.workspaceId)
        )
      : undefined;
  const values = new Map(rollups);
  const memberByUid = new Map(
    members?.map((member) => [canonicalizeUserUid(member.uid), member.name?.trim() || member.email?.trim()])
  );
  const memberByPersonId = new Map(
    members?.map((member) => [member.person_id, member.name?.trim() || member.email?.trim()])
  );

  return evaluateFormulaCell({
    schema,
    field: context.rollupField,
    fieldId: context.fieldId,
    row: context.row,
    rowId: context.rowId,
    now: () => current.now,
    getRollupValue: (id) => values.get(id),
    ...pages,
    getUserName: (uid) => memberByUid.get(canonicalizeUserUid(uid)),
    getPersonName: (id) => memberByPersonId.get(id),
  });
}
