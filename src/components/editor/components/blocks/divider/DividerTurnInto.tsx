import Popper, { PopperProps } from '@mui/material/Popper';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { BlockType } from '@/application/types';
import { DividerNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { notifyViewCreationError } from '@/components/error/notify-view-creation-error';

import { imageMenuPaper, ImageMenuRow } from '../image/ImageIcons';
import { canContainChildPage, turnBlockIntoPage } from '../turn-block-into-page';

const modifiers: PopperProps['modifiers'] = [
  { name: 'offset', options: { offset: [0, 12] } },
  { name: 'flip', options: { fallbackPlacements: ['left-start'], padding: 12 } },
  { name: 'preventOverflow', options: { padding: 12, altAxis: true } },
];

export function DividerTurnInto({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const context = useEditorContext();
  const readOnly = useReadOnly();
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const focusPage = useRef(false);

  const pendingClose = useRef<number | undefined>(undefined);
  const popperOptions = useMemo(
    () => ({
      onFirstUpdate: () => {
        if (focusPage.current) panel.current?.querySelector('button')?.focus();
      },
    }),
    []
  );

  function keepOpen() {
    window.clearTimeout(pendingClose.current);
  }

  // Allow crossing the gap to the portalled Page row in either direction.
  function scheduleClose() {
    keepOpen();
    pendingClose.current = window.setTimeout(() => setAnchor(null), 150);
  }

  useEffect(() => () => window.clearTimeout(pendingClose.current), []);

  if (readOnly || !context.addPage || !canContainChildPage(editor, blockId)) return null;

  function open(button: HTMLElement, focus: boolean) {
    keepOpen();
    focusPage.current = focus;
    setAnchor(button);
    if (focus) panel.current?.querySelector('button')?.focus();
  }

  function convert() {
    onClose();
    void turnBlockIntoPage<DividerNode>(editor, context, blockId, BlockType.DividerBlock, ({ data }) => ({
      name: t('document.slashMenu.name.divider'),
      data: data ?? {},
    })).catch((error) => notifyViewCreationError(error, t, t('document.plugins.subPage.errors.failedCreatePage')));
  }

  return (
    <div
      onMouseEnter={keepOpen}
      onMouseLeave={scheduleClose}
      onKeyDown={(event) => {
        if (anchor && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
          event.preventDefault();
          event.stopPropagation();
          keepOpen();
          anchor.focus();
          setAnchor(null);
        }
      }}
    >
      <ImageMenuRow
        icon='turn'
        submenu
        aria-haspopup='menu'
        aria-expanded={!!anchor}
        onMouseEnter={(event) => open(event.currentTarget, false)}
        onClick={(event) => open(event.currentTarget, true)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            open(event.currentTarget, true);
          }
        }}
      >
        {t('document.plugins.optionAction.turnInto')}
      </ImageMenuRow>
      <Popper
        open={!!anchor}
        anchorEl={anchor}
        placement='right-start'
        className={imageMenuPaper.className}
        modifiers={modifiers}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
        popperOptions={popperOptions}
      >
        <div ref={panel} role='menu' className='w-[240px] p-2'>
          <ImageMenuRow onClick={convert}>{t('editor.page')}</ImageMenuRow>
        </div>
      </Popper>
    </div>
  );
}
