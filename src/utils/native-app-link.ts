import { configuredCloudURL } from '@/utils/runtime-config';
import { normalizeAppRouteId, openAppFlowySchema } from '@/utils/url';

interface WorkspaceTarget {
  workspaceId?: string;
  email?: string | null;
}

interface PageTarget extends WorkspaceTarget {
  viewId?: string;
  searchParams: URLSearchParams;
}

// A browser session may use /_af on a different domain from the native API.
// Only deployment configuration may identify that API. Never forward the page URL.
function workspaceParams({ workspaceId, email }: WorkspaceTarget): URLSearchParams | undefined {
  const workspace = workspaceId && normalizeAppRouteId(workspaceId);

  if (!workspace || !email?.trim()) return;

  try {
    const configured = configuredCloudURL().trim();

    if (!/^(?:https?:\/\/|\/(?![\\/]))/i.test(configured)) return;
    const url = new URL(configured, window.location.origin);

    if (url.username || url.password || url.search || url.hash) return;

    return new URLSearchParams({ workspace_id: workspace, email, server_origin: url.origin });
  } catch {
    return;
  }
}

export function nativeInvitationLink(target: WorkspaceTarget): string | undefined {
  const params = workspaceParams(target);

  if (params) return `${openAppFlowySchema}invitation-callback?${params}`;
}

export function nativePageLink({ viewId, searchParams, ...target }: PageTarget): string | undefined {
  const view = viewId && normalizeAppRouteId(viewId);
  const params = workspaceParams(target);

  if (!view || !params) return;
  params.set('view_id', view);

  const rowId = searchParams.get('r');
  const blockId = searchParams.get('blockId');

  // Some older links have opaque row or block IDs. Preserve their spelling.
  const identifier = /^[\w-]{1,128}$/;

  if (rowId && !identifier.test(rowId)) return;
  if (rowId) params.set('row_id', rowId);
  if (blockId && identifier.test(blockId)) params.set('block_id', blockId);

  return `${openAppFlowySchema}open-page?${params}`;
}
