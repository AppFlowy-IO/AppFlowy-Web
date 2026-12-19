import { Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { DropIndicator } from '@atlaskit/pragmatic-drag-and-drop-react-drop-indicator/box';
import React, { FC, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { ErrorBoundary, FallbackProps } from 'react-error-boundary';
import { ReactEditor, RenderElementProps, useSelected, useSlateStatic } from 'slate-react';

import { highlightDocumentBlock, clearDocumentBlockHighlight } from '@/components/editor/utils/reveal-document-block';
import { isDatabaseBlockType } from '@/application/database-block';
import { YjsEditor } from '@/application/slate-yjs';
import { CONTAINER_BLOCK_TYPES, SOFT_BREAK_TYPES } from '@/application/slate-yjs/command/const';
import { BlockData, BlockType, ColumnNodeData, YjsEditorKey } from '@/application/types';
import {
  AIMeetingBlock,
  AIMeetingSection,
  AIMeetingSpeakerBlock,
} from '@/components/editor/components/blocks/ai-meeting';
import { AudioBlock } from '@/components/editor/components/blocks/audio';
import { BreadcrumbBlock } from '@/components/editor/components/blocks/breadcrumb/BreadcrumbBlock';
import { BulletedList } from '@/components/editor/components/blocks/bulleted-list';
import { Callout } from '@/components/editor/components/blocks/callout';
import { CodeBlock } from '@/components/editor/components/blocks/code';
import { Column, Columns } from '@/components/editor/components/blocks/columns';
import { DatabaseBlock } from '@/components/editor/components/blocks/database';
import { DividerNode } from '@/components/editor/components/blocks/divider';
import { FileBlock } from '@/components/editor/components/blocks/file';
import { GalleryBlock } from '@/components/editor/components/blocks/gallery';
import { GoogleDriveBlock } from '@/components/editor/components/blocks/google-drive';
import { Heading } from '@/components/editor/components/blocks/heading';
import { ImageBlock } from '@/components/editor/components/blocks/image';
import { LinkPreview } from '@/components/editor/components/blocks/link-preview';
import { MathEquation } from '@/components/editor/components/blocks/math-equation';
import { NumberedList } from '@/components/editor/components/blocks/numbered-list';
import { Outline } from '@/components/editor/components/blocks/outline';
import { Page } from '@/components/editor/components/blocks/page';
import { Paragraph } from '@/components/editor/components/blocks/paragraph';
import { PDFBlock } from '@/components/editor/components/blocks/pdf';
import { Quote } from '@/components/editor/components/blocks/quote';
import SimpleTable from '@/components/editor/components/blocks/simple-table/SimpleTable';
import SimpleTableCell from '@/components/editor/components/blocks/simple-table/SimpleTableCell';
import SimpleTableRow from '@/components/editor/components/blocks/simple-table/SimpleTableRow';
import { TableBlock, TableCellBlock } from '@/components/editor/components/blocks/table';
import { Text } from '@/components/editor/components/blocks/text';
import { VideoBlock } from '@/components/editor/components/blocks/video';
import { handleBlockDrop } from '@/components/editor/components/drag-drop/handleBlockDrop';
import { useBlockDrop } from '@/components/editor/components/drag-drop/useBlockDrop';
import { usePopoverMountSignal } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { BlockNotFound } from '@/components/editor/components/element/BlockNotFound';
import { EditorElementProps, TextNode } from '@/components/editor/editor.type';
import { useEditorContext, useEditorLocalState } from '@/components/editor/EditorContext';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { ElementFallbackRender } from '@/components/error/ElementFallbackRender';
import { renderColor } from '@/utils/color';

import SubPage from 'src/components/editor/components/blocks/sub-page/SubPage';
import { TodoList } from 'src/components/editor/components/blocks/todo-list';
import { ToggleList } from 'src/components/editor/components/blocks/toggle-list';

export const Element = ({
  element: node,
  attributes,
  children,
}: RenderElementProps & {
  element: EditorElementProps['node'];
}) => {
  const { jumpBlockId, onJumpedBlockId, readOnly, viewId } = useEditorContext();
  const previewId = useEditorPreviewId();
  const { selectedBlockIds } = useEditorLocalState();

  const { blockId, type } = node;

  usePopoverMountSignal(blockId);
  const isSelected = useSelected();
  const selected = useMemo(() => {
    if (blockId && selectedBlockIds?.includes(blockId)) {
      return true;
    }

    if (
      [
        ...CONTAINER_BLOCK_TYPES,
        ...SOFT_BREAK_TYPES,
        // Closing the menu restores a Slate caret. Only block selection paints the breadcrumb.
        BlockType.BreadcrumbBlock,
        BlockType.HeadingBlock,
        BlockType.TableBlock,
        BlockType.TableCell,
        BlockType.SimpleTableBlock,
      ].includes(type as BlockType)
    ) {
      return false;
    }

    return isSelected;
  }, [blockId, selectedBlockIds, type, isSelected]);

  const editor = useSlateStatic();
  const highlightedElementRef = React.useRef<HTMLElement>();
  const [blockElement, setBlockElement] = React.useState<HTMLElement | null>(null);
  const allowBlockDrop = useMemo(() => {
    if (readOnly || type === YjsEditorKey.text) {
      return false;
    }

    const blockType = node.type as BlockType;

    return ![BlockType.SimpleTableRowBlock, BlockType.SimpleTableCellBlock].includes(blockType);
  }, [node.type, readOnly, type]);

  const scrollAndHighlight = useCallback(
    async (element: HTMLElement) => {
      element.scrollIntoView({ block: 'start' });
      highlightDocumentBlock(element);
      highlightedElementRef.current = element;
      onJumpedBlockId?.();
    },
    [onJumpedBlockId]
  );

  useLayoutEffect(() => {
    if (previewId || !jumpBlockId || node.blockId !== jumpBlockId) {
      return;
    }

    const element = ReactEditor.toDOMNode(editor, node);

    const delayTimer = setTimeout(() => {
      void scrollAndHighlight(element);
    }, 1000);

    return () => clearTimeout(delayTimer);
  }, [editor, jumpBlockId, node, onJumpedBlockId, previewId, scrollAndHighlight]);

  useEffect(() => {
    return () => {
      if (highlightedElementRef.current) {
        clearDocumentBlockHighlight(highlightedElementRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!allowBlockDrop) {
      setBlockElement(null);
      return;
    }

    try {
      const domNode = ReactEditor.toDOMNode(editor, node);

      setBlockElement((current) => (current === domNode ? current : domNode));
    } catch {
      setBlockElement(null);
    }
  }, [allowBlockDrop, editor, node]);

  const onDropBlock = useCallback(
    ({ sourceBlockId, targetBlockId, edge }: { sourceBlockId: string; targetBlockId: string; edge: Edge }) => {
      if (!allowBlockDrop) return;

      handleBlockDrop({
        editor: editor as YjsEditor,
        sourceBlockId,
        targetBlockId,
        edge,
      });
    },
    [allowBlockDrop, editor]
  );

  const { isDraggingOver, dropEdge } = useBlockDrop({
    blockId: allowBlockDrop ? blockId ?? undefined : undefined,
    element: allowBlockDrop ? blockElement : null,
    onDrop: onDropBlock,
  });
  const Component = useMemo(() => {
    if (isDatabaseBlockType(type)) {
      return DatabaseBlock;
    }

    switch (type) {
      case BlockType.HeadingBlock:
        return Heading;
      case BlockType.TodoListBlock:
        return TodoList;
      case BlockType.ToggleListBlock:
        return ToggleList;
      case BlockType.Paragraph:
        return Paragraph;
      case BlockType.DividerBlock:
        return DividerNode;
      case BlockType.Page:
        return Page;
      case BlockType.QuoteBlock:
        return Quote;
      case BlockType.BulletedListBlock:
        return BulletedList;
      case BlockType.NumberedListBlock:
        return NumberedList;
      case BlockType.CodeBlock:
        return CodeBlock;
      case BlockType.CalloutBlock:
        return Callout;
      case BlockType.EquationBlock:
        return MathEquation;
      case BlockType.ImageBlock:
        return ImageBlock;
      case BlockType.BreadcrumbBlock:
        return BreadcrumbBlock;
      case BlockType.OutlineBlock:
        return Outline;
      case BlockType.TableBlock:
        return TableBlock;
      case BlockType.TableCell:
        return TableCellBlock;
      case BlockType.LinkPreview:
        return LinkPreview;
      case BlockType.FileBlock:
        return FileBlock;
      case BlockType.GalleryBlock:
        return GalleryBlock;
      case BlockType.SubpageBlock:
      case BlockType.LinkedPageBlock:
        return SubPage;
      case BlockType.SimpleTableBlock:
        return SimpleTable;
      case BlockType.SimpleTableRowBlock:
        return SimpleTableRow;
      case BlockType.SimpleTableCellBlock:
        return SimpleTableCell;
      case BlockType.VideoBlock:
        return VideoBlock;
      case BlockType.AudioBlock:
        return AudioBlock;
      case BlockType.GoogleDriveBlock:
        return GoogleDriveBlock;
      case BlockType.ColumnsBlock:
        return Columns;
      case BlockType.ColumnBlock:
        return Column;
      case BlockType.AIMeetingBlock:
        return AIMeetingBlock;
      case BlockType.AIMeetingSummaryBlock:
      case BlockType.AIMeetingNotesBlock:
      case BlockType.AIMeetingTranscriptionBlock:
        return AIMeetingSection;
      case BlockType.AIMeetingSpeakerBlock:
        return AIMeetingSpeakerBlock;
      case BlockType.PDFBlock:
        return PDFBlock;
      default:
        return BlockNotFound;
    }
  }, [type]) as FC<EditorElementProps>;

  const blockStyle = useMemo(() => {
    const type = node.type as BlockType;
    const style = {
      scrollMarginTop: '100px',
    };

    if (type === BlockType.ColumnBlock) {
      const ratio = (node.data as ColumnNodeData)?.ratio;

      Object.assign(style, {
        flexGrow: ratio ? ratio * 1000 : 500,
        flexBasis: 0,
        flexShrink: 0,
        overflowX: 'hidden',
      });
    }

    return style;
  }, [node.data, node.type]);

  const className = useMemo(() => {
    const data = (node.data as BlockData) || {};
    const align = data.align;
    const classList = ['block-element flex-col relative flex rounded-[4px]'];

    if (selected) {
      classList.push('selected');
    }

    if (align) {
      classList.push(`block-align-${align}`);
    }

    return classList.join(' ');
  }, [node.data, selected]);

  const style = useMemo(() => {
    const data = (node.data as BlockData) || {};
    const properties = {
      backgroundColor: !selected && data.bgColor ? renderColor(data.bgColor) : undefined,
      // Desktop paints the background on the content container with a 4px radius.
      borderRadius: data.bgColor && node.type !== BlockType.CalloutBlock ? 4 : undefined,
      color: data.font_color ? renderColor(data.font_color) : undefined,
    };

    const type = node.type as BlockType;

    if (type === BlockType.ColumnsBlock) {
      Object.assign(properties, {
        display: 'flex',
        width: '100%',
      });
    }

    return properties;
  }, [node.data, node.type, selected]);

  const fallbackRender = useMemo(() => {
    return (props: FallbackProps) => {
      return <ElementFallbackRender {...props} description={JSON.stringify(node)} />;
    };
  }, [node]);

  if (type === YjsEditorKey.text) {
    return (
      <Text {...attributes} node={node as TextNode}>
        {children}
      </Text>
    );
  }

  if ([BlockType.SimpleTableRowBlock, BlockType.SimpleTableCellBlock].includes(node.type as BlockType)) {
    return (
      <Component node={node} {...attributes} data-block-id={blockId} data-document-id={previewId ? undefined : viewId}>
        {children}
      </Component>
    );
  }

  return (
    <ErrorBoundary fallbackRender={fallbackRender}>
      <div
        {...attributes}
        data-block-type={type}
        data-block-id={blockId}
        data-document-id={previewId ? undefined : viewId}
        className={`${className} ${allowBlockDrop && isDraggingOver ? 'block-drop-target' : ''}`}
        style={blockStyle}
      >
        {allowBlockDrop && isDraggingOver && dropEdge === 'top' && <DropIndicator edge='top' gap='8px' />}
        <Component style={style} className={`flex w-full flex-col`} node={node}>
          {children}
        </Component>
        {allowBlockDrop && isDraggingOver && dropEdge === 'bottom' && <DropIndicator edge='bottom' gap='8px' />}
      </div>
    </ErrorBoundary>
  );
};
