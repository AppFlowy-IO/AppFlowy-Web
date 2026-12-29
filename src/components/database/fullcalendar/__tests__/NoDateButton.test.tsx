import { fireEvent, render, screen } from '@testing-library/react';

import type { CalendarEvent } from '@/application/database-yjs';

import { NoDateButton } from '../NoDateButton';

const mockNavigateToRow = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  useCellSelector: () => ({ data: 'Maple' }),
  useDatabaseContext: () => ({ navigateToRow: mockNavigateToRow }),
  usePrimaryFieldId: () => 'name',
}));
jest.mock('@/application/database-yjs/context', () => ({ useReadOnly: () => false }));
jest.mock('@/components/database/components/cell', () => ({ Cell: () => <span>Maple</span> }));
jest.mock('@fullcalendar/interaction', () => ({ Draggable: jest.fn(() => ({ destroy: jest.fn() })) }));

it('keeps the list available for dragging and dismisses it when opening a row', async () => {
  const onDragStart = jest.fn();
  const event = { id: 'maple' } as CalendarEvent;

  render(<NoDateButton emptyEvents={[event]} isWeekView={false} onDragStart={onDragStart} />);

  fireEvent.click(screen.getByRole('button'));
  const row = await screen.findByTestId('no-date-row');

  fireEvent.mouseDown(row);
  fireEvent.mouseUp(row);
  expect(onDragStart).toHaveBeenCalledWith('maple');
  expect(mockNavigateToRow).not.toHaveBeenCalled();
  expect(screen.getByTestId('no-date-row')).toBe(row);

  fireEvent.mouseDown(screen.getByText('Maple'));
  expect(mockNavigateToRow).toHaveBeenCalledWith('maple');
  expect(screen.queryByTestId('no-date-row')).toBeNull();
});
