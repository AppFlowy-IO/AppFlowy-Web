import { DatabaseNodeData, type LinkedDatabaseSource, View } from '@/application/types';
import { isDashboardOwnedView, isDatabaseContainer, isDatabaseLayout, isEmbeddedDatabaseViewWithoutChildren } from '@/application/view-utils';
import { getErrorDiagnostic } from '@/utils/errors';

/**
 * Utility functions for database block view_ids operations
 * with backward compatibility for legacy view_id field.
 */

/**
 * Get view IDs from database node data with backward compatibility.
 * Checks for new view_ids array first, then falls back to legacy view_id.
 */
export function getViewIds(data: DatabaseNodeData): string[] {
  // Check for new view_ids array first
  if (data.view_ids && Array.isArray(data.view_ids) && data.view_ids.length > 0) {
    return data.view_ids;
  }

  // Fallback to legacy single view_id
  if (data.view_id) {
    return [data.view_id];
  }

  return [];
}

export function hasLegacyTabMembership(data: DatabaseNodeData): boolean {
  return Boolean(data.view_id) && !Array.isArray(data.view_ids);
}

/** Older Desktop blocks stored one ID and kept their other tabs directly beneath it in Folder order. */
export function getLegacyTabIds(primary: View, databaseId: string | undefined): string[] {
  const children = (primary.children ?? []).filter((child) =>
    child.view_id && (!child.parent_view_id || child.parent_view_id === primary.view_id) &&
    isDatabaseLayout(child.layout) && !isDashboardOwnedView(child) &&
    (!isDatabaseContainer(child) || isEmbeddedDatabaseViewWithoutChildren(child)) &&
    (!databaseId || !child.extra?.database_id || child.extra.database_id === databaseId)
  );

  return [...new Set([primary.view_id, ...children.map((child) => child.view_id)])];
}

/**
 * Get the primary (first) view ID from database node data.
 */
export function getPrimaryViewId(data: DatabaseNodeData): string | undefined {
  const viewIds = getViewIds(data);

  return viewIds.length > 0 ? viewIds[0] : undefined;
}

/**
 * Check if database node data has any view IDs.
 */
export function hasViewIds(data: DatabaseNodeData): boolean {
  return getViewIds(data).length > 0;
}

/**
 * Create database node data with view_ids array format.
 * Automatically deduplicates view IDs while preserving order.
 */
export function createDatabaseNodeData(params: {
  parentId: string;
  viewIds: string[];
  databaseId?: string;
}): DatabaseNodeData {
  // Deduplicate view IDs while preserving order
  const uniqueViewIds = [...new Set(params.viewIds)];

  return {
    parent_id: params.parentId,
    view_ids: uniqueViewIds,
    view_id: uniqueViewIds[0],
    database_id: params.databaseId,
  };
}

export function createDatabaseDuplicatePlaceholderData(parentId?: string): DatabaseNodeData {
  return {
    parent_id: parentId,
    view_ids: [],
    is_database_duplicate_placeholder: true,
  };
}

export function isDatabaseDuplicatePlaceholder(data: DatabaseNodeData): boolean {
  return data.is_database_duplicate_placeholder === true;
}

/**
 * Data of a database block whose view is still being made: the block shows a
 * loading placeholder until it gets its view. Desktop writes exactly this data
 * for its own loading blocks, so each client shows the other's as loading. No
 * `database_id`: the block would look for a view to recover.
 */
export function createLoadingDatabaseNodeData(parentId: string): DatabaseNodeData {
  return {
    parent_id: parentId,
    is_loading: true,
  };
}

export function isLoadingDatabaseBlock(data: DatabaseNodeData): boolean {
  return data.is_loading === true;
}

/**
 * Add a view ID to existing database node data (returns new data object).
 */
export function addViewId(data: DatabaseNodeData, viewId: string): DatabaseNodeData {
  const currentIds = [...getViewIds(data)];

  if (!currentIds.includes(viewId)) {
    currentIds.push(viewId);
  }

  return {
    ...data,
    view_ids: currentIds,
    view_id: currentIds[0],
  };
}

/**
 * Remove a view ID from existing database node data (returns new data object).
 */
export function removeViewId(data: DatabaseNodeData, viewId: string): DatabaseNodeData {
  const currentIds = getViewIds(data).filter((id) => id !== viewId);

  return {
    ...data,
    view_ids: currentIds,
    view_id: currentIds[0],
  };
}

/**
 * Replace embedded database view IDs while preserving the callback's exact order.
 *
 * The tab bar is a runtime projection and may briefly be empty while Folder
 * metadata is loading. It must not erase the block's last durable view id;
 * an explicitly deleted last view remains as a tombstone for the deleted-view
 * UI until the user removes the block itself.
 */
export function replaceViewIds(data: DatabaseNodeData, viewIds: string[]): DatabaseNodeData {
  const uniqueViewIds = Array.from(new Set(viewIds.filter(Boolean)));

  if (uniqueViewIds.length === 0 && getViewIds(data).length > 0) {
    return data;
  }

  return {
    ...data,
    view_ids: uniqueViewIds,
    view_id: uniqueViewIds[0],
  };
}

/**
 * Parse database node data from JSON string with backward compatibility.
 */
export function parseDatabaseNodeData(jsonString: string): DatabaseNodeData {
  try {
    const data = JSON.parse(jsonString) as DatabaseNodeData;

    return data;
  } catch {
    return {};
  }
}

/**
 * Serialize database node data to JSON string.
 */
export function serializeDatabaseNodeData(data: DatabaseNodeData): string {
  return JSON.stringify(data);
}

const VIEW_GONE_MESSAGE_PATTERN = /\b(not\s*found|not\s*exist)\b/i;

/**
 * True when a view fetch failed because the record no longer exists on the
 * server (RecordNotFound = -2 / HTTP 404, RecordDeleted = -4 / HTTP 410),
 * as opposed to a transient network/server error.
 */
export function isViewGoneError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const { code, httpStatus } = error as {
    code?: number;
    httpStatus?: number;
  };

  if (httpStatus === 404 || httpStatus === 410) return true;
  if (code === 404 || code === -2 || code === -4) return true;

  return VIEW_GONE_MESSAGE_PATTERN.test(getErrorDiagnostic(error));
}

/** Untrusted block data cannot bind one view to two databases. Preserve
 * object identity so tab edits can update the exact source we rendered. */
export function getLinkedSources(data: DatabaseNodeData): LinkedDatabaseSource[] {
  if (!data.database_id || !Array.isArray(data.linked_sources)) return [];
  const databases = new Set([data.database_id]);
  const views = new Set(getViewIds(data));

  return data.linked_sources.filter((source) => {
    if (!source || typeof source.database_id !== 'string' || !source.database_id || databases.has(source.database_id)) return false;
    const ids = source.view_ids;

    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !id || typeof id !== 'string' || views.has(id))) return false;
    if (new Set(ids).size !== ids.length) return false;
    databases.add(source.database_id);
    ids.forEach((id) => views.add(id));
    return true;
  });
}

/** A re-linked database can have the same ID with new view settings. Only
 * detach the views in the confirmation, preserving concurrent sibling edits. */
export function detachLinkedSource(data: DatabaseNodeData, expected: LinkedDatabaseSource): DatabaseNodeData | null {
  const sources = getLinkedSources(data);
  const target = sources.find((source) => source.database_id === expected.database_id);

  if (
    !target ||
    sources.length !== data.linked_sources?.length ||
    target.view_ids.length !== expected.view_ids.length ||
    target.view_ids.some((id, index) => id !== expected.view_ids[index])
  ) {
    return null;
  }

  const next: DatabaseNodeData = { ...data, linked_sources: sources.filter((source) => source !== target) };

  if (!next.linked_sources?.length) delete next.linked_sources;
  return next;
}
