import { constructFileStorageUrl, resolveAuthenticatedFileRoute } from '@/utils/file-storage-url';

export interface RecentIcon {
  name: string;
  url: string;
}

const LIMIT = 20;

// Keep only references to private uploads. Never persist signed URLs, bytes or external images.
export function recentIcons(userId: string, workspaceId: string) {
  const key = `appflowy:recent-icons:${userId}:${workspaceId}`;

  function valid(item: RecentIcon): boolean {
    if (typeof item?.name !== 'string' || !item.name || typeof item.url !== 'string') return false;
    const route = resolveAuthenticatedFileRoute(item.url);

    if (route?.kind !== 'storage') return false;
    const url = new URL(route.url);
    const prefix = new URL(constructFileStorageUrl(workspaceId), url.origin).pathname + '/';

    if (url.search || url.hash || !url.pathname.startsWith(prefix)) return false;
    const parts = url.pathname.slice(prefix.length).split('/');

    return parts.length === 2 && parts.every(Boolean);
  }

  function list(): RecentIcon[] {
    try {
      const entries = JSON.parse(localStorage.getItem(key) ?? '[]');

      return Array.isArray(entries) ? entries.filter(valid).slice(0, LIMIT) : [];
    } catch {
      return [];
    }
  }

  function remember(item: RecentIcon) {
    if (!valid(item)) return;
    const others = list().filter((entry) => entry.url !== item.url);

    try {
      localStorage.setItem(key, JSON.stringify([item, ...others].slice(0, LIMIT)));
    } catch {
      // An unavailable or full history must not prevent selecting the uploaded icon.
    }
  }

  return { key, list, remember };
}
