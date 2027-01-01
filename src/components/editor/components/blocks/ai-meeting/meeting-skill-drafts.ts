import { type Element, Node } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { slateContentInsertToYData, traverseBlock } from '@/application/slate-yjs/utils/convert';
import { assertDocExists, deleteBlock, getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey } from '@/application/types';

import { isLiveMeeting, readMeetingData, updateMeetingData } from './ai-meeting.import';

type Edit = 'detail' | 'tasks';

// Treat the answer as plain text. The model cannot insert arbitrary rich blocks,
// links or references. Each reviewed task becomes a native unchecked to-do.
export function draftLines(kind: Edit, value: string) {
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  if (kind === 'detail') return lines;

  return Array.from(new Set(lines.map((line) =>
    line.replace(/^(?:(?:[-*+•]|\d+[.)])\s+)?(?:\[[ xX]\]\s*)?/, '').trim()
  ).filter(Boolean)));
}

/** Capture the current target before review. Never replace a peer's intervening edit. */
export function reviewMeetingEdit(editor: YjsEditor, meetingId: string, kind: Edit) {
  const root = editor.sharedRoot;
  const target = kind === 'tasks' ? BlockType.AIMeetingNotesBlock : BlockType.AIMeetingSummaryBlock;
  const section = () => {
    const meeting = getBlock(meetingId, root);

    if (meeting?.get(YjsEditorKey.block_type) !== BlockType.AIMeetingBlock ||
      isLiveMeeting(readMeetingData(editor, meetingId))) return;

    return getChildrenArray(meeting.get(YjsEditorKey.block_children), root).toArray().find((id) => {
      const child = getBlock(id, root);

      return child?.get(YjsEditorKey.block_type) === target && child.get(YjsEditorKey.block_parent) === meetingId;
    });
  };

  const id = section();

  if (!id) return;
  const snapshot = traverseBlock(id, root);

  if (!snapshot) return;

  return (value: string) => {
    if (editor.sharedRoot !== root || section() !== id ||
      JSON.stringify(traverseBlock(id, root)) !== JSON.stringify(snapshot)) return false;
    const children = getChildrenArray(getBlock(id, root).get(YjsEditorKey.block_children), root);
    const existing = new Set(snapshot.children.filter((node) =>
      'type' in node && node.type === BlockType.TodoListBlock
    ).map((node) => Node.string(node).trim()));
    const lines = draftLines(kind, value).filter((line) => kind !== 'tasks' || !existing.has(line));

    if (!lines.length || lines.length > 100 || value.length > 12000) return false;
    const nodes = lines.map((text) => ({
      type: kind === 'tasks' ? BlockType.TodoListBlock : BlockType.Paragraph,
      data: kind === 'tasks' ? { checked: false } : {},
      children: [{ type: YjsEditorKey.text, children: [{ text }] }],
    }));
    const doc = assertDocExists(root);

    doc.transact(() => {
      if (kind === 'detail') children.toArray().forEach((child) => deleteBlock(root, child));
      slateContentInsertToYData(id, kind === 'tasks' ? children.length : 0, nodes as unknown as Element[], doc);
      updateMeetingData(editor, meetingId, {
        ...(kind === 'detail' ? { show_notes_directly: false } : {}),
        last_modified: new Date().toISOString(),
      });
    });
    return true;
  };
}
