import { PopoverOrigin, Popper } from '@mui/material';
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { AlignType, BlockType } from '@/application/types';
import { ReactComponent as SummaryIcon } from '@/assets/icons/summarize.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { VideoBlockNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { copyTextToClipboard } from '@/utils/copy';
import { isLocalFilePath, resolveFileUrl } from '@/utils/file-storage-url';

import { ImageMenuRow } from '../image/ImageIcons';
import { pdfIcons, PDFMenuAIIcon, PDFMenuRow, pdfMenuPaper } from '../pdf/PDFMenuItems';

import { turnVideoIntoPage } from './turn-video-into-page';
import { videoAction, VideoAction } from './video-actions';
import { isExternalVideo, videoAlignment } from './video-data';
import { writableVideo } from './video-upload';
import { useVideoUploading } from './video-upload-state';
import { VideoIcon } from './VideoIcons';

const languages = ['English', 'Deutsch', 'Español', 'Français', 'Italiano', 'Português', '日本語', '简体中文'];

// Popper renders descendants in portals, so DOM mouseleave on the parent
// cannot distinguish crossing to a child menu from leaving the entire branch.
function trackSubmenuPointer(anchor: HTMLElement, panels: RefObject<HTMLElement>[], close: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onMove = (event: MouseEvent) => {
    const target = event.target;

    if (!(target instanceof Node)) return;
    if (anchor.contains(target) || panels.some((panel) => panel.current?.contains(target))) {
      clearTimeout(timer);
      timer = undefined;
    } else if (!timer) {
      // Keep the submenu reachable across the gap on either side of its parent.
      timer = setTimeout(close, 180);
    }
  };

  document.addEventListener('mousemove', onMove);
  return () => {
    document.removeEventListener('mousemove', onMove);
    clearTimeout(timer);
  };
}

export function VideoBlockMenu({
  node,
  anchorEl,
  onClose,
  anchorOrigin,
  transformOrigin,
  aiOnly = false,
  alignOnly = false,
}: {
  node: VideoBlockNode;
  anchorEl: HTMLElement;
  onClose: () => void;
  anchorOrigin?: PopoverOrigin;
  transformOrigin?: PopoverOrigin;
  aiOnly?: boolean;
  alignOnly?: boolean;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const context = useEditorContext();
  const readOnly = useReadOnly() || editor.isElementReadOnly(node);
  const aiEnabled = useAIEnabled();
  const uploading = useVideoUploading(editor, node.blockId);
  const { openPopover } = usePopoverContext();
  const menu = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const languageMenuRef = useRef<HTMLDivElement>(null);
  const focusSubmenu = useRef(false);
  const [languageAnchor, setLanguageAnchor] = useState<HTMLElement>();
  const [sub, setSub] = useState<{ type: 'turn' | 'ai' | 'translate' | 'align'; anchor: HTMLElement }>();
  const subAnchor = useMemo(
    () =>
      sub && {
        contextElement: sub.anchor,
        getBoundingClientRect: () => {
          const row = sub.anchor.getBoundingClientRect();
          const rect = menu.current?.getBoundingClientRect() || row;

          return new DOMRect(rect.x, row.y, rect.width, row.height);
        },
      },
    [sub]
  );
  const languagePosition = useMemo(
    () =>
      languageAnchor && {
        contextElement: languageAnchor,
        getBoundingClientRect: () => {
          const row = languageAnchor.getBoundingClientRect();
          const rect = submenuRef.current?.getBoundingClientRect() || row;

          return new DOMRect(rect.x, row.y, rect.width, row.height);
        },
      },
    [languageAnchor]
  );

  const focusOpenSubmenu = useCallback(() => {
    if (!focusSubmenu.current) return;
    const panel = languageAnchor ? languageMenuRef.current : submenuRef.current;

    panel?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [languageAnchor]);

  useEffect(focusOpenSubmenu, [sub, focusOpenSubmenu]);

  useEffect(() => {
    if (!sub) return;
    return trackSubmenuPointer(sub.anchor, [submenuRef, languageMenuRef], () => {
      focusSubmenu.current = false;
      setLanguageAnchor(undefined);
      setSub(undefined);
    });
  }, [sub]);

  useEffect(() => {
    if (!languageAnchor) return;
    return trackSubmenuPointer(languageAnchor, [languageMenuRef], () => {
      focusSubmenu.current = false;
      setLanguageAnchor(undefined);
    });
  }, [languageAnchor]);
  const source = resolveFileUrl(node.data.url || '', context.workspaceId, context.viewId);
  const available = !!source && !isLocalFilePath(source);
  const pending = uploading || !!node.data.pending_upload_id || !!node.data.retry_local_url;
  const act = (action: VideoAction) => {
    videoAction(editor, node.blockId, action);
    onClose();
  };

  const run = (operation: () => void) => {
    if (!readOnly && writableVideo(editor, node.blockId)) operation();
    onClose();
  };

  const transfer = (operation: () => Promise<void>) => {
    void operation().catch(() => notify.error(t('web.videoBlock.actionFailed')));
    onClose();
  };

  const copy = (url: string) =>
    transfer(() => copyTextToClipboard(url).then(() => notify.success(t('chat.success.copied'))));
  const openSubmenu = (type: 'turn' | 'ai' | 'translate' | 'align', anchor: HTMLElement, focus = true) => {
    focusSubmenu.current = focus;
    if (type === 'translate' && !aiOnly) {
      if (focus && languageAnchor === anchor)
        languageMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      setLanguageAnchor(anchor);
    } else {
      setLanguageAnchor(undefined);
      setSub({ type, anchor });
    }
  };

  const submenu = (type: 'turn' | 'ai' | 'translate' | 'align') => ({
    submenu: true,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': type === 'translate' && !aiOnly ? !!languageAnchor : sub?.type === type,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => openSubmenu(type, event.currentTarget),
    onMouseEnter: (event: React.MouseEvent<HTMLButtonElement>) => openSubmenu(type, event.currentTarget, false),
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        openSubmenu(type, event.currentTarget);
      }
    },
  });
  const alignmentItems = ([AlignType.Left, AlignType.Center, AlignType.Right] as const).map((align) => (
    <ImageMenuRow
      key={align}
      icon={`align-${align}`}
      checked={videoAlignment(node.data) === align}
      onClick={() => run(() => CustomEditor.setBlockData(editor, node.blockId, { align }))}
    >
      {t(
        `document.plugins.pdf.align${align.charAt(0).toUpperCase()}${align.slice(1)}` as 'document.plugins.pdf.alignLeft'
      )}
    </ImageMenuRow>
  ));
  const aiItems = (
    <>
      <PDFMenuRow
        icon={<SummaryIcon className='h-5 w-5' />}
        disabled={!available || pending}
        onClick={() => act('summary')}
      >
        {t('web.videoBlock.summarize')}
      </PDFMenuRow>
      <PDFMenuRow
        icon={<VideoIcon name='transcript' />}
        disabled={!available || pending}
        onClick={() => act('transcript')}
      >
        {t('web.videoBlock.transcript')}
      </PDFMenuRow>
      <PDFMenuRow icon={<VideoIcon name='translate' />} disabled={!available || pending} {...submenu('translate')}>
        {t('web.videoBlock.translate')}
      </PDFMenuRow>
      <PDFMenuRow icon={<PDFMenuAIIcon />} onClick={() => act('ask')}>
        {t('document.plugins.pdf.askAI')}
      </PDFMenuRow>
    </>
  );
  const divider = <div className='-mx-2 my-2 border-t border-border-primary' />;

  return (
    <Popover
      open
      anchorEl={anchorEl}
      onClose={onClose}
      disableEnforceFocus
      anchorOrigin={anchorOrigin}
      transformOrigin={transformOrigin}
      PaperProps={pdfMenuPaper}
      onKeyDownCapture={(event) => {
        if (languageAnchor && ['Escape', 'ArrowLeft'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          focusSubmenu.current = false;
          languageAnchor.focus();
          setLanguageAnchor(undefined);
          return;
        }

        if (sub && ['Escape', 'ArrowLeft'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          focusSubmenu.current = false;
          sub.anchor.focus();
          setSub(undefined);
        }
      }}
    >
      <div
        ref={menu}
        className='max-h-[calc(100dvh-32px)] w-[240px] max-w-[calc(100vw-32px)] overflow-y-auto p-2'
        data-testid='video-menu'
      >
        {alignOnly ? (
          alignmentItems
        ) : aiOnly ? (
          aiItems
        ) : (
          <>
            <div className='px-2 py-1.5 text-xs font-medium leading-[18px] text-text-tertiary'>
              {t('web.videoBlock.title')}
            </div>
            {!readOnly && (
              <>
                <PDFMenuRow
                  icon={pdfIcons.delete}
                  danger
                  onClick={() => run(() => CustomEditor.deleteBlock(editor, node.blockId))}
                >
                  {t('button.delete')}
                </PDFMenuRow>
                <PDFMenuRow
                  icon={pdfIcons.duplicate}
                  disabled={pending}
                  onClick={() => run(() => CustomEditor.duplicateBlock(editor, node.blockId, node.blockId))}
                >
                  {t('button.duplicate')}
                </PDFMenuRow>
              </>
            )}
            <PDFMenuRow
              icon={pdfIcons.link}
              onClick={() => {
                const link = new URL(location.href);

                link.searchParams.set('blockId', node.blockId);
                copy(link.href);
              }}
            >
              {t('document.plugins.optionAction.copyLinkToBlock')}
            </PDFMenuRow>
            {node.data.url && isExternalVideo(node.data) && (
              <PDFMenuRow icon={pdfIcons.original} onClick={() => copy(node.data.url!)}>
                {t('document.plugins.pdf.copyLinkToOriginal')}
              </PDFMenuRow>
            )}
            {!readOnly && context.addPage && (
              <PDFMenuRow icon={pdfIcons.turn} {...submenu('turn')}>
                {t('document.plugins.optionAction.turnInto')}
              </PDFMenuRow>
            )}
            {!!node.data.url && (
              <>
                {divider}
                {!readOnly && (
                  <PDFMenuRow
                    icon={pdfIcons.replace}
                    onClick={() => run(() => openPopover(node.blockId, BlockType.VideoBlock))}
                  >
                    {t('document.plugins.pdf.replace')}
                  </PDFMenuRow>
                )}
                {!isExternalVideo(node.data) && (
                  <PDFMenuRow
                    icon={pdfIcons.download}
                    disabled={!available}
                    onClick={() => act('download')}
                  >
                    {t('button.download')}
                  </PDFMenuRow>
                )}
                <PDFMenuRow icon={pdfIcons.fullscreen} disabled={!available} onClick={() => act('fullscreen')}>
                  {t('web.videoBlock.fullscreen')}
                </PDFMenuRow>
                <PDFMenuRow
                  icon={pdfIcons.open}
                  disabled={!available}
                  onClick={() => act('open')}
                >
                  {t('document.plugins.pdf.openInBrowser')}
                </PDFMenuRow>
                {!readOnly && (
                  <PDFMenuRow
                    icon={pdfIcons.caption}
                    onClick={() =>
                      typeof node.data.caption === 'string'
                        ? run(() => CustomEditor.setBlockData(editor, node.blockId, { caption: undefined }))
                        : act('caption')
                    }
                  >
                    {t(
                      typeof node.data.caption === 'string'
                        ? 'document.plugins.pdf.removeCaption'
                        : 'document.plugins.pdf.addCaption'
                    )}
                  </PDFMenuRow>
                )}
              </>
            )}
            {!!node.data.url && !readOnly && (
              <PDFMenuRow icon={pdfIcons.align} {...submenu('align')}>
                {t('document.plugins.optionAction.align')}
              </PDFMenuRow>
            )}
            {!readOnly && aiEnabled && (
              <>
                {divider}
                <PDFMenuRow
                  icon={<PDFMenuAIIcon />}
                  {...(node.data.url ? submenu('ai') : { onClick: () => act('ask') })}
                >
                  {t('document.plugins.pdf.askAI')}
                </PDFMenuRow>
              </>
            )}
          </>
        )}
      </div>
      <Popper
        open={!!sub}
        anchorEl={subAnchor}
        placement='right-start'
        popperOptions={{ onFirstUpdate: focusOpenSubmenu }}
        className={pdfMenuPaper.className}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          { name: 'flip', options: { fallbackPlacements: ['left-start'], padding: 16 } },
          { name: 'preventOverflow', options: { padding: 16, altAxis: true } },
        ]}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      >
        <div
          ref={submenuRef}
          role='menu'
          className='max-h-[calc(100dvh-32px)] w-[240px] overflow-y-auto p-2'
          data-testid='video-submenu'
        >
          {sub?.type === 'ai' && aiItems}
          {sub?.type === 'align' && alignmentItems}
          {sub?.type === 'translate' &&
            languages.map((language) => (
              <PDFMenuRow key={language} onClick={() => act(`translate:${language}`)}>
                {language}
              </PDFMenuRow>
            ))}
          {sub?.type === 'turn' && (
            <PDFMenuRow
              disabled={pending}
              onClick={() => transfer(() => turnVideoIntoPage(editor, context, node.blockId))}
            >
              {t('editor.page')}
            </PDFMenuRow>
          )}
        </div>
      </Popper>
      <Popper
        open={!!languageAnchor}
        anchorEl={languagePosition}
        placement='right-start'
        popperOptions={{ onFirstUpdate: focusOpenSubmenu }}
        className={pdfMenuPaper.className}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          { name: 'flip', options: { fallbackPlacements: ['left-start'], padding: 16 } },
          { name: 'preventOverflow', options: { padding: 16, altAxis: true } },
        ]}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 2 }}
      >
        <div
          ref={languageMenuRef}
          role='menu'
          className='max-h-[calc(100dvh-32px)] w-[240px] overflow-y-auto p-2'
          data-testid='video-language-menu'
        >
          {languages.map((language) => (
            <PDFMenuRow key={language} onClick={() => act(`translate:${language}`)}>
              {language}
            </PDFMenuRow>
          ))}
        </div>
      </Popper>
    </Popover>
  );
}
