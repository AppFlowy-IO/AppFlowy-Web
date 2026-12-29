import { PopoverOrigin, Popper, Theme } from '@mui/material';
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { AudioUrlType, BlockType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { AudioBlockNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { copyBlockLink } from '@/components/editor/utils/copy-block-link';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { copyTextToClipboard } from '@/utils/copy';
import { downloadBlob, openFileUrl } from '@/utils/download';
import { isLocalFilePath, resolveFileUrl } from '@/utils/file-storage-url';

import { pdfIcons, PDFMenuRow, pdfMenuPaper } from '../pdf/PDFMenuItems';

import { audioAction } from './audio-actions';
import { audioName } from './audio-data';
import { retainAudioFile } from './audio-file-cache';
import { writableAudio } from './audio-upload';
import { useAudioUploading } from './audio-upload-state';
import { turnAudioIntoPage } from './turn-audio-into-page';

// Popper rebuilds its positioning instance, and reruns onFirstUpdate, whenever
// these props change identity. Keep them stable across renders.
const submenuModifiers = [
  { name: 'offset', options: { offset: [0, 4] } },
  { name: 'flip', options: { fallbackPlacements: ['left-start'], padding: 16 } },
  { name: 'preventOverflow', options: { padding: 16, altAxis: true } },
];
const submenuSx = { zIndex: (theme: Theme) => theme.zIndex.modal + 1 };
const focusFirstItem = (panel: HTMLElement | null) =>
  panel?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();

// Popper renders the submenu in a portal, so DOM mouseleave on the parent
// cannot distinguish crossing to the submenu from leaving the entire branch.
function trackSubmenuPointer(anchor: HTMLElement, panel: RefObject<HTMLElement>, close: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onMove = (event: MouseEvent) => {
    const target = event.target;

    if (!(target instanceof Node)) return;
    if (anchor.contains(target) || panel.current?.contains(target)) {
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

export function AudioBlockMenu({
  node,
  anchorEl,
  onClose,
  anchorOrigin,
  transformOrigin,
}: {
  node: AudioBlockNode;
  anchorEl: HTMLElement;
  onClose: () => void;
  anchorOrigin?: PopoverOrigin;
  transformOrigin?: PopoverOrigin;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const context = useEditorContext();
  const readOnly = useReadOnly() || editor.isElementReadOnly(node);
  const owner = useAuthenticatedUserIdOptional();
  const uploading = useAudioUploading(editor, node.blockId);
  const { openPopover } = usePopoverContext();
  const menu = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const focusSubmenu = useRef(false);
  // The Turn into row while its submenu is open.
  const [sub, setSub] = useState<HTMLElement>();
  const subAnchor = useMemo(
    () =>
      sub && {
        contextElement: sub,
        getBoundingClientRect: () => {
          const row = sub.getBoundingClientRect();
          const rect = menu.current?.getBoundingClientRect() || row;

          return new DOMRect(rect.x, row.y, rect.width, row.height);
        },
      },
    [sub]
  );

  // A submenu opened from the keyboard receives focus once, when its panel
  // first renders. Popper portals the panel after this component's effects, so
  // its first update finishes what an early effect could not.
  const focusOpenSubmenu = useCallback(() => {
    if (!focusSubmenu.current) return;
    const item = submenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');

    if (!item) return;
    item.focus();
    focusSubmenu.current = false;
  }, []);
  const popperOptions = useMemo(() => ({ onFirstUpdate: focusOpenSubmenu }), [focusOpenSubmenu]);

  useEffect(focusOpenSubmenu, [sub, focusOpenSubmenu]);

  useEffect(() => {
    if (!sub) return;
    return trackSubmenuPointer(sub, submenuRef, () => {
      focusSubmenu.current = false;
      setSub(undefined);
    });
  }, [sub]);
  const source = resolveFileUrl(node.data.url || '', context.workspaceId, context.viewId);
  const available = !!source && !isLocalFilePath(source);
  const pending = uploading || !!node.data.pending_upload_id || !!node.data.retry_local_url;
  const run = (operation: () => void) => {
    if (!readOnly && writableAudio(editor, node.blockId)) operation();
    onClose();
  };

  const transfer = (operation: () => Promise<void>) => {
    void operation().catch(() => notify.error(t('web.audioBlock.actionFailed')));
    onClose();
  };

  const copy = (url: string) =>
    transfer(() => copyTextToClipboard(url).then(() => notify.success(t('chat.success.copied'))));
  const openSubmenu = (anchor: HTMLElement, focus = true) => {
    // An open submenu is kept, not recreated: its panel can take focus now.
    const open = sub === anchor;

    focusSubmenu.current = focus && !open;
    if (focus && open) focusFirstItem(submenuRef.current);
    if (!open) setSub(anchor);
  };

  const turnIntoSubmenu = {
    submenu: true,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': !!sub,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => openSubmenu(event.currentTarget),
    onMouseEnter: (event: React.MouseEvent<HTMLButtonElement>) => openSubmenu(event.currentTarget, false),
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        openSubmenu(event.currentTarget);
      }
    },
  };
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
        if (sub && ['Escape', 'ArrowLeft'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          focusSubmenu.current = false;
          sub.focus();
          setSub(undefined);
        }
      }}
    >
      <div
        ref={menu}
        className='max-h-[calc(100dvh-32px)] w-[240px] max-w-[calc(100vw-32px)] overflow-y-auto p-2'
        data-testid='audio-menu'
      >
        <div className='px-2 py-1.5 text-xs font-medium leading-[18px] text-text-tertiary'>
          {t('web.audioBlock.title')}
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
          onClick={() => transfer(() => copyBlockLink(context.workspaceId, context.viewId, node.blockId))}
        >
          {t('document.plugins.optionAction.copyLinkToBlock')}
        </PDFMenuRow>
        {node.data.url && node.data.url_type === AudioUrlType.Network && (
          <PDFMenuRow icon={pdfIcons.original} onClick={() => copy(node.data.url!)}>
            {t('document.plugins.pdf.copyLinkToOriginal')}
          </PDFMenuRow>
        )}
        {!readOnly && context.addPage && (
          <PDFMenuRow icon={pdfIcons.turn} {...turnIntoSubmenu}>
            {t('document.plugins.optionAction.turnInto')}
          </PDFMenuRow>
        )}
        {!!node.data.url && (
          <>
            {divider}
            {!readOnly && (
              <PDFMenuRow
                icon={pdfIcons.replace}
                onClick={() => run(() => openPopover(node.blockId, BlockType.AudioBlock))}
              >
                {t('document.plugins.pdf.replace')}
              </PDFMenuRow>
            )}
            {node.data.url_type !== AudioUrlType.Network && (
              <PDFMenuRow
                icon={pdfIcons.download}
                disabled={!available}
                onClick={() =>
                  transfer(async () => {
                    // Reuse bytes the player already downloaded.
                    const file = retainAudioFile(source, owner);

                    try {
                      downloadBlob(await file.load(), audioName(node.data));
                    } finally {
                      file.release();
                    }
                  })
                }
              >
                {t('button.download')}
              </PDFMenuRow>
            )}
            <PDFMenuRow
              icon={pdfIcons.open}
              disabled={!available}
              onClick={() => transfer(() => openFileUrl(source, '_blank', audioName(node.data)))}
            >
              {t('document.plugins.pdf.openInBrowser')}
            </PDFMenuRow>
            {!readOnly && (
              <PDFMenuRow
                icon={pdfIcons.caption}
                onClick={() => {
                  if (typeof node.data.caption === 'string') {
                    run(() => CustomEditor.setBlockData(editor, node.blockId, { caption: undefined }));
                  } else {
                    audioAction(editor, node.blockId, 'caption');
                    onClose();
                  }
                }}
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
      </div>
      <Popper
        open={!!sub}
        anchorEl={subAnchor}
        placement='right-start'
        popperOptions={popperOptions}
        className={pdfMenuPaper.className}
        modifiers={submenuModifiers}
        sx={submenuSx}
      >
        <div
          ref={submenuRef}
          role='menu'
          className='max-h-[calc(100dvh-32px)] w-[240px] overflow-y-auto p-2'
          data-testid='audio-submenu'
        >
          <PDFMenuRow
            disabled={pending}
            onClick={() => transfer(() => turnAudioIntoPage(editor, context, node.blockId))}
          >
            {t('editor.page')}
          </PDFMenuRow>
        </div>
      </Popper>
    </Popover>
  );
}
