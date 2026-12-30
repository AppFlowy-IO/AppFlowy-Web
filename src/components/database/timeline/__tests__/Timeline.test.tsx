import { render, screen } from '@testing-library/react';

import { Timeline } from '../Timeline';

const mockGrouping = { unavailable: false };
const mockField = { get: () => 2 };

jest.mock('@/application/database-yjs', () => ({
  FieldType: { DateTime: 2 },
  useDatabaseContext: () => ({}),
  useFieldSelector: () => ({ field: mockField }),
  useRowOrdersSelector: () => [],
  useTimelineLayoutSetting: () => ({ fieldId: 'date' }),
}));
jest.mock('@/application/database-yjs/hooks/TimelineRowValuesProvider', () => ({
  TimelineRowValuesProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/database/list/ListSortState', () => ({
  ListSortSubscription: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../TimelineGroupingContext', () => ({ useTimelineGrouping: () => mockGrouping }));
jest.mock('../TimelineView', () => ({ TimelineView: () => <div data-testid='timeline-view' /> }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

test('says that the statuses of its groups cannot be read, in place of empty groups', () => {
  const { rerender } = render(<Timeline />);

  expect(screen.getByTestId('timeline-view')).toBeTruthy();

  mockGrouping.unavailable = true;
  rerender(<Timeline />);

  expect(screen.getByRole('status').textContent).toBe('grid.verification.unavailable');
  expect(screen.queryByTestId('timeline-view')).toBeNull();
});
