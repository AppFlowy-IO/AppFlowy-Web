import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { VideoBlockData } from '@/application/types';

const conversion = Symbol('video embed');

export function markVideoConversion(editor: YjsEditor, id: string) {
  if (!YHistoryEditor.isYHistoryEditor(editor)) return;
  const { undoStack } = editor.undoManager;

  undoStack[undoStack.length - 1]?.meta.set(conversion, id);
}

// Metadata arrives after the menu closes. Join it only to the conversion
// that created this video, never to a subsequent edit or another block.
export function updateVideoMetadata(editor: YjsEditor, id: string, data: Partial<VideoBlockData>) {
  editor.flushLocalChanges();
  const history = YHistoryEditor.isYHistoryEditor(editor) && editor.undoManager;
  const join = history && history.undoStack[history.undoStack.length - 1]?.meta.get(conversion) === id;

  if (history && join) history.lastChange = Date.now();
  try {
    CustomEditor.setBlockData(editor, id, data);
    if (join) editor.flushLocalChanges();
  } finally {
    if (history && join) history.stopCapturing();
  }
}
