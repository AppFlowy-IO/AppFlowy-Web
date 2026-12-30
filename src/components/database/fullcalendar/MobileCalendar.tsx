import dayjs, { Dayjs } from 'dayjs';
import { ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  CalendarEvent,
  FieldType,
  useCalendarEventsSelector,
  useCalendarLayoutSetting,
  useCreateCalendarEvent,
  useDatabaseContext,
  useFieldSelector,
} from '@/application/database-yjs';
import { canEditCalendarEvents } from '@/application/database-yjs/calendar-layout';
import { useUpdateStartEndTimeCells } from '@/application/database-yjs/dispatch/cell';
import { useDatabaseHistory } from '@/application/database-yjs/history';
import { DatabaseViewLayout, YjsDatabaseKey } from '@/application/types';
import { ReactComponent as ChevronLeft } from '@/assets/icons/alt_arrow_left.svg';
import { ReactComponent as ChevronRight } from '@/assets/icons/alt_arrow_right.svg';
import { useRowTint } from '@/components/database/components/conditional-color/useRowColors';
import { Button, buttonVariants } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { dateToUnixTimestamp } from '@/utils/time';

import { dateKey, monthAgenda, moveCalendarEvent } from './mobileDates';
import './MobileCalendar.css';

const fullDate = (date: Dayjs) => date.toDate().toLocaleDateString(undefined, { dateStyle: 'full' });

// Mobile row pages can unmount the calendar. Retain only the latest return
// position for this history entry, never the contents of the row.
type Position = { scope: string; date: Dayjs; top: number; rowId: string };
let returnPosition: Position | undefined;

export function MobileCalendar() {
  const { workspaceId, databasePageId, activeViewId } = useDatabaseContext();
  const scope = JSON.stringify([window.history.state?.key, workspaceId, databasePageId, activeViewId]);

  return <Agenda key={scope} scope={scope} />;
}

/** An event in the color of its row. Without a date it is not in the calendar, and stays plain. */
function EventItem({ event, children }: { event: CalendarEvent; children: ReactNode }) {
  const tint = useRowTint(event.start ? event.rowId : undefined);

  return <li {...tint?.props}>{children}</li>;
}

function Agenda({ scope }: { scope: string }) {
  const { t } = useTranslation();
  const context = useDatabaseContext();
  const { navigateToRow, onRendered } = context;
  const setting = useCalendarLayoutSetting();
  const fieldId = setting?.fieldId ?? '';
  const { field } = useFieldSelector(fieldId);
  const editable =
    canEditCalendarEvents(context, DatabaseViewLayout.Calendar) &&
    !!field &&
    Number(field.get(YjsDatabaseKey.type)) === FieldType.DateTime;
  const { events, emptyEvents, loading, failed, retry } = useCalendarEventsSelector();
  const section = useRef<HTMLElement>(null);
  const restore = useRef(returnPosition?.scope === scope ? returnPosition : undefined);
  const [selected, setSelected] = useState(() => restore.current?.date ?? dayjs().startOf('day'));
  const focusDay = useRef(false);

  function select(date: Dayjs) {
    restore.current = undefined;
    if (returnPosition?.scope === scope) returnPosition = undefined;
    setSelected(date);
  }

  function openRow(rowId: string) {
    if (!navigateToRow) return;
    returnPosition = { scope, date: selected, top: section.current?.scrollTop ?? 0, rowId };
    navigateToRow(rowId);
  }

  useLayoutEffect(() => {
    if (focusDay.current) {
      section.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
      focusDay.current = false;
    }

    const saved = restore.current;

    if (!saved || !section.current || loading || failed) return;
    if (saved === returnPosition) returnPosition = undefined;
    restore.current = undefined;
    const buttons = section.current.querySelectorAll<HTMLButtonElement>('[data-calendar-row]');

    Array.from(buttons)
      .find((item) => item.dataset.calendarRow === saved.rowId)
      ?.focus({ preventScroll: true });
    section.current.scrollTop = saved.top;
  }, [selected, loading, failed]);

  const month = selected.format('YYYY-MM');
  const days = useMemo(() => monthAgenda(events, dayjs(month + '-01')), [month, events]);
  const agenda = days.get(selected.format(dateKey)) ?? [];
  const first = selected.startOf('month');
  const weekStart = setting?.firstDayOfWeek ?? 0;
  const offset = (first.day() - weekStart + 7) % 7;
  const create = useCreateCalendarEvent();
  const update = useUpdateStartEndTimeCells();
  const { undo, canUndo } = useDatabaseHistory();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    onRendered?.();
  }, [onRendered]);

  async function save(event?: CalendarEvent, destination?: string) {
    if (!editable || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (event && destination) {
        const date = dayjs(destination);

        if (!date.isValid()) return;
        const written = await update([moveCalendarEvent(event, fieldId, date)]);

        if (written) select(date);
        else setSaveFailed(true);
      } else {
        const rowId = await create({ startTimestamp: dateToUnixTimestamp(selected.toDate()), includeTime: false });

        if (rowId) openRow(rowId);
        else setSaveFailed(true);
      }
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  function renderEvent(event: CalendarEvent) {
    const title = event.title || t('grid.row.titlePlaceholder', 'Untitled');
    const time = (date: Date) =>
      date.toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
        hour12: !setting?.use24Hour,
      });

    return (
      <EventItem event={event} key={event.rowId}>
        <button type='button' data-calendar-row={event.rowId} onClick={() => openRow(event.rowId)}>
          <span>{title}</span>
          {event.start && (
            <small>
              {event.allDay ? t('calendar.allDay', 'All day') : time(event.start)}
              {event.isRange && event.end && (
                <>
                  {' '}
                  · {event.start.toLocaleDateString()} – {event.end.toLocaleDateString()}{' '}
                  {!event.allDay && time(event.end)}
                </>
              )}
            </small>
          )}
        </button>
        {editable && (
          <label
            className={cn(
              buttonVariants({ variant: 'ghost' }),
              'focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-border-theme-thick focus-within:[outline-style:solid]',
              '[&:has(:disabled)]:text-text-tertiary'
            )}
          >
            {t('calendar.move', 'Move')}
            <input
              type='date'
              disabled={saving}
              aria-label={t('calendar.move', 'Move') + ' ' + title}
              value={event.start ? dayjs(event.start).format(dateKey) : ''}
              onChange={(e) => {
                if (e.target.value) void save(event, e.target.value);
              }}
            />
          </label>
        )}
      </EventItem>
    );
  }

  return (
    <section
      ref={section}
      className='mobile-calendar'
      aria-label={t('calendar.title', 'Calendar')}
      contentEditable={false}
    >
      <header>
        <strong aria-live='polite'>
          {first.toDate().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </strong>
        <Button
          type='button'
          variant='ghost'
          size='icon-xl'
          aria-label={t('calendar.previousMonth', 'Previous month')}
          onClick={() => select(selected.subtract(1, 'month'))}
        >
          <ChevronLeft aria-hidden='true' className='h-5 w-5' />
        </Button>
        <Button type='button' variant='outline' onClick={() => select(dayjs().startOf('day'))}>
          {t('calendar.today', 'Today')}
        </Button>
        <Button
          type='button'
          variant='ghost'
          size='icon-xl'
          aria-label={t('calendar.nextMonth', 'Next month')}
          onClick={() => select(selected.add(1, 'month'))}
        >
          <ChevronRight aria-hidden='true' className='h-5 w-5' />
        </Button>
      </header>
      <div
        className='mobile-calendar-days'
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          const step = { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 }[event.key];

          if (!step) return;
          event.preventDefault();
          event.stopPropagation();
          focusDay.current = true;
          select(selected.add(step, 'day'));
        }}
      >
        {Array.from({ length: 7 }, (_, index) => (
          <small key={index} aria-hidden>
            {first
              .add(index - offset, 'day')
              .toDate()
              .toLocaleDateString(undefined, { weekday: 'narrow' })}
          </small>
        ))}
        {Array.from({ length: first.daysInMonth() }, (_, index) => {
          const day = first.add(index, 'day');
          const count = days.get(day.format(dateKey))?.length ?? 0;

          return (
            <button
              key={index}
              type='button'
              style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
              aria-label={fullDate(day) + ' · ' + count + ' ' + t('calendar.events', 'events')}
              aria-current={day.isSame(dayjs(), 'day') ? 'date' : undefined}
              aria-pressed={day.isSame(selected, 'day')}
              tabIndex={day.isSame(selected, 'day') ? 0 : -1}
              onClick={() => select(day)}
            >
              {index + 1}
              {count > 0 && <small>{count}</small>}
            </button>
          );
        })}
      </div>
      <header>
        <strong aria-live='polite'>{fullDate(selected)}</strong>
        {editable && canUndo && (
          <Button type='button' variant='ghost' disabled={saving} onClick={undo}>
            {t('button.undo', 'Undo')}
          </Button>
        )}
        {editable && (
          <Button type='button' variant='outline' disabled={saving} onClick={() => void save()}>
            {t('calendar.addEvent', 'Add event')}
          </Button>
        )}
      </header>
      {loading && (
        <div role='status' className='flex items-center justify-center gap-2 py-4 text-sm text-text-secondary'>
          <Progress aria-hidden='true' variant='primary' />
          {t('button.loading', 'Loading…')}
        </div>
      )}
      {failed && (
        <div role='alert' className='flex items-center justify-between gap-2 py-2 text-sm text-text-error'>
          {t('calendar.loadFailed', 'Some events could not be loaded.')}
          <Button type='button' variant='outline' onClick={retry}>
            {t('button.retry', 'Retry')}
          </Button>
        </div>
      )}
      {saveFailed && (
        <p role='alert' className='py-2 text-sm text-text-error'>
          {t('calendar.saveFailed', 'Could not save the event. Check your access and try again.')}
        </p>
      )}
      {!loading && !failed && !agenda.length && (
        <p className='py-4 text-center text-sm text-text-secondary'>{t('calendar.noEvents', 'No events')}</p>
      )}
      <ul>{agenda.map(renderEvent)}</ul>
      {emptyEvents.length > 0 && (
        <>
          <strong>
            {t('calendar.unscheduled', 'Unscheduled')} ({emptyEvents.length})
          </strong>
          <ul>{emptyEvents.map(renderEvent)}</ul>
        </>
      )}
    </section>
  );
}
