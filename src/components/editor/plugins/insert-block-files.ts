import { type DragEvent } from 'react';
import { type Element } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId, getBlockEntry, isInsideSimpleTableCell } from '@/application/slate-yjs/utils/editor';
import { BlockType, FieldURLType, FileBlockData } from '@/application/types';
import { AUDIO_EXTENSIONS } from '@/components/editor/components/blocks/audio/audio-data';
import { uploadAudioBlocks } from '@/components/editor/components/blocks/audio/audio-upload';
import { reportAudioUploadError } from '@/components/editor/components/blocks/audio/audio-upload-state';
import { uploadFileBlock } from '@/components/editor/components/blocks/file/file-upload';
import { uploadImageBlocks } from '@/components/editor/components/blocks/image/image-upload';
import { reportImageUploadError } from '@/components/editor/components/blocks/image/image-upload-state';
import { reportPDFUploadError } from '@/components/editor/components/blocks/pdf/pdf-block-state';
import { uploadVideoBlocks } from '@/components/editor/components/blocks/video/video-upload';
import { reportVideoUploadError } from '@/components/editor/components/blocks/video/video-upload-state';
import { FileHandler } from '@/utils/file';
import { Log } from '@/utils/log';
import { createPendingUploadId } from '@/utils/pending-upload';
import { isVideoFile } from '@/utils/video-file';

const audioExtensions = AUDIO_EXTENSIONS.split(',');

function mediaType(file: File, dropped: boolean) {
  if (dropped) {
    const name = file.name.toLowerCase();

    // Some platforms label HEIC as image/heic even when the browser cannot decode it.
    if (/\.hei[cf]$/.test(name)) return;
    if (audioExtensions.some((ext) => name.endsWith(ext))) return BlockType.AudioBlock;
    if (/\.(gif|jpe?g|tiff?|png|webp|bmp)$/.test(name)) return BlockType.ImageBlock;
  }

  if (file.type.startsWith('image/')) return BlockType.ImageBlock;
  if (isVideoFile(file)) return BlockType.VideoBlock;
}

const mediaHandlers = {
  [BlockType.AudioBlock]: { upload: uploadAudioBlocks, report: reportAudioUploadError },
  [BlockType.ImageBlock]: { upload: uploadImageBlocks, report: reportImageUploadError },
  [BlockType.VideoBlock]: { upload: uploadVideoBlocks, report: reportVideoUploadError },
};

type Edge = 'above' | 'below';

export function dropBlockFiles(editor: ReactEditor, event: DragEvent<HTMLDivElement>) {
  const e = editor as YjsEditor;

  // The first edit of a row has its own transaction and upload lifetime.
  if (!event.dataTransfer.files.length || e.firstBody) return;

  event.preventDefault();
  const { anchor } = ReactEditor.findEventRange(editor, event);
  const node = getBlockEntry(e, anchor)?.[0];

  if (!node?.blockId || editor.isElementReadOnly(node) || isInsideSimpleTableCell(e, node.blockId)) return;
  if (node.type === BlockType.ImageBlock || node.type === BlockType.FileBlock || node.type === BlockType.SimpleTableBlock) {
    return;
  }

  // Slate resolves a gap to a caret in either adjacent paragraph. Use its
  // vertical position to keep both caret resolutions on the same boundary.
  const { top, height } = ReactEditor.toDOMNode(editor, node).getBoundingClientRect();
  const edge = event.clientY < top + height / 2 ? 'above' : 'below';

  void insertBlockFiles(e, node, Array.from(event.dataTransfer.files), edge);
}

export async function insertBlockFiles(e: YjsEditor, node: Element, fileArray: File[], edge?: Edge) {
  const blockId = node.blockId;

  if (!blockId || !fileArray.length || e.readOnly) return;

  const text = CustomEditor.getBlockTextContent(node);
  const types = fileArray.map((file) => mediaType(file, Boolean(edge)));
  let newBlockId = blockId;
  const pendingUploads: Promise<void>[] = [];

  // One handler for the whole batch — each `new FileHandler()` opens
  // its own IDB connection promise, so reusing avoids that overhead.
  const fileHandler = new FileHandler();

  // Best-effort: a missing local snapshot must not block the remote
  // upload (IndexedDB may be unavailable in private mode or over
  // quota). Persist every snapshot in parallel so paste latency
  // scales with the slowest IDB write, not the sum.
  const fileIds = await Promise.all(
    fileArray.map(async (file, index) => {
      if (types[index]) return '';
      try {
        const res = await fileHandler.handleFileUpload(file);

        // Paste path never renders the local preview itself — the
        // block creates its own object URL via `getStoredFile`.
        // Revoke the one created here so it doesn't leak until the
        // tab unloads.
        URL.revokeObjectURL(res.url);
        return res.id;
      } catch (err) {
        Log.warn('withInsertData: failed to persist local snapshot for pasted file', err);
        return '';
      }
    })
  );

  for (let i = 0; i < fileArray.length; i++) {
    const file = fileArray[i];
    const fileId = fileIds[i];
    const pendingUploadId = createPendingUploadId();
    const media = types[i];
    const isPDF = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    // Anchor subsequent files to their predecessor to preserve the input order.
    const insert = newBlockId === blockId && edge === 'above' ? CustomEditor.addAboveBlock : CustomEditor.addBelowBlock;

    if (media) {
      const mediaId = insert(e, newBlockId, media, {});

      if (mediaId) {
        newBlockId = mediaId;
        const { upload, report } = mediaHandlers[media];

        pendingUploads.push(
          upload({
            editor: e,
            blockId: mediaId,
            files: [file],
            uploadFile: e.uploadFile,
            onError: (error) => report(e, mediaId, error),
          })
        );
      }

      continue;
    }

    const data = {
      url: '',
      name: file.name,
      uploaded_at: Date.now(),
      url_type: FieldURLType.Upload,
      retry_local_url: fileId,
      pending_upload_id: pendingUploadId,
    } as FileBlockData;

    const insertedBlockId = insert(e, newBlockId, isPDF ? BlockType.PDFBlock : BlockType.FileBlock, data);

    newBlockId = insertedBlockId || newBlockId;
    if (insertedBlockId && !isPDF) {
      pendingUploads.push(
        uploadFileBlock(e, insertedBlockId, file, {
          pending_upload_id: pendingUploadId,
          retry_local_url: fileId,
        }, e.uploadFile, fileHandler)
      );
    } else if (insertedBlockId) {
      pendingUploads.push(
        (async () => {
          let url: string | undefined;
          let uploadError: unknown;

          try {
            url = await e.uploadFile?.(file);
          } catch (error) {
            uploadError = error;
            // PDF placeholders retain their local file for retry.
          }

          if (!url) {
            const entry = findSlateEntryByBlockId(e, insertedBlockId);

            if (
              entry &&
              entry[0].type === BlockType.PDFBlock &&
              (entry[0].data as FileBlockData)?.pending_upload_id === pendingUploadId
            ) {
              CustomEditor.setBlockData(e, insertedBlockId, {
                pending_upload_id: '',
                upload_error: true,
              } as FileBlockData);
              if (uploadError) reportPDFUploadError(e, insertedBlockId, uploadError);
            }

            return;
          }

          if (fileId) {
            await fileHandler.cleanup(fileId).catch(() => undefined);
          }

          // The paste handler runs in the background after the user
          // already moved on. Skip the write if the placeholder is gone
          // or already finalised so we don't clobber later edits.
          let currentData: { url?: string; pending_upload_id?: string } | undefined;

          try {
            const entry = findSlateEntryByBlockId(e, insertedBlockId);

            currentData = entry
              ? (entry[0] as { data?: { url?: string; pending_upload_id?: string } }).data ?? undefined
              : undefined;
          } catch {
            return;
          }

          if (!currentData) return;
          if (currentData.url) return;
          if (currentData.pending_upload_id !== pendingUploadId) return;

          CustomEditor.setBlockData(e, insertedBlockId, {
            url,
            name: file.name,
            uploaded_at: Date.now(),
            url_type: FieldURLType.Upload,
            retry_local_url: '',
            pending_upload_id: '',
          } as FileBlockData);
        })()
      );
    }
  }

  if (newBlockId !== blockId && !text && (!edge || node.type === BlockType.Paragraph)) {
    CustomEditor.deleteBlock(e, blockId);
  }

  if (newBlockId !== blockId && types[0] && (!edge || !text)) {
    const id = CustomEditor.addBelowBlock(e, newBlockId, BlockType.Paragraph, {});

    if (!id) return;

    const entry = findSlateEntryByBlockId(e, id);

    if (!entry) return;

    const [, path] = entry;

    e.select(e.start(path));
  }

  await Promise.all(pendingUploads).catch((err) => {
    Log.warn('withInsertData: failed to finalize pasted file upload', err);
  });
}
