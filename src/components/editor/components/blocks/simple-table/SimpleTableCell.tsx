import { Children, forwardRef, type ReactNode, useCallback, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { BlockType, YjsEditorKey } from '@/application/types';
import { DEFAULT_COLUMN_WIDTH, MIN_WIDTH } from '@/components/editor/components/blocks/simple-table/const';
import { EditorElementProps, SimpleTableCellBlockNode } from '@/components/editor/editor.type';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { renderColor } from '@/utils/color';

import { getSlateNodeType } from './simple-table.utils';
import { isBlankTableCell, type TableSpan } from './SimpleTable.merge';
import { effectiveAlign } from './SimpleTable.styles';
import { SimpleTableColumnResizer } from './SimpleTableColumnResizer';
import { type MemberHosts, useSimpleTableContext } from './SimpleTableContext';

type MemberProps = { hosts: MemberHosts; id: string };

function MemberSlot({ hosts, id, hidden }: MemberProps & { hidden: boolean }) {
  const attach = useCallback((element: HTMLDivElement | null) => hosts.set(id, element), [hosts, id]);

  return <div ref={attach} hidden={hidden} />;
}

// Keep Slate's original children, React context and selection paths. Only
// their DOM moves into the anchor, without rendering a second editable copy.
function MemberPortal({ hosts, id, children }: MemberProps & { children: ReactNode }) {
  const subscribe = useCallback((notify: () => void) => hosts.subscribe(id, notify), [hosts, id]);
  const target = useSyncExternalStore(subscribe, () => hosts.get(id), () => null);

  // A remote merge may arrive while the caret is in this member. Slate
  // resolves that caret in its layout effect before the new slot has notified
  // subscribers. Keep the original mapping in the hidden cell until then.
  return target ? createPortal(children, target) : <>{children}</>;
}

function MergedContents({ hosts, span, node, children }: {
  hosts: MemberHosts;
  span: TableSpan;
  node: SimpleTableCellBlockNode;
  children: ReactNode;
}) {
  const active = useSimpleTableContext()?.activeBlankMember;
  const visible = new Set(span.visibleMembers);

  // Deleting the last character must not unmount the caret or interrupt IME.
  // Collapse the resulting blank only once the caret leaves its source cell.
  if (active && span.members?.includes(active)) {
    if (isBlankTableCell(node)) visible.delete(span.anchor);
    visible.add(active);
  }

  // Even a hidden blank can be an endpoint of a remote selection or a
  // programmatic Select All. Keep each Slate node mapped to exactly one DOM node.
  return <>{span.members?.map(id => id === span.anchor
    ? <div key={id} hidden={!visible.has(id)}>{children}</div>
    : <MemberSlot key={id} id={id} hosts={hosts} hidden={!visible.has(id)} />
  )}</>;
}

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
    const hosts = span?.members && context?.memberHosts;
    const hoverPosition = covered ? context?.cellPositionById.get(span.anchor) : cellPosition;
    const lastColumn = covered ? colIndex : colIndex + (span?.columns ?? 1) - 1;
    const lastWidth = tableData?.column_widths?.[lastColumn] || DEFAULT_COLUMN_WIDTH;
    let width = lastWidth;

    for (let i = colIndex; i < lastColumn; i++) width += tableData?.column_widths?.[i] || DEFAULT_COLUMN_WIDTH;

    // Report hover state to parent context
    const handleMouseEnter = useCallback(() => {
      if (readOnly || context?.interaction) return;
      if (hoverPosition) context?.setHoveringCell(hoverPosition);
    }, [context, hoverPosition, readOnly]);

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
        <div className={'cell-children'}>
          {hosts && span ? (
            covered
              ? <MemberPortal id={blockId} hosts={hosts}>{renderedChildren}</MemberPortal>
              : <MergedContents span={span} node={node} hosts={hosts}>{renderedChildren}</MergedContents>
          ) : renderedChildren}
        </div>
        {!readOnly && !covered && <SimpleTableColumnResizer colIndex={lastColumn} initialWidth={lastWidth || MIN_WIDTH} />}
      </td>
    );
  }
);

export default SimpleTableCell;
