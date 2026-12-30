import { renderHook } from '@testing-library/react';

import { useTimelineRows } from '../hooks/useTimelineRows';

const mockEvents = { events: [] as unknown[], emptyEvents: [] as unknown[], hasEndField: false, loading: true };
const mockSource = { rowOrders: undefined as { id: string }[] | undefined };
const mockGrouping = { isGrouped: false, rowOrders: undefined as { id: string }[] | undefined };

jest.mock('@/application/database-yjs', () => ({
  useTimelineEventsSelector: () => mockEvents,
}));
jest.mock('@/application/database-yjs/hooks/TimelineRowValuesProvider', () => ({
  useTimelineRowSource: () => mockSource,
}));
jest.mock('../TimelineGroupingContext', () => ({ useTimelineGrouping: () => mockGrouping }));

describe('useTimelineRows while the rows load', () => {
  it('says it loads until every row has its document, with no row to draw meanwhile', () => {
    mockSource.rowOrders = [{ id: 'r1' }];
    mockEvents.loading = true;

    const { result, rerender } = renderHook(() => useTimelineRows(false));

    expect(result.current.loading).toBe(true);
    expect(result.current.rows).toEqual([]);

    mockEvents.loading = false;
    rerender();

    expect(result.current.loading).toBe(false);
  });

  it('says it loads until the groups of the rows are known', () => {
    mockSource.rowOrders = [{ id: 'r1' }];
    mockEvents.loading = false;
    mockGrouping.isGrouped = true;
    mockGrouping.rowOrders = undefined;

    const { result, rerender } = renderHook(() => useTimelineRows(false));

    expect(result.current.loading).toBe(true);

    mockGrouping.rowOrders = mockSource.rowOrders;
    rerender();

    expect(result.current.loading).toBe(false);
  });
});
