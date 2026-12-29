import { View, ViewLayout } from '@/application/types';

interface MoveDestination {
  key: string;
  view: View;
  name: string;
  parentPath: string;
  depth: number;
  canExpand: boolean;
}

/** Shared with me can also list a descendant outside the source's usual branch. */
export function getMoveSourceIds(outline: View[], sourceId: string): Set<string> {
  const excluded = new Set([sourceId]);
  const visit = (views: View[], insideSource: boolean) => {
    for (const view of views) {
      const exclude = insideSource || excluded.has(view.view_id);

      if (exclude) excluded.add(view.view_id);
      if (view.children?.length) visit(view.children, exclude);
    }
  };

  visit(outline, false);
  return excluded;
}

/** The picker browses expanded branches and searches page titles across branches. */
export function getMoveDestinations(
  outline: View[],
  excluded: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
  query: string,
  untitled: string
): MoveDestination[] {
  const rows: MoveDestination[] = [];
  const matchingIds = new Set<string>();
  const isDestinationBranch = (view: View) => !excluded.has(view.view_id) && view.layout === ViewLayout.Document;
  const visit = (views: View[], depth: number, parentPath: string, parentKey: string) => {
    for (const view of views) {
      if (!isDestinationBranch(view)) continue;

      const id = view.view_id;
      const key = parentKey ? `${parentKey}/${id}` : id;
      const name = view.name?.trim() || untitled;
      const children = view.children ?? [];
      const canExpand = !query && (children.length ? children.some(isDestinationBranch) : view.has_children === true);

      if (!query || (!view.extra?.is_hidden_space && !matchingIds.has(id) && name.toLowerCase().includes(query))) {
        if (query) matchingIds.add(id);
        rows.push({ key, view, name, parentPath, depth, canExpand });
      }

      if (children.length && (query || expanded.has(key))) {
        visit(children, depth + 1, parentPath ? `${parentPath} / ${name}` : name, key);
      }
    }
  };

  visit(outline, 0, '', '');
  return rows;
}
