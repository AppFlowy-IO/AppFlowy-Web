import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import {
  alignTableAxis,
  canReorderTable,
  mergeTableCells,
  replaceTableCells,
  requiresUnmergeForDeletion,
  unmergeTableCells,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { selectedCellIds } from '@/application/slate-yjs/utils/simple-table-range';
import { AlignType } from '@/application/types';
import { ReactComponent as More } from '@/assets/icons/more.svg';
import { Button } from '@/components/ui/button';
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { renderColor } from '@/utils/color';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';
import { resizeSimpleTable } from './SimpleTable.layout';
import { canMergeTableCells } from './SimpleTable.merge';
import { useSimpleTableContext } from './SimpleTableContext';
import { SimpleTableMenuIcons as icons } from './SimpleTableMenuIcons';
import { TableAlignmentMenu, TableSubmenu } from './TableAlignmentMenu';
import { tableCommand, useTableDrag } from './useTableDrag';

const TABLE_BG_COLORS = [
  { id: '', label: 'Default' },
  { id: 'bg-color-14', label: 'Purple' },
  { id: 'bg-color-16', label: 'Violet' },
  { id: 'bg-color-18', label: 'Pink' },
  { id: 'bg-color-2', label: 'Orange' },
  { id: 'bg-color-4', label: 'Yellow' },
  { id: 'bg-color-6', label: 'Olive' },
  { id: 'bg-color-8', label: 'Green' },
  { id: 'bg-color-10', label: 'Teal' },
  { id: 'bg-color-12', label: 'Blue' },
];

function Colors({
  label,
  value,
  onChange,
  text = false,
  axisMenu = false,
}: {
  label: string;
  value?: string;
  onChange: (id: string) => void;
  text?: boolean;
  axisMenu?: boolean;
}) {
  const { t } = useTranslation();
  const selected = !value || value === 'appflowy_theme_default_color' || value === 'bg-default' ? 'default' : value;

  return (
    <TableSubmenu
      label={label}
      axisMenu={axisMenu}
      icon={axisMenu ? icons.color : text ? icons.textColor : icons.cellBackground}
    >
      <div className='simple-table-color-picker p-1.5'>
        <div className='mb-2 text-xs text-text-secondary'>
          {text ? label : t('document.plugins.table.bgColor', 'Background color')}
        </div>
        <DropdownMenuRadioGroup className='grid grid-cols-5 gap-2' value={selected}>
          {TABLE_BG_COLORS.map(({ id, label: name }) => {
            const color = text ? id.replace('bg-', 'text-') : id;
            const title = t('colors.' + name.toLowerCase(), name);
            const paint = color ? renderColor(color) : undefined;

            return (
              <DropdownMenuRadioItem
                key={name}
                value={color || 'default'}
                title={title}
                aria-label={title}
                className='simple-table-color-swatch h-7 w-7 cursor-pointer justify-center rounded-300 border border-border-primary bg-clip-content p-px focus:border-border-theme-thick focus:bg-transparent data-[state=checked]:border-2 data-[state=checked]:border-border-theme-thick data-[state=checked]:bg-transparent'
                style={text ? { color: paint } : { backgroundColor: paint }}
                onSelect={() => onChange(color)}
              >
                {text ? 'A' : null}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </div>
    </TableSubmenu>
  );
}

export function RowActionTrigger({ rowIndex }: { rowIndex: number }) {
  return <Actions axis='row' index={rowIndex} />;
}

export function ColumnActionTrigger({ colIndex }: { colIndex: number }) {
  return <Actions axis='column' index={colIndex} />;
}

export function CellActionTrigger({ row, column }: { row: number; column: number }) {
  return <Actions axis='cell' index={row} column={column} />;
}

const divider = <div className='my-1 border-t border-border-primary' />;

function Actions({ axis, index, column }: { axis: 'row' | 'column' | 'cell'; index: number; column?: number }) {
  const context = useSimpleTableContext();
  const editor = useSlateStatic() as YjsEditor;
  const { t } = useTranslation();
  const active = context?.interaction;
  const snapshot = active && active !== 'drag' && active.axis === axis ? active : undefined;
  const open = !!snapshot;
  const selectedRange = snapshot?.range;
  const trigger = useRef<HTMLButtonElement>(null);
  const drag = useTableDrag();
  const setMenu = context?.setInteraction;

  useEffect(() => {
    if (open) return () => setMenu?.((current) => (current && current !== 'drag' && current.axis === axis ? null : current));
  }, [axis, open, setMenu]);

  if (!context || context.readOnly) return null;
  const { tableNode: table, rowCount, columnCount } = context;
  const id = table.blockId;
  const row = axis === 'row';
  const cell =
    axis === 'cell'
      ? table.children.filter(isSimpleTableRowNode)[index]?.children.filter(isSimpleTableCellNode)[column ?? 0]
      : undefined;

  if (axis === 'cell' && !cell) return null;
  const canMerge = selectedRange && canMergeTableCells(
    table.children.filter(isSimpleTableRowNode).map(({ children }) => children.filter(isSimpleTableCellNode).map(({ blockId }) => blockId)),
    context.spans ?? new Map(),
    selectedRange
  );
  let requiresUnmerge = false;

  if (open && axis !== 'cell' && context.spans) {
    for (const [cellId, span] of context.spans) {
      const position = context.cellPositionById.get(cellId);

      if ((row ? position?.row : position?.col) !== index) continue;
      if (cellId !== span.anchor && !span.visibleMembers?.includes(cellId)) continue;
      if (requiresUnmergeForDeletion(editor, axis, span)) {
        requiresUnmerge = true;
        break;
      }
    }
  }

  const target = row ? { row: index } : cell ? { row: index, column } : { column: index };
  const header = row ? 'enable_header_row' : 'enable_header_column';
  const colorKey = row ? 'row_colors' : 'column_colors';
  const label = (key: string, fallback: string) => t('document.plugins.simpleTable.moreActions.' + key, fallback);
  const headerLabel = row ? label('headerRow', 'Header row') : label('headerColumn', 'Header column');
  const insert = row ? CustomEditor.insertTableRow : CustomEditor.insertTableColumn;
  const duplicate = row ? CustomEditor.duplicateTableRow : CustomEditor.duplicateTableColumn;
  const clear = row ? CustomEditor.clearTableRowContent : CustomEditor.clearTableColumnContent;
  const remove = row ? CustomEditor.deleteTableRow : CustomEditor.deleteTableColumn;
  const update = (data: Record<string, unknown>) => CustomEditor.updateTableData(editor, cell?.blockId ?? id, data);
  const toggle = (next: boolean) => {
    if (!next && !open) return;

    const range = next && cell ? selectedCellIds(editor, cell.blockId) : undefined;

    context.setInteraction(next ? { axis, table, index, column, range } : null);
    // The menu owns the target highlight until it closes. Release any prior cell range.
    if (next && editor.selection && Editor.above(editor, { at: editor.selection.anchor, match: isSimpleTableCellNode })) {
      Transforms.deselect(editor);
    }

    if (!next) context.setHoveringCell(null);
  };

  const run = (command: () => void) => {
    if (snapshot && snapshot.table.blockId === id && snapshot.index === index && snapshot.column === column) {
      tableCommand(editor, command, snapshot.table);
    }

    toggle(false);
    if (!editor.readOnly) ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });
  };

  const item = (title: string, icon: React.ReactNode, command: () => void, danger = false, disabled = false) => (
    <Button
      variant='ghost'
      danger={danger}
      className='simple-table-menu-item justify-start'
      disabled={disabled}
      onClick={() => run(command)}
    >
      {icon}
      {title}
    </Button>
  );

  return (
    <>
      {drag.indicator}
      <Popover open={open} onOpenChange={toggle} modal={false}>
        <PopoverTrigger asChild>
          <Button
            variant='ghost'
            ref={trigger}
            data-table-menu-trigger={axis}
            data-reorder={axis !== 'cell' && canReorderTable(editor) ? '' : undefined}
            size='icon-sm'
            aria-label={row ? 'Row actions' : cell ? 'Cell actions' : 'Column actions'}
            className={
              cell
                ? 'simple-table-cell-actions bg-surface-layer-03'
                : 'simple-table-action-btn h-5 w-5 rounded-[50%] p-0 ' + (open ? 'active' : '')
            }
            onPointerDown={(e) => {
              if (axis !== 'cell') drag.start(e, { axis, index });
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (drag.suppressClick.current && e.detail) e.preventDefault();
            }}
          >
            {cell ? (
              <More />
            ) : (
              <svg
                width='14'
                height='14'
                viewBox='0 0 14 14'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.5'
                strokeLinecap='round'
              >
                <path d={row ? 'M4 5.5h6M4 8.5h6' : 'M5.5 4v6M8.5 4v6'} />
              </svg>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align={row ? 'start' : 'center'}
          sideOffset={cell ? 10 : 4}
          collisionPadding={8}
          onInteractOutside={(event) => {
            // Keep the grips mounted through pointerdown so the sibling click can switch menus.
            const sibling = event.target instanceof Element && event.target.closest('[data-table-menu-trigger]');

            if (sibling && trigger.current?.closest('.simple-table-action-overlay')?.contains(sibling)) {
              event.preventDefault();
            }
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
            // A just-unmounted submenu can still own Radix's document-level Escape listener.
            if (event.key === 'Escape' && !event.currentTarget.querySelector('[aria-expanded="true"]')) {
              event.preventDefault();
              event.stopPropagation();
              toggle(false);
              return;
            }

            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
            const i = controls.indexOf(document.activeElement as HTMLButtonElement);

            controls[(i + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length]?.focus();
          }}
          className={`simple-table-context-menu z-[1400] flex max-h-[var(--radix-popover-content-available-height)] flex-col overflow-y-auto bg-surface-layer-04 ${
            cell ? 'simple-table-block-menu p-2' : 'simple-table-axis-menu border border-border-primary p-1.5'
          }`}
        >
          {!cell && (
            <>
              {item(
                row ? label('insertAbove', 'Insert above') : label('insertLeft', 'Insert left'),
                row ? icons.insertRowAbove : icons.insertColumnLeft,
                () => insert(editor, id, index)
              )}
              {item(
                row ? label('insertBelow', 'Insert below') : label('insertRight', 'Insert right'),
                row ? icons.insertRowBelow : icons.insertColumnRight,
                () => insert(editor, id, index + 1)
              )}
              {divider}
              {index === 0 && (
                <label className='simple-table-menu-item flex cursor-pointer items-center gap-2 rounded-300 px-2 py-1.5 text-sm text-text-primary hover:bg-fill-content-hover'>
                  {row ? icons.headerRow : icons.headerColumn}
                  {headerLabel}
                  <Switch
                    className='ml-auto'
                    checked={!!table.data[header]}
                    aria-label={headerLabel}
                    onCheckedChange={(checked) => tableCommand(editor, () => update({ [header]: checked }))}
                  />
                </label>
              )}
            </>
          )}
          {cell && (
            <Colors
              text
              label={label('textColor', 'Text color')}
              value={cell.data?.font_color}
              onChange={(value) => run(() => update({ font_color: value || undefined }))}
            />
          )}
          <Colors
            axisMenu={!cell}
            label={cell ? label('cellBackgroundColor', 'Cell background color') : label('color', 'Color')}
            value={cell ? cell.data?.bgColor : table.data[colorKey]?.[index]}
            onChange={(value) =>
              run(() =>
                update(
                  cell
                    ? { bgColor: value || undefined }
                    : { [colorKey]: { ...table.data[colorKey], [index]: value || undefined } }
                )
              )
            }
          />
          <TableAlignmentMenu
            table={table}
            target={target}
            reset={cell?.data?.align ? () => run(() => update({ align: undefined })) : undefined}
            label={label('align', 'Align')}
            onSelect={(align) =>
              run(() =>
                axis === 'cell'
                  ? update({ align: align.toLowerCase() as AlignType })
                  : alignTableAxis(editor, id, axis, index, align)
              )
            }
          />
          {divider}
          {!cell && (
            <>
              {item(label('setToPageWidth', 'Set to page width'), icons.setPageWidth, () =>
                resizeSimpleTable(editor, id, 'page')
              )}
              {item(label('distributeColumnsWidth', 'Distribute columns evenly'), icons.distribute, () =>
                resizeSimpleTable(editor, id, 'even')
              )}
              {divider}
              {item(label('duplicate', 'Duplicate'), icons.duplicate, () => duplicate(editor, id, index))}
            </>
          )}
          {cell && canMerge && item(label('mergeCells', 'Merge cells'), icons.mergeCells, () =>
            mergeTableCells(editor, id, selectedRange)
          )}
          {cell && context.spans?.has(cell.blockId) && item(label('unmergeCells', 'Unmerge cells'), icons.unmergeCells, () =>
            unmergeTableCells(editor, id, cell.blockId)
          )}
          {item(label('clearContents', 'Clear contents'), icons.clearContents, () =>
            cell ? replaceTableCells(editor, selectedRange?.flat() ?? [cell.blockId], '') : clear(editor, id, index)
          )}
          {!cell &&
            item(
              label('delete', 'Delete'),
              row ? icons.deleteRow : icons.deleteColumn,
              () => remove(editor, id, index),
              true,
              requiresUnmerge || (row ? rowCount : columnCount) <= 1
            )}
          {requiresUnmerge && (
            <p className='px-2 py-1 text-xs text-text-secondary'>
              {label('unmergeBeforeDelete', 'Unmerge cells and move any text you want to keep before deleting.')}
            </p>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
