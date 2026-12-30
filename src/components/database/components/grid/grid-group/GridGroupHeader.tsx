import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useReadOnly } from '@/application/database-yjs';
import {
  useClearGroupByFieldDispatch,
  useSetGridGroupVisibilityDispatch,
  useToggleGridGroupCollapsedDispatch,
} from '@/application/database-yjs/dispatch';
import { VerificationStatus } from '@/application/page-verification/types';
import { ReactComponent as ArrowDownFilledIcon } from '@/assets/icons/arrow_down_filled.svg';
import { ReactComponent as ArrowRightFilledIcon } from '@/assets/icons/arrow_right_filled.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as TickIcon } from '@/assets/icons/tick.svg';
import { Tag } from '@/components/_shared/tag';
import { SelectOptionColorMap, SelectOptionFgColorMap } from '@/components/database/components/cell/cell.const';
import type { RenderRow } from '@/components/database/components/grid/grid-row';
import { useCreateGridGroupRow } from '@/components/database/components/grid/grid-row/GridNewRow';
import { RowCreationSpinner, useRowCreationAction } from '@/components/database/hooks/useRowCreationAction';
import { VerificationStatusLabel } from '@/components/page-verification/VerificationStatusIcon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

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

function GridGroupHeader({ data }: { data: RenderRow }) {
  const { t } = useTranslation();
  const readOnly = useReadOnly();
  const toggleCollapsed = useToggleGridGroupCollapsedDispatch(data.groupConfigId);
  const setVisibility = useSetGridGroupVisibilityDispatch(data.groupConfigId, data.groupFieldId);
  const clearGrouping = useClearGroupByFieldDispatch();
  const createRow = useCreateGridGroupRow(data.groupFieldId, data.groupId);
  const { pending, run } = useRowCreationAction();
  const isCheckbox = data.groupFieldType === FieldType.Checkbox;
  const isChecked = data.groupId === 'Yes';
  const optionBackgroundToken = data.groupOption ? SelectOptionColorMap[data.groupOption.color] : undefined;
  const optionTextToken = data.groupOption ? SelectOptionFgColorMap[data.groupOption.color] : undefined;
  const onToggle = useCallback(() => {
    if (!data.groupId) return;
    toggleCollapsed(data.groupId, !data.groupCollapsed);
  }, [data.groupCollapsed, data.groupId, toggleCollapsed]);

  return (
    <div
      className='group/grid-group-header flex h-11 min-w-full items-center gap-2 bg-fill-content px-2 text-sm text-text-primary'
      data-group-id={data.groupId}
      data-testid={`grid-group-header-${data.groupId}`}
    >
      <button
        aria-expanded={!data.groupCollapsed}
        aria-label={data.groupCollapsed ? t('button.expand', 'Expand group') : t('button.collapse', 'Collapse group')}
        className='flex h-6 w-6 shrink-0 items-center justify-center rounded-300 p-0.5 hover:bg-fill-content-hover'
        data-testid='grid-group-collapse-toggle'
        onClick={onToggle}
        type='button'
      >
        {data.groupCollapsed ? collapsedIcon : expandedIcon}
      </button>

      {data.groupOption ? (
        <div
          className='min-w-0'
          data-background-color-token={optionBackgroundToken}
          data-testid='grid-group-option-tag'
          data-text-color-token={optionTextToken}
        >
          <Tag bgColor={optionBackgroundToken} label={data.groupOption.name} textColor={optionTextToken} />
        </div>
      ) : isCheckbox ? (
        /* Desktop GroupHeader: an 18px RowSelectionCheckbox, HSpace(spacing.xs), then the field name. */
        <div className='flex min-w-0 items-center gap-1'>
          <span
            aria-label={`${data.groupFieldName}: ${isChecked ? t('button.yes', 'Yes') : t('button.no', 'No')}`}
            aria-checked={isChecked}
            aria-readonly='true'
            className={cn(
              'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-100 border border-border-primary',
              isChecked && 'border-fill-theme-thick bg-fill-theme-thick text-text-on-fill'
            )}
            role='checkbox'
            tabIndex={-1}
          >
            {isChecked && <TickIcon aria-hidden='true' className='h-3.5 w-3.5' />}
          </span>
          <span className='truncate'>{data.groupFieldName}</span>
        </div>
      ) : data.groupFieldType === FieldType.Verification ? (
        <VerificationStatusLabel status={data.groupId as VerificationStatus} />
      ) : (
        <span className='max-w-[360px] truncate'>{data.groupLabel}</span>
      )}

      <span className='px-1 text-text-secondary' data-testid='grid-group-row-count'>
        {data.groupRowCount ?? 0}
      </span>

      {!readOnly && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={t('button.more', 'Group actions')}
                className='flex h-7 w-7 items-center justify-center rounded-300 opacity-0 hover:bg-fill-content-hover focus-visible:opacity-100 group-focus-within/grid-group-header:opacity-100 group-hover/grid-group-header:opacity-100 data-[state=open]:opacity-100'
                data-testid='grid-group-actions'
                type='button'
              >
                <MoreIcon className='h-4 w-4' />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='start' className='min-w-[180px]'>
              <DropdownMenuItem
                data-testid='grid-hide-group'
                onSelect={() => data.groupId && setVisibility(data.groupId, false)}
              >
                {t('grid.settings.hideGroup', 'Hide group')}
              </DropdownMenuItem>
              <DropdownMenuItem data-testid='grid-remove-grouping' onSelect={clearGrouping} variant='destructive'>
                {t('board.removeGrouping', 'Remove grouping')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Desktop GroupAddButton: AFTooltip("Create a new") around the ghost plus button. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                aria-label={t('grid.row.newRow', 'New page')}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-300 opacity-0 hover:bg-fill-content-hover focus-visible:opacity-100 group-focus-within/grid-group-header:opacity-100 group-hover/grid-group-header:opacity-100',
                  data.groupFieldType === FieldType.Verification && data.groupId !== 'unverified' && 'hidden'
                )}
                data-testid='grid-group-new-row'
                disabled={pending}
                aria-busy={pending}
                onClick={() => void run(createRow)}
                type='button'
              >
                {pending ? <RowCreationSpinner /> : <PlusIcon className='h-4 w-4' />}
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('grid.selectOption.createNew', 'Create a new')}</TooltipContent>
          </Tooltip>
        </>
      )}
    </div>
  );
}

// Memoized: the grid re-renders its row list on every scroll range change, and this row's props stay the same.
export default memo(GridGroupHeader);
