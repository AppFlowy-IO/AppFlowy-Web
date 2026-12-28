import { Children, forwardRef, memo, useCallback, useMemo, useState } from 'react';
import { useReadOnly } from 'slate-react';

import { BlockType } from '@/application/types';
import { DEFAULT_COLUMN_WIDTH } from '@/components/editor/components/blocks/simple-table/const';
import { useSimpleTable } from '@/components/editor/components/blocks/simple-table/SimpleTable.hooks';
import { SimpleTableActionButtons } from '@/components/editor/components/blocks/simple-table/SimpleTableActionButtons';
import { SimpleTableActionOverlay } from '@/components/editor/components/blocks/simple-table/SimpleTableActionOverlay';
import {
  createMemberHosts,
  SimpleTableCellContext,
  SimpleTableContext,
  SimpleTableContextValue,
} from '@/components/editor/components/blocks/simple-table/SimpleTableContext';
import { EditorElementProps, SimpleTableNode, SimpleTableRowNode } from '@/components/editor/editor.type';

import './simple-table.scss';

import { getSlateNodeType, isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';
import { mergedTableCells } from './SimpleTable.merge';
import { useStableCellContext } from './useStableCellContext';

// Slate updates children when toolbar highlights change, even when the table node is unchanged.
const SimpleTable = memo(
  forwardRef<HTMLDivElement, EditorElementProps<SimpleTableNode>>(
    ({ node, children, className: classNameProp, ...attributes }, ref) => {
      const readOnly = useReadOnly();
      const { data, children: rows } = node;
      const { column_widths, column_colors, enable_header_column, enable_header_row } = data;

      const [hoveringCell, setHoveringCell] = useState<{ row: number; col: number } | null>(null);
      const [interaction, setInteraction] = useState<SimpleTableContextValue['interaction']>(null);
      const [memberHosts] = useState(createMemberHosts);

      const selectedRange = !readOnly && interaction && interaction !== 'drag' ? interaction.range : undefined;
      const spans = useMemo(() => mergedTableCells(node), [node]);
      const rowNodes = useMemo(() => rows.filter(isSimpleTableRowNode), [rows]);
      const renderedRows = useMemo(
        () =>
          Children.toArray(children).filter(
            (_, index) => getSlateNodeType(rows[index]) === BlockType.SimpleTableRowBlock
          ),
        [children, rows]
      );
      const columnCount = useMemo(() => {
        const firstRow = rowNodes[0] as SimpleTableRowNode | undefined;

        if (!firstRow) return 0;

        return firstRow.children.filter(isSimpleTableCellNode).length;
      }, [rowNodes]);
      const cellPositionById = useMemo(() => {
        const positions = new Map<string, { row: number; col: number }>();

        rowNodes.forEach((row, rowIndex) => {
          let colIndex = 0;

          row.children.forEach((child) => {
            if (!isSimpleTableCellNode(child)) return;

            positions.set(child.blockId, { row: rowIndex, col: colIndex });
            colIndex += 1;
          });
        });

        return positions;
      }, [rowNodes]);

      const columns = useMemo(() => {
        return Array.from({ length: columnCount }, (_, index) => {
          const width = column_widths?.[index] || DEFAULT_COLUMN_WIDTH;
          const bgColor = column_colors?.[index] || 'transparent';

          return { width, bgColor };
        });
      }, [columnCount, column_colors, column_widths]);
      const tableWidth = useMemo(() => {
        return columns.reduce((sum, column) => sum + column.width, 0);
      }, [columns]);
      const colGroup = useMemo(() => {
        if (!columns) return null;
        return (
          <colgroup>
            {columns.map((column, index) => (
              <col key={index} style={{ width: `${column.width}px` }} />
            ))}
          </colgroup>
        );
      }, [columns]);
      const { isIntersection, highlights, activeBlankMember } = useSimpleTable(node, readOnly, selectedRange);

      const className = useMemo(() => {
        const classList = ['simple-table', 'appflowy-scroller'];

        if (classNameProp) {
          classList.push(classNameProp);
        }

        if (enable_header_column) {
          classList.push('enable-header-column');
        }

        if (enable_header_row) {
          classList.push('enable-header-row');
        }

        if (isIntersection) {
          classList.push('selected');
        }

        return classList.join(' ');
      }, [classNameProp, enable_header_column, enable_header_row, isIntersection]);

      const handleMouseLeave = useCallback(() => {
        if (interaction) return; // Don't clear hover state while context menu is open
        setHoveringCell(null);
      }, [interaction]);

      const contextValue = useMemo<SimpleTableContextValue>(
        () => ({
          tableNode: node,
          highlights,
          activeBlankMember,
          spans,
          memberHosts,
          cellPositionById,
          rowCount: rowNodes.length,
          columnCount,
          readOnly,
          setHoveringCell,
          interaction,
          setInteraction,
        }),
        [node, spans, memberHosts, highlights, activeBlankMember, cellPositionById, rowNodes.length, columnCount, readOnly, interaction]
      );
      const cellContextValue = useStableCellContext({
        tableId: node.blockId,
        data,
        highlights,
        activeBlankMember,
        spans,
        memberHosts,
        cellPositionById,
        readOnly,
        setHoveringCell,
        interaction,
      });

      return (
        <div
          ref={ref}
          {...attributes}
          className={className}
          onMouseLeave={handleMouseLeave}
        >
          <SimpleTableContext.Provider value={contextValue}>
            <div className='simple-table-root-wrapper'>
              <div className='simple-table-scroll-container'>
                <table style={tableWidth ? { width: `${tableWidth}px` } : undefined}>
                  {colGroup}
                  <SimpleTableCellContext.Provider value={cellContextValue}>
                    <tbody>{renderedRows}</tbody>
                  </SimpleTableCellContext.Provider>
                </table>
              </div>
              <SimpleTableActionOverlay hoveringCell={hoveringCell} />
              <SimpleTableActionButtons />
            </div>
          </SimpleTableContext.Provider>
        </div>
      );
    }
  )
);

export default SimpleTable;
