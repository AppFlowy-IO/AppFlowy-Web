import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { CommittedRowActivationError } from '@/application/database-yjs/creation/create-row';
import { FieldType } from '@/application/database-yjs/database.type';
import { createRowInRelatedDatabase } from '@/application/database-yjs/dispatch/relation';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import type { TemplateCellValue } from '@/application/database-yjs/template/types';
import {
  createBlock,
  getBlock,
  getPageId,
  getText,
  initializeDocumentStructure,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { BlockType, View, YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import type { calendarMeetingPage } from './meeting-page';

type CalendarPage = ReturnType<typeof calendarMeetingPage>;

// Match Desktop's meeting_database::cells. Never infer a People field or
// pick between two properties that happen to have the same name.
function meetingProperties(database: YDatabase, page: CalendarPage, people: string[]) {
  const fields = Array.from(database.get(YjsDatabaseKey.fields).entries());
  const unique = (name: string, type: FieldType) => {
    const matches = fields.filter(([, field]) => field.get(YjsDatabaseKey.name)?.trim().toLowerCase() === name);
    const [id, field] = matches[0] ?? [];

    if (matches.length === 1 && !field.get(YjsDatabaseKey.is_primary) && Number(field.get(YjsDatabaseKey.type)) === type)
      return id;
  };

  const cells: Record<string, TemplateCellValue> = {};
  const source = page.page_data.children[0];
  const date = unique('date', FieldType.DateTime);
  const attendees = unique('attendees', FieldType.RichText);

  if (date)
    cells[date] = { type: 'date_time', value: Math.floor(Date.parse(source.data.date) / 1000), includeTime: true };
  if (attendees && people.length) cells[attendees] = { type: 'text', value: people.join(', ') };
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

export async function prepareMeetingRow(
  operations: AppOperationsContextType,
  workspaceId: string,
  view: View,
  databaseId: string,
  page: CalendarPage,
  people: string[],
  signal: AbortSignal
) {
  const databaseDoc = await operations.loadView(view.view_id, false, false, {
    signal,
    databaseId,
    databaseMetadataOnly: true,
    preserveViewMetadata: true,
  });
  const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
  const primaryFieldId = getPrimaryFieldId(database);

  if (!primaryFieldId || database.get(YjsDatabaseKey.id) !== databaseId) throw new Error('Meeting database changed');
  return async () => {
    let rowId: string | null;

    try {
      rowId = await createRowInRelatedDatabase({
        workspaceId,
        sourceViewId: view.view_id,
        relatedDatabaseDoc: databaseDoc,
        primaryFieldId,
        primaryText: page.name,
        loadViewMeta: operations.loadViewMeta,
        createRow: operations.createRow,
        bindViewSync: operations.bindViewSync,
        assertCurrent: () => throwIfAborted(signal),
        initialDocument: (id) => meetingRowDocument(id, page, meetingProperties(database, page, people)),
      });
    } catch (error) {
      // The server already saved this meeting. Never retry it with a second row ID.
      if (!(error instanceof CommittedRowActivationError)) throw error;
      rowId = error.rowId;
    }

    if (!rowId) throw new Error('Meeting row creation is unavailable');
    return { viewId: view.view_id, rowId, documentId: uuidv5('document_id', rowId) };
  };
}
