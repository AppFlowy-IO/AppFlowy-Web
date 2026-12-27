import { getRowDocumentSourceFromView } from '@/application/row-document/lifecycle';
import type { View } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { findAncestors } from '@/components/_shared/outline/utils';

/** A row can appear under "Shared with me" even when its database lives
 * elsewhere. Keep the row and any subpage, replacing the sidebar prefix
 * with the database path. If that path isn't loaded yet, leave the row as
 * the first crumb so the header can fetch its missing parents.
 *
 * The app follows this path to find the page around a view, so it is complete.
 * To show a path, use `findBreadcrumbPath`. */
export function findNavigationPath(outline: View[], viewId: string): View[] | null {
  const path = findAncestors(outline, viewId);

  if (!path) return null;

  for (let index = path.length - 1; index >= 0; index--) {
    const source = getRowDocumentSourceFromView(path[index]);

    if (!source || source.database_view_id === path[index - 1]?.view_id) continue;

    const rowPath = path.slice(index);
    const databasePath = findAncestors(outline, source.database_view_id);

    if (!databasePath || databasePath.some((view) => view.view_id === path[index].view_id)) return rowPath;
    return [...databasePath, ...rowPath];
  }

  return path;
}

/** The path that people see: without the views of dashboard widgets, which no list shows. */
export function findBreadcrumbPath(outline: View[], viewId: string): View[] | null {
  return findNavigationPath(outline, viewId)?.filter((view) => !isDashboardOwnedView(view)) ?? null;
}
