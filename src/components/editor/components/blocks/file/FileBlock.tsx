import { CircularProgress, IconButton, Tooltip } from '@mui/material';
import React, { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element } from 'slate';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, FieldURLType, FileBlockData } from '@/application/types';
import { ReactComponent as FileIcon } from '@/assets/icons/file_block_doc.svg';
import { ReactComponent as UploadedFileIcon } from '@/assets/icons/file_block_uploaded_doc.svg';
import { ReactComponent as LinkedFileIcon } from '@/assets/icons/file_block_uploaded_doc_by_link.svg';
import { ReactComponent as ReloadIcon } from '@/assets/icons/regenerate.svg';
import { notify } from '@/components/_shared/notify';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import FileToolbar from '@/components/editor/components/blocks/file/FileToolbar';
import { EditorElementProps, FileNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { constructFileUrl } from '@/components/editor/utils/file-url';
import { FileHandler } from '@/utils/file';
import { createPendingUploadId } from '@/utils/pending-upload';
import { openUrl } from '@/utils/url';

import { isFileUploading, uploadFileBlock } from './file-upload';

export const FileBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<FileNode>>(({ node, children, ...attributes }, ref) => {
    const { blockId, data } = node;
    const { uploadFile, workspaceId, viewId } = useEditorContext();
    const editor = useSlateStatic() as YjsEditor;
    const fileHandler = useMemo(() => new FileHandler(), []);
    const [snapshot, setSnapshot] = useState<{ id: string; file: File; url: string }>();
    const [retrying, setRetrying] = useState(false);
    const { url: dataUrl, name, retry_local_url } = useMemo(() => data || {}, [data]);
    const readOnly = useReadOnly() || editor.isElementReadOnly(node as unknown as Element);
    const emptyRef = useRef<HTMLDivElement>(null);

    const url = useMemo(() => constructFileUrl(dataUrl, workspaceId, viewId), [dataUrl, workspaceId, viewId]);

    const uploading = !url && (retrying || isFileUploading(data.pending_upload_id));
    const failed = !url && !uploading && !!(data.upload_error || retry_local_url || data.pending_upload_id);
    const retry = failed && !readOnly && snapshot?.id === retry_local_url ? snapshot : undefined;

    const Icon = url ? (data.url_type === FieldURLType.Upload ? UploadedFileIcon : LinkedFileIcon) : FileIcon;

    const className = useMemo(() => {
      const classList = ['file-block group relative w-full'];

      if (url) {
        classList.push('cursor-pointer');
      } else {
        classList.push('text-text-secondary');
      }

      if (attributes.className) {
        classList.push(attributes.className);
      }

      if (!readOnly) {
        classList.push('cursor-pointer');
      }

      return classList.join(' ');
    }, [attributes.className, readOnly, url]);

    const { t } = useTranslation();
    const { openPopover } = usePopoverContext();

    const handleClick = useCallback(async () => {
      try {
        if (uploading) return;
        if (!url && !retry) {
          if (emptyRef.current && !readOnly) {
            openPopover(blockId, BlockType.FileBlock, emptyRef.current);
          }

          return;
        }

        const link = url || retry?.url;

        if (link) {
          void openUrl(link, '_blank');
        }
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
      }
    }, [url, uploading, retry, readOnly, openPopover, blockId]);

    useEffect(() => {
      if (readOnly || uploading || url || !retry_local_url) return;
      let cancelled = false;

      void fileHandler.getStoredFile(retry_local_url).then((stored) => {
        if (cancelled) {
          fileHandler.releaseUrl(retry_local_url);
        } else if (stored) {
          setSnapshot({ id: retry_local_url, file: stored.file, url: stored.url });
        }
      }).catch(() => setSnapshot(undefined));

      return () => {
        cancelled = true;
        fileHandler.releaseUrl(retry_local_url);
        setSnapshot(undefined);
      };
    }, [readOnly, uploading, url, retry_local_url, fileHandler]);

    const handleRetry = useCallback(
      async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!retry || !uploadFile) return;
        const current = findSlateEntryByBlockId(editor, blockId)?.[0]?.data as FileBlockData | undefined;

        if (current?.url || current?.retry_local_url !== retry.id || isFileUploading(current.pending_upload_id)) return;
        const pending = { pending_upload_id: createPendingUploadId(), retry_local_url: retry.id };

        setRetrying(true);
        try {
          CustomEditor.setBlockData(editor, blockId, pending);
          await uploadFileBlock(editor, blockId, retry.file, pending, uploadFile, fileHandler);
        } finally {
          setRetrying(false);
        }
      },
      [blockId, editor, fileHandler, retry, uploadFile]
    );

    return (
      <div {...attributes} contentEditable={readOnly ? false : undefined} className={className} onClick={handleClick}>
        <div contentEditable={false} data-file-row className={`embed-block items-center p-4`}>
          <Icon className={'h-5 w-5 shrink-0 text-text-tertiary'} />

          <div
            ref={emptyRef}
            className={'file-block-label min-w-0 flex-1 overflow-hidden text-left text-sm font-medium leading-5'}
          >
            {url || uploading || failed ? (
              <div className={'flex flex-col gap-2'}>
                <div className={'w-full truncate'}>{name?.trim() || t('document.title.placeholder')}</div>
                {failed && <div className={'font-normal text-function-error'}>{t('web.fileBlock.uploadFailed')}</div>}
              </div>
            ) : (
              <div className={'truncate font-normal text-text-tertiary'}>{t('web.fileBlock.empty')}</div>
            )}
          </div>

          {uploading ? (
            <CircularProgress size={16} aria-label={t('fileDropzone.uploading')} />
          ) : retry && uploadFile ? (
            <Tooltip placement={'top'} title={t('web.fileBlock.retry')}>
              <IconButton onClick={handleRetry} size={'small'} color={'error'}>
                <ReloadIcon />
              </IconButton>
            </Tooltip>
          ) : null}
          {url && (
            <FileToolbar
              node={{
                ...node,
                data: {
                  ...data,
                  url,
                },
              }}
            />
          )}
        </div>
        <div ref={ref} className={`absolute h-full w-full text-transparent caret-transparent`}>
          {children}
        </div>
      </div>
    );
  })
);

export default FileBlock;
