import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';

export const VIDEO_ACTION_EVENT = 'appflowy:video-action';
export type VideoAIAction = 'ask' | 'summary' | 'transcript' | `translate:${string}`;
export type VideoAction = 'fullscreen' | 'caption' | 'download' | 'open' | VideoAIAction;
export function videoAction(editor: YjsEditor, id: string, action: VideoAction) {
  const node = findSlateEntryByBlockId(editor, id)?.[0];

  if (node)
    ReactEditor.toDOMNode(editor, node).dispatchEvent(
      new CustomEvent(VIDEO_ACTION_EVENT, { detail: action, bubbles: true })
    );
}
