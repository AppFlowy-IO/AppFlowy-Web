import { format, isSameDay, isValid, parse } from 'date-fns';
import { type ChangeEvent, type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { baseInputStyles, inputVariants } from '@/components/ui/search-input';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

export type DateTimeInputChange = (date: Date, source: 'date' | 'time') => void;

function DateTimeInput({
  date,
  includeTime = false,
  dateFormat,
  timeFormat,
  onDateChange,
  onValidityChange,
  saveTimeRef,
  autoFocus,
}: {
  date?: Date;
  onDateChange?: DateTimeInputChange;
  /** Whether the date is what the fields say. A text that cannot be read stays red and changes nothing. */
  onValidityChange?: (isValid: boolean) => void;
  /** Receives a function that saves the time being typed. An input that is removed reports no blur. */
  saveTimeRef?: MutableRefObject<(() => void) | undefined>;
  includeTime?: boolean;
  dateFormat: string;
  timeFormat: string;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(autoFocus);
  const [invalidDate, setInvalidDate] = useState(false);
  const [invalidTime, setInvalidTime] = useState(false);
  const invalid = invalidDate || (includeTime && invalidTime);

  // Before the click that has taken the focus away: it may save the date.
  useLayoutEffect(() => onValidityChange?.(!invalid), [invalid, onValidityChange]);

  const replacedDateFormat = useMemo(() => {
    return dateFormat.replace('DD', 'dd').replace('YYYY', 'yyyy');
  }, [dateFormat]);

  const replacedTimeFormat = useMemo(() => {
    return timeFormat.replace('A', 'aa');
  }, [timeFormat]);

  const is12HourFormat = useMemo(() => {
    return replacedTimeFormat.includes('aa');
  }, [replacedTimeFormat]);

  const datePlaceholder = useMemo(() => {
    const today = new Date();

    return format(today, replacedDateFormat);
  }, [replacedDateFormat]);

  const timePlaceholder = useMemo(() => {
    const today = new Date();

    return format(today, replacedTimeFormat);
  }, [replacedTimeFormat]);

  const [dateValue, setDateValue] = useState(() => {
    if (!isValid(date)) return '';
    if (date) {
      return format(date, replacedDateFormat);
    }

    return '';
  });

  const [timeValue, setTimeValue] = useState(() => {
    if (!isValid(date)) return '';
    if (date) {
      return format(date, replacedTimeFormat);
    }

    return '';
  });

  const isTimeTyped = useRef(false);

  useEffect(() => {
    isTimeTyped.current = false;
    setInvalidDate(false);
    setInvalidTime(false);
    if (date) {
      setDateValue(format(date, replacedDateFormat));
      if (includeTime) {
        setTimeValue(format(date, replacedTimeFormat));
      }
    } else {
      setDateValue('');
      setTimeValue('');
    }
  }, [date, includeTime, replacedDateFormat, replacedTimeFormat]);

  /** Years have four digits, so "3/1/20" is a date that somebody is still typing. */
  const readDate = (text: string) => {
    const parsed = parse(text.trim(), replacedDateFormat, new Date());

    return isValid(parsed) && parsed.getFullYear() >= 1000 ? parsed : undefined;
  };

  const saveDate = (day: Date) => {
    const newDate = new Date(date || Date.now());

    // Set all three at once: setting the month first on a 31st rolls over to the next month.
    newDate.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
    onDateChange?.(newDate, 'date');
  };

  const handleDateChange = (e: ChangeEvent<HTMLInputElement>) => {
    const inputValue = e.target.value;

    setDateValue(inputValue);
    // A shorter text can go on: "2027/1/1" is also the beginning of "2027/1/15".
    const day = inputValue.length === replacedDateFormat.length ? readDate(inputValue) : undefined;

    if (!day) return;
    setInvalidDate(false);
    saveDate(day);
  };

  /** An emptied field shows its last value again, except where the next click may save that. */
  const isEntry = (text: string) => !!text.trim() || !!onValidityChange;

  /** Leaving the field takes every date that can be read, such as "3/1/2027" for "03/01/2027". */
  const leaveDate = (text: string) => {
    const day = isEntry(text) ? readDate(text) : date;

    setInvalidDate(isEntry(text) && !day);
    if (!day) return;
    setDateValue(format(day, replacedDateFormat));
    if (!date || !isSameDay(day, date)) saveDate(day);
  };

  const handleTimeChange = (e: ChangeEvent<HTMLInputElement>) => {
    const inputValue = e.target.value;

    isTimeTyped.current = true;
    setTimeValue(inputValue);
  };

  const saveTime = (text: string) => {
    const time = parse(text.trim(), replacedTimeFormat, new Date());

    if (!isValid(time)) return false;
    const newDate = new Date(date || Date.now());

    newDate.setHours(time.getHours(), time.getMinutes(), time.getSeconds());
    onDateChange?.(newDate, 'time');
    return true;
  };

  const leaveTime = (text: string) => {
    isTimeTyped.current = false;
    if (isEntry(text)) setInvalidTime(!saveTime(text));
    else if (date) setTimeValue(format(date, replacedTimeFormat));
  };

  if (saveTimeRef) {
    saveTimeRef.current = () => {
      if (!isTimeTyped.current || !includeTime || (date && timeValue === format(date, replacedTimeFormat))) return;
      isTimeTyped.current = false;
      saveTime(timeValue);
    };
  }

  return (
    <div
      data-slot='input'
      className={cn(
        inputVariants({ variant: invalid ? 'destructive' : 'default', size: 'sm' }),
        'flex w-full items-center gap-2'
      )}
      data-focused={focused}
    >
      <input
        data-testid="datetime-date-input"
        autoFocus={autoFocus}
        type={'text'}
        aria-label={t('grid.field.dateFieldName')}
        aria-invalid={invalidDate || undefined}
        className={cn('flex-1', baseInputStyles)}
        onFocus={() => {
          setFocused(true);
        }}
        placeholder={datePlaceholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.stopPropagation();
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={(e) => {
          setFocused(false);
          leaveDate(e.target.value);
        }}
        value={dateValue}
        onChange={handleDateChange}
      />
      {includeTime && (
        <>
          <Separator className={'!h-4'} orientation={'vertical'} />
          <input
            data-testid="datetime-time-input"
            aria-label={t('grid.field.timeFieldName')}
            aria-invalid={invalidTime || undefined}
            className={cn(is12HourFormat ? 'w-[70px]' : 'w-[50px]', baseInputStyles)}
            type={'text'}
            placeholder={timePlaceholder}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={(e) => {
              setFocused(false);
              leaveTime(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.stopPropagation();
                (e.target as HTMLInputElement).blur();
              }
            }}
            value={timeValue}
            onChange={handleTimeChange}
          />
        </>
      )}
    </div>
  );
}

export default DateTimeInput;
