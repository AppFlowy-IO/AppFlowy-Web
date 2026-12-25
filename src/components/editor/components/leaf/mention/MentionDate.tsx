import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Editor, Path, Text, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';
import { v4 as uuidv4 } from 'uuid';

import { EditorMarkFormat } from '@/application/slate-yjs/types';
import { DateFormat, Mention, MentionType, TimeFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { ReactComponent as AlarmSvg } from '@/assets/icons/clock_alarm.svg';
import { ReactComponent as DateSvg } from '@/assets/icons/date.svg';
import { ReactComponent as ReminderSvg } from '@/assets/icons/reminder_clock.svg';
import MentionDatePicker from '@/components/editor/components/leaf/mention/MentionDatePicker';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useCurrentUser } from '@/components/main/app.hooks';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { getDateFormat, getTimeFormat, renderDate } from '@/utils/time';

import { CellMentionContext } from './CellMentionContext';

interface MentionDateProps {
  date: string;
  reminder?: { id: string; option: string };
  includeTime?: boolean;
  text: Text;
}

function MentionDate({ date, reminder, includeTime = false, text }: MentionDateProps) {
  const editor = useSlateStatic();
  const readonly = useReadOnly();
  const currentUser = useCurrentUser();
  const { enableReminderMentions } = useEditorContext();
  const [open, setOpen] = useState(false);
  const cell = useContext(CellMentionContext);

  useEffect(() => {
    const pending = cell?.pending;

    if (readonly || !pending?.current || !Path.equals(pending.current.path, ReactEditor.findPath(editor, text))) return;
    if (pending.current.date === date) setOpen(true);
    pending.current = null;
  }, [cell, date, editor, readonly, text]);

  const dateFormat = useMemo(() => {
    return (currentUser?.metadata?.[MetadataKey.DateFormat] as DateFormat) ?? DateFormat.Local;
  }, [currentUser?.metadata]);

  const timeFormat = getTimeFormat(currentUser?.metadata?.[MetadataKey.TimeFormat] as TimeFormat | undefined);
  const formattedDate = useMemo(() => {
    const fmt = getDateFormat(dateFormat);
    const dateStr = renderDate(date, fmt);

    if (includeTime) {
      const timeStr = renderDate(date, timeFormat);

      return `${dateStr} ${timeStr}`;
    }

    return dateStr;
  }, [date, dateFormat, includeTime, timeFormat]);

  const dateObj = useMemo(() => {
    return new Date(date);
  }, [date]);

  const updateMention = useCallback(
    (updates: Partial<Pick<Mention, 'date' | 'include_time' | 'reminder_option' | 'reminder_id'>>) => {
      try {
        const path = ReactEditor.findPath(editor, text);
        const mentionData: Mention = {
          ...text.mention,
          type: MentionType.Date,
          date: updates.date ?? date,
          include_time: updates.include_time ?? includeTime,
          reminder_id: updates.reminder_id ?? reminder?.id,
          reminder_option: updates.reminder_option ?? reminder?.option,
        };

        Transforms.select(editor, {
          anchor: Editor.start(editor, path),
          focus: Editor.end(editor, path),
        });
        editor.addMark(EditorMarkFormat.Mention, mentionData);
        Transforms.collapse(editor, { edge: 'end' });
      } catch (e) {
        // Node may have been removed
      }
    },
    [editor, text, date, includeTime, reminder]
  );

  const handleDateChange = useCallback(
    (newDate: Date) => {
      updateMention({ date: newDate.toISOString() });
    },
    [updateMention]
  );

  const handleIncludeTimeChange = useCallback(
    (newIncludeTime: boolean) => {
      updateMention({ include_time: newIncludeTime });
    },
    [updateMention]
  );

  const handleReminderOptionChange = useCallback(
    (option: string) => {
      updateMention({
        reminder_option: option,
        // MentionLeaf treats an empty ID as a plain date. Keep the same ID across option changes.
        reminder_id: option === 'none' ? '' : reminder?.id || uuidv4(),
      });
    },
    [updateMention, reminder?.id]
  );

  const due = cell && reminder ? dateObj.getTime() : undefined;
  const [, refresh] = useState(0);

  useEffect(() => {
    if (!due || due <= Date.now()) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = due - Date.now();

      // Browser timeouts are limited to a signed 32-bit delay.
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2147483647));
      else refresh((revision) => revision + 1);
    };

    check();
    return () => clearTimeout(timer);
  }, [due]);

  const overdue = due !== undefined && due <= Date.now();
  const triggerContent = cell ? (
    <span
      className={cn(
        'mention-inline !inline ![white-space:inherit]',
        reminder ? (overdue ? 'text-text-error' : 'text-text-action') : 'text-text-primary'
      )}
      onClick={
        readonly && cell.edit
          ? (event) => {
              event.stopPropagation();
              if (cell.pending) cell.pending.current = { path: ReactEditor.findPath(editor, text), date };
              cell.edit?.();
            }
          : undefined
      }
    >
      <span className={overdue ? undefined : 'text-text-tertiary'}>@</span>
      {formattedDate}
      {reminder && <AlarmSvg className='ml-1 inline-block h-[1em] w-[1em] align-text-bottom' aria-hidden />}
    </span>
  ) : (
    <span
      className={'mention-inline items-center gap-1'}
      style={{
        color: 'var(--text-primary)',
      }}
    >
      <span className={'mention-content ml-0 px-0'}>
        <span>@</span>
        {formattedDate}
      </span>
      {reminder ? <ReminderSvg aria-hidden='true' /> : <DateSvg aria-hidden='true' />}
    </span>
  );

  const trigger = cell ? (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>{triggerContent}</TooltipTrigger>
      {!open && (
        <TooltipContent side='bottom' sideOffset={4}>
          {dateObj.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
          {includeTime && ' ' + renderDate(date, timeFormat)}
        </TooltipContent>
      )}
    </Tooltip>
  ) : (
    triggerContent
  );

  if (readonly) return trigger;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild onClick={(e) => e.stopPropagation()}>
        {cell ? <span>{trigger}</span> : trigger}
      </PopoverTrigger>
      <PopoverContent
        side={'bottom'}
        align={'start'}
        sideOffset={8}
        className={'w-auto p-0'}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <MentionDatePicker
          date={dateObj}
          includeTime={includeTime}
          reminderOption={reminder?.option ?? 'none'}
          onDateChange={handleDateChange}
          onIncludeTimeChange={handleIncludeTimeChange}
          onReminderOptionChange={
            enableReminderMentions === false && !(cell && reminder) ? undefined : handleReminderOptionChange
          }
        />
      </PopoverContent>
    </Popover>
  );
}

export default MentionDate;
