import isFQDN from 'validator/lib/isFQDN.js';
import isIP from 'validator/lib/isIP.js';
import isURL from 'validator/lib/isURL.js';

export const downloadPage = 'https://appflowy.com/download';

export const openAppFlowySchema = 'appflowy-flutter://';

export const iosDownloadLink = 'https://apps.apple.com/app/appflowy/id6457261352';
export const androidDownloadLink = 'https://play.google.com/store/apps/details?id=io.appflowy.appflowy';

export const desktopDownloadLink = 'https://appflowy.com/download/#pop';

export function isValidUrl(input: string) {
  return isURL(input, { require_protocol: true, require_host: false });
}

export function isSingleURLText(input: string) {
  const trimmed = input.trim();

  if (!trimmed) return false;
  if (trimmed.split(/\r\n|\r|\n/).filter(Boolean).length !== 1) return false;

  return Boolean(processUrl(trimmed));
}

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_VALUE = new RegExp(`^${UUID_PATTERN}$`, 'i');
const APPFLOWY_PAGE_PATH = /^\/app\/([^/]+)\/([^/]+)\/*$/i;
const APPFLOWY_WORKSPACE_PATH = new RegExp(`^/app/(${UUID_PATTERN})(?:/|$)`, 'i');
const PRESENTATION_JOB_PATH = new RegExp(`^/app/${UUID_PATTERN}/presentation-(?:jobs|exports)/${UUID_PATTERN}$`);

/** Sign-in can resume only a canonical job path built from two normalized IDs. */
export function isPresentationJobPath(pathname: string): boolean {
  return PRESENTATION_JOB_PATH.test(pathname);
}

/** Convert Cloud's supported UUID spellings to the IDs used in workspace navigation and caches. */
export function normalizeAppRouteId(value: string): string | undefined {
  let id = value;

  if (value.startsWith('urn:uuid:')) {
    id = value.slice('urn:uuid:'.length);
  } else if (value.startsWith('{') && value.endsWith('}')) {
    id = value.slice(1, -1);
  } else if (value.length === 32) {
    id = [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
  }

  return UUID_VALUE.test(id) ? id.toLowerCase() : undefined;
}

export interface AppFlowyPageLink {
  workspaceId: string;
  viewId: string;
  blockId?: string;
  rowId?: string;
  databaseViewId?: string;
}

/** Workspace id segment of an /app route pathname, if present. */
export function workspaceIdFromAppPathname(pathname: string): string | undefined {
  return APPFLOWY_WORKSPACE_PATH.exec(pathname)?.[1];
}

/** Even targets a page mention cannot encode (such as a selected tab) are private workspace URLs. */
export function parseAppFlowyPageRoute(input: string, appHostname: string) {
  const normalized = processUrl(input);

  if (!normalized) return;

  try {
    const url = new URL(normalized);

    if (url.hostname !== appHostname) return;

    const match = APPFLOWY_PAGE_PATH.exec(url.pathname);

    if (!match) return;

    // AuthLayout receives decoded params and canonicalizes compact, braced and URN UUIDs.
    const workspaceId = normalizeAppRouteId(decodeURIComponent(match[1]));
    const viewId = normalizeAppRouteId(decodeURIComponent(match[2]));

    if (!workspaceId || !viewId) return;
    // Keep the route recognizable as private even when a native mention
    // cannot encode every part of its destination.
    const keys = Array.from(url.searchParams.keys());
    const ambiguous = Boolean(url.hash || url.username || url.password) ||
      new Set(keys).size !== keys.length || Array.from(url.searchParams.values()).some(value => !value.trim());

    return { workspaceId, viewId, searchParams: url.searchParams, ambiguous };
  } catch {
    return;
  }
}

/**
 * Resolves a page link hosted by this AppFlowy installation.
 *
 * Keeping this semantic distinction at paste time lets page mentions follow
 * live folder metadata (including database tab renames) instead of freezing
 * the database container's HTML title into an external-link preview.
 *
 * Database-row routes keep their row and selected database-view targets so
 * Paste as → Mention can resolve the row title and build a database-row
 * reference. A tab-only target requires a separate parent metadata check.
 */
export function parseAppFlowyPageLink(input: string, appHostname: string): AppFlowyPageLink | undefined {
  const route = parseAppFlowyPageRoute(input, appHostname);

  if (!route || route.ambiguous) return;
  const { workspaceId, viewId, searchParams } = route;
  const blockId = searchParams.get('blockId')?.trim();
  const rowId = searchParams.get('r')?.trim();
  const databaseViewId = searchParams.get('v')?.trim();

  if (rowId) {
    if (blockId) return;
    if (!UUID_VALUE.test(rowId)) return;

    for (const key of searchParams.keys()) {
      if (key !== 'r' && key !== 'v') return;
    }

    if (databaseViewId && !UUID_VALUE.test(databaseViewId)) return;

    return {
      workspaceId,
      viewId,
      rowId,
      ...(databaseViewId ? { databaseViewId } : {}),
    };
  }

  for (const key of searchParams.keys()) {
    if (key !== 'blockId') return;
  }

  return {
    workspaceId,
    viewId,
    ...(blockId ? { blockId } : {}),
  };
}

// Process the URL to make sure it's a valid URL
// If it's not a valid URL(eg: 'appflowy.io' or '192.168.1.2'), we'll add 'https://' to the URL
export function processUrl(input: string) {
  let processedUrl = input;

  if (isValidUrl(input)) {
    return processedUrl;
  }

  if (input.startsWith('http')) {
    return processedUrl;
  }

  if (input.startsWith('localhost')) {
    return `http://${input}`;
  }

  const domain = input.split('/')[0];

  if (isIP(domain) || isFQDN(domain)) {
    processedUrl = `https://${input}`;
    if (isValidUrl(processedUrl)) {
      return processedUrl;
    }
  }

  return;
}

export async function openUrl(url: string, target: string = '_self', features?: string) {
  const newUrl = processUrl(url);

  if (!newUrl) return;

  window.open(newUrl, target, features ?? (target === '_blank' ? 'noopener,noreferrer' : undefined));
}
