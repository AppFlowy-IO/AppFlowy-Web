import { CircularProgress, Tooltip } from '@mui/material';
import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { ERROR_CODE } from '@/application/constants';
import { readErrorIdentity } from '@/application/errors/error-message';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { notify } from '@/components/_shared/notify';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { VideoBlockNode, EditorElementProps } from '@/components/editor/editor.type';
import { useBlockSelected, useEditorContext } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { resolveFileUrl } from '@/utils/file-storage-url';

import { DriveCaption } from '../google-drive/DriveCaption';
import { isImageUploadLimit } from '../image/image-data';
import { ImageIcon } from '../image/ImageIcons';
import { PDFUploadLimitDialog } from '../pdf/PDFUploadLimitDialog';

import { useVideoFileActions } from './useVideoFileActions';
import { VIDEO_ACTION_EVENT, VideoAction, VideoAIAction } from './video-actions';
import { isExternalVideo, videoName, videoWidth, videoRatio, videoAlignment, parseVideoLink } from './video-data';
import { retryVideoUpload, writableVideo } from './video-upload';
import { clearVideoUploadError, useVideoUploadError, useVideoUploading } from './video-upload-state';
import { VideoBlockMenu } from './VideoBlockMenu';
import { VideoIcon } from './VideoIcons';
import { VideoPlayerHandle, VideoPlayer } from './VideoPlayer';
import { VideoResizeHandles } from './VideoResizeHandles';
import './video.scss';

const VideoAssistant = lazy(() => import('./VideoAssistant'));

export const VideoBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<VideoBlockNode>>(({ node, children, ...attributes }, ref) => {
    const { t } = useTranslation();
    const editor = useSlateStatic() as YjsEditor;
    const { uploadFile, workspaceId, viewId } = useEditorContext();
    const { blockId, data } = node;
    const readOnly = useReadOnly() || editor.isElementReadOnly(node);
    const selected = useBlockSelected(blockId);
    const picker = usePopoverContext();
    const aiEnabled = useAIEnabled();
    const owner = useAuthenticatedUserIdOptional();

    const source = resolveFileUrl(data.url || '', workspaceId, viewId);
    const fileAction = useVideoFileActions(source, videoName(data), owner);
    const uploading = useVideoUploading(editor, blockId);
    const uploadError = useVideoUploadError(editor, blockId);
    const failedUpload =
      !source && !uploading && !!(data.upload_error || data.retry_local_url || data.pending_upload_id);
    const [limit, setLimit] = useState(false);
    const [menu, setMenu] = useState<{ anchor: HTMLElement; ai: boolean; align?: boolean }>();
    const [action, setAction] = useState<{
      type: VideoAIAction;
      source: string;
      owner?: string;
    }>();
    const [focusCaption, setFocusCaption] = useState(false);
    const frame = useRef<VideoPlayerHandle>(null);
    const container = useRef<HTMLDivElement>(null);
    const [available, setAvailable] = useState(0);
    const [activated, setActivated] = useState(false);
    const [draftWidth, setDraftWidth] = useState<number>();
    const align = videoAlignment(data);
    const ratio = videoRatio(data.width, data.height);
    const width = draftWidth ?? videoWidth(data, available);
    const caption = useRef<HTMLTextAreaElement>(null);
    const closeAssistant = useCallback(() => setAction(undefined), []);

    useEffect(() => {
      if (!uploadError) return;
      const identity = readErrorIdentity(uploadError.error);

      if (
        identity.sourceDomain === 'appflowy.server' &&
        identity.code === ERROR_CODE.SINGLE_UPLOAD_LIMIT_EXCEEDED &&
        getWorkspacePlanPolicy().usesHostedBilling
      )
        setLimit(true);
      clearVideoUploadError(editor, blockId);
    }, [uploadError, editor, blockId]);
    useEffect(() => {
      const current = findSlateEntryByBlockId(editor, blockId)?.[0];
      const element = current && ReactEditor.toDOMNode(editor, current);
      const handle = (event: Event) => {
        const requested = (event as CustomEvent<VideoAction>).detail;

        if (requested === 'download' || requested === 'open') {
          fileAction(requested);
          return;
        }

        if (readOnly || !writableVideo(editor, blockId)) return;
        if (requested === 'fullscreen') {
          frame.current?.fullscreen();
          return;
        }

        if (requested === 'caption') {
          CustomEditor.setBlockData(editor, blockId, { caption: data.caption ?? '' });
          setFocusCaption(true);
        } else if (aiEnabled) setAction({ type: requested, source, owner });
      };

      element?.addEventListener(VIDEO_ACTION_EVENT, handle);
      return () => element?.removeEventListener(VIDEO_ACTION_EVENT, handle);
    }, [editor, blockId, readOnly, data.caption, source, owner, aiEnabled, fileAction]);
    useEffect(() => {
      setAction(undefined);
      setMenu(undefined);
    }, [source, owner, readOnly, aiEnabled]);
    useEffect(() => {
      if (!focusCaption || typeof data.caption !== 'string') return;
      if (!readOnly) caption.current?.focus();
      setFocusCaption(false);
    }, [focusCaption, data.caption, readOnly]);

    useEffect(() => {
      const element = container.current;

      if (!element) return;
      const resize = new ResizeObserver(() => setAvailable(element.clientWidth));
      const visible = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.boundingClientRect.width > 0)) {
          setActivated(true);
          visible.disconnect();
        }
      });

      setAvailable(element.clientWidth);
      resize.observe(element);
      visible.observe(element);
      return () => {
        resize.disconnect();
        visible.disconnect();
      };
    }, []);

    const openPicker = () => {
      if (!readOnly && !uploading) picker.openPopover(blockId, BlockType.VideoBlock);
    };

    const more = (
      <Tooltip title={t('button.more')}>
        <Button
          variant='ghost'
          size='icon'
          aria-label={t('web.videoBlock.more')}
          className='h-7 w-7 rounded p-1'
          onClick={(event) => {
            event.stopPropagation();
            setMenu({ anchor: event.currentTarget, ai: false });
          }}
        >
          <ImageIcon name='more' />
        </Button>
      </Tooltip>
    );
    const toolbar = !readOnly && (
      <div className={`video-toolbar ${menu ? 'video-toolbar-open' : ''}`}>
        {aiEnabled && (
          <Tooltip title={t('document.plugins.pdf.askAI')}>
            <Button
              variant='ghost'
              size='icon'
              className='h-7 w-7 rounded p-1'
              aria-label={t('document.plugins.pdf.askAI')}
              onClick={(event) => setMenu({ anchor: event.currentTarget, ai: true })}
            >
              <ImageIcon name='ai' />
            </Button>
          </Tooltip>
        )}
        <Tooltip title={t('web.videoBlock.fullscreen')}>
          <Button
            variant='ghost'
            size='icon'
            className='h-7 w-7 rounded p-1'
            aria-label={t('web.videoBlock.fullscreen')}
            onClick={() => frame.current?.fullscreen()}
          >
            <ImageIcon name='fullscreen' />
          </Button>
        </Tooltip>
        {!isExternalVideo(data) && (
          <Tooltip title={t('button.download')}>
            <Button
              variant='ghost'
              size='icon'
              className='h-7 w-7 rounded p-1'
              aria-label={t('button.download')}
              onClick={() => fileAction('download')}
            >
              <ImageIcon name='download' />
            </Button>
          </Tooltip>
        )}
        <Tooltip title={t('document.plugins.optionAction.align')}>
          <Button
            variant='ghost'
            size='icon'
            className='h-7 w-7 rounded p-1'
            aria-label={t('document.plugins.optionAction.align')}
            onClick={(event) => setMenu({ anchor: event.currentTarget, ai: false, align: true })}
          >
            <ImageIcon name={`align-${align}`} />
          </Button>
        </Tooltip>
        {more}
      </div>
    );

    return (
      <div
        {...attributes}
        ref={container}
        className={`video-block relative w-full ${attributes.className || ''}`}
        data-selected={!!selected || (!!menu && !menu.ai && !menu.align)}
        data-upload-open={picker.open && picker.blockId === blockId}
      >
        <div
          contentEditable={false}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {source ? (
            <div
              className='video-frame'
              style={{
                width: available ? width : '100%',
                aspectRatio: ratio,
                marginLeft: align === 'center' || align === 'right' ? 'auto' : 0,
                marginRight: align === 'center' ? 'auto' : 0,
              }}
            >
              {activated && (
                <VideoPlayer
                  ref={frame}
                  key={`${owner}:${source}`}
                  source={source}
                  name={videoName(data)}
                  toolbar={toolbar}
                  resizing={draftWidth !== undefined}
                  onTitle={(title) => {
                    const live = writableVideo(editor, blockId);

                    if (readOnly || !live || live.data.url !== data.url) return;
                    const fallback = parseVideoLink(live.data.url || '')?.name;

                    if (!live.data.name || live.data.name === fallback)
                      CustomEditor.setBlockData(editor, blockId, { name: title });
                  }}
                  onMetadata={(width, height, duration) => {
                    const live = writableVideo(editor, blockId);

                    if (readOnly || !live || live.data.url !== data.url) return;
                    const updates: Partial<typeof data> = {};

                    if (!live.data.height || !live.data.width) {
                      // Legacy Web stored display width without intrinsic height.
                      // Preserve that displayed size while writing dimensions Flutter can read.
                      if (live.data.width && !live.data.height && live.data.size_factor === undefined && available > 0)
                        updates.size_factor = videoWidth(live.data, available) / available;
                      updates.width = width;
                      updates.height = height;
                    }

                    if (duration > 0 && duration !== live.data.duration_in_second) updates.duration_in_second = duration;
                    if (Object.keys(updates).length) CustomEditor.setBlockData(editor, blockId, updates);
                  }}
                >
                  {!readOnly && (
                    <VideoResizeHandles
                      data={data}
                      width={width}
                      available={available}
                      ratio={ratio}
                      owner={owner}
                      onDraft={setDraftWidth}
                      onCommit={(size_factor) => {
                        if (writableVideo(editor, blockId)) CustomEditor.setBlockData(editor, blockId, { size_factor });
                      }}
                    />
                  )}
                </VideoPlayer>
              )}
            </div>
          ) : (
            <div
              data-media-placeholder='true'
              className='video-empty video-selection-surface flex items-center rounded-lg bg-block-bg-color-20 text-text-tertiary'
            >
              <button
                type='button'
                disabled={readOnly || uploading}
                onClick={openPicker}
                className='flex min-w-0 flex-1 items-center gap-2 text-left'
              >
                <VideoIcon name='video' />
                <span className='min-w-0 truncate'>
                  {uploading
                    ? videoName(data)
                    : failedUpload
                    ? t(
                        isImageUploadLimit(data.upload_error_code)
                          ? 'web.videoBlock.uploadLimit'
                          : 'web.fileBlock.uploadFailed'
                      )
                    : t('web.videoBlock.empty')}
                </span>
              </button>
              {uploading ? (
                <CircularProgress size={16} />
              ) : failedUpload && !readOnly && data.retry_local_url && !isImageUploadLimit(data.upload_error_code) ? (
                <Button
                  size='sm'
                  onClick={() =>
                    void retryVideoUpload(editor, blockId, uploadFile).catch(() =>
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
            <div
              style={{
                width: source && available ? width : '100%',
                marginLeft: align === 'center' || align === 'right' ? 'auto' : 0,
                marginRight: align === 'center' ? 'auto' : 0,
              }}
            >
              <DriveCaption
                ref={caption}
                value={data.caption}
                readOnly={readOnly}
                label={t('web.videoBlock.caption')}
                placeholder={t('document.plugins.pdf.captionPlaceholder')}
                onChange={(value) => {
                  if (writableVideo(editor, blockId)) CustomEditor.setBlockData(editor, blockId, { caption: value });
                }}
              />
            </div>
          )}
          {action && action.source === source && action.owner === owner && aiEnabled && !readOnly && (
            <Suspense fallback={null}>
              <VideoAssistant key={`${source}:${action.type}`} node={node} mode={action.type} onClose={closeAssistant} />
            </Suspense>
          )}
        </div>
        {menu && (
          <VideoBlockMenu
            node={node}
            anchorEl={menu.anchor}
            aiOnly={menu.ai}
            alignOnly={menu.align}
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
VideoBlock.displayName = 'VideoBlock';
export default VideoBlock;
