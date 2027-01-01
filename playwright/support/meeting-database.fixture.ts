import client from 'axios';
import { parse } from 'uuid';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { getAxios } from '@/application/services/js-services/http/core';
import { AccessLevel, DatabaseViewLayout, Types, type View, ViewLayout, type YDoc } from '@/application/types';
import { database_blob } from '@/proto/database_blob';

export type MeetingFixtureSource = {
  databaseId: string;
  viewId: string;
  containerId: string;
  rowId: string;
  name: string;
  rowTitle: string;
  empty?: boolean;
  extraRows?: { id: string; title: string }[];
};

const map = (value: Record<string, unknown>) => new Y.Map(Object.entries(value));
const array = (items: unknown[]) => Y.Array.from(items);

// Supply native Yjs + blob data at Grid's normal document boundaries.
function sourceFixture(
  { databaseId, viewId, containerId, rowId, name, rowTitle, empty, extraRows = [] }: MeetingFixtureSource,
  index: number
) {
  const records = empty ? [] : [{ id: rowId, title: rowTitle }, ...extraRows];
  const created = Math.floor(Date.now() / 1000) - index * 86400;
  const tab: View = {
    view_id: viewId,
    parent_view_id: containerId,
    name: 'Grid',
    layout: ViewLayout.Grid,
    extra: { is_space: false, database_id: databaseId },
    icon: null,
    is_private: true,
    is_published: false,
    children: [],
  };
  const container: View = {
    ...tab,
    parent_view_id: 'workspace',
    view_id: containerId,
    name,
    extra: { is_space: false, database_id: databaseId, is_database_container: true, database_kind: 'meeting' },
    children: [tab],
  };
  const db = new Y.Doc({ guid: databaseId });
  const fields = {
    title: FieldType.RichText,
    attendees: FieldType.Person,
    created: FieldType.CreatedTime,
    external: FieldType.RichText,
    hidden: FieldType.RichText,
  };
  const ids = Object.keys(fields);
  const view = map({
    id: viewId,
    database_id: databaseId,
    layout: DatabaseViewLayout.Grid,
    name: 'Meetings',
    field_orders: array(ids.map((id) => ({ id }))),
    row_orders: array(records.map(({ id }) => ({ id, height: 40 }))),
    field_settings: map(
      Object.fromEntries(ids.map((id) => [id, map({ width: id === 'title' ? 300 : 190, visibility: 0 })]))
    ),
    filters: array([]),
    sorts: array([]),
    groups: array([]),
    layout_settings: map({}),
  });

  db.getMap('data').set(
    'database',
    map({
      id: databaseId,
      views: map({ [viewId]: view }),
      metas: map({ 'meeting_field:Attendees': 'attendees', 'meeting_field:External attendees': 'external' }),
      fields: map(
        Object.fromEntries(
          Object.entries(fields).map(([id, ty]) => [
            id,
            map({
              id,
              ty,
              name: id,
              is_primary: id === 'title',
              type_option: map({}),
            }),
          ])
        )
      ),
    })
  );
  const rows = records.map(({ id, title: text }, offset) => {
    const row = new Y.Doc({ guid: `${databaseId}_rows_${id}` });
    const title = map({ field_type: FieldType.RichText, data: text });

    row.getMap('data').set(
      'data',
      map({
        id,
        database_id: databaseId,
        height: 40,
        created_at: created - offset,
        last_modified: created - offset,
        cells: map({ title, external: map({ field_type: FieldType.RichText, data: 'Guest A' }) }),
      })
    );

    // Simulate a change arriving on the existing row collab.
    if (index === 0 && offset === 0) {
      window.addEventListener('test-meeting-title', (event) => {
        title.set('data', (event as CustomEvent<string>).detail);
      });
    }

    return row as YDoc;
  });

  const axios = getAxios()!;
  const adapter = axios.defaults.adapter;

  axios.defaults.adapter = async (config) => {
    if (!config.url?.endsWith(`/database/${databaseId}/blob/diff`)) {
      return client.getAdapter(adapter)(config);
    }

    const data = database_blob.DatabaseBlobDiffResponse.encode({
      status: database_blob.DiffStatus.READY,
      page: { hasMore: false, restartRequired: false },
      updates: rows.map((row, i) => ({
        rowId: parse(records[i].id),
        rid: { timestamp: 1, seqNo: i + 1 },
        docState: { docState: Y.encodeStateAsUpdate(row), encoderVersion: 1 },
      })),
    }).finish();

    return { status: 200, statusText: 'OK', headers: {}, config, data };
  };

  return {
    tab,
    container,
    db: db as YDoc,
    viewId,
    rows,
    objectPermissions: {
      [viewId]: {
        object_id: databaseId,
        collab_type: Types.Database,
        governing_view_id: viewId,
        access_level: AccessLevel.FullAccess,
        can_read: true,
        can_write: true,
        can_comment: true,
        can_share: true,
      },
    },
  };
}

export function meetingDatabaseFixture() {
  const fixtures = (window as Window & { meetingSources?: MeetingFixtureSource[] }).meetingSources ?? [];
  const sources = fixtures.map(sourceFixture);

  return {
    databases: new Map(sources.map((s) => [s.viewId, s.db])),
    rows: new Map(sources.flatMap((s) => s.rows).map((row) => [row.guid, row])),
    views: new Map(sources.flatMap((s) => [s.container, s.tab]).map((v) => [v.view_id, v])),
    outline: sources.map((s) => s.container),
    objectPermissions: Object.fromEntries(sources.map((s) => [s.viewId, s.objectPermissions[s.viewId]])),
  };
}
