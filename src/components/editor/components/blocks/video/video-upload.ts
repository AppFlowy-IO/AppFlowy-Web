import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, VideoBlockData } from '@/application/types';
import { VideoBlockNode } from '@/components/editor/editor.type';
import { FileHandler } from '@/utils/file';
import { createPendingUploadId } from '@/utils/pending-upload';

import {
  imageUploadLimitCode as videoUploadLimitCode,
  isImageUploadLimit as isVideoUploadLimit,
} from '../image/image-data';

import { isSupportedVideo } from './video-data';
import { videoUploadSource, watchVideoUploadSource } from './video-upload-ownership';
import { isVideoUploading, setVideoUploading } from './video-upload-state';

export function writableVideo(editor: YjsEditor, blockId: string) {
  if (!YjsEditor.connected(editor)) return;
  const node = findSlateEntryByBlockId(editor, blockId)?.[0];

  return node?.type === BlockType.VideoBlock &&
    isSupportedVideo(node.data as VideoBlockData) &&
    !editor.readOnly &&
    !editor.isElementReadOnly(node)
    ? (node as VideoBlockNode)
    : undefined;
}

type Upload = (file: File) => Promise<string | undefined>;
/** A persisted retry snapshot belongs to its placeholder until a successful commit. */
export async function uploadVideoBlocks({
  editor,
  blockId,
  files,
  uploadFile,
  onStarted,
  onError,
}: {
  editor: YjsEditor;
  blockId: string;
  files: File[];
  uploadFile?: Upload;
  onStarted?: () => void;
  onError?: (error: unknown) => void;
}) {
  const original = writableVideo(editor, blockId);

  if (!original || !files.length || isVideoUploading(editor, blockId)) return;
  const originalData = original.data;
  const handler = new FileHandler();
  const staging = watchVideoUploadSource(editor, blockId);

  setVideoUploading(editor, blockId, true);
  const pending = await Promise.all(
    files.map(async (file): Promise<VideoBlockData> => {
      const data: VideoBlockData = {
        url: '',
        name: file.name,
        file_size: file.size,
        uploaded_at: Date.now(),
        url_type: 'cloud',
        duration_in_second: undefined,
        width: undefined,
        height: undefined,
        video_type: 1,

        pending_upload_id: createPendingUploadId(),
        retry_local_url: '',
        upload_error: false,
        upload_error_code: null,
      };

      try {
        const stored = await handler.handleFileUpload(file);

        handler.releaseUrl(stored.id);
        data.retry_local_url = stored.id;
      } catch {
        /* Storage failure must not prevent a cloud upload. */
      }

      return data;
    })
  );
  const cleanup = (data: VideoBlockData) =>
    data.retry_local_url ? handler.cleanup(data.retry_local_url).catch(() => undefined) : undefined;
  const live = writableVideo(editor, blockId);
  const unchanged = staging.valid() && live && videoUploadSource(live.data) === videoUploadSource(originalData);

  staging.dispose();

  if (!unchanged) {
    await Promise.all(pending.map(cleanup));
    setVideoUploading(editor, blockId, false);
    return;
  }

  CustomEditor.setBlockData(editor, blockId, pending[0]);
  const targets = [{ id: blockId, index: 0 }];

  for (let index = 1; index < files.length; index++) {
    const id = CustomEditor.addBelowBlock(editor, targets[targets.length - 1].id, BlockType.VideoBlock, pending[index]);

    if (id) {
      targets.push({ id, index });
      setVideoUploading(editor, id, true);
    } else void cleanup(pending[index]);
  }

  editor.flushLocalChanges();
  onStarted?.();
  await Promise.all(
    targets.map(async ({ id, index }) => {
      const data = pending[index];
      const ownership = watchVideoUploadSource(editor, id);
      let url: string | undefined;
      let failure: unknown;

      try {
        url = await uploadFile?.(files[index]);
        if (!url) failure = new Error('Upload did not complete.');
      } catch (error) {
        failure = error;
      }

      try {
        const node = findSlateEntryByBlockId(editor, id)?.[0];
        const owned =
          node?.type === BlockType.VideoBlock &&
          (node.data as VideoBlockData).pending_upload_id === data.pending_upload_id;
        const writable = owned && ownership.valid() && writableVideo(editor, id);

        if (writable) {
          CustomEditor.setBlockData(
            editor,
            id,
            url
              ? { url, retry_local_url: '', pending_upload_id: '', upload_error: false, upload_error_code: null }
              : { pending_upload_id: '', upload_error: true, upload_error_code: videoUploadLimitCode(failure) }
          );
          // A Slate-only update is not a saved upload. Flush into the document
          // before releasing the recovery file, while this editor still owns it.
          editor.flushLocalChanges();
        }

        const committed = findSlateEntryByBlockId(editor, id)?.[0] as VideoBlockNode | undefined;

        if (
          YjsEditor.connected(editor) &&
          (!owned || (url && writable && committed?.data.url === url && !committed.data.retry_local_url))
        )
          await cleanup(data);
        if (failure && writable) onError?.(failure);
      } finally {
        ownership.dispose();
        setVideoUploading(editor, id, false);
      }
    })
  );
}

export async function retryVideoUpload(editor: YjsEditor, blockId: string, uploadFile?: Upload) {
  const original = writableVideo(editor, blockId);
  const originalData = original?.data;
  const id = originalData?.retry_local_url;

  if (!id || isVideoUploading(editor, blockId) || isVideoUploadLimit(originalData?.upload_error_code)) return;
  const handler = new FileHandler();
  const ownership = watchVideoUploadSource(editor, blockId);
  const target = () => {
    const node = writableVideo(editor, blockId);

    return node &&
      ownership.valid() &&
      node.data.retry_local_url === id &&
      node.data.url === originalData?.url &&
      node.data.pending_upload_id === originalData?.pending_upload_id
      ? node
      : undefined;
  };

  setVideoUploading(editor, blockId, true);
  try {
    const stored = await handler.getStoredFile(id);

    if (!target()) return;
    if (!stored) throw new Error('The local file is no longer available.');
    const url = await uploadFile?.(stored.file);

    if (!url) throw new Error('Upload did not complete.');
    if (!target()) return;
    CustomEditor.setBlockData(editor, blockId, {
      url,

      url_type: 'cloud',
      pending_upload_id: '',
      retry_local_url: '',
      upload_error: false,
      upload_error_code: null,
    });
    editor.flushLocalChanges();
    const committed = findSlateEntryByBlockId(editor, blockId)?.[0] as VideoBlockNode | undefined;

    if (YjsEditor.connected(editor) && committed?.data.url === url && !committed.data.retry_local_url)
      await handler.cleanup(id).catch(() => undefined);
  } catch (error) {
    if (target()) {
      CustomEditor.setBlockData(editor, blockId, { upload_error: true, upload_error_code: videoUploadLimitCode(error) });
      editor.flushLocalChanges();
    }

    throw error;
  } finally {
    ownership.dispose();
    handler.releaseUrl(id);
    setVideoUploading(editor, blockId, false);
  }
}
