import { isDashboardOwnedView } from '@/application/view-utils';
import { isChatSourceLayout } from '@/components/ai-chat/rag-scope';
import { View, ViewLayout } from '@/components/chat/types/request';

export function findView(views: View[], id: string): View | undefined {
  for (const view of views) {
    if (view.view_id === id) {
      return view;
    }

    if (view.children.length) {
      const found = findView(view.children, id);

      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

export function findAncestors(data: View[], targetId: string, currentPath: View[] = []): View[] | null {
  for (const item of data) {
    const newPath = [...currentPath, item];

    if (item.view_id === targetId) {
      return newPath;
    }

    if (item.children && item.children.length > 0) {
      const result = findAncestors(item.children, targetId, newPath);

      if (result) {
        return result;
      }
    }
  }

  return null;
}

export function filterDocumentViews(views: View[]): View[] {
  return views
    .filter((view) => view.layout === ViewLayout.Document)
    .map((view) => ({
      ...view,
      children: view.children.length ? filterDocumentViews(view.children) : [],
    }));
}

/**
 * Show documents and mounted databases in the chat source picker, treating each database as a leaf.
 * The view of a dashboard widget is no page of its database, so no list shows it.
 */
export function filterChatSourceViews(views: View[]): View[] {
  return views.filter((view) => isChatSourceLayout(view.layout) && !isDashboardOwnedView(view)).map((view) => ({
    ...view,
    children: view.layout === ViewLayout.Document ? filterChatSourceViews(view.children) : [],
  }));
}

export function hasDatabaseViewChild(view: View): boolean {
  return (
    [
      ViewLayout.Grid,
      ViewLayout.Board,
      ViewLayout.Calendar,
      ViewLayout.List,
      ViewLayout.Gallery,
      ViewLayout.Feed,
      ViewLayout.Timeline,
      ViewLayout.Dashboard,
    ].includes(view.layout) ||
    (view.layout === ViewLayout.Document && view.children.some((child) => hasDatabaseViewChild(child)))
  );
}

/** Databases with their tabs, and the documents around them. Databases below the view of a widget move up. */
export function filterDatabaseViews(views: View[]): View[] {
  return views.flatMap((view) => {
    const children = filterDatabaseViews(view.children);

    if (isDashboardOwnedView(view)) return children;
    return hasDatabaseViewChild({ ...view, children }) ? [{ ...view, children }] : [];
  });
}

export function searchViews(views: View[], searchValue: string): View[] {
  if (!searchValue.trim()) {
    return views;
  }

  const searchLower = searchValue.toLowerCase();

  return views
    .filter((view) => view.layout === ViewLayout.Document)
    .reduce<View[]>((acc, view) => {
      const currentMatches = view.name.toLowerCase().includes(searchLower);

      const matchingChildren = view.children.length ? searchViews(view.children, searchValue) : [];

      if (currentMatches || matchingChildren.length > 0) {
        acc.push({
          ...view,
          children: matchingChildren,
        });
      }

      return acc;
    }, []);
}

export function searchViewTree(views: View[], searchValue: string): View[] {
  if (!searchValue.trim()) {
    return views;
  }

  const searchLower = searchValue.toLowerCase();

  return views.reduce<View[]>((acc, view) => {
    const currentMatches = view.name.toLowerCase().includes(searchLower);

    const matchingChildren = view.children.length ? searchViewTree(view.children, searchValue) : [];

    if (currentMatches || matchingChildren.length > 0) {
      acc.push({
        ...view,
        children: matchingChildren,
      });
    }

    return acc;
  }, []);
}
