import { Children, forwardRef, useCallback, useMemo } from 'react';

import { BlockType, YjsEditorKey } from '@/application/types';
import { DEFAULT_COLUMN_WIDTH, MIN_WIDTH } from '@/components/editor/components/blocks/simple-table/const';
import { EditorElementProps, SimpleTableCellBlockNode } from '@/components/editor/editor.type';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { renderColor } from '@/utils/color';

import { getSlateNodeType } from './simple-table.utils';
import { effectiveAlign } from './SimpleTable.styles';
import { SimpleTableColumnResizer } from './SimpleTableColumnResizer';
import { useSimpleTableContext } from './SimpleTableContext';

const SimpleTableCell = forwardRef<HTMLTableCellElement, EditorElementProps<SimpleTableCellBlockNode>>(
  ({ node, children, ...attributes }, ref) => {
    const { blockId } = node;
    const previewId = useEditorPreviewId();
    const context = useSimpleTableContext();
    const readOnly = context?.readOnly ?? true;
    const cellPosition = context?.cellPositionById.get(blockId);
    const rowIndex = cellPosition?.row ?? 0;
    const colIndex = cellPosition?.col ?? 0;

    // Read styling from context (always up-to-date)
    const tableData = context?.tableNode?.data;

    const renderedChildren = useMemo(
      () =>
        Children.toArray(children).filter((_, index) => {
          const child = node.children[index];
          const childType = getSlateNodeType(child);

          return childType !== YjsEditorKey.text && childType !== BlockType.SimpleTableRowBlock;
        }),
      [children, node.children]
    );

    const horizontalAlign = effectiveAlign(tableData ?? {}, rowIndex, colIndex, node.data);
    const bgColor = node.data?.bgColor || tableData?.column_colors?.[colIndex] || tableData?.row_colors?.[rowIndex];
    const textColor = node.data?.font_color || tableData?.column_text_colors?.[colIndex] || tableData?.row_text_colors?.[rowIndex];
    const bold = tableData?.column_bold_attributes?.[colIndex] || tableData?.row_bold_attributes?.[rowIndex];
    const span = context?.spans?.get(blockId);
    const covered = span && span.anchor !== blockId;
    const lastColumn = covered ? colIndex : colIndex + (span?.columns ?? 1) - 1;
    const lastWidth = tableData?.column_widths?.[lastColumn] || DEFAULT_COLUMN_WIDTH;
    let width = lastWidth;

    for (let i = colIndex; i < lastColumn; i++) width += tableData?.column_widths?.[i] || DEFAULT_COLUMN_WIDTH;

    // Report hover state to parent context
    const handleMouseEnter = useCallback(() => {
      if (readOnly || context?.interaction) return;
      context?.setHoveringCell({ row: rowIndex, col: colIndex });
    }, [context, rowIndex, colIndex, readOnly]);

    return (
      <td
        data-block-type={node.type}
        data-block-cell={`${previewId ?? ''}${blockId}`}
        data-cell-index={colIndex}
        data-row-index={rowIndex}
        ref={ref}
        {...attributes}
        className={context?.highlights?.get(blockId)}
        rowSpan={covered ? 1 : span?.rows ?? 1}
        colSpan={covered ? 1 : span?.columns ?? 1}
        hidden={covered}
        aria-hidden={covered}
        data-table-cell-horizontal-align={horizontalAlign?.toLowerCase()}
        onMouseEnter={handleMouseEnter}
        style={{
          ...attributes.style,
          display: covered ? 'none' : undefined,
          color: textColor ? renderColor(textColor) : undefined,
          fontWeight: bold ? 'bold' : undefined,
          backgroundColor: bgColor ? renderColor(bgColor) : undefined,
          minWidth: width ? `${width}px` : undefined,
          width: width ? `${width}px` : undefined,
          position: 'relative',
        }}
      >
        <div className={'cell-children'}>{renderedChildren}</div>
        {!readOnly && !covered && <SimpleTableColumnResizer colIndex={lastColumn} initialWidth={lastWidth || MIN_WIDTH} />}
      </td>
    );
  }
);

export default SimpleTableCell;
