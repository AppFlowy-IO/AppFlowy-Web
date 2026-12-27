import { Children, forwardRef, useMemo } from 'react';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { BlockType } from '@/application/types';
import { EditorElementProps, SimpleTableRowNode } from '@/components/editor/editor.type';
import { renderColor } from '@/utils/color';

import { getSlateNodeType, isSimpleTableCellNode } from './simple-table.utils';
import { useSimpleTableCellContext } from './SimpleTableContext';

const SimpleTableRow = forwardRef<HTMLTableRowElement, EditorElementProps<SimpleTableRowNode>>(
  ({ node, children, ...attributes }, ref) => {
    const { blockId } = node;
    const context = useSimpleTableCellContext();
    const editor = useSlateStatic();
    const path = ReactEditor.findPath(editor, node);
    const renderedCells = useMemo(
      () =>
        Children.toArray(children).filter(
          (_, index) => getSlateNodeType(node.children[index]) === BlockType.SimpleTableCellBlock
        ),
      [children, node.children]
    );
    const firstCell = node.children.find(isSimpleTableCellNode);
    const tableRowIndex = firstCell && context?.cellPositionById.get(firstCell.blockId)?.row;

    // Prefer the semantic table row index; pasted tables may have a hidden
    // Slate text child before the first row while the view is updating.
    const index = tableRowIndex ?? path[path.length - 1];

    const tableData = context?.data;
    const align = tableData?.row_aligns?.[index];
    const bgColor = tableData?.row_colors?.[index];

    return (
      <tr
        data-row-index={index}
        data-block-type={node.type}
        ref={ref}
        {...attributes}
        data-table-row={blockId}
        data-table-row-horizontal-align={align?.toLowerCase()}
        style={{
          ...attributes.style,
          backgroundColor: bgColor ? renderColor(bgColor) : undefined,
        }}
      >
        {renderedCells}
      </tr>
    );
  }
);

export default SimpleTableRow;
