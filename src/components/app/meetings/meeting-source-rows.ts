import { v5 as uuidv5, validate as validUuid } from 'uuid';

import { FieldType } from '@/application/database-yjs/database.type';
import { decodeCellToText } from '@/application/database-yjs/decode';
import {
  captureRowDocRevision,
  hasRowDocRevision,
  type RowDocRevision,
} from '@/application/database-yjs/row-doc-revision';
import { getInlineViewRowOrders, materializeVisibleRowOrders } from '@/application/database-yjs/row-order-visibility';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import {
  MentionablePerson,
  type View,
  YDatabase,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey as Key,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { getPersonIndex } from '@/components/database/components/cell/person/personIndex';
import { getMentionableUserIndex } from '@/components/database/components/cell/person/useMentionableUsers';

export interface MeetingSource {
  databaseId: string;
  viewId: string;
  name: string;
  // Keep folder icons once per source, outside the row data sent to the query worker.
  display?: Pick<View, 'extra' | 'icon' | 'layout'>;
}

export interface MeetingRecord {
  databaseId: string;
  viewId: string;
  rowId: string;
  title: string;
  attendees: string[];
  createdTime: number;
  filedIn: string;
  canTrash: boolean;
  editedTime?: number;
  visitedTime?: number;
  createdBy?: string;
  editedBy?: string;
}

// Membership and tombstones come from the original database. A source's own
// saved filters, grouping and sort do not apply to this aggregate.
export function visibleRows(database: YDatabase, viewId: string) {
  const orders = database.get(Key.views)?.get(viewId)?.get(Key.row_orders);

  return materializeVisibleRowOrders(orders?.toArray(), getInlineViewRowOrders(database)?.toArray());
}

export function matchingRow(doc: YDoc | undefined, databaseId: string, rowId: string): YDatabaseRow | undefined {
  const root = doc?.getMap(YjsEditorKey.data_section) as YSharedRoot | undefined;
  const row = root?.get(YjsEditorKey.database_row);

  return row?.get(Key.id) === rowId && row.get(Key.database_id) === databaseId ? row : undefined;
}

function label(person?: MentionablePerson) {
  return person?.name?.trim() || person?.email?.trim() || undefined;
}

// Match server-issued IDs across renames and avoid guessing when two legacy
// fields have the same name. No relation data is needed for Filed in.
function attendeeField(database: YDatabase, name: string) {
  const dbId = database.get(Key.id);
  const fields = Array.from(database.get(Key.fields)?.entries() ?? []);
  const meta: { get(key: string): unknown } | undefined = database.get(Key.metas);
  const fixedId = meta?.get(`meeting_field:${name}`) ?? (validUuid(dbId) && uuidv5(`meeting_field:${name}:`, dbId));
  const candidates = fields.filter(
    ([, field]) =>
      !field.get(Key.is_primary) && [FieldType.RichText, FieldType.Person].includes(Number(field.get(Key.type)))
  );
  const fixed = candidates.find(([id]) => id === fixedId);

  if (fixed) return fixed;
  const named = candidates.filter(([, field]) => field.get(Key.name)?.trim().toLowerCase() === name.toLowerCase());

  return named.length === 1 ? named[0] : undefined;
}

// Live batches and isolated edits can trigger many passes over the same large
// source. Keep decoded cells until their document or schema changes.
export function meetingRowReader(
  database: YDatabase,
  source: MeetingSource,
  users: readonly MentionablePerson[],
  canTrash: boolean
) {
  const cache = new WeakMap<YDoc, { schema: RowDocRevision; revision: RowDocRevision; record: MeetingRecord }>();
  let schema: RowDocRevision | undefined;
  let decode: ReturnType<typeof rowDecoder>;

  return (doc: YDoc, row: YDatabaseRow) => {
    if (!database.doc) return;
    const currentSchema = captureRowDocRevision(database.doc);

    if (schema !== currentSchema) {
      schema = currentSchema;
      decode = rowDecoder(database, source, users, canTrash);
    }

    const cached = cache.get(doc);

    if (cached && cached.schema === schema && hasRowDocRevision(doc, cached.revision)) return cached.record;
    const record = decode(row);

    if (record) cache.set(doc, { schema, revision: captureRowDocRevision(doc), record });
    return record;
  };
}

function rowDecoder(database: YDatabase, source: MeetingSource, users: readonly MentionablePerson[], canTrash: boolean) {
  const primaryId = getPrimaryFieldId(database);
  const primary = primaryId && database.get(Key.fields).get(primaryId);
  const people = [attendeeField(database, 'Attendees'), attendeeField(database, 'External attendees')];
  const byPersonId = getPersonIndex(users);
  const byUid = getMentionableUserIndex(users);

  return (row: YDatabaseRow): MeetingRecord | undefined => {
    const createdTime = Number(row.get(Key.created_at)) * 1000;

    if (!Number.isFinite(createdTime) || createdTime <= 0) return;
    const editedTime = Number(row.get(Key.last_modified)) * 1000;
    const cells = row.get(Key.cells);
    const titleCell = primaryId && cells?.get(primaryId);
    const attendees: string[] = [];

    for (const entry of people) {
      if (!entry) continue;
      const [id, field] = entry;
      const cell = cells?.get(id);

      if (!cell) continue;
      const data = decodeCellToText(cell, field);

      if (Number(field.get(Key.type)) === FieldType.Person) {
        try {
          const ids: unknown = JSON.parse(data);

          if (Array.isArray(ids)) {
            for (const personId of ids) {
              const name = label(byPersonId.get(personId));

              if (name) attendees.push(name);
            }
          }
        } catch {
          // Keep the note and the external attendees if a legacy cell is malformed.
        }
      } else {
        attendees.push(
          ...data
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        );
      }
    }

    return {
      databaseId: source.databaseId,
      viewId: source.viewId,
      rowId: row.get(Key.id),
      title: primary && titleCell ? decodeCellToText(titleCell, primary) : '',
      attendees,
      createdTime,
      filedIn: source.name,
      canTrash,
      editedTime: Number.isFinite(editedTime) && editedTime > 0 ? editedTime : undefined,
      createdBy: label(byUid.get(canonicalizeUserUid(row.get(Key.created_by)) ?? '')),
      editedBy: label(byUid.get(canonicalizeUserUid(row.get(Key.last_edited_by)) ?? '')),
    };
  };
}
