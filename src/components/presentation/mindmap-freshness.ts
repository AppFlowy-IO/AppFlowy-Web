import type { Artifact } from './server-contract';
import type { MindMap, PageSnapshot } from './types';

// The native kinds published in Cloud's mapContentRevisions. The source envelope also lists
// research, model and clock revisions, which can move independently of the user's content.
const nativeKinds = new Set([
  'page', 'page_metadata', 'database', 'database_row', 'absent_database_row', 'absent_database_view',
  'blob', 'mention_page', 'mention_person',
]);
const dependencyKey = (item: { kind: string; id: string }) => `${item.kind}:${item.id}`;

/** A saved import or hand-authored map has no AI job to refresh. A missing revision proves nothing. */
export function mindMapNeedsRefresh(map: Artifact<MindMap> | undefined, page: PageSnapshot): boolean {
  const source = page.serverSource;

  if (!map?.sourceRevision || !source || !page.revision || map.sourceRevision === page.revision) return false;
  if (map.origin !== 'ai' && map.origin !== 'manual') return false;

  const captured = map.mapContentRevisions;

  if (captured) {
    const pages = captured.filter((item) => item.kind === 'page');

    // The page menu generates from a single page. Keep independently authored multi-source maps intact.
    if (pages.length !== 1 || pages[0].id !== page.pageId) return false;
    if (!source.dependencyRevisions?.some((item) => item.kind === 'page' && item.id === page.pageId)) return false;
    const current = new Map(source.dependencyRevisions.map((item) => [dependencyKey(item), item.revision]));

    if (captured.some((item) => current.get(dependencyKey(item)) !== item.revision)) return true;
    const previous = new Set(captured.map(dependencyKey));

    return source.dependencyRevisions.some((item) => {
      // Opening a row reads its optional properties too. A map made from just the row body did
      // not use the parent database or its row, so their presence alone cannot make it stale.
      if (page.kind === 'row' && !map.options?.includeProperties && (item.kind === 'database' || item.kind === 'database_row')) return false;
      return nativeKinds.has(item.kind) && !previous.has(dependencyKey(item));
    });
  }

  // Older Cloud versions expose the full evidence revision only. Verify it again with the map's
  // own options before submitting. For research-backed maps this hash also changes as results expire.
  return map.origin === 'ai' && map.options?.allowWebSearch === false;
}
