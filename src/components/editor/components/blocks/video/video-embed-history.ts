import { Editor } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { VideoBlockData } from '@/application/types';

// The player can report dimensions or a title after any user edit, Undo or Redo.
// Sync that data with its own origin so Yjs leaves both history stacks intact.
const videoMetadata = {};

export function updateVideoMetadata(editor: YjsEditor, id: string, data: Partial<VideoBlockData>) {
  editor.flushLocalChanges();
  Editor.withoutNormalizing(editor, () => {
    CustomEditor.setBlockData(editor, id, data);
    editor.flushLocalChanges(videoMetadata);
  });
}
