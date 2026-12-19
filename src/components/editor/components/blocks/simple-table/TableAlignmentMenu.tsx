import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { TableAlignType } from '@/application/types';
import { ReactComponent as Center } from '@/assets/icons/align_center.svg';
import { ReactComponent as Left } from '@/assets/icons/align_left.svg';
import { ReactComponent as Right } from '@/assets/icons/align_right.svg';
import { ReactComponent as Chevron } from '@/assets/icons/block-menu-chevron-right.svg';
import { SimpleTableNode } from '@/components/editor/editor.type';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItemTick,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';

const choices = [
  [TableAlignType.Left, Left],
  [TableAlignType.Center, Center],
  [TableAlignType.Right, Right],
] as const;

function tableAlignment(table: SimpleTableNode | null) {
  if (!table) return;
  const { column_aligns, row_aligns } = table.data;
  const rows = table.children.filter(isSimpleTableRowNode);
  const columns = rows[0]?.children.filter(isSimpleTableCellNode) ?? [];
  const first = column_aligns?.[0] ?? row_aligns?.[0] ?? TableAlignType.Left;

  // Cells override their row. Only consult the rows for columns without an override.
  if (columns.some((_, i) => column_aligns?.[i] && column_aligns[i] !== first)) return;
  if (
    columns.some((_, i) => !column_aligns?.[i]) &&
    rows.some((_, i) => (row_aligns?.[i] ?? TableAlignType.Left) !== first)
  )
    return;
  return first;
}

export function TableAlignmentMenu({
  label,
  table,
  onSelect,
}: {
  label: string;
  table: SimpleTableNode | null;
  onSelect: (align: TableAlignType) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'hover' | 'focus' | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const current = mode ? tableAlignment(table) : undefined;
  const cancelClose = () => clearTimeout(timer.current);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (mode === 'focus') panel.current?.querySelector<HTMLElement>('[role=menuitemradio]')?.focus();
  }, [mode]);

  const leave = () => {
    cancelClose();
    if (mode === 'hover') timer.current = setTimeout(() => setMode(null), 150);
  };

  const focusMenu = () => {
    cancelClose();
    setMode('focus');
  };

  return (
    <DropdownMenu modal={false} open={!!mode} onOpenChange={(open) => (open ? focusMenu() : setMode(null))}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant='ghost'
          className='justify-start data-[state=open]:bg-fill-content-hover'
          onMouseEnter={() => {
            cancelClose();
            setMode((previous) => previous ?? 'hover');
          }}
          onMouseLeave={leave}
          onPointerDown={(event) => {
            if (mode) event.preventDefault();
          }}
          onClick={focusMenu}
          onKeyDown={(event) => {
            if (['ArrowRight', 'Enter', ' '].includes(event.key)) {
              event.preventDefault();
              focusMenu();
            }
          }}
        >
          <Left className='h-5 w-5 text-icon-primary' />
          {label}
          <Chevron className='ml-auto h-5 w-5 text-icon-tertiary [&_path]:stroke-current' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side='right'
        sideOffset={12}
        align='start'
        className='z-[1500] min-w-40 bg-surface-layer-04'
        onMouseEnter={cancelClose}
        onMouseLeave={leave}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.stopPropagation();
          trigger.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setMode(null);
            trigger.current?.focus();
          }
        }}
      >
        <DropdownMenuRadioGroup ref={panel} value={current ?? ''}>
          {choices.map(([value, Icon]) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              className='cursor-pointer gap-2 rounded-300 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-theme-thick'
              onSelect={() => onSelect(value)}
            >
              <Icon className='h-5 w-5 text-icon-primary' />
              {t(`document.plugins.googleDrive.align${value}`)}
              {value === current && <DropdownMenuItemTick />}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
