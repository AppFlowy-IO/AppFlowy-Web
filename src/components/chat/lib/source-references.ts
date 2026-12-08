import { normalizeAppRouteId, parseAppFlowyPageLink } from '@/utils/url';

/** Only the governing view goes to Cloud. Row, block, and query text stay in the user's message. */
export function extractChatReferenceIds(message: string, workspaceId: string, origin: string): string[] {
  const ids = new Set<string>();

  for (const match of message.matchAll(/https?:\/\/[^\s<>"'`()[\]{}]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[.,;:!?]+$/, ''));

      if (url.origin !== origin || url.username || url.password) continue;
      const tab = url.searchParams.get('v');

      const databaseViewId = tab === null ? undefined : normalizeAppRouteId(tab);

      if (tab !== null && !databaseViewId) continue;
      url.searchParams.delete('v');
      const link = parseAppFlowyPageLink(url.href, url.hostname);

      if (link?.workspaceId.toLowerCase() === workspaceId.toLowerCase()) {
        ids.add(databaseViewId ?? link.viewId.toLowerCase());
      }
    } catch {
      // Malformed links remain ordinary message text.
    }
  }

  return Array.from(ids);
}
