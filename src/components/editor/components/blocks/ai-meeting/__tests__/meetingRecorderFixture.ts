import { Node } from 'slate';
import * as Y from 'yjs';

import type { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import {
  createBlock,
  getBlock,
  getChildrenArray,
  initializeDocumentStructure,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey, type YSharedRoot } from '@/application/types';

import { initializeMeetingSections, readMeetingData } from '../ai-meeting.import';

export function meetingNote() {
  const doc = new Y.Doc();

  initializeDocumentStructure(doc, false, 'document');
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const page = getBlock(sharedRoot.get(YjsEditorKey.document).get(YjsEditorKey.page_id), sharedRoot);
  const meeting = createBlock(sharedRoot, { ty: BlockType.AIMeetingBlock, data: {} });

  updateBlockParent(sharedRoot, meeting, page, 0);
  const blockId = meeting.get(YjsEditorKey.block_id);
  const editor = { sharedRoot } as YjsEditor;

  initializeMeetingSections(editor, blockId);
  const transcriptId = getChildrenArray(meeting.get(YjsEditorKey.block_children), sharedRoot).get(2);
  const target = { workspaceId: 'work', viewId: 'note', blockId, rowId: 'row', databaseViewId: 'database' };
  const note = { editor, transcriptId };

  return {
    doc,
    target,
    note,
    read: () => readMeetingData(editor, blockId),
    text: () => Node.string(traverseBlock(transcriptId, sharedRoot)!),
  };
}
