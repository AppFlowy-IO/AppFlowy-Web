import { expect } from '@playwright/test';
import { formatInTimeZone } from 'date-fns-tz';

import type { Management, Rule } from './automation-management';
import type { ScheduleState } from '../../src/application/services/js-services/http/automation-api';

export const calendarMessage = 'Review the plan for the next milestone.';

export const calendars = {
  weekly: { frequency: 'weekly', interval: 1, timezone: 'Europe/Paris' },
  daily: { frequency: 'daily', interval: 1, timezone: 'America/New_York' },
  quarterly: { frequency: 'monthly', interval: 3, timezone: 'America/New_York' },
  yearly: { frequency: 'yearly', interval: 1, timezone: 'America/New_York' },
} as const;

export type Cadence = keyof typeof calendars;
const datePart = (date: Date) => date.toISOString().slice(0, 10);

function nextRunLabel(tasks: Management, schedule: ScheduleState) {
  return tasks.page.evaluate(
    ({ iso, timeZone }) => new Date(iso).toLocaleString('en-US', { timeZone }) + ' · ' + timeZone,
    { iso: schedule.next_due_at!, timeZone: schedule.timezone }
  );
}

export async function setCalendar(tasks: Management, rule: Rule, cadence: Cadence) {
  const { frequency, interval, timezone } = calendars[cadence];

  await tasks.button('Schedule').click();
  await tasks.field('Repeat').selectOption(frequency);
  await tasks.field('Repeat interval').fill(String(interval));
  await tasks.scene(
    cadence === 'quarterly'
      ? 'Choose Monthly and set the interval to three for a quarterly review.'
      : 'Set the repeat pattern and the time zone for the reminder.'
  );
  await tasks.field('Time zone').fill(timezone);
  // Use a real imminent occurrence. The Worker must wake up and advance its own calendar.
  const due = new Date(Math.ceil(Date.now() / 1000) * 1000 + 10_000);
  const starts = formatInTimeZone(due, timezone, 'yyyy-MM-dd');
  const time = formatInTimeZone(due, timezone, 'HH:mm:ss');
  const anchor = new Date(starts + 'T00:00:00Z');
  const weekly = frequency === 'weekly';
  const weekdays = [anchor.getUTCDay() || 7, (anchor.getUTCDay() + 2) % 7 || 7].sort();

  if (weekly) await tasks.field('Weekdays').selectOption(weekdays.map(String));
  await tasks.field('Start date').fill(starts);
  if (weekly) {
    const end = new Date(anchor);

    end.setUTCDate(end.getUTCDate() + 90);
    await tasks.field('End date (optional)').fill(datePart(end));
  }

  await tasks.field('Local time').fill(time);
  await tasks.scene(
    weekly
      ? 'Use two weekdays and an end date. The first reminder is due in seconds.'
      : 'Save the calendar. The first reminder is due in seconds.'
  );
  const { result } = await tasks.submit('PUT', rule.path + '/schedule', 'Save');

  expect(result).toMatchObject({ code: 0, data: { frequency, timezone, starts_on: starts, local_time: time } });
  expect(result.data.interval ?? 1).toBe(interval);
  if (weekly) expect(result.data.weekdays).toEqual(weekdays);
  expect(Date.parse(result.data.next_due_at)).toBe(due.getTime());
  await expect(tasks.dialog.getByRole('status')).toContainText(await nextRunLabel(tasks, result.data));
  await tasks.button('Back').click();
  return result.data as ScheduleState;
}

/** Advance calendar dates independently of the server's UTC timestamps. The local time
 * should survive offset changes. Monthly and yearly dates skip nonexistent days. */
function nextDate(first: ScheduleState) {
  const date = new Date(first.starts_on + 'T00:00:00Z');

  if (first.frequency === 'daily' || first.frequency === 'weekly') {
    date.setUTCDate(date.getUTCDate() + (first.frequency === 'daily' ? 1 : 2));
    return datePart(date);
  }

  const step = first.frequency === 'yearly' ? 12 : 3;
  const day = date.getUTCDate();

  for (let offset = step; ; offset += step) {
    const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, day));

    if (next.getUTCDate() === day) return datePart(next);
  }
}

export async function checkNextCalendar(tasks: Management, rule: Rule, first: ScheduleState, cadence: Cadence) {
  const next = await tasks.get<ScheduleState>(rule.path + '/schedule');

  expect(next).toMatchObject({ ...first, next_due_at: expect.any(String) });
  expect(formatInTimeZone(new Date(next.next_due_at!), next.timezone, 'yyyy-MM-dd HH:mm:ss')).toBe(
    nextDate(first) + ' ' + first.local_time
  );
  await tasks.button('Back').click();
  await tasks.button('Schedule').click();
  await expect(tasks.field('Repeat')).toHaveValue(calendars[cadence].frequency);
  await expect(tasks.field('Repeat interval')).toHaveValue(String(calendars[cadence].interval));
  await expect(tasks.field('Time zone')).toHaveValue(first.timezone);
  const nextRun = tasks.dialog.getByText(/^Next run:/);

  await nextRun.scrollIntoViewIfNeeded();
  await expect(nextRun).toContainText(await nextRunLabel(tasks, next));
  await tasks.desktop(rule, 'schedule', { calendar: next });
  await tasks.scene('Next run shows when the calendar will send the following reminder.');
}
