import { Editor } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { sharedVideoBlock } from '@/application/slate-yjs/utils/serialize-block-data';
import { getBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, VideoBlockData, YjsEditorKey } from '@/application/types';

// The player can report dimensions or a title after any user edit, Undo or Redo.
// Sync that data with its own origin so Yjs leaves both history stacks intact.
const videoMetadata = {};

export function updateVideoMetadata(editor: YjsEditor, id: string, data: Partial<VideoBlockData>) {
  editor.flushLocalChanges();
  const block = getBlock(id, editor.sharedRoot);

  // UndoManager cannot restore a map entry overwritten by a different Yjs
  // client. Only the writer of the current block data may enrich it on load.
  if (!block?.doc || block._map.get(YjsEditorKey.block_data)?.id.client !== block.doc.clientID) return false;
  if (block.get(YjsEditorKey.block_type) === BlockType.LinkPreview) {
    const node = findSlateEntryByBlockId(editor, id)?.[0];

    // Merely displaying an existing Flutter preview must not change its type.
    if (!node || sharedVideoBlock(node.data as VideoBlockData).type !== BlockType.LinkPreview) return false;
  }

  Editor.withoutNormalizing(editor, () => {
    CustomEditor.setBlockData(editor, id, data);
    editor.flushLocalChanges(videoMetadata);
  });
  return true;
}
