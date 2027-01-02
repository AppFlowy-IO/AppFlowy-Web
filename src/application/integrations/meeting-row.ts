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

import { formatMeetingAttendees, meetingField } from './meeting-field';

import type { calendarAttendees, calendarMeetingPage, MeetingGridDestination } from './meeting-page-payload';

type CalendarPage = ReturnType<typeof calendarMeetingPage>;

type Attendees = ReturnType<typeof calendarAttendees>;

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
  const date = meetingField(database, 'Date', FieldType.DateTime)?.[0];
  const start = source.data.scheduled_start_time ?? source.data.created_at;

  if (date) cells[date] = { type: 'date_time', value: Math.floor(Date.parse(start) / 1000), includeTime: true };
  if (!people.length) return cells;

  const attendeeField = meetingField(database, 'Attendees', FieldType.RichText, FieldType.Person);

  if (!attendeeField) return cells;
  const [attendees, field] = attendeeField;

  if (Number(field.get(YjsDatabaseKey.type)) === FieldType.RichText) {
    cells[attendees] = { type: 'text', value: formatMeetingAttendees(people.map(({ label }) => label)) };
    return cells;
  }

  const single = getTypeOptions(field)?.get(YjsDatabaseKey.is_single_select);
  const external = meetingField(database, 'External attendees', FieldType.RichText)?.[0];
  const ids = new Set<string>();
  const labels: string[] = [];

  for (const { email, label } of people) {
    const id = members?.get(email);

    if (id && ids.has(id)) continue;
    if (id && (!single || !ids.size)) ids.add(id);
    else labels.push(label);
  }

  if (ids.size) cells[attendees] = { type: 'person', value: [...ids] };
  if (external && labels.length) cells[external] = { type: 'text', value: formatMeetingAttendees(labels) };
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
  actorUid?: string | null,
  createFromTemplate?: MeetingGridDestination['createFromTemplate']
) {
  if (createFromTemplate) {
    return (beforeCreate?: () => void) => {
      beforeCreate?.();
      return publishMeetingRow(view.view_id, () => createFromTemplate(page.name));
    };
  }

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
    people.length && meetingField(database, 'Attendees', FieldType.Person)
      ? await workspaceMembers(workspaceId, signal)
      : undefined;

  return (beforeCreate?: () => void) => {
    let dispatched = false;

    return publishMeetingRow(view.view_id, () =>
      createRowInRelatedDatabase({
        workspaceId,
        actorUid,
        sourceViewId: view.view_id,
        relatedDatabaseDoc: databaseDoc,
        primaryFieldId,
        primaryText: page.name,
        loadViewMeta: operations.loadViewMeta,
        createRow: operations.createRow,
        bindViewSync: operations.bindViewSync,
        // Once sent, let the receipt reach the occurrence publisher. The
        // atomic owner still checks account, workspace and database generation.
        assertCurrent: () => {
          if (!dispatched) throwIfAborted(signal);
        },
        onDispatch: () => {
          // A retry sends the same command, but the reservation can expire between attempts.
          beforeCreate?.();
          dispatched = true;
        },
        initialDocument: (id) => meetingRowDocument(id, page, meetingProperties(database, page, people, members)),
      })
    );
  };
}
