import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { View } from '@/application/types';
import { isRecordNotFoundError } from '@/application/utils/error-utils';

import { getRowDocumentSourceFromView, rowDocumentIdFromRowId } from './lifecycle';

/** A row as a favorite, a notification, a mention or a link stores it. */
interface StoredRow {
  viewId: string;
  rowId: string;
  /** Without it the page of the row names the database, if the row has a page. */
  databaseId?: string;
}

export interface RowViewLookup {
  loadView: (viewId: string) => Promise<View | null>;
  /** `goneViewId` tells that this view was deleted, so what still names it is outdated. */
  getViewIdFromDatabaseId?: (databaseId: string, goneViewId?: string) => Promise<string | null>;
}

/** Another view of the database of the row, or null if the database is unknown or cannot be opened. */
export async function loadOtherRowView(
  { viewId, rowId, databaseId }: StoredRow,
  { loadView, getViewIdFromDatabaseId }: RowViewLookup
): Promise<View | null> {
  if (!getViewIdFromDatabaseId) return null;

  try {
    const rowDatabaseId =
      databaseId ?? getRowDocumentSourceFromView(await loadView(rowDocumentIdFromRowId(rowId)))?.database_id;
    const otherViewId = rowDatabaseId && (await getViewIdFromDatabaseId(rowDatabaseId, viewId));

    return otherViewId && otherViewId !== viewId ? await loadView(otherViewId) : null;
  } catch {
    return null;
  }
}

/**
 * Loads the view that was stored with a row. The view can be gone while the row is still there, for
 * example after the widget of a dashboard was removed. Another view of the database opens the row
 * then. Any other failure stays a failure.
 */
export async function loadStoredRowView(stored: StoredRow, lookup: RowViewLookup): Promise<View> {
  try {
    const view = await lookup.loadView(stored.viewId);

    if (!view) throw new ViewMetadataError('not_found');
    return view;
  } catch (error) {
    const isGone = error instanceof ViewMetadataError || isRecordNotFoundError(error);
    const otherView = isGone ? await loadOtherRowView(stored, lookup) : null;

    if (!otherView) throw error;
    return otherView;
  }
}
