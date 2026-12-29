import { PopoverProps } from '@mui/material/Popover';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element } from 'slate';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId, getBlockEntry } from '@/application/slate-yjs/utils/editor';
import { AlignType, BlockData } from '@/application/types';
import { ReactComponent as AlignCenterSvg } from '@/assets/icons/align_center.svg';
import { ReactComponent as AlignLeftSvg } from '@/assets/icons/align_left.svg';
import { ReactComponent as AlignRightSvg } from '@/assets/icons/align_right.svg';
import { Popover } from '@/components/_shared/popover';
import { SelectionToolbarContext } from '@/components/editor/components/toolbar/selection-toolbar/SelectionToolbar.hooks';

import ActionButton from './ActionButton';

const popoverProps: Partial<PopoverProps> = {
  anchorOrigin: {
    vertical: 'bottom',
    horizontal: 'center',
  },
  transformOrigin: {
    vertical: -8,
    horizontal: 'center',
  },
  slotProps: {
    paper: {
      className: 'bg-[var(--fill-toolbar)] rounded-[6px]',
    },
  },
};

export function Align({ blockId, enabled = true }: { blockId?: string; enabled?: boolean }) {
  const [open, setOpen] = useState(false);

  const ref = useRef<HTMLButtonElement | null>(null);
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;

  const getNode = useCallback(() => {
    let node: Element | null = null;

    if (!blockId) {
      node = getBlockEntry(editor)?.[0] as Element;
    } else {
      const entry = findSlateEntryByBlockId(editor, blockId);

      if (!entry) return null;

      node = entry[0];
    }

    return node;
  }, [editor, blockId]);

  const getAlign = useCallback(() => {
    try {
      const node = getNode();

      if (!node) return;

      return (node.data as BlockData).align;
    } catch (e) {
      return;
    }
  }, [getNode]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);

  const activeIcon = useCallback(() => {
    const align = getAlign();

    switch (align) {
      case AlignType.Left:
        return <AlignLeftSvg className={'h-4 w-4 text-text-action'} />;
      case 'center':
        return <AlignCenterSvg className={'h-4 w-4 text-text-action'} />;
      case 'right':
        return <AlignRightSvg className={'h-4 w-4 text-text-action'} />;
      default:
        return <AlignLeftSvg className={'h-4 w-4'} />;
    }
  }, [getAlign]);

  const selectionToolbarContext = useContext(SelectionToolbarContext);

  const toggleAlign = useCallback(
    (align: AlignType) => {
      return () => {
        try {
          const node = getNode();

          if (!node) return;

          CustomEditor.setBlockData(editor, node.blockId as string, {
            align,
          });
          handleClose();

          selectionToolbarContext?.rePosition();
        } catch (e) {
          return;
        }
      };
    },
    [getNode, editor, handleClose, selectionToolbarContext]
  );

  useEffect(() => {
    if (!enabled) {
      setOpen(false);
    }
  }, [enabled]);

  const label = t('document.plugins.optionAction.align');

  return (
    <>
      <ActionButton
        ref={ref}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleOpen();
        }}
        disabled={!enabled}
        aria-label={label}
        tooltip={enabled ? label : undefined}
      >
        {enabled ? activeIcon() : <AlignLeftSvg className='h-4 w-4' />}
      </ActionButton>

      <Popover
        keepMounted={false}
        disableAutoFocus={true}
        disableEnforceFocus={true}
        disableRestoreFocus={true}
        onClose={() => {
          setOpen(false);
        }}
        open={open && enabled}
        anchorEl={ref.current}
        {...popoverProps}
      >
        <div className={'flex h-[32px] items-center justify-center px-2'}>
          <ActionButton
            active={getAlign() === AlignType.Left}
            tooltip={t('document.plugins.optionAction.left')}
            onClick={toggleAlign(AlignType.Left)}
          >
            <AlignLeftSvg className='h-4 w-4' />
          </ActionButton>
          <ActionButton
            active={getAlign() === AlignType.Center}
            tooltip={t('document.plugins.optionAction.center')}
            onClick={toggleAlign(AlignType.Center)}
          >
            <AlignCenterSvg className='h-4 w-4' />
          </ActionButton>
          <ActionButton
            active={getAlign() === AlignType.Right}
            tooltip={t('document.plugins.optionAction.right')}
            onClick={toggleAlign(AlignType.Right)}
          >
            <AlignRightSvg className='h-4 w-4' />
          </ActionButton>
        </div>
      </Popover>
    </>
  );
}

export default Align;
