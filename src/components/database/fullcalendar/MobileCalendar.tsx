import dayjs, { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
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
import { dateToUnixTimestamp } from '@/utils/time';

import { dateKey, monthAgenda, moveCalendarEvent } from './mobileDates';
import './MobileCalendar.css';

const fullDate = (date: Dayjs) => date.toDate().toLocaleDateString(undefined, { dateStyle: 'full' });

export function MobileCalendar() {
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
  const [selected, select] = useState(() => dayjs().startOf('day'));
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

        if (rowId) navigateToRow?.(rowId);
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
      <li key={event.rowId}>
        <button type='button' onClick={() => navigateToRow?.(event.rowId)}>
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
          <label>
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
      </li>
    );
  }

  return (
    <section className='mobile-calendar' aria-label={t('calendar.title', 'Calendar')} contentEditable={false}>
      <header>
        <strong aria-live='polite'>
          {first.toDate().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </strong>
        <button
          type='button'
          aria-label={t('calendar.previousMonth', 'Previous month')}
          onClick={() => select(selected.subtract(1, 'month'))}
        >
          ‹
        </button>
        <button type='button' onClick={() => select(dayjs().startOf('day'))}>
          {t('calendar.today', 'Today')}
        </button>
        <button
          type='button'
          aria-label={t('calendar.nextMonth', 'Next month')}
          onClick={() => select(selected.add(1, 'month'))}
        >
          ›
        </button>
      </header>
      <div className='mobile-calendar-days'>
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
          <button type='button' disabled={saving} onClick={undo}>
            {t('button.undo', 'Undo')}
          </button>
        )}
        {editable && (
          <button type='button' disabled={saving} onClick={() => void save()}>
            {t('calendar.addEvent', 'Add event')}
          </button>
        )}
      </header>
      {loading && <p role='status'>{t('button.loading', 'Loading…')}</p>}
      {failed && (
        <p role='alert'>
          {t('calendar.loadFailed', 'Some events could not be loaded.')}
          <button type='button' onClick={retry}>
            {t('button.retry', 'Retry')}
          </button>
        </p>
      )}
      {saveFailed && (
        <p role='alert'>{t('calendar.saveFailed', 'Could not save the event. Check your access and try again.')}</p>
      )}
      {!loading && !failed && !agenda.length && <p>{t('calendar.noEvents', 'No events')}</p>}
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
