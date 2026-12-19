import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockData, BlockType } from '@/application/types';
import { ReactComponent as ChevronRightIcon } from '@/assets/icons/block-menu-chevron-right.svg';
import { ColorTile, ColorTileIcon } from '@/components/_shared/color-picker';
import { Origins, Popover } from '@/components/_shared/popover';
import { BlockNode } from '@/components/editor/editor.type';
import { useEditorSubscriptionPlan } from '@/components/editor/useEditorSubscriptionPlan';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ColorEnum, renderColor } from '@/utils/color';

const origins: Origins = {
  anchorOrigin: {
    vertical: 'top',
    horizontal: 'right',
  },
  transformOrigin: {
    vertical: 'top',
    horizontal: 'left',
  },
};

function Color({ node, onSelectColor }: { node: BlockNode; onSelectColor: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const blockId = node.blockId;
  const hasNonTransparentBg = [BlockType.CalloutBlock, BlockType.OutlineBlock].includes(node.type);
  const selectedColor = node.data?.bgColor || (hasNonTransparentBg ? ColorEnum.Tint10 : '');

  const { isPro } = useEditorSubscriptionPlan(open);

  const builtinColors = useMemo(() => {
    const proPalette = [
      { color: ColorEnum.Tint1, label: t('colors.mauve') },
      { color: ColorEnum.Tint11, label: t('colors.lavender') },
      { color: ColorEnum.Tint2, label: t('colors.lilac') },
      { color: ColorEnum.Tint12, label: t('colors.mallow') },
      { color: ColorEnum.Tint3, label: t('colors.camellia') },
      { color: ColorEnum.Tint13, label: t('colors.rose') },
      { color: ColorEnum.Tint4, label: t('colors.papaya') },
      { color: ColorEnum.Tint5, label: t('colors.mango') },
      { color: ColorEnum.Tint14, label: t('colors.lemon') },
      { color: ColorEnum.Tint6, label: t('colors.olive') },
      { color: ColorEnum.Tint7, label: t('colors.grass') },
      { color: ColorEnum.Tint8, label: t('colors.jade') },
      { color: ColorEnum.Tint9, label: t('colors.azure') },
      ...(!hasNonTransparentBg ? [{ color: ColorEnum.Tint10, label: t('colors.iron') }] : []),
    ];

    const freePalette = [
      { color: ColorEnum.Tint1, label: t('colors.mauve') },
      { color: ColorEnum.Tint2, label: t('colors.lilac') },
      { color: ColorEnum.Tint3, label: t('colors.camellia') },
      { color: ColorEnum.Tint4, label: t('colors.papaya') },
      { color: ColorEnum.Tint5, label: t('colors.mango') },
      { color: ColorEnum.Tint6, label: t('colors.olive') },
      { color: ColorEnum.Tint7, label: t('colors.grass') },
      { color: ColorEnum.Tint8, label: t('colors.jade') },
      { color: ColorEnum.Tint9, label: t('colors.azure') },
    ];

    return [
      { color: hasNonTransparentBg ? ColorEnum.Tint10 : '', label: t('colors.default') },
      ...(isPro ? proPalette : freePalette),
    ];
  }, [isPro, hasNonTransparentBg, t]);

  const handlePickColor = useCallback(
    (bgColor: string) => {
      if (editor.readOnly || !YjsEditor.connected(editor)) return;
      editor.flushLocalChanges();
      const current = findSlateEntryByBlockId(editor, blockId)?.[0];

      if (!current || editor.isElementReadOnly(current)) return;
      const currentColor = (current.data as BlockData)?.bgColor || (hasNonTransparentBg ? ColorEnum.Tint10 : '');

      // A palette choice is one history step, separate from adjacent typing.
      if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
      CustomEditor.setBlockData(editor, blockId, {
        bgColor: bgColor === currentColor ? null : bgColor || null,
      });
      editor.flushLocalChanges();
      if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();

      // Both portaled menus close after this event. Restore real DOM focus so
      // keyboard Undo works even if Slate still considers the editor focused.
      requestAnimationFrame(() => {
        if (editor.readOnly || !YjsEditor.connected(editor)) return;
        const entry = findSlateEntryByBlockId(editor, blockId);

        if (!entry || editor.isElementReadOnly(entry[0])) return;
        if (!editor.selection) editor.select(editor.start(entry[1]));
        ReactEditor.blur(editor);
        ReactEditor.focus(editor);
      });
    },
    [blockId, editor, hasNonTransparentBg]
  );

  return (
    <>
      <Button
        ref={ref}
        size='sm'
        variant='ghost'
        className={'justify-start px-1 py-1.5'}
        onClick={() => {
          setOpen(true);
        }}
      >
        <ColorTileIcon value={renderColor(selectedColor)} />
        {t(node.type === BlockType.CalloutBlock ? 'editor.backgroundColor' : 'document.plugins.table.bgColor')}
        <ChevronRightIcon className='ml-auto h-5 w-5 shrink-0 text-icon-tertiary [&_path]:stroke-current' />
      </Button>
      <Popover
        PaperProps={node.type === BlockType.CalloutBlock ? { className: 'callout-menu-paper' } : undefined}
        open={open}
        anchorEl={ref.current}
        onClose={() => setOpen(false)}
        {...origins}
      >
        <div className='flex w-[200px] flex-col py-1.5'>
          <div className={'px-3.5 pb-2 pt-1.5 text-xs font-medium text-text-tertiary'}>
            {t('editor.backgroundColor')}
          </div>
          <div className={'flex flex-wrap gap-2 px-3.5 pb-1.5'}>
            {builtinColors.map((color) => (
              <Tooltip key={color.color}>
                <TooltipContent>{color.label}</TooltipContent>
                <TooltipTrigger asChild>
                  <ColorTile
                    value={renderColor(color.color)}
                    aria-label={color.label}
                    active={selectedColor === color.color}
                    onClick={() => {
                      handlePickColor(color.color);
                      setOpen(false);
                      onSelectColor();
                    }}
                  />
                </TooltipTrigger>
              </Tooltip>
            ))}
          </div>
        </div>
      </Popover>
    </>
  );
}

export default Color;
