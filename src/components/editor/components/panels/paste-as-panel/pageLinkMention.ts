import { LoadView, LoadViewMeta, Mention, MentionType } from '@/application/types';
import { normalizeAppRouteId, parseAppFlowyPageLink, parseAppFlowyPageRoute } from '@/utils/url';

import { resolveDatabaseRowPageMention } from './databaseRowMention';

export interface PageMentionContext {
  workspaceId: string;
  loadView?: LoadView;
  loadViewMeta?: LoadViewMeta;
}

/** Only replace a URL with a native mention if it can represent the whole destination. */
export async function resolvePageLinkMention(
  url: string,
  { workspaceId, loadView, loadViewMeta }: PageMentionContext
): Promise<Mention | null> {
  const hostname = window.location.hostname;
  const link = parseAppFlowyPageLink(url, hostname);

  try {
    if (link) {
      if (link.workspaceId !== workspaceId.toLowerCase()) return null;
      if (link.rowId) {
        return loadView ? await resolveDatabaseRowPageMention(workspaceId, link, loadView, { loadViewMeta }) : null;
      }

      return {
        type: MentionType.PageRef,
        page_id: link.viewId,
        ...(link.blockId && { block_id: link.blockId }),
      };
    }

    // A selected tab is a view in its own right. Verify its parent before
    // discarding the container URL and the tab query parameter.
    const route = parseAppFlowyPageRoute(url, hostname);

    if (!route || route.ambiguous || !loadViewMeta || route.workspaceId !== workspaceId.toLowerCase()) return null;
    const tabId = normalizeAppRouteId(route.searchParams.get('v') ?? '');

    if (tabId && Array.from(route.searchParams.keys()).length === 1) {
      const tab = await loadViewMeta(tabId, undefined, { metadataOnly: true });

      if (tab?.view_id === tabId && (tab.parent_view_id === route.viewId || tabId === route.viewId)) {
        return { type: MentionType.PageRef, page_id: tabId };
      }
    }
  } catch {
    // Missing access or metadata must leave the complete URL available.
  }

  return null;
}
