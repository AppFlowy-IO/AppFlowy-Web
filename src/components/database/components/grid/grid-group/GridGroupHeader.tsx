import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useReadOnly } from '@/application/database-yjs';
import { canCreateRowInGroup } from '@/application/database-yjs/database.type';
import {
  useClearGroupByFieldDispatch,
  useSetGridGroupVisibilityDispatch,
  useToggleGridGroupCollapsedDispatch,
} from '@/application/database-yjs/dispatch';
import type { VerificationStatus } from '@/application/page-verification/types';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as TickIcon } from '@/assets/icons/tick.svg';
import { Tag } from '@/components/_shared/tag';
import { SelectOptionColorMap, SelectOptionFgColorMap } from '@/components/database/components/cell/cell.const';
import type { RenderRow } from '@/components/database/components/grid/grid-row';
import { useCreateGridGroupRow } from '@/components/database/components/grid/grid-row/GridNewRow';
import { useGridOptions } from '@/components/database/grid/useGridContext';
import { RowCreationSpinner, useRowCreationAction } from '@/components/database/hooks/useRowCreationAction';
import { VerificationStatusLabel } from '@/components/page-verification/VerificationStatusIcon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { GridGroupHeading } from './GridGroupHeading';

function GridGroupHeader({ data }: { data: RenderRow }) {
  const { t } = useTranslation();
  const { rows, showGroupMenu = true } = useGridOptions();
  const readOnly = useReadOnly();
  const toggleCollapsed = useToggleGridGroupCollapsedDispatch(data.groupConfigId);
  const setVisibility = useSetGridGroupVisibilityDispatch(data.groupConfigId, data.groupFieldId);
  const clearGrouping = useClearGroupByFieldDispatch();
  const createRow = useCreateGridGroupRow(data.groupFieldId, data.groupId);
  const { pending, run } = useRowCreationAction();
  const canCreate =
    !readOnly &&
    rows?.showAddButtons !== false &&
    canCreateRowInGroup(data.groupFieldType) &&
    (data.groupFieldType !== FieldType.Verification || data.groupId === 'unverified');
  const isCheckbox = data.groupFieldType === FieldType.Checkbox;
  const isChecked = data.groupId === 'Yes';
  const optionBackgroundToken = data.groupOption ? SelectOptionColorMap[data.groupOption.color] : undefined;
  const optionTextToken = data.groupOption ? SelectOptionFgColorMap[data.groupOption.color] : undefined;
  const onToggle = useCallback(() => {
    if (!data.groupId) return;
    toggleCollapsed(data.groupId, !data.groupCollapsed);
  }, [data.groupCollapsed, data.groupId, toggleCollapsed]);

  const label = data.groupOption ? (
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
    data.groupLabel ?? ''
  );

  return (
    <GridGroupHeading
      collapsed={Boolean(data.groupCollapsed)}
      onToggle={onToggle}
      count={data.groupRowCount ?? 0}
      groupId={data.groupId}
      label={label}
    >
      {!readOnly && showGroupMenu && (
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
      )}
      {canCreate && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label={t('grid.row.newRow', 'New page')}
              className='flex h-7 w-7 items-center justify-center rounded-300 opacity-0 hover:bg-fill-content-hover focus-visible:opacity-100 group-focus-within/grid-group-header:opacity-100 group-hover/grid-group-header:opacity-100'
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
      )}
    </GridGroupHeading>
  );
}

// Memoized: the grid re-renders its row list on every scroll range change, and this row's props stay the same.
export default memo(GridGroupHeader);
