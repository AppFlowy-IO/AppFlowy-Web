import { v5 as uuidv5, validate as validUuid, NIL } from 'uuid';
import * as Y from 'yjs';

import { CommittedRowActivationError } from '@/application/database-yjs/creation/create-row';
import { FieldType } from '@/application/database-yjs/database.type';
import { createRowInRelatedDatabase } from '@/application/database-yjs/dispatch/relation';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import type { TemplateCellValue } from '@/application/database-yjs/template/types';
import { getMentionableUsers } from '@/application/services/domains/workspace';
import {
  createBlock,
  getBlock,
  getPageId,
  getText,
  initializeDocumentStructure,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import {
  BlockType,
  MentionPersonRole,
  View,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { throwIfAborted } from '@/application/utils/shared-request';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import type { calendarAttendees, calendarMeetingPage, MeetingGridDestination } from './meeting-page-payload';

type CalendarPage = ReturnType<typeof calendarMeetingPage>;

type Attendees = ReturnType<typeof calendarAttendees>;

// Never infer a People field or choose between two properties with the same name.
function uniqueField(database: YDatabase, name: string, type: FieldType) {
  const fields = Array.from(database.get(YjsDatabaseKey.fields).entries());
  const matches = fields.filter(([, field]) => field.get(YjsDatabaseKey.name)?.trim().toLowerCase() === name);
  const [id, field] = matches[0] ?? [];

  if (matches.length === 1 && !field.get(YjsDatabaseKey.is_primary) && Number(field.get(YjsDatabaseKey.type)) === type)
    return id;
}

async function workspaceMembers(workspaceId: string, signal: AbortSignal) {
  // A missing directory or ambiguous address stays readable as text. A calendar
  // display name is never evidence of membership and must not be parsed for an ID.
  const directory = await getMentionableUsers(workspaceId, signal).catch(() => []);
  const members = new Map<string, string | null>();

  throwIfAborted(signal);
  for (const { email, uid, role, person_id: id } of directory) {
    if (
      role !== MentionPersonRole.Member ||
      !email?.includes('@') ||
      !canonicalizeUserUid(uid) ||
      !validUuid(id) ||
      id === NIL
    )
      continue;
    const key = email.trim().toLowerCase();

    members.set(key, members.has(key) && members.get(key) !== id ? null : id);
  }

  return members;
}

function meetingProperties(
  database: YDatabase,
  page: CalendarPage,
  people: Attendees,
  members?: Map<string, string | null>
) {
  const cells: Record<string, TemplateCellValue> = {};
  const source = page.page_data.children[0];
  const date = uniqueField(database, 'date', FieldType.DateTime);
  const start = source.data.scheduled_start_time ?? source.data.created_at;

  if (date) cells[date] = { type: 'date_time', value: Math.floor(Date.parse(start) / 1000), includeTime: true };
  if (!people.length) return cells;

  const legacy = uniqueField(database, 'attendees', FieldType.RichText);
  const attendees = uniqueField(database, 'attendees', FieldType.Person);

  if (legacy) cells[legacy] = { type: 'text', value: people.map(({ label }) => label).join(', ') };
  if (!attendees) return cells;

  const single = getTypeOptions(database.get(YjsDatabaseKey.fields).get(attendees))?.get(
    YjsDatabaseKey.is_single_select
  );
  const external = uniqueField(database, 'external attendees', FieldType.RichText);
  const ids = new Set<string>();
  const labels: string[] = [];

  for (const { email, label } of people) {
    const id = members?.get(email);

    if (id && ids.has(id)) continue;
    if (id && (!single || !ids.size)) ids.add(id);
    else labels.push(label);
  }

  if (ids.size) cells[attendees] = { type: 'person', value: [...ids] };
  if (external && labels.length) cells[external] = { type: 'text', value: labels.join(', ') };
  return cells;
}

// Materialize the same meeting subtree used for an ordinary page. The document
// and title go through the existing atomic row path without applying a default template.
function meetingRowDocument(rowId: string, page: CalendarPage, defaultCells: Record<string, TemplateCellValue>) {
  const documentId = uuidv5('document_id', rowId);
  const doc = new Y.Doc({ guid: documentId }) as YDoc;

  try {
    initializeDocumentStructure(doc, false, documentId);
    const root = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
    const parent = getBlock(getPageId(root), root);
    const source = page.page_data.children[0];
    const meeting = createBlock(root, { ty: BlockType.AIMeetingBlock, data: source.data });

    updateBlockParent(root, meeting, parent, 0);
    source.children.forEach((section, index) => {
      const block = createBlock(root, { ty: section.type, data: {} });

      updateBlockParent(root, block, meeting, index);
      section.children.forEach((item, position) => {
        const paragraph = createBlock(root, { ty: BlockType.Paragraph, data: {} });

        updateBlockParent(root, paragraph, block, position);
        getText(paragraph.get(YjsEditorKey.block_external_id), root).applyDelta(item.data.delta);
      });
    });

    return {
      documentState: Y.encodeStateAsUpdate(doc),
      template: {
        templateId: rowId,
        docViewId: documentId,
        name: page.name,
        isDocumentEmpty: false,
        embeddedDatabases: [],
        defaultCells,
        createdAtMs: 0,
        updatedAtMs: 0,
      },
    };
  } finally {
    doc.destroy();
  }
}

async function publishMeetingRow(viewId: string, create: () => Promise<string | null>) {
  let rowId: string | null;

  try {
    rowId = await create();
  } catch (error) {
    // The server already saved this meeting. Never retry it with a second row ID.
    if (!(error instanceof CommittedRowActivationError)) throw error;
    rowId = error.rowId;
  }

  if (!rowId) throw new Error('Meeting row creation is unavailable');
  return { viewId, rowId, documentId: uuidv5('document_id', rowId) };
}

export async function prepareMeetingRow(
  operations: AppOperationsContextType,
  workspaceId: string,
  view: View,
  databaseId: string,
  page: CalendarPage,
  people: Attendees,
  signal: AbortSignal,
  createFromTemplate?: MeetingGridDestination['createFromTemplate']
) {
  if (createFromTemplate) return () => publishMeetingRow(view.view_id, () => createFromTemplate(page.name));

  const databaseDoc = await operations.loadView(view.view_id, false, false, {
    signal,
    databaseId,
    databaseMetadataOnly: true,
    preserveViewMetadata: true,
  });
  const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
  const primaryFieldId = getPrimaryFieldId(database);

  if (!primaryFieldId || database.get(YjsDatabaseKey.id) !== databaseId) throw new Error('Meeting database changed');
  const members =
    people.length && uniqueField(database, 'attendees', FieldType.Person)
      ? await workspaceMembers(workspaceId, signal)
      : undefined;

  return () =>
    publishMeetingRow(view.view_id, () =>
      createRowInRelatedDatabase({
        workspaceId,
        sourceViewId: view.view_id,
        relatedDatabaseDoc: databaseDoc,
        primaryFieldId,
        primaryText: page.name,
        loadViewMeta: operations.loadViewMeta,
        createRow: operations.createRow,
        bindViewSync: operations.bindViewSync,
        assertCurrent: () => throwIfAborted(signal),
        initialDocument: (id) => meetingRowDocument(id, page, meetingProperties(database, page, people, members)),
      })
    );
}
