import { normalizeAppRouteId, parseAppFlowyPageLink } from '@/utils/url';

// Cloud admits and ranks at most 20 distinct permalink targets per question.
const MAX_CHAT_REFERENCE_IDS = 20;
const MAX_SEARCH_QUERY_BYTES = 4096;

/** Workspace wiki discovery accepts a smaller payload than an ordinary chat message. */
export function isWikiDiscoveryQuestion(question: string): boolean {
  if (question.length > MAX_SEARCH_QUERY_BYTES || !question.trim() || /https?:\/\//i.test(question)) return false;
  return new TextEncoder().encode(question).byteLength <= MAX_SEARCH_QUERY_BYTES;
}

/** Only the governing view goes to Cloud. Row, block, and query text stay in the user's message. */
export function extractChatReferenceIds(message: string, workspaceId: string, origin: string): string[] {
  if (!message.includes('://')) return [];
  const ids = new Set<string>();

  for (const [word] of message.matchAll(/[^\s<>"'`()[\]{}]+/g)) {
    if (!/^https?:\/\//i.test(word)) continue;
    try {
      const url = new URL(word.replace(/[.,;:!?]+$/, ''));

      if (url.origin !== origin || url.username || url.password) continue;
      // A single link must identify one page or tab for both consent and retrieval.
      if (['v', 'r', 'blockId'].some((key) => url.searchParams.getAll(key).length > 1)) continue;
      const tab = url.searchParams.get('v');
      const databaseViewId = tab === null ? undefined : normalizeAppRouteId(tab);

      if (tab !== null && !databaseViewId) continue;
      const row = url.searchParams.get('r');

      if (row !== null) {
        const rowId = normalizeAppRouteId(row);

        if (!rowId) continue;
        url.searchParams.set('r', rowId);
      }

      url.searchParams.delete('v');
      const link = parseAppFlowyPageLink(url.href, url.hostname);

      if (link?.workspaceId.toLowerCase() === workspaceId.toLowerCase()) {
        ids.add(databaseViewId ?? link.viewId.toLowerCase());
        if (ids.size === MAX_CHAT_REFERENCE_IDS) break;
      }
    } catch {
      // Malformed links remain ordinary message text.
    }
  }

  return Array.from(ids);
}
