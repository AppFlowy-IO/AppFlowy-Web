import { PopoverOrigin, Popper } from '@mui/material';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { AlignType, BlockType, LinkPreviewType } from '@/application/types';
import convertIcon from '@/assets/icons/bookmark/convert.svg';
import reloadIcon from '@/assets/icons/bookmark/reload.svg';
import removeCaptionIcon from '@/assets/icons/bookmark/remove-caption.svg';
import unlinkIcon from '@/assets/icons/bookmark/unlink.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { useEditorContext, useEditorLocalState } from '@/components/editor/EditorContext';
import { copyBlockLink } from '@/components/editor/utils/copy-block-link';
import { copyTextToClipboard } from '@/utils/copy';
import { openUrl } from '@/utils/url';

import { DriveAlignItems, DriveIcon } from '../google-drive/DriveMenuItems';
import { pdfIcons, PDFMenuAIIcon, PDFMenuRow, pdfMenuPaper } from '../pdf/PDFMenuItems';

import { bookmarkAction, BookmarkAction, bookmarkUrl, convertBookmark, convertBookmarkToMention, writableBookmark } from './bookmark-actions';
import { canContainBookmarkPage, turnBookmarkIntoPage } from './turn-bookmark-into-page';

export function BookmarkMenu({
  node,
  anchorEl,
  onClose,
  anchorOrigin,
  transformOrigin,
}: {
  node: LinkPreviewNode;
  anchorEl: HTMLElement;
  onClose: () => void;
  anchorOrigin?: PopoverOrigin;
  transformOrigin?: PopoverOrigin;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const context = useEditorContext();
  const readOnly = useReadOnly() || editor.isElementReadOnly(node);
  const { setSelectedBlockIds } = useEditorLocalState();

  useLayoutEffect(() => {
    const selection = [node.blockId];

    setSelectedBlockIds(selection);
    return () => setSelectedBlockIds((ids) => (ids === selection ? [] : ids));
  }, [node.blockId, setSelectedBlockIds]);

  const ai = useAIEnabled();
  const { openPopover } = usePopoverContext();
  const menu = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const focusSubmenu = useRef(false);
  const [sub, setSub] = useState<{ type: 'turn' | 'convert' | 'align'; anchor: HTMLElement }>();
  const source = node.data.url && bookmarkUrl(node.data.url);
  const isEmbed = node.data.preview_type === LinkPreviewType.Embed;
  const hasCaption = typeof node.data.caption === 'string';
  const subAnchor = useMemo(
    () =>
      sub && {
        contextElement: sub.anchor,
        getBoundingClientRect: () => {
          const row = sub.anchor.getBoundingClientRect();
          const bounds = menu.current?.getBoundingClientRect() || row;

          return new DOMRect(bounds.x, row.y, bounds.width, row.height);
        },
      },
    [sub]
  );

  useEffect(() => {
    if (!sub) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const move = (event: MouseEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;
      if (sub.anchor.contains(target) || panel.current?.contains(target)) {
        clearTimeout(timer);
        timer = undefined;
      } else if (!timer) timer = setTimeout(() => setSub(undefined), 180);
    };

    document.addEventListener('mousemove', move);
    return () => {
      document.removeEventListener('mousemove', move);
      clearTimeout(timer);
    };
  }, [sub]);

  const run = (operation: () => void) => {
    if (!readOnly && writableBookmark(editor, node.blockId)) operation();
    onClose();
  };

  const transfer = (operation: () => Promise<unknown>) => {
    void operation().catch(() => notify.error(t('web.bookmark.actionFailed')));
    onClose();
  };

  const copy = (value: string) =>
    transfer(() => copyTextToClipboard(value).then(() => notify.success(t('chat.success.copied'))));
  const act = (value: BookmarkAction) => {
    bookmarkAction(editor, node.blockId, value);
    onClose();
  };

  const submenu = (type: 'turn' | 'convert' | 'align') => ({
    submenu: true,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': sub?.type === type,
    onMouseEnter: (event: React.MouseEvent<HTMLButtonElement>) => {
      focusSubmenu.current = false;
      setSub({ type, anchor: event.currentTarget });
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      focusSubmenu.current = true;
      setSub({ type, anchor: event.currentTarget });
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        focusSubmenu.current = true;
        setSub({ type, anchor: event.currentTarget });
      }
    },
  });
  const divider = <div className='-mx-2 my-2 border-t border-border-primary' />;

  return (
    <Popover
      open
      anchorEl={anchorEl}
      onClose={onClose}
      disableEnforceFocus
      disableRestoreFocus
      anchorOrigin={anchorOrigin}
      transformOrigin={transformOrigin}
      PaperProps={pdfMenuPaper}
      onKeyDownCapture={(event) => {
        if (sub && ['Escape', 'ArrowLeft'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          sub.anchor.focus();
          setSub(undefined);
        }
      }}
    >
      <div
        ref={menu}
        className='max-h-[calc(100dvh-32px)] w-[240px] max-w-[calc(100vw-32px)] overflow-y-auto p-2'
        data-testid='bookmark-menu'
      >
        <div className='px-2 py-1.5 text-xs font-medium leading-[18px] text-text-tertiary'>
          {isEmbed ? t('web.bookmark.embedTitle', { defaultValue: 'Web Embed' }) : t('web.bookmark.title')}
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
              onClick={() => run(() => CustomEditor.duplicateBlock(editor, node.blockId, node.blockId))}
            >
              {t('button.duplicate')}
            </PDFMenuRow>
          </>
        )}
        <PDFMenuRow
          icon={pdfIcons.link}
          onClick={() => transfer(() => copyBlockLink(context.workspaceId, context.viewId, node.blockId))}
        >
          {t('document.plugins.optionAction.copyLinkToBlock')}
        </PDFMenuRow>
        {source && (
          <PDFMenuRow icon={pdfIcons.original} onClick={() => copy(source)}>
            {t('document.plugins.pdf.copyLinkToOriginal')}
          </PDFMenuRow>
        )}
        {!readOnly && context.addPage && canContainBookmarkPage(editor, node.blockId) && (
          <PDFMenuRow icon={pdfIcons.turn} {...submenu('turn')}>
            {t('document.plugins.optionAction.turnInto')}
          </PDFMenuRow>
        )}
        {!!node.data.url && (
          <>
            {divider}
            {!readOnly && (
              <>
                <PDFMenuRow
                  icon={
                    <span
                      className='bookmark-menu-icon'
                      style={{ maskImage: `url("${convertIcon}")`, WebkitMaskImage: `url("${convertIcon}")` }}
                    />
                  }
                  {...submenu('convert')}
                >
                  {t('web.bookmark.convert')}
                </PDFMenuRow>
                <PDFMenuRow
                  icon={pdfIcons.replace}
                  onClick={() => run(() => openPopover(node.blockId, BlockType.LinkPreview))}
                >
                  {t('document.plugins.pdf.replace')}
                </PDFMenuRow>
              </>
            )}
            <PDFMenuRow
              icon={
                <span
                  className='bookmark-menu-icon'
                  style={{ maskImage: `url("${reloadIcon}")`, WebkitMaskImage: `url("${reloadIcon}")` }}
                />
              }
              onClick={() => act('reload')}
            >
              {t('web.bookmark.reload')}
            </PDFMenuRow>
            {isEmbed && (
              <PDFMenuRow icon={pdfIcons.fullscreen} onClick={() => act('fullscreen')}>
                {t('document.plugins.pdf.fullScreen')}
              </PDFMenuRow>
            )}
            {isEmbed && source && (
              <PDFMenuRow icon={pdfIcons.open} onClick={() => transfer(() => openUrl(source, '_blank'))}>
                {t('document.plugins.pdf.openInBrowser')}
              </PDFMenuRow>
            )}
            {!readOnly && (
              <>
                <PDFMenuRow
                  icon={hasCaption ? (
                    <span
                      className='bookmark-menu-icon'
                      style={{ maskImage: `url("${removeCaptionIcon}")`, WebkitMaskImage: `url("${removeCaptionIcon}")` }}
                    />
                  ) : pdfIcons.caption}
                  onClick={() =>
                    hasCaption
                      ? run(() => CustomEditor.setBlockData(editor, node.blockId, { caption: undefined }))
                      : act('caption')
                  }
                >
                  {t(
                    hasCaption
                      ? 'document.plugins.pdf.removeCaption'
                      : 'document.plugins.pdf.addCaption'
                  )}
                </PDFMenuRow>
                {isEmbed && (
                  <PDFMenuRow icon={pdfIcons.align} {...submenu('align')}>
                    {t('document.plugins.optionAction.align')}
                  </PDFMenuRow>
                )}
                <PDFMenuRow
                  icon={
                    <span
                      className='bookmark-menu-icon'
                      style={{ maskImage: `url("${unlinkIcon}")`, WebkitMaskImage: `url("${unlinkIcon}")` }}
                    />
                  }
                  onClick={() => run(() => convertBookmark(editor, node.blockId, 'text'))}
                >
                  {t('web.bookmark.removeLink')}
                </PDFMenuRow>
              </>
            )}
          </>
        )}
        {!readOnly && (
          <>
            {divider}
            {/* A void card has no selectable text to anchor an inline comment. */}
            <PDFMenuRow icon={<DriveIcon name='comment' />} disabled>
              {t('document.plugins.optionAction.comment', { defaultValue: 'Comment' })}
            </PDFMenuRow>
            {ai && (
              <PDFMenuRow icon={<PDFMenuAIIcon />} onClick={() => act('ask')}>
                {t('document.plugins.pdf.askAI')}
              </PDFMenuRow>
            )}
          </>
        )}
      </div>
      <Popper
        open={!!sub}
        anchorEl={subAnchor}
        placement='right-start'
        className={pdfMenuPaper.className}
        popperOptions={{
          onFirstUpdate: () => {
            if (focusSubmenu.current) panel.current?.querySelector('button')?.focus();
          },
        }}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          { name: 'flip', options: { fallbackPlacements: ['left-start'], padding: 16 } },
          { name: 'preventOverflow', options: { padding: 16, altAxis: true } },
        ]}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      >
        <div ref={panel} role='menu' className='w-[240px] p-2' data-testid='bookmark-submenu'>
          {sub?.type === 'turn' && (
            <PDFMenuRow onClick={() => transfer(() => turnBookmarkIntoPage(editor, context, node.blockId))}>
              {t('editor.page')}
            </PDFMenuRow>
          )}
          {sub?.type === 'align' && (
            <DriveAlignItems
              align={node.data.align ?? AlignType.Center}
              onChange={(align) => run(() => CustomEditor.setBlockData(editor, node.blockId, { align }))}
            />
          )}
          {sub?.type === 'convert' && (
            <>
              <PDFMenuRow
                onClick={() =>
                  run(() =>
                    convertBookmark(
                      editor,
                      node.blockId,
                      node.data.preview_type === LinkPreviewType.Embed ? 'bookmark' : 'embed'
                    )
                  )
                }
              >
                {t(node.data.preview_type === LinkPreviewType.Embed ? 'web.bookmark.bookmark' : 'web.bookmark.embed')}
              </PDFMenuRow>
              <PDFMenuRow onClick={() => transfer(() => convertBookmarkToMention(editor, node.blockId, context))}>
                {t('web.bookmark.mention')}
              </PDFMenuRow>
              <PDFMenuRow onClick={() => run(() => convertBookmark(editor, node.blockId, 'url'))}>URL</PDFMenuRow>
            </>
          )}
        </div>
      </Popper>
    </Popover>
  );
}
