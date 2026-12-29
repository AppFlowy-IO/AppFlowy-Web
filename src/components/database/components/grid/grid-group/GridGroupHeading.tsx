import { useTranslation } from 'react-i18next';

import { ReactComponent as ArrowDownFilledIcon } from '@/assets/icons/arrow_down_filled.svg';
import { ReactComponent as ArrowRightFilledIcon } from '@/assets/icons/arrow_right_filled.svg';

import type { ReactNode } from 'react';

interface GridGroupHeadingProps {
  collapsed: boolean;
  onToggle?: () => void;
  count: number;
  label: ReactNode;
  groupId?: string;
  toggleLabel?: string;
  children?: ReactNode;
}

// Desktop GroupHeader: a 24px ghost button (2px padding) around a 20px filled arrow.
const collapsedIcon = (
  <ArrowRightFilledIcon
    aria-hidden='true'
    className='h-5 w-5 text-icon-primary'
    data-collapsed='true'
    data-testid='grid-group-collapse-icon'
  />
);
const expandedIcon = (
  <ArrowDownFilledIcon
    aria-hidden='true'
    className='h-5 w-5 text-icon-primary'
    data-collapsed='false'
    data-testid='grid-group-collapse-icon'
  />
);

export function GridGroupHeading({
  collapsed,
  onToggle,
  count,
  label,
  groupId,
  toggleLabel,
  children,
}: GridGroupHeadingProps) {
  const { t } = useTranslation();

  return (
    <div
      className='group/grid-group-header flex h-11 min-w-full items-center gap-2 bg-fill-content px-2 text-sm text-text-primary'
      data-group-id={groupId}
      data-testid={groupId === undefined ? undefined : `grid-group-header-${groupId}`}
    >
      <button
        aria-expanded={!collapsed}
        aria-label={
          toggleLabel ?? (collapsed ? t('button.expand', 'Expand group') : t('button.collapse', 'Collapse group'))
        }
        className='flex h-6 w-6 shrink-0 items-center justify-center rounded-300 p-0.5 hover:bg-fill-content-hover'
        data-testid='grid-group-collapse-toggle'
        disabled={!onToggle}
        onClick={onToggle}
        type='button'
      >
        {collapsed ? collapsedIcon : expandedIcon}
      </button>

      {typeof label === 'string' ? <span className='max-w-[360px] truncate'>{label}</span> : label}
      <span className='px-1 text-text-secondary' data-testid='grid-group-row-count'>
        {count}
      </span>
      {children}
    </div>
  );
}
