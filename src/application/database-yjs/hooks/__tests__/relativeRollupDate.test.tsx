import { act, renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { YDatabaseField, YDatabaseFields, YDatabaseFilter, YDatabaseFilters, YjsDatabaseKey } from '@/application/types';

import { FieldType } from '../../database.type';
import { createRollupField } from '../../fields/rollup/utils';
import { useRelativeDateFilterRefresh } from '../useRelativeDateFilterRefresh';

it.each([
  [16, ''],
  [1, '{"relative_date":"Today"}'],
  [10, '{"relative_date":"Tomorrow"}'],
])('refreshes relative rollup condition %s after local midnight and stops when removed', (condition, content) => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-09-12T23:59:59'));
  const doc = new Y.Doc();
  const fields = doc.getMap('fields') as YDatabaseFields;
  const filters = doc.getArray('filters') as YDatabaseFilters;

  fields.set('rollup', createRollupField('rollup'));
  filters.push([
    {
      id: 'rule',
      field_id: 'rollup',
      filter_type: 2,
      condition,
      content,
      rollup_target_ty: FieldType.DateTime,
      rollup_meta: { target_field_type: FieldType.DateTime, rollup_filter_mode: 0, rollup_show_as: 1 },
    } as unknown as YDatabaseFilter,
  ]);
  const refresh = jest.fn();
  const { unmount } = renderHook(() => useRelativeDateFilterRefresh(filters, fields, refresh));

  act(() => {
    jest.advanceTimersByTime(2000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => filters.delete(0));
  act(() => {
    jest.advanceTimersByTime(86400000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  unmount();
  jest.useRealTimers();
});

it('refreshes after midnight once the unfinished rule beside a relative date has lost its property', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-09-12T23:59:59'));
  const doc = new Y.Doc();
  const fields = doc.getMap('fields') as YDatabaseFields;
  const filters = doc.getArray('filters') as YDatabaseFilters;
  const rule = (field_id: string, ty: FieldType, condition: number) => ({
    id: field_id,
    field_id,
    filter_type: 2,
    ty,
    condition,
    content: '',
  });

  for (const [id, type] of [
    ['created', FieldType.CreatedTime],
    ['text', FieldType.RichText],
  ] as const) {
    fields.set(id, new Y.Map([[YjsDatabaseKey.type, type]]) as unknown as YDatabaseField);
  }

  // Shows every row, on any day, as long as the text rule has no value.
  filters.push([
    {
      id: 'group',
      filter_type: 1,
      children: [rule('created', FieldType.CreatedTime, 16), rule('text', FieldType.RichText, 0)],
    } as unknown as YDatabaseFilter,
  ]);
  const refresh = jest.fn();
  const { unmount } = renderHook(() => useRelativeDateFilterRefresh(filters, fields, refresh));

  act(() => fields.delete('text'));
  act(() => {
    jest.advanceTimersByTime(2000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  unmount();
  jest.useRealTimers();
});
