import dayjs from 'dayjs';
import { useEffect } from 'react';

import { YDatabaseFields } from '@/application/types';

import { isRelativeDateFilter } from '../fields/date/relativeDate';
import { type FilterList, getEffectiveFiltersSnapshot } from '../filter';

export function useRelativeDateFilterRefresh(
  filters: FilterList | undefined,
  fields: YDatabaseFields | undefined,
  refresh: () => void
) {
  useEffect(() => {
    if (!filters || !fields) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let day = dayjs().format('YYYY-MM-DD');
    const hasRelative = (nodes: ReturnType<typeof getEffectiveFiltersSnapshot>): boolean =>
      nodes.some(
        (node) =>
          (node.condition !== undefined && isRelativeDateFilter(node.condition, node.content)) ||
          hasRelative(node.children ?? [])
      );
    const schedule = () => {
      clearTimeout(timer);
      if (!hasRelative(getEffectiveFiltersSnapshot(filters, fields))) return;
      timer = setTimeout(() => {
        day = dayjs().format('YYYY-MM-DD');
        refresh();
        schedule();
      }, dayjs().add(1, 'day').startOf('day').valueOf() - Date.now() + 20);
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const today = dayjs().format('YYYY-MM-DD');

      if (today !== day) {
        day = today;
        refresh();
      }

      schedule();
    };

    schedule();
    filters.observeDeep(schedule);
    // A changed property can turn the rules of a group on or off.
    fields.observeDeep(schedule);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      filters.unobserveDeep(schedule);
      fields.unobserveDeep(schedule);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [filters, fields, refresh]);
}
