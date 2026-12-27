import { setHours, setMilliseconds, setMinutes, setSeconds } from 'date-fns';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  getFieldDateTimeFormats,
  getTypeOptions,
  useDatabaseContext,
  useDatabaseViewLayout,
  useFieldSelector,
} from '@/application/database-yjs';
import { DateTimeCell } from '@/application/database-yjs/cell.type';
import type { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { DatabaseViewLayout } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { ReactComponent as ChevronRight } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as DateSvg } from '@/assets/icons/date.svg';
import { ReactComponent as TimeIcon } from '@/assets/icons/time.svg';
import DateTimeFormatMenu from '@/components/database/components/cell/date/DateTimeFormatMenu';
import DateTimeInput, { type DateTimeInputChange } from '@/components/database/components/cell/date/DateTimeInput';
import { useSaveOnRemoval } from '@/components/database/components/cell/useSaveOnRemoval';
import {
  TemplatePropertyOptions,
  useTemplateProperty,
} from '@/components/database/components/template/TemplateProperty';
import { useCurrentUser } from '@/components/main/app.hooks';
import { Calendar } from '@/components/ui/calendar';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { getDateFormat, getTimeFormat } from '@/utils/time';

function parseTimestamp(value?: string) {
  if (!value) return;
  const date = new Date(Number(value) * 1000);

  return Number.isNaN(date.getTime()) ? undefined : date;
}

function DateTimeCellPicker({
  open,
  onOpenChange,
  cell,
  fieldId,
  rowId,
  onCellUpdated,
  updateCell,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cell?: DateTimeCell;
  fieldId: string;
  rowId: string;
  onCellUpdated?: (cell: DateTimeCell) => void;
  updateCell: ReturnType<typeof useUpdateCellDispatch>;
}) {
  const currentUser = useCurrentUser();
  const { t } = useTranslation();
  const { templateEditingRowId } = useDatabaseContext();
  const property = useTemplateProperty(rowId, fieldId, FieldType.DateTime);
  // Isolated row editors stage cell values, not database-wide date formats.
  const canEditFieldFormat = templateEditingRowId !== rowId;

  const [isRange, setIsRange] = useState(!!cell?.isRange);
  const [includeTime, setIncludeTime] = useState(!!cell?.includeTime);

  const { field, clock } = useFieldSelector(fieldId);

  const currentTime = useMemo(() => {
    return new Date();
  }, []);

  const typeOptionValue = useMemo(() => {
    const typeOption = getTypeOptions(field);
    const { dateFormat, timeFormat } = getFieldDateTimeFormats(typeOption, currentUser);

    return {
      dateFormat: getDateFormat(dateFormat),
      timeFormat: getTimeFormat(timeFormat),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, clock, currentUser?.metadata]);

  const weekStartsOn = useMemo(() => {
    const value = Number(currentUser?.metadata?.[MetadataKey.StartWeekOn]) || 0;

    return value >= 0 && value <= 6 ? (value as 0 | 1 | 2 | 3 | 4 | 5 | 6) : 0;
  }, [currentUser?.metadata]);

  const dateInputsRef = useRef<HTMLDivElement>(null);
  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        const focused = document.activeElement;

        // Radix dismisses on pointer-down/Escape before the input would blur.
        if (focused instanceof HTMLElement && dateInputsRef.current?.contains(focused)) focused.blur();
      }

      onOpenChange(nextOpen);
    },
    [onOpenChange]
  );

  const setCurrentTime = useCallback(
    (date: Date, time?: Date) => {
      let newDate = date;

      const newCurrentTime = time || currentTime;

      newDate = setHours(newDate, newCurrentTime.getHours());
      newDate = setMinutes(newDate, newCurrentTime.getMinutes());
      newDate = setSeconds(newDate, newCurrentTime.getSeconds());
      newDate = setMilliseconds(newDate, newCurrentTime.getMilliseconds());

      return newDate;
    },
    [currentTime]
  );

  // DateTimeInput resets its draft when its Date changes. Keep the endpoints
  // independent so a peer's start edit leaves an in-progress end time intact.
  const from = useMemo(() => parseTimestamp(cell?.data), [cell?.data]);
  const to = useMemo(() => parseTimestamp(cell?.endTimestamp), [cell?.endTimestamp]);
  const [dateRange, setDateRange] = useState<{ from: Date | undefined; to?: Date } | undefined>(
    from || to ? { from, to } : undefined
  );

  useEffect(() => {
    setDateRange(from || to ? { from, to } : undefined);
  }, [from, to]);

  useEffect(() => {
    setIsRange(!!cell?.isRange);
    setIncludeTime(!!cell?.includeTime);
  }, [cell?.isRange, cell?.includeTime]);

  const onSelect = useCallback(
    (newDateRange: typeof dateRange, options = { isRange, includeTime }) => {
      property?.select();
      setDateRange(newDateRange);
      const data = newDateRange?.from ? dayjs(newDateRange.from).unix().toString() : '';
      const endTimestamp = newDateRange?.to ? dayjs(newDateRange.to).unix().toString() : undefined;

      void updateCell(data, { ...options, endTimestamp });

      onCellUpdated?.({
        ...cell,
        ...options,
        data,
        endTimestamp,
        fieldType: FieldType.DateTime,
        createdAt: cell?.createdAt || 0,
        lastModified: cell?.lastModified || 0,
      });
    },
    [updateCell, onCellUpdated, cell, property, isRange, includeTime]
  );

  const [month, setMonth] = useState<Date | undefined>(() => {
    if (!dateRange?.from) {
      return currentTime;
    }

    return dateRange.from;
  });

  const onDateInput =
    (endpoint: 'from' | 'to'): DateTimeInputChange =>
    (date, source) => {
      if (source === 'date') setMonth(date);

      onSelect({ from: dateRange?.from, to: dateRange?.to, [endpoint]: date });
    };

  const saveStartTime = useRef<() => void>();
  const saveEndTime = useRef<() => void>();

  useSaveOnRemoval(rowId, fieldId, () => {
    saveStartTime.current?.();
    if (isRange) saveEndTime.current?.();
  });

  const layout = useDatabaseViewLayout();

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        style={{
          zIndex: open ? 1 : -1,
        }}
        onPointerDown={() => {
          handleOpenChange(false);
        }}
        className={'absolute left-0 top-0 z-[-1] h-full w-full bg-transparent'}
      />
      <PopoverContent
        data-testid='datetime-picker-popover'
        avoidCollisions={true}
        collisionPadding={8}
        {...(layout === DatabaseViewLayout.Calendar
          ? {
              side: 'right',
              align: 'center',
            }
          : {
              side: 'bottom',
              align: 'start',
            })}
        onClick={(e) => e.stopPropagation()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className={'max-h-[var(--radix-popover-content-available-height)] w-[260px] overflow-y-auto'}
      >
        {property && (
          <>
            <TemplatePropertyOptions property={property} onOpenChange={onOpenChange} />
            <Separator />
          </>
        )}
        <div ref={dateInputsRef} className={'flex w-full flex-col gap-2 p-2'}>
          <DateTimeInput
            autoFocus={!property}
            timeFormat={typeOptionValue.timeFormat}
            dateFormat={typeOptionValue.dateFormat}
            date={dateRange?.from}
            includeTime={includeTime}
            onDateChange={onDateInput('from')}
            saveTimeRef={saveStartTime}
          />
          {isRange && (
            <DateTimeInput
              timeFormat={typeOptionValue.timeFormat}
              dateFormat={typeOptionValue.dateFormat}
              date={dateRange?.to}
              includeTime={includeTime}
              onDateChange={onDateInput('to')}
              saveTimeRef={saveEndTime}
            />
          )}
        </div>
        <div className={'flex w-full justify-center'}>
          <Calendar
            defaultMonth={dateRange?.from || currentTime}
            showOutsideDays
            month={month}
            onMonthChange={setMonth}
            weekStartsOn={weekStartsOn}
            {...(isRange
              ? {
                  mode: 'range',
                  selected: dateRange,
                  onSelect: (range) => {
                    const { from, to } = dateRange || {};

                    onSelect(
                      range
                        ? {
                            from: range.from ? setCurrentTime(range.from, from) : undefined,
                            to: range.to ? setCurrentTime(range.to, to) : undefined,
                          }
                        : undefined
                    );
                  },
                }
              : {
                  mode: 'single',
                  selected: dateRange?.from,
                  onSelect: (date) => {
                    const from = dateRange?.from;

                    onSelect({
                      from: date ? setCurrentTime(date, from) : undefined,
                    });
                  },
                })}
          />
        </div>
        <Separator className={'my-2'} />
        <div className={'px-2'}>
          <div
            className={cn(
              dropdownMenuItemVariants({
                variant: 'default',
              }),
              'w-full  cursor-default hover:bg-transparent'
            )}
          >
            <DateSvg className={'h-5 w-5'} />
            {t('grid.dateFilter.endDate')}
            <Switch
              className={'ml-auto'}
              checked={isRange}
              onCheckedChange={(checked) => {
                setIsRange(checked);
                const start = dateRange?.from || currentTime;

                onSelect(
                  { from: start, to: checked ? dateRange?.to || start : undefined },
                  { isRange: checked, includeTime }
                );
              }}
            />
          </div>
          <div
            className={cn(
              dropdownMenuItemVariants({
                variant: 'default',
              }),
              'w-full cursor-default hover:bg-transparent'
            )}
          >
            <TimeIcon className={'h-5 w-5'} />
            {t('grid.field.includeTime')}
            <Switch
              className={'ml-auto'}
              checked={includeTime}
              onCheckedChange={(checked) => {
                setIncludeTime(checked);
                onSelect(dateRange || { from: currentTime, to: isRange ? currentTime : undefined }, {
                  isRange,
                  includeTime: checked,
                });
              }}
            />
          </div>
        </div>
        <Separator className={'my-2'} />
        {canEditFieldFormat && (
          <div className={'px-2'}>
            <DateTimeFormatMenu fieldId={fieldId}>
              <div
                className={cn(
                  dropdownMenuItemVariants({
                    variant: 'default',
                  }),
                  'w-full'
                )}
              >
                {`${t('datePicker.dateFormat')} & ${t('datePicker.timeFormat')}`}

                <ChevronRight className={'ml-auto h-5 w-5 text-text-tertiary'} />
              </div>
            </DateTimeFormatMenu>
          </div>
        )}
        <div className={'px-2 pb-2'}>
          <div
            data-testid='clear-date-button'
            onClick={(e) => {
              e.stopPropagation();
              setIsRange(false);
              setIncludeTime(false);
              onSelect(undefined, { isRange: false, includeTime: false });
              onOpenChange(false);
            }}
            className={cn(
              dropdownMenuItemVariants({
                variant: 'default',
              }),
              'w-full'
            )}
          >
            {t('grid.field.clearDate')}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default DateTimeCellPicker;
