/** The parts of a database document that the colors of a view depend on. */
import { subscribeRollupTarget } from '@/application/database-yjs/rollup/filter';
import { isUnknownViewKey } from '@/application/database-yjs/unknown-view-settings';
import { YDatabase, YDatabaseFields, YDatabaseView, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

export type DeepEvent = { path: (string | number)[]; changes: { keys: Map<string, unknown> } };

export function dataSectionOf(doc: YDoc) {
  return doc.getMap(YjsEditorKey.data_section);
}

export function databaseOf(doc: YDoc): YDatabase | undefined {
  return dataSectionOf(doc).get(YjsEditorKey.database) as YDatabase | undefined;
}

export function fieldsOf(doc: YDoc): YDatabaseFields | undefined {
  return databaseOf(doc)?.get(YjsDatabaseKey.fields);
}

export function viewOf(doc: YDoc, viewId: string): YDatabaseView | undefined {
  return databaseOf(doc)?.get(YjsDatabaseKey.views)?.get(viewId);
}

/**
 * Whether deep events of the data section change an entry of the map at
 * `parents` that `isEntry` picks, or replace a map that holds it.
 */
function touches(events: readonly DeepEvent[], parents: readonly string[], isEntry: (key: string) => boolean): boolean {
  return events.some(({ path, changes }) => {
    if (path.some((key, depth) => depth < parents.length && key !== parents[depth])) return false;
    if (path.length > parents.length) return isEntry(String(path[parents.length]));
    if (path.length < parents.length) return changes.keys.has(parents[path.length]);
    return [...changes.keys.keys()].some(isEntry);
  });
}

/** Whether deep events of the data section change what the server is told about a view and its properties. */
export function touchesQuestion(events: readonly DeepEvent[], viewId: string): boolean {
  const isTold = (key: string) => key === YjsDatabaseKey.layout || isUnknownViewKey(key);

  return (
    touches(events, [YjsEditorKey.database], (key) => key === YjsDatabaseKey.fields) ||
    touches(events, [YjsEditorKey.database, YjsDatabaseKey.views, viewId], isTold)
  );
}

/** Tells when it becomes known what one of the rollups among the properties `ids` collects, or when that changes. */
export function watchRollupTargets(
  fields: YDatabaseFields | undefined,
  ids: readonly string[],
  listener: () => void
): () => void {
  const stops = ids.map((id) => subscribeRollupTarget(fields?.get(id), listener));

  return () => stops.forEach((stop) => stop());
}
