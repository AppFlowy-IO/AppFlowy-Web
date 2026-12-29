import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getRowDocumentSourceFromView } from '@/application/row-document/lifecycle';
import { LoadViewMeta, View } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';

import { useDashboardHost } from '../DashboardUiContext';

import { dashboardViewMetaLoader } from './viewMetaBatch';

type LoadPage = (pageId: string) => Promise<View | null>;

/** Loads each page once. A page that cannot be read ends the location below it. */
function createPageLoader(loadViewMeta: LoadViewMeta): LoadPage {
  const pages = new Map<string, Promise<View | null>>();

  return (pageId) => {
    const page = pages.get(pageId) ?? loadViewMeta(pageId).catch(() => null);

    pages.set(pageId, page);
    return page;
  };
}

/** The names of a page and of every page around it, the outermost one first. */
async function readLocation(pageId: string, workspaceId: string, loadPage: LoadPage, untitled: string) {
  const names: string[] = [];
  const seen = new Set([workspaceId]);
  let nextId: string | undefined = pageId;

  while (nextId && !seen.has(nextId)) {
    seen.add(nextId);
    const page: View | null = await loadPage(nextId);

    if (!page) break;
    if (!page.extra?.is_hidden_space && !isDashboardOwnedView(page)) names.unshift(page.name.trim() || untitled);
    // The page of a row is not in the folder. It belongs to the row's database.
    nextId = getRowDocumentSourceFromView(page)?.database_view_id ?? page.parent_view_id;
  }

  return names;
}

/**
 * Where pages are: for each page its own name and the names of the pages around
 * it, the outermost one first. A page is missing until its location is known.
 * While `pageIds` change, the known locations stay.
 */
export function usePageLocations(pageIds: readonly string[]): ReadonlyMap<string, string[]> {
  const { t } = useTranslation();
  const { loadViewMeta, workspaceId } = useDashboardHost();
  const [locations, setLocations] = useState<ReadonlyMap<string, string[]>>(() => new Map());
  const untitled = t('untitled');

  useEffect(() => {
    if (!loadViewMeta || !workspaceId) return;
    let cancelled = false;
    const loadPage = createPageLoader(dashboardViewMetaLoader(loadViewMeta, workspaceId));

    new Set(pageIds).forEach((pageId) => {
      void readLocation(pageId, workspaceId, loadPage, untitled).then((names) => {
        if (!cancelled) setLocations((current) => new Map(current).set(pageId, names));
      });
    });
    return () => {
      cancelled = true;
    };
  }, [loadViewMeta, pageIds, untitled, workspaceId]);

  return locations;
}
