import { CircularProgress, Tooltip } from '@mui/material';
import { forwardRef, lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { ERROR_CODE } from '@/application/constants';
import { readErrorIdentity } from '@/application/errors/error-message';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { notify } from '@/components/_shared/notify';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { AudioBlockNode, EditorElementProps } from '@/components/editor/editor.type';
import { useBlockSelected, useEditorContext } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { resolveFileUrl } from '@/utils/file-storage-url';

import { BlockCaption } from '../BlockCaption';
import { isImageUploadLimit } from '../image/image-data';
import { ImageIcon } from '../image/ImageIcons';
import { PDFUploadLimitDialog } from '../pdf/PDFUploadLimitDialog';

import { AUDIO_ACTION_EVENT, AudioAction } from './audio-actions';
import { audioName } from './audio-data';
import { retryAudioUpload, writableAudio } from './audio-upload';
import { useAudioUploadAccount } from './audio-upload-ownership';
import { clearAudioUploadError, useAudioUploadError, useAudioUploading } from './audio-upload-state';
import { AudioBlockMenu } from './AudioBlockMenu';
import { AudioIcon } from './AudioIcons';
import './audio.scss';

// Most documents have no audio: load the player and its slider with the first one.
const AudioPlayer = lazy(() => import('./AudioPlayer'));

export const AudioBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<AudioBlockNode>>(({ node, children, ...attributes }, ref) => {
    const { t } = useTranslation();
    const editor = useSlateStatic() as YjsEditor;
    const { uploadFile, workspaceId, viewId } = useEditorContext();
    const { blockId, data } = node;
    const readOnly = useReadOnly() || editor.isElementReadOnly(node);
    const selected = useBlockSelected(blockId);
    const picker = usePopoverContext();
    const owner = useAuthenticatedUserIdOptional();

    useAudioUploadAccount(editor, owner);

    const source = resolveFileUrl(data.url || '', workspaceId, viewId);
    const uploading = useAudioUploading(editor, blockId);
    const uploadError = useAudioUploadError(editor, blockId);
    const failedUpload =
      !source && !uploading && !!(data.upload_error || data.retry_local_url || data.pending_upload_id);
    const [limit, setLimit] = useState(false);
    const [menu, setMenu] = useState<HTMLElement>();
    const [focusCaption, setFocusCaption] = useState(false);
    const caption = useRef<HTMLTextAreaElement>(null);
    // A replaced source or account, or read-only mode, closes the menu in this
    // render, so it cannot act on the previous audio.
    const scope = JSON.stringify([owner, source, readOnly]);
    const [openScope, setOpenScope] = useState(scope);

    if (openScope !== scope) {
      setOpenScope(scope);
      setMenu(undefined);
    }

    useEffect(() => {
      if (!uploadError) return;
      const identity = readErrorIdentity(uploadError.error);

      if (
        identity.sourceDomain === 'appflowy.server' &&
        identity.code === ERROR_CODE.SINGLE_UPLOAD_LIMIT_EXCEEDED &&
        getWorkspacePlanPolicy().usesHostedBilling
      )
        setLimit(true);
      clearAudioUploadError(editor, blockId);
    }, [uploadError, editor, blockId]);
    const onAction = useLatest((requested: AudioAction) => {
      if (requested !== 'caption' || readOnly || !writableAudio(editor, blockId)) return;
      CustomEditor.setBlockData(editor, blockId, { caption: data.caption ?? '' });
      setFocusCaption(true);
    });

    // Subscribe once per block: locating its element walks the document.
    useEffect(() => {
      const current = findSlateEntryByBlockId(editor, blockId)?.[0];
      const element = current && ReactEditor.toDOMNode(editor, current);
      const handle = (event: Event) => onAction.current((event as CustomEvent<AudioAction>).detail);

      element?.addEventListener(AUDIO_ACTION_EVENT, handle);
      return () => element?.removeEventListener(AUDIO_ACTION_EVENT, handle);
    }, [editor, blockId, onAction]);
    useEffect(() => {
      if (!focusCaption || typeof data.caption !== 'string') return;
      if (!readOnly) caption.current?.focus();
      setFocusCaption(false);
    }, [focusCaption, data.caption, readOnly]);

    const openPicker = () => {
      if (!readOnly && !uploading) picker.openPopover(blockId, BlockType.AudioBlock);
    };

    const more = (
      <Tooltip title={t('button.more')}>
        <Button
          variant='ghost'
          size='icon'
          aria-label={t('web.audioBlock.more')}
          className='h-7 w-7 rounded p-1'
          onClick={(event) => {
            event.stopPropagation();
            setMenu(event.currentTarget);
          }}
        >
          <ImageIcon name='more' />
        </Button>
      </Tooltip>
    );
    const toolbar = !readOnly && <div className={`audio-toolbar ${menu ? 'audio-toolbar-open' : ''}`}>{more}</div>;

    return (
      <div
        {...attributes}
        className={`audio-block relative w-full ${attributes.className || ''}`}
        data-selected={!!selected || !!menu}
        data-upload-open={picker.open && picker.blockId === blockId}
      >
        <div
          contentEditable={false}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {source ? (
            <Suspense fallback={<div className='audio-player audio-selection-surface' aria-busy='true' />}>
              <AudioPlayer
                key={`${owner}:${source}`}
                source={source}
                name={audioName(data)}
                duration={data.duration_in_second}
                thumbnail={data.thumbnail}
                toolbar={toolbar}
                onDuration={(duration) => {
                  const live = writableAudio(editor, blockId);

                  if (!readOnly && live && live.data.url === data.url && duration !== live.data.duration_in_second)
                    CustomEditor.setBlockData(editor, blockId, { duration_in_second: duration });
                }}
              />
            </Suspense>
          ) : (
            <div
              data-media-placeholder='true'
              className='audio-empty audio-selection-surface flex items-center rounded-lg bg-block-bg-color-20 text-text-tertiary'
            >
              <button
                type='button'
                disabled={readOnly || uploading}
                onClick={openPicker}
                className='flex min-w-0 flex-1 items-center gap-2 text-left'
              >
                <AudioIcon name='music' />
                <span className='min-w-0 truncate'>
                  {uploading
                    ? audioName(data)
                    : failedUpload
                    ? t(
                        isImageUploadLimit(data.upload_error_code)
                          ? 'web.audioBlock.uploadLimit'
                          : 'web.fileBlock.uploadFailed'
                      )
                    : t('web.audioBlock.empty')}
                </span>
              </button>
              {uploading ? (
                <CircularProgress size={16} />
              ) : failedUpload && !readOnly && data.retry_local_url && !isImageUploadLimit(data.upload_error_code) ? (
                <Button
                  size='sm'
                  onClick={() =>
                    void retryAudioUpload(editor, blockId, uploadFile).catch(() =>
                      notify.error(t('web.fileBlock.uploadFailed'))
                    )
                  }
                >
                  {t('web.fileBlock.retry')}
                </Button>
              ) : (
                !readOnly && more
              )}
            </div>
          )}
          {typeof data.caption === 'string' && (
            <BlockCaption
              blockId={node.blockId}
              ref={caption}
              value={data.caption}
              readOnly={readOnly}
              label={t('web.audioBlock.caption')}
              placeholder={t('document.plugins.pdf.captionPlaceholder')}
              onChange={(value) => {
                if (writableAudio(editor, blockId)) CustomEditor.setBlockData(editor, blockId, { caption: value });
              }}
            />
          )}
        </div>
        {menu && (
          <AudioBlockMenu
            node={node}
            anchorEl={menu}
            onClose={() => setMenu(undefined)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          />
        )}
        <PDFUploadLimitDialog open={limit} onClose={() => setLimit(false)} />
        <div ref={ref} className='pointer-events-none absolute h-0 w-0 overflow-hidden text-transparent'>
          {children}
        </div>
      </div>
    );
  })
);
AudioBlock.displayName = 'AudioBlock';
export default AudioBlock;
