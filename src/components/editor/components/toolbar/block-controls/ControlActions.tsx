import { IconButton, Tooltip } from '@mui/material';
import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { CONTAINER_BLOCK_TYPES } from '@/application/slate-yjs/command/const';
import { filterValidNodes, findSlateEntryByBlockId, getSelectedPaths } from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';
import { ReactComponent as BreadcrumbAddSvg } from '@/assets/icons/breadcrumb-add.svg';
import { ReactComponent as BreadcrumbDragSvg } from '@/assets/icons/database-template/drag-element.svg';
import { ReactComponent as DragSvg } from '@/assets/icons/drag.svg';
import { ReactComponent as AddSvg } from '@/assets/icons/plus.svg';
import { ReactComponent as TableDragSvg } from '@/assets/icons/simple-table/drag.svg';
import { useBlockDrag } from '@/components/editor/components/drag-drop/useBlockDrag';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';
import ControlsMenu from '@/components/editor/components/toolbar/block-controls/ControlsMenu';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';
import { useEditorLocalState } from '@/components/editor/EditorContext';
import { isMac } from '@/utils/hotkeys';

type ControlActionsProps = {
  blockId: string | null;
  parentId?: string | null;
  setOpenMenu?: (open: boolean) => void;
  onDraggingChange?: (dragging: boolean) => void;
};

const simpleTableDragIcon = <TableDragSvg className="simple-table-block-drag-icon" aria-hidden="true" />;

function ControlActions({ setOpenMenu, blockId, parentId, onDraggingChange }: ControlActionsProps) {
  const { setSelectedBlockIds } = useEditorLocalState();
  const [menuAnchorEl, setMenuAnchorEl] = useState<HTMLElement | null>(null);
  const openMenu = Boolean(menuAnchorEl);
  const menuSelection = useRef<string[]>([]);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);

  const editor = useSlateStatic() as YjsEditor;
  const blockType = blockId && findSlateEntryByBlockId(editor, blockId)?.[0].type;
  const isSimpleTable = blockType === BlockType.SimpleTableBlock;
  const isBreadcrumb = blockType === BlockType.BreadcrumbBlock;
  const { t } = useTranslation();

  const {
    openPanel,
  } = usePanelContext();

  const onAdded = useCallback(() => {
    setTimeout(() => {
      const rect = getRangeRect();

      if (!rect) return;

      openPanel(PanelType.Slash, { top: rect.top, left: rect.left });
    }, 50);

  }, [openPanel]);

  const onClickOptions = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!blockId) return;
    setOpenMenu?.(true);
    setMenuAnchorEl(e.currentTarget as HTMLElement);
    const { selection } = editor;
    const entry = findSlateEntryByBlockId(editor, blockId);

    if(!entry) return;

    const [, nodePath] = entry;

    const selectedPaths = selection && getSelectedPaths(editor);
    const selectedIds = selectedPaths ? filterValidNodes(editor, selectedPaths).map(([node]) => node.blockId as string) : [];
    const ids = selectedIds.includes(blockId) ? selectedIds : [blockId];

    menuSelection.current = ids;
    setSelectedBlockIds?.(ids);

    if (entry[0].type === BlockType.SimpleTableBlock) {
      // The table's leading structural text node is not rendered in the DOM.
      Transforms.deselect(editor);
    } else {
      editor.select(editor.start(nodePath));
    }

  }, [setOpenMenu, editor, blockId, setSelectedBlockIds]);

  const onClickAdd = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    if (!blockId) return;
    const entry = findSlateEntryByBlockId(editor, blockId);

    if(!entry) return;

    const [node, path] = entry;

    if (node.type === BlockType.SimpleTableBlock) {
      // Tables have no rendered leading text and always need a sibling block.
      if (e.altKey) CustomEditor.addAboveBlock(editor, blockId, BlockType.Paragraph, {});
      else CustomEditor.addBelowBlock(editor, blockId, BlockType.Paragraph, {});
      onAdded();
      return;
    }

    const start = editor.start(path);

    ReactEditor.focus(editor);
    Transforms.select(editor, start);

    const type = node.type as BlockType;

    if (CustomEditor.getBlockTextContent(node, 2) === '' && [...CONTAINER_BLOCK_TYPES, BlockType.HeadingBlock].includes(type)) {
      onAdded();
      return;
    }

    if (e.altKey) {
      CustomEditor.addAboveBlock(editor, blockId, BlockType.Paragraph, {});
    } else {
      CustomEditor.addBelowBlock(editor, blockId, BlockType.Paragraph, {});
    }

    onAdded();
  }, [editor, blockId, onAdded]);

  const { isDragging } = useBlockDrag({
    blockId: blockId ?? undefined,
    parentId: parentId ?? undefined,
    dragHandleRef,
    disabled: openMenu,
    onDragChange: onDraggingChange,
  });

  return (
    <div className={'gap-1 flex w-full flex-grow transform items-center justify-end'}>
      <Tooltip
        title={<div className={'flex flex-col items-center justify-center text-center'}>
          <div>{t('blockActions.addBelowTooltip')}</div>
          <div>{`${isMac() ? t('blockActions.addAboveMacCmd') : t('blockActions.addAboveCmd')} ${t('blockActions.addAboveTooltip')}`}</div>
        </div>}
        disableInteractive={true}
      >
        <IconButton
          onClick={onClickAdd}
          size={'small'}
          data-testid={'add-block'}
        >
          {isBreadcrumb ? <BreadcrumbAddSvg /> : <AddSvg />}
        </IconButton>
      </Tooltip>
      <Tooltip
        title={<div className={'flex flex-col items-center justify-center text-center'}>
          <div>{t('blockActions.dragTooltip')}</div>
          <div>{t('blockActions.openMenuTooltip')}</div>
        </div>}
        disableInteractive={true}
      >
        <IconButton
          ref={dragHandleRef}
          size={'small'}
          data-testid={'drag-block'}
          onClick={onClickOptions}
          className={`${isDragging ? 'cursor-grabbing opacity-70' : 'cursor-grab'} ${isSimpleTable ? 'simple-table-block-drag-button' : ''}`}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
        >
          {isSimpleTable ? simpleTableDragIcon : isBreadcrumb ? <BreadcrumbDragSvg /> : <DragSvg />}
        </IconButton>
      </Tooltip>
      {blockId && openMenu && <ControlsMenu
        open={openMenu}
        anchorEl={menuAnchorEl}
        onClose={() => {
          const owned = menuSelection.current;

          setSelectedBlockIds?.((ids) => ids === owned ? [] : ids);
          setMenuAnchorEl(null);
          setOpenMenu?.(false);
        }}
      />}
    </div>
  );
}

export default ControlActions;
