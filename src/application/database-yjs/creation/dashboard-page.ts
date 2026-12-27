import i18next, { t } from 'i18next';

import type { CreateDatabasePageRequest, GridFieldNames } from '@/application/atomic-creation';
import { DatabaseViewLayout, ViewLayout, YDatabase, YjsDatabaseKey } from '@/application/types';

import { initializeDashboardLayoutSetting } from '../dashboard-layout';
import { FieldType } from '../database.type';
import { blankTemplateDatabase, makeDraftView } from '../template/draft-layout';

import { encodeCreationCollab } from './encoded-collab';
import { archivedRowDocument, databaseDocument } from './row-template-graph-data';

import type * as Y from 'yjs';

function encodeSeed(doc: Y.Doc): string {
  try {
    return encodeCreationCollab(doc);
  } finally {
    doc.destroy();
  }
}

/** Keep the canonical row store a Grid, independently of the first visible tab. */
export function createDashboardPageRequest(
  page: Pick<CreateDatabasePageRequest, 'request_id' | 'parent_view_id' | 'container_id' | 'name' | 'position' | 'is_embedded'>,
  names?: GridFieldNames
): CreateDatabasePageRequest {
  const gridName = i18next.isInitialized ? t('grid.menuName', { defaultValue: 'Grid' }) : 'Grid';
  const dashboardName = i18next.isInitialized ? t('dashboard.menuName', { defaultValue: 'Dashboard' }) : 'Dashboard';
  const archive = blankTemplateDatabase(DatabaseViewLayout.Grid, gridName);
  const { database_id, rows, fields } = archive;
  const grid = archive.views[0];
  const dashboard = makeDraftView(archive, DatabaseViewLayout.Dashboard, dashboardName);

  if (names) {
    for (const field of fields) {
      if (field.is_primary) field.name = names.name;
      else if (field.field_type === FieldType.SingleSelect) field.name = names.type;
      else if (field.field_type === FieldType.Checkbox) field.name = names.done;
    }
  }

  grid.embedded = page.is_embedded;
  dashboard.embedded = page.is_embedded;
  const ids = new Map(rows.map((row) => [String(row.id), String(row.id)]));
  const doc = databaseDocument(archive, [grid, dashboard], database_id, ids);
  const database = doc.getMap('data').get('database') as YDatabase;

  initializeDashboardLayoutSetting(database.get(YjsDatabaseKey.views).get(dashboard.id));
  return {
    ...page,
    database_id,
    primary_view_id: dashboard.id,
    views: [
      { view_id: dashboard.id, name: dashboardName, layout: ViewLayout.Dashboard },
      { view_id: grid.id, name: gridName, layout: ViewLayout.Grid },
    ],
    database: encodeSeed(doc),
    rows: rows.map((row) => {
      const row_id = String(row.id);

      return { row_id, collab: encodeSeed(archivedRowDocument(row, undefined, row_id, database_id, ids, fields)) };
    }),
  };
}
