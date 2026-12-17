import { useLayoutEffect } from 'react';

import { YjsEditor } from '@/application/slate-yjs';
import { getBlock } from '@/application/slate-yjs/utils/yjs';
import { VideoBlockData, YjsEditorKey } from '@/application/types';

const accounts = new WeakMap<YjsEditor, { owner: string | undefined }>();

/** One committed account identity per editor also covers newly inserted upload
 * targets before React mounts them. Keep the token across ordinary rerenders,
 * but replace it on every account transition, including switching back. */
export function useVideoUploadAccount(editor: YjsEditor, owner: string | undefined) {
  useLayoutEffect(() => {
    if (!accounts.has(editor) || accounts.get(editor)?.owner !== owner) accounts.set(editor, { owner });
  }, [editor, owner]);
}

export function videoUploadSource(data: VideoBlockData) {
  return JSON.stringify([data.url, data.video_type, data.url_type, data.retry_local_url, data.pending_upload_id]);
}

/** Keep source transitions visible even if an unknown type becomes known again
 * before an asynchronous upload finishes. Caption and resize edits remain safe. */
export function watchVideoUploadSource(editor: YjsEditor, blockId: string) {
  const account = accounts.get(editor);
  const block = editor.sharedRoot ? getBlock(blockId, editor.sharedRoot) : undefined;
  const identity = () => {
    if (!block) return '';
    try {
      const data = JSON.parse(block.get(YjsEditorKey.block_data) || '{}');

      return JSON.stringify([block.get(YjsEditorKey.block_type), videoUploadSource(data)]);
    } catch {
      return undefined;
    }
  };

  const initial = identity();
  let valid = true;
  const changed = () => {
    if (identity() !== initial) valid = false;
  };

  block?.observe(changed);
  return { valid: () => valid && accounts.get(editor) === account, dispose: () => block?.unobserve(changed) };
}
