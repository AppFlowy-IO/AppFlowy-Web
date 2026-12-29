import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, FieldURLType, FileBlockData } from '@/application/types';
import { FileHandler } from '@/utils/file';

// An ID saved in the document may belong to an interrupted upload from an
// earlier session. Only a live request should prevent local recovery.
const inFlight = new Set<string>();

export function isFileUploading(id?: string) {
  return !!id && inFlight.has(id);
}

export async function uploadFileBlock(
  editor: YjsEditor,
  blockId: string,
  file: File,
  data: FileBlockData,
  upload: ((file: File) => Promise<string>) | undefined,
  handler: FileHandler
) {
  const id = data.pending_upload_id;

  if (!id || inFlight.has(id)) return;
  inFlight.add(id);
  let url: string | undefined;

  try {
    url = await upload?.(file);
  } catch {
    // The local snapshot stays available for Retry.
  } finally {
    inFlight.delete(id);
  }

  const node = findSlateEntryByBlockId(editor, blockId)?.[0];
  const current = node?.data as FileBlockData | undefined;

  // A replacement, manual link or deletion takes precedence over a late response.
  if (node?.type === BlockType.FileBlock && !current?.url && current?.pending_upload_id === id) {
    CustomEditor.setBlockData(editor, blockId, url ? {
      url,
      name: file.name,
      uploaded_at: Date.now(),
      url_type: FieldURLType.Upload,
      retry_local_url: '',
      pending_upload_id: '',
      upload_error: false,
    } : { pending_upload_id: '', upload_error: true });
  }

  if (url && data.retry_local_url) {
    await handler.cleanup(data.retry_local_url).catch(() => undefined);
  }
}
