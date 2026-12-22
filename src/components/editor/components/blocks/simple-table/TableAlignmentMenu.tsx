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
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import { selectedAlignment, Target } from './SimpleTable.styles';
import { SimpleTableMenuIcons } from './SimpleTableMenuIcons';

const axisPaths = {
  [TableAlignType.Left]: 'M3 4h10M3 8h6M3 12h8',
  [TableAlignType.Center]: 'M3 4h10M5 8h6M4 12h8',
  [TableAlignType.Right]: 'M3 4h10M7 8h6M5 12h8',
};

const choices = [
  [TableAlignType.Left, Left],
  [TableAlignType.Center, Center],
  [TableAlignType.Right, Right],
] as const;

export function TableAlignmentMenu({
  label,
  target,
  reset,
  table,
  onSelect,
}: {
  label: string;
  target?: Target;
  reset?: () => void;
  table: SimpleTableNode | null;
  onSelect: (align: TableAlignType) => void;
}) {
  const { t } = useTranslation();
  const axisMenu = !!target && (target.row === undefined || target.column === undefined);
  const current = table ? selectedAlignment(table, target) : undefined;

  return (
    <TableSubmenu
      label={label}
      axisMenu={axisMenu}
      contentClassName={axisMenu ? 'min-w-60 p-1.5' : undefined}
      icon={axisMenu ? SimpleTableMenuIcons.align : <Left className='h-5 w-5 text-icon-primary' />}
    >
      <DropdownMenuRadioGroup className={axisMenu ? 'simple-table-axis-alignment flex flex-col' : undefined} value={current ?? ''}>
        {choices.map(([value, Icon]) => (
          <DropdownMenuRadioItem
            key={value}
            value={value}
            className={`cursor-pointer gap-2 data-[state=checked]:bg-transparent data-[state=checked]:focus:bg-fill-content-hover
              focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-theme-thick
              focus-visible:hover:[outline:none] ${axisMenu ? '' : 'rounded-300'}`}
            onSelect={() => onSelect(value)}
          >
            {axisMenu ? (
              <svg
                width='16'
                height='16'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.2'
                strokeLinecap='round'
              >
                <path d={axisPaths[value]} />
              </svg>
            ) : (
              <Icon className='h-5 w-5 text-icon-primary' />
            )}
            {t(`document.plugins.googleDrive.align${value}`)}
            {value === current && <DropdownMenuItemTick />}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {target && !axisMenu && (
        <DropdownMenuItem disabled={!reset} onSelect={reset}>
          {t('document.plugins.simpleTable.resetAlignment', 'Reset alignment')}
        </DropdownMenuItem>
      )}
    </TableSubmenu>
  );
}

export function TableSubmenu({
  label,
  icon,
  axisMenu,
  contentClassName,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  axisMenu?: boolean;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const [mode, setMode] = useState<'hover' | 'focus' | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const cancelClose = () => clearTimeout(timer.current);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (mode !== 'focus') return;
    // Radix initially focuses the first item when its portal mounts.
    const frame = requestAnimationFrame(() => {
      const menu = panel.current;
      const selected = menu?.querySelector<HTMLElement>('[role=menuitemradio][aria-checked=true]');

      (selected ?? menu?.querySelector<HTMLElement>('[role=menuitemradio]'))?.focus();
    });

    return () => cancelAnimationFrame(frame);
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
          className='simple-table-menu-item justify-start data-[state=open]:bg-fill-content-hover'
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
          {icon}
          {label}
          {axisMenu ? (
            SimpleTableMenuIcons.submenuArrow
          ) : (
            <Chevron className='ml-auto h-5 w-5 text-icon-tertiary [&_path]:stroke-current' />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side='right'
        sideOffset={12}
        align='start'
        className={`z-[1500] bg-surface-layer-04 ${contentClassName ?? 'min-w-40'}`}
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
        <div ref={panel}>{children}</div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
