import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import dayjs from 'dayjs';
import { createContext } from 'react';

import { FieldType } from '@/application/database-yjs/database.type';
import type { RuleDefinition } from '@/application/services/js-services/http/automation-api';

/** The time zone of an automation. The server reads its days in this zone, so the form shows them in it. */
export const RuleZone = createContext('UTC');

const dateTypes = [FieldType.DateTime, FieldType.CreatedTime, FieldType.LastEditedTime];

function convertDays<T>(condition: T, convert: (seconds: number) => Date): T {
  if (!condition || typeof condition !== 'object') return condition;
  const { children, ty, content } = condition as Record<string, unknown>;

  if (Array.isArray(children)) return { ...condition, children: children.map((child) => convertDays(child, convert)) };
  if (!dateTypes.includes(Number(ty))) return condition;
  try {
    return {
      ...condition,
      content: JSON.stringify(JSON.parse(String(content)), (key, value) => {
        if (typeof value !== 'number' || !['timestamp', 'start', 'end'].includes(key)) return value;
        const seconds = convert(value).getTime() / 1000;

        return Number.isFinite(seconds) ? seconds : value;
      }),
    };
  } catch {
    // No day is chosen yet.
    return condition;
  }
}

/** A condition of the automation as the filter editors read it: they show the day of the browser's zone. */
export function shownDays<T>(condition: T, zone: string) {
  return convertDays(condition, (seconds) => toZonedTime(seconds * 1000, zone));
}

/** A condition of the filter editors for the automation. Days are kept as noon, because some zones skip a midnight. */
export function storedDays<T>(condition: T, zone: string) {
  return convertDays(condition, (seconds) => fromZonedTime(dayjs.unix(seconds).hour(12).toDate(), zone));
}

/** The chosen days stay the same days when an automation gets another zone. */
export function moveDays({ conditions, actions }: RuleDefinition, from: string, to: string) {
  const move = (condition: unknown) => storedDays(shownDays(condition, from), to);

  return {
    conditions: conditions.map(move),
    actions: actions.map((action) =>
      action.row?.type === 'matching'
        ? { ...action, row: { ...action.row, conditions: action.row.conditions.map(move) } }
        : action
    ),
  };
}
