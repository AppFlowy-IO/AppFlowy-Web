import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';

export const AUDIO_ACTION_EVENT = 'appflowy:audio-action';
export type AudioAction = 'caption' | 'ask' | 'summary' | 'transcript' | `translate:${string}`;
export function audioAction(editor: YjsEditor, id: string, action: AudioAction) {
  const node = findSlateEntryByBlockId(editor, id)?.[0];

  if (node)
    ReactEditor.toDOMNode(editor, node).dispatchEvent(
      new CustomEvent(AUDIO_ACTION_EVENT, { detail: action, bubbles: true })
    );
}
